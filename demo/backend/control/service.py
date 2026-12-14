"""Layer 3: Control Layer (RBAC, Whitelist & Mutex Validation, Orchestration).

Responsible for HOW commands and spatial asset mutations are safely validated,
dispatched, retried, and persisted. Contains NO climate formulas or NLP rules.
"""
from __future__ import annotations

import csv
import io
import json
import math
import secrets
import time

from backend.common import (
    ZONE_TYPES, Problem, distance_to_edges, good_id, good_name,
    is_num, is_point, is_polygon, point_in_poly, room_for_item, segment_distance_to_box
)
from backend.data.repository import IHomeRepository, normalize_member_profile
from backend.device.registry import DeviceLayerService


ROLE_POLICIES = {
    "admin": {
        "label": "家庭成员",
        "can_edit_layout": True,
        "can_manage_types": True,
        "can_import_export": True,
        "allowed_zones": {"public", "rest", "work", "guest"},
        "hide_private_occupancy": False,
    },
    "member": {
        "label": "家庭成员",
        "can_edit_layout": True,
        "can_manage_types": True,
        "can_import_export": True,
        "allowed_zones": {"public", "rest", "work", "guest"},
        "hide_private_occupancy": False,
    },
    "guest": {
        "label": "访客模式",
        "can_edit_layout": False,
        "can_manage_types": False,
        "can_import_export": False,
        "allowed_zones": {"public", "guest"},
        "hide_private_occupancy": True,
    },
}


