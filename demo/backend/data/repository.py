"""Layer 5: Data Layer (Repository interfaces & SQLite WAL implementation).

Strictly handles persistence, transactions, schema initialization, and queries.
Contains ZERO business strategy or device protocol rules.
"""
from __future__ import annotations

import json
from pathlib import Path
import re
import sqlite3
import threading
import time
from datetime import datetime
from typing import Protocol

from backend.common import Problem, packed

ACTOR_TTL_SEC = 3600.0
_ALT_ACTOR_NOTE_RE = re.compile(r"（与[^）]+刚刚调整交替）")


def _apply_actor_privacy(actor: str | None, message: str, ts: float, now: float) -> tuple[str | None, str, bool, int]:
    """Keep actor attribution within 1 hour, then redact actor from both metadata and message."""
    clean_actor = str(actor).strip() if actor else None
    age = max(0.0, float(now) - float(ts))
    if not clean_actor:
        if age > ACTOR_TTL_SEC:
            return None, _ALT_ACTOR_NOTE_RE.sub("", message).strip(), False, 0
        return None, message, False, 0
    if age <= ACTOR_TTL_SEC:
        rem = max(1, int(ACTOR_TTL_SEC - age))
        return clean_actor, message, False, rem
    redacted_msg = message
    prefix = f"{clean_actor} · "
    if redacted_msg.startswith(prefix):
        redacted_msg = redacted_msg[len(prefix):]
    redacted_msg = _ALT_ACTOR_NOTE_RE.sub("", redacted_msg).strip()
    return None, redacted_msg, True, 0


class IHomeRepository(Protocol):
    def list_plan_keys(self) -> list[str]: ...
    def read_model(self, key: str) -> dict: ...
    def write_model(self, key: str, model: dict) -> None: ...
    def read_types(self) -> dict[str, dict]: ...
    def save_type(self, code: str, spec: dict) -> None: ...
    def read_scenes(self, key: str) -> dict[str, dict]: ...
    def save_scene(self, key: str, scene_id: str, spec: dict) -> None: ...
    def delete_scene(self, key: str, scene_id: str) -> None: ...
    def read_automations(self, key: str) -> list[dict]: ...
    def save_automation(self, key: str, rule_id: str, spec: dict) -> None: ...
    def delete_automation(self, key: str, rule_id: str) -> None: ...
    def reset_automations(self, key: str) -> list[dict]: ...
    def record_event(self, key: str, device_id: str | None, status: str,
                     message: str, state: dict | None = None, source: str = "system",
                     actor: str | None = None) -> None: ...
    def query_events(self, key: str, device_id: str | None = None, limit: int = 35,
                     allowed_devices: list[str] | None = None, now: float | None = None) -> list[dict]: ...
    def query_events_sql(self, key: str, sql: str, allowed_devices: list[str] | None = None,
                         max_rows: int = 20, now: float | None = None) -> list[dict]: ...


def _build_multigen_apartment() -> dict:
    """120m² Multi-generational 3-bedroom spatial zone floorplan (upgraded from narrow two-room demo)."""
    def rect(x: float, y: float, w: float, h: float) -> list[list[float]]:
        return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]

    def seg(a: list[float], b: list[float]) -> dict:
        return {"a": a, "b": b}

    return {
        "key": "apartment",
        "title": "多代际同住 · 三室两厅分域户型 (120㎡)",
        "outline": rect(0, 0, 1180, 720),
        "rooms": [
            {"id": "entry", "name": "玄关走廊", "zone": "public", "sleep": False, "p": rect(0, 0, 250, 290), "tag": [125, 72]},
            {"id": "living", "name": "客厅餐厅", "zone": "public", "sleep": False, "p": rect(250, 0, 480, 720), "tag": [490, 98]},
            {"id": "elder", "name": "长辈次卧", "zone": "rest", "sleep": True, "p": rect(0, 290, 250, 430), "tag": [125, 340]},
            {"id": "master", "name": "主卧", "zone": "rest", "sleep": True, "p": rect(730, 0, 450, 340), "tag": [955, 94]},
            {"id": "study", "name": "书房", "zone": "work", "sleep": False, "p": rect(730, 340, 450, 195), "tag": [955, 378]},
            {"id": "bath", "name": "公共卫浴", "zone": "public", "sleep": False, "p": rect(730, 535, 450, 185), "tag": [955, 578]},
        ],
        "walls": [
            seg([0, 0], [1180, 0]), seg([1180, 0], [1180, 720]),
            seg([1180, 720], [0, 720]), seg([0, 720], [0, 190]), seg([0, 90], [0, 0]),
            # Entry / Elder divider
            seg([0, 290], [250, 290]),
            # Left column to Living wall (with doors to entry & elder)
            seg([250, 0], [250, 130]), seg([250, 220], [250, 350]), seg([250, 440], [250, 720]),
            # Right column to Living wall (with doors to master, study, bath)
            seg([730, 0], [730, 190]), seg([730, 280], [730, 390]),
            seg([730, 475], [730, 580]), seg([730, 665], [730, 720]),
            # Horizontal dividers on right
            seg([730, 340], [1180, 340]),
            seg([730, 535], [1180, 535]),
        ],
        "doors": [
            seg([0, 90], [0, 190]),
            seg([250, 130], [250, 220]),
            seg([250, 350], [250, 440]),
            seg([730, 190], [730, 280]),
            seg([730, 390], [730, 475]),
            seg([730, 580], [730, 665]),
        ],
        "windows": [
            seg([340, 0], [640, 0]),
            seg([840, 0], [1090, 0]),
            seg([40, 720], [200, 720]),
            seg([1180, 380], [1180, 495]),
        ],
        "items": [
            {"id": "entry-lamp", "type": "lamp", "name": "玄关伴行灯", "x": 122, "y": 152, "w": 36, "h": 36, "angle": 0, "power": False, "level": 40, "color_temp": "暖白"},
            {"id": "living-lamp", "type": "lamp", "name": "客厅主灯", "x": 495, "y": 215, "w": 42, "h": 42, "angle": 0, "power": True, "level": 80, "color_temp": "自然光"},
            {"id": "living-ac", "type": "ac", "name": "客厅空调", "x": 490, "y": 42, "w": 76, "h": 28, "angle": 0, "power": True, "mode": "制冷", "target": 26, "fan_speed": "自动"},
            {"id": "living-curtain", "type": "curtain", "name": "客厅阳台窗帘", "x": 490, "y": 14, "w": 150, "h": 18, "angle": 0, "position": 70},
            {"id": "elder-lamp", "type": "lamp", "name": "长辈房柔光灯", "x": 115, "y": 450, "w": 36, "h": 36, "angle": 0, "power": False, "level": 35, "color_temp": "暖白"},
            {"id": "elder-ac", "type": "ac", "name": "长辈房空调", "x": 120, "y": 692, "w": 72, "h": 28, "angle": 0, "power": False, "mode": "制冷", "target": 27, "fan_speed": "静音"},
            {"id": "master-lamp", "type": "lamp", "name": "主卧吸顶灯", "x": 960, "y": 170, "w": 38, "h": 38, "angle": 0, "power": False, "level": 60, "color_temp": "暖白"},
            {"id": "master-ac", "type": "ac", "name": "主卧空调", "x": 965, "y": 38, "w": 72, "h": 28, "angle": 0, "power": False, "mode": "制冷", "target": 26, "fan_speed": "静音"},
            {"id": "study-lamp", "type": "lamp", "name": "书房护眼灯", "x": 945, "y": 435, "w": 36, "h": 36, "angle": 0, "power": False, "level": 75, "color_temp": "冷白"},
            {"id": "study-ac", "type": "ac", "name": "书房空调", "x": 965, "y": 362, "w": 70, "h": 26, "angle": 0, "power": True, "mode": "制冷", "target": 22, "fan_speed": "静音"},
            {"id": "bath-lamp", "type": "switch", "name": "公卫镜前灯", "x": 965, "y": 635, "w": 34, "h": 34, "angle": 0, "power": False},
            {"id": "living-cam", "type": "camera", "name": "客厅摄像头", "x": 340, "y": 58, "w": 26, "h": 26, "angle": 0, "power": True, "mode": "实时看护", "pan": 0, "night_vision": "自动"},
            {"id": "entry-cam", "type": "camera", "name": "玄关摄像头", "x": 48, "y": 46, "w": 26, "h": 26, "angle": 0, "power": True, "mode": "移动侦测", "pan": 0, "night_vision": "自动"},
            {"id": "living-sensor", "type": "sensor", "name": "客厅四维传感器", "x": 310, "y": 110, "w": 28, "h": 28, "angle": 0},
            {"id": "study-sensor", "type": "sensor", "name": "书房环境传感器", "x": 815, "y": 495, "w": 28, "h": 28, "angle": 0},
            {"id": "sofa-main", "type": "sofa", "name": "转角沙发", "x": 490, "y": 355, "w": 185, "h": 68, "angle": 0},
            {"id": "dining-tbl", "type": "table", "name": "六人餐桌", "x": 490, "y": 565, "w": 135, "h": 76, "angle": 0},
            {"id": "elder-bed", "type": "bed", "name": "长辈双人床", "x": 122, "y": 565, "w": 135, "h": 165, "angle": 0},
            {"id": "master-bed", "type": "bed", "name": "主卧大床", "x": 1030, "y": 175, "w": 150, "h": 185, "angle": 0},
            {"id": "study-desk", "type": "desk", "name": "升降书桌", "x": 1035, "y": 438, "w": 120, "h": 56, "angle": 0},
        ],
    }


