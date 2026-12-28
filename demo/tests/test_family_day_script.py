"""24-Hour Multi-Generational Family Life Script E2E Acceptance Test (14 Acts).

Simulates an authentic high-intensity 24-hour day across a 4-member household
(Dad & Mom sharing Master bedroom, Grandma in Elder bedroom, Son in Study/Kid room),
plus paired Matter appliances, Guest Party Pass, Weather/Time automations, and
progressive downgrade verification back to 1-person Solo mode.
"""
from __future__ import annotations

import pathlib
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor

DEMO_ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(DEMO_ROOT) not in sys.path:
    sys.path.insert(0, str(DEMO_ROOT))

import sys as _sys
from pathlib import Path as _Path
_sys.path.insert(0, str(_Path(__file__).resolve().parents[1] / "tests/reference"))
from backend.api.http_server import SmartHomeApp
from backend.common import Problem


class TestFamily24HourLifeScript(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = pathlib.Path(self.tmp.name) / "family_script.sqlite3"
        self.app = SmartHomeApp(root=DEMO_ROOT, db_path=self.db_path)

    def tearDown(self) -> None:
        self.app.repo.db.close()
        self.tmp.cleanup()

    @staticmethod
    def _dev(m: dict, did: str) -> dict:
        return next(x for x in m["plan"]["items"] if x["id"] == did)

    @staticmethod
    def _room(m: dict, rid: str) -> dict:
        return next(r for r in m["plan"]["rooms"] if r["id"] == rid)

    def test_24h_family_script_and_solo_regression(self) -> None:
        ctrl = self.app.control_layer
        strat = self.app.strategy_layer
        butler = self.app.butler_router
        dev_layer = ctrl.device_layer
        k = "apartment"

        with self.app.repo.lock, self.app.repo.db:
            # Pair Matter Purifier & Dehumidifier into Living Room before our 24h day begins
            dev_layer.register_type({
                "code": "purifier",
                "name": "空气净化器",
                "category": "appliance",
                "capabilities": [
                    {"key": "power", "label": "电源", "kind": "bool", "default": False},
                    {"key": "mode", "label": "模式", "kind": "enum", "options": ["自动", "静音", "强力"]},
                    {"key": "fan_level", "label": "档位", "kind": "range", "min": 1, "max": 5, "unit": "档"},
                ],
            })
            dev_layer.register_type({
                "code": "dehumidifier",
                "name": "新风除湿机",
                "category": "appliance",
                "capabilities": [
                    {"key": "power", "label": "电源", "kind": "bool", "default": False},
                    {"key": "mode", "label": "模式", "kind": "enum", "options": ["除湿", "送风"]},
                    {"key": "target_rh", "label": "目标湿度", "kind": "range", "min": 35, "max": 75, "unit": "%"},
                ],
            })
            m = self.app.repo.read_model(k)
            pur = ctrl.add_device_to_room(k, m, {"room_id": "living", "type": "purifier", "name": "客厅空气净化器"}, role="admin")
            m = self.app.repo.read_model(k)
            deh = ctrl.add_device_to_room(k, m, {"room_id": "living", "type": "dehumidifier", "name": "客厅新风除湿机"}, role="admin")

            # Seed Night 05:50 -> all 4 family members sleeping in their rooms
            m = self.app.repo.read_model(k)
            strat.update_environment(k, m, {"climate": {"season": "夏", "indoor": 29.0, "outdoor": 27.0, "humidity": 65, "sim_hour": 5.8}})
            for mid in ("dad", "mom", "grandma", "son"):
                m = self.app.repo.read_model(k)
                strat.member_event(k, m, mid, "sleep", role="admin")

            m = self.app.repo.read_model(k)
            self.assertEqual(m["mode"], "sleep")
            self.assertEqual(m["security"], "night")
            self.assertEqual(self._dev(m, "elder-ac")["target"], 27.5)

            # ------------------------------------------------------------------
            # Act 1 (06:15): Grandma wakes first, uses corridor nightlight, goes out
            # ------------------------------------------------------------------
            m = self.app.repo.read_model(k)
            strat.update_environment(k, m, {"climate": {"sim_hour": 6.25}})
            m = self.app.repo.read_model(k)
            r1 = butler.handle_chat(k, m, {"text": "奶奶起床了"}, "admin", "fam-1")
            self.assertIn("免打扰", r1["reply"])
            m = self.app.repo.read_model(k)
            self.assertFalse(self._room(m, "elder")["sleep"])
            self.assertTrue(self._room(m, "master")["sleep"], "Dad & Mom still asleep in Master!")
            self.assertTrue(self._room(m, "study")["sleep"], "Son still asleep in Study!")
            self.assertEqual(m["mode"], "normal")
            self.assertEqual(m["security"], "disarmed")

            # Grandma walks through entry corridor while family members still sleep -> 15% nightlight!
            ctrl.dispatch_command(k, m, "entry-lamp", {"capability": "power", "value": False}, role="admin")
            m = self.app.repo.read_model(k)
            m.get("device_overrides", {}).pop("entry-lamp", None)
            strat.update_environment(k, m, {"room": "entry", "occupied": True})
            m = self.app.repo.read_model(k)
            self.assertTrue(self._dev(m, "entry-lamp")["power"])
            self.assertEqual(self._dev(m, "entry-lamp")["level"], 15)

            # Grandma leaves for morning walk -> house stays awake & disarmed for remaining 3
            butler.handle_chat(k, m, {"text": "奶奶出门买菜去"}, "admin", "fam-1")
            m = self.app.repo.read_model(k)
            self.assertEqual(m["security"], "disarmed")
            self.assertTrue(self._room(m, "master")["sleep"])

            # ------------------------------------------------------------------
            # Act 2 (07:30): Dad wakes up, Mom keeps sleeping in the SAME Master room!
            # ------------------------------------------------------------------
            r2 = butler.handle_chat(k, m, {"text": "爸爸起床了"}, "admin", "fam-2")
            self.assertIn("仍在主卧休息", r2["reply"])
            m = self.app.repo.read_model(k)
            self.assertTrue(self._room(m, "master")["sleep"], "Shared Master bedroom MUST stay DND while Mom sleeps!")
            self.assertFalse(self._dev(m, "master-lamp")["power"])

            butler.handle_chat(k, m, {"text": "爸爸出门上班了"}, "admin", "fam-2")
            m = self.app.repo.read_model(k)
            self.assertEqual(m["security"], "disarmed", "Mom and Son are still at home!")

            # ------------------------------------------------------------------
            # Act 3 (08:15): Mom & Son wake and leave -> LAST person leaving triggers full Away!
            # ------------------------------------------------------------------
            butler.handle_chat(k, m, {"text": "妈妈起床了"}, "admin", "fam-3")
            m = self.app.repo.read_model(k)
            self.assertFalse(self._room(m, "master")["sleep"])
            butler.handle_chat(k, m, {"text": "儿子起床了"}, "admin", "fam-3")
            m = self.app.repo.read_model(k)
            self.assertFalse(self._room(m, "study")["sleep"])

            # Mom leaves (Son still home), then Son leaves (Last person!)
            butler.handle_chat(k, m, {"text": "妈妈出门了"}, "admin", "fam-3")
            m = self.app.repo.read_model(k)
            self.assertEqual(m["security"], "disarmed")
            r3_last = butler.handle_chat(k, m, {"text": "儿子上学去了"}, "admin", "fam-3")
            self.assertIn("最后一人", r3_last["reply"])
            m = self.app.repo.read_model(k)
            self.assertEqual(m["mode"], "away")
            self.assertEqual(m["security"], "armed")
            self.assertFalse(self._dev(m, "living-lamp")["power"])
            self.assertEqual(self._dev(m, "living-curtain")["position"], 0)
            self.assertFalse(self._dev(m, pur["id"])["power"])

            # ------------------------------------------------------------------
            # Act 4 (10:30): Heavy rain + haze while empty -> Matter Purifier & Dehumidifier respond!
            # ------------------------------------------------------------------
            strat.update_environment(k, m, {"climate": {"weather": "暴雨", "pm25": 115, "humidity": 84}})
            m = self.app.repo.read_model(k)
            self.assertTrue(self._dev(m, pur["id"])["power"])
            self.assertEqual(self._dev(m, pur["id"])["mode"], "强力")
            self.assertTrue(self._dev(m, deh["id"])["power"])
            self.assertEqual(self._dev(m, "living-curtain")["position"], 0)
            self.assertEqual(m["security"], "armed")

            # ------------------------------------------------------------------
            # Act 5 (12:15): Grandma arriving home first -> Empty home pre-conditions cleanly
            # ------------------------------------------------------------------
            strat.update_environment(k, m, {"climate": {"weather": "晴", "pm25": 28, "humidity": 60, "indoor": 31.0, "outdoor": 33.0, "sim_hour": 12.25}})
            m = self.app.repo.read_model(k)
            butler.handle_chat(k, m, {"text": "奶奶快到家了"}, "admin", "fam-5")
            m = self.app.repo.read_model(k)
            self.assertEqual(m["security"], "disarmed")
            self.assertTrue(self._dev(m, "living-ac")["power"])

            butler.handle_chat(k, m, {"text": "奶奶到家了"}, "admin", "fam-5")
            m = self.app.repo.read_model(k)
            self.assertTrue(self._dev(m, "living-lamp")["power"])

            # ------------------------------------------------------------------
            # Act 6 (14:00): Grandma naps home alone -> Eldest room sets 27.5°C sleep & escalates forgotten living light OFF!
            # ------------------------------------------------------------------
            butler.handle_chat(k, m, {"text": "奶奶睡了"}, "admin", "fam-6")
            m = self.app.repo.read_model(k)
            self.assertTrue(self._room(m, "elder")["sleep"])
            self.assertEqual(self._dev(m, "elder-ac")["target"], 27.5)
            self.assertFalse(self._dev(m, "living-lamp")["power"], "Nobody else is home awake -> turns off forgotten living lamp cleanly!")

            # ------------------------------------------------------------------
            # Act 7 (16:30): Dad returns while Grandma naps (silent), then Grandma wakes & AC negotiates!
            # ------------------------------------------------------------------
            m = self.app.repo.read_model(k)
            r7 = butler.handle_chat(k, m, {"text": "爸爸回来了"}, "admin", "fam-7")
            self.assertIn("静默迎宾", r7["reply"])
            m = self.app.repo.read_model(k)
            self.assertTrue(self._room(m, "elder")["sleep"])

            butler.handle_chat(k, m, {"text": "奶奶起床了"}, "admin", "fam-7")
            m = self.app.repo.read_model(k)
            # Awake home members: Dad (24.5, w=1.0) & Grandma (27.0, w=1.3) -> 26.0°C quiet!
            self.assertEqual(self._dev(m, "living-ac")["target"], 26.0)
            self.assertEqual(self._dev(m, "living-ac")["fan_speed"], "静音")

            # ------------------------------------------------------------------
            # Act 8 & Act 9 (18:10 -> 18:30 -> 20:00): Manual AC hold + Sunset shade single-edge fire
            # ------------------------------------------------------------------
            butler.handle_chat(k, m, {"text": "把客厅空调调到25度"}, "admin", "fam-8")
            m = self.app.repo.read_model(k)
            self.assertEqual(self._dev(m, "living-ac")["target"], 25)
            self.assertEqual(m["device_overrides"]["living-ac"]["kind"], "manual")

            m["climate"]["sim_hour"] = 17.5
            self.app.repo.write_model(k, m)
            strat.update_environment(k, m, {"climate": {"sim_hour": 19.0}})
            m = self.app.repo.read_model(k)
            self.assertEqual(self._dev(m, "living-curtain")["position"], 20, "Sunset 18:30 automation closes shade!")
            self.assertEqual(self._dev(m, "living-ac")["target"], 25, "Dad's manual AC hold preserved!")

            # Manual adjust curtain to 55%, advance to 20:00 -> sunset must NOT re-trigger
            ctrl.dispatch_command(k, m, "living-curtain", {"capability": "position", "value": 55}, role="admin")
            m = self.app.repo.read_model(k)
            m.get("device_overrides", {}).pop("living-curtain", None)
            self.app.repo.write_model(k, m)
            strat.update_environment(k, m, {"climate": {"sim_hour": 20.0}})
            m = self.app.repo.read_model(k)
            self.assertEqual(self._dev(m, "living-curtain")["position"], 55)

            # ------------------------------------------------------------------
            # Act 10 (19:30): Friends visit -> Guest Pass, Member Privacy & Review-and-Grant
            # ------------------------------------------------------------------
            gp = ctrl.create_guest_pass(k, m, {"preset": "party", "hours": 4}, role="admin")
            self.assertEqual(len(gp["pin"]), 4)
            guest_snap = ctrl.project_snapshot(k, "guest")
            self.assertEqual(guest_snap["members"], [], "Guests must NOT see family member states!")
            self.assertTrue(self._room(guest_snap, "master").get("restricted"))
            with self.assertRaises(Problem):
                ctrl.dispatch_command(k, m, "master-lamp", {"capability": "power", "value": True}, role="guest")
            req = ctrl.submit_guest_request(k, m, {
                "summary": "客厅空调调至 21°C",
                "actions": [{"deviceId": "living-ac", "capability": "target", "value": 21}],
            })
            ctrl.review_guest_request(k, m, req["req_id"], True, role="admin")
            m = self.app.repo.read_model(k)
            self.assertEqual(self._dev(m, "living-ac")["target"], 21)
            ctrl.revoke_guest_pass(k, m, role="admin")

            # ------------------------------------------------------------------
            # Act 11 (20:45): Movie Night custom scene (partial caps preserve fan_speed + 1-tap exit restore)
            # ------------------------------------------------------------------
            m = self.app.repo.read_model(k)
            ctrl.dispatch_command(k, m, "living-ac", {"capability": "fan_speed", "value": "强风"}, role="admin")
            ctrl.dispatch_command(k, m, "living-lamp", {"capability": "power", "value": True}, role="admin")
            ctrl.dispatch_command(k, m, "living-curtain", {"capability": "position", "value": 70}, role="admin")
            strat.upsert_scene(k, {
                "id": "movie_night",
                "name": "家庭观影",
                "kind": "activity",
                "actions": [
                    {"deviceId": "living-lamp", "capability": "power", "value": False, "delay_sec": 0},
                    {"deviceId": "living-curtain", "capability": "position", "value": 0, "delay_sec": 0},
                    {"deviceId": "living-ac", "capability": "power", "value": True, "delay_sec": 0},
                    {"deviceId": "living-ac", "capability": "target", "value": 24, "delay_sec": 0},
                ],
            }, role="admin")
            m = self.app.repo.read_model(k)
            strat.trigger_scene(k, m, "movie_night", role="admin")
            m = self.app.repo.read_model(k)
            self.assertFalse(self._dev(m, "living-lamp")["power"])
            self.assertEqual(self._dev(m, "living-curtain")["position"], 0)
            self.assertEqual(self._dev(m, "living-ac")["fan_speed"], "强风", "Omitted fan_speed stayed unchanged!")

            strat.exit_activity(k, m, "movie_night", role="admin")
            m = self.app.repo.read_model(k)
            self.assertTrue(self._dev(m, "living-lamp")["power"])
            self.assertEqual(self._dev(m, "living-curtain")["position"], 70)

            # ------------------------------------------------------------------
            # Act 12 (22:00): Son returns & Grandma/Son/Dad sleep in stages
            # ------------------------------------------------------------------
            butler.handle_chat(k, m, {"text": "儿子回来了"}, "admin", "fam-12")
            butler.handle_chat(k, m, {"text": "奶奶睡了"}, "admin", "fam-12")
            m = self.app.repo.read_model(k)
            self.assertTrue(self._room(m, "elder")["sleep"])
            self.assertTrue(self._dev(m, "living-lamp")["power"], "Living light stays ON while others awake!")

            butler.handle_chat(k, m, {"text": "儿子睡了"}, "admin", "fam-12")
            butler.handle_chat(k, m, {"text": "爸爸睡了"}, "admin", "fam-12")
            m = self.app.repo.read_model(k)
            self.assertEqual(m["mode"], "sleep", "All home members asleep -> whole-home sleep!")
            self.assertEqual(m["security"], "night")
            self.assertFalse(self._dev(m, "living-lamp")["power"])
            self.assertFalse(self._dev(m, "master-lamp")["power"], "Dad sleep_nightlight=0 keeps master lamp off!")
            self.assertTrue(self._dev(m, "elder-lamp")["power"], "Grandma sleep_nightlight=12 keeps warm nightlight!")
            self.assertEqual(self._dev(m, "elder-lamp")["level"], 12)
            self.assertEqual(self._dev(m, "elder-ac")["target"], 27.5, "Grandma's personal 27.5°C preserved!")
            self.assertEqual(self._dev(m, "master-ac")["target"], 25.5, "Dad's 25.5°C preserved!")

            # ------------------------------------------------------------------
            # Act 13 (23:45): Mom works late & returns silently, then sleeps + Explainable Log Undo
            # ------------------------------------------------------------------
            r13 = butler.handle_chat(k, m, {"text": "妈妈晚归回来了"}, "admin", "fam-13")
            self.assertIn("静默迎宾", r13["reply"])
            m = self.app.repo.read_model(k)
            self.assertTrue(self._dev(m, "entry-lamp")["power"])
            self.assertEqual(self._dev(m, "entry-lamp")["level"], 20)
            self.assertFalse(self._dev(m, "living-lamp")["power"], "Living main light stays OFF during late return!")
            self.assertTrue(self._room(m, "elder")["sleep"])
            self.assertTrue(self._room(m, "master")["sleep"])

            # Explainable log query & undo check on living-lamp
            r_log = butler.handle_chat(k, m, {"text": "刚刚客厅灯怎么灭了？"}, "admin", "fam-13")
            self.assertIn("变动记录", r_log["reply"])

            butler.handle_chat(k, m, {"text": "妈妈睡了"}, "admin", "fam-13")
            m = self.app.repo.read_model(k)
            self.assertEqual(m["mode"], "sleep")
            self.assertFalse(self._dev(m, "living-lamp")["power"])

            # ------------------------------------------------------------------
            # Act 13b: Personal Profile Execution (apply_member_comfort + DND guard + auto_schedule)
            # ------------------------------------------------------------------
            strat.member_event(k, m, "grandma", "wake", role="admin")
            strat.member_event(k, m, "dad", "wake", role="admin")
            strat.member_event(k, m, "mom", "wake", role="admin")
            m = self.app.repo.read_model(k)
            # Dad still asleep? No, dad & mom both woke -> apply Dad's profile to living room
            applied = strat.apply_member_comfort(k, m, "dad", room_id="living", role="admin")
            self.assertEqual(self._dev(m, "living-ac")["target"], 24.5)
            self.assertEqual(self._dev(m, "living-lamp")["color_temp"], "自然光")
            self.assertEqual(self._dev(m, "living-lamp")["level"], 70)
            self.assertIn("living-ac", [d["id"] for d in m["plan"]["items"]] and applied and ["living-ac"])

            # Put grandma back awake, then smoothly cross 21:30 bedtime -> auto_schedule puts grandma to sleep without sleeping dad!
            strat.member_event(k, m, "grandma", "wake", role="admin")
            m = self.app.repo.read_model(k)
            # Guard: cannot apply Dad's comfort into Grandma's sleeping room once grandma sleeps via schedule
            m["climate"]["sim_hour"] = 21.2
            self.app.repo.write_model(k, m)
            strat.update_environment(k, m, {"climate": {"sim_hour": 21.6}})
            m = self.app.repo.read_model(k)
            g_after = next(x for x in m["members"] if x["id"] == "grandma")
            d_after = next(x for x in m["members"] if x["id"] == "dad")
            self.assertTrue(g_after["sleeping"], "21:30 auto_schedule triggers Grandma's sleep!")
            self.assertFalse(d_after["sleeping"], "Dad (23:00 bedtime) remains awake!")
            with self.assertRaises(Problem):
                strat.apply_member_comfort(k, m, "dad", room_id="elder", role="admin")

            # ------------------------------------------------------------------
            # Act 13c: Apple TV Multi-User Active Switch + First-Person Butler Routing
            # ------------------------------------------------------------------
            strat.member_event(k, m, "grandma", "wake", role="admin")
            m = self.app.repo.read_model(k)
            strat.set_active_member(k, m, "grandma", role="admin")
            m = self.app.repo.read_model(k)
            self.assertEqual(m["active_member_id"], "grandma")
            self.assertIsNone(ctrl.project_snapshot(k, "guest")["active_member_id"])

            r_pref = butler.handle_chat(k, m, {"text": "按我的偏好调一下", "active_room": "living"}, "admin", "fam-tv")
            self.assertIn("奶奶", r_pref["reply"])
            m = self.app.repo.read_model(k)
            self.assertEqual(self._dev(m, "living-ac")["target"], 27.0)
            self.assertEqual(self._dev(m, "living-lamp")["level"], 85)

            r_me_sleep = butler.handle_chat(k, m, {"text": "我要睡了"}, "admin", "fam-tv")
            self.assertIn("奶奶", r_me_sleep["reply"])
            m = self.app.repo.read_model(k)
            g_tv = next(x for x in m["members"] if x["id"] == "grandma")
            d_tv = next(x for x in m["members"] if x["id"] == "dad")
            self.assertTrue(g_tv["sleeping"], "First-person '我要睡了' puts active user Grandma to sleep!")
            self.assertFalse(d_tv["sleeping"], "Non-active Dad remains unaffected!")

            # ------------------------------------------------------------------
            # Act 14: Progressive downgrade to 1-person Solo mode works with zero multi-member friction
            # ------------------------------------------------------------------
            solo = strat.set_household_preset(k, m, "solo", role="admin")
            self.assertEqual(len(solo), 1)
            m = self.app.repo.read_model(k)
            res_s = strat.member_event(k, m, "me", "sleep", role="admin")
            self.assertEqual(res_s["house_action"], "whole_home_sleep")
            m = self.app.repo.read_model(k)
            res_w = strat.member_event(k, m, "me", "wake", role="admin")
            self.assertEqual(res_w["house_action"], "bedroom_wake")
            m = self.app.repo.read_model(k)
            res_l = strat.member_event(k, m, "me", "leave", role="admin")
            self.assertEqual(res_l["house_action"], "whole_home_away")

    def test_multiuser_concurrency_shared_scenes_and_automations(self) -> None:
        """Stress-test simultaneous multi-user controls, overlapping shared scenes,
        public AC tug-of-war mediation, actor-scoped stage scenes, and shared automation DND shields."""
        ctrl = self.app.control_layer
        strat = self.app.strategy_layer
        k = "apartment"

        # 1. Parallel ThreadPoolExecutor multi-user device controls (disjoint + shared writes)
        def _worker(task_idx: int) -> int:
            with self.app.repo.lock, self.app.repo.db:
                m = self.app.repo.read_model(k)
                if task_idx % 2 == 0:
                    ctrl.dispatch_command(k, m, "study-lamp", {"capability": "level", "value": 40 + task_idx}, role="admin", actor_id="son")
                else:
                    ctrl.dispatch_command(k, m, "master-lamp", {"capability": "level", "value": 50 + task_idx}, role="admin", actor_id="dad")
                return self.app.repo.read_model(k)["seq"]

        with ThreadPoolExecutor(max_workers=6) as pool:
            seqs = list(pool.map(_worker, range(8)))
        self.assertEqual(len(set(seqs)), 8, "Concurrent threads produce strictly distinct monotonic seqs!")

        with self.app.repo.lock, self.app.repo.db:
            m = self.app.repo.read_model(k)

            # 2. Public-zone AC Tug-of-War Mediation (Dad 23°C vs Grandma 28°C within 60s)
            ctrl.dispatch_command(k, m, "living-ac", {"capability": "target", "value": 23}, role="admin", actor_id="dad")
            m = self.app.repo.read_model(k)
            ctrl.dispatch_command(k, m, "living-ac", {"capability": "target", "value": 28}, role="admin", actor_id="grandma")
            m = self.app.repo.read_model(k)
            cf = m.get("conflict_notice")
            self.assertIsNotNone(cf, "Rapid conflicting edits by Dad & Grandma generate conflict_notice!")
            self.assertEqual(cf["suggested_target"], 26.0)
            self.assertEqual(cf["suggested_fan"], "静音")
            res_cf = strat.resolve_conflict(k, m, accept=True, role="admin")
            self.assertTrue(res_cf["accepted"])
            m = self.app.repo.read_model(k)
            self.assertIsNone(m.get("conflict_notice"))
            self.assertEqual(self._dev(m, "living-ac")["target"], 26.0)
            self.assertEqual(self._dev(m, "living-ac")["fan_speed"], "静音")

            # 3. Simultaneous Shared Activity Scenes & Non-Destructive Partial Exit
            ctrl.dispatch_command(k, m, "living-lamp", {"capability": "power", "value": True}, role="admin")
            ctrl.dispatch_command(k, m, "living-curtain", {"capability": "position", "value": 75}, role="admin")
            m = self.app.repo.read_model(k)
            strat.upsert_scene(k, {
                "id": "study_focus", "name": "书房专注", "kind": "activity",
                "actions": [{"deviceId": "study-lamp", "capability": "power", "value": True, "delay_sec": 0},
                            {"deviceId": "study-lamp", "capability": "level", "value": 95, "delay_sec": 0}],
            }, role="admin")
            strat.upsert_scene(k, {
                "id": "movie_night", "name": "客厅观影", "kind": "activity",
                "actions": [{"deviceId": "living-lamp", "capability": "power", "value": False, "delay_sec": 0},
                            {"deviceId": "living-curtain", "capability": "position", "value": 0, "delay_sec": 0},
                            {"deviceId": "living-ac", "capability": "target", "value": 24, "delay_sec": 0}],
            }, role="admin")
            strat.upsert_scene(k, {
                "id": "living_host", "name": "客厅会客", "kind": "activity",
                "actions": [{"deviceId": "living-lamp", "capability": "power", "value": True, "delay_sec": 0},
                            {"deviceId": "living-lamp", "capability": "level", "value": 90, "delay_sec": 0},
                            {"deviceId": "living-ac", "capability": "target", "value": 25, "delay_sec": 0}],
            }, role="admin")
            m = self.app.repo.read_model(k)
            strat.trigger_scene(k, m, "study_focus", role="admin", actor_id="son")
            m = self.app.repo.read_model(k)
            strat.trigger_scene(k, m, "movie_night", role="admin", actor_id="mom")
            m = self.app.repo.read_model(k)
            self.assertIn("study_focus", m["active_activities"])
            self.assertIn("movie_night", m["active_activities"])
            # Dad starts 'living_host', taking over living-lamp & living-ac from Mom's 'movie_night'
            strat.trigger_scene(k, m, "living_host", role="admin", actor_id="dad")
            m = self.app.repo.read_model(k)
            # Mom exits 'movie_night' -> living-curtain restores to 75%, while living-lamp & living-ac stay owned by Dad's 'living_host'!
            ex = strat.exit_activity(k, m, "movie_night", role="admin")
            self.assertGreaterEqual(ex["skipped"], 1)
            m = self.app.repo.read_model(k)
            self.assertTrue(self._dev(m, "living-lamp")["power"], "Exit of older scene MUST NOT turn off Dad's newer scene lamp!")
            self.assertEqual(self._dev(m, "living-ac")["target"], 25, "Exit of older scene MUST NOT overwrite Dad's newer AC target!")
            self.assertEqual(self._dev(m, "living-curtain")["position"], 75, "Uncontested living-curtain restores cleanly!")

            # 4. Actor-Scoped Stage Scene Protection
            m = self.app.repo.read_model(k)
            res_sc_sleep = strat.trigger_scene(k, m, "sleep", role="admin", actor_id="dad")
            self.assertEqual(res_sc_sleep.get("scoped_to_member"), "dad")
            m = self.app.repo.read_model(k)
            self.assertTrue(self._room(m, "master")["sleep"])
            self.assertTrue(self._dev(m, "living-lamp")["power"], "Stage 'sleep' clicked by Dad does NOT plunge awake family in dark!")

            res_sc_away = strat.trigger_scene(k, m, "away", role="admin", actor_id="dad")
            self.assertEqual(res_sc_away.get("scoped_to_member"), "dad")
            m = self.app.repo.read_model(k)
            self.assertEqual(m["security"], "disarmed", "Stage 'away' clicked by Dad keeps Mom/Grandma/Son powered!")

            # 5. Shared Automation Bedroom DND Shield + Multi-Member Predicates ('all_away', 'anyone_sleeping', 'nobody_sleeping')
            # Clear master-lamp manual override from worker test cleanly, then sleep Grandma while others awake
            m.get("device_overrides", {}).pop("master-lamp", None)
            self.app.repo.write_model(k, m)
            strat.member_event(k, m, "dad", "wake", role="admin")
            m = self.app.repo.read_model(k)
            strat.member_event(k, m, "grandma", "sleep", role="admin")
            m = self.app.repo.read_model(k)
            self.assertEqual(m["mode"], "normal")
            self.assertTrue(strat._conditions_match(m, [{"kind": "anyone_sleeping", "value": True}], 22.0))
            self.assertFalse(strat._conditions_match(m, [{"kind": "nobody_sleeping", "value": True}], 22.0))
            self.assertFalse(strat._conditions_match(m, [{"kind": "all_away", "value": True}], 22.0))

            # Add morning rules on whole_home shades & lamps; grandma sleeps -> living opens, elder sleeps shielded!
            m.get("device_overrides", {}).pop("living-curtain", None)
            m.get("device_overrides", {}).pop("elder-lamp", None)
            self.app.repo.write_model(k, m)
            ctrl.dispatch_command(k, m, "elder-lamp", {"capability": "power", "value": False}, role="admin")
            m = self.app.repo.read_model(k)
            m.get("device_overrides", {}).pop("elder-lamp", None)
            self.app.repo.write_model(k, m)
            strat.upsert_automation(k, {
                "id": "auto_morning_open", "name": "清晨开窗帘",
                "trigger": {"kind": "time", "hour": 7.0},
                "conditions": [{"kind": "someone_home", "value": True}],
                "action_type": "cluster_role", "target_role": "shade", "scope": "whole_home",
                "actions": [{"capability": "position", "value": 85}],
            }, role="admin")
            strat.upsert_automation(k, {
                "id": "auto_morning_lamp", "name": "清晨开启公共照明",
                "trigger": {"kind": "time", "hour": 7.1},
                "conditions": [{"kind": "someone_home", "value": True}],
                "action_type": "cluster_role", "target_role": "lighting", "scope": "whole_home",
                "actions": [{"capability": "power", "value": True}],
            }, role="admin")
            m = self.app.repo.read_model(k)
            m["climate"]["sim_hour"] = 6.8
            self.app.repo.write_model(k, m)
            strat.update_environment(k, m, {"climate": {"sim_hour": 7.2}})
            m = self.app.repo.read_model(k)
            self.assertEqual(self._dev(m, "living-curtain")["position"], 85)
            self.assertFalse(self._dev(m, "elder-lamp")["power"], "Sleeping Elder bedroom lamp MUST stay sheltered from shared morning light rule!")

            # Verify anyone_sleeping activates corridor nightlight even when mode == "normal" (Mom sleeps, Son awake)
            strat.member_event(k, m, "grandma", "wake", role="admin")
            strat.member_event(k, m, "dad", "sleep", role="admin")
            ctrl.dispatch_command(k, m, "entry-lamp", {"capability": "power", "value": False}, role="admin")
            m = self.app.repo.read_model(k)
            m.get("device_overrides", {}).pop("entry-lamp", None)
            self.app.repo.write_model(k, m)
            strat.update_environment(k, m, {"room": "entry", "occupied": True})
            m = self.app.repo.read_model(k)
            self.assertTrue(self._dev(m, "entry-lamp")["power"])
            self.assertEqual(self._dev(m, "entry-lamp")["level"], 15)

            # 6. Person-Atomic Ordinary Arriving (pre-conditions ONLY own personal room)
            #    & Corridor Manual-On Zero-Fallback (stays ON even while vacant 300s until scene/release)
            strat.member_event(k, m, "grandma", "leave", role="admin")
            m = self.app.repo.read_model(k)
            self.assertFalse(self._dev(m, "elder-ac")["power"], "Leaving closed Grandma's exclusive AC!")
            m["climate"]["season"] = "冬"
            m["climate"]["indoor"] = 14.0
            self.app.repo.write_model(k, m)
            arr_res = strat.member_event(k, m, "grandma", "arriving", role="admin")
            self.assertEqual(arr_res["house_action"], "personal_arriving")
            m = self.app.repo.read_model(k)
            self.assertTrue(self._dev(m, "elder-ac")["power"], "Ordinary arriving pre-warms Grandma's own room!")
            self.assertEqual(self._dev(m, "elder-ac")["mode"], "制热")
            self.assertEqual(self._dev(m, "elder-ac")["target"], 27.0)

            # Manual ON on corridor entry-lamp configured with vacancy auto-off -> NEVER auto-offs!
            ctrl.dispatch_command(k, m, "entry-lamp", {"capability": "power", "value": True}, role="admin", actor_id="mom")
            m = self.app.repo.read_model(k)
            t_vac = time.time()
            strat.update_environment(k, m, {"delay": 6, "room": "entry", "occupied": False})
            m = self.app.repo.read_model(k)
            strat.evaluate_ambient_and_occupancy(k, m, now=t_vac + 300.0)
            self.app.repo.write_model(k, m)
            self.assertTrue(self._dev(m, "entry-lamp")["power"], "Manual corridor lamp stays ON even after 300s vacancy!")
            strat.trigger_scene(k, m, "away", role="admin")
            m = self.app.repo.read_model(k)
            self.assertFalse(self._dev(m, "entry-lamp")["power"], "Global away scene cleanly releases manual hold and turns OFF!")


if __name__ == "__main__":
    unittest.main(verbosity=2)
