"""Live Outdoor Weather & Air Quality Provider (Open-Meteo, zero API key, graceful offline fallback)."""
from __future__ import annotations

import json
import math
import time
import urllib.request

_CACHE: dict = {"ts": 0.0, "data": None}
_CACHE_TTL = 900.0  # 15 minutes

_WMO_MAP = {
    0: "晴", 1: "晴", 2: "多云", 3: "阴",
    45: "雾", 48: "雾",
    51: "小雨", 53: "小雨", 55: "雨",
    61: "小雨", 63: "雨", 65: "大雨",
    71: "雪", 73: "雪", 75: "雪",
    80: "阵雨", 81: "阵雨", 82: "大雨",
    95: "雷阵雨",
}


def compute_solar_lux(hour_float: float, weather_cond: str = "晴") -> int:
    """Compute realistic continuous outdoor-driven indoor natural lux from 24h clock & weather."""
    h = float(hour_float) % 24.0
    # Sun above horizon roughly 06:00 to 18:45, peaking smoothly around 12:30
    if h < 5.5 or h > 19.3:
        base_lux = 14.0
    else:
        angle = math.sin(((h - 5.5) / (19.3 - 5.5)) * math.pi)
        base_lux = 18.0 + (angle ** 1.35) * 560.0
    weather_mul = {
        "晴": 1.0,
        "多云": 0.76,
        "阴": 0.52,
        "雾": 0.48,
        "小雨": 0.42,
        "阵雨": 0.40,
        "雨": 0.35,
        "大雨": 0.28,
        "雷阵雨": 0.24,
        "雪": 0.60,
    }.get(weather_cond, 0.85)
    return int(round(max(10.0, base_lux * weather_mul)))


def hour_to_tod(hour_float: float) -> str:
    h = float(hour_float) % 24.0
    if 5.5 <= h < 9.0:
        return "morning"
    if 9.0 <= h < 17.0:
        return "day"
    if 17.0 <= h < 19.5:
        return "dusk"
    return "night"


def fetch_live_weather(lat: float = 31.23, lon: float = 121.47, city: str = "上海") -> dict:
    """Fetch live outdoor temperature, humidity, weather condition, and PM2.5 from Open-Meteo."""
    now = time.time()
    if _CACHE["data"] and (now - _CACHE["ts"] < _CACHE_TTL):
        return dict(_CACHE["data"])

    fallback = {
        "city": city,
        "outdoor": 24.5,
        "outdoor_humidity": 62,
        "weather": "多云",
        "pm25": 36,
        "live": False,
        "updated_ts": now,
    }
    try:
        w_url = (
            f"https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}"
            "&current=temperature_2m,relative_humidity_2m,weather_code&timezone=auto"
        )
        req = urllib.request.Request(w_url, headers={"User-Agent": "SmartHomeHub/1.0"})
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            w_data = json.loads(resp.read().decode("utf-8")).get("current", {})

        pm25_val = 35
        try:
            a_url = (
                f"https://air-quality-api.open-meteo.com/v1/air-quality?latitude={lat}&longitude={lon}"
                "&current=pm2_5&timezone=auto"
            )
            req_a = urllib.request.Request(a_url, headers={"User-Agent": "SmartHomeHub/1.0"})
            with urllib.request.urlopen(req_a, timeout=2.0) as resp_a:
                a_data = json.loads(resp_a.read().decode("utf-8")).get("current", {})
                if a_data.get("pm2_5") is not None:
                    pm25_val = int(round(float(a_data["pm2_5"])))
        except Exception:
            pass

        wcode = int(w_data.get("weather_code", 2))
        result = {
            "city": city,
            "outdoor": round(float(w_data.get("temperature_2m", 24.5)), 1),
            "outdoor_humidity": int(round(float(w_data.get("relative_humidity_2m", 62)))),
            "weather": _WMO_MAP.get(wcode, "多云"),
            "pm25": pm25_val,
            "live": True,
            "updated_ts": now,
        }
        _CACHE["data"] = result
        _CACHE["ts"] = now
        return dict(result)
    except Exception:
        _CACHE["data"] = fallback
        _CACHE["ts"] = now
        return fallback
