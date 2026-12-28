"""Layer 3 facade: one stable API for the domain modules."""
from __future__ import annotations

import secrets
import time
from backend.common import Problem, room_for_item
from backend.data.repository import IHomeRepository
from backend.device.registry import DeviceLayerService
from backend.control.projection import SnapshotProjection, ROLE_POLICIES
from backend.control.assets import AssetManagement
from backend.control.guests import GuestAccess


class ControlLayerService(SnapshotProjection, AssetManagement, GuestAccess):
    def __init__(self, repo: IHomeRepository, device_layer: DeviceLayerService, mount_origin: list[float]):
        self.repo = repo
        self.device_layer = device_layer
        self.mount_origin = mount_origin
        self.pending_confirms: dict[str, dict] = {}

    def apply_state_internal(self, key: str, m: dict, item: dict, cap: str, val: object,
                             reason: str, source: str = "strategy") -> bool:
        """Internal state write invoked by Strategy Layer after arbitration."""
        types = self.device_layer.get_types()
        tspec = types.get(item["type"], {})
        caps = tspec.get("caps", {})
        if cap not in caps or not self.device_layer.valid_cap_value(caps[cap], val):
            return False
        field = tspec.get("cap_meta", {}).get(cap, {})
        if field.get("readonly") or field.get("writable") is False or any(
                item.get(k) == v for k, v in field.get("readonly_when", {}).items()):
            return False
        if item.get(cap) == val:
            return False
        prev_val = item.get(cap)
        if m.get("_preview"):
            item[cap] = val
            return True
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

    def check_guest_command(self, role, m, item, cap, val):
        if role == "guest":
            if item.get("type") == "camera":
                raise Problem("访客模式无权操作室内摄像头。", 403)
            if item.get("type") == "lock":
                raise Problem("访客模式无权操作智能门锁。", 403)
            gp = m.get("guest_pass")
            if isinstance(gp, dict) and gp.get("active") and float(gp.get("expires_at", 0)) > time.time():
                room = room_for_item(m["plan"], item) or {}
                if gp.get("allowed_rooms") and room.get("id") not in gp["allowed_rooms"]:
                    raise Problem(f"访客模式下不能操作「{room.get('name', '')}」。", 403)
                if cap == "target" and isinstance(gp.get("temp_bounds"), list) and len(gp["temp_bounds"]) == 2:
                    lo_t, hi_t = gp["temp_bounds"]
                    if isinstance(val, (int, float)) and not (lo_t <= val <= hi_t):
                        raise Problem(f"当前访客温度范围为 {lo_t}–{hi_t}°C，可向主人发起一次性申请。", 403)
                if gp.get("preset") == "service" and item.get("type") not in ("lamp", "switch", "curtain"):
                    raise Problem("当前家政卡仅开放照明与窗帘。", 403)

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

        self.check_guest_command(role, m, item, cap, val)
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
            self.check_guest_command(role, m, item, cap, val)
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

    @staticmethod
    def _find_item(m: dict, device_id: object) -> dict:
        if not isinstance(device_id, str):
            raise Problem("设备标识无效。")
        item = next((o for o in m["plan"]["items"] if o["id"] == device_id), None)
        if item is None:
            raise Problem(f"找不到设备 '{device_id}'。", 404)
        return item
