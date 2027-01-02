from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from backend.common import room_for_item
from backend.strategy.rule_schema import RuleDefinitions


@dataclass(frozen=True)
class RuleIntent:
    device: dict
    capability: str
    value: object
    rule: dict

    @property
    def rank(self):
        # Explicit devices outrank rooms, then zones, then the whole home.
        # A stable id resolves ties independently of SQL insertion/update order.
        scope = self.rule.get("scope", "whole_home")
        specificity = (3 if self.rule["action_type"] == "device" else
                       2 if scope.startswith("room:") else 1 if scope != "whole_home" else 0)
        return specificity, not self.rule.get("builtin", False), self.rule["id"]


class AutomationRules(RuleDefinitions):
    @staticmethod
    def _matches_trigger(clim: dict, trig: dict) -> bool:
        metric = trig.get("metric")
        op = trig.get("op")
        target = trig.get("value")
        if metric == "weather":
            cur = str(clim.get("weather", "晴"))
            return str(target) in cur
        try:
            cur_num = float(clim[metric])
            tgt_num = float(target)
        except (KeyError, TypeError, ValueError):
            return False
        if op == ">=":
            return cur_num >= tgt_num
        if op == "<=":
            return cur_num <= tgt_num
        return False

    @staticmethod
    def _conditions_match(m: dict, conditions: list[dict], cur_hour: float,
                          condition_logic: str = "all") -> bool:
        if not conditions:
            return True
        cur_mode = m.get("mode", "normal")
        members = m.get("members") or []
        anyone_home = any(mb.get("presence") == "home" for mb in members) if members else (cur_mode != "away")
        anyone_sleeping = any(mb.get("presence") == "home" and mb.get("sleeping") for mb in members)
        results: list[bool] = []
        for cond in conditions:
            ck = cond.get("kind")
            cv = cond.get("value")
            ok = True
            if ck == "mode":
                ok = cur_mode == cv
            elif ck == "mode_not":
                ok = cur_mode != cv
            elif ck == "someone_home":
                ok = not (cur_mode == "away" or (members and not anyone_home))
            elif ck == "all_away":
                ok = not (cur_mode != "away" and anyone_home)
            elif ck == "anyone_sleeping":
                ok = not (cur_mode != "sleep" and not anyone_sleeping)
            elif ck == "nobody_sleeping":
                ok = not (cur_mode == "sleep" or anyone_sleeping)
            elif ck == "time_window":
                if cv == "night":
                    ok = cur_hour >= 22.0 or cur_hour < 6.0
                elif cv == "day":
                    ok = 7.0 <= cur_hour < 19.0
            elif ck == "metric":
                ok = AutomationRules._matches_trigger(m.get("climate") or {}, cond)
            elif ck == "room_occupancy":
                # Older tool clients used nested readings; the live model uses booleans.
                occupancy = m.get("occupied") or {}
                if not occupancy and m.get("occupancy"):
                    occupancy = {k: v.get("occupied") for k, v in m["occupancy"].items() if isinstance(v, dict)}
                room = cond.get("room")
                ids = ("entry", "hall") if room == "corridor" else occupancy if room == "any" else [room]
                readings = [occupancy[rid] for rid in ids if rid in occupancy]
                ok = any(bool(value) == (cond.get("state") == "occupied") for value in readings)
            else:
                ok = False
            results.append(ok)
        if condition_logic == "any":
            return any(results)
        return all(results)

    def _candidates(self, m, rule, types, actions):
        values = {a["capability"]: a["value"] for a in actions}
        if not values:
            return
        for item in m["plan"]["items"]:
            spec = types.get(item.get("type"), {})
            if rule["action_type"] == "device":
                if item["id"] != rule.get("device_id"):
                    continue
            else:
                if rule.get("target_role") not in spec.get("automation_roles", []):
                    continue
                if not self._item_matches_scope(m["plan"], item, rule.get("scope", "whole_home")):
                    continue
            if not self.control.device_layer.supports_actions(spec, values):
                continue
            if m.get("device_overrides", {}).get(item["id"]):
                continue
            room = room_for_item(m["plan"], item) or {}
            if m.get("overrides", {}).get(room.get("id"), 0) > time.time() + 7200:
                continue
            for cap, value in values.items():
                if room.get("sleep"):
                    if cap == "power" and value and item["type"] in ("lamp", "switch"):
                        continue
                    if cap == "position" and value > item.get("position", 0):
                        continue
                    if cap in ("mode", "fan_speed") and value == "强力":
                        if not self.control.device_layer.valid_cap_value(spec["caps"][cap], "静音"):
                            continue
                        value = "静音"
                if cap == "position" and rule["id"] in ("auto_rain_shade", "auto_sunset_shade"):
                    if item.get("position", 0) <= value:
                        continue
                yield RuleIntent(item, cap, value, rule)

    def _dispatch_rules(self, key, m, rules, hour, event_room=None):
        """Evaluate all branches against the same input before writing any device."""
        types = self.control.device_layer.get_types()
        winners = {}
        scenes = {}
        notes = []
        for rule in rules:
            try:
                matched = self._conditions_match(m, rule.get("conditions", []), hour,
                                                 rule.get("condition_logic", "all"))
                if rule["action_type"] == "scene":
                    if matched and rule.get("scene_id"):
                        scenes[rule["scene_id"]] = rule
                    continue
                actions = rule.get("actions" if matched else "else_actions", [])
                for intent in self._candidates(m, rule, types, actions):
                    target = (intent.device["id"], intent.capability)
                    if target not in winners or intent.rank > winners[target].rank:
                        winners[target] = intent
            except (KeyError, TypeError, ValueError, AttributeError):
                logging.exception("Invalid stored automation %s", rule.get("id"))
        for sid in sorted(scenes):
            rule = scenes[sid]
            if sid not in self.repo.read_scenes(key):
                continue
            result = self.trigger_scene(key, m, sid, active_room=rule.get("_event_room", event_room))
            notes.append(f"触发「{rule['name']}」→ {result.get('explanation', '')}")

        applied = {}
        for intent in sorted(winners.values(), key=lambda x: x.capability != "mode"):
            item, cap, value = intent.device, intent.capability, intent.value
            name = intent.rule["name"]
            if self.control.apply_state_internal(key, m, item, cap, value, f"规则:{name}", source="strategy"):
                applied.setdefault(name, {})[item["id"]] = item["name"]
        notes.extend(f"「{name}」已联动 {'、'.join(items.values())}" for name, items in applied.items())
        return notes

    def evaluate_environmental_appliances(self, key: str, m: dict, prev_hour: float | None = None) -> str | None:
        """Evaluate persisted data-driven Automation Rules (metric & time triggers + conditions + Matter scope)."""
        clim = m.get("climate", {})
        now = time.time()
        pm25 = int(clim.get("pm25", 35))
        humidity = int(clim.get("humidity", 55))
        cur_hour = self._current_hour(clim)
        is_stale = bool(clim.get("stale_sim")) or (now - float(clim.get("updated_ts", now)) > float(clim.get("ttl", 300)))
        dev_ovs = m.get("device_overrides", {})
        types = self.control.device_layer.get_types()
        rules = self.repo.read_automations(key)
        edges = m.setdefault("rule_edges", {})
        fired_hours = m.setdefault("rule_fired", {})
        midnight = prev_hour is not None and prev_hour >= 22 and cur_hour < 2
        if midnight:
            fired_hours.clear()
            prev_hour = -1e-9
        pending = []

        for rule in rules:
            if not rule.get("enabled", True):
                continue
            trig = rule.get("trigger") or {}
            t_kind = trig.get("kind", "metric")
            if t_kind not in ("metric", "time"):
                continue

            rid = rule["id"]
            if t_kind == "time":
                target_h = float(trig.get("hour", 18.5))
                if cur_hour < target_h:
                    fired_hours.pop(rid, None)
                    continue
                crossed = (prev_hour is not None and prev_hour < target_h <= cur_hour) or (
                    prev_hour is None and 0 <= cur_hour - target_h < 1 / 60
                )
                if fired_hours.get(rid) or not crossed:
                    continue
                fired_hours[rid] = True
            else:
                if is_stale and trig.get("metric") != "weather":
                    continue
                matched = self._matches_trigger(clim, trig)
                prev_edge = bool(edges.get(rid, False))
                edges[rid] = matched
                if not matched:
                    continue
                if rule.get("action_type") == "scene" and prev_edge:
                    continue
            pending.append(rule)

        notes = self._dispatch_rules(key, m, pending, cur_hour)
        m["last_eval_hour"] = cur_hour

        # Evaluate per-member scheduled bedtime/waketime when clock advances smoothly (<= 2h)
        sched_fired = m.setdefault("member_sched_fired", {})
        if midnight:
            sched_fired.clear()
        if prev_hour is not None and 0 < (cur_hour - prev_hour) <= 2.0:
            def _hhmm_hr(txt: str | None) -> float | None:
                parts = str(txt or "").split(":")
                if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                    return int(parts[0]) + int(parts[1]) / 60.0
                return None

            for mb in list(m.get("members") or []):
                if not mb.get("auto_schedule") or mb.get("presence") != "home":
                    continue
                for ev_name, field in (("sleep", "bedtime"), ("wake", "waketime")):
                    sh = _hhmm_hr(mb.get(field))
                    if sh is None:
                        continue
                    skey = f"{mb['id']}:{ev_name}"
                    if cur_hour < sh:
                        sched_fired.pop(skey, None)
                        continue
                    if prev_hour < sh <= cur_hour and not sched_fired.get(skey):
                        sched_fired[skey] = True
                        if (ev_name == "sleep" and not mb.get("sleeping")) or (ev_name == "wake" and mb.get("sleeping")):
                            res = self.member_event(key, m, mb["id"], ev_name, role="admin")
                            if res.get("explanation"):
                                notes.append(f"定时作息：{res['explanation']}")

        # Safe hysteresis recovery when environment returns to comfortable band
        if not is_stale:
            for it in m["plan"]["items"]:
                if dev_ovs.get(it["id"]):
                    continue
                t_roles = types.get(it.get("type"), {}).get("automation_roles", [])
                if "air_purifier" in t_roles and pm25 <= 35 and it.get("power") and it.get("mode") == "强力":
                    self.control.apply_state_internal(key, m, it, "mode", "自动", "空气转优切回自动", source="strategy")
                elif "dehumidifier" in t_roles and humidity < 50 and it.get("power"):
                    self.control.apply_state_internal(key, m, it, "power", False, "湿度已恢复干爽，暂停除湿", source="strategy")
                elif "humidifier" in t_roles and humidity >= 58 and it.get("power"):
                    self.control.apply_state_internal(key, m, it, "power", False, "湿度达标停止加湿", source="strategy")

        return "；".join(notes) if notes else None
