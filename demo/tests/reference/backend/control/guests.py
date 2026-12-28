from __future__ import annotations

import secrets
import time
from backend.common import Problem


class GuestAccess:
    def create_guest_pass(self, key: str, m: dict, body: dict, role: str) -> dict:
        self.check_edit_permission(role)
        preset = str(body.get("preset", "party"))
        if preset not in ("party", "stay", "service"):
            preset = "party"
        rooms = m["plan"].get("rooms", [])
        if preset == "stay":
            default_rooms = [r["id"] for r in rooms if r.get("zone") in ("public", "guest")]
            default_hours, default_label, temp_bounds, allow_voice = 48, "亲友留宿", [22, 27], True
        elif preset == "service":
            default_rooms = [r["id"] for r in rooms if r.get("zone") == "public"]
            default_hours, default_label, temp_bounds, allow_voice = 2, "家政服务", [24, 27], False
        else:
            default_rooms = [r["id"] for r in rooms if r.get("zone") == "public"]
            default_hours, default_label, temp_bounds, allow_voice = 4, "朋友聚会", [23, 27], True

        allowed_rooms = body.get("allowed_rooms")
        if not isinstance(allowed_rooms, list) or not allowed_rooms:
            allowed_rooms = default_rooms
        valid_rids = {r["id"] for r in rooms}
        allowed_rooms = [rid for rid in allowed_rooms if rid in valid_rids] or default_rooms

        hours = max(1, min(168, int(body.get("hours", default_hours))))
        pin = str(body.get("pin", "")).strip()
        if not (pin.isdigit() and len(pin) == 4 and pin not in ("2468", "1357", "0000")):
            while True:
                cand = f"{secrets.randbelow(9000) + 1000}"
                if cand not in ("2468", "1357", "0000"):
                    pin = cand
                    break

        now = time.time()
        gp = {
            "pass_id": "gp_" + secrets.token_hex(3),
            "preset": preset,
            "label": str(body.get("label", default_label)).strip() or default_label,
            "pin": pin,
            "allowed_rooms": allowed_rooms,
            "temp_bounds": temp_bounds,
            "allow_voice": allow_voice,
            "allow_camera": False,
            "wifi_note": str(body.get("wifi_note", "Home_5G")).strip()[:40],
            "linked_scene_id": body.get("linked_scene_id") or None,
            "created_at": now,
            "expires_at": now + hours * 3600,
            "active": True,
        }
        m["guest_pass"] = gp
        m["guest_requests"] = []
        self.repo.record_event(key, None, "ok", f"已生成访客通行证「{gp['label']}」（有效期 {hours} 小时）", source="guest")
        self.repo.write_model(key, m)
        return gp

    def revoke_guest_pass(self, key: str, m: dict, role: str) -> str | None:
        self.check_edit_permission(role)
        old = m.get("guest_pass")
        linked = old.get("linked_scene_id") if isinstance(old, dict) else None
        m["guest_pass"] = None
        m["guest_requests"] = []
        self.repo.record_event(key, None, "ok", "已结束访客接待并收回临时通行证", source="guest")
        self.repo.write_model(key, m)
        return linked

    def submit_guest_request(self, key: str, m: dict, body: dict) -> dict:
        summary = str(body.get("summary", "")).strip()[:80]
        actions = body.get("actions", [])
        if not summary or not isinstance(actions, list) or not actions:
            raise Problem("请填写具体的临时申请内容。")
        req = {
            "req_id": "gr_" + secrets.token_hex(3),
            "summary": summary,
            "actions": actions[:6],
            "status": "pending",
            "created_at": time.time(),
        }
        reqs = m.setdefault("guest_requests", [])
        reqs.insert(0, req)
        m["guest_requests"] = reqs[:12]
        self.repo.record_event(key, None, "ok", f"访客发起临时申请：{summary}", source="guest")
        self.repo.write_model(key, m)
        return req

    def review_guest_request(self, key: str, m: dict, req_id: str, approve: bool, role: str) -> dict:
        self.check_edit_permission(role)
        reqs = m.get("guest_requests") or []
        req = next((r for r in reqs if r.get("req_id") == req_id), None)
        if not req:
            raise Problem("找不到该访客申请。", 404)
        if req.get("status") != "pending":
            return req
        if approve:
            self.execute_action_batch(key, m, req.get("actions", []), role="admin", source="guest_grant", reason="主人审批单次放行")
            req["status"] = "granted"
            self.repo.record_event(key, None, "ok", f"已批准访客申请：{req['summary']}", source="guest")
        else:
            req["status"] = "denied"
            self.repo.record_event(key, None, "ok", f"已婉拒访客申请：{req['summary']}", source="guest")
        self.repo.write_model(key, m)
        return req
