"""Layer 4: Device Layer (Matter-inspired Type Registry & Software Simulator).

Describes device capabilities, metadata, default geometry, and executes atomic
simulated commands without any awareness of rooms, users, or scenes.
"""
from __future__ import annotations

import time
from backend.common import Problem, good_id, good_name, is_num
from backend.data.repository import IHomeRepository


DEFAULT_DEVICE_TYPES: dict[str, dict] = {
    "lamp": {
        "name": "可调光吸顶灯",
        "matter": "Dimmable Light 0x0101",
        "category": "lighting",
        "clusters": [
            {"id": "0x0006", "name": "开关控制"},
            {"id": "0x0008", "name": "亮度控制"},
            {"id": "0x0300", "name": "色温控制"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["lighting"],
        "mark": "☼",
        "w": 37,
        "h": 37,
        "height3d": 12,
        "color": "#f3e5b5",
        "lumens_gain": 220,
        "svg": "<circle cx='16' cy='16' r='10' fill='#fde68a' stroke='#475569' stroke-width='1.6'/><path d='M16 2v4M16 26v4M2 16h4M26 16h4' stroke='#475569' stroke-width='1.5'/>",
        "caps": {
            "power": [True, False],
            "level": [1, 100],
            "color_temp": ["暖白", "自然光", "冷白"],
        },
        "cap_meta": {
            "power": {"label": "电源开关", "kind": "bool", "default": False, "cluster": "0x0006"},
            "level": {"label": "亮度", "kind": "range", "min": 1, "max": 100, "step": 1, "unit": "%", "default": 65, "cluster": "0x0008", "staged_when_off": True},
            "color_temp": {"label": "色温", "kind": "enum", "options": ["暖白", "自然光", "冷白"], "default": "暖白", "cluster": "0x0300", "staged_when_off": True},
        },
    },
    "ac": {
        "name": "多模式房间空调",
        "matter": "Room Air Conditioner 0x0072",
        "category": "hvac",
        "clusters": [
            {"id": "0x0006", "name": "开关控制"},
            {"id": "0x0201", "name": "恒温控制"},
            {"id": "0x0202", "name": "风速控制"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["hvac"],
        "mark": "≈",
        "w": 74,
        "h": 28,
        "height3d": 28,
        "color": "#bfd4de",
        "lumens_gain": 0,
        "svg": "<rect x='3' y='7' width='26' height='14' rx='3' fill='#dbeafe' stroke='#475569' stroke-width='1.6'/><path d='M8 25c2-2 4 2 6 0M17 25c2-2 4 2 6 0' stroke='#2563eb' stroke-width='1.4' fill='none'/>",
        "caps": {
            "power": [True, False],
            "mode": ["制冷", "制热", "除湿", "送风"],
            "target": [16, 30],
            "fan_speed": ["静音", "自动", "强风"],
        },
        "cap_meta": {
            "power": {"label": "空调电源", "kind": "bool", "default": False, "cluster": "0x0006"},
            "mode": {"label": "运行模式", "kind": "enum", "options": ["制冷", "制热", "除湿", "送风"], "default": "制冷", "cluster": "0x0201"},
            "target": {"label": "目标温度", "kind": "range", "min": 16, "max": 30, "unit": "°C", "step": 0.5, "default": 26, "cluster": "0x0201", "readonly_when": {"mode": "送风"}},
            "fan_speed": {"label": "风速档位", "kind": "enum", "options": ["静音", "自动", "强风"], "default": "自动", "cluster": "0x0202"},
        },
    },
    "curtain": {
        "name": "电动遮阳窗帘",
        "matter": "Window Covering 0x0202",
        "category": "shade",
        "clusters": [
            {"id": "0x0102", "name": "窗帘开合"},
        ],
        "participation": {"cap": "position", "on": 80, "off": 0},
        "automation_roles": ["shade"],
        "mark": "▥",
        "w": 110,
        "h": 20,
        "height3d": 210,
        "color": "#b4ccc9",
        "lumens_gain": 0,
        "svg": "<rect x='4' y='5' width='24' height='22' rx='2' fill='#ccfbf1' stroke='#475569' stroke-width='1.6'/><path d='M10 5v22M16 5v22M22 5v22' stroke='#0f766e' stroke-width='1.3'/>",
        "caps": {
            "position": [0, 100],
        },
        "cap_meta": {
            "position": {"label": "开合度", "kind": "range", "min": 0, "max": 100, "step": 5, "unit": "%", "default": 50, "cluster": "0x0102"},
        },
    },
    "camera": {
        "name": "智能室内摄像头",
        "matter": "Indoor Camera 0x0142",
        "category": "security",
        "clusters": [
            {"id": "0x0006", "name": "镜头开关"},
            {"id": "0x0501", "name": "看护模式"},
            {"id": "0x0502", "name": "云台视角"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["security"],
        "mark": "◎",
        "w": 26,
        "h": 26,
        "height3d": 20,
        "color": "#475569",
        "lumens_gain": 0,
        "svg": "<rect x='4' y='9' width='24' height='15' rx='4' fill='#e2e8f0' stroke='#334155' stroke-width='1.6'/><circle cx='16' cy='16.5' r='4.2' fill='#0f172a'/><circle cx='23' cy='12.5' r='1.3' fill='#22c55e'/>",
        "caps": {
            "power": [True, False],
            "mode": ["实时看护", "移动侦测", "隐私遮蔽"],
            "pan": [-60, 60],
            "night_vision": ["自动", "开启", "关闭"],
        },
        "cap_meta": {
            "power": {"label": "镜头开关", "kind": "bool", "default": True, "cluster": "0x0006"},
            "mode": {"label": "看护模式", "kind": "enum", "options": ["实时看护", "移动侦测", "隐私遮蔽"], "default": "实时看护", "cluster": "0x0501"},
            "pan": {"label": "云台水平角", "kind": "range", "min": -60, "max": 60, "step": 5, "unit": "°", "default": 0, "cluster": "0x0502", "readonly_when": {"mode": "隐私遮蔽"}},
            "night_vision": {"label": "红外夜视", "kind": "enum", "options": ["自动", "开启", "关闭"], "default": "自动", "cluster": "0x0501"},
        },
    },
    "switch": {
        "name": "墙壁开关灯",
        "matter": "On/Off Light 0x0100",
        "category": "lighting",
        "clusters": [
            {"id": "0x0006", "name": "开关控制"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["lighting"],
        "mark": "◉",
        "w": 34,
        "h": 34,
        "height3d": 10,
        "color": "#f0dfbb",
        "lumens_gain": 150,
        "svg": "<rect x='6' y='6' width='20' height='20' rx='5' fill='#fef3c7' stroke='#475569' stroke-width='1.6'/><circle cx='16' cy='16' r='4' fill='#d97706'/>",
        "caps": {
            "power": [True, False],
        },
        "cap_meta": {
            "power": {"label": "开关状态", "kind": "bool", "default": False, "cluster": "0x0006"},
        },
    },
    "sensor": {
        "name": "四维环境与存在传感器",
        "matter": "Occupancy & Climate 0x0107",
        "category": "sensor",
        "clusters": [
            {"id": "0x0406", "name": "人体存在"},
            {"id": "0x0400", "name": "环境照度"},
            {"id": "0x0402", "name": "温度传感"},
            {"id": "0x0405", "name": "湿度传感"},
        ],
        "automation_roles": ["sensor"],
        "mark": "◎",
        "w": 28,
        "h": 28,
        "height3d": 12,
        "color": "#bdd4b8",
        "lumens_gain": 0,
        "svg": "<circle cx='16' cy='16' r='9' fill='#dcfce7' stroke='#15803d' stroke-width='1.6'/><circle cx='16' cy='16' r='3.5' fill='#15803d'/>",
        "caps": {},
        "cap_meta": {},
    },
    "sofa": {
        "name": "布艺沙发",
        "matter": "Furniture",
        "category": "furniture",
        "mark": "▰",
        "w": 150,
        "h": 65,
        "height3d": 78,
        "color": "#cfbaa6",
        "lumens_gain": 0,
        "svg": "<rect x='4' y='10' width='24' height='13' rx='3' fill='#e7e5e4' stroke='#57534e' stroke-width='1.6'/>",
        "caps": {},
        "cap_meta": {},
    },
    "table": {
        "name": "原木餐桌",
        "matter": "Furniture",
        "category": "furniture",
        "mark": "▱",
        "w": 115,
        "h": 68,
        "height3d": 75,
        "color": "#d6be9c",
        "lumens_gain": 0,
        "svg": "<rect x='5' y='8' width='22' height='16' rx='2' fill='#fef3c7' stroke='#78350f' stroke-width='1.5'/>",
        "caps": {},
        "cap_meta": {},
    },
    "bed": {
        "name": "舒适双人床",
        "matter": "Furniture",
        "category": "furniture",
        "mark": "▤",
        "w": 140,
        "h": 175,
        "height3d": 58,
        "color": "#c9c4b8",
        "lumens_gain": 0,
        "svg": "<rect x='5' y='5' width='22' height='22' rx='3' fill='#f1f5f9' stroke='#475569' stroke-width='1.5'/><line x1='5' y1='12' x2='27' y2='12' stroke='#475569' stroke-width='1.3'/>",
        "caps": {},
        "cap_meta": {},
    },
    "desk": {
        "name": "书房工作台",
        "matter": "Furniture",
        "category": "furniture",
        "mark": "▭",
        "w": 120,
        "h": 56,
        "height3d": 74,
        "color": "#cbd5e1",
        "lumens_gain": 0,
        "svg": "<rect x='4' y='9' width='24' height='14' rx='2' fill='#e2e8f0' stroke='#334155' stroke-width='1.5'/>",
        "caps": {},
        "cap_meta": {},
    },
    "lock": {
        "name": "智能门锁",
        "matter": "Door Lock · Cluster 0x0101",
        "category": "security",
        "risk_level": "high",
        "mark": "锁",
        "w": 32,
        "h": 18,
        "height3d": 14,
        "color": "#cbd5e1",
        "lumens_gain": 0,
        "clusters": [
            {"id": "0x0101", "name": "门锁控制"},
            {"id": "0x0001", "name": "电源管理"},
        ],
        "automation_roles": ["security_lock"],
        "svg": "<rect x='7' y='13' width='18' height='14' rx='3' fill='#e2e8f0' stroke='#334155' stroke-width='1.8'/><path d='M11 13v-3a5 5 0 0 1 10 0v3' fill='none' stroke='#334155' stroke-width='1.8'/><circle cx='16' cy='20' r='2' fill='#0f172a'/>",
        "caps": {"locked": [True, False], "auto_lock": [True, False]},
        "cap_meta": {
            "locked": {"label": "门锁锁定", "kind": "bool", "true_label": "已上锁", "false_label": "已开锁", "default": True},
            "auto_lock": {"label": "离门自动上锁", "kind": "bool", "default": True},
        },
    },
    "outlet": {
        "name": "智能插座",
        "matter": "Smart Plug · Cluster 0x0006",
        "category": "power",
        "risk_level": "normal",
        "mark": "插",
        "w": 22,
        "h": 18,
        "height3d": 8,
        "color": "#e2e8f0",
        "lumens_gain": 0,
        "clusters": [{"id": "0x0006", "name": "通断控制"}],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["power_outlet"],
        "svg": "<rect x='6' y='6' width='20' height='20' rx='5' fill='#f8fafc' stroke='#475569' stroke-width='1.6'/><line x1='12' y1='13' x2='12' y2='18' stroke='#334155' stroke-width='1.8'/><line x1='20' y1='13' x2='20' y2='18' stroke='#334155' stroke-width='1.8'/>",
        "caps": {"power": [True, False], "eco_cut": [True, False]},
        "cap_meta": {
            "power": {"label": "供电开关", "kind": "bool", "default": False},
            "eco_cut": {"label": "待机断电保护", "kind": "bool", "default": True},
        },
    },
    "purifier": {
        "name": "空气净化器",
        "matter": "Air Purifier · Cluster 0x0202",
        "category": "air",
        "risk_level": "normal",
        "mark": "净",
        "w": 34,
        "h": 34,
        "height3d": 68,
        "color": "#d8ebe8",
        "lumens_gain": 0,
        "clusters": [
            {"id": "0x0006", "name": "开关控制"},
            {"id": "0x0202", "name": "风速档位"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["air_purifier"],
        "svg": "<rect x='7' y='5' width='18' height='22' rx='4' fill='#ecfeff' stroke='#0e7490' stroke-width='1.6'/><circle cx='16' cy='14' r='4.5' fill='none' stroke='#0891b2' stroke-width='1.5'/>",
        "caps": {
            "power": [True, False],
            "mode": ["自动", "睡眠", "强力"],
            "fan_level": [1, 5],
            "child_lock": [True, False],
        },
        "cap_meta": {
            "power": {"label": "电源", "kind": "bool", "default": False},
            "mode": {"label": "净化模式", "kind": "enum", "options": ["自动", "睡眠", "强力"], "default": "自动"},
            "fan_level": {"label": "风速档位", "kind": "range", "min": 1, "max": 5, "unit": "档", "default": 2},
            "child_lock": {"label": "面板童锁", "kind": "bool", "default": False},
        },
    },
    "dehumidifier": {
        "name": "除湿机",
        "matter": "Dehumidifier · Cluster 0x0405",
        "category": "air",
        "risk_level": "normal",
        "mark": "湿",
        "w": 34,
        "h": 28,
        "height3d": 58,
        "color": "#dbeafe",
        "lumens_gain": 0,
        "clusters": [
            {"id": "0x0006", "name": "开关控制"},
            {"id": "0x0405", "name": "湿度控制"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["dehumidifier"],
        "svg": "<rect x='7' y='5' width='18' height='22' rx='4' fill='#eff6ff' stroke='#1d4ed8' stroke-width='1.6'/><path d='M16 11c2.5 3.5 3.5 5 3.5 6.8a3.5 3.5 0 0 1-7 0c0-1.8 1-3.3 3.5-6.8z' fill='#60a5fa'/>",
        "caps": {
            "power": [True, False],
            "mode": ["自动", "连续", "干衣"],
            "target_rh": [35, 70],
        },
        "cap_meta": {
            "power": {"label": "电源", "kind": "bool", "default": False},
            "mode": {"label": "除湿模式", "kind": "enum", "options": ["自动", "连续", "干衣"], "default": "自动"},
            "target_rh": {"label": "目标湿度", "kind": "range", "min": 35, "max": 70, "unit": "%", "default": 50, "readonly_when": {"mode": "干衣"}},
        },
    },
    "humidifier": {
        "name": "加湿器",
        "matter": "Humidifier · Cluster 0x0405",
        "category": "air",
        "risk_level": "normal",
        "mark": "润",
        "w": 28,
        "h": 28,
        "height3d": 45,
        "color": "#e0f2fe",
        "lumens_gain": 0,
        "clusters": [
            {"id": "0x0006", "name": "开关控制"},
            {"id": "0x0405", "name": "湿度控制"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["humidifier"],
        "svg": "<ellipse cx='16' cy='18' rx='7' ry='8' fill='#e0f2fe' stroke='#0284c7' stroke-width='1.6'/><path d='M16 7v3M13 8l1 2M19 8l-1 2' stroke='#38bdf8' stroke-width='1.5'/>",
        "caps": {
            "power": [True, False],
            "mode": ["自动", "恒湿", "睡眠"],
            "target_rh": [40, 75],
        },
        "cap_meta": {
            "power": {"label": "电源", "kind": "bool", "default": False},
            "mode": {"label": "加湿模式", "kind": "enum", "options": ["自动", "恒湿", "睡眠"], "default": "恒湿"},
            "target_rh": {"label": "目标湿度", "kind": "range", "min": 40, "max": 75, "unit": "%", "default": 55},
        },
    },
    "floor_heat": {
        "name": "智能地暖",
        "matter": "Floor Heating · Cluster 0x0201",
        "category": "hvac",
        "risk_level": "normal",
        "mark": "暖",
        "w": 36,
        "h": 24,
        "height3d": 6,
        "color": "#fed7aa",
        "lumens_gain": 0,
        "clusters": [
            {"id": "0x0006", "name": "开关控制"},
            {"id": "0x0201", "name": "恒温控制"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["floor_heat"],
        "svg": "<rect x='6' y='8' width='20' height='16' rx='3' fill='#fff7ed' stroke='#c2410c' stroke-width='1.6'/><path d='M10 19c0-3 3-3 3-6M16 19c0-3 3-3 3-6M22 19c0-3 3-3 3-6' fill='none' stroke='#ea580c' stroke-width='1.5'/>",
        "caps": {
            "power": [True, False],
            "mode": ["舒适", "节能", "离家防冻"],
            "heat_temp": [16, 32],
        },
        "cap_meta": {
            "power": {"label": "电源", "kind": "bool", "default": False},
            "mode": {"label": "温控模式", "kind": "enum", "options": ["舒适", "节能", "离家防冻"], "default": "舒适"},
            "heat_temp": {"label": "水温/地温", "kind": "range", "min": 16, "max": 32, "unit": "°C", "default": 24, "readonly_when": {"mode": "离家防冻"}},
        },
    },
    "fan": {
        "name": "智能落地扇",
        "matter": "Smart Fan · Cluster 0x0202",
        "category": "hvac",
        "risk_level": "normal",
        "mark": "扇",
        "w": 36,
        "h": 36,
        "height3d": 96,
        "color": "#d1fae5",
        "lumens_gain": 0,
        "clusters": [
            {"id": "0x0006", "name": "开关控制"},
            {"id": "0x0202", "name": "风速控制"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["fan"],
        "svg": "<circle cx='16' cy='13' r='7.5' fill='#ecfdf5' stroke='#047857' stroke-width='1.6'/><circle cx='16' cy='13' r='2' fill='#047857'/><line x1='16' y1='20.5' x2='16' y2='27' stroke='#047857' stroke-width='1.8'/>",
        "caps": {
            "power": [True, False],
            "mode": ["直吹", "自然风", "睡眠风"],
            "fan_speed": [1, 4],
            "oscillate": [True, False],
        },
        "cap_meta": {
            "power": {"label": "电源", "kind": "bool", "default": False},
            "mode": {"label": "送风模式", "kind": "enum", "options": ["直吹", "自然风", "睡眠风"], "default": "自然风"},
            "fan_speed": {"label": "风速档位", "kind": "range", "min": 1, "max": 4, "unit": "档", "default": 2},
            "oscillate": {"label": "左右摇头", "kind": "bool", "default": True},
        },
    },
    "speaker": {
        "name": "智能音箱",
        "matter": "Smart Speaker · Cluster 0x050C",
        "category": "media",
        "risk_level": "normal",
        "mark": "音",
        "w": 22,
        "h": 22,
        "height3d": 26,
        "color": "#ddd6fe",
        "lumens_gain": 0,
        "clusters": [
            {"id": "0x0006", "name": "开关控制"},
            {"id": "0x050C", "name": "媒体音频"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["media"],
        "svg": "<rect x='8' y='6' width='16' height='20' rx='6' fill='#f5f3ff' stroke='#6d28d9' stroke-width='1.6'/><circle cx='16' cy='14' r='3.2' fill='#8b5cf6'/>",
        "caps": {
            "power": [True, False],
            "volume": [0, 100],
            "mute": [True, False],
        },
        "cap_meta": {
            "power": {"label": "电源", "kind": "bool", "default": True},
            "volume": {"label": "音量", "kind": "range", "min": 0, "max": 100, "unit": "%", "default": 45, "readonly_when": {"mute": True}},
            "mute": {"label": "静音", "kind": "bool", "default": False},
        },
    },
    "vacuum": {
        "name": "扫拖机器人",
        "matter": "Robot Vacuum · Cluster 0x0054",
        "category": "appliance",
        "risk_level": "normal",
        "mark": "扫",
        "w": 36,
        "h": 36,
        "height3d": 10,
        "color": "#e5e7eb",
        "lumens_gain": 0,
        "clusters": [
            {"id": "0x0006", "name": "开关控制"},
            {"id": "0x0054", "name": "清洁路径"},
        ],
        "participation": {"cap": "power", "on": True, "off": False},
        "automation_roles": ["cleaning"],
        "svg": "<circle cx='16' cy='16' r='9' fill='#f3f4f6' stroke='#374151' stroke-width='1.7'/><circle cx='16' cy='12' r='2.2' fill='#111827'/>",
        "caps": {
            "power": [True, False],
            "mode": ["自动清扫", "沿边", "回充"],
            "suction": ["轻柔", "标准", "强力"],
        },
        "cap_meta": {
            "power": {"label": "清扫运行", "kind": "bool", "default": False},
            "mode": {"label": "工作模式", "kind": "enum", "options": ["自动清扫", "沿边", "回充"], "default": "回充"},
            "suction": {"label": "吸力档位", "kind": "enum", "options": ["轻柔", "标准", "强力"], "default": "标准"},
        },
    },
}


class DeviceLayerService:
    """Manages configuration-driven device templates and simulated execution."""

    def __init__(self, repo: IHomeRepository):
        self.repo = repo
        self._catalog = None

    @staticmethod
    def _enrich_matter_metadata(code: str, spec: dict) -> dict:
        """Backfill Matter-like clusters, participation, and automation_roles onto persisted or custom types."""
        base = DEFAULT_DEVICE_TYPES.get(code)
        out = dict(spec)
        caps = out.get("caps") or {}
        cap_meta = dict(out.get("cap_meta") or {})
        if base:
            out.setdefault("clusters", base.get("clusters", []))
            out.setdefault("risk_level", base.get("risk_level", "normal"))
            if "participation" in base and "participation" not in out:
                out["participation"] = dict(base["participation"])
            if code in ("floor_heat", "fan"):
                # Older catalogs grouped these under the air-conditioner role.
                out["automation_roles"] = list(base["automation_roles"])
            else:
                out.setdefault("automation_roles", list(base.get("automation_roles", [])))
            for ck, cm in base.get("cap_meta", {}).items():
                if ck in cap_meta:
                    cap_meta[ck] = {**cm, **cap_meta[ck]}
                elif ck in caps:
                    cap_meta[ck] = dict(cm)
        else:
            out.setdefault("risk_level", "high" if code in ("lock", "camera") else "normal")
            if "participation" not in out and caps and code != "lock":
                if "power" in caps:
                    out["participation"] = {"cap": "power", "on": True, "off": False}
                elif "position" in caps:
                    out["participation"] = {"cap": "position", "on": 80, "off": 0}
            if "clusters" not in out:
                cl = []
                if "power" in caps:
                    cl.append({"id": "0x0006", "name": "开关控制"})
                if "locked" in caps:
                    cl.append({"id": "0x0101", "name": "门锁控制"})
                if "level" in caps:
                    cl.append({"id": "0x0008", "name": "亮度控制"})
                if "color_temp" in caps:
                    cl.append({"id": "0x0300", "name": "色温控制"})
                if "target" in caps or "heat_temp" in caps:
                    cl.append({"id": "0x0201", "name": "恒温控制"})
                if "fan_speed" in caps or "fan_level" in caps:
                    cl.append({"id": "0x0202", "name": "风速控制"})
                if "position" in caps:
                    cl.append({"id": "0x0102", "name": "窗帘开合"})
                if "target_rh" in caps:
                    cl.append({"id": "0x0405", "name": "湿度控制"})
                if "volume" in caps:
                    cl.append({"id": "0x050C", "name": "媒体音频"})
                if "suction" in caps:
                    cl.append({"id": "0x0054", "name": "清洁路径"})
                out["clusters"] = cl
            if "automation_roles" not in out:
                roles = []
                name_s = str(out.get("name", ""))
                cat = str(out.get("category", ""))
                if code == "lock" or "locked" in caps or "门锁" in name_s:
                    roles.append("security_lock")
                if code == "outlet" or cat == "power" or "插座" in name_s:
                    roles.append("power_outlet")
                if code == "vacuum" or "suction" in caps or "扫" in name_s:
                    roles.append("cleaning")
                if code == "speaker" or "volume" in caps or cat == "media":
                    roles.append("media")
                if code == "purifier" or "fan_level" in caps or "净化" in name_s:
                    roles.append("air_purifier")
                if code == "dehumidifier" or ("target_rh" in caps and "除湿" in name_s):
                    roles.append("dehumidifier")
                if code == "humidifier" or ("target_rh" in caps and "加湿" in name_s):
                    roles.append("humidifier")
                if code == "floor_heat" or "heat_temp" in caps or "地暖" in name_s:
                    roles.append("floor_heat")
                if "position" in caps or cat == "shade":
                    roles.append("shade")
                if cat == "lighting" or "level" in caps:
                    roles.append("lighting")
                if cat == "hvac" or "target" in caps or "fan_speed" in caps:
                    roles.append("hvac")
                out["automation_roles"] = roles
        # Ensure every capability has basic cap_meta for generic UI & LLM harness introspection
        default_labels = {
            "power": "开关", "locked": "门锁锁定", "auto_lock": "自动上锁",
            "eco_cut": "待机断电", "child_lock": "童锁", "oscillate": "摇头",
            "mute": "静音", "volume": "音量", "fan_level": "风速档位",
            "fan_speed": "风速", "target_rh": "目标湿度", "heat_temp": "地暖温度",
            "suction": "吸力", "mode": "模式", "level": "亮度", "target": "目标温度",
            "position": "开合", "color_temp": "色温", "pan": "云台视角", "night_vision": "红外夜视",
        }
        for ck, dom in caps.items():
            if ck not in cap_meta and isinstance(dom, list) and dom:
                if isinstance(dom[0], bool):
                    cap_meta[ck] = {"label": default_labels.get(ck, ck), "kind": "bool", "default": bool(dom[0]) and False}
                elif type(dom[0]) in (int, float):
                    cap_meta[ck] = {"label": default_labels.get(ck, ck), "kind": "range", "min": dom[0], "max": dom[1], "default": dom[0]}
                else:
                    cap_meta[ck] = {"label": default_labels.get(ck, ck), "kind": "enum", "options": list(dom), "default": dom[0]}
        out["cap_meta"] = cap_meta
        return out

    def get_types(self) -> dict[str, dict]:
        # Shared read-only descriptors. Registration is the only catalog mutation.
        if self._catalog is None:
            self._catalog = {code: self._enrich_matter_metadata(code, spec)
                             for code, spec in self.repo.read_types().items()}
        return self._catalog

    def supports_actions(self, spec: dict, values: dict) -> bool:
        """Do not partially power an appliance that cannot perform the requested mode."""
        domains = spec.get("caps", {})
        metadata = spec.get("cap_meta", {})
        for cap, value in values.items():
            field = metadata.get(cap, {})
            if field.get("readonly") or field.get("writable") is False:
                return False
            if not self.valid_cap_value(domains.get(cap), value):
                return False
            if any(values.get(k) == v for k, v in field.get("readonly_when", {}).items()):
                return False
        return bool(values)

    def register_type(self, body: dict) -> dict:
        """Dynamic configuration-driven registration of a new device type (F2 OCP)."""
        code = body.get("code")
        name = body.get("name")
        if not good_id(code) or code == "scanned":
            raise Problem("设备类型编码需为 1–80 位字母、数字、下划线或连字符。")
        if not good_name(name):
            raise Problem("请输入有效的设备类型中文名称。")
        w = body.get("w", 46)
        h = body.get("h", 42)
        if not is_num(w, 12, 400) or not is_num(h, 12, 400):
            raise Problem("默认尺寸需在 12–400 厘米之间。")

        raw_caps = body.get("capabilities")
        if not isinstance(raw_caps, list) or len(raw_caps) > 8:
            raise Problem("能力定义列表需为 0–8 项数组。")

        caps: dict[str, list] = {}
        cap_meta: dict[str, dict] = {}
        for c in raw_caps:
            if not isinstance(c, dict) or not good_id(c.get("key")) or not good_name(c.get("label")):
                raise Problem("能力项需包含合法的键名 key 与显示名 label。")
            key = c["key"]
            kind = c.get("kind", "bool")
            if kind == "bool":
                caps[key] = [True, False]
                cap_meta[key] = {"label": c["label"], "kind": "bool", "default": bool(c.get("default", False))}
            elif kind == "range":
                lo, hi = c.get("min", 0), c.get("max", 100)
                if not is_num(lo, -50, 5000) or not is_num(hi, -50, 5000) or lo >= hi:
                    raise Problem(f"能力 {key} 的取值范围下限必须小于上限。")
                caps[key] = [int(lo) if float(lo).is_integer() else lo, int(hi) if float(hi).is_integer() else hi]
                cap_meta[key] = {
                    "label": c["label"], "kind": "range",
                    "min": caps[key][0], "max": caps[key][1],
                    "unit": str(c.get("unit", ""))[:12],
                    "default": c.get("default", caps[key][0]),
                }
            elif kind == "enum":
                opts = c.get("options")
                if not isinstance(opts, list) or not (2 <= len(opts) <= 8) or not all(good_name(x) for x in opts):
                    raise Problem(f"枚举能力 {key} 需提供 2–8 个有效选项。")
                caps[key] = [str(x).strip() for x in opts]
                cap_meta[key] = {
                    "label": c["label"], "kind": "enum",
                    "options": caps[key], "default": caps[key][0],
                }
            else:
                raise Problem(f"不支持的能力数据类型：{kind}")

        spec = self._enrich_matter_metadata(code, {
            "name": name.strip(),
            "matter": str(body.get("matter", "Custom Matter Cluster"))[:48],
            "category": str(body.get("category", "appliance"))[:24],
            "mark": str(body.get("mark", "◈"))[:2] or "◈",
            "w": w,
            "h": h,
            "height3d": body.get("height3d", 55) if is_num(body.get("height3d", 55), 8, 260) else 55,
            "color": str(body.get("color", "#c7d9d8"))[:16],
            "lumens_gain": body.get("lumens_gain", 0) if is_num(body.get("lumens_gain", 0), 0, 800) else 0,
            "svg": "<rect x='5' y='5' width='22' height='22' rx='5' fill='#e0f2fe' stroke='#0369a1' stroke-width='1.6'/><circle cx='16' cy='16' r='4' fill='#0284c7'/>",
            "caps": caps,
            "cap_meta": cap_meta,
        })
        self.repo.save_type(code, spec)
        self._catalog = None
        return {code: spec}

    @staticmethod
    def ensure_defaults(item: dict, type_spec: dict | None) -> None:
        if not type_spec:
            return
        meta_map = type_spec.get("cap_meta", {})
        for k, domain in type_spec.get("caps", {}).items():
            if k not in item:
                if k in meta_map and "default" in meta_map[k]:
                    item[k] = meta_map[k]["default"]
                elif isinstance(domain[0], bool):
                    item[k] = False
                else:
                    item[k] = domain[0]

    @staticmethod
    def valid_cap_value(domain: list | None, value: object) -> bool:
        if not domain:
            return False
        if isinstance(domain[0], bool):
            return type(value) is bool
        if type(domain[0]) in (int, float):
            return is_num(value, domain[0], domain[1])
        return isinstance(value, str) and value in domain

    @staticmethod
    def simulate_latency(outcome: str) -> None:
        """Simulate realistic LAN IoT round-trip outside DB lock."""
        if outcome == "timeout":
            time.sleep(0.65)
        else:
            time.sleep(0.06)

    @staticmethod
    def execute_simulated(item: dict, capability: str, value: object, outcome: str = "ok") -> dict:
        """Execute atomic capability write on simulated device instance."""
        now_str = time.strftime("%H:%M:%S")
        desired = {**(item.get("desired") or {}), capability: value}
        item["desired"] = desired

        if outcome == "ok":
            item[capability] = value
            item["online"] = True
            item["last_status"] = "ok"
            item["updated_at"] = now_str
            return {"status": "ok", "staged": bool(capability != "power" and item.get("power") is False)}
        if outcome == "offline":
            item["online"] = False
            item["last_status"] = "offline"
            return {"status": "offline", "staged": False}
        if outcome == "timeout":
            item["last_status"] = "timeout"
            return {"status": "timeout", "staged": False}
        item["last_status"] = "fail"
        return {"status": "fail", "staged": False}
