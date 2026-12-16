"""Layer 2A: Strategy Layer — 5-Level Conflict Arbitration, Seasonal Hysteresis Climate,
and Ambient Lux Self-Excitation Compensation Engine (F5 + E1).

Translates high-level scenes and environmental events into standardized capability
instructions, delegating actual execution to ControlLayerService.
"""
from __future__ import annotations

import copy
import time
from datetime import datetime
from backend.common import SEASONS, Problem, good_id, good_name, is_num, room_for_item
from backend.control.service import ControlLayerService
from backend.data.repository import (
    DEFAULT_SCENES, IHomeRepository, build_default_builtin_scene,
    default_members_for_plan, normalize_member_profile
)
from backend.strategy.weather import compute_solar_lux, fetch_live_weather, hour_to_tod


PINNED_UNTIL = 9_999_999_999.0


class StrategyEngine:
    def __init__(self, repo: IHomeRepository, control: ControlLayerService):
        self.repo = repo
        self.control = control

    # --------------------------------------------------------------------------
    # Scene Management & Triggering (F5 + Custom Live Configuration)
    # --------------------------------------------------------------------------
    def upsert_scene(self, key: str, body: dict, role: str) -> dict:
        self.control.check_edit_permission(role)
        sid = body.get("id")
        name = body.get("name")
        if not good_id(sid) or not good_name(name):
            raise Problem("请输入合法的场景标识 ID 与场景中文名称。")
        existing = self.repo.read_scenes(key).get(sid, {})
        actions = body.get("actions", existing.get("actions", []))
        if not isinstance(actions, list) or len(actions) > 200:
            raise Problem("场景动作列表需为 0–200 项数组。")
        for a in actions:
            if not isinstance(a, dict) or not good_id(a.get("deviceId")) or not isinstance(a.get("capability"), str):
                raise Problem("场景动作需包含合法的 deviceId、capability 与 value。")

        valid_scopes = ("whole_home", "public", "public_main", "rest", "work", "corridor")
        valid_roles = ("all", "lighting", "hvac", "shade", "security", "air_purifier", "dehumidifier", "humidifier", "floor_heat")
        valid_metrics = ("outdoor", "indoor", "humidity", "pm25", "lux", "weather", "time_window", "anyone_sleeping", "someone_home")
        valid_ops = ("<=", ">=", "==", "contains")
        raw_groups = body.get("group_actions", existing.get("group_actions", []))
        if not isinstance(raw_groups, list) or len(raw_groups) > 20:
            raise Problem("批量组动作最多 20 项。")
        group_actions: list[dict] = []
        for idx, ga in enumerate(raw_groups):
            if not isinstance(ga, dict):
                raise Problem("批量组动作格式无效。")
            g_scope = str(ga.get("scope", "whole_home"))
            if g_scope not in valid_scopes and not g_scope.startswith("room:"):
                raise Problem(f"不支持的批量范围：{g_scope}")
            g_role = str(ga.get("role", "all"))
            if g_role not in valid_roles:
                raise Problem(f"不支持的设备品类：{g_role}")
            g_caps = ga.get("caps")
            if not isinstance(g_caps, dict) or not g_caps:
                raise Problem("批量组动作至少需包含一项控制属性。")
            g_when = ga.get("when")
            clean_when = None
            if isinstance(g_when, dict) and g_when.get("metric"):
                wm = str(g_when.get("metric"))
                wop = str(g_when.get("op", "=="))
                if wm not in valid_metrics:
                    raise Problem(f"不支持的场景条件指标：{wm}")
                if wop not in valid_ops:
                    raise Problem(f"不支持的场景条件运算符：{wop}")
                clean_when = {"metric": wm, "op": wop, "value": g_when.get("value")}
            item_ga: dict = {
                "id": str(ga.get("id") or f"ga_{idx + 1}"),
                "scope": g_scope,
                "role": g_role,
                "caps": g_caps,
                "delay_sec": max(0, int(ga.get("delay_sec", 0) or 0)),
            }
            if clean_when is not None:
                item_ga["when"] = clean_when
                g_else_caps = ga.get("else_caps")
                if isinstance(g_else_caps, dict) and g_else_caps:
                    item_ga["else_caps"] = g_else_caps
            group_actions.append(item_ga)

        spec = {
            **existing,
            "id": sid,
            "name": name.strip(),
            "builtin": bool(existing.get("builtin", False)),
            "customized": True,
            "kind": body.get("kind") if body.get("kind") in ("stage", "activity") else existing.get("kind", "activity"),
            "scope": body.get("scope") if body.get("scope") in ("rooms", "follow_user", "public", "whole_home") else existing.get("scope", "rooms"),
            "pinned": bool(body.get("pinned", existing.get("pinned", False))),
            "global_actions": body.get("global_actions", existing.get("global_actions", [])),
            "description": str(body.get("description", existing.get("description", "")))[:180],
            "enable_climate": bool(body.get("enable_climate", existing.get("enable_climate", False))),
            "corridor_light_level": int(body.get("corridor_light_level", existing.get("corridor_light_level", 25))),
            "entry_light_level": int(body.get("entry_light_level", existing.get("entry_light_level", 80))),
            "curtain_position": int(body.get("curtain_position", existing.get("curtain_position", 80))),
            "group_actions": group_actions,
            "actions": actions,
            "auto_trigger": body.get("auto_trigger", existing.get("auto_trigger")),
        }
        self.repo.save_scene(key, sid, spec)
        self.repo.record_event(key, None, "ok", f"已保存场景「{spec['name']}」", source="strategy")
        return spec

    def capture_room_as_scene(self, key: str, m: dict, body: dict, role: str) -> dict:
        """Capture current live device states of a room (or active devices) as a reusable activity scene."""
        self.control.check_edit_permission(role)
        room_id = body.get("room_id")
        types = self.control.device_layer.get_types()
        items = m["plan"]["items"]
        rm_obj = next((r for r in m["plan"]["rooms"] if r["id"] == room_id), None) if room_id else None
        target_items = []
        for it in items:
            if not types.get(it.get("type"), {}).get("caps"):
                continue
            rm = room_for_item(m["plan"], it)
            if rm_obj:
                if (rm and rm["id"] == rm_obj["id"]) or (rm_obj["id"] == "living" and it.get("mount") == "ceiling"):
                    target_items.append(it)
            else:
                target_items.append(it)
        if not target_items:
            raise Problem("当前范围内没有可保存状态的智能设备。")

        actions = []
        for it in target_items:
            t = it["type"]
            tspec = types.get(t, {})
            caps_map = tspec.get("caps", {})
            part = tspec.get("participation") or ({} if "power" not in caps_map else {"cap": "power", "on": True, "off": False})
            if part.get("cap") == "power" and it.get("power") is False:
                actions.append({"deviceId": it["id"], "capability": "power", "value": False, "delay_sec": 0})
                continue
            for ck in caps_map:
                if ck in it:
                    if t == "ac" and ck == "target" and it.get("mode") == "送风":
                        continue
                    actions.append({"deviceId": it["id"], "capability": ck, "value": it[ck], "delay_sec": 0})

        default_name = str(body.get("name", "")).strip() or (f"{rm_obj['name']}当前状态" if rm_obj else "当前全屋状态")
        sid = str(body.get("id", "")).strip() or f"snap_{int(time.time()) % 100000}"
        return self.upsert_scene(key, {
            "id": sid,
            "name": default_name,
            "kind": "activity",
            "scope": "rooms",
            "pinned": bool(body.get("pinned", False)),
            "enable_climate": False,
            "actions": actions,
            "description": f"记录 {len(target_items)} 台设备的当前状态",
        }, role)

    def delete_scene(self, key: str, scene_id: str, role: str) -> None:
        self.control.check_edit_permission(role)
        scenes = self.repo.read_scenes(key)
        target = scenes.get(scene_id)
        if not target:
            raise Problem("找不到要删除的场景。", 404)
        if target.get("builtin"):
            raise Problem("默认场景不能删。", 400)
        self.repo.delete_scene(key, scene_id)
        self.repo.record_event(key, None, "ok", f"已删除场景「{target.get('name', scene_id)}」", source="strategy")

    def reset_scene(self, key: str, m: dict, scene_id: str, role: str) -> dict:
        """Restore a built-in scene to its factory-default definition and device actions for the current floorplan."""
        self.control.check_edit_permission(role)
        if scene_id not in DEFAULT_SCENES:
            raise Problem("只有默认场景可以恢复默认。", 400)
        spec = build_default_builtin_scene(m["plan"], scene_id)
        self.repo.save_scene(key, scene_id, spec)
        self.repo.record_event(key, None, "ok", f"已将「{spec['name']}」恢复为默认配置", source="strategy")
        return spec

    @staticmethod
    def _item_matches_scope(plan: dict, item: dict, scope: str) -> bool:
        if not scope or scope == "whole_home":
            return True
        rm = room_for_item(plan, item)
        rid = rm.get("id") if rm else None
        zone = rm.get("zone") if rm else None
        if scope == "public":
            return rm is None or zone == "public"
        if scope == "public_main":
            return rm is None or (zone == "public" and rid not in ("entry", "hall"))
        if scope == "rest":
            return zone == "rest"
        if scope == "work":
            return zone == "work"
        if scope == "corridor":
            return rid in ("entry", "hall")
        if scope.startswith("room:"):
            return rid == scope.split(":", 1)[1]
        return False

    def _group_when_matches(self, m: dict, when: dict | None) -> bool:
        """Evaluate optional 'when' (`IF` condition) on a composable scene group_action block."""
        if not isinstance(when, dict) or not when.get("metric"):
            return True
        metric = str(when.get("metric"))
        op = str(when.get("op", "=="))
        target = when.get("value")
        clim = m.get("climate", {})
        cur_hour = self._current_hour(clim)
        members = m.get("members") or []

        if metric == "time_window":
            is_night = (cur_hour >= 22.0 or cur_hour < 6.0)
            actual: object = "night" if is_night else ("day" if 7.0 <= cur_hour < 19.0 else "evening")
        elif metric == "anyone_sleeping":
            actual = any(x.get("sleeping") and x.get("presence") == "home" for x in members) or any(
                r.get("sleep") for r in m.get("plan", {}).get("rooms", [])
            )
        elif metric == "someone_home":
            actual = any(x.get("presence") == "home" for x in members) or len(members) == 0
        elif metric in ("outdoor", "indoor", "humidity", "pm25", "lux", "weather"):
            actual = clim.get(metric)
        else:
            return True

        if op == "contains":
            return str(target or "") in str(actual or "")
        if op == "==":
            if isinstance(actual, bool) or isinstance(target, bool):
                t_bool = target if isinstance(target, bool) else str(target).lower() == "true"
                return bool(actual) == t_bool
            return str(actual) == str(target)
        try:
            a_num = float(actual)
            t_num = float(target)
        except (TypeError, ValueError):
            return False
        if op == "<=":
            return a_num <= t_num
        if op == ">=":
            return a_num >= t_num
        return False

    def _expand_group_actions(self, m: dict, scene_cfg: dict, types: dict, explicit_ids: set[str]) -> list[dict]:
        """Expand dynamic Matter group_actions across live items while letting per-device explicit actions take precedence."""
        expanded: dict[str, list[dict]] = {}
        for ga in scene_cfg.get("group_actions") or []:
            if self._group_when_matches(m, ga.get("when")):
                g_caps = ga.get("caps") or {}
            elif isinstance(ga.get("else_caps"), dict) and ga["else_caps"]:
                g_caps = ga["else_caps"]
            else:
                continue
            g_scope = str(ga.get("scope", "whole_home"))
            g_role = str(ga.get("role", "all"))
            g_delay = max(0, int(ga.get("delay_sec", 0) or 0))
            if not g_caps:
                continue
            for it in m["plan"]["items"]:
                did = it["id"]
                if did in explicit_ids:
                    continue
                if not self._item_matches_scope(m["plan"], it, g_scope):
                    continue
                tspec = types.get(it.get("type"), {})
                caps_map = tspec.get("caps") or {}
                if not caps_map:
                    continue
                roles_list = tspec.get("automation_roles") or []
                if g_role != "all" and g_role not in roles_list:
                    continue
                if g_role == "all":
                    if "security" in roles_list and g_caps.get("power") is False:
                        continue
                    if "power" not in caps_map and not any(k in caps_map for k in g_caps):
                        continue
                dev_acts: list[dict] = []
                # Ensure enum 'mode' applies before 'target' so readonly_when guards work accurately
                ordered_caps = sorted(g_caps.items(), key=lambda kv: 0 if kv[0] == "mode" else 1)
                eff_mode = g_caps.get("mode", it.get("mode"))
                for ck, cv in ordered_caps:
                    if ck not in caps_map:
                        continue
                    if ck == "target" and eff_mode == "送风":
                        continue
                    dev_acts.append({"deviceId": did, "capability": ck, "value": cv, "delay_sec": g_delay})
                if dev_acts:
                    # Latest matching group rule wins cleanly without emitting duplicate writes
                    expanded[did] = dev_acts
        out: list[dict] = []
        for acts in expanded.values():
            out.extend(acts)
        return out

    def _apply_scene_actions(self, key: str, m: dict, scene_cfg: dict, now: float,
                             preview: bool, kept_dev_ovs: dict, skipped_rooms: list[str],
                             ignore_sleep: bool = False, scene_id: str = "",
                             actor_id: str | None = None) -> int:
        """Execute expanded group actions + explicit device overrides with delay_sec supersession & DND checks."""
        cnt = 0
        types = self.control.device_layer.get_types()
        explicit_actions = list(scene_cfg.get("actions") or [])
        explicit_ids = {a.get("deviceId") for a in explicit_actions if a.get("deviceId")}
        all_actions = self._expand_group_actions(m, scene_cfg, types, explicit_ids) + explicit_actions
        sid_tag = scene_id or scene_cfg.get("id", "scene")
        activation_id = f"{sid_tag}:{now:.3f}"

        for act in all_actions:
            did = act.get("deviceId")
            item = next((x for x in m["plan"]["items"] if x["id"] == did), None)
            if not item:
                continue
            rm = room_for_item(m["plan"], item)
            if kept_dev_ovs.get(did, {}).get("kind") == "pinned" and not act.get("force"):
                if rm and rm["name"] not in skipped_rooms:
                    skipped_rooms.append(rm["name"])
                continue
            if not ignore_sleep and rm and (
                (rm.get("sleep") and rm.get("zone") == "rest")
                or m.get("overrides", {}).get(rm["id"], 0) > now + 7200
            ) and not act.get("force"):
                if rm["name"] not in skipped_rooms:
                    skipped_rooms.append(rm["name"])
                continue
            d_sec = int(act.get("delay_sec", 0) or 0)
            if d_sec > 0 and not preview:
                m.setdefault("delayed_queue", []).append({
                    "run_at": now + d_sec,
                    "created_at": now,
                    "scene_id": sid_tag,
                    "activation_id": activation_id,
                    "ignore_sleep": ignore_sleep,
                    "deviceId": did,
                    "capability": act["capability"],
                    "value": act["value"],
                    "reason": f"场景「{scene_cfg.get('name', '')}」延时 {d_sec}s 执行",
                })
                cnt += 1
            elif self.control.apply_state_internal(key, m, item, act["capability"], act["value"], f"场景:{scene_cfg.get('name', '')}", source="scene"):
                if not preview:
                    m.setdefault("device_scene_owner", {})[did] = {"scene_id": sid_tag, "ts": now, "actor_id": actor_id}
                    cur_ovs = m.get("device_overrides", {})
                    if cur_ovs.get(did, {}).get("kind") != "pinned":
                        cur_ovs.pop(did, None)
                cnt += 1
        return cnt

    def _resolve_operator_room(self, m: dict, active_room: str | None) -> tuple[dict | None, list[dict]]:
        """5-level operator room resolution: explicit active room -> unique occupied room -> clarify occupied rooms."""
        rooms = [r for r in m["plan"]["rooms"] if not r.get("restricted")]
        if active_room:
            hit = next((r for r in rooms if r["id"] == active_room), None)
            if hit:
                return hit, []
        occ_rooms = [r for r in rooms if m.get("occupied", {}).get(r["id"])]
        if len(occ_rooms) == 1:
            return occ_rooms[0], []
        if len(occ_rooms) > 1:
            return None, occ_rooms
        return None, rooms[:5]

    def exit_activity(self, key: str, m: dict, scene_id: str, role: str = "admin") -> dict:
        """Exit an active temporary activity scene non-destructively (skip devices taken over by newer scenes/users)."""
        acts = m.setdefault("active_activities", {})
        entry = acts.pop(scene_id, None)
        if not entry:
            return {"restored": 0, "skipped": 0, "explanation": "当前没有进行中的该活动场景。"}
        entry_ts = float(entry.get("ts", 0))
        dq = m.get("delayed_queue") or []
        m["delayed_queue"] = [
            job for job in dq
            if job.get("scene_id") != scene_id and not str(job.get("activation_id", "")).startswith(f"{scene_id}:")
        ]
        owners = m.get("device_scene_owner") or {}
        dev_ovs = m.get("device_overrides") or {}
        restored = 0
        skipped = 0
        skipped_names: list[str] = []
        by_id = {it["id"]: it for it in m["plan"]["items"]}
        for did, prev_state in (entry.get("snapshot") or {}).items():
            item = by_id.get(did)
            if not item:
                continue
            owner = owners.get(did)
            dev_ov = dev_ovs.get(did)
            superseded_by_scene = bool(owner and owner.get("scene_id") != scene_id and float(owner.get("ts", 0)) >= entry_ts)
            superseded_by_manual = bool(dev_ov and float(dev_ov.get("ts", 0)) > entry_ts)
            if superseded_by_scene or superseded_by_manual:
                skipped += 1
                skipped_names.append(item["name"])
                continue
            for ck, cv in prev_state.items():
                if self.control.apply_state_internal(key, m, item, ck, cv, f"退出「{entry.get('name', scene_id)}」恢复原状", source="scene"):
                    restored += 1
            if owner and owner.get("scene_id") == scene_id:
                owners.pop(did, None)
        skip_note = f"（{'、'.join(skipped_names)}已由新场景或他人接管，保持当前状态）" if skipped_names else ""
        expl = f"已退出「{entry.get('name', scene_id)}」，恢复 {restored} 项设备至之前状态{skip_note}。"
        m["last_explanation"] = expl
        self.repo.record_event(key, None, "ok", expl, source="scene")
        self.repo.write_model(key, m)
        return {"restored": restored, "skipped": skipped, "explanation": expl}

    def resolve_conflict(self, key: str, m: dict, accept: bool, role: str = "admin") -> dict:
        self.control.check_edit_permission(role)
        notice = m.get("conflict_notice")
        m["conflict_notice"] = None
        if not accept or not isinstance(notice, dict):
            self.repo.write_model(key, m)
            return {"accepted": False, "explanation": "已保持当前手工设定。"}
        did = notice.get("device_id")
        item = next((x for x in m["plan"]["items"] if x["id"] == did), None)
        if not item:
            self.repo.write_model(key, m)
            return {"accepted": False, "explanation": "设备已不在户型中。"}
        types = self.control.device_layer.get_types()
        caps = types.get(item.get("type"), {}).get("caps", {})
        if "target" in caps and notice.get("suggested_target") is not None:
            self.control.apply_state_internal(key, m, item, "target", notice["suggested_target"], "多人折中调温", source="strategy")
        if "fan_speed" in caps and notice.get("suggested_fan"):
            self.control.apply_state_internal(key, m, item, "fan_speed", notice["suggested_fan"], "多人协商风速", source="strategy")
        expl = f"已采纳多人折中建议：{item['name']}设为 {notice.get('suggested_target')}°C（{notice.get('suggested_fan', '自动')}）"
        m["last_explanation"] = expl
        self.repo.record_event(key, item["id"], "ok", expl, source="strategy")
        self.repo.write_model(key, m)
        return {"accepted": True, "explanation": expl}

    # --------------------------------------------------------------------------
    # Multi-Member Profiles, Per-Member Sleep/Presence & Comfort Negotiation
    # --------------------------------------------------------------------------
    def set_household_preset(self, key: str, m: dict, preset: str, role: str = "admin") -> list[dict]:
        self.control.check_edit_permission(role)
        if preset not in ("solo", "family"):
            raise Problem("家庭人数模式只能选「独居」或「多口之家」。")
        members = default_members_for_plan(m["plan"], preset)
        m["members"] = members
        m["active_member_id"] = members[0]["id"] if members else None
        label = "独居 (1人)" if preset == "solo" else "三代同堂 (4人)"
        self.repo.record_event(key, None, "ok", f"已切换为{label}", source="strategy")
        self.repo.write_model(key, m)
        return members

    def set_active_member(self, key: str, m: dict, member_id: str, role: str = "admin") -> dict:
        if role == "guest":
            raise Problem("访客模式不可切换家庭成员身份。", 403)
        members = list(m.get("members") or [])
        mb = next((x for x in members if x["id"] == member_id or x["name"] == member_id), None)
        if not mb:
            raise Problem("找不到要切换的家庭成员。", 404)
        m["active_member_id"] = mb["id"]
        self.repo.write_model(key, m)
        return {"member": mb, "active_member_id": mb["id"], "explanation": f"已切换到「{mb['name']}」的家庭视图"}

    def upsert_member(self, key: str, m: dict, body: dict, role: str = "admin") -> dict:
        self.control.check_edit_permission(role)
        mid = str(body.get("id") or f"m_{int(time.time()) % 100000}").strip()
        name = str(body.get("name") or "").strip()
        if not good_id(mid) or not good_name(name):
            raise Problem("请输入成员名称。")

        members = list(m.get("members") or [])
        idx = next((i for i, x in enumerate(members) if x["id"] == mid), -1)
        prev = members[idx] if idx >= 0 else {}
        valid_scenes = {"normal", "arriving", "home", "away", "sleep", *self.repo.read_scenes(key).keys()}
        merged = {**prev, **body, "id": mid, "name": name}
        merged["presence"] = prev.get("presence", body.get("presence", "home"))
        merged["sleeping"] = bool(prev.get("sleeping", body.get("sleeping", False)))
        spec = normalize_member_profile(merged, m["plan"])
        spec["favorite_scenes"] = [sid for sid in spec["favorite_scenes"] if sid in valid_scenes][:3]

        if idx >= 0:
            members[idx] = spec
        else:
            members.append(spec)
        m["members"] = members
        self.repo.record_event(key, None, "ok", f"已保存成员「{name}」档案", source="strategy")
        self.repo.write_model(key, m)
        return spec

    def _apply_member_sleep_room(self, key: str, m: dict, mb: dict) -> dict | None:
        bed_id = mb.get("bedroom_id")
        bed_rm = next((r for r in m["plan"]["rooms"] if r["id"] == bed_id), None)
        if not bed_rm:
            return None
        dev_ovs = m.get("device_overrides", {})
        season = m.get("climate", {}).get("season", "夏")
        bed_rm["sleep"] = True
        m["overrides"].pop(bed_id, None)
        night_lvl = int(mb.get("sleep_nightlight", 0) or 0)
        sleep_curtain = int(mb.get("sleep_curtain", 0) or 0)
        sleep_fan = mb.get("sleep_ac_fan") or "静音"

        for it in m["plan"]["items"]:
            rm = room_for_item(m["plan"], it)
            if not rm or rm["id"] != bed_id:
                continue
            if dev_ovs.get(it["id"], {}).get("kind") == "pinned":
                continue
            dev_ovs.pop(it["id"], None)
            if it["type"] == "lamp":
                if night_lvl > 0:
                    self.control.apply_state_internal(key, m, it, "power", True, f"{mb['name']}入睡夜灯", source="scene")
                    self.control.apply_state_internal(key, m, it, "level", night_lvl, "专属睡眠夜灯", source="scene")
                    self.control.apply_state_internal(key, m, it, "color_temp", "暖白", "夜间柔暖色温", source="scene")
                elif it.get("power"):
                    self.control.apply_state_internal(key, m, it, "power", False, f"{mb['name']}入睡关灯", source="scene")
            elif it["type"] == "switch" and it.get("power"):
                self.control.apply_state_internal(key, m, it, "power", False, f"{mb['name']}入睡关灯", source="scene")
            elif it["type"] == "curtain" and it.get("position") != sleep_curtain:
                self.control.apply_state_internal(key, m, it, "position", sleep_curtain, f"{mb['name']}入睡遮光", source="scene")
            elif it["type"] == "ac" and season in ("夏", "冬"):
                self.control.apply_state_internal(key, m, it, "power", True, f"{mb['name']}睡眠调温", source="scene")
                self.control.apply_state_internal(key, m, it, "mode", "制冷" if season == "夏" else "制热", "睡眠模式", source="scene")
                self.control.apply_state_internal(key, m, it, "target", mb.get("sleep_temp", 26.0), f"{mb['name']}睡眠温度", source="scene")
                if "fan_speed" in it:
                    self.control.apply_state_internal(key, m, it, "fan_speed", sleep_fan, "睡眠风速偏好", source="scene")
        return bed_rm

    def apply_member_comfort(self, key: str, m: dict, member_id: str,
                             room_id: str | None = None, role: str = "admin") -> dict:
        if role == "guest":
            raise Problem("访客模式不可套用家庭成员偏好。", 403)
        members = list(m.get("members") or [])
        mb = next((x for x in members if x["id"] == member_id or x["name"] == member_id), None)
        if not mb:
            raise Problem("找不到该家庭成员。", 404)

        rooms = [r for r in m["plan"]["rooms"] if not r.get("restricted")]
        cand_ids = [room_id, mb.get("focus_room_id"), mb.get("bedroom_id")]
        target_rm = None
        for cid in cand_ids:
            if cid:
                hit = next((r for r in rooms if r["id"] == cid), None)
                if hit:
                    target_rm = hit
                    break
        if not target_rm:
            target_rm = next((r for r in rooms if r.get("zone") == "public"), rooms[0] if rooms else None)
        if not target_rm:
            raise Problem("当前没有可套用偏好的房间。", 400)

        sleeping_conflict = any(
            x["id"] != mb["id"] and x.get("presence") == "home"
            and x.get("sleeping") and x.get("bedroom_id") == target_rm["id"]
            for x in members
        )
        if sleeping_conflict or (target_rm.get("sleep") and target_rm["id"] != mb.get("bedroom_id")):
            raise Problem(f"{target_rm['name']}正在休息免打扰中，已跳过调整。", 409)

        season = m.get("climate", {}).get("season", "夏")
        dev_ovs = m.get("device_overrides", {})
        applied: list[str] = []
        for it in m["plan"]["items"]:
            rm = room_for_item(m["plan"], it)
            if not rm or rm["id"] != target_rm["id"]:
                continue
            if dev_ovs.get(it["id"], {}).get("kind") == "pinned":
                continue
            changed_it = False
            if it["type"] == "lamp":
                changed_it |= self.control.apply_state_internal(key, m, it, "power", True, f"套用{mb['name']}照明偏好", source="scene")
                changed_it |= self.control.apply_state_internal(key, m, it, "level", int(mb.get("light_level", 75)), "个人日常亮度", source="scene")
                changed_it |= self.control.apply_state_internal(key, m, it, "color_temp", mb.get("light_temp", "自然光"), "个人色温偏好", source="scene")
            elif it["type"] == "ac" and season in ("夏", "冬"):
                changed_it |= self.control.apply_state_internal(key, m, it, "power", True, f"套用{mb['name']}温控偏好", source="scene")
                changed_it |= self.control.apply_state_internal(key, m, it, "mode", "制冷" if season == "夏" else "制热", "季节舒适制冷制热", source="scene")
                changed_it |= self.control.apply_state_internal(key, m, it, "target", float(mb.get("pref_temp", 25.0)), "个人日常目标温度", source="scene")
                if "fan_speed" in it:
                    changed_it |= self.control.apply_state_internal(key, m, it, "fan_speed", mb.get("ac_fan", "自动"), "个人风速偏好", source="scene")
            if changed_it:
                applied.append(it["name"])

        if applied:
            expl = f"已按{mb['name']}偏好设置{target_rm['name']}（{'、'.join(applied)}）"
        else:
            expl = f"{target_rm['name']}已符合{mb['name']}的日常舒适偏好"
        m["last_explanation"] = expl
        self.repo.record_event(key, None, "ok", expl, source="scene")
        self.repo.write_model(key, m)
        return {"member": mb, "room_id": target_rm["id"], "applied": applied, "explanation": expl}

    def delete_member(self, key: str, m: dict, member_id: str, role: str = "admin") -> list[dict]:
        self.control.check_edit_permission(role)
        members = list(m.get("members") or [])
        if len(members) <= 1:
            raise Problem("至少保留 1 位家庭成员。")
        kept = [x for x in members if x["id"] != member_id]
        if len(kept) == len(members):
            raise Problem("找不到该家庭成员。", 404)
        m["members"] = kept
        if m.get("active_member_id") not in {x["id"] for x in kept}:
            m["active_member_id"] = kept[0]["id"] if kept else None
        self.repo.record_event(key, None, "ok", "已移除家庭成员", source="strategy")
        self.repo.write_model(key, m)
        return kept

    def _precondition_member_room(self, key: str, m: dict, mb: dict, reason_prefix: str = "提前预调") -> str | None:
        """Pre-warm or pre-cool a single member's personal bedroom on arriving/arrive (respecting roommate DND & manual priority)."""
        bed_id = mb.get("bedroom_id")
        if not bed_id:
            return None
        bed_rm = next((r for r in m["plan"]["rooms"] if r["id"] == bed_id), None)
        if not bed_rm or bed_rm.get("zone") == "public":
            return None
        members = m.get("members") or []
        sleeping_mate = any(
            x["id"] != mb["id"] and x.get("presence") == "home"
            and x.get("sleeping") and x.get("bedroom_id") == bed_id
            for x in members
        )
        if sleeping_mate or bed_rm.get("sleep"):
            return None

        season = m.get("climate", {}).get("season", "夏")
        if season not in ("夏", "冬"):
            return None
        dev_ovs = m.get("device_overrides", {})
        target_t = float(mb.get("pref_temp", 25.0))
        desired_mode = "制冷" if season == "夏" else "制热"
        desired_fan = mb.get("ac_fan", "自动")
        adjusted: list[str] = []
        for it in m["plan"]["items"]:
            if it.get("type") != "ac":
                continue
            rm = room_for_item(m["plan"], it)
            if not rm or rm["id"] != bed_id:
                continue
            if dev_ovs.get(it["id"]):
                continue  # Strict manual-first: never overwrite manually set personal AC
            ch = False
            ch |= self.control.apply_state_internal(key, m, it, "power", True, f"{mb['name']}{reason_prefix}", source="scene")
            ch |= self.control.apply_state_internal(key, m, it, "mode", desired_mode, "个人房间预调模式", source="scene")
            ch |= self.control.apply_state_internal(key, m, it, "target", target_t, "个人日常舒适温度", source="scene")
            if "fan_speed" in it:
                ch |= self.control.apply_state_internal(key, m, it, "fan_speed", desired_fan, "个人风速偏好", source="scene")
            if ch:
                adjusted.append(it["name"])
        if not adjusted:
            return None
        return f"已{reason_prefix}{bed_rm['name']}至 {target_t:g}°C"

    def _negotiate_public_ac(self, key: str, m: dict, force_on: bool = False) -> str | None:
        """Balance shared public-zone AC setpoint among all awake home members (respecting elder weight & pins)."""
        clim = m.get("climate", {})
        season = clim.get("season", "夏")
        if season not in ("夏", "冬"):
            return None
        awake = [
            mb for mb in (m.get("members") or [])
            if mb.get("presence") == "home" and not mb.get("sleeping")
        ]
        if not awake:
            return None
        now = time.time()
        total_w = 0.0
        weighted_t = 0.0
        has_elder = False
        for mb in awake:
            w = 1.3 if mb.get("role_tag") == "elder" else 1.0
            if mb.get("role_tag") == "elder":
                has_elder = True
            total_w += w
            weighted_t += w * float(mb.get("pref_temp", 25.0))
        target_t = round(max(18.0, min(28.0, weighted_t / total_w)) * 2) / 2
        desired_mode = "制冷" if season == "夏" else "制热"
        desired_fan = "静音" if has_elder else "自动"

        changed = False
        for ac in m["plan"]["items"]:
            if ac.get("type") != "ac":
                continue
            rm = room_for_item(m["plan"], ac)
            if rm and rm.get("zone") != "public":
                continue
            if self._is_ac_overridden(m, ac, (rm or {}).get("id", ""), now):
                continue
            if not ac.get("power") and not force_on:
                continue
            if force_on and not ac.get("power"):
                self.control.apply_state_internal(key, m, ac, "power", True, "成员舒适开启", source="strategy")
                changed = True
            if ac.get("mode") != desired_mode:
                self.control.apply_state_internal(key, m, ac, "mode", desired_mode, "季节温控匹配", source="strategy")
                changed = True
            if ac.get("target") != target_t:
                self.control.apply_state_internal(key, m, ac, "target", target_t, "多人共享温区协商", source="strategy")
                changed = True
            if "fan_speed" in ac and ac.get("fan_speed") != desired_fan:
                self.control.apply_state_internal(key, m, ac, "fan_speed", desired_fan, "共处柔风设定", source="strategy")
                changed = True
        if not changed and len(awake) < 2:
            return None
        names = "、".join(x["name"] for x in awake)
        return f"公共区（{names}同在）空调已调至 {target_t:g}°C{' 静音' if has_elder else ''}"

    def member_event(self, key: str, m: dict, member_id: str, event: str, role: str = "admin") -> dict:
        """Handle independent per-member lifecycle event: sleep | wake | leave | arriving | arrive."""
        if role == "guest":
            raise Problem("访客模式不可切换家庭成员状态。", 403)
        if event not in ("sleep", "wake", "leave", "arriving", "arrive"):
            raise Problem(f"不支持的成员动作：{event}")
        members = list(m.get("members") or [])
        mb = next((x for x in members if x["id"] == member_id or x["name"] == member_id), None)
        if not mb:
            raise Problem("找不到该家庭成员。", 404)

        now = time.time()
        dev_ovs = m.get("device_overrides", {})
        bed_id = mb.get("bedroom_id")
        bed_rm = next((r for r in m["plan"]["rooms"] if r["id"] == bed_id), None)
        season = m.get("climate", {}).get("season", "夏")
        cur_hour = self._current_hour(m.get("climate", {}))
        house_action = "none"
        expl = ""

        if event == "sleep":
            mb["presence"] = "home"
            mb["sleeping"] = True
            bed_rm = self._apply_member_sleep_room(key, m, mb)

            home_members = [x for x in members if x.get("presence") == "home"]
            if home_members and all(x.get("sleeping") for x in home_members):
                self.trigger_scene(key, m, "sleep", role=role)
                for hm in home_members:
                    self._apply_member_sleep_room(key, m, hm)
                house_action = "whole_home_sleep"
                expl = f"{mb['name']}已入睡，全员已歇息，已开启「睡眠」与夜间警戒"
            else:
                self.evaluate_ambient_and_occupancy(key, m, now=now)
                house_action = "bedroom_sleep"
                r_name = bed_rm["name"] if bed_rm else "卧室"
                night_lvl = int(mb.get("sleep_nightlight", 0) or 0)
                light_note = f"保留 {night_lvl}% 夜灯" if night_lvl > 0 else "已关灯"
                expl = f"{mb['name']}已入睡，{r_name}{light_note}并开启免打扰（其他房间不受影响）"

        elif event == "wake":
            mb["presence"] = "home"
            mb["sleeping"] = False
            still_sleeping_mates = [
                x for x in members
                if x["id"] != mb["id"] and x.get("presence") == "home"
                and x.get("sleeping") and x.get("bedroom_id") == bed_id
            ]
            if still_sleeping_mates:
                if bed_rm:
                    bed_rm["sleep"] = True
                house_action = "shared_room_protected"
                mates_str = "、".join(x["name"] for x in still_sleeping_mates)
                r_name = bed_rm["name"] if bed_rm else "卧室"
                expl = f"{mb['name']}已起床，{mates_str}仍在{r_name}休息，保持该房间遮光免打扰"
            else:
                if bed_rm:
                    bed_rm["sleep"] = False
                    wake_curt = int(mb.get("wake_curtain", 75) or 75)
                    wake_lvl = int(mb.get("wake_light_level", 0) or 0)
                    natural_lux = float(m.get("climate", {}).get("lux", 150))
                    for it in m["plan"]["items"]:
                        rm = room_for_item(m["plan"], it)
                        if not rm or rm["id"] != bed_id or dev_ovs.get(it["id"], {}).get("kind") == "pinned":
                            continue
                        if it["type"] == "curtain" and 6.0 <= cur_hour < 18.5:
                            self.control.apply_state_internal(key, m, it, "position", wake_curt, f"{mb['name']}起床拉开窗帘", source="scene")
                        elif it["type"] == "lamp":
                            if wake_lvl > 0 and natural_lux < 180.0:
                                self.control.apply_state_internal(key, m, it, "power", True, f"{mb['name']}起床唤醒灯", source="scene")
                                self.control.apply_state_internal(key, m, it, "level", wake_lvl, "起床唤醒亮度", source="scene")
                                self.control.apply_state_internal(key, m, it, "color_temp", mb.get("light_temp", "自然光"), "起床光色偏好", source="scene")
                            elif it.get("power") and int(mb.get("sleep_nightlight", 0) or 0) > 0:
                                self.control.apply_state_internal(key, m, it, "power", False, "天亮关闭睡眠夜灯", source="scene")
                house_action = "bedroom_wake"
                r_name = bed_rm["name"] if bed_rm else "卧室"
                expl = f"{mb['name']}已起床，{r_name}已解除免打扰"

            if m.get("mode") == "sleep":
                m["mode"] = "normal"
                m["security"] = "disarmed"
                expl += "，客厅恢复日常与撤防"

            ac_note = self._negotiate_public_ac(key, m, force_on=False)
            if ac_note:
                expl += f"；{ac_note}"

        elif event == "leave":
            mb["presence"] = "away"
            mb["sleeping"] = False
            remaining_home = [x for x in members if x.get("presence") == "home"]
            if not remaining_home:
                self.trigger_scene(key, m, "away", role=role)
                house_action = "whole_home_away"
                expl = f"{mb['name']}（最后一人）已离家，已自动开启「离家」并布防"
            else:
                exclusive_rids: list[str] = []
                for cand_rid in (bed_id, mb.get("focus_room_id")):
                    if not cand_rid or cand_rid in exclusive_rids:
                        continue
                    r_obj = next((r for r in m["plan"]["rooms"] if r["id"] == cand_rid), None)
                    if not r_obj or r_obj.get("zone") == "public":
                        continue
                    shared_with_home = any(
                        x.get("bedroom_id") == cand_rid or x.get("focus_room_id") == cand_rid
                        for x in remaining_home
                    )
                    if not shared_with_home and not m.get("occupied", {}).get(cand_rid):
                        exclusive_rids.append(cand_rid)

                if mb.get("auto_off_on_leave", True) and exclusive_rids:
                    for cand_rid in exclusive_rids:
                        r_obj = next((r for r in m["plan"]["rooms"] if r["id"] == cand_rid), None)
                        if r_obj:
                            r_obj["sleep"] = False
                    types = self.control.device_layer.get_types()
                    for it in m["plan"]["items"]:
                        rm = room_for_item(m["plan"], it)
                        if not rm or rm["id"] not in exclusive_rids:
                            continue
                        if dev_ovs.get(it["id"], {}).get("kind") == "pinned":
                            continue
                        if "security" in (types.get(it.get("type"), {}).get("automation_roles") or []):
                            continue
                        if it.get("power") and "power" in it:
                            self.control.apply_state_internal(key, m, it, "power", False, f"{mb['name']}离家关闭专属区域", source="scene")
                        if dev_ovs.get(it["id"], {}).get("kind") != "pinned":
                            dev_ovs.pop(it["id"], None)
                ac_note = self._negotiate_public_ac(key, m, force_on=False)
                house_action = "partial_leave"
                rem_names = "、".join(x["name"] for x in remaining_home)
                expl = f"{mb['name']}已离家，仅关闭个人专属区域；家中还有{rem_names}，保持公共供电与撤防"
                if ac_note:
                    expl += f"；{ac_note}"

        elif event == "arriving":
            was_empty = not any(x.get("presence") == "home" for x in members)
            mb["presence"] = "arriving"
            mb["sleeping"] = False
            if was_empty:
                self.trigger_scene(key, m, "arriving", role=role)
                self._negotiate_public_ac(key, m, force_on=True)
                personal_note = self._precondition_member_room(key, m, mb, "归途预调")
                house_action = "whole_home_arriving"
                expl = f"{mb['name']}（首位归家）快到家，家里目前无人，已解除警戒并准备公共环境"
                if personal_note:
                    expl += f"；{personal_note}"
            else:
                personal_note = self._precondition_member_room(key, m, mb, "归途预调")
                house_action = "personal_arriving"
                expl = f"{mb['name']}快到家，家中已有家人；{personal_note or '保持公共环境与家人状态不变'}"

        elif event == "arrive":
            was_empty = not any(x.get("presence") == "home" and x["id"] != mb["id"] for x in members)
            sleeping_others = [
                x for x in members
                if x["id"] != mb["id"] and x.get("presence") == "home" and x.get("sleeping")
            ]
            mb["presence"] = "home"
            mb["sleeping"] = False
            if was_empty:
                self.trigger_scene(key, m, "home", role=role)
                self._negotiate_public_ac(key, m, force_on=True)
                personal_note = self._precondition_member_room(key, m, mb, "回家预调")
                house_action = "whole_home_arrive"
                expl = f"欢迎{mb['name']}回家，已解除警戒并准备舒适环境" + (f"；{personal_note}" if personal_note else "")
            elif sleeping_others:
                if m.get("security") == "armed":
                    m["security"] = "disarmed"
                late_lvl = int(mb.get("late_return_level", 20) or 20)
                for it in m["plan"]["items"]:
                    rm = room_for_item(m["plan"], it)
                    if rm and rm["id"] in ("entry", "hall") and it["type"] == "lamp" and not dev_ovs.get(it["id"]):
                        self.control.apply_state_internal(key, m, it, "power", True, f"{mb['name']}晚归静默迎宾", source="scene")
                        self.control.apply_state_internal(key, m, it, "level", late_lvl, "晚归低亮不扰眠", source="scene")
                        self.control.apply_state_internal(key, m, it, "color_temp", "暖白", "晚归暖光", source="scene")
                personal_note = self._precondition_member_room(key, m, mb, "回家预调")
                house_action = "silent_late_return"
                slp_names = "、".join(x["name"] for x in sleeping_others)
                expl = f"欢迎{mb['name']}回家；{slp_names}正在休息，已启用静默迎宾（仅亮玄关微光 {late_lvl}%）"
                if personal_note:
                    expl += f"；{personal_note}"
            else:
                if m.get("mode") == "away":
                    m["mode"] = "normal"
                m["security"] = "disarmed"
                personal_note = self._precondition_member_room(key, m, mb, "回家预调")
                ac_note = self._negotiate_public_ac(key, m, force_on=True)
                house_action = "shared_comfort_sync"
                parts = [p for p in (personal_note, ac_note) if p]
                expl = f"欢迎{mb['name']}回家" + (f"，{'；'.join(parts)}" if parts else "")

        m["members"] = members
        types = self.repo.read_types()
        auto_notes: list[str] = []
        for rule in self.repo.read_automations(key):
            if not rule.get("enabled"):
                continue
            trig = rule.get("trigger") or {}
            if trig.get("kind") != "member_event" or trig.get("event") != event:
                continue
            cond_ok = self._conditions_match(m, rule.get("conditions") or [], cur_hour, rule.get("condition_logic", "all"))
            if cond_ok:
                note = self._apply_rule_target(key, m, rule, types, room_filter_id=mb.get("focus_room_id") or mb.get("bedroom_id"))
            elif rule.get("else_actions"):
                note = self._apply_rule_target(
                    key, m, {**rule, "actions": rule["else_actions"]}, types,
                    room_filter_id=mb.get("focus_room_id") or mb.get("bedroom_id"),
                )
            else:
                note = None
            if note:
                auto_notes.append(note)
        if auto_notes:
            expl = f"{expl}；{'；'.join(auto_notes)}"
        m["last_explanation"] = expl
        self.repo.record_event(key, None, "ok", expl, source="scene")
        self.repo.write_model(key, m)
        return {"member": mb, "house_action": house_action, "explanation": expl}

    def trigger_scene(self, key: str, m: dict, mode: str, role: str = "admin",
                      active_room: str | None = None, preview: bool = False,
                      draft: dict | None = None, actor_id: str | None = None,
                      force_whole_home: bool = False) -> dict:
        scenes = self.repo.read_scenes(key)
        if mode != "normal" and mode not in scenes and not (preview and isinstance(draft, dict)):
            raise Problem(f"未知的场景模式：{mode}", 400)

        if preview:
            m = copy.deepcopy(m)

        # Multi-member safety guard: in multi-person households, individual sleep/away from active member
        # automatically scopes down if other family members are still awake or at home (unless forced whole-home).
        members_list = m.get("members") or []
        actor_mb = next((x for x in members_list if x["id"] == actor_id), None) if actor_id else None
        if not preview and actor_mb and len(members_list) > 1 and not force_whole_home:
            if mode == "sleep":
                other_awake = any(
                    x["id"] != actor_mb["id"] and x.get("presence") == "home" and not x.get("sleeping")
                    for x in members_list
                )
                if other_awake:
                    res = self.member_event(key, m, actor_mb["id"], "sleep", role=role)
                    return {
                        "mode": m.get("mode", "normal"),
                        "scoped_to_member": actor_mb["id"],
                        "explanation": f"{res['explanation']}（家中仍有他人清醒）",
                        "skipped": [],
                    }
            elif mode == "away":
                other_home = any(
                    x["id"] != actor_mb["id"] and x.get("presence") == "home"
                    for x in members_list
                )
                if other_home:
                    res = self.member_event(key, m, actor_mb["id"], "leave", role=role)
                    return {
                        "mode": m.get("mode", "normal"),
                        "scoped_to_member": actor_mb["id"],
                        "explanation": res["explanation"],
                        "skipped": [],
                    }
            elif mode == "normal":
                if actor_mb.get("presence") != "home":
                    res = self.member_event(key, m, actor_mb["id"], "arrive", role=role)
                    return {
                        "mode": m.get("mode", "normal"),
                        "scoped_to_member": actor_mb["id"],
                        "explanation": res["explanation"],
                        "skipped": [],
                    }
                if actor_mb.get("sleeping"):
                    res = self.member_event(key, m, actor_mb["id"], "wake", role=role)
                    return {
                        "mode": m.get("mode", "normal"),
                        "scoped_to_member": actor_mb["id"],
                        "explanation": res["explanation"],
                        "skipped": [],
                    }
            elif mode == "arriving":
                other_home = any(
                    x["id"] != actor_mb["id"] and x.get("presence") == "home"
                    for x in members_list
                )
                if other_home:
                    res = self.member_event(key, m, actor_mb["id"], "arriving", role=role)
                    return {
                        "mode": m.get("mode", "normal"),
                        "scoped_to_member": actor_mb["id"],
                        "explanation": res["explanation"],
                        "skipped": [],
                    }
            elif mode == "normal":
                if actor_mb.get("presence") != "home":
                    res = self.member_event(key, m, actor_mb["id"], "arrive", role=role)
                    return {
                        "mode": m.get("mode", "normal"),
                        "scoped_to_member": actor_mb["id"],
                        "explanation": res["explanation"],
                        "skipped": [],
                    }
                if actor_mb.get("sleeping"):
                    res = self.member_event(key, m, actor_mb["id"], "wake", role=role)
                    return {
                        "mode": m.get("mode", "normal"),
                        "scoped_to_member": actor_mb["id"],
                        "explanation": res["explanation"],
                        "skipped": [],
                    }
            elif mode == "home":
                other_home = any(
                    x["id"] != actor_mb["id"] and x.get("presence") == "home"
                    for x in members_list
                )
                if other_home:
                    res = self.member_event(key, m, actor_mb["id"], "arrive", role=role)
                    return {
                        "mode": m.get("mode", "normal"),
                        "scoped_to_member": actor_mb["id"],
                        "explanation": res["explanation"],
                        "skipped": [],
                    }
            elif mode == "normal":
                if actor_mb.get("presence") != "home":
                    res = self.member_event(key, m, actor_mb["id"], "arrive", role=role)
                    return {
                        "mode": m.get("mode", "normal"),
                        "scoped_to_member": actor_mb["id"],
                        "explanation": res["explanation"],
                        "skipped": [],
                    }
                if actor_mb.get("sleeping"):
                    res = self.member_event(key, m, actor_mb["id"], "wake", role=role)
                    return {
                        "mode": m.get("mode", "normal"),
                        "scoped_to_member": actor_mb["id"],
                        "explanation": res["explanation"],
                        "skipped": [],
                    }

        now = time.time()
        scene_cfg = dict(scenes.get(mode, {}))
        if preview and isinstance(draft, dict):
            scene_cfg.update({k: v for k, v in draft.items() if v is not None})
            scene_cfg.setdefault("name", draft.get("name") or "新场景预览")
        is_activity = (mode != "normal" and scene_cfg.get("kind") == "activity")
        if not preview and not is_activity:
            pinned_overrides = (
                {} if mode in ("normal", "away")
                else {rid: exp for rid, exp in m.get("overrides", {}).items() if exp > now + 7200}
            )
            prev_dev_ovs = m.get("device_overrides", {})
            kept_dev_ovs = (
                {} if mode in ("normal", "away")
                else {did: info for did, info in prev_dev_ovs.items() if info.get("kind") == "pinned"}
            )
            m.update(mode=mode, overrides=pinned_overrides, device_overrides=kept_dev_ovs, due={})
            if mode in ("normal", "arriving", "home", "sleep"):
                if members_list and all(mb.get("presence") == "away" for mb in members_list):
                    for mb in members_list:
                        mb["presence"] = "home"
                        mb["sleeping"] = (mode == "sleep")
                elif mode == "normal" and force_whole_home:
                    for mb in members_list:
                        if mb.get("sleeping"):
                            mb["sleeping"] = False
            if mode in ("normal", "away"):
                m["active_activities"] = {}
                m["delayed_queue"] = []
        else:
            kept_dev_ovs = {did: info for did, info in m.get("device_overrides", {}).items() if info.get("kind") == "pinned"}

        if mode == "normal":
            m["security"] = "disarmed"
            expl = "已切回「日常」"
            m["last_explanation"] = expl
            self.repo.record_event(key, None, "ok", expl, source="scene")
            self.repo.write_model(key, m)
            return {"mode": mode, "explanation": expl, "skipped": []}

        skipped_rooms: list[str] = []
        executed_count = 0

        # Global track actions (e.g. security disarm/arm/night)
        if not preview:
            for g_act in scene_cfg.get("global_actions", []):
                if "security" in g_act:
                    m["security"] = g_act["security"]

        if mode == "arriving":
            if not scene_cfg.get("global_actions") and not preview:
                m["security"] = "disarmed"
            for r in m["plan"]["rooms"]:
                if r.get("sleep") and r.get("zone") == "rest" and r["name"] not in skipped_rooms:
                    skipped_rooms.append(r["name"])
            executed_count += self._apply_scene_actions(key, m, scene_cfg, now, preview, kept_dev_ovs, skipped_rooms, ignore_sleep=False, scene_id=mode, actor_id=actor_id)
            clim_expl = self.evaluate_climate(key, m, record=True, skip_sleep_locked=True) if scene_cfg.get("enable_climate", True) else ""
            skip_note = f"（已跳过：{'、'.join(skipped_rooms)}）" if skipped_rooms else ""
            expl = f"已{'预览' if preview else '开启'}「{scene_cfg.get('name', '快到家')}」{skip_note}。{clim_expl}".strip()

        elif mode == "away":
            if not scene_cfg.get("global_actions") and not preview:
                m["security"] = "armed"
            if not preview:
                for mb in (m.get("members") or []):
                    mb["presence"] = "away"
                    mb["sleeping"] = False
            executed_count += self._apply_scene_actions(key, m, scene_cfg, now, preview, kept_dev_ovs, skipped_rooms, ignore_sleep=True, scene_id=mode, actor_id=actor_id)
            clim_expl = self.evaluate_climate(key, m, record=True) if scene_cfg.get("enable_climate", False) else ""
            expl = f"已{'预览' if preview else '开启'}「{scene_cfg.get('name', '离家')}」，警戒已开。{clim_expl}".strip()

        elif mode == "home":
            if not scene_cfg.get("global_actions") and not preview:
                m["security"] = "disarmed"
            for r in m["plan"]["rooms"]:
                if ((r.get("sleep") and r.get("zone") == "rest") or m.get("overrides", {}).get(r["id"], 0) > now + 7200) and r["name"] not in skipped_rooms:
                    skipped_rooms.append(r["name"])
            executed_count += self._apply_scene_actions(key, m, scene_cfg, now, preview, kept_dev_ovs, skipped_rooms, ignore_sleep=False, scene_id=mode, actor_id=actor_id)
            clim_expl = self.evaluate_climate(key, m, record=True, skip_sleep_locked=True) if scene_cfg.get("enable_climate", True) else ""
            skip_note = f"（已跳过：{'、'.join(skipped_rooms)}）" if skipped_rooms else ""
            expl = f"已{'预览' if preview else '开启'}「{scene_cfg.get('name', '回家')}」{skip_note}。{clim_expl}".strip()

        elif mode == "sleep":
            if not scene_cfg.get("global_actions") and not preview:
                m["security"] = "night"
            executed_count += self._apply_scene_actions(key, m, scene_cfg, now, preview, kept_dev_ovs, skipped_rooms, ignore_sleep=True, scene_id=mode, actor_id=actor_id)
            clim_expl = self.evaluate_climate(key, m, record=True, skip_sleep_locked=False) if scene_cfg.get("enable_climate", True) else ""
            corridor_rule = next((r for r in self.repo.read_automations(key) if r["id"] == "auto_sleep_corridor"), None)
            corr_lvl = next((a["value"] for a in (corridor_rule or {}).get("actions", []) if a.get("capability") == "level"), 15)
            corr_on = True if corridor_rule is None else bool(corridor_rule.get("enabled", True))
            if not preview:
                self.evaluate_ambient_and_occupancy(key, m)
            corr_note = f"，走廊夜灯 {corr_lvl}%" if corr_on else ""
            expl = (
                f"已{'预览' if preview else '开启'}「{scene_cfg.get('name', '睡眠')}」{corr_note}。{clim_expl}".strip()
            )

        else:
            # Custom / Temporary Activity / Follow-User Regional Scene
            scope = scene_cfg.get("scope", "rooms")
            resolved_room = None
            if scope == "follow_user":
                resolved_room, cand_rooms = self._resolve_operator_room(m, active_room)
                if not resolved_room:
                    return {
                        "mode": m.get("mode", "normal"),
                        "needs_room": True,
                        "scene": mode,
                        "scene_name": scene_cfg.get("name", mode),
                        "options": [{"id": r["id"], "name": r["name"]} for r in cand_rooms],
                        "explanation": f"请在哪个房间开启「{scene_cfg.get('name', mode)}」？",
                        "skipped": [],
                    }

            pre_snap: dict[str, dict] = {}
            touched_rooms: list[str] = []
            delayed_cnt = 0
            types = self.control.device_layer.get_types()
            actions_list = list(scene_cfg.get("actions", []))
            explicit_ids = {a.get("deviceId") for a in actions_list if a.get("deviceId")}
            group_expanded = self._expand_group_actions(m, scene_cfg, types, explicit_ids)

            # If follow_user scene has generic role templates (deviceType) instead of fixed deviceId, expand for resolved_room
            expanded_actions = list(group_expanded)
            for act in actions_list:
                if act.get("deviceId"):
                    expanded_actions.append(act)
                elif resolved_room and act.get("deviceType"):
                    for it in m["plan"]["items"]:
                        rm_it = room_for_item(m["plan"], it)
                        if rm_it and rm_it["id"] == resolved_room["id"] and it["type"] == act["deviceType"]:
                            expanded_actions.append({**act, "deviceId": it["id"]})

            for act in expanded_actions:
                did = act.get("deviceId")
                item = next((x for x in m["plan"]["items"] if x["id"] == did), None)
                if not item:
                    continue
                rm = room_for_item(m["plan"], item)
                if kept_dev_ovs.get(did, {}).get("kind") == "pinned" and not act.get("force"):
                    if rm and rm["name"] not in skipped_rooms:
                        skipped_rooms.append(rm["name"])
                    continue
                if rm and rm.get("sleep") and not act.get("force") and (not resolved_room or resolved_room["id"] != rm["id"]):
                    if rm["name"] not in skipped_rooms:
                        skipped_rooms.append(rm["name"])
                    continue

                if is_activity and not preview and did not in pre_snap:
                    caps = types.get(item["type"], {}).get("caps", {})
                    pre_snap[did] = {ck: item[ck] for ck in caps if ck in item}
                if rm and rm["name"] not in touched_rooms:
                    touched_rooms.append(rm["name"])

                d_sec = int(act.get("delay_sec", 0) or 0)
                if d_sec > 0 and not preview:
                    m.setdefault("delayed_queue", []).append({
                        "run_at": now + d_sec,
                        "created_at": now,
                        "scene_id": mode,
                        "activation_id": f"{mode}:{now:.3f}",
                        "ignore_sleep": False,
                        "deviceId": did,
                        "capability": act["capability"],
                        "value": act["value"],
                        "reason": f"场景「{scene_cfg['name']}」延时 {d_sec}s 执行",
                    })
                    delayed_cnt += 1
                else:
                    if self.control.apply_state_internal(key, m, item, act["capability"], act["value"], f"场景:{scene_cfg['name']}", source="scene"):
                        if not preview:
                            m.setdefault("device_scene_owner", {})[did] = {"scene_id": mode, "ts": now, "actor_id": actor_id}
                        executed_count += 1

            if is_activity and not preview and pre_snap:
                m.setdefault("active_activities", {})[mode] = {
                    "name": scene_cfg.get("name", mode),
                    "rooms": touched_rooms,
                    "snapshot": pre_snap,
                    "triggered_by": actor_mb["name"] if actor_mb else None,
                    "ts": now,
                }

            clim_expl = self.evaluate_climate(key, m, record=True) if scene_cfg.get("enable_climate") else ""
            skip_note = f"（已跳过：{'、'.join(skipped_rooms)}）" if skipped_rooms else ""
            delay_note = f"，另有 {delayed_cnt} 项将在延时后执行" if delayed_cnt else ""
            expl = f"已{'预览' if preview else '开启'}「{scene_cfg['name']}」{skip_note}{delay_note}。{clim_expl}".strip()

        if not preview:
            m["last_explanation"] = expl
            self.repo.record_event(key, None, "ok", expl, source="scene")
            self.repo.write_model(key, m)
            return {"mode": m.get("mode", mode), "explanation": expl, "skipped": skipped_rooms}
        m["last_explanation"] = expl
        return {"mode": m.get("mode", mode), "explanation": expl, "skipped": skipped_rooms, "sim_model": m}

    # --------------------------------------------------------------------------
    # Seasonal Multi-Objective Climate & ±1°C Hysteresis Calculator (F5 + E1)
    # --------------------------------------------------------------------------
    @staticmethod
    def _is_ac_overridden(m: dict, ac: dict, rid: str, now: float) -> bool:
        if m.get("overrides", {}).get(rid, 0) > now:
            return True
        return bool(m.get("device_overrides", {}).get(ac["id"]))

    def sync_live_weather(self, key: str, m: dict, city: str = "上海") -> dict:
        """Fetch real outdoor weather & PM2.5, update season/indoor baseline, and run environmental rules."""
        clim = m["climate"]
        prev_hour = self._current_hour(clim)
        was_live = bool(clim.get("weather_live"))
        w = fetch_live_weather(city=city)
        out_t = float(w["outdoor"])
        clim["outdoor"] = out_t
        clim["outdoor_humidity"] = w["outdoor_humidity"]
        clim["weather"] = w["weather"]
        clim["pm25"] = w["pm25"]
        clim["weather_city"] = w["city"]
        clim["weather_live"] = w["live"]
        clim["stale_sim"] = False
        clim["updated_ts"] = time.time()
        clim["season"] = "冬" if out_t <= 14.0 else ("夏" if out_t >= 27.0 else "春秋")
        any_hvac = any(
            it.get("power") and it.get("type") in ("ac", "floor_heat")
            for it in m.get("plan", {}).get("items", [])
        )
        if not was_live or (not any_hvac and abs(float(clim.get("indoor", 25.0)) - out_t) > 15.0):
            clim["indoor"] = round(max(15.0, min(29.0, out_t * 0.45 + 13.5)), 1)
            clim["humidity"] = max(35, min(80, int(round(float(w["outdoor_humidity"]) * 0.85))))
        h_now = clim.get("sim_hour")
        if h_now is None:
            dt = datetime.now()
            h_now = dt.hour + dt.minute / 60.0
        clim["lux"] = compute_solar_lux(h_now, w["weather"])
        clim["time_of_day"] = hour_to_tod(h_now)
        env_note = self.evaluate_environmental_appliances(key, m, prev_hour=prev_hour)
        lux_note = self.evaluate_ambient_and_occupancy(key, m)
        m["last_explanation"] = env_note or lux_note or f"已同步{w['city']}实时天气：{w['weather']} {w['outdoor']}°C · PM2.5 {w['pm25']}"
        self.repo.write_model(key, m)
        return w

    # --------------------------------------------------------------------------
    # Data-Driven Automation Rules (3-Part: Trigger -> Conditions -> Action)
    # --------------------------------------------------------------------------
    @staticmethod
    def _current_hour(clim: dict) -> float:
        sh = clim.get("sim_hour")
        if sh is not None:
            try:
                return float(sh) % 24.0
            except (TypeError, ValueError):
                pass
        dt = datetime.now()
        return dt.hour + dt.minute / 60.0

    def upsert_automation(self, key: str, body: dict, role: str) -> dict:
        self.control.check_edit_permission(role)
        rid = str(body.get("id") or f"auto_{int(time.time()) % 100000}").strip()
        name = str(body.get("name") or "").strip()
        if not good_id(rid) or not good_name(name):
            raise Problem("请输入合法的自动化规则名称。")
        existing = next((r for r in self.repo.read_automations(key) if r["id"] == rid), {})
        trig = body.get("trigger") if isinstance(body.get("trigger"), dict) else existing.get("trigger", {})
        t_kind = str(trig.get("kind", "metric"))
        if t_kind not in ("metric", "time", "occupancy", "member_event"):
            raise Problem(f"不支持的触发类型：{t_kind}")

        clean_trig: dict = {"kind": t_kind}
        if t_kind == "metric":
            metric = str(trig.get("metric", "pm25"))
            if metric not in ("pm25", "humidity", "indoor", "outdoor", "lux", "weather"):
                raise Problem(f"不支持的触发指标：{metric}")
            op = str(trig.get("op", ">=" if metric != "weather" else "contains"))
            if op not in (">=", "<=", "contains"):
                raise Problem(f"不支持的比较方式：{op}")
            val = trig.get("value", 75 if metric == "pm25" else "雨")
            if metric != "weather":
                try:
                    val = float(val)
                    if val.is_integer():
                        val = int(val)
                except (TypeError, ValueError):
                    raise Problem("触发阈值必须为数字。")
            else:
                val = str(val).strip() or "雨"
            clean_trig.update(metric=metric, op=op, value=val)
        elif t_kind == "time":
            try:
                hr = float(trig.get("hour", 18.5))
            except (TypeError, ValueError):
                raise Problem("定时触发时间无效。")
            if not (0.0 <= hr < 24.0):
                raise Problem("定时触发小时需在 0–24 之间。")
            clean_trig["hour"] = round(hr, 2)
        elif t_kind == "member_event":
            ev = str(trig.get("event", "arrive"))
            if ev not in ("arriving", "arrive", "leave", "sleep", "wake"):
                raise Problem(f"不支持的成员事件：{ev}")
            clean_trig["event"] = ev
        else:  # occupancy
            t_room = str(trig.get("room", "corridor"))
            t_state = str(trig.get("state", "occupied"))
            if t_state not in ("occupied", "vacant"):
                raise Problem(f"不支持的人体状态：{t_state}")
            clean_trig.update(room=t_room, state=t_state)

        raw_conds = body.get("conditions", existing.get("conditions", []))
        if not isinstance(raw_conds, list) or len(raw_conds) > 5:
            raise Problem("前提条件最多 5 项。")
        conds: list[dict] = []
        for c in raw_conds:
            if not isinstance(c, dict):
                continue
            ck = str(c.get("kind", ""))
            if ck not in (
                "mode", "mode_not", "time_window",
                "someone_home", "all_away", "anyone_sleeping", "nobody_sleeping",
                "metric", "room_occupancy",
            ):
                raise Problem(f"不支持的前提条件：{ck}")
            if ck == "metric":
                cm = str(c.get("metric", "indoor"))
                if cm not in ("pm25", "humidity", "indoor", "outdoor", "lux", "weather"):
                    raise Problem(f"不支持的前提条件指标：{cm}")
                cop = str(c.get("op", ">=" if cm != "weather" else "contains"))
                if cop not in (">=", "<=", "contains"):
                    raise Problem(f"不支持的前提条件比较符：{cop}")
                cval = c.get("value", 28 if cm != "weather" else "雨")
                if cm != "weather":
                    try:
                        cval = float(cval)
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
                if cst not in ("occupied", "vacant"):
                    raise Problem(f"不支持的房间状态条件：{cst}")
                conds.append({"kind": "room_occupancy", "room": crm, "state": cst})
            else:
                conds.append({"kind": ck, "value": c.get("value")})

        cond_logic = str(body.get("condition_logic", existing.get("condition_logic", "all")))
        if cond_logic not in ("all", "any"):
            raise Problem(f"不支持的条件组合逻辑：{cond_logic}")

        action_type = str(body.get("action_type", existing.get("action_type", "cluster_role")))
        if action_type not in ("cluster_role", "device", "scene"):
            raise Problem(f"不支持的动作类型：{action_type}")

        scope = str(body.get("scope") or existing.get("scope") or "whole_home")
        actions = body.get("actions", existing.get("actions", []))
        if not isinstance(actions, list) or len(actions) > 20:
            raise Problem("自动化动作项数量不合法。")
        else_actions = body.get("else_actions", existing.get("else_actions", []))
        if else_actions is None:
            else_actions = []
        if not isinstance(else_actions, list) or len(else_actions) > 20:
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
        self.repo.delete_automation(key, rule_id)
        self.repo.record_event(key, None, "ok", f"已删除规则「{existing['name']}」", source="strategy")

    def reset_automations(self, key: str, role: str) -> list[dict]:
        self.control.check_edit_permission(role)
        rules = self.repo.reset_automations(key)
        self.repo.record_event(key, None, "ok", "自动化规则已恢复默认", source="strategy")
        return rules

    @staticmethod
    def _matches_trigger(clim: dict, trig: dict) -> bool:
        metric = trig.get("metric")
        op = trig.get("op")
        target = trig.get("value")
        if metric == "weather":
            cur = str(clim.get("weather", "晴"))
            return str(target) in cur
        cur_num = float(clim.get(metric, 0))
        tgt_num = float(target)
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
                ok = StrategyEngine._matches_trigger(m.get("climate") or {}, cond)
            elif ck == "room_occupancy":
                occ_map = m.get("occupancy") or {}
                r_key = str(cond.get("room", "corridor"))
                want_occ = cond.get("state", "occupied") == "occupied"
                if r_key == "corridor":
                    is_occ = any(bool(occ_map.get(rid, {}).get("occupied")) for rid in ("entry", "hall"))
                elif r_key == "any":
                    is_occ = any(bool(v.get("occupied")) for v in occ_map.values() if isinstance(v, dict))
                else:
                    is_occ = bool(occ_map.get(r_key, {}).get("occupied"))
                ok = is_occ == want_occ
            results.append(ok)
        if condition_logic == "any":
            return any(results)
        return all(results)

    def _apply_rule_target(self, key: str, m: dict, rule: dict, types: dict,
                           room_filter_id: str | None = None) -> str | None:
        atype = rule.get("action_type", "cluster_role")
        rname = rule.get("name", rule.get("id", "自动化"))
        if atype == "scene" and rule.get("scene_id"):
            res = self.trigger_scene(key, m, rule["scene_id"], role="admin", active_room=room_filter_id)
            return f"触发「{rname}」→ {res.get('explanation', '')}"

        dev_ovs = m.get("device_overrides", {})
        targets: list[dict] = []
        if atype == "device" and rule.get("device_id"):
            hit = next((x for x in m["plan"]["items"] if x["id"] == rule["device_id"]), None)
            if hit:
                targets.append(hit)
        elif atype == "cluster_role" and rule.get("target_role"):
            role_tag = rule["target_role"]
            scope = f"room:{room_filter_id}" if room_filter_id else str(rule.get("scope") or "whole_home")
            for it in m["plan"]["items"]:
                if not self._item_matches_scope(m["plan"], it, scope):
                    continue
                t_roles = types.get(it.get("type"), {}).get("automation_roles", [])
                if role_tag in t_roles:
                    targets.append(it)

        applied_names: list[str] = []
        takeover_manual = (str(rule.get("manual_policy", "yield")) == "takeover")
        for it in targets:
            if dev_ovs.get(it["id"]):
                if not takeover_manual or dev_ovs[it["id"]].get("kind") == "pinned":
                    continue
            rm = room_for_item(m["plan"], it)
            rm_sleeping = bool(rm and rm.get("sleep"))
            t_caps = types.get(it.get("type"), {}).get("caps", {})
            changed_any = False
            ordered_acts = sorted(rule.get("actions") or [], key=lambda a: 0 if a.get("capability") == "mode" else 1)
            eff_mode = next((a.get("value") for a in ordered_acts if a.get("capability") == "mode"), it.get("mode"))
            for act in ordered_acts:
                cap = act.get("capability")
                val = act.get("value")
                if cap == "target" and eff_mode == "送风":
                    continue
                # Multi-user Bedroom Sleep DND Shield: shared automations never turn lights ON, crack open curtains, or run "强力" fan inside a sleeping member's bedroom!
                if rm_sleeping:
                    if cap == "power" and val is True and it.get("type") in ("lamp", "switch"):
                        continue
                    if cap == "position" and is_num(val, 0, 100) and float(val) > float(it.get("position", 0)):
                        continue
                    if cap in ("mode", "fan_speed") and val == "强力" and self.control.device_layer.valid_cap_value(t_caps.get(cap), "静音"):
                        val = "静音"
                # Protective rain/sunset shade closing rules never crack open an already tighter-closed curtain (e.g. 0% during away)
                if cap == "position" and rule.get("id") in ("auto_rain_shade", "auto_sunset_shade") and is_num(val, 0, 100):
                    if float(it.get("position", 0)) <= float(val):
                        continue
                if cap in t_caps:
                    if self.control.apply_state_internal(key, m, it, cap, val, f"规则:{rname}", source="strategy"):
                        changed_any = True
            if changed_any:
                if takeover_manual and dev_ovs.get(it["id"], {}).get("kind") != "pinned":
                    dev_ovs.pop(it["id"], None)
                applied_names.append(it["name"])
        return f"「{rname}」已联动 {'、'.join(applied_names)}" if applied_names else None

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
        notes: list[str] = []

        for rule in rules:
            if not rule.get("enabled", True):
                continue
            trig = rule.get("trigger") or {}
            t_kind = trig.get("kind", "metric")
            if t_kind == "occupancy":
                continue

            rid = rule["id"]
            if t_kind == "time":
                target_h = float(trig.get("hour", 18.5))
                if cur_hour < target_h:
                    fired_hours.pop(rid, None)
                    continue
                crossed = (prev_hour is not None and prev_hour < target_h <= cur_hour) or (
                    prev_hour is None and abs(cur_hour - target_h) <= 0.25
                )
                if fired_hours.get(rid) or not crossed:
                    continue
                fired_hours[rid] = True
                cond_ok = self._conditions_match(m, rule.get("conditions") or [], cur_hour, rule.get("condition_logic", "all"))
                if not cond_ok:
                    if rule.get("else_actions"):
                        msg = self._apply_rule_target(key, m, {**rule, "actions": rule["else_actions"]}, types)
                        if msg:
                            notes.append(msg)
                    continue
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
                cond_ok = self._conditions_match(m, rule.get("conditions") or [], cur_hour, rule.get("condition_logic", "all"))
                if not cond_ok:
                    if rule.get("else_actions"):
                        msg = self._apply_rule_target(key, m, {**rule, "actions": rule["else_actions"]}, types)
                        if msg:
                            notes.append(msg)
                    continue

            msg = self._apply_rule_target(key, m, rule, types)
            if msg:
                notes.append(msg)

        m["last_eval_hour"] = cur_hour

        # Evaluate per-member scheduled bedtime/waketime when clock advances smoothly (<= 2h)
        sched_fired = m.setdefault("member_sched_fired", {})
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

    def evaluate_climate(self, key: str, m: dict, record: bool = False, skip_sleep_locked: bool = False) -> str:
        env = m["climate"]
        now = time.time()
        season = env.get("season", "夏")
        indoor = float(env.get("indoor", 30.0))
        outdoor = float(env.get("outdoor", 33.0))
        humidity = float(env.get("humidity", 65.0))
        is_stale = bool(env.get("stale_sim")) or (now - float(env.get("updated_ts", now)) > float(env.get("ttl", 300)))

        acs = [x for x in m["plan"]["items"] if x["type"] == "ac"]
        curtains = [x for x in m["plan"]["items"] if x["type"] == "curtain"]

        # Edge Case 1: Sensor Offline / Stale TTL fallback
        if is_stale:
            safe_temp = 26.0 if season == "夏" else 20.0 if season == "冬" else 24.0
            safe_mode = "制冷" if season == "夏" else "制热" if season == "冬" else "送风"
            for ac in acs:
                rm = room_for_item(m["plan"], ac)
                if self._is_ac_overridden(m, ac, (rm or {}).get("id", ""), now):
                    continue
                self.control.apply_state_internal(key, m, ac, "mode", safe_mode, "传感失联安全降级", source="strategy")
                if safe_mode != "送风":
                    self.control.apply_state_internal(key, m, ac, "target", safe_temp, "传感失联默认安全温", source="strategy")
            expl = f"[传感陈旧降级告警] 温湿度传感器超期未更新 (>TTL)，拒绝使用旧读数盲算，已自动降级为{season}季安全默认策略（{safe_mode} {safe_temp}°C）。"
            if record:
                self.repo.record_event(key, None, "ok", expl, source="strategy")
            return expl

        # Edge Case 2: Spring/Autumn multi-objective conflict (Ventilation vs High-Humidity Dehumidification)
        # If indoor is already extreme cold (<18°C) or hot (>27.5°C), fall through to active heating/cooling.
        if season in ("春", "秋", "春秋") and (humidity > 75 or (18.0 <= indoor <= 27.5)):
            if humidity > 75:
                for ac in acs:
                    rm = room_for_item(m["plan"], ac)
                    if self._is_ac_overridden(m, ac, (rm or {}).get("id", ""), now):
                        continue
                    self.control.apply_state_internal(key, m, ac, "power", True, "过渡季高湿防潮冲突裁决", source="strategy")
                    self.control.apply_state_internal(key, m, ac, "mode", "除湿", "高湿优先除湿", source="strategy")
                    self.control.apply_state_internal(key, m, ac, "target", 24, "除湿舒适基准温", source="strategy")
                for cur in curtains:
                    if m.get("device_overrides", {}).get(cur["id"]):
                        continue
                    self.control.apply_state_internal(key, m, cur, "position", 20, "高湿防潮减少外湿侵入", source="strategy")
                expl = f"当前湿度 {int(humidity)}% 偏潮，空调已切到除湿，窗帘已收拢。"
            else:
                for ac in acs:
                    rm = room_for_item(m["plan"], ac)
                    if self._is_ac_overridden(m, ac, (rm or {}).get("id", ""), now):
                        continue
                    if ac.get("power"):
                        self.control.apply_state_internal(key, m, ac, "power", False, "温度适宜停用空调", source="strategy")
                expl = f"室温 {indoor}°C、湿度 {int(humidity)}% 很舒适，已关闭空调，建议开窗通风。"
            if record:
                self.repo.record_event(key, None, "ok", expl, source="strategy")
            return expl

        # Summer (24–28°C) & Winter (18–22°C) dynamic comfort calculation + humidity compensation + ±1°C hysteresis
        cooling = (season == "夏") or (season not in ("冬", "春", "秋", "春秋") and outdoor >= 20.0) or (season in ("春", "秋", "春秋") and indoor > 27.5)
        base = 25.2 if cooling else 20.0
        raw_target = base + 0.12 * (indoor - base) + 0.08 * (outdoor - (30.0 if cooling else 8.0))
        if cooling and humidity >= 70:
            raw_target -= 0.5  # Humid summer feels warmer -> lower target slightly within [24, 28]
        if m.get("mode") == "sleep":
            raw_target += 0.5 if cooling else -0.5  # Gentle night sleep curve

        lo, hi = (24.0, 28.0) if cooling else (18.0, 22.0)
        # Round to nearest 0.5°C for realistic AC setpoint
        target = round(max(lo, min(hi, raw_target)) * 2) / 2
        desired_mode = "制冷" if cooling else "制热"
        desired_fan = "静音" if m.get("mode") == "sleep" else "自动"
        band_txt = f"≥{target + 1.0:.1f}°C 启动制冷，≤{target - 0.5:.1f}°C 保冷待机" if cooling else f"≤{target - 1.0:.1f}°C 启动制热，≥{target + 0.5:.1f}°C 保温待机"

        for ac in acs:
            rm = room_for_item(m["plan"], ac)
            rid = (rm or {}).get("id", "")
            # P1 Device-Scoped Hold ('until_scene' or 'pinned') & Room Override check
            if self._is_ac_overridden(m, ac, rid, now):
                continue
            if skip_sleep_locked and rm and rm.get("sleep") and rm.get("zone") == "rest":
                continue

            sleepers_here = [
                mb for mb in (m.get("members") or [])
                if mb.get("presence") == "home" and mb.get("sleeping") and mb.get("bedroom_id") == rid
            ]
            if sleepers_here:
                room_target = round(sum(float(mb.get("sleep_temp", target)) for mb in sleepers_here) / len(sleepers_here) * 2) / 2
            elif rm and "长辈" in rm.get("name", "") and cooling:
                room_target = min(28.0, target + 0.5)
            else:
                room_target = target
            self.control.apply_state_internal(key, m, ac, "mode", desired_mode, f"{season}季动态温控", source="strategy")
            self.control.apply_state_internal(key, m, ac, "target", room_target, f"{season}季舒适目标温", source="strategy")
            if "fan_speed" in ac:
                self.control.apply_state_internal(key, m, ac, "fan_speed", desired_fan, "场景风速匹配", source="strategy")

            # ±1°C Hysteresis band to prevent compressor short-cycling!
            currently_on = bool(ac.get("power"))
            if cooling:
                should_power = (indoor > room_target - 0.5) if currently_on else (indoor >= room_target + 1.0)
                band_txt = f"≥{room_target + 1.0:.1f}°C 启动制冷，≤{room_target - 0.5:.1f}°C 保冷待机"
            else:
                should_power = (indoor < room_target + 0.5) if currently_on else (indoor <= room_target - 1.0)
                band_txt = f"≤{room_target - 1.0:.1f}°C 启动制热，≥{room_target + 0.5:.1f}°C 保温待机"

            self.control.apply_state_internal(key, m, ac, "power", should_power, "±1°C 滞回防频繁启停", source="strategy")

        expl = (
            f"当前室温 {indoor}°C、室外 {outdoor}°C、湿度 {int(humidity)}%，"
            f"按{season}季舒适温湿策略设定目标温度 {target}°C（滞回带：{band_txt}）。"
        )
        if record:
            self.repo.record_event(key, None, "ok", expl, source="strategy")
        return expl

    # --------------------------------------------------------------------------
    # Multi-Modal Environment Sensing, Occupancy & Anti-Oscillation Lighting (E1)
    # --------------------------------------------------------------------------
    def update_environment(self, key: str, m: dict, body: dict) -> dict:
        now = time.time()
        notes: list[str] = []

        # 1. Room occupancy signal (from sensor panel OR 3D avatar walking across portals!)
        room_id = body.get("room")
        if room_id is not None:
            rooms_by_id = {r["id"]: r for r in m["plan"]["rooms"]}
            if not isinstance(room_id, str) or room_id not in rooms_by_id or type(body.get("occupied")) is not bool:
                raise Problem("房间参数有误。")
            occ = body["occupied"]
            # If avatar entered a new room and exclusive_walk is set, mark previous walked rooms unoccupied
            if body.get("exclusive_walk") and occ:
                for rid_old in list(m["occupied"].keys()):
                    if rid_old != room_id and m["occupied"].get(rid_old):
                        m["occupied"][rid_old] = False
                        self._on_room_vacated(m, rid_old)
            was_occ = bool(m["occupied"].get(room_id, False))
            m["occupied"][room_id] = occ
            if was_occ and not occ:
                self._on_room_vacated(m, room_id)
            r_obj = rooms_by_id[room_id]
            src_tag = "3D漫游跨门洞感应" if body.get("exclusive_walk") else "存在传感器"
            msg = f"{r_obj['name']} · {'检测到有人进入' if occ else '人员离开'}（{src_tag}）"
            self.repo.record_event(key, None, "ok", msg, source="sensor")
            notes.append(msg)

        # 2. Room sleep DND lock & Room Autonomy Mode ('occupancy' | 'vacancy' | 'manual')
        if "toggle_sleep_room" in body:
            tr_id = body["toggle_sleep_room"]
            r_target = next((r for r in m["plan"]["rooms"] if r["id"] == tr_id), None)
            if not r_target:
                raise Problem("找不到要切换免打扰锁的房间。")
            r_target["sleep"] = not bool(r_target.get("sleep"))
            lock_msg = f"{r_target['name']}已{'开启' if r_target['sleep'] else '关闭'}免打扰"
            self.repo.record_event(key, None, "ok", lock_msg, source="strategy")
            notes.append(lock_msg)

        if "set_room_autonomy" in body:
            cfg = body["set_room_autonomy"]
            r_target = next((r for r in m["plan"]["rooms"] if isinstance(cfg, dict) and r["id"] == cfg.get("room")), None)
            aut = cfg.get("autonomy") if isinstance(cfg, dict) else None
            if not r_target or aut not in ("occupancy", "vacancy", "manual"):
                raise Problem("房间自动方式只能选全自动、仅离场关或纯手动。")
            r_target["autonomy"] = aut
            aut_names = {"occupancy": "全自动", "vacancy": "仅离场关", "manual": "纯手动"}
            aut_msg = f"{r_target['name']}设为{aut_names[aut]}"
            self.repo.record_event(key, None, "ok", aut_msg, source="strategy")
            notes.append(aut_msg)

        # 2b. Device-Scoped & Room-Scoped Pin / Release Back to Auto
        dev_ovs = m.setdefault("device_overrides", {})
        if "hold_device" in body:
            did = str(body["hold_device"])
            it_t = next((x for x in m["plan"]["items"] if x["id"] == did), None)
            if not it_t:
                raise Problem("找不到要固定手动的设备。")
            rm_t = room_for_item(m["plan"], it_t)
            rid_t = rm_t["id"] if rm_t else ""
            self._cancel_due_and_restore(m, rid_t, key=key)
            dev_ovs[did] = {"kind": "pinned", "room_id": rid_t, "label": "已固定手动控制（跨场景保持）", "short": "已固定", "ts": now}
            notes.append(f"{it_t['name']} · 已固定手动控制")

        if "release_device" in body:
            did = str(body["release_device"])
            dev_ovs.pop(did, None)
            it_t = next((x for x in m["plan"]["items"] if x["id"] == did), None)
            if it_t:
                notes.append(f"{it_t['name']} · 已恢复自动托管")
                if it_t["type"] == "ac" and m.get("mode") in ("home", "sleep"):
                    notes.append(self.evaluate_climate(key, m, record=False, skip_sleep_locked=(m.get("mode") == "home")))

        if "hold_override" in body:
            hr_id = body["hold_override"]
            r_target = next((r for r in m["plan"]["rooms"] if r["id"] == hr_id), None)
            if not r_target:
                raise Problem("找不到要锁定手动模式的房间。")
            self._cancel_due_and_restore(m, hr_id, key=key)
            m["overrides"][hr_id] = PINNED_UNTIL
            for it in m["plan"]["items"]:
                if it["type"] in ("lamp", "switch", "ac", "curtain") and (room_for_item(m["plan"], it) or {}).get("id") == hr_id:
                    dev_ovs[it["id"]] = {"kind": "pinned", "room_id": hr_id, "label": "已固定手动控制", "short": "已固定", "ts": now}
            hold_msg = f"{r_target['name']}已设为手动"
            self.repo.record_event(key, None, "ok", hold_msg, source="manual")
            notes.append(hold_msg)

        if "release_override" in body:
            rr_id = body["release_override"]
            if rr_id == "__all__":
                m["overrides"] = {}
                m["device_overrides"] = {}
                rel_msg = "全屋已恢复自动"
            else:
                r_target = next((r for r in m["plan"]["rooms"] if r["id"] == rr_id), None)
                if not r_target:
                    raise Problem("找不到要恢复自动控制的房间。")
                m["overrides"].pop(rr_id, None)
                for did in [k for k, v in dev_ovs.items() if v.get("room_id") == rr_id]:
                    dev_ovs.pop(did, None)
                rel_msg = f"{r_target['name']}已恢复自动"
            self.repo.record_event(key, None, "ok", rel_msg, source="strategy")
            notes.append(rel_msg)
            if m.get("mode") in ("home", "sleep"):
                notes.append(self.evaluate_climate(key, m, record=False, skip_sleep_locked=(m.get("mode") == "home")))
        if "climate" in body:
            q = body["climate"]
            if not isinstance(q, dict):
                raise Problem("环境参数格式无效。")
            clim = m["climate"]
            prev_hour = self._current_hour(clim)
            if "season" in q:
                if q["season"] not in SEASONS:
                    raise Problem("季节必须为 春/夏/秋/冬。")
                clim["season"] = q["season"]
            if "indoor" in q:
                if not is_num(q["indoor"], -5, 48):
                    raise Problem("室内温度需在 -5–48°C 之间。")
                clim["indoor"] = round(float(q["indoor"]), 1)
            if "outdoor" in q:
                if not is_num(q["outdoor"], -30, 52):
                    raise Problem("室外温度需在 -30–52°C 之间。")
                clim["outdoor"] = round(float(q["outdoor"]), 1)
            if "humidity" in q:
                if not is_num(q["humidity"], 5, 100):
                    raise Problem("相对湿度需在 5–100% 之间。")
                clim["humidity"] = int(round(float(q["humidity"])))
            if "weather" in q and isinstance(q["weather"], str):
                clim["weather"] = q["weather"][:12]
            if "pm25" in q and is_num(q["pm25"], 0, 600):
                clim["pm25"] = int(round(float(q["pm25"])))
            if "sim_hour" in q:
                sh = q["sim_hour"]
                if sh is None:
                    clim["sim_hour"] = None
                    dt = datetime.now()
                    h_eff = dt.hour + dt.minute / 60.0
                elif is_num(sh, 0, 24):
                    h_eff = float(sh) % 24.0
                    clim["sim_hour"] = round(h_eff, 2)
                else:
                    raise Problem("小时需在 0–24 之间。")
                clim["time_of_day"] = hour_to_tod(h_eff)
                if "lux" not in q:
                    clim["lux"] = compute_solar_lux(h_eff, str(clim.get("weather", "晴")))
            elif "time_of_day" in q and q["time_of_day"] in ("morning", "day", "dusk", "night"):
                tod = q["time_of_day"]
                clim["time_of_day"] = tod
                tod_h = {"morning": 7.0, "day": 13.0, "dusk": 18.2, "night": 22.5}[tod]
                clim["sim_hour"] = tod_h
                if "lux" not in q:
                    clim["lux"] = compute_solar_lux(tod_h, str(clim.get("weather", "晴")))
            if "lux" in q:
                if not is_num(q["lux"], 0, 2000):
                    raise Problem("环境照度需在 0–2000 lx 之间。")
                clim["lux"] = int(round(float(q["lux"])))
            if "stale_sim" in q:
                clim["stale_sim"] = bool(q["stale_sim"])
            if not clim.get("stale_sim"):
                clim["updated_ts"] = now

            if m["mode"] in ("home", "sleep") or q.get("humidity", 0) > 75:
                notes.append(self.evaluate_climate(key, m, record=True))
            app_note = self.evaluate_environmental_appliances(key, m, prev_hour=prev_hour)
            if app_note:
                notes.append(app_note)

        if "delay" in body:
            if not is_num(body["delay"], 1, 120):
                raise Problem("无人关灯延时需在 1–120 秒之间。")
            m["delay"] = int(body["delay"])
            m["due"] = {}

        if "override_ttl" in body and is_num(body["override_ttl"], 3, 600):
            m["override_ttl"] = int(body["override_ttl"])

        lux_note = self.evaluate_ambient_and_occupancy(key, m, now=now)
        if lux_note:
            notes.append(lux_note)
        if notes:
            m["last_explanation"] = notes[-1]
        self.repo.write_model(key, m)
        return m

    @staticmethod
    def _on_room_vacated(m: dict, rid: str) -> None:
        """Zero-Fallback hook: leaving a room must NEVER silently clear MANUAL device ownership."""
        return None

    def _cancel_due_and_restore(self, m: dict, rid: str, key: str | None = None) -> None:
        """Cancel any pending vacancy timer and bounce back from pre-dim grace brightness if needed."""
        due_entry = m.get("due", {}).pop(rid, None)
        if isinstance(due_entry, dict) and due_entry.get("stage") == "grace":
            for lp_id, sv_lvl in (due_entry.get("saved_levels") or {}).items():
                lp_obj = next((x for x in m["plan"]["items"] if x["id"] == lp_id), None)
                if lp_obj and lp_obj.get("power") and lp_obj["type"] == "lamp":
                    if key:
                        self.control.apply_state_internal(key, m, lp_obj, "level", sv_lvl, "人员仍在场恢复原亮度", source="sensor")
                    else:
                        lp_obj["level"] = sv_lvl

    def evaluate_ambient_and_occupancy(self, key: str, m: dict, now: float | None = None) -> str | None:
        """Evaluate event-driven mixed-initiative occupancy, vacancy, & grace pre-dimming lighting."""
        now = now if now is not None else time.time()
        types = self.control.device_layer.get_types()
        clim = m.get("climate", {})
        total_lux = float(clim.get("lux", 110))
        dev_ovs = m.setdefault("device_overrides", {})

        # Estimate true natural ambient lux by deducting active artificial lamp gain!
        lamp_gain = sum(
            types.get(it.get("type"), {}).get("lumens_gain", 0) * (float(it.get("level", 100)) / 100.0)
            for it in m["plan"]["items"] if it.get("power")
        )
        natural_lux = max(0.0, total_lux - lamp_gain * 0.45)
        is_sleep_mode = (m.get("mode") == "sleep")
        any_member_sleeping = any(
            mb.get("presence") == "home" and mb.get("sleeping")
            for mb in (m.get("members") or [])
        )
        rules = self.repo.read_automations(key)
        sleep_corr_rule = next((r for r in rules if r["id"] == "auto_sleep_corridor"), None)
        sleep_corr_enabled = True if sleep_corr_rule is None else bool(sleep_corr_rule.get("enabled", True))
        corridor_lvl = int(next((a["value"] for a in (sleep_corr_rule or {}).get("actions", []) if a.get("capability") == "level"), 15))
        corridor_ct = next((a["value"] for a in (sleep_corr_rule or {}).get("actions", []) if a.get("capability") == "color_temp"), "暖白")
        occ_rules = [r for r in rules if r.get("enabled", True) and r.get("id") != "auto_sleep_corridor" and (r.get("trigger") or {}).get("kind") == "occupancy"]
        edges = m.setdefault("rule_edges", {})
        cur_hour = self._current_hour(clim)
        note = None

        rooms = m["plan"]["rooms"]
        for r in rooms:
            rid = r["id"]
            default_aut = "occupancy" if rid in ("entry", "hall", "bath", "bath2") else "vacancy"
            autonomy = r.get("autonomy", default_aut)  # 'occupancy' | 'vacancy' | 'manual'

            # Pure manual room or room-wide pinned lock skips sensor automation
            if autonomy == "manual" or m.get("overrides", {}).get(rid, 0) > now + 7200:
                m["due"].pop(rid, None)
                continue
            if m.get("overrides", {}).get(rid, 0) <= now:
                m["overrides"].pop(rid, None)

            # P2: Sleep DND Lock room pauses automatic occupancy turn-on while whole house OR any member sleeps
            if r.get("sleep") and (is_sleep_mode or any_member_sleeping):
                m["due"].pop(rid, None)
                continue

            lamps = [
                o for o in m["plan"]["items"]
                if o["type"] in ("lamp", "switch") and (room_for_item(m["plan"], o) or {}).get("id") == rid
            ]

            occ = bool(m["occupied"].get(rid))

            # Evaluate custom occupancy-triggered automation rules (rising-edge guarded)
            for orule in occ_rules:
                trig = orule.get("trigger") or {}
                tr_room = trig.get("room", "corridor")
                room_match = (tr_room == "any") or (tr_room == "corridor" and rid in ("entry", "hall")) or (tr_room == rid)
                ek = f"{orule['id']}:{rid}"
                matched = room_match and (occ == (trig.get("state") == "occupied"))
                prev_e = bool(edges.get(ek, False))
                edges[ek] = matched
                if matched and not prev_e:
                    if self._conditions_match(m, orule.get("conditions") or [], cur_hour, orule.get("condition_logic", "all")):
                        msg = self._apply_rule_target(key, m, orule, types, room_filter_id=rid)
                    elif orule.get("else_actions"):
                        msg = self._apply_rule_target(key, m, {**orule, "actions": orule["else_actions"]}, types, room_filter_id=rid)
                    else:
                        msg = None
                    if msg:
                        note = msg

            if not lamps:
                continue

            if occ:
                # Resident present: cancel any vacancy timer & restore pre-dimmed grace lights immediately!
                self._cancel_due_and_restore(m, rid, key=key)

                # Corridor turns into soft nightlight whenever whole-home sleep OR any family member is sleeping!
                night_corridor = (rid in ("entry", "hall")) and (is_sleep_mode or any_member_sleeping)
                if night_corridor and not sleep_corr_enabled:
                    continue

                # Occupancy Auto-On ONLY runs if room autonomy == 'occupancy' (not 'vacancy'!)
                if autonomy == "occupancy" and (night_corridor or is_sleep_mode or natural_lux < 120.0):
                    target_lvl = corridor_lvl if (night_corridor or is_sleep_mode) else 75
                    for o in lamps:
                        # Zero-Fallback Manual-First: never touch any lamp in MANUAL ownership
                        if dev_ovs.get(o["id"]):
                            continue
                        if not o.get("power"):
                            self.control.apply_state_internal(
                                key, m, o, "power", True,
                                f"{'起夜走廊夜灯' if (night_corridor or is_sleep_mode) else f'低底光({natural_lux:.0f}lx<120lx)补光'}",
                                source="sensor"
                            )
                            if o["type"] == "lamp":
                                self.control.apply_state_internal(key, m, o, "level", target_lvl, "自适应亮度", source="sensor")
                                if (night_corridor or is_sleep_mode) and corridor_ct:
                                    self.control.apply_state_internal(key, m, o, "color_temp", corridor_ct, "起夜柔和色温", source="sensor")
                            note = f"{r['name']}有人且光线偏暗，已开灯（{target_lvl}%）"
                elif autonomy == "occupancy" and not is_sleep_mode and natural_lux > 260.0:
                    for o in lamps:
                        # Zero-Fallback Manual-First: never turn off any MANUAL lamp on daylight rise
                        if dev_ovs.get(o["id"]):
                            continue
                        if o.get("power"):
                            self.control.apply_state_internal(key, m, o, "power", False, f"光线充足({natural_lux:.0f}lx)自动关灯", source="sensor")
                            note = f"{r['name']}光线充足，已自动关灯"
            else:
                # Room Vacant (`occupied == False`):
                # Filter lamps eligible for Vacancy Auto-Off (exclude ALL MANUAL devices — zero fallback!)
                eligible_on = [
                    o for o in lamps
                    if o.get("power")
                    and not dev_ovs.get(o["id"])
                ]
                if eligible_on:
                    d_sec = float(m.get("delay", 6))
                    grace_win = min(2.5, d_sec * 0.45) if d_sec >= 4.0 else 0.0
                    due_entry = m["due"].get(rid)
                    if not isinstance(due_entry, dict):
                        exp_ts = float(due_entry) if isinstance(due_entry, (int, float)) else (now + d_sec)
                        due_entry = {
                            "exp": exp_ts,
                            "grace_ts": exp_ts - grace_win,
                            "stage": "wait",
                            "saved_levels": {o["id"]: int(o.get("level", 75)) for o in eligible_on if o["type"] == "lamp"},
                        }
                        m["due"][rid] = due_entry

                    if now >= due_entry["exp"]:
                        # Final Auto-Off + Restore pre-grace level while OFF so next turn-on isn't stuck dim!
                        saved_lvls = due_entry.get("saved_levels") or {}
                        for o in eligible_on:
                            self.control.apply_state_internal(key, m, o, "power", False, f"无人持续 {int(d_sec)}s 缓灭关灯", source="sensor")
                            if o["id"] in saved_lvls and o["type"] == "lamp":
                                o["level"] = saved_lvls[o["id"]]
                        m["due"].pop(rid, None)
                        note = f"{r['name']}无人，已自动关灯"
                    elif grace_win > 0 and due_entry["stage"] == "wait" and now >= due_entry["grace_ts"]:
                        # Two-stage Soft Grace Pre-Dimming Warning!
                        due_entry["stage"] = "grace"
                        for o in eligible_on:
                            if o["type"] == "lamp":
                                cur_lvl = int(due_entry["saved_levels"].get(o["id"], o.get("level", 75)))
                                dim_lvl = max(18, int(round(cur_lvl * 0.35)))
                                if cur_lvl > dim_lvl:
                                    self.control.apply_state_internal(key, m, o, "level", dim_lvl, "离场预暗缓冲提示", source="sensor")
                        note = f"{r['name']}无人，即将关灯"
                else:
                    m["due"].pop(rid, None)

        live_ids = {r["id"] for r in rooms}
        for field in ("due", "overrides"):
            m[field] = {k: v for k, v in m[field].items() if k in live_ids}
        return note

    def run_home_inspection(self, key: str, m: dict, force: bool = False) -> dict | None:
        """Periodic or on-demand inspection flagging idle running ACs/lights in unoccupied rooms."""
        now = time.time()
        m["last_inspect_ts"] = now
        occ = m.get("occupied") or {}
        findings: list[str] = []
        fix_actions: list[dict] = []

        for it in m["plan"]["items"]:
            rm = room_for_item(m["plan"], it)
            if not rm or rm.get("restricted"):
                continue
            rid = rm["id"]
            if it["type"] == "ac" and it.get("power") and not occ.get(rid):
                findings.append(f"{rm['name']}无人但空调仍在 {it.get('target', 26)}°C 运行")
                fix_actions.append({"deviceId": it["id"], "capability": "power", "value": False})
            elif it["type"] in ("lamp", "switch") and it.get("power") and not occ.get(rid) and m.get("mode") == "away":
                findings.append(f"{rm['name']}离家后仍有灯光开启")
                fix_actions.append({"deviceId": it["id"], "capability": "power", "value": False})

        if not findings:
            m["inspection_alert"] = None
            if force:
                self.repo.write_model(key, m)
            return None

        alert = {
            "id": f"ins_{int(now) % 100000}",
            "summary": "；".join(findings[:2]),
            "actions": fix_actions,
            "ts": now,
        }
        m["inspection_alert"] = alert
        if force:
            self.repo.record_event(key, None, "ok", f"定时巡检提醒：{alert['summary']}", source="strategy")
            self.repo.write_model(key, m)
        return alert

    def apply_inspection(self, key: str, m: dict, role: str) -> dict:
        self.control.check_edit_permission(role)
        alert = m.get("inspection_alert")
        m["inspection_alert"] = None
        if not alert or not alert.get("actions"):
            self.repo.write_model(key, m)
            return {"applied": 0}
        res = self.control.execute_action_batch(key, m, alert["actions"], role, source="strategy", reason="一键处理巡检提醒")
        self.repo.write_model(key, m)
        return {"applied": len(res)}

    def _simulate_indoor_sensors(self, m: dict, now: float) -> bool:
        """Simulate closed-loop indoor temp, humidity & PM2.5 responses from running HVAC/purifiers/humidifiers."""
        clim = m.get("climate")
        if not isinstance(clim, dict) or clim.get("stale_sim"):
            return False
        changed = False
        if now - float(clim.get("updated_ts", 0)) >= 60.0:
            clim["updated_ts"] = now
            changed = True
        if now - float(clim.get("sim_ts", 0)) < 3.0:
            return changed

        clim["sim_ts"] = now
        items = m.get("plan", {}).get("items", [])
        outdoor = float(clim.get("outdoor", 24.0))
        indoor = float(clim.get("indoor", 24.0))
        humidity = int(round(float(clim.get("humidity", 55))))
        pm25 = int(round(float(clim.get("pm25", 35))))

        hvac_targets = []
        dehum_targets = []
        hum_targets = []
        purifier_rate = 0
        cooling_dehum = False
        for it in items:
            if not it.get("power"):
                continue
            t = it.get("type")
            if t == "ac":
                mode = it.get("mode", "制冷")
                if mode in ("制冷", "制热", "除湿"):
                    hvac_targets.append(float(it.get("target", 25.0)))
                if mode in ("制冷", "除湿"):
                    cooling_dehum = True
            elif t == "floor_heat":
                hvac_targets.append(float(it.get("heat_temp", it.get("target", 22.0))))
            elif t == "dehumidifier":
                dehum_targets.append(float(it.get("target_rh", 50)))
            elif t == "humidifier":
                hum_targets.append(float(it.get("target_rh", 55)))
            elif t == "purifier":
                mode = it.get("mode", "自动")
                spd = int(it.get("fan_level", 2) or 2)
                purifier_rate = max(purifier_rate, 5 if mode == "强力" or spd >= 4 else (2 if mode == "睡眠" else 3))

        if hvac_targets:
            tgt_t = sum(hvac_targets) / len(hvac_targets)
            diff_t = tgt_t - indoor
            if abs(diff_t) > 0.08:
                step_t = max(-0.25, min(0.25, diff_t * 0.35))
                next_t = round(indoor + step_t, 1)
                if next_t != indoor:
                    clim["indoor"] = next_t
                    changed = True
        else:
            passive_t = max(14.0, min(30.0, outdoor * 0.45 + 13.5))
            diff_t = passive_t - indoor
            if abs(diff_t) >= 0.2:
                next_t = round(indoor + (0.1 if diff_t > 0 else -0.1), 1)
                if next_t != indoor:
                    clim["indoor"] = next_t
                    changed = True

        if dehum_targets:
            tgt_rh = min(dehum_targets)
            if humidity > tgt_rh:
                clim["humidity"] = max(25, int(round(tgt_rh)) if humidity - tgt_rh <= 1 else humidity - 1)
                changed = True
        elif hum_targets:
            tgt_rh = max(hum_targets)
            if humidity < tgt_rh:
                clim["humidity"] = min(90, int(round(tgt_rh)) if tgt_rh - humidity <= 1 else humidity + 1)
                changed = True
        elif cooling_dehum and humidity > 52:
            clim["humidity"] = max(45, humidity - 1)
            changed = True

        if purifier_rate and pm25 > 10:
            clim["pm25"] = max(10, pm25 - purifier_rate)
            changed = True

        return changed

    def tick_background(self) -> None:
        """Periodic timer checking delayed scene actions, physical sensors, grace pre-dimming & 3h inspection."""
        now = time.time()
        for key in self.repo.list_plan_keys():
            m = self.repo.read_model(key)
            changed = False
            if self._simulate_indoor_sensors(m, now):
                changed = True

            # Periodic 3-hour silent home inspection
            if now - float(m.get("last_inspect_ts", 0)) >= 3600 * 3:
                self.run_home_inspection(key, m, force=False)
                changed = True

            # Process delayed scene actions with supersession & DND revalidation
            dq = m.get("delayed_queue") or []
            if dq:
                remaining = []
                by_id = {it["id"]: it for it in m["plan"]["items"]}
                dev_ovs = m.get("device_overrides", {})
                for job in dq:
                    if now >= float(job.get("run_at", 0)):
                        did = job.get("deviceId")
                        it = by_id.get(did)
                        created_at = float(job.get("created_at", 0))
                        ov = dev_ovs.get(did)
                        owner = (m.get("device_scene_owner") or {}).get(did)
                        superseded_by_scene = bool(owner and owner.get("scene_id") != job.get("scene_id") and float(owner.get("ts", 0)) > created_at)
                        superseded = superseded_by_scene or bool(ov and float(ov.get("ts", 0)) > created_at)
                        rm = room_for_item(m["plan"], it) if it else None
                        dnd_blocked = bool(
                            not job.get("ignore_sleep") and rm and (
                                (rm.get("sleep") and rm.get("zone") == "rest")
                                or m.get("overrides", {}).get(rm["id"], 0) > now + 7200
                            )
                        )
                        if it and not superseded and not dnd_blocked:
                            self.control.apply_state_internal(
                                key, m, it, job["capability"], job["value"],
                                job.get("reason", "延时场景动作"), source="scene"
                            )
                        changed = True
                    else:
                        remaining.append(job)
                if changed:
                    m["delayed_queue"] = remaining

            # Real-time clock edge check for timed automation rules
            if m.get("climate", {}).get("sim_hour") is None:
                prev_h = m.get("last_eval_hour")
                cur_h = self._current_hour(m.get("climate", {}))
                if prev_h is None or abs(cur_h - float(prev_h)) >= 0.01:
                    t_note = self.evaluate_environmental_appliances(key, m, prev_hour=prev_h)
                    if t_note:
                        m["last_explanation"] = t_note
                    changed = True

            needs_eval = False
            for d_val in m.get("due", {}).values():
                if isinstance(d_val, dict):
                    if now >= d_val["exp"] or (d_val.get("stage") == "wait" and now >= d_val.get("grace_ts", d_val["exp"])):
                        needs_eval = True
                elif float(d_val) <= now:
                    needs_eval = True
            if any(exp <= now for exp in m.get("overrides", {}).values()):
                needs_eval = True
            if needs_eval:
                note = self.evaluate_ambient_and_occupancy(key, m, now=now)
                if note:
                    m["last_explanation"] = note
                changed = True
            if changed:
                self.repo.write_model(key, m)
