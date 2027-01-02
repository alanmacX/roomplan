"""Shared automation vocabulary and validation for the editor and assistant."""
from __future__ import annotations

import math
import secrets
from backend.common import Problem, good_id, good_name


RULE_SCHEMA = {
    "triggers": ["metric", "time", "occupancy", "member_event"],
    "metrics": ["pm25", "humidity", "indoor", "outdoor", "lux", "weather"],
    "presence": ["occupied", "vacant"],
    "events": ["arriving", "arrive", "leave", "sleep", "wake"],
    "conditions": ["mode", "mode_not", "time_window", "someone_home", "all_away",
                   "anyone_sleeping", "nobody_sleeping", "metric", "room_occupancy"],
    "modes": ["normal", "home", "arriving", "sleep", "away"],
    "windows": ["night", "day"],
    "targets": ["scene", "device", "cluster_role"],
    "scopes": ["whole_home", "public", "public_main", "rest", "work", "corridor"],
    "logic": ["all", "any"],
    "max_conditions": 5,
    "max_actions": 20,
    "numeric_ops": [">=", "<="],
    "weather_ops": ["contains"],
}


def operators(metric):
    return RULE_SCHEMA["weather_ops" if metric == "weather" else "numeric_ops"]


def number(value):
    if isinstance(value, bool):
        raise ValueError
    n = float(value)
    if not math.isfinite(n):
        raise ValueError
    return n


