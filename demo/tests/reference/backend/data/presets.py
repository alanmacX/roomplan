from __future__ import annotations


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