def _enrich_house_scan(house: dict) -> dict:
    """Add spatial zones and representative smart devices to the 11-room Apple RoomPlan scan."""
    zone_map = {
        "living": ("public", False),
        "dining": ("public", False),
        "kitchen": ("public", False),
        "hall": ("public", False),
        "entry": ("public", False),
        "bath": ("public", False),
        "bath2": ("public", False),
        "bed": ("rest", True),      # 主卧
        "bed2": ("rest", True),     # 长辈次卧
        "bed3": ("work", False),    # 书房/工作间
        "bed4": ("guest", False),   # 客房
    }
    name_map = {
        "living": "客厅", "dining": "餐厅", "kitchen": "厨房",
        "hall": "走廊一", "entry": "玄关走廊", "bed": "主卧",
        "bed2": "长辈次卧", "bed3": "书房", "bed4": "客房",
        "bath": "公共卫浴", "bath2": "次卫",
    }
    for r in house.get("rooms", []):
        z, slp = zone_map.get(r["id"], ("public", False))
        r["zone"] = z
        r["sleep"] = slp
        r["autonomy"] = "occupancy" if r["id"] in ("entry", "hall", "bath", "bath2") else "vacancy"
        if r["id"] in name_map:
            r["name"] = name_map[r["id"]]

    existing_ids = {o["id"] for o in house.get("items", [])}
    has_any_lamp = any(o.get("type") in ("lamp", "switch") for o in house.get("items", []))
    rename_lamps = {"卧室三灯": "书房灯", "卧室四灯": "客房灯", "过厅灯": "玄关灯", "卫生间一灯": "主卫灯", "卫生间二灯": "次卫灯"}
    lamp_seed_levels = {"living-lamp": 85, "bed-lamp": 45, "hall-lamp": 35, "entry-lamp": 40, "bed3-lamp": 75}
    for o in house.get("items", []):
        if o.get("name") in rename_lamps:
            o["name"] = rename_lamps[o["name"]]
        if o.get("type") == "lamp":
            o.setdefault("color_temp", "暖白")
            if o.get("id") in lamp_seed_levels:
                o["level"] = lamp_seed_levels[o["id"]]
            else:
                o.setdefault("level", 65)
        elif o.get("type") == "ac":
            o.setdefault("fan_speed", "自动")
            o.setdefault("mode", "制冷")
            o.setdefault("target", 26)

    from backend.common import point_in_poly, room_for_item
    ac_Labels = {"living": "客厅空调", "bed": "主卧空调", "bed2": "次卧空调", "bed3": "书房空调"}
    cam_seeds = {
        "living": ("scan-cam-living", "客厅摄像头", "实时看护"),
        "entry": ("scan-cam-entry", "玄关摄像头", "移动侦测"),
    }

    def _safe_interior_corner(room_obj: dict) -> tuple[float, float]:
        poly = room_obj.get("p") or []
        tx, ty = room_obj.get("tag", [0, 0])
        if len(poly) < 3:
            return round(tx, 2), round(ty, 2)
        best = None
        best_dist = -1.0
        for vx, vy in poly:
            for frac in (0.72, 0.58, 0.42):
                px = tx + (vx - tx) * frac
                py = ty + (vy - ty) * frac
                if point_in_poly(px, py, poly):
                    d = (px - tx) ** 2 + (py - ty) ** 2
                    if d > best_dist:
                        best_dist = d
                        best = (round(px, 2), round(py, 2))
                    break
        return best or (round(tx, 2), round(ty, 2))

    def _safe_room_point(room_obj: dict, dx: float, dy: float) -> tuple[float, float]:
        poly = room_obj.get("p") or []
        tx, ty = room_obj.get("tag", [0, 0])
        px, py = round(tx + dx, 2), round(ty + dy, 2)
        if len(poly) < 3 or point_in_poly(px, py, poly):
            return px, py
        for scale in (0.6, 0.35):
            cx, cy = round(tx + dx * scale, 2), round(ty + dy * scale, 2)
            if point_in_poly(cx, cy, poly):
                return cx, cy
        return round(tx, 2), round(ty, 2)

    rooms_by_id = {r["id"]: r for r in house.get("rooms", [])}
    extra_devices = [
        ("entry", "scan-lock-entry", "lock", "玄关门锁", -32, -28, 32, 24, {"locked": True, "auto_lock": True}),
        ("living", "scan-curtain-living", "curtain", "客厅窗帘", -90, -55, 86, 18, {"position": 75}),
        ("living", "scan-purifier-living", "purifier", "客厅净化器", 68, 42, 34, 34, {"power": False, "mode": "自动", "fan_level": 2}),
        ("living", "scan-speaker-living", "speaker", "客厅音箱", -52, 42, 26, 26, {"power": True, "volume": 42, "mute": False}),
        ("living", "scan-vacuum-living", "vacuum", "扫拖机器人", 18, 56, 34, 34, {"power": False, "mode": "回充", "suction": "标准"}),
        ("bed", "scan-curtain-bed", "curtain", "主卧窗帘", -48, 38, 74, 18, {"position": 0}),
        ("bed", "scan-humidifier-bed", "humidifier", "主卧加湿器", 44, 34, 28, 28, {"power": False, "mode": "恒湿", "target_rh": 55}),
        ("bed2", "scan-curtain-bed2", "curtain", "次卧窗帘", -42, 32, 68, 18, {"position": 20}),
        ("bed2", "scan-floorheat-bed2", "floor_heat", "次卧地暖", 34, 28, 36, 36, {"power": False, "mode": "舒适", "heat_temp": 22}),
        ("bed3", "scan-curtain-bed3", "curtain", "书房窗帘", -42, -32, 68, 18, {"position": 80}),
        ("bed3", "scan-outlet-bed3", "outlet", "书房插座", 38, 32, 24, 24, {"power": True, "eco_cut": True}),
        ("dining", "scan-fan-dining", "fan", "餐厅落地扇", 46, -34, 32, 32, {"power": False, "mode": "自然风", "fan_speed": 2}),
        ("kitchen", "scan-outlet-kitchen", "outlet", "厨房插座", 36, 28, 24, 24, {"power": True, "eco_cut": True}),
        ("bath", "scan-dehum-bath", "dehumidifier", "主卫除湿机", -24, 24, 32, 32, {"power": False, "mode": "除湿", "target_rh": 50}),
        ("entry", "scan-sensor-entry", "sensor", "玄关人体存在传感器", 24, -22, 24, 24, {}),
        ("hall", "scan-sensor-hall", "sensor", "走廊人体存在传感器", 0, -18, 24, 24, {}),
        ("living", "scan-sensor-living", "sensor", "客厅四维存在传感器", 58, -42, 24, 24, {}),
        ("bed", "scan-sensor-bed", "sensor", "主卧人体存在传感器", 38, -28, 24, 24, {}),
        ("bed2", "scan-sensor-bed2", "sensor", "次卧人体存在传感器", 32, -26, 24, 24, {}),
        ("bed3", "scan-sensor-bed3", "sensor", "书房人体存在传感器", -34, 28, 24, 24, {}),
        ("bath", "scan-sensor-bath", "sensor", "主卫人体存在传感器", 20, -18, 24, 24, {}),
        ("kitchen", "scan-sensor-kitchen", "sensor", "厨房人体存在传感器", -28, -24, 24, 24, {}),
    ]
    for rid, did, dtype, dname, dx, dy, dw, dh, dprops in extra_devices:
        r_obj = rooms_by_id.get(rid)
        if not r_obj or did in existing_ids:
            continue
        px, py = _safe_room_point(r_obj, dx, dy)
        house["items"].append({
            "id": did, "type": dtype, "name": dname,
            "x": px, "y": py, "w": dw, "h": dh, "angle": 0,
            **dprops,
        })
        existing_ids.add(did)

    for r in house.get("rooms", []):
        rid = r["id"]
        tx, ty = r["tag"]
        lamp_id = f"scan-lamp-{rid}"
        if not has_any_lamp and lamp_id not in existing_ids:
            house["items"].append({
                "id": lamp_id, "type": "lamp", "name": f"{r['name']}主灯",
                "x": round(tx, 2), "y": round(ty + 24, 2), "w": 34, "h": 34, "angle": 0,
                "power": rid == "living", "level": 85 if rid == "living" else 50, "color_temp": "自然光"
            })
        if rid in ac_Labels and f"scan-ac-{rid}" not in existing_ids:
            room_has_ac = any(
                o.get("type") == "ac" and (room_for_item(house, o) or {}).get("id") == rid
                for o in house.get("items", [])
            )
            if not room_has_ac:
                is_study_cool = (rid == "bed3")
                house["items"].append({
                    "id": f"scan-ac-{rid}", "type": "ac", "name": ac_Labels[rid],
                    "x": round(tx + 30, 2), "y": round(ty - 14, 2), "w": 68, "h": 26, "angle": 0,
                    "power": is_study_cool, "mode": "制冷",
                    "target": 21 if is_study_cool else 26,
                    "fan_speed": "静音" if is_study_cool else "自动",
                })
        if rid in cam_seeds:
            cid, cname, cmode = cam_seeds[rid]
            if cid not in existing_ids and not any(
                o.get("type") == "camera" and (room_for_item(house, o) or {}).get("id") == rid
                for o in house.get("items", [])
            ):
                cx, cy = _safe_interior_corner(r)
                house["items"].append({
                    "id": cid, "type": "camera", "name": cname,
                    "x": cx, "y": cy, "w": 26, "h": 26, "angle": 0,
                    "power": True, "mode": cmode, "pan": 0, "night_vision": "自动",
                })
    house["title"] = "Apple RoomPlan · 11 房间同源扫描户型"
    return house


