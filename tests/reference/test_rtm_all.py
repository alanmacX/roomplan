# -*- coding: utf-8 -*-
"""Automated End-to-End Verification Suite covering RTM Test Cases TC01–TC14."""
from __future__ import annotations

import ast
import base64
import io
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest

from PIL import Image

DEMO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DEMO_ROOT))

import sys as _sys
from pathlib import Path as _Path
_sys.path.insert(0, str(_Path(__file__).resolve().parents[1] / "tests/reference"))
from backend.api.http_server import SmartHomeApp
from backend.common import Problem
from backend.strategy.jev_adapter import IntelligentRouterPolicy, JEVPerceptionInput, StubJEVModelProvider


class TestSmartHomeRTM(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / "test_home.sqlite3"
        self.app = SmartHomeApp(root=DEMO_ROOT, db_path=self.db_path)

    def tearDown(self) -> None:
        self.app.repo.db.close()
        self.tmp.cleanup()

    def test_tc01_tc02_asset_crud_csv_atomic_rollback_and_ref_integrity(self) -> None:
        ctrl = self.app.control_layer
        strat = self.app.strategy_layer
        with self.app.repo.lock, self.app.repo.db:
            csv_out = ctrl.export_items_csv("apartment", "admin")
            self.assertIn("living-lamp", csv_out)

            # Dirty CSV row #3 (out of bounds x=99999) must roll back entire batch!
            m_before = self.app.repo.read_model("apartment")
            count_before = len(m_before["plan"]["items"])
            bad_csv = "id,name,type,x,y\ngood-1,新台灯,lamp,300,200\nbad-2,越界灯,lamp,99999,200\n"
            with self.assertRaises(Problem) as ctx:
                ctrl.import_items_batch("apartment", m_before, {"format": "csv", "content": bad_csv}, "admin")
            self.assertIn("第 3 行校验失败", str(ctx.exception))
            m_after = self.app.repo.read_model("apartment")
            self.assertEqual(len(m_after["plan"]["items"]), count_before)

            # Valid CSV batch import succeeds atomically
            ok_csv = "id,name,type,x,y,power,level\nstudy-aux,书房辅灯,lamp,850,420,true,70\n"
            imported = ctrl.import_items_batch("apartment", m_after, {"format": "csv", "content": ok_csv}, "admin")
            self.assertEqual(imported, 1)

            # Referential integrity: create scene referencing study-aux, then try deleting without force -> 409!
            strat.upsert_scene("apartment", {
                "id": "study_focus",
                "name": "专注模式",
                "actions": [{"deviceId": "study-aux", "capability": "power", "value": True}]
            }, "admin")
            m_cur = self.app.repo.read_model("apartment")
            with self.assertRaises(Problem) as del_ctx:
                ctrl.remove_device("apartment", m_cur, "study-aux", "admin", force=False)
            self.assertEqual(del_ctx.exception.status, 409)

    def test_tc03_dynamic_device_type_registration_ocp(self) -> None:
        with self.app.repo.lock, self.app.repo.db:
            self.app.device_layer.register_type({
                "code": "dehumidifier",
                "name": "智能新风除湿机",
                "w": 45, "h": 40,
                "capabilities": [
                    {"key": "power", "label": "开关", "kind": "bool", "default": False},
                    {"key": "target_rh", "label": "目标湿度", "kind": "range", "min": 35, "max": 75, "unit": "%"},
                ]
            })
            types = self.app.device_layer.get_types()
            self.assertIn("dehumidifier", types)
            # Add an instance via batch import and control its custom capability!
            m = self.app.repo.read_model("apartment")
            self.app.control_layer.import_items_batch(
                "apartment", m,
                {"format": "csv", "content": "id,name,type,x,y\ndehum-1,客厅除湿机,dehumidifier,420,300\n"},
                "admin"
            )
            m = self.app.repo.read_model("apartment")
            res = self.app.control_layer.dispatch_command(
                "apartment", m, "dehum-1", {"capability": "target_rh", "value": 50}, role="admin"
            )
            self.assertEqual(res["result"], "ok")
            self.assertEqual(res["item"]["target_rh"], 50)

    def test_tc04_tc05_tc06_layout_mutex_and_async_faults(self) -> None:
        ctrl = self.app.control_layer
        with self.app.repo.lock, self.app.repo.db:
            # Blank custom floorplan build & persistence
            m_cust = self.app.repo.read_model("custom")
            new_plan = {
                **m_cust["plan"],
                "rooms": [{"id": "r1", "name": "自建客厅", "zone": "public", "p": [[20, 20], [420, 20], [420, 320], [20, 320]], "tag": [220, 60]}],
                "walls": [{"a": [20, 20], "b": [420, 20]}],
                "items": [{"id": "c-lamp", "name": "自建灯", "type": "lamp", "x": 180, "y": 160, "w": 36, "h": 36, "angle": 0}],
            }
            ctrl.replace_plan("custom", m_cust, {"plan": new_plan, "rev": m_cust["rev"]}, "admin")
            reloaded = self.app.repo.read_model("custom")
            self.assertEqual(len(reloaded["plan"]["items"]), 1)

            # Cross-attribute mutex: AC in '送风' mode locks 'target' temperature!
            m_apt = self.app.repo.read_model("apartment")
            ctrl.dispatch_command("apartment", m_apt, "living-ac", {"capability": "mode", "value": "送风"}, "admin")
            m_apt = self.app.repo.read_model("apartment")
            with self.assertRaises(Problem) as mutex_ctx:
                ctrl.dispatch_command("apartment", m_apt, "living-ac", {"capability": "target", "value": 23}, "admin")
            self.assertIn("锁定只读", str(mutex_ctx.exception))

            # Timeout & Offline fault injection preserve last confirmed Reported state!
            m_apt = self.app.repo.read_model("apartment")
            prev_lvl = next(x for x in m_apt["plan"]["items"] if x["id"] == "living-lamp")["level"]
            res_to = ctrl.dispatch_command("apartment", m_apt, "living-lamp", {"capability": "level", "value": 15, "outcome": "timeout"}, "admin")
            self.assertEqual(res_to["result"], "timeout")
            self.assertEqual(res_to["item"]["level"], prev_lvl)
            self.assertEqual(res_to["item"]["desired"]["level"], 15)

    def test_tc07_tc08_tc09_tc10_arbitration_climate_stale_and_anti_oscillation(self) -> None:
        strat = self.app.strategy_layer
        with self.app.repo.lock, self.app.repo.db:
            # TC07 + TC08: Home scene skips elder sleeping DND room & calculates summer hysteresis target
            m = self.app.repo.read_model("apartment")
            res_home = strat.trigger_scene("apartment", m, "home", "admin")
            self.assertIn("长辈次卧", res_home["skipped"])
            self.assertIn("滞回带", res_home["explanation"])

            # Spring + High Humidity (85%) conflict -> Dehumidify instead of natural ventilation!
            m = self.app.repo.read_model("apartment")
            strat.update_environment("apartment", m, {"climate": {"season": "春", "indoor": 23, "outdoor": 22, "humidity": 85}})
            m = self.app.repo.read_model("apartment")
            ac = next(x for x in m["plan"]["items"] if x["id"] == "living-ac")
            self.assertEqual(ac["mode"], "除湿")

            # TC09: Stale sensor fallback
            strat.update_environment("apartment", m, {"climate": {"season": "夏", "indoor": 39, "stale_sim": True}})
            m = self.app.repo.read_model("apartment")
            self.assertIn("传感陈旧降级告警", m["last_explanation"])

            # TC10: Anti-lux self-excitation! Study has low lux (90 lx) -> occupied turns lamp ON (level 75% -> adds lamp gain).
            # Even if total sensor lux rises to 190 lx because the lamp turned on, ambient_lux stays < 260 lx so lamp MUST NOT turn off!
            m = self.app.repo.read_model("apartment")
            strat.update_environment("apartment", m, {"set_room_autonomy": {"room": "study", "autonomy": "occupancy"}, "climate": {"stale_sim": False, "lux": 90}, "room": "study", "occupied": True})
            m = self.app.repo.read_model("apartment")
            study_lamp = next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")
            self.assertTrue(study_lamp["power"])
            strat.update_environment("apartment", m, {"climate": {"lux": 190}})
            m = self.app.repo.read_model("apartment")
            study_lamp_after = next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")
            self.assertTrue(study_lamp_after["power"], "Lamp must not oscillate off from its own light gain!")

    def test_tc11_tc12_tc13_tc14_multimodal_butler_rbac_and_layers(self) -> None:
        butler = self.app.butler_router
        ctrl = self.app.control_layer
        with self.app.repo.lock, self.app.repo.db:
            # TC11: Deterministic IntentSlotEngine < 50ms + E4 multi-turn focus anaphora + status Q&A
            m = self.app.repo.read_model("apartment")
            r1 = butler.handle_chat("apartment", m, {"text": "把客厅空调调到二十五度"}, "admin", "sess-test")
            self.assertEqual(r1["tier_used"], "slot_engine")
            self.assertLess(r1["latency_ms"], 50.0)
            self.assertIn("25", r1["reply"])
            self.assertEqual(len(r1["cards"]), 1)

            m = self.app.repo.read_model("apartment")
            r2 = butler.handle_chat("apartment", m, {"text": "再调高 1.5 度"}, "admin", "sess-test")
            self.assertEqual(r2["tier_used"], "slot_engine")
            self.assertEqual(r2["applied"][-1]["value"], 26.5)

            m = self.app.repo.read_model("apartment")
            r_qa = butler.handle_chat("apartment", m, {"text": "客厅现在多少度"}, "admin", "sess-test")
            self.assertEqual(r_qa["applied"], [])
            self.assertIn("°C", r_qa["reply"])

            # Ambiguous bare commands ("开灯" / "关灯") ALWAYS clarify even when active_room or prior focus exists!
            m = self.app.repo.read_model("apartment")
            r_amb_on = butler.handle_chat("apartment", m, {"text": "开灯", "active_room": "living"}, "admin", "sess-test")
            self.assertEqual(r_amb_on["applied"], [])
            self.assertGreaterEqual(len(r_amb_on.get("options", [])), 2)

            # Turn on 2 lamps, then say bare "关灯": must ask which light AND support typing "客厅" on next turn!
            m = self.app.repo.read_model("apartment")
            butler.handle_chat("apartment", m, {"text": "打开客厅和书房的灯"}, "admin", "sess-clarify")
            m = self.app.repo.read_model("apartment")
            r_amb_off = butler.handle_chat("apartment", m, {"text": "关灯", "active_room": "living"}, "admin", "sess-clarify")
            self.assertEqual(r_amb_off["applied"], [])
            self.assertIn("关哪", r_amb_off["reply"])
            self.assertGreaterEqual(len(r_amb_off.get("options", [])), 2)

            # Complete pending slot by typing just the room name "书房"!
            m = self.app.repo.read_model("apartment")
            r_fill = butler.handle_chat("apartment", m, {"text": "书房"}, "admin", "sess-clarify")
            self.assertEqual(len(r_fill["applied"]), 1)
            self.assertFalse(r_fill["applied"][0]["value"])

            # Topic-switch ellipsis ("那客厅呢") + Negation guard ("别开书房灯") + Compound clause + Exclusion!
            m = self.app.repo.read_model("apartment")
            r_ell = butler.handle_chat("apartment", m, {"text": "那客厅呢"}, "admin", "sess-clarify")
            self.assertEqual(len(r_ell["applied"]), 1)
            self.assertFalse(r_ell["applied"][0]["value"])

            m = self.app.repo.read_model("apartment")
            r_neg = butler.handle_chat("apartment", m, {"text": "别打开书房灯"}, "admin", "sess-clarify")
            self.assertEqual(r_neg["applied"], [])

            m = self.app.repo.read_model("apartment")
            r_cmp = butler.handle_chat("apartment", m, {"text": "打开客厅和走廊的灯，顺便把空调调到24度"}, "admin", "sess-cmp")
            self.assertGreaterEqual(len(r_cmp["applied"]), 3)

            m = self.app.repo.read_model("apartment")
            r_exc = butler.handle_chat("apartment", m, {"text": "除了客厅，其他灯全关掉"}, "admin", "sess-cmp")
            self.assertEqual(len(r_exc["applied"]), 1)

            # TC12a: Multimodal Indoor Room Camera frame analysis (dark frame -> turns on study lamp!)
            dark_img = Image.new("RGB", (64, 64), (35, 38, 44))
            buf = io.BytesIO()
            dark_img.save(buf, format="JPEG")
            b64_frame = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()

            m = self.app.repo.read_model("apartment")
            r_vlm = butler.handle_chat(
                "apartment", m,
                {"text": "你看我现在看书是不是太暗了？", "camera_frame": b64_frame, "camera_room": "study"},
                "admin", "sess-vlm"
            )
            self.assertEqual(r_vlm["tier_used"], "local_vlm")
            self.assertIn("视觉帧像素解析", r_vlm["explanation"])

            # TC12b: Offline fallback to IntentSlotEngine
            m = self.app.repo.read_model("apartment")
            r_fb = butler.handle_chat(
                "apartment", m,
                {"text": "打开客厅主灯", "router_mode": "force_offline"},
                "admin", "sess-fb"
            )
            self.assertIn(r_fb["tier_used"], ("slot_engine", "fallback"))

            # TC12c: Hallucination 45°C blocked by Control Layer Whitelist!
            m = self.app.repo.read_model("apartment")
            with self.assertRaises(Problem) as hal_ctx:
                butler.handle_chat("apartment", m, {"text": "调温", "router_mode": "inject_hallucination"}, "admin", "sess-hal")
            self.assertIn("白名单拦截", str(hal_ctx.exception))

            # TC12d: High-risk whole-home power-off requires secondary confirmToken
            m = self.app.repo.read_model("apartment")
            r_risk = butler.handle_chat("apartment", m, {"text": "把全屋所有电器都关掉"}, "admin", "sess-risk")
            self.assertTrue(r_risk["requires_confirm"])
            m = self.app.repo.read_model("apartment")
            c_res = ctrl.execute_confirmed_token("apartment", m, r_risk["confirm_token"], "admin")
            self.assertGreater(len(c_res["applied"]), 0)

            # TC13: Guest Spatial RBAC hides private bedrooms & blocks unauthorized control!
            snap_guest = ctrl.project_snapshot("apartment", "guest")
            guest_item_ids = {x["id"] for x in snap_guest["plan"]["items"]}
            self.assertNotIn("master-lamp", guest_item_ids)
            self.assertNotIn("elder-lamp", guest_item_ids)
            m = self.app.repo.read_model("apartment")
            with self.assertRaises(Problem) as rbac_ctx:
                ctrl.dispatch_command("apartment", m, "master-lamp", {"capability": "power", "value": True}, role="guest")
            self.assertEqual(rbac_ctx.exception.status, 403)

    def test_tc15_hassil_grammar_robustness_and_disambiguation_matrix(self) -> None:
        butler = self.app.butler_router
        with self.app.repo.lock, self.app.repo.db:
            # 1. Polite wrappers + BA / VO / Topic-Comment / Quantifier Chinese word-order matrix
            variants = [
                ("麻烦帮我把客厅主灯关一下好吗？", "living-lamp", "power", False),
                ("客厅灯打开吧谢谢", "living-lamp", "power", True),
                ("劳驾关掉客厅的灯", "living-lamp", "power", False),
                ("能不能帮我把客厅灯开启好不好", "living-lamp", "power", True),
                ("把客厅灯调到八成", "living-lamp", "level", 80),
                ("客厅主灯亮度一半", "living-lamp", "level", 50),
                ("客厅阳台窗帘拉开一半", "living-curtain", "position", 50),
                ("把客厅空调关一下", "living-ac", "power", False),
                ("客厅空调二十四度", "living-ac", "target", 24),
                ("把客厅空调调低两度", "living-ac", "target", 22),
            ]
            for idx, (utt, dev_id, cap, expected_val) in enumerate(variants):
                m = self.app.repo.read_model("apartment")
                res = butler.handle_chat("apartment", m, {"text": utt}, "admin", f"sess-var-{idx}")
                self.assertEqual(res["tier_used"], "slot_engine", utt)
                m_after = self.app.repo.read_model("apartment")
                dev = next(x for x in m_after["plan"]["items"] if x["id"] == dev_id)
                self.assertEqual(dev[cap], expected_val, utt)

            # 2. A-not-A & particle interrogatives MUST NOT toggle devices!
            interrogatives = ["客厅灯开没开？", "客厅主灯关没关", "客厅空调有没有开？", "客厅阳台窗帘拉上了吗？", "书房现在冷不冷"]
            for q in interrogatives:
                m_before = self.app.repo.read_model("apartment")
                res_q = butler.handle_chat("apartment", m_before, {"text": q}, "admin", "sess-interrog")
                self.assertEqual(res_q["applied"], [], f"Interrogative mutated state: {q}")

            # 3. Negation guards MUST NOT execute actions!
            for neg in ["先别关客厅灯", "千万不要把客厅空调关了", "不用打开玄关灯"]:
                m_n = self.app.repo.read_model("apartment")
                res_n = butler.handle_chat("apartment", m_n, {"text": neg}, "admin", "sess-neg")
                self.assertEqual(res_n["applied"], [], f"Negation mutated state: {neg}")

            # 4. Bare-command disambiguation + multi-turn slot completion + abort ("不用了")
            m = self.app.repo.read_model("house")
            r_bare = butler.handle_chat("house", m, {"text": "把灯关掉", "active_room": "living"}, "admin", "sess-house-bare")
            self.assertEqual(r_bare["applied"], [])
            self.assertIn("关哪", r_bare["reply"])
            m = self.app.repo.read_model("house")
            r_cancel = butler.handle_chat("house", m, {"text": "不用了"}, "admin", "sess-house-bare")
            self.assertEqual(r_cancel["applied"], [])

            # 5. Per-room micro-climate Q&A differentiates cold AC room vs warm room
            m_h = self.app.repo.read_model("house")
            q_study = butler.handle_chat("house", m_h, {"text": "书房现在多少度"}, "admin", "sess-temp")
            q_kitch = butler.handle_chat("house", m_h, {"text": "厨房现在多少度"}, "admin", "sess-temp")
            self.assertIn("21.4°C", q_study["reply"])
            self.assertNotEqual(q_study["reply"], q_kitch["reply"])

    def test_tc16_home_agent_harness_multistep_orchestration(self) -> None:
        butler = self.app.butler_router
        with self.app.repo.lock, self.app.repo.db:
            # 1. Superlative chain on 11-room Apple RoomPlan (`house`):
            #    "找到最亮的灯关掉，然后看看哪个房间最冷，把那里的空调关了"
            #    Initial house state: living-lamp=85% ON, bed-lamp=45% ON; scan-ac-bed3 (书房空调)=21°C ON (21.4°C coldest)
            m = self.app.repo.read_model("house")
            res1 = butler.handle_chat(
                "house", m,
                {"text": "找到最亮的灯关掉，然后看看哪个房间最冷，把那里的空调关了"},
                "admin", "sess-harness-1",
            )
            self.assertEqual(res1["tier_used"], "home_harness")
            self.assertGreaterEqual(len(res1.get("trace", [])), 4)
            m_after = self.app.repo.read_model("house")
            liv_lp = next(x for x in m_after["plan"]["items"] if x["id"] == "living-lamp")
            bed_lp = next(x for x in m_after["plan"]["items"] if x["id"] == "bed-lamp")
            study_ac = next(x for x in m_after["plan"]["items"] if x["id"] == "scan-ac-bed3")
            self.assertFalse(liv_lp["power"], "Brightest lamp (living-lamp 85%) should be turned off")
            self.assertTrue(bed_lp["power"], "Dimmer lamp (bed-lamp 45%) should remain untouched")
            self.assertFalse(study_ac["power"], "Coldest room AC (scan-ac-bed3) should be turned off")

            # 2. Cross-room brightness sync + conditional check on `apartment`:
            m_apt = self.app.repo.read_model("apartment")
            res2 = butler.handle_chat(
                "apartment", m_apt,
                {"text": "把玄关的灯调到跟客厅灯一样亮，如果厨房超过30度就把最热的房间空调开到24度"},
                "admin", "sess-harness-2",
            )
            self.assertEqual(res2["tier_used"], "home_harness")
            self.assertGreaterEqual(len(res2.get("trace", [])), 3)
            m_apt_after = self.app.repo.read_model("apartment")
            entry_lp = next(x for x in m_apt_after["plan"]["items"] if x["id"] == "entry-lamp")
            self.assertTrue(entry_lp["power"])
            self.assertEqual(entry_lp["level"], 80)

            # 3. Occupancy-filtered sweep ("把所有没人房间的灯关掉")
            m_occ = self.app.repo.read_model("apartment")
            m_occ["occupied"] = {"living": True, "entry": False}
            self.app.repo.write_model("apartment", m_occ)
            m_occ = self.app.repo.read_model("apartment")
            res3 = butler.handle_chat(
                "apartment", m_occ,
                {"text": "把所有没人房间的灯关掉"},
                "admin", "sess-harness-3",
            )
            self.assertEqual(res3["tier_used"], "home_harness")
            m_occ_after = self.app.repo.read_model("apartment")
            self.assertTrue(next(x for x in m_occ_after["plan"]["items"] if x["id"] == "living-lamp")["power"])
            self.assertFalse(next(x for x in m_occ_after["plan"]["items"] if x["id"] == "entry-lamp")["power"])

    def test_tc17_auto_manual_cooperative_control_balance(self) -> None:
        ctrl = self.app.control_layer
        strat = self.app.strategy_layer
        butler = self.app.butler_router
        with self.app.repo.lock, self.app.repo.db:
            # 1. Case A (Zero-Fallback Manual OFF while inside room):
            #    Turning light OFF enters `manual` -> never overridden by lux/occupancy, AND NEVER falls back on exit!
            m = self.app.repo.read_model("apartment")
            strat.update_environment("apartment", m, {"set_room_autonomy": {"room": "study", "autonomy": "occupancy"}, "climate": {"lux": 85}, "room": "study", "occupied": True})
            m = self.app.repo.read_model("apartment")
            self.assertTrue(next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")["power"])

            ctrl.dispatch_command("apartment", m, "study-lamp", {"capability": "power", "value": False}, role="admin")
            snap = ctrl.project_snapshot("apartment", "admin")
            self.assertEqual(snap["device_overrides"]["study-lamp"]["kind"], "manual")

            # Even 2h later while occupied, light MUST stay OFF!
            m = self.app.repo.read_model("apartment")
            strat.evaluate_ambient_and_occupancy("apartment", m, now=time.time() + 7200)
            self.assertFalse(next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")["power"])

            # Device Independence: study-ac in the SAME room still responds to climate automation!
            strat.update_environment("apartment", m, {"climate": {"season": "春", "indoor": 23, "humidity": 85}})
            m = self.app.repo.read_model("apartment")
            self.assertEqual(next(x for x in m["plan"]["items"] if x["id"] == "study-ac")["mode"], "除湿")

            # Exiting study (`occupied=False`) must NOT silently clear `manual` (no implicit fallback)!
            strat.update_environment("apartment", m, {"room": "study", "occupied": False})
            self.assertEqual(ctrl.project_snapshot("apartment", "admin")["device_overrides"]["study-lamp"]["kind"], "manual")
            m = self.app.repo.read_model("apartment")
            strat.update_environment("apartment", m, {"climate": {"lux": 75}, "room": "study", "occupied": True})
            m = self.app.repo.read_model("apartment")
            self.assertFalse(next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")["power"])

            # 2. Case B (User's Corridor/Room Energy-Saving Rule vs Manual ON — Zero Vacancy Fallback!):
            #    Manually turning study-lamp ON & dimming to 40% holds MANUAL even in bright daylight
            #    AND even when vacant for 60s (10x delay=6s), until explicit release or scene switch!
            ctrl.dispatch_command("apartment", m, "study-lamp", {"capability": "power", "value": True}, role="admin")
            m = self.app.repo.read_model("apartment")
            ctrl.dispatch_command("apartment", m, "study-lamp", {"capability": "level", "value": 40}, role="admin")
            m = self.app.repo.read_model("apartment")
            strat.update_environment("apartment", m, {"climate": {"lux": 420}})
            m = self.app.repo.read_model("apartment")
            self.assertTrue(next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")["power"])

            t0 = time.time()
            strat.update_environment("apartment", m, {"delay": 6, "room": "study", "occupied": False})
            m = self.app.repo.read_model("apartment")
            strat.evaluate_ambient_and_occupancy("apartment", m, now=t0 + 60.0)
            self.app.repo.write_model("apartment", m)
            lp_manual = next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")
            self.assertTrue(lp_manual["power"], "MANUAL light MUST NEVER fall back to vacancy auto-off!")
            self.assertEqual(lp_manual["level"], 40, "MANUAL light MUST NOT pre-dim while vacant!")

            # 3. Case C (Releasing back to AUTO restores occupancy auto-on + two-stage grace auto-off):
            butler.handle_chat("apartment", m, {"text": "恢复书房自动控制"}, "admin", "sess-auto")
            m = self.app.repo.read_model("apartment")
            self.assertNotIn("study-lamp", m.get("device_overrides", {}))
            strat.update_environment("apartment", m, {"climate": {"lux": 75}, "room": "study", "occupied": True})
            m = self.app.repo.read_model("apartment")
            self.assertTrue(next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")["power"])

            t1 = time.time()
            strat.update_environment("apartment", m, {"delay": 6, "room": "study", "occupied": False})
            m = self.app.repo.read_model("apartment")
            strat.evaluate_ambient_and_occupancy("apartment", m, now=t1 + 4.5)
            self.app.repo.write_model("apartment", m)
            lp_grace = next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")
            self.assertTrue(lp_grace["power"])
            self.assertLess(lp_grace["level"], 75)

            strat.evaluate_ambient_and_occupancy("apartment", m, now=t1 + 6.5)
            self.app.repo.write_model("apartment", m)
            lp_off = next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")
            self.assertFalse(lp_off["power"])
            self.assertGreaterEqual(lp_off["level"], 40)

            # 4. Case D (Manual AC & Yielding Automations + Scene Release + Lutron Vacancy Mode):
            ctrl.dispatch_command("apartment", m, "living-ac", {"capability": "mode", "value": "制冷"}, role="admin")
            m = self.app.repo.read_model("apartment")
            ctrl.dispatch_command("apartment", m, "living-ac", {"capability": "target", "value": 23}, role="admin")
            self.assertEqual(ctrl.project_snapshot("apartment", "admin")["device_overrides"]["living-ac"]["kind"], "manual")
            m = self.app.repo.read_model("apartment")
            strat.update_environment("apartment", m, {"climate": {"season": "夏", "indoor": 32, "humidity": 75}})
            m = self.app.repo.read_model("apartment")
            self.assertEqual(next(x for x in m["plan"]["items"] if x["id"] == "living-ac")["target"], 23)
            # Switching scene to 'sleep' releases `manual` hold cleanly!
            strat.trigger_scene("apartment", m, "sleep", "admin")
            self.assertNotIn("living-ac", ctrl.project_snapshot("apartment", "admin")["device_overrides"])

            # Lutron Vacancy Mode ('仅离场关'): entering AUTO room does NOT auto-turn-on light!
            m = self.app.repo.read_model("apartment")
            butler.handle_chat("apartment", m, {"text": "恢复书房自动控制"}, "admin", "sess-vac")
            m = self.app.repo.read_model("apartment")
            ctrl.dispatch_command("apartment", m, "study-lamp", {"capability": "power", "value": False}, role="admin")
            m = self.app.repo.read_model("apartment")
            strat.update_environment("apartment", m, {"release_device": "study-lamp", "climate": {"lux": 60}, "set_room_autonomy": {"room": "study", "autonomy": "vacancy"}, "room": "study", "occupied": True})
            m = self.app.repo.read_model("apartment")
            self.assertFalse(next(x for x in m["plan"]["items"] if x["id"] == "study-lamp")["power"])

    def test_tc18_scenes_guest_pass_log_undo_and_inspection(self) -> None:
        ctrl = self.app.control_layer
        strat = self.app.strategy_layer
        butler = self.app.butler_router
        with self.app.repo.lock, self.app.repo.db:
            # 1) Arriving ("快到家"): global security disarm + AC pre-cool without turning on lights
            m = self.app.repo.read_model("apartment")
            strat.trigger_scene("apartment", m, "away", role="admin")
            self.assertEqual(m["security"], "armed")
            strat.trigger_scene("apartment", m, "arriving", role="admin")
            self.assertEqual(m["security"], "disarmed")
            self.assertFalse(next(x for x in m["plan"]["items"] if x["id"] == "living-lamp")["power"])

            # 2) Temporary activity scene entry snapshot + 1-tap exit restore
            ctrl.dispatch_command("apartment", m, "living-lamp", {"capability": "power", "value": True}, role="admin")
            ctrl.dispatch_command("apartment", m, "living-lamp", {"capability": "level", "value": 88}, role="admin")
            m = self.app.repo.read_model("apartment")
            strat.upsert_scene("apartment", {
                "id": "movie_test", "name": "客厅观影", "kind": "activity",
                "actions": [{"deviceId": "living-lamp", "capability": "power", "value": False, "delay_sec": 0}]
            }, role="admin")
            strat.trigger_scene("apartment", m, "movie_test", role="admin")
            self.assertFalse(next(x for x in m["plan"]["items"] if x["id"] == "living-lamp")["power"])
            strat.exit_activity("apartment", m, "movie_test", role="admin")
            self.assertTrue(next(x for x in m["plan"]["items"] if x["id"] == "living-lamp")["power"])

            # 3) Multi-device voice command produces suggest_scene
            m = self.app.repo.read_model("apartment")
            r_multi = butler.handle_chat("apartment", m, {"text": "关闭客厅灯，顺便把客厅空调调到25度"}, "admin", "sess-sug")
            self.assertIsNotNone(r_multi.get("suggest_scene"))

            # 4) Guest Pass + temp bounds + Review & Grant 1-time request
            m = self.app.repo.read_model("apartment")
            gp = ctrl.create_guest_pass("apartment", m, {"preset": "party", "hours": 4}, role="admin")
            self.assertEqual(len(gp["pin"]), 4)
            with self.assertRaises(Problem):
                ctrl.dispatch_command("apartment", m, "living-ac", {"capability": "target", "value": 19}, role="guest")
            req = ctrl.submit_guest_request("apartment", m, {
                "summary": "客厅空调临时调至21°C",
                "actions": [{"deviceId": "living-ac", "capability": "target", "value": 21}]
            })
            ctrl.review_guest_request("apartment", m, req["req_id"], True, role="admin")
            self.assertEqual(next(x for x in m["plan"]["items"] if x["id"] == "living-ac")["target"], 21)

            # 5) Explainable log cause query + 1-tap undo + home inspection
            m = self.app.repo.read_model("apartment")
            r_log = butler.handle_chat("apartment", m, {"text": "刚刚客厅灯怎么变了？"}, "admin", "sess-log")
            self.assertIn("变动记录", r_log["reply"])
            self.assertIsNotNone(r_log.get("undo_entry"))
            ctrl.undo_change("apartment", m, r_log["undo_entry"]["id"], role="admin")

            m = self.app.repo.read_model("apartment")
            m["occupied"]["study"] = False
            ctrl.dispatch_command("apartment", m, "study-ac", {"capability": "power", "value": True}, role="admin")
            alert = strat.run_home_inspection("apartment", m, force=True)
            self.assertIsNotNone(alert)
            strat.apply_inspection("apartment", m, role="admin")
            self.assertFalse(next(x for x in m["plan"]["items"] if x["id"] == "study-ac")["power"])

    def test_tc19_matter_clusters_scene_preview_and_automations(self) -> None:
        with self.app.repo.lock, self.app.repo.db:
            ctrl = self.app.control_layer
            strat = self.app.strategy_layer
            dev = ctrl.device_layer

            # 1) Matter clusters, participation & automation_roles on builtin & custom types
            types = dev.get_types()
            self.assertEqual(types["ac"]["participation"], {"cap": "power", "on": True, "off": False})
            self.assertEqual(types["curtain"]["participation"], {"cap": "position", "on": 80, "off": 0})
            self.assertTrue(any(c["id"] == "0x0201" for c in types["ac"]["clusters"]))

            reg = dev.register_type({
                "code": "purifier_m",
                "name": "客厅空气净化器",
                "category": "appliance",
                "capabilities": [
                    {"key": "power", "label": "电源", "kind": "bool", "default": False},
                    {"key": "mode", "label": "模式", "kind": "enum", "options": ["自动", "静音", "强力"]},
                    {"key": "fan_level", "label": "档位", "kind": "range", "min": 1, "max": 5, "unit": "档"},
                ],
            })
            self.assertIn("air_purifier", reg["purifier_m"]["automation_roles"])

            # 2) Unsaved scene preview does NOT mutate persisted DB model
            m_before = self.app.repo.read_model("apartment")
            prev_living_power = next(x for x in m_before["plan"]["items"] if x["id"] == "living-lamp")["power"]
            res_prev = strat.trigger_scene(
                "apartment", m_before, "__new__", role="admin", preview=True,
                draft={
                    "name": "临时预览",
                    "actions": [{"deviceId": "living-lamp", "capability": "power", "value": not prev_living_power, "delay_sec": 0}],
                },
            )
            self.assertIn("sim_model", res_prev)
            self.assertEqual(
                next(x for x in res_prev["sim_model"]["plan"]["items"] if x["id"] == "living-lamp")["power"],
                not prev_living_power,
            )
            m_after = self.app.repo.read_model("apartment")
            self.assertEqual(
                next(x for x in m_after["plan"]["items"] if x["id"] == "living-lamp")["power"],
                prev_living_power,
            )

            # 3) Built-in scene reset restores group_actions defaults
            strat.upsert_scene("apartment", {"id": "away", "name": "离家改", "group_actions": [], "actions": []}, role="admin")
            self.assertEqual(len(self.app.repo.read_scenes("apartment")["away"].get("group_actions", [])), 0)
            restored = strat.reset_scene("apartment", self.app.repo.read_model("apartment"), "away", role="admin")
            self.assertEqual(restored["name"], "离家")
            self.assertGreaterEqual(len(restored.get("group_actions", [])), 2)

            # 4) Data-driven automation rules match paired Matter purifier by automation_roles
            m = self.app.repo.read_model("apartment")
            added = ctrl.add_device_to_room("apartment", m, {"room_id": "living", "type": "purifier_m", "name": "主厅净化器"}, role="admin")
            m = self.app.repo.read_model("apartment")
            m["climate"]["pm25"] = 95
            note = strat.evaluate_environmental_appliances("apartment", m)
            self.assertIsNotNone(note)
            pur_item = next(x for x in m["plan"]["items"] if x["id"] == added["id"])
            self.assertTrue(pur_item["power"])
            self.assertEqual(pur_item["mode"], "强力")

            # Toggle rule off -> reset brings it back
            strat.upsert_automation("apartment", {"id": "auto_pm25_purify", "name": "空气偏重自动净化", "enabled": False}, role="admin")
            self.assertFalse(next(r for r in self.app.repo.read_automations("apartment") if r["id"] == "auto_pm25_purify")["enabled"])
            rules = strat.reset_automations("apartment", role="admin")
            self.assertTrue(next(r for r in rules if r["id"] == "auto_pm25_purify")["enabled"])

    def test_tc20_group_actions_overrides_three_part_rules_and_sunset_edge(self) -> None:
        ctrl = self.app.control_layer
        strat = self.app.strategy_layer
        with self.app.repo.lock, self.app.repo.db:
            # 1) Newly paired lamp joins 'away' via group_actions automatically without editing 'away'
            m = self.app.repo.read_model("apartment")
            floor_lamp = ctrl.add_device_to_room("apartment", m, {"room_id": "living", "type": "lamp", "name": "客厅落地灯"}, role="admin")
            m = self.app.repo.read_model("apartment")
            ctrl.dispatch_command("apartment", m, floor_lamp["id"], {"capability": "power", "value": True}, role="admin")
            m = self.app.repo.read_model("apartment")
            strat.trigger_scene("apartment", m, "away", role="admin")
            m = self.app.repo.read_model("apartment")
            self.assertFalse(next(x for x in m["plan"]["items"] if x["id"] == floor_lamp["id"])["power"])

            # 2) Explicit delayed override on entry-lamp supersedes group immediate off & can be superseded by manual op
            strat.upsert_scene("apartment", {
                "id": "away",
                "name": "离家",
                "group_actions": [{"id": "ga_away_off", "scope": "whole_home", "role": "all", "caps": {"power": False}, "delay_sec": 0}],
                "actions": [{"deviceId": "entry-lamp", "capability": "power", "value": False, "delay_sec": 30}],
            }, role="admin")
            m = self.app.repo.read_model("apartment")
            ctrl.dispatch_command("apartment", m, "entry-lamp", {"capability": "power", "value": True}, role="admin")
            m = self.app.repo.read_model("apartment")
            strat.trigger_scene("apartment", m, "away", role="admin")
            m = self.app.repo.read_model("apartment")
            self.assertTrue(next(x for x in m["plan"]["items"] if x["id"] == "entry-lamp")["power"])
            self.assertTrue(any(j["deviceId"] == "entry-lamp" and j.get("activation_id") for j in m["delayed_queue"]))

            # Resident manually interacts with entry-lamp AFTER activation -> supersedes delayed off
            time.sleep(0.02)
            ctrl.dispatch_command("apartment", m, "entry-lamp", {"capability": "level", "value": 90}, role="admin")
            m = self.app.repo.read_model("apartment")
            for job in m["delayed_queue"]:
                job["run_at"] = time.time() - 1
            self.app.repo.write_model("apartment", m)
            strat.tick_background()
            m = self.app.repo.read_model("apartment")
            self.assertTrue(next(x for x in m["plan"]["items"] if x["id"] == "entry-lamp")["power"])
            self.assertEqual(next(x for x in m["plan"]["items"] if x["id"] == "entry-lamp")["level"], 90)

            # 3) Partial capability scene action leaves untouched device attributes (fan_speed) intact
            m = self.app.repo.read_model("apartment")
            ctrl.dispatch_command("apartment", m, "living-ac", {"capability": "fan_speed", "value": "强风"}, role="admin")
            strat.upsert_scene("apartment", {
                "id": "partial_cool",
                "name": "局部制冷",
                "kind": "activity",
                "actions": [
                    {"deviceId": "living-ac", "capability": "power", "value": True, "delay_sec": 0},
                    {"deviceId": "living-ac", "capability": "target", "value": 24, "delay_sec": 0},
                ],
            }, role="admin")
            m = self.app.repo.read_model("apartment")
            strat.trigger_scene("apartment", m, "partial_cool", role="admin")
            m = self.app.repo.read_model("apartment")
            ac = next(x for x in m["plan"]["items"] if x["id"] == "living-ac")
            self.assertEqual(ac["target"], 24)
            self.assertEqual(ac["fan_speed"], "强风")

            # 4) auto_sleep_corridor governs sleep corridor nightlight (enabled / disabled / custom level)
            m = self.app.repo.read_model("apartment")
            strat.trigger_scene("apartment", m, "sleep", role="admin")
            strat.upsert_automation("apartment", {
                "id": "auto_sleep_corridor",
                "name": "睡眠起夜走廊夜灯",
                "enabled": True,
                "trigger": {"kind": "occupancy", "room": "corridor", "state": "occupied"},
                "conditions": [{"kind": "mode", "value": "sleep"}],
                "action_type": "cluster_role",
                "target_role": "lighting",
                "scope": "corridor",
                "actions": [
                    {"capability": "power", "value": True},
                    {"capability": "level", "value": 20},
                    {"capability": "color_temp", "value": "暖白"},
                ],
            }, role="admin")
            m = self.app.repo.read_model("apartment")
            ctrl.dispatch_command("apartment", m, "entry-lamp", {"capability": "power", "value": False}, role="admin")
            m = self.app.repo.read_model("apartment")
            m.get("device_overrides", {}).pop("entry-lamp", None)
            self.app.repo.write_model("apartment", m)
            strat.update_environment("apartment", m, {"room": "entry", "occupied": True})
            m = self.app.repo.read_model("apartment")
            entry_l = next(x for x in m["plan"]["items"] if x["id"] == "entry-lamp")
            self.assertTrue(entry_l["power"])
            self.assertEqual(entry_l["level"], 20)

            # Disabling auto_sleep_corridor stops corridor auto-on in sleep mode
            strat.upsert_automation("apartment", {"id": "auto_sleep_corridor", "name": "睡眠起夜走廊夜灯", "enabled": False}, role="admin")
            m = self.app.repo.read_model("apartment")
            ctrl.dispatch_command("apartment", m, "entry-lamp", {"capability": "power", "value": False}, role="admin")
            m = self.app.repo.read_model("apartment")
            m.get("device_overrides", {}).pop("entry-lamp", None)
            m["occupied"]["entry"] = False
            self.app.repo.write_model("apartment", m)
            strat.update_environment("apartment", m, {"room": "entry", "occupied": True})
            m = self.app.repo.read_model("apartment")
            self.assertFalse(next(x for x in m["plan"]["items"] if x["id"] == "entry-lamp")["power"])

            # 5) auto_sunset_shade fires ONCE on 18.5 crossing, respects mode_not: away, and never loops
            m = self.app.repo.read_model("apartment")
            strat.trigger_scene("apartment", m, "home", role="admin")
            m = self.app.repo.read_model("apartment")
            ctrl.dispatch_command("apartment", m, "living-curtain", {"capability": "position", "value": 85}, role="admin")
            m = self.app.repo.read_model("apartment")
            m.get("device_overrides", {}).pop("living-curtain", None)
            m["climate"]["sim_hour"] = 17.5
            self.app.repo.write_model("apartment", m)
            # Cross 18.5 -> closes shade to 20%
            strat.update_environment("apartment", m, {"climate": {"sim_hour": 19.0}})
            m = self.app.repo.read_model("apartment")
            self.assertEqual(next(x for x in m["plan"]["items"] if x["id"] == "living-curtain")["position"], 20)
            # User re-opens curtain at 19:15, advancing clock to 20:00 MUST NOT re-fire sunset rule!
            ctrl.dispatch_command("apartment", m, "living-curtain", {"capability": "position", "value": 65}, role="admin")
            m = self.app.repo.read_model("apartment")
            m.get("device_overrides", {}).pop("living-curtain", None)
            self.app.repo.write_model("apartment", m)
            strat.update_environment("apartment", m, {"climate": {"sim_hour": 20.0}})
            m = self.app.repo.read_model("apartment")
            self.assertEqual(next(x for x in m["plan"]["items"] if x["id"] == "living-curtain")["position"], 65)

    def test_tc14_unidirectional_five_layer_architecture(self) -> None:
        allowed = {
            "data": {"common", "data"},
            "device": {"common", "data", "device"},
            "control": {"common", "data", "device", "control"},
            "strategy": {"common", "data", "device", "control", "strategy"},
            "api": {"common", "data", "device", "control", "strategy", "api"},
        }
        for layer, ok_deps in allowed.items():
            for py in (DEMO_ROOT / "tests/reference/backend" / layer).glob("*.py"):
                tree = ast.parse(py.read_text(encoding="utf-8"))
                for node in ast.walk(tree):
                    if isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("backend."):
                        dep = node.module.split(".")[1]
                        self.assertIn(dep, ok_deps, f"Illegal reverse/cross-layer import: {layer} -> {dep}")

    def test_tc21_full_hardware_catalog_cascade_and_jev_stage(self) -> None:
        ctrl = self.app.control_layer
        strat = self.app.strategy_layer
        butler = self.app.butler_router
        dev = self.app.device_layer

        types = dev.get_types()
        for code in ("lock", "outlet", "purifier", "dehumidifier", "humidifier", "floor_heat", "fan", "speaker", "vacuum"):
            self.assertIn(code, types, f"{code} should be registered in default Matter hardware catalog")
            self.assertTrue(types[code].get("cap_meta"), f"{code} should carry cap_meta")

        # JEV Apple Silicon MLX BGE-small-zh Binary Router status & routing verification
        r_stat = butler.get_router_status()
        self.assertTrue(r_stat["jev_online"])
        self.assertEqual(r_stat["stage"], "jev_mlx_active")
        jev_model = r_stat.get("jev_model") or {}
        self.assertEqual(jev_model.get("backend"), "mlx_apple_silicon")
        self.assertEqual(jev_model.get("backbone"), "BAAI/bge-small-zh-v1.5")
        self.assertTrue(jev_model.get("zero_manual_rules"))
        self.assertLess(jev_model.get("weights_kb", 9999), 3000)

        for utt, exp_route in (
            ("把客厅灯调成暖白 60%", "local_rules"),
            ("我回来了", "local_rules"),
            ("奶奶睡了", "local_rules"),
            ("关灯", "local_rules"),
            ("现在哪个房间最热，如果超过26度就把那间空调调到25度", "llm_harness"),
            ("开灯，关空调", "llm_harness"),
            ("我快热化了", "llm_harness"),
            ("随便聊聊", "llm_harness"),
            ("灯太晃眼了", "llm_harness"),
        ):
            j_res = butler.jev_provider.predict(JEVPerceptionInput(text=utt))
            self.assertEqual(j_res.route_target, exp_route, utt)
            self.assertEqual(set(j_res.probs.keys()), {"local_rules", "llm_harness"})
            self.assertAlmostEqual(sum(j_res.probs.values()), 1.0, places=2)
            if exp_route == "local_rules":
                self.assertGreaterEqual(j_res.confidence, 0.85, utt)
            self.assertLess(j_res.latency_ms, 50.0, utt)

        # StubJEVModelProvider backward-compatibility check when injected explicitly
        stub_policy = IntelligentRouterPolicy(StubJEVModelProvider(), llm_available_fn=lambda: False)
        stub_stat = stub_policy.get_status()
        self.assertFalse(stub_stat["jev_online"])
        self.assertEqual(stub_stat["stage"], "next_stage_reserved")

        with self.app.repo.lock, self.app.repo.db:
            m = self.app.repo.read_model("apartment")
            # Generic CSV import supporting lock + fan capabilities directly
            csv_txt = (
                "id,name,type,room,locked,auto_lock,fan_speed,oscillate\n"
                "entry-lock,玄关门锁,lock,玄关,true,true,,\n"
                "study-fan,书房落地扇,fan,书房,,,3,true\n"
            )
            imported = ctrl.import_items_batch("apartment", m, {"format": "csv", "content": csv_txt, "mode": "merge"}, role="admin")
            self.assertEqual(imported, 2)
            m = self.app.repo.read_model("apartment")

            # Guest cannot operate smart lock (403)
            with self.assertRaises(Problem) as g_err:
                ctrl.dispatch_command("apartment", m, "entry-lock", {"capability": "locked", "value": False}, role="guest")
            self.assertEqual(g_err.exception.status, 403)

            # High-risk door unlock through Mini-Home-Harness returns confirm token -> confirm executes
            prev_key = os.environ.pop("DEEPSEEK_API_KEY", None)
            try:
                res_hr = butler.handle_chat(
                    "apartment", m,
                    {"text": "把玄关门锁打开", "router_mode": "auto"},
                    "admin", "sess-lock-hr",
                )
            finally:
                if prev_key is not None:
                    os.environ["DEEPSEEK_API_KEY"] = prev_key
            self.assertTrue(res_hr["requires_confirm"])
            self.assertTrue(res_hr["confirm_token"])
            m = self.app.repo.read_model("apartment")
            self.assertTrue(next(x for x in m["plan"]["items"] if x["id"] == "entry-lock")["locked"])

            ctrl.execute_confirmed_token("apartment", m, res_hr["confirm_token"], role="admin")
            m = self.app.repo.read_model("apartment")
            self.assertFalse(next(x for x in m["plan"]["items"] if x["id"] == "entry-lock")["locked"])

            # Cascade cleanup check on force delete: overrides, scenes, and automations referencing device are purged
            ctrl.dispatch_command("apartment", m, "study-fan", {"capability": "fan_speed", "value": 4}, role="admin")
            m = self.app.repo.read_model("apartment")
            self.assertIn("study-fan", m.get("device_overrides", {}))
            strat.upsert_scene("apartment", {
                "id": "sc_fan_test", "name": "扇风测试", "kind": "activity", "scope": "rooms",
                "actions": [{"deviceId": "study-fan", "capability": "power", "value": True, "delay_sec": 0}],
            }, role="admin")
            ctrl.remove_device("apartment", m, "study-fan", role="admin", force=True)
            m = self.app.repo.read_model("apartment")
            self.assertNotIn("study-fan", m.get("device_overrides", {}))
            sc_after = self.app.repo.read_scenes("apartment")["sc_fan_test"]
            self.assertEqual(sc_after["actions"], [])

            # Sandboxed SQL log query: aggregation, guest RBAC filtering, and SQL injection blocking
            agg_rows = self.app.repo.query_events_sql(
                "apartment",
                "SELECT device, COUNT(*) AS cnt FROM logs WHERE device IS NOT NULL GROUP BY device ORDER BY cnt DESC LIMIT 5",
            )
            self.assertTrue(len(agg_rows) >= 1 and agg_rows[0]["cnt"] >= 1)

            # Guest must NOT see private bedroom device logs (e.g. master-lamp)
            ctrl.dispatch_command("apartment", m, "master-lamp", {"capability": "power", "value": True}, role="admin")
            guest_vis = ctrl.project_snapshot("apartment", "guest")["plan"]
            guest_devs = [it["id"] for it in guest_vis["items"]]
            guest_logs = self.app.repo.query_events_sql(
                "apartment",
                "SELECT device, message FROM logs WHERE device='master-lamp'",
                allowed_devices=guest_devs,
            )
            self.assertEqual(guest_logs, [])

            for bad_sql in (
                "DELETE FROM events",
                "SELECT * FROM plans",
                "SELECT 1; DROP TABLE events",
                "SELECT * FROM logs -- comment",
            ):
                with self.assertRaises(Problem):
                    self.app.repo.query_events_sql("apartment", bad_sql)

            # 1-hour actor attribution decay: retained within 3600s, redacted > 3600s in both query_events & query_events_sql
            members = m.get("members") or []
            if members:
                target_mb = members[0]
                ctrl.dispatch_command(
                    "apartment", m, "living-lamp",
                    {"capability": "power", "value": False},
                    role="admin", actor_id=target_mb["id"],
                )
                recent_evs = self.app.repo.query_events("apartment", "living-lamp", limit=5)
                self.assertEqual(recent_evs[0]["actor"], target_mb["name"])
                self.assertFalse(recent_evs[0]["actor_redacted"])
                self.assertIn(f"{target_mb['name']} · ", recent_evs[0]["message"])

                future_now = float(recent_evs[0]["ts"]) + 3660.0
                aged_evs = self.app.repo.query_events("apartment", "living-lamp", limit=5, now=future_now)
                self.assertIsNone(aged_evs[0]["actor"])
                self.assertTrue(aged_evs[0]["actor_redacted"])
                self.assertNotIn(f"{target_mb['name']} · ", aged_evs[0]["message"])

                aged_sql = self.app.repo.query_events_sql(
                    "apartment",
                    "SELECT device, actor, message FROM logs WHERE device='living-lamp' ORDER BY id DESC LIMIT 1",
                    now=future_now,
                )
                self.assertEqual(len(aged_sql), 1)
                self.assertNotIn("actor", aged_sql[0])  # NULL actor is omitted
                self.assertNotIn(f"{target_mb['name']} · ", aged_sql[0]["message"])

            # Per-member short-term session context isolation (10-min TTL, strict cross-member & guest isolation)
            prev_k2 = os.environ.pop("DEEPSEEK_API_KEY", None)
            try:
                butler.handle_chat("apartment", m, {"text": "把客厅灯调到60%", "active_member_id": "dad"}, "admin", "sess-iso")
                butler.handle_chat("apartment", m, {"text": "把书房空调开到25度", "active_member_id": "son"}, "admin", "sess-iso")
                butler.handle_chat("apartment", m, {"text": "把客厅窗帘关一半"}, "guest", "sess-iso")
            finally:
                if prev_k2 is not None:
                    os.environ["DEEPSEEK_API_KEY"] = prev_k2

            k_dad = butler._scoped_session_key("sess-iso", "apartment", "admin", "dad", m)
            k_son = butler._scoped_session_key("sess-iso", "apartment", "admin", "son", m)
            k_guest = butler._scoped_session_key("sess-iso", "apartment", "guest", None, m)
            self.assertNotEqual(k_dad, k_son)
            self.assertNotEqual(k_son, k_guest)
            s_dad = butler.sessions[k_dad]
            s_son = butler.sessions[k_son]
            s_guest = butler.sessions[k_guest]
            self.assertEqual(len(s_dad["history"]), 2)
            self.assertIn("客厅灯", s_dad["history"][0]["content"])
            self.assertNotIn("书房", s_dad["history"][0]["content"])
            self.assertEqual(len(s_son["history"]), 2)
            self.assertEqual(s_son["room_id"], "study")
            self.assertNotIn("客厅灯", str(s_son["history"]))
            self.assertEqual(len(s_guest["history"]), 2)
            self.assertNotEqual(s_guest["room_id"], "study")

            # Verify 10-min TTL auto-pruning clears stale history & focus
            butler._prune_session(s_son, s_son["history"][0]["ts"] + 700.0)
            self.assertEqual(s_son["history"], [])
            self.assertIsNone(s_son["room_id"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
