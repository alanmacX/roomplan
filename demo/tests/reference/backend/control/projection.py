from __future__ import annotations

import json
import time
from backend.common import Problem, room_for_item


ROLE_POLICIES = {
    "admin": {
        "label": "家庭成员",
        "can_edit_layout": True,
        "can_manage_types": True,
        "can_import_export": True,
        "allowed_zones": {"public", "rest", "work", "guest"},
        "hide_private_occupancy": False,
    },
    "member": {
        "label": "家庭成员",
        "can_edit_layout": True,
        "can_manage_types": True,
        "can_import_export": True,
        "allowed_zones": {"public", "rest", "work", "guest"},
        "hide_private_occupancy": False,
    },
    "guest": {
        "label": "访客模式",
        "can_edit_layout": False,
        "can_manage_types": False,
        "can_import_export": False,
        "allowed_zones": {"public", "guest"},
        "hide_private_occupancy": True,
    },
}


class SnapshotProjection:
    def check_edit_permission(self, role: str) -> None:
        if not ROLE_POLICIES.get(role, ROLE_POLICIES["guest"])["can_edit_layout"]:
            raise Problem("访客模式无权修改，请先切回家庭成员。", 403)

    def check_room_access(self, role: str, plan: dict, item: dict) -> dict | None:
        room = room_for_item(plan, item)
        policy = ROLE_POLICIES.get(role, ROLE_POLICIES["guest"])
        zone = (room or {}).get("zone", "public")
        if zone not in policy["allowed_zones"]:
            raise Problem(f"访客模式下不能操作「{room['name'] if room else zone}」。", 403)
        return room

    @staticmethod
    def guest_events(events, visible):
        return [{**ev, "actor": None, "actor_redacted": True, "actor_remaining_sec": 0,
                 "message": ev["message"].removeprefix(f"{ev['actor']} · ")}
                for ev in events if ev["device"] in visible
                and "主卧" not in ev["message"] and "长辈" not in ev["message"]]

    def project_snapshot(self, key: str, role: str = "admin", model_override: dict | None = None) -> dict:
        m = model_override if model_override is not None else self.repo.read_model(key)
        policy = ROLE_POLICIES.get(role, ROLE_POLICIES["guest"])
        types = self.device_layer.get_types()
        scenes = {} if role == "guest" else self.repo.read_scenes(key)
        automations = [] if role == "guest" else self.repo.read_automations(key)
        events = self.repo.query_events(key, limit=18)

        now = time.time()
        clim = m.get("climate", {})
        is_stale = bool(clim.get("stale_sim")) or (now - float(clim.get("updated_ts", now)) > float(clim.get("ttl", 300)))

        # Compute estimated ambient lux (deducting artificial lamp gain to prevent self-excitation)
        total_lux = float(clim.get("lux", 110))
        lamp_gain = 0.0
        for it in m["plan"]["items"]:
            tspec = types.get(it.get("type"), {})
            if it.get("power") and tspec.get("lumens_gain", 0) > 0:
                lvl = float(it.get("level", 100)) / 100.0
                lamp_gain += tspec["lumens_gain"] * lvl
        ambient_lux = round(max(0.0, total_lux - lamp_gain * 0.45), 1)

        plan_out = json.loads(json.dumps(m["plan"]))
        occupied_out = dict(m.get("occupied", {}))

        now = time.time()
        g_pass = m.get("guest_pass")
        if isinstance(g_pass, dict) and g_pass.get("active") and float(g_pass.get("expires_at", 0)) <= now:
            g_pass = None
        g_reqs = [r for r in (m.get("guest_requests") or []) if now - float(r.get("created_at", 0)) < 3600 * 6]

        hidden_room_ids = set()
        if policy["hide_private_occupancy"]:
            if isinstance(g_pass, dict) and g_pass.get("active") and g_pass.get("allowed_rooms"):
                allowed_rids = set(g_pass["allowed_rooms"])
                hidden_room_ids = {r["id"] for r in plan_out["rooms"] if r["id"] not in allowed_rids}
            else:
                hidden_room_ids = {r["id"] for r in plan_out["rooms"] if r.get("zone") not in policy["allowed_zones"]}
            for r in plan_out["rooms"]:
                if r["id"] in hidden_room_ids:
                    r["restricted"] = True
            plan_out["items"] = [
                it for it in plan_out["items"]
                if it.get("type") != "camera"
                and (room_for_item(plan_out, it) or {}).get("id") not in hidden_room_ids
            ]
            for rid in hidden_room_ids:
                occupied_out.pop(rid, None)
            g_reqs = []
            if g_pass:
                g_pass = {k: g_pass[k] for k in ("active", "expires_at", "wifi_note", "temp_bounds", "allow_voice")
                          if k in g_pass}
            visible = {it["id"] for it in plan_out["items"]}
            events = self.guest_events(events, visible)

        # Project device-scoped mixed-initiative overrides & two-stage grace pre-dimming states
        dev_ovs_raw = m.get("device_overrides", {})
        visible_item_ids = {it["id"] for it in plan_out["items"]}
        device_overrides_out = {
            did: ({k: v for k, v in info.items() if k not in ("actor_id", "actor_name")}
                  if role == "guest" else info)
            for did, info in dev_ovs_raw.items()
            if did in visible_item_ids and isinstance(info, dict)
        }
        PINNED_THRESHOLD = now + 7200
        active_overrides = {
            rid: (-1 if exp >= PINNED_THRESHOLD else max(1, int(round(exp - now))))
            for rid, exp in m.get("overrides", {}).items()
            if exp > now and rid not in hidden_room_ids
        }
        for did, info in device_overrides_out.items():
            rid = info.get("room_id")
            if rid and rid not in active_overrides:
                active_overrides[rid] = -1 if info.get("kind") == "pinned" else 1

        active_due = {}
        grace_rooms = {}
        for rid, due_entry in m.get("due", {}).items():
            exp = due_entry["exp"] if isinstance(due_entry, dict) else float(due_entry)
            if exp > now and rid not in hidden_room_ids:
                rem = max(1, int(round(exp - now)))
                active_due[rid] = rem
                if isinstance(due_entry, dict) and due_entry.get("stage") == "grace":
                    grace_rooms[rid] = rem

        return {
            "plan": plan_out,
            "rev": m["rev"],
            "seq": m["seq"],
            "mode": m["mode"],
            "security": m.get("security", "disarmed"),
            "members": [] if role == "guest" else list(m.get("members") or []),
            "active_member_id": None if role == "guest" else m.get("active_member_id"),
            "conflict_notice": None if role == "guest" else m.get("conflict_notice"),
            "active_activities": {} if role == "guest" else {
                sid: {"id": sid, "name": info.get("name", sid), "rooms": info.get("rooms", [])}
                for sid, info in (m.get("active_activities") or {}).items()
            },
            "guest_pass": g_pass if (isinstance(g_pass, dict) and g_pass.get("active")) else None,
            "guest_requests": g_reqs,
            "inspection_alert": None if role == "guest" else m.get("inspection_alert"),
            "undo_stack": [] if role == "guest" else (m.get("undo_stack") or [])[:6],
            "occupied": occupied_out,
            "overrides": active_overrides,
            "device_overrides": device_overrides_out,
            "due": active_due,
            "grace_rooms": grace_rooms,
            "climate": {**clim, "is_stale": is_stale, "ambient_lux": ambient_lux},
            "delay": m.get("delay", 6),
            "override_ttl": m.get("override_ttl", 15),
            "last_explanation": "" if role == "guest" else m.get("last_explanation", ""),
            "scenes": scenes,
            "automations": automations,
            "events": events,
            "mountOrigin": self.mount_origin,
            "role": role,
            "roleLabel": policy["label"],
            "permissions": {
                "canEditLayout": policy["can_edit_layout"],
                "canManageTypes": policy["can_manage_types"],
                "canImportExport": policy["can_import_export"],
                "allowedZones": sorted(policy["allowed_zones"]),
            },
        }