DEFAULT_SCENES = {
    "arriving": {
        "id": "arriving",
        "name": "快到家",
        "builtin": True,
        "kind": "stage",
        "scope": "public",
        "pinned": True,
        "global_actions": [{"security": "disarmed"}],
        "description": "撤防，亮玄关灯，拉开公共区窗帘并提前调温。",
        "curtain_position": 75,
        "enable_climate": True,
    },
    "home": {
        "id": "home",
        "name": "回家",
        "builtin": True,
        "kind": "stage",
        "scope": "public",
        "pinned": False,
        "global_actions": [{"security": "disarmed"}],
        "description": "亮起玄关和客厅灯、拉开公共区窗帘并调温。",
        "entry_light_level": 80,
        "curtain_position": 85,
        "enable_climate": True,
    },
    "away": {
        "id": "away",
        "name": "离家",
        "builtin": True,
        "kind": "stage",
        "scope": "whole_home",
        "pinned": True,
        "global_actions": [{"security": "armed"}],
        "description": "关全屋电源设备、合拢窗帘并开启离家警戒。",
        "curtain_position": 0,
        "enable_climate": False,
    },
    "sleep": {
        "id": "sleep",
        "name": "睡眠",
        "builtin": True,
        "kind": "stage",
        "scope": "rooms",
        "pinned": True,
        "global_actions": [{"security": "night"}],
        "description": "关卧室和客厅灯，合卧室窗帘，开夜间警戒并调柔空调。",
        "corridor_light_level": 15,
        "enable_climate": True,
    },
}


