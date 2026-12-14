# -*- coding: utf-8 -*-
"""Real HTTP + Cookie Session End-to-End Integration Test Suite.

Spins up an ephemeral ThreadingHTTPServer against a temporary SQLite database
and verifies full REST/Cookie/RBAC/Pairing/High-Risk-Confirm/Cascade flows
without calling external LLMs.
"""
from __future__ import annotations

import http.cookiejar
from http.server import ThreadingHTTPServer
import json
import os
import pathlib
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

DEMO_ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(DEMO_ROOT) not in sys.path:
    sys.path.insert(0, str(DEMO_ROOT))

from backend.api.http_server import SmartHomeApp, SmartHomeHTTPHandler


class _Client:
    def __init__(self, base_url: str):
        self.base_url = base_url
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def req(self, method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if data is not None else {}
        r = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with self.opener.open(r, timeout=5.0) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))


class TestHTTPEndToEnd(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_env = {
            k: os.environ.pop(k)
            for k in ("DEEPSEEK_API_KEY", "HOME_LLM_API_KEY", "OPENAI_API_KEY", "HOME_LLM_BASE_URL", "HOME_VLM_BASE_URL")
            if k in os.environ
        }
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = pathlib.Path(self.tmp.name) / "http_e2e.sqlite3"
        self.app = SmartHomeApp(root=DEMO_ROOT, db_path=self.db_path)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), SmartHomeHTTPHandler)
        self.server.app = self.app
        self.server.verbose = False
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.port}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.app.repo.db.close()
        self.tmp.cleanup()
        for k, v in self._saved_env.items():
            os.environ[k] = v

    def test_http_full_stack_rbac_pairing_high_risk_and_cascade(self) -> None:
        admin = _Client(self.base_url)
        guest = _Client(self.base_url)

        # 1. Status + JEV MLX active metadata
        st, status_res = admin.req("GET", "/api/status")
        self.assertEqual(st, 200)
        self.assertEqual(status_res["router_status"]["stage"], "jev_mlx_active")
        self.assertTrue(status_res["router_status"]["jev_online"])
        self.assertEqual(status_res["router_status"]["jev_model"]["backbone"], "BAAI/bge-small-zh-v1.5")
        self.assertTrue(status_res["router_status"]["jev_model"]["zero_manual_rules"])
        self.assertLess(status_res["router_status"]["jev_model"]["weights_kb"], 3000)

        # 2. Login as admin (2468) and guest (0000) via real HTTP Cookie sessions
        st_a, res_a = admin.req("POST", "/api/login", {"pin": "2468"})
        self.assertEqual(st_a, 200)
        self.assertEqual(res_a["role"], "admin")

        st_g, res_g = guest.req("POST", "/api/login", {"pin": "0000"})
        self.assertEqual(st_g, 200)
        self.assertEqual(res_g["role"], "guest")

        # 2b. Fast JEV local_rules routing over HTTP
        st_fast, fast_res = admin.req("POST", "/api/plans/apartment/butler/chat", {
            "text": "把客厅灯调成暖白 60%",
            "router_mode": "auto",
        })
        self.assertEqual(st_fast, 200)
        self.assertEqual(fast_res["tier_used"], "slot_engine")
        self.assertEqual(fast_res["jev_routing"]["route"], "local_rules")
        self.assertLess(fast_res["jev_routing"]["latency_ms"], 50.0)

        # 3. Pairing lookup -> add smart lock -> guest RBAC guard (403) -> admin lock/unlock
        st_l, lock_info = admin.req("GET", "/api/pairing/lookup?code=9012-4401")
        self.assertEqual(st_l, 200)
        self.assertEqual(lock_info["code"], "lock")

        st_add, add_res = admin.req("POST", "/api/plans/apartment/devices", {
            "room_id": "entry",
            "type": lock_info["code"],
            "name": "玄关智能门锁",
        })
        self.assertEqual(st_add, 200)
        lock_id = add_res["item"]["id"]

        st_gf, g_err = guest.req("POST", f"/api/plans/apartment/devices/{lock_id}/command", {
            "capability": "locked", "value": False,
        })
        self.assertEqual(st_gf, 403)
        self.assertIn("门锁", g_err["error"])

        # 4. High-risk confirm flow over HTTP (/butler/chat -> confirm_token -> /butler/confirm)
        st_chat, chat_res = admin.req("POST", "/api/plans/apartment/butler/chat", {
            "text": "把玄关智能门锁打开",
            "router_mode": "auto",
        })
        self.assertEqual(st_chat, 200)
        self.assertTrue(chat_res["requires_confirm"])
        self.assertIn("jev_routing", chat_res)
        jr = chat_res["jev_routing"]
        self.assertAlmostEqual(sum(jr["probs"].values()), 1.0, places=2)
        self.assertLess(jr["latency_ms"], 50.0)
        tok = chat_res["confirm_token"]
        self.assertTrue(tok)
        lock_before = next(x for x in chat_res["snapshot"]["plan"]["items"] if x["id"] == lock_id)
        self.assertTrue(lock_before["locked"])

        st_cf, cf_res = admin.req("POST", "/api/plans/apartment/butler/confirm", {"confirm_token": tok})
        self.assertEqual(st_cf, 200)
        lock_after = next(x for x in cf_res["snapshot"]["plan"]["items"] if x["id"] == lock_id)
        self.assertFalse(lock_after["locked"])

        # 5. Person-atomic member event over HTTP + force delete cascade cleanup
        st_mb, mb_res = admin.req("POST", "/api/plans/apartment/members/grandma/event", {"event": "sleep"})
        self.assertEqual(st_mb, 200)
        elder_room = next(r for r in mb_res["snapshot"]["plan"]["rooms"] if r["id"] == "elder")
        self.assertTrue(elder_room["sleep"])

        st_del, del_res = admin.req("DELETE", f"/api/plans/apartment/devices/{lock_id}?force=1")
        self.assertEqual(st_del, 200)
        self.assertFalse(any(x["id"] == lock_id for x in del_res["plan"]["items"]))
        self.assertNotIn(lock_id, del_res.get("device_overrides", {}))

        # 6. Global logs endpoint with 1-hour actor attribution policy and guest redaction
        st_log_a, log_a = admin.req("GET", "/api/plans/apartment/logs?limit=20")
        self.assertEqual(st_log_a, 200)
        self.assertEqual(log_a["actor_ttl_sec"], 3600)
        self.assertTrue(len(log_a["events"]) >= 1)

        st_log_g, log_g = guest.req("GET", "/api/plans/apartment/logs?limit=20")
        self.assertEqual(st_log_g, 200)
        for ev in log_g["events"]:
            self.assertIsNone(ev.get("actor"))
            self.assertNotIn("主卧", ev["message"])
            self.assertNotIn("长辈", ev["message"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
