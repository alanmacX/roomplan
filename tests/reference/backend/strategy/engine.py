"""Layer 2A facade: one stable API for the domain modules."""
from __future__ import annotations

import time
from datetime import datetime
from backend.common import SEASONS, Problem, is_num, room_for_item
from backend.control.service import ControlLayerService
from backend.data.repository import IHomeRepository
from backend.strategy.weather import compute_solar_lux, hour_to_tod
from backend.strategy.scenes import SceneLifecycle
from backend.strategy.household import HouseholdPolicy
from backend.strategy.automation import AutomationRules
from backend.strategy.climate import ClimatePolicy
from backend.strategy.occupancy import OccupancyPolicy
from backend.strategy.scheduler import ScheduledTasks


PINNED_UNTIL = 9_999_999_999.0


class StrategyEngine(SceneLifecycle, HouseholdPolicy, AutomationRules, ClimatePolicy, OccupancyPolicy, ScheduledTasks):
    def __init__(self, repo: IHomeRepository, control: ControlLayerService):
        self.repo = repo
        self.control = control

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
                    clim["sim_hour"] = h_eff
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
