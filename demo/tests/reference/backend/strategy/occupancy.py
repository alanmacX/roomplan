from __future__ import annotations

import time
from backend.common import room_for_item


class OccupancyPolicy:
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

    def _presence_events(self, key, m, hour, types, blocked):
        """Only dispatch transitions, but reserve explicit power targets while held."""
        edges = m.setdefault("rule_edges", {})
        pending, reserved = [], set()
        for rule in self.repo.read_automations(key):
            trig = rule.get("trigger") or {}
            if not rule.get("enabled", True) or trig.get("kind") != "occupancy":
                continue
            zone = trig.get("room", "corridor")
            active, rising = [], []
            for room in m["plan"]["rooms"]:
                rid = room["id"]
                if zone not in ("any", rid) and not (zone == "corridor" and rid in ("entry", "hall")):
                    continue
                edge = f"{rule['id']}:{rid}"
                present = m["occupied"].get(rid)
                matched = rid not in blocked and present is not None and bool(present) == (trig.get("state") == "occupied")
                if matched:
                    active.append(rid)
                    if not edges.get(edge):
                        rising.append(rid)
                edges[edge] = matched
            if rising:
                pending.append({**rule, "_event_room": rising[0]})
            if not active or rule["action_type"] == "scene":
                continue
            ok = self._conditions_match(m, rule.get("conditions", []), hour, rule.get("condition_logic", "all"))
            actions = rule.get("actions" if ok else "else_actions", [])
            reserved.update(i.device["id"] for i in self._candidates(m, rule, types, actions) if i.capability == "power")
        return pending, reserved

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
        rooms = m["plan"]["rooms"]
        cur_hour = self._current_hour(clim)
        blocked = {r["id"] for r in rooms if r.get("autonomy") == "manual"
                   or m["overrides"].get(r["id"], 0) > now + 7200
                   or (r.get("sleep") and (is_sleep_mode or any_member_sleeping))}
        pending, reserved = self._presence_events(key, m, cur_hour, types, blocked)
        lamps_by_room = {}
        for item in m["plan"]["items"]:
            if item["type"] in ("lamp", "switch"):
                room = room_for_item(m["plan"], item) or {}
                lamps_by_room.setdefault(room.get("id"), []).append(item)

        note = None
        for r in rooms:
            rid = r["id"]
            default_aut = "occupancy" if rid in ("entry", "hall", "bath", "bath2") else "vacancy"
            autonomy = r.get("autonomy", default_aut)
            if m["overrides"].get(rid, 0) <= now:
                m["overrides"].pop(rid, None)
            if rid in blocked:
                m["due"].pop(rid, None)
                continue
            lamps = lamps_by_room.get(rid, [])
            occ = bool(m["occupied"].get(rid))
            if not lamps:
                continue

            if occ:
                # Resident present: cancel any vacancy timer & restore pre-dimmed grace lights immediately!
                self._cancel_due_and_restore(m, rid, key=key)
                lamps = [lamp for lamp in lamps if lamp["id"] not in reserved]

                # Corridor turns into soft nightlight whenever whole-home sleep OR any family member is sleeping!
                night_corridor = (rid in ("entry", "hall")) and (is_sleep_mode or any_member_sleeping)
                if night_corridor:
                    continue

                # Occupancy Auto-On ONLY runs if room autonomy == 'occupancy' (not 'vacancy'!)
                if autonomy == "occupancy" and (is_sleep_mode or natural_lux < 120.0):
                    target_lvl = 15 if is_sleep_mode else 75
                    for o in lamps:
                        # Zero-Fallback Manual-First: never touch any lamp in MANUAL ownership
                        if dev_ovs.get(o["id"]):
                            continue
                        if not o.get("power"):
                            self.control.apply_state_internal(
                                key, m, o, "power", True,
                                f"{'起夜走廊夜灯' if is_sleep_mode else f'低底光({natural_lux:.0f}lx<120lx)补光'}",
                                source="sensor"
                            )
                            if o["type"] == "lamp":
                                self.control.apply_state_internal(key, m, o, "level", target_lvl, "自适应亮度", source="sensor")
                                if is_sleep_mode:
                                    self.control.apply_state_internal(key, m, o, "color_temp", "暖白", "起夜柔和色温", source="sensor")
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

        # Apply explicit rules after fallback lighting and grace restoration, not
        # before: the room scan order must not immediately undo a user's rule.
        if pending:
            notes = self._dispatch_rules(key, m, pending, cur_hour)
            if notes:
                note = "；".join(notes)

        live_ids = {r["id"] for r in rooms}
        for field in ("due", "overrides"):
            m[field] = {k: v for k, v in m[field].items() if k in live_ids}
        return note
