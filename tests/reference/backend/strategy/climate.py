from __future__ import annotations

import time
from datetime import datetime
from backend.common import room_for_item
from backend.strategy.weather import compute_solar_lux, fetch_live_weather, hour_to_tod


def comfort_target(season, value):
    lo, hi = {"冬": (18, 22), "夏": (24, 28)}.get(season, (18, 28))
    return max(lo, min(hi, float(value)))


class ClimatePolicy:
    @staticmethod
    def _is_ac_overridden(m: dict, ac: dict, rid: str, now: float) -> bool:
        if m.get("overrides", {}).get(rid, 0) > now:
            return True
        return bool(m.get("device_overrides", {}).get(ac["id"]))

    def sync_live_weather(self, key: str, m: dict, city: str = "上海", *, reading=None) -> dict:
        """Fetch real outdoor weather & PM2.5, update season/indoor baseline, and run environmental rules."""
        clim = m["climate"]
        prev_hour = self._current_hour(clim)
        was_live = bool(clim.get("weather_live"))
        w = reading if reading is not None else fetch_live_weather(city=city)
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
            room_target = max(lo, min(hi, room_target))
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