class RuleDefinitions:
    def _forget_trigger(self, key, rule_id=None):
        """A replaced rule must not inherit time or presence edges from its predecessor."""
        model = self.repo.read_model(key)
        changed = False
        for name in ("rule_edges", "rule_fired"):
            cache = model.get(name, {})
            for entry in list(cache):
                if rule_id is None or entry.split(":", 1)[0] == rule_id:
                    del cache[entry]
                    changed = True
        if changed:
            self.repo.write_model(key, model)

    def _validate_target(self, key, rule):
        kind = rule["action_type"]
        if any(rule[k] is not None and not isinstance(rule[k], str)
               for k in ("scene_id", "device_id", "target_role")):
            raise Problem("自动化动作项数量不合法。")
        if rule["else_actions"] and not rule["conditions"]:
            raise Problem("自动化 ELSE 动作项数量不合法。")
        if kind == "scene":
            if rule["actions"] or rule["else_actions"]:
                raise Problem("自动化 ELSE 动作项数量不合法。")
            if rule["scene_id"] not in self.repo.read_scenes(key):
                raise Problem("找不到要删除的场景。")
            return
        devices = self.control.device_layer
        catalog = devices.get_types()
        plan = self.repo.read_model(key)["plan"]
        if kind == "device":
            specs = [catalog.get(it["type"], {}) for it in plan["items"] if it["id"] == rule["device_id"]]
        else:
            scopes = RULE_SCHEMA["scopes"] + ["room:" + room["id"] for room in plan["rooms"]]
            if rule["scope"] not in scopes:
                raise Problem(f"不支持的批量范围：{rule['scope']}")
            specs = [spec for spec in catalog.values() if rule["target_role"] in spec.get("automation_roles", [])]
        for actions in (rule["actions"], rule["else_actions"]):
            if not isinstance(actions, list) or any(not isinstance(a, dict) or
                    not isinstance(a.get("capability"), str) or "value" not in a for a in actions):
                raise Problem("自动化动作项数量不合法。")
            values = {a["capability"]: a["value"] for a in actions}
            if len(values) != len(actions) or (values and
                    not any(devices.supports_actions(spec, values) for spec in specs)):
                raise Problem("自动化动作项数量不合法。")
        if not rule["actions"]:
            raise Problem("自动化动作项数量不合法。")

    def upsert_automation(self, key: str, body: dict, role: str) -> dict:
        self.control.check_edit_permission(role)
        rid = str(body.get("id") or f"auto_{secrets.token_hex(6)}").strip()
        name = str(body.get("name") or "").strip()
        if not good_id(rid) or not good_name(name):
            raise Problem("请输入合法的自动化规则名称。")
        existing = next((r for r in self.repo.read_automations(key) if r["id"] == rid), {})
        trig = body.get("trigger") if isinstance(body.get("trigger"), dict) else existing.get("trigger", {})
        t_kind = str(trig.get("kind", "metric"))
        if t_kind not in RULE_SCHEMA["triggers"]:
            raise Problem(f"不支持的触发类型：{t_kind}")

        rooms = {room["id"] for room in self.repo.read_model(key)["plan"]["rooms"]}
        occupancy_rooms = rooms | {"any", "corridor"}
        clean_trig: dict = {"kind": t_kind}
        if t_kind == "metric":
            metric = str(trig.get("metric", "pm25"))
            if metric not in RULE_SCHEMA["metrics"]:
                raise Problem(f"不支持的触发指标：{metric}")
            op = str(trig.get("op", ">=" if metric != "weather" else "contains"))
            if op not in operators(metric):
                raise Problem(f"不支持的比较方式：{op}")
            val = trig.get("value", 75 if metric == "pm25" else "雨")
            if metric != "weather":
                try:
                    val = number(val)
                    if val.is_integer():
                        val = int(val)
                except (TypeError, ValueError):
                    raise Problem("触发阈值必须为数字。")
            else:
                val = str(val).strip() or "雨"
            clean_trig.update(metric=metric, op=op, value=val)
        elif t_kind == "time":
            try:
                hr = number(trig.get("hour", 18.5))
            except (TypeError, ValueError):
                raise Problem("定时触发时间无效。")
            if not (0.0 <= hr < 24.0):
                raise Problem("定时触发小时需在 0–24 之间。")
            clean_trig["hour"] = hr
        elif t_kind == "member_event":
            ev = str(trig.get("event", "arrive"))
            if ev not in RULE_SCHEMA["events"]:
                raise Problem(f"不支持的成员事件：{ev}")
            clean_trig["event"] = ev
        else:  # occupancy
            t_room = str(trig.get("room", "corridor"))
            t_state = str(trig.get("state", "occupied"))
            if t_room not in occupancy_rooms or t_state not in RULE_SCHEMA["presence"]:
                raise Problem(f"不支持的人体状态：{t_state}")
            clean_trig.update(room=t_room, state=t_state)

        raw_conds = body.get("conditions", existing.get("conditions", []))
        if not isinstance(raw_conds, list) or len(raw_conds) > RULE_SCHEMA["max_conditions"]:
            raise Problem("前提条件最多 5 项。")
        conds: list[dict] = []
        for c in raw_conds:
            if not isinstance(c, dict):
                raise Problem("前提条件最多 5 项。")
            ck = str(c.get("kind", ""))
            if ck not in RULE_SCHEMA["conditions"]:
                raise Problem(f"不支持的前提条件：{ck}")
            if ck == "metric":
                cm = str(c.get("metric", "indoor"))
                if cm not in RULE_SCHEMA["metrics"]:
                    raise Problem(f"不支持的前提条件指标：{cm}")
                cop = str(c.get("op", ">=" if cm != "weather" else "contains"))
                if cop not in operators(cm):
                    raise Problem(f"不支持的前提条件比较符：{cop}")
                cval = c.get("value", 28 if cm != "weather" else "雨")
                if cm != "weather":
                    try:
                        cval = number(cval)
                        if cval.is_integer():
                            cval = int(cval)
                    except (TypeError, ValueError):
                        raise Problem("前提条件阈值必须为数字。")
                else:
                    cval = str(cval).strip() or "雨"
                conds.append({"kind": "metric", "metric": cm, "op": cop, "value": cval})
            elif ck == "room_occupancy":
                crm = str(c.get("room", "corridor"))
                cst = str(c.get("state", "occupied"))
                if crm not in occupancy_rooms or cst not in RULE_SCHEMA["presence"]:
                    raise Problem(f"不支持的房间状态条件：{cst}")
                conds.append({"kind": "room_occupancy", "room": crm, "state": cst})
            else:
                if ck == "time_window" and c.get("value") not in RULE_SCHEMA["windows"]:
                    raise Problem(f"不支持的前提条件：{ck}")
                if ck in ("mode", "mode_not") and c.get("value") not in RULE_SCHEMA["modes"]:
                    raise Problem(f"不支持的前提条件：{ck}")
                conds.append({"kind": ck, "value": c.get("value")})

        cond_logic = str(body.get("condition_logic", existing.get("condition_logic", "all")))
        if cond_logic not in RULE_SCHEMA["logic"]:
            raise Problem(f"不支持的条件组合逻辑：{cond_logic}")

        action_type = str(body.get("action_type", existing.get("action_type", "cluster_role")))
        if action_type not in RULE_SCHEMA["targets"]:
            raise Problem(f"不支持的动作类型：{action_type}")

        scope = str(body.get("scope") or existing.get("scope") or "whole_home")
        actions = body.get("actions", existing.get("actions", []))
        if not isinstance(actions, list) or len(actions) > RULE_SCHEMA["max_actions"]:
            raise Problem("自动化动作项数量不合法。")
        else_actions = body.get("else_actions", existing.get("else_actions", []))
        if else_actions is None:
            else_actions = []
        if not isinstance(else_actions, list) or len(else_actions) > RULE_SCHEMA["max_actions"]:
            raise Problem("自动化 ELSE 动作项数量不合法。")

        spec = {
            "id": rid,
            "name": name,
            "builtin": bool(existing.get("builtin", False)),
            "enabled": bool(body.get("enabled", existing.get("enabled", True))),
            "trigger": clean_trig,
            "condition_logic": cond_logic,
            "conditions": conds,
            "action_type": action_type,
            "target_role": body.get("target_role", existing.get("target_role")),
            "scope": scope,
            "device_id": body.get("device_id", existing.get("device_id")),
            "scene_id": body.get("scene_id", existing.get("scene_id")),
            "actions": actions,
            "else_actions": else_actions,
        }
        self._validate_target(key, spec)
        if existing and (existing.get("trigger") != clean_trig or existing.get("enabled") != spec["enabled"]):
            self._forget_trigger(key, rid)
        self.repo.save_automation(key, rid, spec)
        self.repo.record_event(key, None, "ok", f"已保存自动化规则「{spec['name']}」", source="strategy")
        return spec

    def delete_automation(self, key: str, rule_id: str, role: str) -> None:
        self.control.check_edit_permission(role)
        existing = next((r for r in self.repo.read_automations(key) if r["id"] == rule_id), None)
        if not existing:
            raise Problem("找不到要删除的自动化规则。", 404)
        if existing.get("builtin"):
            raise Problem("默认规则不能删，可关闭开关。", 400)
        self._forget_trigger(key, rule_id)
        self.repo.delete_automation(key, rule_id)
        self.repo.record_event(key, None, "ok", f"已删除规则「{existing['name']}」", source="strategy")

    def reset_automations(self, key: str, role: str) -> list[dict]:
        self.control.check_edit_permission(role)
        self._forget_trigger(key)
        rules = self.repo.reset_automations(key)
        self.repo.record_event(key, None, "ok", "自动化规则已恢复默认", source="strategy")
        return rules