def build_default_builtin_scene(plan: dict, sid: str) -> dict:
    """Build a transparent, editable factory-default scene with group_actions + concrete overrides."""
    base = dict(DEFAULT_SCENES[sid])
    base["global_actions"] = [dict(g) for g in base.get("global_actions", [])]
    base["customized"] = False
    group_actions: list[dict] = []
    actions: list[dict] = []
    from backend.common import room_for_item
    items = plan.get("items", [])

    if sid == "arriving":
        group_actions = [
            {"id": "ga_arr_shade", "scope": "public", "role": "shade", "caps": {"position": 75}, "delay_sec": 0},
            {"id": "ga_arr_cold_heat", "scope": "public", "role": "hvac", "when": {"metric": "outdoor", "op": "<=", "value": 14}, "caps": {"power": True, "mode": "制热", "target": 22}, "delay_sec": 0},
            {"id": "ga_arr_hot_cool", "scope": "public", "role": "hvac", "when": {"metric": "outdoor", "op": ">=", "value": 28}, "caps": {"power": True, "mode": "制冷", "target": 26}, "delay_sec": 0},
        ]
        for o in items:
            rm = room_for_item(plan, o)
            if o["type"] == "lamp" and rm and rm.get("id") == "entry":
                actions.append({"deviceId": o["id"], "capability": "power", "value": True, "delay_sec": 0})
                actions.append({"deviceId": o["id"], "capability": "level", "value": 60, "delay_sec": 0})
                actions.append({"deviceId": o["id"], "capability": "color_temp", "value": "暖白", "delay_sec": 0})

    elif sid == "home":
        group_actions = [
            {"id": "ga_home_shade", "scope": "public", "role": "shade", "caps": {"position": 85}, "delay_sec": 0},
            {"id": "ga_home_cold_heat", "scope": "public", "role": "hvac", "when": {"metric": "outdoor", "op": "<=", "value": 14}, "caps": {"power": True, "mode": "制热", "target": 22}, "delay_sec": 0},
            {"id": "ga_home_hot_cool", "scope": "public", "role": "hvac", "when": {"metric": "outdoor", "op": ">=", "value": 28}, "caps": {"power": True, "mode": "制冷", "target": 26}, "delay_sec": 0},
        ]
        for o in items:
            rm = room_for_item(plan, o)
            if o["type"] in ("lamp", "switch") and (rm is None or rm.get("id") in ("entry", "living", "scan-room")):
                actions.append({"deviceId": o["id"], "capability": "power", "value": True, "delay_sec": 0})
                if o["type"] == "lamp":
                    actions.append({"deviceId": o["id"], "capability": "level", "value": 80, "delay_sec": 0})
                    actions.append({"deviceId": o["id"], "capability": "color_temp", "value": "自然光", "delay_sec": 0})

    elif sid == "away":
        group_actions = [
            {"id": "ga_away_off", "scope": "whole_home", "role": "all", "caps": {"power": False}, "delay_sec": 0},
            {"id": "ga_away_shade", "scope": "whole_home", "role": "shade", "caps": {"position": 0}, "delay_sec": 0},
            {"id": "ga_away_security", "scope": "whole_home", "role": "security", "caps": {"power": True, "mode": "移动侦测"}, "delay_sec": 0},
        ]

    elif sid == "sleep":
        group_actions = [
            {"id": "ga_sleep_rest_light", "scope": "rest", "role": "lighting", "caps": {"power": False}, "delay_sec": 0},
            {"id": "ga_sleep_pub_light", "scope": "public_main", "role": "lighting", "caps": {"power": False}, "delay_sec": 0},
            {"id": "ga_sleep_rest_shade", "scope": "rest", "role": "shade", "caps": {"position": 0}, "delay_sec": 0},
        ]

    base["group_actions"] = group_actions
    base["actions"] = actions
    return base


DEFAULT_AUTOMATIONS: list[dict] = [
    {
        "id": "auto_pm25_purify",
        "name": "空气偏重自动净化",
        "builtin": True,
        "enabled": True,
        "trigger": {"kind": "metric", "metric": "pm25", "op": ">=", "value": 75},
        "conditions": [],
        "action_type": "cluster_role",
        "target_role": "air_purifier",
        "scope": "whole_home",
        "device_id": None,
        "scene_id": None,
        "actions": [
            {"capability": "power", "value": True},
            {"capability": "mode", "value": "强力"},
        ],
    },
    {
        "id": "auto_rain_shade",
        "name": "下雨自动收拢窗帘",
        "builtin": True,
        "enabled": True,
        "trigger": {"kind": "metric", "metric": "weather", "op": "contains", "value": "雨"},
        "conditions": [],
        "action_type": "cluster_role",
        "target_role": "shade",
        "scope": "whole_home",
        "device_id": None,
        "scene_id": None,
        "actions": [
            {"capability": "position", "value": 20},
        ],
    },
    {
        "id": "auto_humid_dehumidify",
        "name": "高湿自动除湿",
        "builtin": True,
        "enabled": True,
        "trigger": {"kind": "metric", "metric": "humidity", "op": ">=", "value": 75},
        "conditions": [],
        "action_type": "cluster_role",
        "target_role": "dehumidifier",
        "scope": "whole_home",
        "device_id": None,
        "scene_id": None,
        "actions": [
            {"capability": "power", "value": True},
            {"capability": "mode", "value": "除湿"},
        ],
    },
    {
        "id": "auto_dry_humidify",
        "name": "干燥自动加湿",
        "builtin": True,
        "enabled": True,
        "trigger": {"kind": "metric", "metric": "humidity", "op": "<=", "value": 38},
        "conditions": [],
        "action_type": "cluster_role",
        "target_role": "humidifier",
        "scope": "whole_home",
        "device_id": None,
        "scene_id": None,
        "actions": [
            {"capability": "power", "value": True},
        ],
    },
    {
        "id": "auto_cold_floor_heat",
        "name": "低温自动开地暖",
        "builtin": True,
        "enabled": True,
        "trigger": {"kind": "metric", "metric": "indoor", "op": "<=", "value": 18},
        "conditions": [],
        "action_type": "cluster_role",
        "target_role": "floor_heat",
        "scope": "whole_home",
        "device_id": None,
        "scene_id": None,
        "actions": [
            {"capability": "power", "value": True},
        ],
    },
    {
        "id": "auto_sleep_corridor",
        "name": "睡眠起夜走廊夜灯",
        "builtin": True,
        "enabled": True,
        "trigger": {"kind": "occupancy", "room": "corridor", "state": "occupied"},
        "conditions": [{"kind": "anyone_sleeping", "value": True}],
        "action_type": "cluster_role",
        "target_role": "lighting",
        "scope": "corridor",
        "device_id": None,
        "scene_id": None,
        "actions": [
            {"capability": "power", "value": True},
            {"capability": "level", "value": 15},
            {"capability": "color_temp", "value": "暖白"},
        ],
    },
    {
        "id": "auto_sunset_shade",
        "name": "日落自动合拢窗帘",
        "builtin": True,
        "enabled": True,
        "trigger": {"kind": "time", "hour": 18.5},
        "conditions": [{"kind": "mode_not", "value": "away"}],
        "action_type": "cluster_role",
        "target_role": "shade",
        "scope": "whole_home",
        "device_id": None,
        "scene_id": None,
        "actions": [
            {"capability": "position", "value": 20},
        ],
    },
]


