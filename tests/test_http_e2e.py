# -*- coding: utf-8 -*-
"""Real HTTP + Cookie Session End-to-End Integration Test Suite.

Spins up an ephemeral Fastify against a temporary SQLite database
and verifies full REST/Cookie/RBAC/Pairing/High-Risk-Confirm/Cascade flows
without calling external LLMs.
"""
from __future__ import annotations

import http.cookiejar
import subprocess
import json
import os
import pathlib
import sys
import tempfile
import unittest
import urllib.error
import urllib.request

DEMO_ROOT = pathlib.Path(__file__).resolve().parents[1]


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
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = dict(os.environ, HOME_AI_PYTHON=sys.executable, HF_HUB_OFFLINE="1")
        for key in ("DEEPSEEK_API_KEY", "HOME_LLM_API_KEY", "OPENAI_API_KEY", "HOME_LLM_BASE_URL", "HOME_VLM_BASE_URL"):
            env.pop(key, None)
        server = subprocess.Popen(
            ["node", "backend/server.ts", "--port", "0", "--db", str(pathlib.Path(tmp.name) / "http.sqlite3")],
            cwd=DEMO_ROOT, env=env, stdout=subprocess.PIPE, text=True,
        )
        self.addCleanup(server.stdout.close)
        self.addCleanup(server.wait, 10)
        self.addCleanup(server.terminate)
        self.base_url = server.stdout.readline().strip()
        self.assertTrue(self.base_url.startswith("http://127.0.0.1:"))

    def test_session_local_actor_and_shared_plan_version(self):
        path = "/api/plans/house"
        first, second = _Client(self.base_url), _Client(self.base_url)
        for client in (first, second):
            self.assertEqual(client.req("POST", "/api/login", {"pin": "2468"})[0], 200)
        original = first.req("GET", path)[1]
        second_view = second.req("GET", path)[1]
        actor = next(m["id"] for m in original["members"] if m["id"] != original["active_member_id"])
        self.assertEqual(first.req("GET", path + "?since=" + original["version"])[1], {"unchanged": True})
        changed = first.req("POST", path + "/members/active", {"member_id": actor})[1]["snapshot"]
        self.assertEqual(changed["active_member_id"], actor)
        self.assertNotEqual(changed["version"], original["version"])
        self.assertEqual(second.req("GET", path)[1]["active_member_id"], second_view["active_member_id"])
        rule = {"id": "shared", "name": "测试规则", "trigger": {"kind": "time", "hour": 8.5},
                "action_type": "device", "device_id": "living-lamp",
                "actions": [{"capability": "power", "value": True}]}
        self.assertEqual(first.req("POST", path + "/automations", rule)[0], 200)
        updated = second.req("GET", path + "?since=" + second_view["version"])[1]
        self.assertIn("shared", {r["id"] for r in updated["automations"]})
        self.assertIn("time", updated["rule_schema"]["triggers"])
        self.assertEqual(updated["active_member_id"], second_view["active_member_id"])

    def test_pass_scope_revocation_and_private_configuration(self):
        path = "/api/plans/house"
        owner, guest = _Client(self.base_url), _Client(self.base_url)
        owner.req("POST", "/api/login", {"pin": "2468"})
        grant = owner.req("POST", path + "/guest/pass", {"preset": "service"})[1]["guest_pass"]
        self.assertEqual(guest.req("POST", "/api/login", {"pin": grant["pin"]})[0], 200)
        snap = guest.req("GET", path)[1]
        self.assertNotIn("pin", snap["guest_pass"])
        self.assertFalse(snap["automations"])
        self.assertFalse(snap["scenes"])
        self.assertFalse(snap["members"])
        for suffix in ("/automations", "/scenes", "/export?format=json"):
            self.assertEqual(guest.req("GET", path + suffix)[0], 403)
        self.assertEqual(guest.req("GET", "/api/plans/apartment")[0], 403)
        self.assertEqual(owner.req("DELETE", path + "/guest/pass")[0], 200)
        self.assertIn(guest.req("GET", path)[0], (401, 403))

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