class ControlLayerService:
    def __init__(self, repo: IHomeRepository, device_layer: DeviceLayerService, mount_origin: list[float]):
        self.repo = repo
        self.device_layer = device_layer
        self.mount_origin = mount_origin
        self.pending_confirms: dict[str, dict] = {}

    # --------------------------------------------------------------------------
    # Spatial RBAC & Desensitized Snapshot Projection
    # --------------------------------------------------------------------------
    def check_edit_permission(self, role: str) -> None:
        if not ROLE_POLICIES.get(role, ROLE_POLICIES["guest"])["can_edit_layout"]:
            raise Problem("访客模式无权修改，请先切回家庭成员。", 403)

    def check_room_access(self, role: str, plan: dict, item: dict) -> dict | None:
        room = room_for_item(plan, item)
        policy = ROLE_POLICIES.get(role, ROLE_POLICIES["guest"])
        zone = (room or {}).get("zone", "public")
        if zone not in policy["allowed_zones"]:
            raise Problem(f"访客模式下不能操作「{room['name'] if room else zone}」。", 403)
        return room

    def project_snapshot(self, key: str, role: str = "admin", model_override: dict | None = None) -> dict:
        m = model_override if model_override is not None else self.repo.read_model(key)
        policy = ROLE_POLICIES.get(role, ROLE_POLICIES["guest"])
        types = self.device_layer.get_types()
        scenes = self.repo.read_scenes(key)
        automations = self.repo.read_automations(key)
        events = self.repo.query_events(key, limit=18)

        now = time.time()
        clim = m.get("climate", {})
        is_stale = bool(clim.get("stale_sim")) or (now - float(clim.get("updated_ts", now)) > float(clim.get("ttl", 300)))

        # Compute estimated ambient lux (deducting artificial lamp gain to prevent self-excitation)
        total_lux = float(clim.get("lux", 110))
        lamp_gain = 0.0
        for it in m["plan"]["items"]:
            tspec = types.get(it.get("type"), {})
            if it.get("power") and tspec.get("lumens_gain", 0) > 0:
                lvl = float(it.get("level", 100)) / 100.0
                lamp_gain += tspec["lumens_gain"] * lvl
        ambient_lux = round(max(0.0, total_lux - lamp_gain * 0.45), 1)

        plan_out = json.loads(json.dumps(m["plan"]))
        occupied_out = dict(m.get("occupied", {}))

        now = time.time()
        g_pass = m.get("guest_pass")
        if isinstance(g_pass, dict) and g_pass.get("active") and float(g_pass.get("expires_at", 0)) <= now:
            g_pass = None
        g_reqs = [r for r in (m.get("guest_requests") or []) if now - float(r.get("created_at", 0)) < 3600 * 6]

        if policy["hide_private_occupancy"]:
            if isinstance(g_pass, dict) and g_pass.get("active") and g_pass.get("allowed_rooms"):
                allowed_rids = set(g_pass["allowed_rooms"])
                hidden_room_ids = {r["id"] for r in plan_out["rooms"] if r["id"] not in allowed_rids}
            else:
                hidden_room_ids = {r["id"] for r in plan_out["rooms"] if r.get("zone") not in policy["allowed_zones"]}
            for r in plan_out["rooms"]:
                if r["id"] in hidden_room_ids:
                    r["restricted"] = True
            plan_out["items"] = [
                it for it in plan_out["items"]
                if it.get("type") != "camera"
                and (room_for_item(plan_out, it) or {}).get("id") not in hidden_room_ids
            ]
            for rid in hidden_room_ids:
                occupied_out.pop(rid, None)
            events = [ev for ev in events if "主卧" not in ev["message"] and "长辈" not in ev["message"]]

        # Project device-scoped mixed-initiative overrides & two-stage grace pre-dimming states
        dev_ovs_raw = m.get("device_overrides", {})
        visible_item_ids = {it["id"] for it in plan_out["items"]}
        device_overrides_out = {
            did: info for did, info in dev_ovs_raw.items()
            if did in visible_item_ids and isinstance(info, dict)
        }
        PINNED_THRESHOLD = now + 7200
        active_overrides = {
            rid: (-1 if exp >= PINNED_THRESHOLD else max(1, int(round(exp - now))))
            for rid, exp in m.get("overrides", {}).items()
            if exp > now
        }
        for did, info in device_overrides_out.items():
            rid = info.get("room_id")
            if rid and rid not in active_overrides:
                active_overrides[rid] = -1 if info.get("kind") == "pinned" else 1

        active_due = {}
        grace_rooms = {}
        for rid, due_entry in m.get("due", {}).items():
            exp = due_entry["exp"] if isinstance(due_entry, dict) else float(due_entry)
            if exp > now:
                rem = max(1, int(round(exp - now)))
                active_due[rid] = rem
                if isinstance(due_entry, dict) and due_entry.get("stage") == "grace":
                    grace_rooms[rid] = rem

        return {
            "plan": plan_out,
            "rev": m["rev"],
            "seq": m["seq"],
            "mode": m["mode"],
            "security": m.get("security", "disarmed"),
            "members": [] if role == "guest" else list(m.get("members") or []),
            "active_member_id": None if role == "guest" else m.get("active_member_id"),
            "conflict_notice": None if role == "guest" else m.get("conflict_notice"),
            "active_activities": {
                sid: {"id": sid, "name": info.get("name", sid), "rooms": info.get("rooms", [])}
                for sid, info in (m.get("active_activities") or {}).items()
            },
            "guest_pass": g_pass if (isinstance(g_pass, dict) and g_pass.get("active")) else None,
            "guest_requests": g_reqs,
            "inspection_alert": None if role == "guest" else m.get("inspection_alert"),
            "undo_stack": [] if role == "guest" else (m.get("undo_stack") or [])[:6],
            "occupied": occupied_out,
            "overrides": active_overrides,
            "device_overrides": device_overrides_out,
            "due": active_due,
            "grace_rooms": grace_rooms,
            "climate": {**clim, "is_stale": is_stale, "ambient_lux": ambient_lux},
            "delay": m.get("delay", 6),
            "override_ttl": m.get("override_ttl", 15),
            "last_explanation": m.get("last_explanation", ""),
            "scenes": scenes,
            "automations": automations,
            "events": events,
            "mountOrigin": self.mount_origin,
            "role": role,
            "roleLabel": policy["label"],
            "permissions": {
                "canEditLayout": policy["can_edit_layout"],
                "canManageTypes": policy["can_manage_types"],
                "canImportExport": policy["can_import_export"],
                "allowedZones": sorted(policy["allowed_zones"]),
            },
        }

    # --------------------------------------------------------------------------
    # Command Validation, Cross-Attribute Mutex & Execution
    # --------------------------------------------------------------------------
    def apply_state_internal(self, key: str, m: dict, item: dict, cap: str, val: object,
                             reason: str, source: str = "strategy") -> bool:
        """Internal state write invoked by Strategy Layer after arbitration."""
        types = self.device_layer.get_types()
        tspec = types.get(item["type"], {})
        caps = tspec.get("caps", {})
        if cap not in caps or not self.device_layer.valid_cap_value(caps[cap], val):
            return False
        if item.get(cap) == val:
            return False
        prev_val = item.get(cap)
        self.device_layer.execute_simulated(item, cap, val, "ok")
        snapshot_state = {k: item[k] for k in caps if k in item}
        info = self._format_cap_change(item, cap, val)
        self.repo.record_event(key, item["id"], "ok", f"{item['name']} · {info}（{reason}）", snapshot_state, source=source)
        self._push_undo(m, item, cap, prev_val, f"{item['name']} · {info}（{reason}）", source)
        return True

    @staticmethod
    def _push_undo(m: dict, item: dict, cap: str, prev_val: object, summary: str, source: str) -> None:
        if prev_val is None:
            return
        stack = m.setdefault("undo_stack", [])
        stack.insert(0, {
            "id": "u_" + secrets.token_hex(3),
            "device_id": item["id"],
            "name": item["name"],
            "capability": cap,
            "prev_value": prev_val,
            "summary": summary,
            "source": source,
            "ts": time.time(),
        })
        m["undo_stack"] = stack[:15]

    def undo_change(self, key: str, m: dict, undo_id: str, role: str) -> dict:
        self.check_edit_permission(role)
        stack = m.get("undo_stack") or []
        idx = next((i for i, u in enumerate(stack) if u.get("id") == undo_id), -1)
        if idx < 0:
            raise Problem("该记录已过期或已撤回。", 404)
        entry = stack.pop(idx)
        item = self._find_item(m, entry["device_id"])
        self.device_layer.execute_simulated(item, entry["capability"], entry["prev_value"], "ok")
        info = self._format_cap_change(item, entry["capability"], entry["prev_value"])
        self.repo.record_event(key, item["id"], "ok", f"{item['name']} · 已撤回并恢复为{info}", source="manual")
        self.repo.write_model(key, m)
        return {"restored": f"{item['name']}已恢复为{info}"}

    def _format_cap_change(self, item: dict, cap: str, val: object) -> str:
        if cap == "power":
            if item["type"] in ("lamp", "switch"):
                return "开灯" if val else "关灯"
            if item["type"] == "camera":
                return "开启镜头" if val else "休眠镜头"
            return "开机" if val else "关机"
        if cap == "locked":
            return "已上锁" if val else "已开锁"
        if cap == "level":
            return f"亮度 {val}%"
        if cap == "color_temp":
            return f"色温 {val}"
        if cap == "position":
            return f"窗帘开合 {val}%"
        if cap == "target":
            return f"目标温度 {val}°C"
        if cap == "pan":
            return f"云台视角 {val}°"
        if cap == "night_vision":
            return f"红外夜视 {val}"
        if cap == "mode":
            return f"模式 {val}"
        if cap == "fan_speed":
            return f"风速 {val}"
        meta = self.device_layer.get_types().get(item.get("type", ""), {}).get("cap_meta", {}).get(cap, {})
        label = meta.get("label", cap)
        if isinstance(val, bool):
            if val and meta.get("true_label"):
                return str(meta["true_label"])
            if (not val) and meta.get("false_label"):
                return str(meta["false_label"])
            return f"{'开启' if val else '关闭'}{label}"
        unit = meta.get("unit", "")
        return f"{label} {val}{unit}"

    def dispatch_command(self, key: str, m: dict, device_id: str, body: dict,
                         role: str = "admin", on_manual_override=None,
                         actor_id: str | None = None) -> dict:
        item = self._find_item(m, device_id)
        room = self.check_room_access(role, m["plan"], item)

        cap = body.get("capability")
        val = body.get("value")
        types = self.device_layer.get_types()
        tspec = types.get(item["type"], {})
        caps = tspec.get("caps", {})
        cap_meta = tspec.get("cap_meta", {})

        if not isinstance(cap, str) or cap not in caps:
            raise Problem(f"白名单拦截：设备「{item['name']}」不支持能力项 {cap}。", 400)
        if not self.device_layer.valid_cap_value(caps[cap], val):
            raise Problem(f"参数值域越界：{cap} 允许范围为 {caps[cap]}，当前传入 {val}。", 400)

        # Cross-attribute mutex guard (e.g., AC Fan-Only mode locks target temperature)
        readonly_guard = cap_meta.get(cap, {}).get("readonly_when")
        if isinstance(readonly_guard, dict):
            for gk, gv in readonly_guard.items():
                if item.get(gk) == gv:
                    raise Problem(f"跨属性互斥拦截：当前处于「{gv}」模式，{cap_meta[cap]['label']}已锁定只读。", 400)

        if role == "guest":
            if item.get("type") == "camera":
                raise Problem("访客模式无权操作室内摄像头。", 403)
            if item.get("type") == "lock":
                raise Problem("访客模式无权操作智能门锁。", 403)
            gp = m.get("guest_pass")
            if isinstance(gp, dict) and gp.get("active") and float(gp.get("expires_at", 0)) > time.time():
                if cap == "target" and isinstance(gp.get("temp_bounds"), list) and len(gp["temp_bounds"]) == 2:
                    lo_t, hi_t = gp["temp_bounds"]
                    if isinstance(val, (int, float)) and not (lo_t <= val <= hi_t):
                        raise Problem(f"当前访客温度范围为 {lo_t}–{hi_t}°C，可向主人发起一次性申请。", 403)
                if gp.get("preset") == "service" and item.get("type") == "ac":
                    raise Problem("当前家政卡仅开放照明与窗帘。", 403)

        outcome = body.get("outcome", "ok")
        if outcome not in ("ok", "offline", "fail", "timeout"):
            raise Problem("未知的回执模拟状态。", 400)

        eff_actor_id = None if role == "guest" else (actor_id or body.get("actor_id") or m.get("active_member_id"))
        actor_mb = next((x for x in (m.get("members") or []) if x.get("id") == eff_actor_id), None) if eff_actor_id else None
        prev_val = item.get(cap)
        now = time.time()

        exec_res = self.device_layer.execute_simulated(item, cap, val, outcome)
        if outcome == "ok":
            snapshot_state = {k: item[k] for k in caps if k in item}
            staged_suffix = " [关机预配置 Staged]" if exec_res["staged"] else ""
            info = self._format_cap_change(item, cap, val)
            extra_note = ""
            if actor_mb and room and room.get("zone") == "public":
                last_map = m.setdefault("device_last_actor", {})
                prev_touch = last_map.get(item["id"])
                if (
                    prev_touch
                    and prev_touch.get("actor_id")
                    and prev_touch["actor_id"] != actor_mb["id"]
                    and (now - float(prev_touch.get("ts", 0))) <= 60.0
                    and prev_touch.get("cap") == cap
                ):
                    if (
                        item["type"] == "ac"
                        and cap == "target"
                        and isinstance(prev_val, (int, float))
                        and isinstance(val, (int, float))
                        and abs(float(prev_val) - float(val)) >= 1.5
                    ):
                        w_a = 1.4 if prev_touch.get("role_tag") == "elder" else 1.0
                        w_b = 1.4 if actor_mb.get("role_tag") == "elder" else 1.0
                        sug_t = round(((w_a * float(prev_val) + w_b * float(val)) / (w_a + w_b)) * 2) / 2
                        has_elder = (prev_touch.get("role_tag") == "elder" or actor_mb.get("role_tag") == "elder")
                        sug_fan = "静音" if has_elder else "自动"
                        m["conflict_notice"] = {
                            "id": f"cf_{int(now) % 100000}",
                            "device_id": item["id"],
                            "device_name": item["name"],
                            "actor_a": prev_touch["actor_name"],
                            "actor_b": actor_mb["name"],
                            "val_a": prev_val,
                            "val_b": val,
                            "suggested_target": sug_t,
                            "suggested_fan": sug_fan,
                            "summary": f"{prev_touch['actor_name']}刚设 {prev_val:g}°C、{actor_mb['name']}刚改 {val:g}°C，建议折中为 {sug_t:g}°C{' 静音' if has_elder else ''}",
                            "ts": now,
                        }
                    else:
                        extra_note = f"（与{prev_touch['actor_name']}刚刚调整交替）"
                last_map[item["id"]] = {
                    "actor_id": actor_mb["id"],
                    "actor_name": actor_mb["name"],
                    "role_tag": actor_mb.get("role_tag", "adult"),
                    "cap": cap,
                    "value": val,
                    "ts": now,
                }
            actor_prefix = f"{actor_mb['name']} · " if actor_mb else ""
            self.repo.record_event(
                key, item["id"], "ok",
                f"{actor_prefix}{item['name']} · {info}{staged_suffix}{extra_note}（手动控制）",
                snapshot_state, source="manual",
                actor=actor_mb["name"] if actor_mb else None,
            )
            # Record Context-Aware Mixed-Initiative Override per Device!
            self._record_human_intent_override(m, item, room, cap, val, actor_mb=actor_mb)
            if on_manual_override:
                on_manual_override(key, m)
        else:
            err_msg = {
                "offline": f"{item['name']}离线，请检查电源或重试",
                "fail": f"{item['name']}操作失败，已保留原状态",
                "timeout": f"{item['name']}响应超时，已保留原状态",
            }[outcome]
            self.repo.record_event(key, item["id"], outcome, err_msg, None, source="manual")

        self.repo.write_model(key, m)
        return {"result": outcome, "staged": exec_res["staged"], "item": item}

    # --------------------------------------------------------------------------
    # High-Impact Action Secondary Confirmation Tokens (E3 Safety Guardrail)
    # --------------------------------------------------------------------------
    def create_confirm_token(self, key: str, actions: list[dict], explanation: str, tier_used: str,
                             scene_request: dict | None = None, risk_summary: str = "") -> str:
        tok = secrets.token_urlsafe(16)
        now = time.time()
        self.pending_confirms = {k: v for k, v in self.pending_confirms.items() if v["exp"] > now}
        self.pending_confirms[tok] = {
            "key": key,
            "actions": actions,
            "scene_request": scene_request,
            "risk_summary": risk_summary or explanation,
            "explanation": explanation,
            "tier_used": tier_used,
            "exp": now + 180,
        }
        return tok

    def execute_confirmed_token(self, key: str, m: dict, token: str, role: str,
                                scene_runner=None) -> dict:
        entry = self.pending_confirms.pop(token, None)
        if not entry or entry["key"] != key or entry["exp"] < time.time():
            raise Problem("确认令牌已过期或无效，请重新发起指令。", 400)
        applied = []
        if entry.get("actions"):
            applied.extend(self.execute_action_batch(
                key, m, entry["actions"], role, source=entry["tier_used"], reason="二次确认执行"
            ))
        sc_req = entry.get("scene_request")
        if sc_req and scene_runner:
            sc_res = scene_runner(sc_req)
            applied.append({"name": f"场景：{sc_req.get('mode')}", "capability": "scene", "value": sc_req.get("mode")})
            expl = sc_res.get("explanation") or "已确认并切换场景。"
        else:
            bits = "、".join(
                f"{a.get('name', a.get('deviceId', ''))}{'已开锁' if a.get('capability') == 'locked' and a.get('value') is False else '已完成'}"
                for a in applied
            )
            expl = f"已确认执行：{bits}。" if bits else "已确认并全部执行。"
        m["last_explanation"] = expl
        self.repo.write_model(key, m)
        return {"applied": applied, "reply": expl, "explanation": expl, "tier_used": entry["tier_used"]}

    def execute_action_batch(self, key: str, m: dict, actions: list[dict], role: str,
                             source: str, reason: str, actor: str | None = None) -> list[dict]:
        types = self.device_layer.get_types()
        applied = []
        rejected = []
        for act in actions:
            dev_id = act.get("deviceId")
            cap = act.get("capability")
            val = act.get("value")
            try:
                item = self._find_item(m, dev_id)
            except Problem:
                rejected.append({"deviceId": dev_id, "error": f"白名单拦截：不存在设备 ID {dev_id}"})
                continue
            self.check_room_access(role, m["plan"], item)
            tspec = types.get(item["type"], {})
            caps = tspec.get("caps", {})
            if cap not in caps or not self.device_layer.valid_cap_value(caps[cap], val):
                rejected.append({"deviceId": dev_id, "error": f"白名单拦截：{item['name']} 参数 {cap}={val} 越界或不支持"})
                continue
            readonly_guard = tspec.get("cap_meta", {}).get(cap, {}).get("readonly_when")
            if isinstance(readonly_guard, dict) and any(item.get(gk) == gv for gk, gv in readonly_guard.items()):
                rejected.append({"deviceId": dev_id, "error": f"互斥拦截：{item['name']} 当前模式下 {cap} 不可调"})
                continue
            prev_val = item.get(cap)
            self.device_layer.execute_simulated(item, cap, val, "ok")
            snapshot_state = {k: item[k] for k in caps if k in item}
            info = self._format_cap_change(item, cap, val)
            actor_prefix = f"{actor} · " if actor else ""
            self.repo.record_event(
                key, item["id"], "ok",
                f"{actor_prefix}{item['name']} · {info}（{reason}）",
                snapshot_state, source=source, actor=actor,
            )
            self._push_undo(m, item, cap, prev_val, f"{item['name']} · {info}（{reason}）", source)
            if source in ("slot_engine", "fallback", "local_vlm", "home_harness"):
                rm_hit = room_for_item(m["plan"], item)
                self._record_human_intent_override(m, item, rm_hit, cap, val)
            applied.append({"deviceId": item["id"], "name": item["name"], "capability": cap, "value": val})

        if rejected and not applied:
            err_detail = "；".join(r["error"] for r in rejected)
            self.repo.record_event(key, None, "fail", err_detail, None, source=source)
            raise Problem(err_detail, 400)
        return applied

    # --------------------------------------------------------------------------
    # Spatial Layout Validation, Ceiling Mount & Atomic CSV/JSON Asset Management
    # --------------------------------------------------------------------------
    def replace_plan(self, key: str, m: dict, body: dict, role: str, on_after_change=None) -> str | None:
        self.check_edit_permission(role)
        p = body.get("plan")
        if body.get("rev") != m["rev"]:
            raise Problem("版本冲突 (409)：户型已在其他窗口更新，请刷新后再保存。", 409)
        if not isinstance(p, dict) or p.get("key") != key or not is_polygon(p.get("outline")):
            raise Problem("户型外边界多边形无效。")
        if not good_name(p.get("title")):
            raise Problem("请输入 1–70 字符的有效户型名称。")

        for field in ("walls", "doors", "windows"):
            segs = p.get(field)
            if not isinstance(segs, list) or len(segs) > 280 or any(
                not isinstance(w, dict) or not is_point(w.get("a")) or not is_point(w.get("b")) or w["a"] == w["b"]
                for w in segs
            ):
                raise Problem(f"空间线段数据 ({field}) 无效。")

        rooms = p.get("rooms")
        if not isinstance(rooms, list) or len(rooms) > 35:
            raise Problem("房间列表无效。")
        r_ids = set()
        clean_rooms = []
        for r in rooms:
            if (not isinstance(r, dict) or not good_id(r.get("id")) or r["id"] in r_ids
                    or not good_name(r.get("name")) or not is_polygon(r.get("p")) or not is_point(r.get("tag"))):
                raise Problem("房间编号、名称或多边形轮廓无效。")
            r_ids.add(r["id"])
            zone = r.get("zone") if r.get("zone") in ZONE_TYPES else ("rest" if r.get("sleep") else "public")
            clean_rooms.append({
                "id": r["id"],
                "name": r["name"].strip(),
                "p": r["p"],
                "tag": r["tag"],
                "zone": zone,
                "sleep": bool(r.get("sleep", zone == "rest")),
                "autonomy": r.get("autonomy") if r.get("autonomy") in ("occupancy", "vacancy", "manual") else "occupancy",
            })

        items = p.get("items")
        if not isinstance(items, list) or len(items) > 260:
            raise Problem("物品列表无效。")

        types = self.device_layer.get_types()
        old_items = {v["id"]: v for v in m["plan"]["items"]}
        new_ids = {v.get("id") for v in items if isinstance(v, dict)}

        # Referential integrity check when deleting items referenced by custom scenes
        removed_ids = set(old_items.keys()) - new_ids
        if removed_ids and not body.get("force"):
            self._check_scene_references(key, removed_ids, old_items)

        seen_ids = set()
        clean_items = []
        portal_warning = None

        for v in items:
            if (not isinstance(v, dict) or not good_id(v.get("id")) or v["id"] in seen_ids
                    or not good_name(v.get("name")) or not isinstance(v.get("type"), str)
                    or v["type"] not in (*types.keys(), "scanned")
                    or not all(is_num(v.get(k), lo, hi) for k, lo, hi in (
                        ("x", -15000, 15000), ("y", -15000, 15000),
                        ("w", 5, 2200), ("h", 5, 2200), ("angle", -3600, 3600)
                    ))):
                raise Problem("物品坐标、尺寸、类型或名称不合法。")
            seen_ids.add(v["id"])
            prev = old_items.get(v["id"])
            if prev and prev.get("mount") == "ceiling":
                clean_items.append({**prev, "name": v["name"].strip()})
                continue

            # Portal clearance warning check (deep domain 1: doorway blockage)
            if v["type"] not in ("lamp", "switch", "curtain", "sensor", "scanned"):
                for door in p["doors"]:
                    if segment_distance_to_box(door["a"], door["b"], v["x"], v["y"]) < max(18.0, min(v["w"], v["h"]) * 0.35):
                        portal_warning = f"提示：「{v['name']}」靠近门洞通行净空区，建议微调位置保障无障碍通行。"

            obj = {k: v[k] for k in ("id", "type", "name", "x", "y", "w", "h", "angle")}
            obj["name"] = obj["name"].strip()
            tspec = types.get(v["type"])
            if tspec:
                for ck, domain in tspec.get("caps", {}).items():
                    if prev and prev["type"] == v["type"] and ck in prev:
                        obj[ck] = prev[ck]
                    elif ck in v and self.device_layer.valid_cap_value(domain, v[ck]):
                        obj[ck] = v[ck]
                self.device_layer.ensure_defaults(obj, tspec)
            clean_items.append(obj)

        m["plan"] = {
            "key": key,
            "title": p["title"].strip(),
            "outline": p["outline"],
            "rooms": clean_rooms,
            "walls": p["walls"],
            "doors": p["doors"],
            "windows": p["windows"],
            "items": clean_items,
        }
        if body.get("replace"):
            m.update(mode="normal", occupied={}, overrides={}, due={})
        if removed_ids:
            self._cleanup_removed_devices(key, m, removed_ids, force=bool(body.get("force")))
        valid_room_ids = {r["id"] for r in clean_rooms}
        if isinstance(m.get("occupied"), dict):
            m["occupied"] = {rid: v for rid, v in m["occupied"].items() if rid in valid_room_ids}
        if isinstance(m.get("due"), dict):
            m["due"] = {rid: v for rid, v in m["due"].items() if rid in valid_room_ids}
        if isinstance(m.get("members"), list):
            m["members"] = [normalize_member_profile(mb, m["plan"]) for mb in m["members"]]
        m["rev"] += 1
        msg = "已保存户型与空间资产布局" + (f"（{portal_warning}）" if portal_warning else "")
        self.repo.record_event(key, None, "ok", msg, source="layout")
        if on_after_change:
            on_after_change(key, m)
        self.repo.write_model(key, m)
        return portal_warning

    def _cleanup_removed_devices(self, key: str, m: dict, removed_ids: set[str], force: bool = False) -> None:
        """Cascade-clean per-device overrides, actor/scene ownership, delayed timers, scenes, and automations."""
        if not removed_ids:
            return
        for map_key in ("overrides", "device_overrides", "device_last_actor", "device_scene_owner"):
            bucket = m.get(map_key)
            if isinstance(bucket, dict):
                for did in list(bucket.keys()):
                    if did in removed_ids:
                        bucket.pop(did, None)
        if isinstance(m.get("delayed_queue"), list):
            m["delayed_queue"] = [q for q in m["delayed_queue"] if q.get("deviceId") not in removed_ids]
        if force:
            scenes = self.repo.read_scenes(key)
            for sid, sdata in scenes.items():
                orig = sdata.get("actions") or []
                kept = [a for a in orig if a.get("deviceId") not in removed_ids]
                if len(kept) != len(orig):
                    sdata["actions"] = kept
                    self.repo.save_scene(key, sid, sdata)
            for rule in self.repo.read_automations(key):
                dirty = False
                for key_list in ("actions", "then"):
                    if isinstance(rule.get(key_list), list):
                        orig_a = rule[key_list]
                        kept_a = [a for a in orig_a if a.get("deviceId") not in removed_ids]
                        if len(kept_a) != len(orig_a):
                            rule[key_list] = kept_a
                            dirty = True
                            if not kept_a:
                                rule["enabled"] = False
                if rule.get("deviceId") in removed_ids or rule.get("trigger_device") in removed_ids:
                    rule["enabled"] = False
                    dirty = True
                if dirty:
                    self.repo.save_automation(key, rule["id"], rule)

    def _check_scene_references(self, key: str, removed_ids: set[str], old_items: dict[str, dict]) -> None:
        scenes = self.repo.read_scenes(key)
        for sid, sdata in scenes.items():
            for act in sdata.get("actions", []):
                did = act.get("deviceId")
                if did in removed_ids:
                    dname = old_items[did]["name"]
                    raise Problem(
                        f"「{dname}」正被场景「{sdata.get('name', sid)}」使用，移除会同时从场景解绑。",
                        409
                    )

    def mount_ceiling_lamp(self, key: str, m: dict, data: dict, role: str, on_after_change=None) -> dict:
        self.check_edit_permission(role)
        u, v = data.get("u"), data.get("v")
        if key not in ("apple", "house") or not is_num(u, -25, 25) or not is_num(v, -25, 25):
            raise Problem("请在扫描客厅有效范围内选点安装吸顶灯。")
        if key == "house":
            origin = [816.2013, 825.0033]
            living_rm = next((r for r in m["plan"]["rooms"] if r["id"] == "living"), None)
            poly = living_rm["p"] if living_rm else m["plan"]["outline"]
        else:
            origin = self.mount_origin
            poly = m["plan"]["outline"]
        x, y = [100 * a + b for a, b in zip((u, v), origin)]
        if not point_in_poly(x, y, poly) or distance_to_edges(x, y, poly) < 16:
            raise Problem("边界阻断：安装点位于客厅外或距墙不足 16 厘米。")
        mounted = [o for o in m["plan"]["items"] if o.get("mount") == "ceiling"]
        if len(mounted) >= 4:
            raise Problem("样例客厅最多允许安装 4 盏吸顶灯。")
        if any(math.hypot(o["x"] - x, o["y"] - y) < 28 for o in mounted):
            raise Problem("间距阻断：安装点距已有吸顶灯不足 28 厘米。")

        n = 1 + max((o.get("n", 0) for o in mounted), default=0)
        obj = {
            "id": "bulb-" + secrets.token_hex(4),
            "type": "lamp",
            "mount": "ceiling",
            "n": n,
            "name": f"吸顶灯 {n}",
            "x": round(x, 4),
            "y": round(y, 4),
            "w": 18,
            "h": 18,
            "angle": 0,
            "power": False,
            "level": 65,
            "color_temp": "暖白",
        }
        m["plan"]["items"].append(obj)
        m["rev"] += 1
        self.repo.record_event(key, obj["id"], "ok", f"三维射线安装 {obj['name']}", {"power": False, "level": 65}, source="layout")
        if on_after_change:
            on_after_change(key, m)
        self.repo.write_model(key, m)
        return obj

    def remove_device(self, key: str, m: dict, device_id: str, role: str, force: bool = False, on_after_change=None) -> None:
        self.check_edit_permission(role)
        obj = self._find_item(m, device_id)
        if not force:
            self._check_scene_references(key, {device_id}, {device_id: obj})
        m["plan"]["items"].remove(obj)
        self._cleanup_removed_devices(key, m, {device_id}, force=force)
        m["rev"] += 1
        self.repo.record_event(key, device_id, "ok", f"已移除资产 {obj['name']}", source="layout")
        if on_after_change:
            on_after_change(key, m)
        self.repo.write_model(key, m)

    def export_items_csv(self, key: str, role: str) -> str:
        if role == "guest":
            raise Problem("访客无权导出家庭资产清单。", 403)
        m = self.repo.read_model(key)
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["id", "name", "type", "room", "x", "y", "w", "h", "angle", "power", "level", "mode", "target", "position"])
        for it in m["plan"]["items"]:
            rm = room_for_item(m["plan"], it)
            writer.writerow([
                it["id"], it["name"], it["type"], rm["name"] if rm else "",
                round(it["x"], 2), round(it["y"], 2), round(it["w"], 2), round(it["h"], 2), round(it.get("angle", 0), 1),
                "" if "power" not in it else str(it["power"]).lower(),
                it.get("level", ""), it.get("mode", ""), it.get("target", ""), it.get("position", ""),
            ])
        return buf.getvalue()

    def _pick_room_point(self, plan: dict, room: dict, existing_items: list[dict]) -> tuple[float, float]:
        """Compute a clean non-overlapping coordinate inside a room polygon near its label anchor."""
        poly = room.get("p") or plan.get("outline") or []
        tx, ty = room.get("tag", [0.0, 0.0])
        if not poly:
            return round(float(tx), 2), round(float(ty), 2)
        cx = sum(p[0] for p in poly) / len(poly)
        cy = sum(p[1] for p in poly) / len(poly)
        base_x, base_y = (float(tx), float(ty)) if point_in_poly(tx, ty, poly) else (cx, cy)
        offsets = [
            (0, 0), (26, 0), (-26, 0), (0, 26), (0, -26),
            (32, 24), (-32, 24), (32, -24), (-32, -24), (52, 0), (-52, 0),
        ]
        for dx, dy in offsets:
            cand_x, cand_y = base_x + dx, base_y + dy
            if not point_in_poly(cand_x, cand_y, poly):
                continue
            if all(math.hypot(cand_x - o["x"], cand_y - o["y"]) >= 20 for o in existing_items):
                return round(cand_x, 2), round(cand_y, 2)
        return round(base_x, 2), round(base_y, 2)

    def _resolve_room_by_hint(self, plan: dict, hint: str) -> dict | None:
        h = (hint or "").strip()
        if not h:
            return None
        for r in plan.get("rooms", []):
            if r["id"] == h or r["name"] == h:
                return r
        for r in plan.get("rooms", []):
            if h in r["name"] or r["name"] in h:
                return r
        return None

    def add_device_to_room(self, key: str, m: dict, body: dict, role: str, on_after_change=None) -> dict:
        """Quick-add a smart device or furniture item into a chosen room with auto placement."""
        self.check_edit_permission(role)
        types = self.device_layer.get_types()
        itype = str(body.get("type", "")).strip()
        if itype not in types:
            raise Problem(f"未知的设备类型 '{itype}'。")
        tspec = types[itype]
        room = self._resolve_room_by_hint(m["plan"], str(body.get("room_id", body.get("room", ""))))
        if not room:
            rooms = m["plan"].get("rooms", [])
            if not rooms:
                raise Problem("当前户型尚未创建房间，请先添加房间。")
            room = rooms[0]

        raw_name = str(body.get("name", "")).strip() or f"{room['name']}{tspec['name']}"
        if not good_name(raw_name):
            raise Problem("请输入 1–70 字符的有效设备名称。")
        raw_id = str(body.get("id", "")).strip() or f"{room['id']}-{itype}-{secrets.token_hex(2)}"
        if not good_id(raw_id) or any(o["id"] == raw_id for o in m["plan"]["items"]):
            raw_id = f"{itype}-{secrets.token_hex(4)}"

        if "x" in body and "y" in body and is_num(body.get("x"), -15000, 15000) and is_num(body.get("y"), -15000, 15000):
            x, y = round(float(body["x"]), 2), round(float(body["y"]), 2)
            if not point_in_poly(x, y, m["plan"]["outline"]):
                raise Problem("摆放位置超出当前户型范围。")
            landed_rm = room_for_item(m["plan"], {"x": x, "y": y})
            if landed_rm:
                room = landed_rm
        else:
            x, y = self._pick_room_point(m["plan"], room, m["plan"]["items"])
        obj = {
            "id": raw_id,
            "type": itype,
            "name": raw_name,
            "x": x,
            "y": y,
            "w": float(tspec.get("w", 40)),
            "h": float(tspec.get("h", 40)),
            "angle": 0,
        }
        self.device_layer.ensure_defaults(obj, tspec)
        m["plan"]["items"].append(obj)
        m["rev"] += 1
        self.repo.record_event(key, obj["id"], "ok", f"已添加设备「{obj['name']}」至 {room['name']}", source="layout")
        if on_after_change:
            on_after_change(key, m)
        self.repo.write_model(key, m)
        return obj

    def update_device(self, key: str, m: dict, device_id: str, body: dict, role: str, on_after_change=None) -> dict:
        """Update device display name or reassign it to another room cleanly."""
        self.check_edit_permission(role)
        obj = self._find_item(m, device_id)
        changed = []
        if "name" in body:
            new_name = str(body["name"]).strip()
            if not good_name(new_name):
                raise Problem("请输入 1–70 字符的有效设备名称。")
            if new_name != obj["name"]:
                obj["name"] = new_name
                changed.append(f"重命名为「{new_name}」")
        if "room_id" in body and body["room_id"]:
            target_rm = self._resolve_room_by_hint(m["plan"], str(body["room_id"]))
            if not target_rm:
                raise Problem("找不到目标房间。")
            cur_rm = room_for_item(m["plan"], obj)
            if not cur_rm or cur_rm["id"] != target_rm["id"]:
                nx, ny = self._pick_room_point(m["plan"], target_rm, [o for o in m["plan"]["items"] if o["id"] != device_id])
                obj["x"], obj["y"] = nx, ny
                if obj.get("mount") == "ceiling":
                    obj.pop("mount", None)
                changed.append(f"移至 {target_rm['name']}")
        if changed:
            m["rev"] += 1
            self.repo.record_event(key, obj["id"], "ok", f"{obj['name']} · {'，'.join(changed)}", source="layout")
            if on_after_change:
                on_after_change(key, m)
            self.repo.write_model(key, m)
        return obj

    def import_items_batch(self, key: str, m: dict, body: dict, role: str, dry_run: bool = False) -> int | dict:
        """Atomic CSV or JSON batch item import with smart room-name auto-placement & dry-run preview (F1)."""
        self.check_edit_permission(role)
        fmt = body.get("format", "csv")
        raw_text = body.get("content", "")
        mode = body.get("mode", "merge")
        if mode not in ("merge", "replace"):
            mode = "merge"
        if not isinstance(raw_text, str) or not raw_text.strip():
            raise Problem("导入文件内容为空。")

        types = self.device_layer.get_types()
        outline = m["plan"]["outline"]
        existing_by_id = {o["id"]: o for o in m["plan"]["items"]}
        rows_to_apply: list[dict] = []
        preview_rows: list[dict] = []
        placed_pool = list(m["plan"]["items"]) if mode == "merge" else []

        if fmt == "csv":
            reader = csv.DictReader(io.StringIO(raw_text.strip()))
            fields = set(reader.fieldnames or [])
            if not {"id", "name", "type"}.issubset(fields) or (not {"x", "y"}.issubset(fields) and "room" not in fields):
                raise Problem("CSV 表头需包含 id, name, type，以及 (x, y) 坐标或 room 房间列。")
            raw_list = list(reader)
        else:
            try:
                parsed = json.loads(raw_text)
                raw_list = parsed["items"] if isinstance(parsed, dict) and "items" in parsed else parsed
            except ValueError:
                raise Problem("JSON 格式解析失败。")
            if not isinstance(raw_list, list):
                raise Problem("JSON 资产文件需为物品数组。")

        if len(raw_list) == 0 or len(raw_list) > 200:
            raise Problem("单次批量导入条数需在 1–200 条之间。")

        seen = set()
        for idx, row in enumerate(raw_list, start=2 if fmt == "csv" else 1):
            prefix = f"第 {idx} 行校验失败（整批已原子回滚）："
            iid = str(row.get("id", "")).strip()
            iname = str(row.get("name", "")).strip()
            itype = str(row.get("type", "")).strip()
            room_hint = str(row.get("room", "")).strip()
            row_err = None

            if not good_id(iid) or iid in seen:
                row_err = f"物品编号 '{iid}' 非法或重复。"
            else:
                seen.add(iid)
            if not row_err and not good_name(iname):
                row_err = "物品名称无效。"
            if not row_err and itype not in (*types.keys(), "scanned"):
                row_err = f"未知的设备/家具类型 '{itype}'。"

            x = y = w = h = ang = 0.0
            resolved_room_name = ""
            if not row_err:
                tspec = types.get(itype, {})
                x_raw = str(row.get("x", "")).strip()
                y_raw = str(row.get("y", "")).strip()
                try:
                    w = float(row["w"]) if str(row.get("w", "")).strip() else float(tspec.get("w", 40))
                    h = float(row["h"]) if str(row.get("h", "")).strip() else float(tspec.get("h", 40))
                    ang = float(row["angle"]) if str(row.get("angle", "")).strip() else 0.0
                    if x_raw != "" and y_raw != "":
                        x = float(x_raw)
                        y = float(y_raw)
                    elif room_hint:
                        rm_hit = self._resolve_room_by_hint(m["plan"], room_hint)
                        if not rm_hit:
                            row_err = f"未找到名称为 '{room_hint}' 的房间。"
                        else:
                            x, y = self._pick_room_point(m["plan"], rm_hit, placed_pool)
                            resolved_room_name = rm_hit["name"]
                    else:
                        row_err = "缺少坐标 (x, y) 且未提供所属房间 (room)。"
                except (KeyError, ValueError, TypeError):
                    row_err = "坐标或尺寸数值格式错误。"

            if not row_err and not point_in_poly(x, y, outline):
                row_err = f"坐标 ({x}, {y}) 越出当前户型外边界。"

            obj = None
            if not row_err:
                obj = {"id": iid, "name": iname, "type": itype, "x": x, "y": y, "w": w, "h": h, "angle": ang}
                if not resolved_room_name:
                    rm_auto = room_for_item(m["plan"], obj)
                    resolved_room_name = rm_auto["name"] if rm_auto else "公共区"
                if itype in types:
                    self.device_layer.ensure_defaults(obj, types[itype])
                    caps = types[itype].get("caps", {})
                    for ck, dom in caps.items():
                        raw_v = row.get(ck)
                        if raw_v is None or str(raw_v).strip() == "":
                            continue
                        s_v = str(raw_v).strip()
                        if isinstance(dom[0], bool):
                            lo_s = s_v.lower()
                            if lo_s not in ("true", "1", "yes", "on", "false", "0", "no", "off"):
                                row_err = f"字段 {ck} 布尔值无效 '{s_v}'。"
                                break
                            obj[ck] = lo_s in ("true", "1", "yes", "on")
                        elif type(dom[0]) in (int, float):
                            try:
                                nv = float(s_v)
                                nv = int(nv) if nv.is_integer() else nv
                            except ValueError:
                                row_err = f"字段 {ck} 不是有效数字。"
                                break
                            if not self.device_layer.valid_cap_value(dom, nv):
                                row_err = f"字段 {ck}={nv} 超出允许值域 {dom}。"
                                break
                            obj[ck] = nv
                        else:
                            if not self.device_layer.valid_cap_value(dom, s_v):
                                row_err = f"不支持的 {ck} 取值 '{s_v}'。"
                                break
                            obj[ck] = s_v

            if row_err:
                if not dry_run:
                    raise Problem(f"{prefix}{row_err}")
                preview_rows.append({
                    "line": idx, "id": iid or "-", "name": iname or "-", "type": itype or "-",
                    "room": room_hint or "-", "action": "error", "ok": False, "error": row_err,
                })
                continue

            action_kind = "update" if iid in existing_by_id else "new"
            rows_to_apply.append(obj)
            placed_pool.append(obj)
            preview_rows.append({
                "line": idx, "id": iid, "name": iname, "type": itype,
                "type_label": types.get(itype, {}).get("name", itype),
                "room": resolved_room_name, "action": action_kind, "ok": True, "error": None,
            })

        if dry_run:
            valid_c = sum(1 for r in preview_rows if r["ok"])
            invalid_c = len(preview_rows) - valid_c
            return {
                "total": len(preview_rows),
                "valid": valid_c,
                "invalid": invalid_c,
                "new_count": sum(1 for r in preview_rows if r["action"] == "new"),
                "update_count": sum(1 for r in preview_rows if r["action"] == "update"),
                "rows": preview_rows,
            }

        if mode == "replace":
            m["plan"]["items"] = list(rows_to_apply)
        else:
            by_id = {o["id"]: o for o in m["plan"]["items"]}
            for new_obj in rows_to_apply:
                by_id[new_obj["id"]] = new_obj
            m["plan"]["items"] = list(by_id.values())
        m["rev"] += 1
        self.repo.record_event(key, None, "ok", f"批量原子导入成功：共更新/新增 {len(rows_to_apply)} 件家居资产", source="import")
        self.repo.write_model(key, m)
        return len(rows_to_apply)

    @staticmethod
    def _record_human_intent_override(m: dict, item: dict, room: dict | None, cap: str, val: object,
                                      actor_mb: dict | None = None) -> None:
        """Zero-Fallback Manual-First arbitration: every manual command enters MANUAL until explicitly released,
        superseded by a scoped scene transition, or taken over by a fresh authorized automation edge.
        Never uses implicit TTL expiration or silent vacancy fallback."""
        dev_ovs = m.setdefault("device_overrides", {})
        rid = room["id"] if room else ("living" if item.get("mount") == "ceiling" else "")
        prev = dev_ovs.get(item["id"], {})
        if prev.get("kind") == "pinned":
            return  # Preserve explicit elevated lock

        now = time.time()

        # Cancel any pending vacancy / grace-dim timer in this room on manual lighting interaction
        if item["type"] in ("lamp", "switch") and rid:
            due_entry = m.get("due", {}).pop(rid, None)
            if isinstance(due_entry, dict) and due_entry.get("saved_levels"):
                for lp_id, sv_lvl in due_entry["saved_levels"].items():
                    if lp_id != item["id"] or cap == "power":
                        lp_obj = next((x for x in m["plan"]["items"] if x["id"] == lp_id), None)
                        if lp_obj and "level" in lp_obj:
                            lp_obj["level"] = sv_lvl

        dev_ovs[item["id"]] = {
            "kind": "manual",
            "room_id": rid,
            "cap": cap,
            "label": "手动优先控制",
            "short": "手动",
            "ts": now,
        }
        if actor_mb:
            dev_ovs[item["id"]]["actor_id"] = actor_mb["id"]
            dev_ovs[item["id"]]["actor_name"] = actor_mb["name"]

    # --------------------------------------------------------------------------
    # Guest Pass & One-Time Review-and-Grant Requests
    # --------------------------------------------------------------------------
    def create_guest_pass(self, key: str, m: dict, body: dict, role: str) -> dict:
        self.check_edit_permission(role)
        preset = str(body.get("preset", "party"))
        if preset not in ("party", "stay", "service"):
            preset = "party"
        rooms = m["plan"].get("rooms", [])
        if preset == "stay":
            default_rooms = [r["id"] for r in rooms if r.get("zone") in ("public", "guest")]
            default_hours, default_label, temp_bounds, allow_voice = 48, "亲友留宿", [22, 27], True
        elif preset == "service":
            default_rooms = [r["id"] for r in rooms if r.get("zone") == "public"]
            default_hours, default_label, temp_bounds, allow_voice = 2, "家政服务", [24, 27], False
        else:
            default_rooms = [r["id"] for r in rooms if r.get("zone") == "public"]
            default_hours, default_label, temp_bounds, allow_voice = 4, "朋友聚会", [23, 27], True

        allowed_rooms = body.get("allowed_rooms")
        if not isinstance(allowed_rooms, list) or not allowed_rooms:
            allowed_rooms = default_rooms
        valid_rids = {r["id"] for r in rooms}
        allowed_rooms = [rid for rid in allowed_rooms if rid in valid_rids] or default_rooms

        hours = max(1, min(168, int(body.get("hours", default_hours))))
        pin = str(body.get("pin", "")).strip()
        if not (pin.isdigit() and len(pin) == 4 and pin not in ("2468", "1357", "0000")):
            while True:
                cand = f"{secrets.randbelow(9000) + 1000}"
                if cand not in ("2468", "1357", "0000"):
                    pin = cand
                    break

        now = time.time()
        gp = {
            "pass_id": "gp_" + secrets.token_hex(3),
            "preset": preset,
            "label": str(body.get("label", default_label)).strip() or default_label,
            "pin": pin,
            "allowed_rooms": allowed_rooms,
            "temp_bounds": temp_bounds,
            "allow_voice": allow_voice,
            "allow_camera": False,
            "wifi_note": str(body.get("wifi_note", "Home_5G")).strip()[:40],
            "linked_scene_id": body.get("linked_scene_id") or None,
            "created_at": now,
            "expires_at": now + hours * 3600,
            "active": True,
        }
        m["guest_pass"] = gp
        m["guest_requests"] = []
        self.repo.record_event(key, None, "ok", f"已生成访客通行证「{gp['label']}」（有效期 {hours} 小时）", source="guest")
        self.repo.write_model(key, m)
        return gp

    def revoke_guest_pass(self, key: str, m: dict, role: str) -> str | None:
        self.check_edit_permission(role)
        old = m.get("guest_pass")
        linked = old.get("linked_scene_id") if isinstance(old, dict) else None
        m["guest_pass"] = None
        m["guest_requests"] = []
        self.repo.record_event(key, None, "ok", "已结束访客接待并收回临时通行证", source="guest")
        self.repo.write_model(key, m)
        return linked

    def submit_guest_request(self, key: str, m: dict, body: dict) -> dict:
        summary = str(body.get("summary", "")).strip()[:80]
        actions = body.get("actions", [])
        if not summary or not isinstance(actions, list) or not actions:
            raise Problem("请填写具体的临时申请内容。")
        req = {
            "req_id": "gr_" + secrets.token_hex(3),
            "summary": summary,
            "actions": actions[:6],
            "status": "pending",
            "created_at": time.time(),
        }
        reqs = m.setdefault("guest_requests", [])
        reqs.insert(0, req)
        m["guest_requests"] = reqs[:12]
        self.repo.record_event(key, None, "ok", f"访客发起临时申请：{summary}", source="guest")
        self.repo.write_model(key, m)
        return req

    def review_guest_request(self, key: str, m: dict, req_id: str, approve: bool, role: str) -> dict:
        self.check_edit_permission(role)
        reqs = m.get("guest_requests") or []
        req = next((r for r in reqs if r.get("req_id") == req_id), None)
        if not req:
            raise Problem("找不到该访客申请。", 404)
        if req.get("status") != "pending":
            return req
        if approve:
            self.execute_action_batch(key, m, req.get("actions", []), role="admin", source="guest_grant", reason="主人审批单次放行")
            req["status"] = "granted"
            self.repo.record_event(key, None, "ok", f"已批准访客申请：{req['summary']}", source="guest")
        else:
            req["status"] = "denied"
            self.repo.record_event(key, None, "ok", f"已婉拒访客申请：{req['summary']}", source="guest")
        self.repo.write_model(key, m)
        return req

    @staticmethod
    def _find_item(m: dict, device_id: object) -> dict:
        if not isinstance(device_id, str):
            raise Problem("设备标识无效。")
        item = next((o for o in m["plan"]["items"] if o["id"] == device_id), None)
        if item is None:
            raise Problem(f"找不到设备 '{device_id}'。", 404)
        return item
