"""Tests for 8 presence sensors, expanded automation/scene blocks, and LLM composer tools."""
from __future__ import annotations

import pathlib
import sys
import tempfile
import unittest

DEMO_ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(DEMO_ROOT) not in sys.path:
    sys.path.insert(0, str(DEMO_ROOT))

from backend.api.http_server import SmartHomeApp
from backend.common import room_for_item
from backend.strategy.harness import HomeToolset, needs_agent_harness


class TestComposeBlocks(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = pathlib.Path(self.tmp.name) / "compose_blocks.sqlite3"
        self.app = SmartHomeApp(root=DEMO_ROOT, db_path=self.db_path)

    def tearDown(self) -> None:
        self.app.repo.db.close()
        self.tmp.cleanup()

    def test_presence_sensors_seeded_in_house(self) -> None:
        m = self.app.repo.read_model("house")
        item_ids = {it["id"] for it in m["plan"]["items"]}
        expected = {
            "scan-sensor-entry",
            "scan-sensor-hall",
            "scan-sensor-living",
            "scan-sensor-bed",
            "scan-sensor-bed2",
            "scan-sensor-bed3",
            "scan-sensor-bath",
            "scan-sensor-kitchen",
        }
        self.assertTrue(expected.issubset(item_ids), f"Missing sensors: {expected - item_ids}")
        for sid in expected:
            dev = next(it for it in m["plan"]["items"] if it["id"] == sid)
            self.assertEqual(dev["type"], "sensor")

    def test_metric_and_room_occupancy_conditions(self) -> None:
        strat = self.app.strategy_layer
        m = self.app.repo.read_model("house")
        m["climate"]["indoor"] = 29.0
        m["occupancy"] = {"living": {"occupied": True}, "bed3": {"occupied": False}}

        conds = [
            {"kind": "metric", "metric": "indoor", "op": ">=", "value": 28},
            {"kind": "room_occupancy", "room": "living", "state": "occupied"},
        ]
        self.assertTrue(strat._conditions_match(m, conds, 14.0))

        m["climate"]["indoor"] = 22.0
        self.assertFalse(strat._conditions_match(m, conds, 14.0))

        m["climate"]["indoor"] = 29.0
        m["occupancy"]["living"]["occupied"] = False
        self.assertFalse(strat._conditions_match(m, conds, 14.0))

    def test_member_event_automation_trigger_fires(self) -> None:
        strat = self.app.strategy_layer
        m = self.app.repo.read_model("house")
        dad = m["members"][0]
        # Force dad away first so arrive transition runs cleanly
        dad["presence"] = "away"
        self.app.repo.write_model("house", m)

        rule = strat.upsert_automation(
            "house",
            {
                "id": "auto_welcome_fan",
                "name": "回家自动开客厅落地扇",
                "enabled": True,
                "trigger": {"kind": "member_event", "event": "arrive"},
                "conditions": [{"kind": "metric", "metric": "indoor", "op": ">=", "value": 26}],
                "action_type": "device",
                "device_id": "scan-fan-dining",
                "actions": [{"capability": "power", "value": True}],
            },
            role="admin",
        )
        self.assertEqual(rule["trigger"]["kind"], "member_event")

        m = self.app.repo.read_model("house")
        m["climate"]["indoor"] = 28.0
        fan = next(x for x in m["plan"]["items"] if x["id"] == "scan-fan-dining")
        fan["power"] = False
        self.app.repo.write_model("house", m)

        res = strat.member_event("house", m, dad["id"], "arrive", role="admin")
        m_after = self.app.repo.read_model("house")
        fan_after = next(x for x in m_after["plan"]["items"] if x["id"] == "scan-fan-dining")
        self.assertTrue(fan_after["power"])
        self.assertIn("回家自动开客厅落地扇", res["explanation"])

    def test_llm_toolset_compose_scene_and_automation(self) -> None:
        m = self.app.repo.read_model("house")
        vis = self.app.control_layer.project_snapshot("house", role="admin")["plan"]
        tools = HomeToolset(
            "house", m, vis, "admin",
            self.app.control_layer, self.app.strategy_layer, lambda *_: None,
        )

        sc_res = tools.compose_scene(
            name="深夜阅读",
            description="书房亮暖白灯，室内偏热时自动制冷",
            kind="stage",
            group_actions=[
                {"scope": "room:bed3", "role": "lighting", "caps": {"power": True, "level": 70, "color_temp": "暖白"}},
                {
                    "scope": "room:bed3",
                    "role": "hvac",
                    "caps": {"power": True, "mode": "制冷", "target": 25},
                    "when": {"metric": "indoor", "op": ">=", "value": 27},
                },
            ],
            actions=[],
        )
        self.assertTrue(sc_res["ok"])
        sid = sc_res["scene_id"]

        m_now = self.app.repo.read_model("house")
        m_now["climate"]["indoor"] = 29.0
        self.app.strategy_layer.trigger_scene("house", m_now, sid, role="admin")
        study_lamp = next(x for x in m_now["plan"]["items"] if x["type"] == "lamp" and (room_for_item(m_now["plan"], x) or {}).get("id") == "bed3")
        study_ac = next(x for x in m_now["plan"]["items"] if x["id"] == "scan-ac-bed3")
        self.assertTrue(study_lamp["power"])
        self.assertEqual(study_lamp["level"], 70)
        self.assertTrue(study_ac["power"])
        self.assertEqual(study_ac["target"], 25)

        auto_res = tools.compose_automation(
            name="傍晚回家开场景",
            trigger={"kind": "member_event", "event": "arrive"},
            conditions=[{"kind": "room_occupancy", "room": "entry", "state": "occupied"}],
            action_type="scene",
            scene_id=sid,
        )
        self.assertTrue(auto_res["ok"])
        listed = tools.list_scenes_and_automations()
        self.assertTrue(any(s["id"] == sid for s in listed["scenes"]))
        self.assertTrue(any(r["id"] == auto_res["rule_id"] for r in listed["automations"]))

    def test_needs_agent_harness_routes_composition_prompts(self) -> None:
        self.assertTrue(needs_agent_harness("帮我创建一个看电影场景"))
        self.assertTrue(needs_agent_harness("新建一条自动化规则：卧室低于16度自动制热"))
        self.assertTrue(needs_agent_harness("以后只要书房有人而且太暗就自动开书房灯"))


if __name__ == "__main__":
    unittest.main()