def normalize_member_profile(mb: dict, plan: dict | None = None) -> dict:
    """Ensure a member dictionary contains every validated personal-profile field."""
    rooms = (plan or {}).get("rooms") or []
    rids = [r.get("id", "") for r in rooms if not r.get("restricted") and r.get("id")]
    fallback_id = rids[0] if rids else ""
    bed_fallback = next((r["id"] for r in rooms if r.get("zone") == "rest" and r.get("id") in rids), fallback_id)
    focus_fallback = (
        "living" if "living" in rids
        else next((r["id"] for r in rooms if r.get("zone") == "public" and r.get("id") in rids), bed_fallback)
    )

    def _clamp_step(val: object, lo: float, hi: float, default: float, step: float = 0.5) -> float:
        try:
            num = float(val)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            num = default
        num = max(lo, min(hi, num))
        return round(round(num / step) * step, 1)

    def _clamp_int(val: object, lo: int, hi: int, default: int) -> int:
        try:
            num = int(round(float(val)))  # type: ignore[arg-type]
        except (TypeError, ValueError):
            num = default
        return max(lo, min(hi, num))

    def _hhmm(val: object, default: str) -> str:
        s = str(val or "").strip()
        parts = s.split(":")
        if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
            hh, mm = int(parts[0]), int(parts[1])
            if 0 <= hh <= 23 and 0 <= mm <= 59:
                return f"{hh:02d}:{mm:02d}"
        return default

    role_tag = str(mb.get("role_tag") or "adult")
    if role_tag not in ("adult", "elder", "child"):
        role_tag = "adult"

    bedroom_id = str(mb.get("bedroom_id") or "")
    if bedroom_id not in rids:
        bedroom_id = bed_fallback

    focus_room_id = str(mb.get("focus_room_id") or "")
    if focus_room_id not in rids:
        focus_room_id = focus_fallback

    presence = str(mb.get("presence") or "home")
    if presence not in ("home", "away", "arriving"):
        presence = "home"

    ac_fan = str(mb.get("ac_fan") or ("静音" if role_tag == "elder" else "自动"))
    if ac_fan not in ("静音", "低风", "自动"):
        ac_fan = "自动"

    sleep_ac_fan = str(mb.get("sleep_ac_fan") or "静音")
    if sleep_ac_fan not in ("静音", "低风", "自动"):
        sleep_ac_fan = "静音"

    light_temp = str(mb.get("light_temp") or ("暖白" if role_tag == "elder" else "自然光"))
    if light_temp not in ("暖白", "自然光", "冷白"):
        light_temp = "自然光"

    raw_fav = mb.get("favorite_scenes")
    if isinstance(raw_fav, list):
        fav_scenes = [str(x).strip() for x in raw_fav if str(x).strip()][:3]
    else:
        fav_scenes = ["home", "sleep"]

    avatar_color = str(mb.get("avatar_color") or "")
    if avatar_color not in ("blue", "rose", "amber", "mint", "indigo", "violet"):
        avatar_color = {"elder": "amber", "child": "mint"}.get(role_tag, "blue")

    default_avatar_by_id = {
        "dad": "assets/avatars/dad.jpg",
        "mom": "assets/avatars/mom.jpg",
        "grandma": "assets/avatars/grandma.jpg",
        "son": "assets/avatars/son.jpg",
        "me": "assets/avatars/me.jpg",
    }
    raw_av = str(mb.get("avatar_url") or "").strip()
    if raw_av.startswith("assets/avatars/") or raw_av.startswith("https://") or raw_av.startswith("http://"):
        avatar_url = raw_av[:512]
    elif raw_av.startswith("data:image/") and len(raw_av) <= 160_000:
        avatar_url = raw_av
    else:
        avatar_url = default_avatar_by_id.get(
            str(mb.get("id") or ""),
            {"elder": "assets/avatars/grandma.jpg", "child": "assets/avatars/son.jpg"}.get(role_tag, "assets/avatars/extra1.jpg")
        )

    return {
        "id": str(mb.get("id") or "m_1"),
        "name": str(mb.get("name") or "成员"),
        "role_tag": role_tag,
        "avatar_color": avatar_color,
        "avatar_url": avatar_url,
        "bedroom_id": bedroom_id,
        "focus_room_id": focus_room_id,
        "presence": presence,
        "sleeping": bool(mb.get("sleeping", False)) if presence == "home" else False,
        "pref_temp": _clamp_step(mb.get("pref_temp"), 18.0, 29.0, 25.0),
        "sleep_temp": _clamp_step(mb.get("sleep_temp"), 18.0, 29.0, 26.0),
        "ac_fan": ac_fan,
        "sleep_ac_fan": sleep_ac_fan,
        "light_temp": light_temp,
        "light_level": _clamp_int(mb.get("light_level"), 20, 100, 75),
        "sleep_nightlight": _clamp_int(mb.get("sleep_nightlight"), 0, 25, 0),
        "sleep_curtain": _clamp_int(mb.get("sleep_curtain"), 0, 30, 0),
        "wake_curtain": _clamp_int(mb.get("wake_curtain"), 0, 100, 75),
        "wake_light_level": _clamp_int(mb.get("wake_light_level"), 0, 100, 45),
        "bedtime": _hhmm(mb.get("bedtime"), "23:00"),
        "waketime": _hhmm(mb.get("waketime"), "07:30"),
        "auto_schedule": bool(mb.get("auto_schedule", True)),
        "late_return_level": _clamp_int(mb.get("late_return_level"), 10, 40, 20),
        "auto_off_on_leave": bool(mb.get("auto_off_on_leave", True)),
        "favorite_scenes": fav_scenes,
    }


