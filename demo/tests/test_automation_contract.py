"""Cross-layer regressions for saved rules and scene snapshots."""
import copy
from pathlib import Path
import tempfile
import unittest

import sys as _sys
from pathlib import Path as _Path
_sys.path.insert(0, str(_Path(__file__).resolve().parents[1] / "tests/reference"))
from backend.api.http_server import SmartHomeApp
from backend.common import Problem, room_for_item


class AutomationContract(unittest.TestCase):
    key = "house"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        app = SmartHomeApp(Path(__file__).resolve().parents[1], Path(tmp.name) / "home.db")
        self.repo = app.repo
        self.addCleanup(self.repo.db.close)
        self.strategy = app.strategy_layer
        self.control = app.control_layer
        self.model = self.repo.read_model(self.key)
        self.items = {it["id"]: it for it in self.model["plan"]["items"]}

    def save(self, rid, **changes):
        rule = dict(id=rid, name="测试联动", action_type="device", device_id="living-lamp",
                    trigger={"kind": "metric", "metric": "indoor", "op": ">=", "value": 20},
                    actions=[{"capability": "power", "value": True}])
        return self.strategy.upsert_automation(self.key, {**rule, **changes}, "admin")

    def test_condition_branches_use_live_room_and_climate(self):
        self.save("live", conditions=[
            {"kind": "room_occupancy", "room": "entry", "state": "occupied"},
            {"kind": "metric", "metric": "outdoor", "op": "<=", "value": 5}],
            condition_logic="any", else_actions=[{"capability": "power", "value": False}])
        self.save("leave", trigger={"kind": "member_event", "event": "leave"})
        self.model["climate"].update(indoor=25, stale_sim=False)
        for entry, temp, expected in [(False, 12, False), (True, 12, True), (False, 4, True)]:
            self.items["living-lamp"]["power"] = not expected
            self.model["occupied"]["entry"] = entry
            self.model["climate"]["outdoor"] = temp
            self.strategy.evaluate_environmental_appliances(self.key, self.model)
            self.assertIs(self.items["living-lamp"]["power"], expected)

    def test_specificity_and_order_are_independent_of_resaving(self):
        lighting = dict(action_type="cluster_role", target_role="lighting", scope="whole_home")
        self.save("direct")
        self.save("zone", **lighting, actions=[{"capability": "power", "value": False}])
        for name, level in [("custom_z", 40), ("custom_a", 30), ("custom_z", 40)]:
            self.save(name, actions=[{"capability": "level", "value": level}])
            lamp = self.items["living-lamp"]
            lamp.update(power=False, level=80)
            self.model["climate"]["indoor"] = 25
            self.strategy.evaluate_environmental_appliances(self.key, self.model)
            self.assertEqual((lamp["power"], lamp["level"]), (True, 40))

    def test_occupancy_does_not_rewrite_target_or_invent_vacancy(self):
        self.save("entry", trigger={"kind": "occupancy", "room": "entry", "state": "occupied"},
                  action_type="cluster_role", scope="room:living", target_role="lighting",
                  actions=[{"capability": "level", "value": 41}])
        self.save("vacant", trigger={"kind": "occupancy", "room": "hall", "state": "vacant"},
                  actions=[{"capability": "level", "value": 17}])
        self.model["occupied"] = {"entry": True}
        self.strategy.evaluate_ambient_and_occupancy(self.key, self.model)
        self.assertEqual(self.items["living-lamp"]["level"], 41)
        self.model["occupied"]["hall"] = False
        self.strategy.evaluate_ambient_and_occupancy(self.key, self.model)
        self.assertEqual(self.items["living-lamp"]["level"], 17)

    def test_ac_rule_never_partially_starts_other_appliances(self):
        self.save("cool", action_type="cluster_role", target_role="hvac",
                  actions=[{"capability": "power", "value": True}, {"capability": "mode", "value": "制冷"}])
        self.model["climate"]["indoor"] = 30
        for it in self.items.values():
            if it["type"] in ("ac", "fan", "floor_heat"):
                it["power"] = False
        self.strategy.evaluate_environmental_appliances(self.key, self.model)
        self.assertTrue(self.items["scan-ac-bed3"]["power"])
        self.assertFalse(self.items["scan-fan-dining"]["power"])
        for changes in [dict(trigger={"kind": "metric", "metric": "indoor", "value": "NaN"}),
                        dict(device_id="missing"), dict(actions=[{"capability": "level", "value": 300}]),
                        dict(else_actions=[{"capability": "power", "value": False}])]:
            with self.subTest(changes=changes), self.assertRaises(Problem):
                self.save("invalid", **changes)

    def test_preview_reentry_and_delete_preserve_the_original_snapshot(self):
        sid = "activity_test"
        lamp = self.items["living-lamp"]
        original = lamp["level"]
        self.strategy.upsert_scene(self.key, {
            "id": sid, "name": "活动测试", "kind": "activity",
            "actions": [{"deviceId": lamp["id"], "capability": "level", "value": 32}],
        }, "admin")
        self.save("start_activity", action_type="scene", scene_id=sid, actions=[])
        before = copy.deepcopy(self.model)
        revision = self.repo.revisions[self.key]
        preview = self.strategy.trigger_scene(self.key, self.model, sid, preview=True)
        projected = next(x for x in preview["sim_model"]["plan"]["items"] if x["id"] == lamp["id"])
        self.assertEqual(projected["level"], 32)
        self.assertEqual(self.model, before)
        self.assertEqual(self.repo.revisions[self.key], revision)
        for _ in range(2):
            self.strategy.trigger_scene(self.key, self.model, sid)
            self.assertEqual(lamp["level"], 32)
        self.strategy.delete_scene(self.key, sid, "admin")
        restored = self.repo.read_model(self.key)
        self.assertEqual(next(x for x in restored["plan"]["items"] if x["id"] == lamp["id"])["level"], original)
        rule = next(x for x in self.repo.read_automations(self.key) if x["id"] == "start_activity")
        self.assertFalse(rule["enabled"])
        self.assertIsNone(rule["scene_id"])

    def test_room_hold_and_release_cover_all_device_types(self):
        fan = self.items["scan-fan-dining"]
        fan["power"] = False
        self.model["climate"]["indoor"] = 28
        self.save("fan", device_id=fan["id"])
        room = room_for_item(self.model["plan"], fan)["id"]
        self.strategy.update_environment(self.key, self.model, {"hold_override": room})
        self.strategy.evaluate_environmental_appliances(self.key, self.model)
        self.assertFalse(fan["power"])
        self.strategy.update_environment(self.key, self.model, {"release_override": room})
        self.strategy.evaluate_environmental_appliances(self.key, self.model)
        self.assertTrue(fan["power"])

    def test_midnight_timer_fires_once_per_crossing(self):
        self.save("midnight", trigger={"kind": "time", "hour": 0})
        lamp = self.items["living-lamp"]
        for previous, current, expected in [(23.98, 0, True), (0, 0.01, False), (23.98, 0.01, True)]:
            lamp["power"] = False
            self.model["climate"]["sim_hour"] = current
            self.strategy.evaluate_environmental_appliances(self.key, self.model, prev_hour=previous)
            self.assertEqual(lamp["power"], expected)

    def test_device_delete_disables_rule_instead_of_retargeting(self):
        self.save("removed")
        self.control.remove_device(self.key, self.model, "living-lamp", "admin", force=True)
        disabled = next(r for r in self.repo.read_automations(self.key) if r["id"] == "removed")
        self.assertFalse(disabled["enabled"])
        self.assertIsNone(disabled["device_id"])
        with self.assertRaises(Problem):
            self.strategy.upsert_automation(self.key, {**disabled, "enabled": True}, "admin")

    def test_explicit_presence_action_wins_over_dark_room_fallback(self):
        self.save("entry_off", trigger={"kind": "occupancy", "room": "entry", "state": "occupied"},
                  device_id="entry-lamp", actions=[{"capability": "power", "value": False}])
        self.model["climate"]["lux"] = 20
        self.model["occupied"] = {"entry": True}
        for _ in range(2):
            self.strategy.evaluate_ambient_and_occupancy(self.key, self.model)
            self.assertFalse(self.items["entry-lamp"]["power"])

    def test_inspection_rechecks_presence(self):
        ac = self.items["scan-ac-bed3"]
        ac["power"] = True
        room = room_for_item(self.model["plan"], ac)["id"]
        self.model["occupied"][room] = False
        alert = self.strategy.run_home_inspection(self.key, self.model, force=True)
        self.assertIn(ac["id"], {a["deviceId"] for a in alert["actions"]})
        self.model["occupied"][room] = True
        self.strategy.apply_inspection(self.key, self.model, "admin")
        self.assertTrue(ac["power"])
