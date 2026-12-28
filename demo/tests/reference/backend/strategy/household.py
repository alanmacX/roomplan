from __future__ import annotations

import time
from backend.strategy.climate import comfort_target
from backend.common import Problem, good_id, good_name, room_for_item
from backend.data.repository import default_members_for_plan, normalize_member_profile


class HouseholdPolicy:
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

    def set_active_member(self, key: str, m: dict, member_id: str, role: str = "admin", *, persist=True) -> dict:
        if role == "guest":
            raise Problem("访客模式不可切换家庭成员身份。", 403)
        members = list(m.get("members") or [])
        mb = next((x for x in members if x["id"] == member_id or x["name"] == member_id), None)
        if not mb:
            raise Problem("找不到要切换的家庭成员。", 404)
        if persist:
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
                self.control.apply_state_internal(key, m, it, "target", comfort_target(season, mb.get("sleep_temp", 26.0)), f"{mb['name']}睡眠温度", source="scene")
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
        target_t = round(comfort_target(season, weighted_t / total_w) * 2) / 2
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
        matching = [r for r in self.repo.read_automations(key) if r.get("enabled", True)
                    and r["trigger"].get("kind") == "member_event" and r["trigger"].get("event") == event]
        auto_notes = self._dispatch_rules(key, m, matching, cur_hour, mb.get("focus_room_id") or mb.get("bedroom_id"))
        if auto_notes:
            expl = f"{expl}；{'；'.join(auto_notes)}"
        m["last_explanation"] = expl
        self.repo.record_event(key, None, "ok", expl, source="scene")
        self.repo.write_model(key, m)
        return {"member": mb, "house_action": house_action, "explanation": expl}