def default_members_for_plan(plan: dict, preset: str = "family") -> list[dict]:
    """Generate progressive household member profiles supporting both 1-person solo & multi-gen family modes."""
    rooms = plan.get("rooms") or []
    rids = {r.get("id") for r in rooms}
    fallback_id = rooms[0].get("id", "") if rooms else ""
    master_id = (
        "master" if "master" in rids
        else "bed" if "bed" in rids
        else next((r["id"] for r in rooms if r.get("zone") == "rest"), fallback_id)
    )
    elder_id = "elder" if "elder" in rids else ("bed2" if "bed2" in rids else master_id)
    son_id = "study" if "study" in rids else ("bed3" if "bed3" in rids else master_id)
    living_id = "living" if "living" in rids else fallback_id
    study_or_living = "study" if "study" in rids else ("bed3" if "bed3" in rids else living_id)

    if preset == "solo":
        raw = [{
            "id": "me",
            "name": "我",
            "role_tag": "adult",
            "avatar_color": "indigo",
            "avatar_url": "assets/avatars/me.jpg",
            "bedroom_id": master_id,
            "focus_room_id": living_id,
            "presence": "home",
            "sleeping": False,
            "pref_temp": 25.0,
            "sleep_temp": 26.0,
            "ac_fan": "自动",
            "sleep_ac_fan": "静音",
            "light_temp": "自然光",
            "light_level": 75,
            "sleep_nightlight": 0,
            "sleep_curtain": 0,
            "wake_curtain": 80,
            "wake_light_level": 45,
            "bedtime": "23:00",
            "waketime": "07:30",
            "auto_schedule": True,
            "late_return_level": 20,
            "auto_off_on_leave": True,
            "favorite_scenes": ["home", "sleep"],
        }]
    else:
        raw = [
            {
                "id": "dad", "name": "爸爸", "role_tag": "adult", "avatar_color": "blue", "avatar_url": "assets/avatars/dad.jpg",
                "bedroom_id": master_id, "focus_room_id": study_or_living,
                "presence": "home", "sleeping": False,
                "pref_temp": 24.5, "sleep_temp": 25.5, "ac_fan": "自动", "sleep_ac_fan": "静音",
                "light_temp": "自然光", "light_level": 70,
                "sleep_nightlight": 0, "sleep_curtain": 0, "wake_curtain": 85, "wake_light_level": 50,
                "bedtime": "23:00", "waketime": "07:15", "auto_schedule": True,
                "late_return_level": 20, "auto_off_on_leave": True, "favorite_scenes": ["home", "sleep"],
            },
            {
                "id": "mom", "name": "妈妈", "role_tag": "adult", "avatar_color": "rose", "avatar_url": "assets/avatars/mom.jpg",
                "bedroom_id": master_id, "focus_room_id": living_id,
                "presence": "home", "sleeping": False,
                "pref_temp": 25.5, "sleep_temp": 26.0, "ac_fan": "低风", "sleep_ac_fan": "静音",
                "light_temp": "暖白", "light_level": 65,
                "sleep_nightlight": 0, "sleep_curtain": 0, "wake_curtain": 75, "wake_light_level": 40,
                "bedtime": "23:30", "waketime": "07:45", "auto_schedule": True,
                "late_return_level": 20, "auto_off_on_leave": True, "favorite_scenes": ["home", "sleep"],
            },
            {
                "id": "grandma", "name": "奶奶", "role_tag": "elder", "avatar_color": "amber", "avatar_url": "assets/avatars/grandma.jpg",
                "bedroom_id": elder_id, "focus_room_id": living_id,
                "presence": "home", "sleeping": False,
                "pref_temp": 27.0, "sleep_temp": 27.5, "ac_fan": "静音", "sleep_ac_fan": "静音",
                "light_temp": "暖白", "light_level": 85,
                "sleep_nightlight": 12, "sleep_curtain": 0, "wake_curtain": 65, "wake_light_level": 35,
                "bedtime": "21:30", "waketime": "06:30", "auto_schedule": True,
                "late_return_level": 25, "auto_off_on_leave": True, "favorite_scenes": ["sleep", "home"],
            },
            {
                "id": "son", "name": "儿子", "role_tag": "child", "avatar_color": "mint", "avatar_url": "assets/avatars/son.jpg",
                "bedroom_id": son_id, "focus_room_id": study_or_living,
                "presence": "home", "sleeping": False,
                "pref_temp": 25.0, "sleep_temp": 26.0, "ac_fan": "自动", "sleep_ac_fan": "静音",
                "light_temp": "冷白", "light_level": 80,
                "sleep_nightlight": 0, "sleep_curtain": 10, "wake_curtain": 90, "wake_light_level": 65,
                "bedtime": "22:00", "waketime": "07:00", "auto_schedule": True,
                "late_return_level": 20, "auto_off_on_leave": True, "favorite_scenes": ["sleep"],
            },
        ]
    return [normalize_member_profile(mb, plan) for mb in raw]


