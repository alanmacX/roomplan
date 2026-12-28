from __future__ import annotations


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
