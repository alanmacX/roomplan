from __future__ import annotations

import copy
import time
from backend.strategy.rule_schema import RULE_SCHEMA
from backend.common import Problem, good_id, good_name, room_for_item
from backend.data.repository import DEFAULT_SCENES, build_default_builtin_scene


class SceneLifecycle:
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

        valid_scopes = RULE_SCHEMA["scopes"]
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
        model = self.repo.read_model(key)
        if scene_id in model.get("active_activities", {}):
            self.exit_activity(key, model, scene_id, role)
        model["delayed_queue"] = [job for job in model.get("delayed_queue", []) if job.get("scene_id") != scene_id]
        for rule in self.repo.read_automations(key):
            if rule.get("scene_id") == scene_id:
                rule.update(enabled=False, scene_id=None)
                self.repo.save_automation(key, rule["id"], rule)
        for member in model.get("members", []):
            member["favorite_scenes"] = [x for x in member.get("favorite_scenes", []) if x != scene_id]
        self.repo.write_model(key, model)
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
                if g_role != "all" and not self.control.device_layer.supports_actions(tspec, g_caps):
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

    def trigger_scene(self, key: str, m: dict, mode: str, role: str = "admin",
                      active_room: str | None = None, preview: bool = False,
                      draft: dict | None = None, actor_id: str | None = None,
                      force_whole_home: bool = False) -> dict:
        self.control.check_edit_permission(role)
        scenes = self.repo.read_scenes(key)
        if mode != "normal" and mode not in scenes and not (preview and isinstance(draft, dict)):
            raise Problem(f"未知的场景模式：{mode}", 400)

        if preview:
            m = copy.deepcopy(m)
            m["_preview"] = True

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
        if is_activity and not preview and mode in m.get("active_activities", {}):
            # An activation owns the original snapshot and timers until exit.
            return {"mode": m["mode"], "explanation": m.get("last_explanation", ""), "skipped": []}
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
            if preview:
                m.pop("_preview", None)
                return {"mode": mode, "explanation": expl, "skipped": [], "sim_model": m}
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
            clim_expl = self.evaluate_climate(key, m, record=not preview, skip_sleep_locked=True) if scene_cfg.get("enable_climate", True) else ""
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
            clim_expl = self.evaluate_climate(key, m, record=not preview) if scene_cfg.get("enable_climate", False) else ""
            expl = f"已{'预览' if preview else '开启'}「{scene_cfg.get('name', '离家')}」，警戒已开。{clim_expl}".strip()

        elif mode == "home":
            if not scene_cfg.get("global_actions") and not preview:
                m["security"] = "disarmed"
            for r in m["plan"]["rooms"]:
                if ((r.get("sleep") and r.get("zone") == "rest") or m.get("overrides", {}).get(r["id"], 0) > now + 7200) and r["name"] not in skipped_rooms:
                    skipped_rooms.append(r["name"])
            executed_count += self._apply_scene_actions(key, m, scene_cfg, now, preview, kept_dev_ovs, skipped_rooms, ignore_sleep=False, scene_id=mode, actor_id=actor_id)
            clim_expl = self.evaluate_climate(key, m, record=not preview, skip_sleep_locked=True) if scene_cfg.get("enable_climate", True) else ""
            skip_note = f"（已跳过：{'、'.join(skipped_rooms)}）" if skipped_rooms else ""
            expl = f"已{'预览' if preview else '开启'}「{scene_cfg.get('name', '回家')}」{skip_note}。{clim_expl}".strip()

        elif mode == "sleep":
            if not scene_cfg.get("global_actions") and not preview:
                m["security"] = "night"
            executed_count += self._apply_scene_actions(key, m, scene_cfg, now, preview, kept_dev_ovs, skipped_rooms, ignore_sleep=True, scene_id=mode, actor_id=actor_id)
            clim_expl = self.evaluate_climate(key, m, record=not preview, skip_sleep_locked=False) if scene_cfg.get("enable_climate", True) else ""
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

                if is_activity and not preview and act["capability"] in item:
                    cap = act["capability"]
                    pre_snap.setdefault(did, {}).setdefault(cap, item[cap])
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

            clim_expl = self.evaluate_climate(key, m, record=not preview) if scene_cfg.get("enable_climate") else ""
            skip_note = f"（已跳过：{'、'.join(skipped_rooms)}）" if skipped_rooms else ""
            delay_note = f"，另有 {delayed_cnt} 项将在延时后执行" if delayed_cnt else ""
            expl = f"已{'预览' if preview else '开启'}「{scene_cfg['name']}」{skip_note}{delay_note}。{clim_expl}".strip()

        if not preview:
            m["last_explanation"] = expl
            self.repo.record_event(key, None, "ok", expl, source="scene")
            self.repo.write_model(key, m)
            return {"mode": m.get("mode", mode), "explanation": expl, "skipped": skipped_rooms}
        m["last_explanation"] = expl
        m.pop("_preview", None)
        return {"mode": m.get("mode", mode), "explanation": expl, "skipped": skipped_rooms, "sim_model": m}