class SQLiteRepository:
    def __init__(self, db_path: Path, seed_file: Path, house_file: Path, default_types: dict[str, dict]):
        self.db_path = db_path
        self.db = sqlite3.connect(db_path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.lock = threading.RLock()

        seed = json.loads(seed_file.read_text(encoding="utf-8"))
        house_raw = json.loads(
            house_file.read_text(encoding="utf-8")
            .removeprefix("window.ROOMPLAN_PROJECTED = ")
            .strip()
            .removesuffix(";")
        )["house"]

        self.mount_origin: list[float] = seed["mountOrigin"]
        apple_plan = seed["apple"]
        for r in apple_plan.get("rooms", []):
            r.setdefault("zone", "public")
            r.setdefault("sleep", False)
        for o in apple_plan.get("items", []):
            if o.get("type") == "lamp":
                o.setdefault("color_temp", "暖白")

        custom_plan = seed["custom"]
        custom_plan["title"] = "空白自建户型（支持画房间/画墙/导JSON）"

        house_plan = _enrich_house_scan(house_raw)
        house_plan["key"] = "house"
        apple_plan["key"] = "apple"
        custom_plan["key"] = "custom"
        initial_plans = {
            "apartment": _build_multigen_apartment(),
            "house": house_plan,
            "apple": apple_plan,
            "custom": custom_plan,
        }
        self._plan_keys = list(initial_plans.keys())

        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS plans(
                id TEXT PRIMARY KEY,
                payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS device_types(
                code TEXT PRIMARY KEY,
                payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS scenes(
                plan TEXT NOT NULL,
                scene_id TEXT NOT NULL,
                payload TEXT NOT NULL,
                PRIMARY KEY (plan, scene_id)
            );
            CREATE TABLE IF NOT EXISTS automations(
                plan TEXT NOT NULL,
                rule_id TEXT NOT NULL,
                payload TEXT NOT NULL,
                PRIMARY KEY (plan, rule_id)
            );
            CREATE TABLE IF NOT EXISTS events(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                plan TEXT NOT NULL,
                device TEXT,
                ts REAL NOT NULL,
                status TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'system',
                actor TEXT,
                message TEXT NOT NULL,
                state TEXT
            );
            CREATE INDEX IF NOT EXISTS event_lookup ON events(plan, device, id);
        """)

        # Ensure 'source' and 'actor' columns exist if upgrading an older demo.sqlite3
        cols = {r["name"] for r in self.db.execute("PRAGMA table_info(events)")}
        if "source" not in cols:
            self.db.execute("ALTER TABLE events ADD COLUMN source TEXT NOT NULL DEFAULT 'system'")
        if "actor" not in cols:
            self.db.execute("ALTER TABLE events ADD COLUMN actor TEXT")

        now = time.time()
        with self.db:
            for code, spec in default_types.items():
                self.db.execute("INSERT OR IGNORE INTO device_types VALUES (?, ?)", (code, packed(spec)))

            for key, plan in initial_plans.items():
                row = self.db.execute("SELECT payload FROM plans WHERE id=?", (key,)).fetchone()
                if row is None:
                    model = self._default_model(plan, now)
                    self.db.execute("INSERT INTO plans VALUES (?, ?)", (key, packed(model)))
                else:
                    # Migrate legacy apartment or missing fields non-destructively
                    existing = json.loads(row[0])
                    changed = False
                    if key == "apartment" and existing.get("plan", {}).get("title") == "双职工家庭 · 两居室":
                        existing = self._default_model(plan, now)
                        changed = True
                    elif key == "house" and not any(r.get("zone") for r in existing.get("plan", {}).get("rooms", [])):
                        existing["plan"] = plan
                        changed = True
                    else:
                        changed = self._ensure_model_fields(existing, now)
                        if not existing.get("camera_seeded"):
                            ex_items = existing.get("plan", {}).get("items", [])
                            ex_ids = {o.get("id") for o in ex_items}
                            for seed_it in plan.get("items", []):
                                if seed_it.get("type") == "camera" and seed_it.get("id") not in ex_ids:
                                    ex_items.append(json.loads(json.dumps(seed_it)))
                            existing["camera_seeded"] = True
                            changed = True
                        if key == "house" and not existing.get("presence_sensor_seeded"):
                            ex_items = existing.get("plan", {}).get("items", [])
                            ex_ids = {o.get("id") for o in ex_items}
                            for seed_it in plan.get("items", []):
                                if str(seed_it.get("id", "")).startswith("scan-sensor-") and seed_it["id"] not in ex_ids:
                                    ex_items.append(json.loads(json.dumps(seed_it)))
                            existing["presence_sensor_seeded"] = True
                            changed = True
                    if changed:
                        self.db.execute("UPDATE plans SET payload=? WHERE id=?", (packed(existing), key))

                cur_plan = existing["plan"] if row is not None else plan
                for sid in DEFAULT_SCENES:
                    s_row = self.db.execute("SELECT payload FROM scenes WHERE plan=? AND scene_id=?", (key, sid)).fetchone()
                    if s_row is None:
                        self.db.execute(
                            "INSERT INTO scenes VALUES (?, ?, ?)",
                            (key, sid, packed(build_default_builtin_scene(cur_plan, sid)))
                        )
                    else:
                        s_obj = json.loads(s_row[0])
                        has_climate_if = (sid not in ("arriving", "home")) or any(
                            ga.get("id") in ("ga_arr_cold_heat", "ga_home_cold_heat")
                            for ga in s_obj.get("group_actions", [])
                        )
                        if not s_obj.get("customized") and (not s_obj.get("group_actions") or not has_climate_if or (sid == "away" and not any(ga.get("id") == "ga_away_security" for ga in s_obj.get("group_actions", [])))):
                            self.db.execute(
                                "UPDATE scenes SET payload=? WHERE plan=? AND scene_id=?",
                                (packed(build_default_builtin_scene(cur_plan, sid)), key, sid)
                            )

                for rule in DEFAULT_AUTOMATIONS:
                    self.db.execute(
                        "INSERT OR IGNORE INTO automations VALUES (?, ?, ?)",
                        (key, rule["id"], packed(rule))
                    )

    @staticmethod
    def _default_model(plan: dict, now: float) -> dict:
        preset = "family" if plan.get("key") in ("apartment", "house") else "solo"
        init_members = default_members_for_plan(plan, preset)
        return {
            "plan": plan,
            "rev": 1,
            "seq": 1,
            "mode": "normal",
            "security": "disarmed",
            "members": init_members,
            "active_member_id": init_members[0]["id"] if init_members else None,
            "active_activities": {},
            "device_scene_owner": {},
            "conflict_notice": None,
            "delayed_queue": [],
            "occupied": {},
            "overrides": {},
            "due": {},
            "climate": {
                "season": "夏",
                "indoor": 32.0,
                "outdoor": 34.0,
                "humidity": 75,
                "outdoor_humidity": 62,
                "weather": "多云",
                "pm25": 36,
                "weather_city": "上海",
                "weather_live": False,
                "lux": 95,
                "time_of_day": "dusk",
                "sim_hour": None,
                "updated_ts": now,
                "ttl": 300,
                "stale_sim": False,
            },
            "delay": 6,
            "override_ttl": 15,
            "camera_seeded": True,
            "last_explanation": "系统就绪：当前处于日常手动模式，五级冲突仲裁引擎在线。",
        }

    @staticmethod
    def _ensure_model_fields(m: dict, now: float) -> bool:
        changed = False
        clim = m.setdefault("climate", {})
        for k, v in (("season", "夏"), ("indoor", 31.0), ("outdoor", 33.0),
                     ("humidity", 72), ("outdoor_humidity", 62), ("weather", "多云"),
                     ("pm25", 36), ("weather_city", "上海"), ("weather_live", False),
                     ("lux", 110), ("time_of_day", "dusk"), ("sim_hour", None),
                     ("updated_ts", now), ("ttl", 300), ("stale_sim", False)):
            if k not in clim:
                clim[k] = v
                changed = True
        for r in m.get("plan", {}).get("rooms", []):
            if "zone" not in r:
                r["zone"] = "rest" if r.get("sleep") else "public"
                changed = True
        plan_obj = m.get("plan", {})
        if "members" not in m:
            preset = "family" if (plan_obj.get("key") in ("apartment", "house") or len(plan_obj.get("rooms", [])) >= 5) else "solo"
            m["members"] = default_members_for_plan(plan_obj, preset)
            changed = True
        else:
            defaults_by_id = {d["id"]: d for d in default_members_for_plan(plan_obj, "family") + default_members_for_plan(plan_obj, "solo")}
            normalized_members = []
            for raw_mb in (m.get("members") or []):
                seed = defaults_by_id.get(raw_mb.get("id", ""), {})
                merged = {**seed, **raw_mb}
                norm = normalize_member_profile(merged, plan_obj)
                if norm != raw_mb:
                    changed = True
                normalized_members.append(norm)
            m["members"] = normalized_members
        valid_mids = {x["id"] for x in (m.get("members") or [])}
        if m.get("active_member_id") not in valid_mids:
            m["active_member_id"] = (m["members"][0]["id"] if m.get("members") else None)
            changed = True
        for k, v in (("override_ttl", 15), ("delay", 6), ("security", "disarmed"),
                     ("active_activities", {}), ("device_scene_owner", {}),
                     ("conflict_notice", None), ("delayed_queue", []),
                     ("last_explanation", "系统就绪。")):
            if k not in m:
                m[k] = v
                changed = True
        return changed

    def list_plan_keys(self) -> list[str]:
        return list(self._plan_keys)

    def read_model(self, key: str) -> dict:
        row = self.db.execute("SELECT payload FROM plans WHERE id=?", (key,)).fetchone()
        if not row:
            raise Problem("找不到请求的户型方案。", 404)
        return json.loads(row[0])

    def write_model(self, key: str, model: dict) -> None:
        model["seq"] = int(model.get("seq", 1)) + 1
        self.db.execute("UPDATE plans SET payload=? WHERE id=?", (packed(model), key))

    def read_types(self) -> dict[str, dict]:
        rows = self.db.execute("SELECT code, payload FROM device_types ORDER BY rowid ASC").fetchall()
        return {r["code"]: json.loads(r["payload"]) for r in rows}

    def save_type(self, code: str, spec: dict) -> None:
        self.db.execute("INSERT OR REPLACE INTO device_types VALUES (?, ?)", (code, packed(spec)))

    def read_scenes(self, key: str) -> dict[str, dict]:
        rows = self.db.execute("SELECT scene_id, payload FROM scenes WHERE plan=? ORDER BY rowid ASC", (key,)).fetchall()
        return {r["scene_id"]: json.loads(r["payload"]) for r in rows}

    def save_scene(self, key: str, scene_id: str, spec: dict) -> None:
        self.db.execute("INSERT OR REPLACE INTO scenes VALUES (?, ?, ?)", (key, scene_id, packed(spec)))

    def delete_scene(self, key: str, scene_id: str) -> None:
        self.db.execute("DELETE FROM scenes WHERE plan=? AND scene_id=?", (key, scene_id))

    def read_automations(self, key: str) -> list[dict]:
        rows = self.db.execute("SELECT payload FROM automations WHERE plan=? ORDER BY rowid ASC", (key,)).fetchall()
        return [json.loads(r["payload"]) for r in rows]

    def save_automation(self, key: str, rule_id: str, spec: dict) -> None:
        self.db.execute("INSERT OR REPLACE INTO automations VALUES (?, ?, ?)", (key, rule_id, packed(spec)))

    def delete_automation(self, key: str, rule_id: str) -> None:
        self.db.execute("DELETE FROM automations WHERE plan=? AND rule_id=?", (key, rule_id))

    def reset_automations(self, key: str) -> list[dict]:
        for rule in DEFAULT_AUTOMATIONS:
            self.db.execute("INSERT OR REPLACE INTO automations VALUES (?, ?, ?)", (key, rule["id"], packed(rule)))
        return self.read_automations(key)

    def record_event(self, key: str, device_id: str | None, status: str,
                     message: str, state: dict | None = None, source: str = "system",
                     actor: str | None = None) -> None:
        state_json = packed(state) if state is not None else None
        clean_actor = str(actor).strip() if actor else None
        self.db.execute(
            "INSERT INTO events(plan, device, ts, status, source, actor, message, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (key, device_id, time.time(), status, source, clean_actor, message, state_json),
        )

    def query_events(self, key: str, device_id: str | None = None, limit: int = 35,
                     allowed_devices: list[str] | None = None, now: float | None = None) -> list[dict]:
        clauses = ["plan = ?"]
        params: list[object] = [key]
        if device_id:
            clauses.append("device = ?")
            params.append(device_id)
        if allowed_devices is not None:
            clean_devs = [str(d) for d in allowed_devices if d]
            if not clean_devs:
                return []
            placeholders = ",".join("?" for _ in clean_devs)
            clauses.append(f"device IN ({placeholders})")
            params.extend(clean_devs)
        safe_limit = max(1, min(200, int(limit)))
        params.append(safe_limit)
        sql = (
            "SELECT id, ts, device, status, source, actor, message, state "
            f"FROM events WHERE {' AND '.join(clauses)} ORDER BY id DESC LIMIT ?"
        )
        rows = self.db.execute(sql, params).fetchall()
        now_ts = time.time() if now is None else float(now)
        out: list[dict] = []
        for r in rows:
            eff_actor, eff_msg, redacted, rem_sec = _apply_actor_privacy(
                r["actor"], r["message"], r["ts"], now_ts
            )
            out.append({
                "id": r["id"],
                "ts": round(r["ts"], 2),
                "time": datetime.fromtimestamp(r["ts"]).strftime("%Y-%m-%d %H:%M:%S")
                if abs(now_ts - float(r["ts"])) > 43200
                else datetime.fromtimestamp(r["ts"]).strftime("%H:%M:%S"),
                "device": r["device"],
                "status": r["status"],
                "source": r["source"],
                "actor": eff_actor,
                "actor_redacted": redacted,
                "actor_remaining_sec": rem_sec,
                "message": eff_msg,
                "state": json.loads(r["state"]) if r["state"] else None,
            })
        return out

    _SQL_FORBIDDEN_RE = re.compile(
        r"\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|DETACH|PRAGMA|REPLACE|"
        r"VACUUM|REINDEX|TRIGGER|VIEW|PLANS|SCENES|AUTOMATIONS|DEVICE_TYPES|"
        r"SQLITE_MASTER|SQLITE_SCHEMA|SQLITE_TEMP_MASTER)\b",
        re.IGNORECASE,
    )

    def query_events_sql(self, key: str, sql: str, allowed_devices: list[str] | None = None,
                         max_rows: int = 20, now: float | None = None) -> list[dict]:
        """Execute a sandboxed read-only SELECT/aggregation query over plan-scoped `logs`."""
        q = (sql or "").strip().rstrip(";").strip()
        if not q or ";" in q or "--" in q or "/*" in q or "*/" in q:
            raise Problem("SQL 查询仅支持单条只读 SELECT 语句，不允许分号或注释。", 400)
        if not re.match(r"^SELECT\b", q, re.IGNORECASE):
            raise Problem("SQL 查询必须以 SELECT 开头。", 400)
        if self._SQL_FORBIDDEN_RE.search(q):
            raise Problem("安全拦截：SQL 包含禁止的操作或受限表名。", 400)

        scoped_sql = re.sub(r"\b(FROM|JOIN)\s+events\b", r"\1 logs", q, flags=re.IGNORECASE)
        now_ts = time.time() if now is None else float(now)
        params: list[object] = [now_ts, ACTOR_TTL_SEC, now_ts, ACTOR_TTL_SEC, key]
        dev_clause = ""
        if allowed_devices is not None:
            clean_devs = [str(d) for d in allowed_devices if d]
            if not clean_devs:
                dev_clause = " AND 1=0"
            else:
                placeholders = ",".join("?" for _ in clean_devs)
                dev_clause = f" AND device IN ({placeholders})"
                params.extend(clean_devs)

        cte_sql = (
            "WITH logs AS ("
            " SELECT id, device, ts,"
            " strftime('%Y-%m-%d %H:%M:%S', ts, 'unixepoch', 'localtime') AS time_str,"
            " status, source,"
            " CASE WHEN (? - ts) <= ? THEN actor ELSE NULL END AS actor,"
            " CASE WHEN (? - ts) <= ? THEN message"
            "      WHEN actor IS NOT NULL AND actor != '' AND INSTR(message, actor || ' · ') = 1"
            "      THEN SUBSTR(message, LENGTH(actor || ' · ') + 1)"
            "      ELSE message END AS message,"
            " state"
            f" FROM events WHERE plan = ?{dev_clause}"
            f") {scoped_sql}"
        )

        if self.db.in_transaction:
            self.db.commit()

        ro_uri = f"{Path(self.db_path).resolve().as_uri()}?mode=ro"
        ro_conn = sqlite3.connect(ro_uri, uri=True, check_same_thread=False)
        try:
            cur = ro_conn.execute(cte_sql, params)
            cols = [d[0] for d in (cur.description or [])]
            raw_rows = cur.fetchmany(max(1, min(50, int(max_rows))))
        except sqlite3.Error as exc:
            raise Problem(f"SQL 查询语法错误：{exc}", 400) from exc
        finally:
            ro_conn.close()

        out: list[dict] = []
        for row in raw_rows:
            item: dict[str, object] = {}
            for col, val in zip(cols, row):
                if val is None:
                    continue
                if isinstance(val, str) and len(val) > 240:
                    val = val[:237] + "..."
                item[col] = val
            out.append(item)
        return out
