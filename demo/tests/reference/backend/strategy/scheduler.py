from __future__ import annotations

import time
from backend.common import room_for_item


class ScheduledTasks:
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
        # A reminder is not authorization to turn off newly occupied or reassigned rooms.
        items = {it["id"]: it for it in m["plan"]["items"]}
        actions = []
        for action in alert["actions"]:
            did = action["deviceId"]
            item = items.get(did)
            if not item or not item.get("power") or m.get("device_overrides", {}).get(did, {}).get("ts", 0) > alert.get("ts", 0):
                continue
            room = room_for_item(m["plan"], item)
            if not room or m.get("occupied", {}).get(room["id"]):
                continue
            if item["type"] != "ac" and m.get("mode") != "away":
                continue
            actions.append(action)
        res = self.control.execute_action_batch(key, m, actions, role, source="strategy", reason="一键处理巡检提醒")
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
            self.tick_plan(key, now)

    def tick_plan(self, key: str, now: float) -> None:
        m = self.repo.read_model(key)
        sensor_change = self._simulate_indoor_sensors(m, now)
        changed = sensor_change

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

        # A sensor reading can cross a threshold even when simulated time is paused.
        climate = m.get("climate", {})
        prev_h = m.get("last_eval_hour")
        cur_h = self._current_hour(climate)
        clock_changed = climate.get("sim_hour") is None and (prev_h is None or cur_h != prev_h)
        if sensor_change or clock_changed:
            t_note = self.evaluate_environmental_appliances(key, m, prev_hour=prev_h if clock_changed else cur_h)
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
