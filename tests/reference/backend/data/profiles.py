from __future__ import annotations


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
