"""Layer 1 (Backend): Presentation HTTP Adapter & Static Asset Gateway.

Wires together the 5 unidirectional layers:
    HTTP Handler -> Strategy (StrategyEngine / ButlerRouter)
                 -> Control (ControlLayerService)
                 -> Device (DeviceLayerService)
                 -> Data (SQLiteRepository)
"""
from __future__ import annotations

import argparse
import logging
from backend.strategy.rule_schema import RULE_SCHEMA
from backend.strategy.weather import fetch_live_weather
import hmac
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import threading
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlsplit

from backend.common import Problem, packed
from backend.control.service import ControlLayerService
from backend.data.repository import SQLiteRepository
from backend.device.registry import DEFAULT_DEVICE_TYPES, DeviceLayerService
from backend.strategy.butler import HomeHubButlerRouter
from backend.strategy.engine import StrategyEngine


class SmartHomeApp:
    """Dependency-injected container assembling the strict 5-layer architecture."""

    def __init__(self, root: Path, db_path: Path, admin_pin: str = "2468"):
        self.root = root
        self.repo = SQLiteRepository(
            db_path=db_path,
            seed_file=root / "data/seed.json",
            house_file=root / "assets/apple-roomplan/projected.js",
            default_types=DEFAULT_DEVICE_TYPES,
        )
        self.device_layer = DeviceLayerService(self.repo)
        self.control_layer = ControlLayerService(self.repo, self.device_layer, self.repo.mount_origin)
        self.strategy_layer = StrategyEngine(self.repo, self.control_layer)
        self.butler_router = HomeHubButlerRouter(self.control_layer, self.strategy_layer)

        self.pins = {
            admin_pin: "admin",
            "1357": "member",
            "0000": "guest",
        }
        self.sessions: dict[str, dict] = {}
        self.session_lock = threading.Lock()
        self.pairing_codes: dict[str, dict] = {
            "62198340": {
                "setup_code": "6219-8340",
                "code": "dehumidifier",
                "name": "新风除湿机",
                "category": "climate",
                "capabilities": [
                    {"key": "power", "label": "电源", "kind": "bool", "default": False},
                    {"key": "mode", "label": "运行模式", "kind": "enum", "options": ["自动", "除湿", "干衣", "静音"]},
                    {"key": "target_rh", "label": "目标湿度", "kind": "range", "min": 35, "max": 75, "unit": "%", "default": 50},
                ],
                "ts": time.time(),
            },
            "59103348": {
                "setup_code": "5910-3348",
                "code": "camera",
                "name": "智能室内摄像头",
                "category": "security",
                "capabilities": [
                    {"key": "power", "label": "镜头开关", "kind": "bool", "default": True},
                    {"key": "mode", "label": "看护模式", "kind": "enum", "options": ["实时看护", "移动侦测", "隐私遮蔽"]},
                    {"key": "pan", "label": "云台水平角", "kind": "range", "min": -60, "max": 60, "unit": "°", "default": 0},
                    {"key": "night_vision", "label": "红外夜视", "kind": "enum", "options": ["自动", "开启", "关闭"]},
                ],
                "ts": time.time(),
            },
            "90124401": {
                "setup_code": "9012-4401",
                "code": "lock",
                "name": "智能门锁",
                "category": "security",
                "ts": time.time(),
            },
            "71205508": {
                "setup_code": "7120-5508",
                "code": "outlet",
                "name": "智能插座",
                "category": "power",
                "ts": time.time(),
            },
            "33812094": {
                "setup_code": "3381-2094",
                "code": "fan",
                "name": "智能落地扇",
                "category": "hvac",
                "ts": time.time(),
            },
            "44189920": {
                "setup_code": "4418-9920",
                "code": "speaker",
                "name": "智能音箱",
                "category": "media",
                "ts": time.time(),
            },
            "66507183": {
                "setup_code": "6650-7183",
                "code": "vacuum",
                "name": "扫拖机器人",
                "category": "appliance",
                "ts": time.time(),
            },
            "51428830": {
                "setup_code": "5142-8830",
                "code": "humidifier",
                "name": "智能加湿器",
                "category": "air",
                "ts": time.time(),
            },
            "77319042": {
                "setup_code": "7731-9042",
                "code": "purifier",
                "name": "空气净化器",
                "category": "air",
                "ts": time.time(),
            },
            "88401265": {
                "setup_code": "8840-1265",
                "code": "floor_heat",
                "name": "智能地暖",
                "category": "hvac",
                "ts": time.time(),
            },
        }
        self.latest_pairing_code: str = "62198340"


class SmartHomeHTTPHandler(BaseHTTPRequestHandler):
    server_version = "SmartHome5Layer/2.0"

    def log_message(self, *args) -> None:
        if getattr(self.server, "verbose", False):
            super().log_message(*args)

    def send_json(self, data: object, status: int = 200, headers: tuple = ()) -> None:
        pay = packed(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(pay)))
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(pay)

    def send_text(self, text: str, content_type: str = "text/csv; charset=utf-8", filename: str | None = None) -> None:
        pay = text.encode("utf-8-sig")
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(pay)))
        self.end_headers()
        self.wfile.write(pay)

    def current_session(self) -> tuple[str | None, str]:
        app: SmartHomeApp = self.server.app
        try:
            c = SimpleCookie(self.headers.get("Cookie", ""))
            tok = c["home_demo"].value
        except (KeyError, ValueError):
            return None, "guest"
        with app.session_lock:
            sess = app.sessions.get(tok)
            if sess and sess["exp"] > time.time():
                return tok, sess["role"]
        return None, "guest"

    def read_json_body(self) -> dict:
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not (0 < n <= 6 * 1024 * 1024):
                raise Problem("请求体大小无效。")
            data = json.loads(self.rfile.read(n))
            if isinstance(data, dict):
                return data
        except (ValueError, OverflowError):
            pass
        raise Problem("JSON 请求格式不正确。")

    def dispatch(self, method: str) -> None:
        app: SmartHomeApp = self.server.app
        parsed_url = urlsplit(self.path)
        path = unquote(parsed_url.path)
        query = parse_qs(parsed_url.query)

        try:
            if not path.startswith("/api/"):
                if method != "GET":
                    raise Problem("页面不存在。", 404)
                return self.serve_static(path)

            if method != "GET":
                origin = self.headers.get("Origin")
                if origin and urlsplit(origin).netloc != self.headers.get("Host"):
                    raise Problem("无效的跨站请求来源。", 403)

            tok, role = self.current_session()

            if path == "/api/pairing/devices" and method == "POST":
                body = self.read_json_body()
                name = str(body.get("name", "")).strip()
                dev_code = str(body.get("code", "")).strip() or f"dev_{secrets.token_hex(2)}"
                if not name:
                    raise Problem("请填写设备名称。")
                raw_digits = f"{secrets.randbelow(9000) + 1000}{secrets.randbelow(9000) + 1000}"
                setup_code = f"{raw_digits[:4]}-{raw_digits[4:]}"
                entry = {
                    "setup_code": setup_code,
                    "code": dev_code,
                    "name": name,
                    "category": str(body.get("category", "appliance")),
                    "w": body.get("w", 44),
                    "h": body.get("h", 38),
                    "capabilities": body.get("capabilities") or None,
                    "cap": body.get("cap"),
                    "ts": time.time(),
                }
                with app.session_lock:
                    app.pairing_codes[raw_digits] = entry
                    app.latest_pairing_code = raw_digits
                return self.send_json(entry)

            if path == "/api/pairing/qr" and method == "GET":
                code_q = (query.get("code", ["6219-8340"])[0]).strip()
                host = self.headers.get("Host") or "127.0.0.1:8768"
                payload = f"http://{host}/?pair={code_q}"
                import qrcode
                qr = qrcode.QRCode(version=None, error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=8, border=2)
                qr.add_data(payload)
                qr.make(fit=True)
                matrix = qr.get_matrix()
                n = len(matrix)
                rects = "".join(
                    f'<rect x="{x}" y="{y}" width="1" height="1" rx="0.2" fill="#1a242d"/>'
                    for y, row in enumerate(matrix) for x, cell in enumerate(row) if cell
                )
                svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n} {n}" shape-rendering="geometricPrecision"><rect width="{n}" height="{n}" fill="#ffffff"/>{rects}</svg>'
                return self.send_text(svg, content_type="image/svg+xml; charset=utf-8")

            if path == "/api/pairing/lookup" and method == "GET":
                code_q = (query.get("code", [""])[0]).strip()
                digits = re.sub(r"[^0-9]", "", code_q)
                with app.session_lock:
                    if query.get("latest", ["0"])[0] in ("1", "true") and app.latest_pairing_code:
                        hit = app.pairing_codes.get(app.latest_pairing_code)
                    else:
                        hit = app.pairing_codes.get(digits)
                if not hit:
                    raise Problem("未找到该配对码对应的设备，请先在设备配对页生成配对码。", 404)
                return self.send_json(hit)

            if path == "/api/status" and method == "GET":
                r_stat = app.butler_router.get_router_status() if hasattr(app.butler_router, "get_router_status") else {
                    "jev_online": False, "stage": "next_stage_reserved",
                }
                return self.send_json({
                    "service": "smart-home-demo",
                    "architecture": "5-layer",
                    "signedIn": tok is not None,
                    "role": role if tok else None,
                    "router_status": r_stat,
                })

            if path in ("/api/login", "/api/auth/login") and method == "POST":
                body = self.read_json_body()
                req_role = str(body.get("role", "")).strip().lower()
                provided = str(body.get("pin", body.get("passcode", ""))).strip()
                matched_role = None
                grant = {}
                if req_role in ("admin", "member") and not provided:
                    matched_role = "admin"
                else:
                    for pin_val, r_name in app.pins.items():
                        if hmac.compare_digest(provided, pin_val):
                            matched_role = r_name
                            break
                if not matched_role:
                    now_ts = time.time()
                    with app.repo.lock:
                        for pkey in app.repo.list_plan_keys():
                            gp = app.repo.read_model(pkey).get("guest_pass")
                            if isinstance(gp, dict) and gp.get("active") and float(gp.get("expires_at", 0)) > now_ts:
                                if hmac.compare_digest(provided, str(gp.get("pin", ""))):
                                    matched_role = "guest"
                                    grant = {"plan": pkey, "pass_id": gp["pass_id"]}
                                    break
                if not matched_role:
                    raise Problem("访客口令不正确或已过期（默认演示口令: 0000）。", 401)
                new_tok = secrets.token_urlsafe(24)
                with app.session_lock:
                    now = time.time()
                    app.sessions = {k: v for k, v in app.sessions.items() if v["exp"] > now}
                    app.sessions[new_tok] = {"role": matched_role, "exp": now + 3600 * 12, "actors": {}, "version": secrets.token_hex(6), **grant}
                return self.send_json(
                    {"signedIn": True, "role": matched_role},
                    headers=[("Set-Cookie", f"home_demo={new_tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200")]
                )

            if path == "/api/logout" and method == "POST":
                if tok:
                    with app.session_lock:
                        app.sessions.pop(tok, None)
                return self.send_json(
                    {"signedIn": False},
                    headers=[("Set-Cookie", "home_demo=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0")]
                )

            if not tok:
                raise Problem("请先输入家庭角色口令登录系统。", 401)

            if path in ("/api/types", "/api/device-types"):
                if method == "GET":
                    return self.send_json(app.device_layer.get_types())
                if method == "POST":
                    app.control_layer.check_edit_permission(role)
                    body = self.read_json_body()
                    with app.repo.lock, app.repo.db:
                        created = app.device_layer.register_type(body)
                        return self.send_json({"created": created, "types": app.device_layer.get_types()})

            match = re.fullmatch(r"/api/plans/(apartment|apple|custom|house)(?:/(.*))?", path)
            if not match:
                raise Problem("请求的 API 路径不存在。", 404)

            key, action = match.groups()
            body = self.read_json_body() if method in ("POST", "PUT") else {}

            # Simulate physical device communication latency outside DB lock
            if method == "POST" and action and re.fullmatch(r"devices/[A-Za-z0-9_-]{1,80}/command", action):
                app.device_layer.simulate_latency(str(body.get("outcome", "ok")))

            if action == "weather/sync" and method == "POST":
                app.control_layer.check_edit_permission(role)
                # Weather I/O must never hold the SQLite writer lock.
                body = {"reading": fetch_live_weather(city=str(body.get("city", "上海")))}

            if role == "guest" and action in ("scenes", "automations", "export"):
                app.control_layer.check_edit_permission(role)
            if role == "guest" and method != "GET" and not (
                    action in ("guest/requests", "butler/chat", "butler/confirm")
                    or (action and action.endswith("/command"))):
                app.control_layer.check_edit_permission(role)

            # CSV / JSON export endpoint
            if action == "export" and method == "GET":
                fmt = (query.get("format", ["csv"])[0]).lower()
                if fmt == "csv":
                    csv_text = app.control_layer.export_items_csv(key, role)
                    return self.send_text(csv_text, filename=f"{key}-assets.csv")
                with app.repo.lock:
                    snap = app.control_layer.project_snapshot(key, role)
                    if query.get("download", ["0"])[0] in ("1", "true"):
                        raw_json = json.dumps({"items": snap["plan"]["items"]}, ensure_ascii=False, indent=2)
                        return self.send_text(raw_json, "application/json; charset=utf-8", filename=f"{key}-assets.json")
                    return self.send_json(snap["plan"])

            with app.repo.lock, app.repo.db:
                result = self.plan_request(app, key, action, method, body, query, role, tok)
            # Serialize and send only after the transaction is committed.
            return self.send_json(result)

        except Problem as e:
            self.send_json({"error": str(e)}, e.status)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def plan_request(self, app, key, action, method, body, query, role, tok):
        with app.session_lock:
            session = app.sessions.get(tok)
        if not session:
            raise Problem("请先输入家庭角色口令登录系统。", 401)

        def version():
            return f"{session['version']}:{key}:{app.repo.revisions[key]}:{app.repo.catalog_revision}"

        if role != "guest" and action is None and method == "GET" and query.get("since") == [version()]:
            return {"unchanged": True}
        model = app.repo.read_model(key)
        if session.get("pass_id"):
            gp = model.get("guest_pass") or {}
            if (key != session["plan"] or gp.get("pass_id") != session["pass_id"]
                    or not gp.get("active") or gp.get("expires_at", 0) <= time.time()):
                raise Problem("访客口令不正确或已过期（默认演示口令: 0000）。", 403)

        if role == "guest" and action in ("butler/chat", "butler/confirm"):
            gp = model.get("guest_pass") or {}
            if gp.get("active") and gp.get("expires_at", 0) > time.time() and not gp.get("allow_voice", True):
                app.control_layer.check_edit_permission(role)

        actors = session["actors"]
        actor = actors.get(key, model.get("active_member_id"))
        if actor not in {member["id"] for member in model.get("members", [])}:
            actor = model.get("active_member_id")
        if role != "guest":
            if action == "butler/chat":
                body["active_member_id"] = actor
            if action == "scene" or (action and action.endswith(("/trigger", "/command"))):
                body["actor_id"] = actor
        result = self.handle_plan_action(app, key, model, action, method, body, query, role, tok)
        if action == "members/active" and method == "POST":
            actor = actors[key] = result["active_member_id"]
            session["version"] = secrets.token_hex(6)
        snap = result.get("snapshot", result)
        if "plan" in snap and "seq" in snap:
            if role != "guest" and any(m["id"] == actor for m in snap["members"]):
                snap["active_member_id"] = actor
            snap["version"] = version()
            snap["catalog_revision"] = app.repo.catalog_revision
            if role != "guest":
                snap["rule_schema"] = RULE_SCHEMA
        return result

    @staticmethod
    def handle_plan_action(app: SmartHomeApp, key: str, m: dict, action: str | None,
                           method: str, body: dict, query: dict, role: str, session_tok: str) -> dict:
        ctrl = app.control_layer
        strat = app.strategy_layer

        if action is None:
            if method == "GET":
                return ctrl.project_snapshot(key, role, model_override=m)
            if method == "PUT":
                warn = ctrl.replace_plan(key, m, body, role, on_after_change=strat.evaluate_ambient_and_occupancy)
                snap = ctrl.project_snapshot(key, role)
                if warn:
                    snap["warning"] = warn
                return snap

        if action == "mount" and method == "POST":
            item = ctrl.mount_ceiling_lamp(key, m, body, role, on_after_change=strat.evaluate_ambient_and_occupancy)
            return {"item": item, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "import/preview" and method == "POST":
            return ctrl.import_items_batch(key, m, body, role, dry_run=True)

        if action == "import" and method == "POST":
            count = ctrl.import_items_batch(key, m, body, role, dry_run=False)
            return {"imported": count, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "devices" and method == "POST":
            item = ctrl.add_device_to_room(key, m, body, role, on_after_change=strat.evaluate_ambient_and_occupancy)
            return {"item": item, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "scene" and method == "POST":
            info = strat.trigger_scene(
                key, m, str(body.get("mode", "normal")), role=role,
                active_room=body.get("active_room"), preview=bool(body.get("preview", False)),
                actor_id=body.get("actor_id"), force_whole_home=bool(body.get("force_whole_home", False))
            )
            sim_model = info.pop("sim_model", None)
            return {**info, **ctrl.project_snapshot(key, role, model_override=sim_model)}

        if action == "scenes/capture" and method == "POST":
            saved = strat.capture_room_as_scene(key, m, body, role)
            return {"scene": saved, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "scenes":
            if method == "GET":
                return {"scenes": app.repo.read_scenes(key)}
            if method == "POST":
                saved = strat.upsert_scene(key, body, role)
                return {"scene": saved, "snapshot": ctrl.project_snapshot(key, role)}

        scene_reset = re.fullmatch(r"scenes/([A-Za-z0-9_-]{1,80})/reset", action or "")
        if scene_reset and method == "POST":
            restored = strat.reset_scene(key, m, scene_reset.group(1), role)
            return {"scene": restored, "snapshot": ctrl.project_snapshot(key, role)}

        scene_exit = re.fullmatch(r"scenes/([A-Za-z0-9_-]{1,80})/exit", action or "")
        if scene_exit and method == "POST":
            info = strat.exit_activity(key, m, scene_exit.group(1), role=role)
            return {**info, "snapshot": ctrl.project_snapshot(key, role)}

        scene_del = re.fullmatch(r"scenes/([A-Za-z0-9_-]{1,80})", action or "")
        if scene_del and method == "DELETE":
            strat.delete_scene(key, scene_del.group(1), role)
            return ctrl.project_snapshot(key, role)

        scene_trig = re.fullmatch(r"scenes/([A-Za-z0-9_-]{1,80})/trigger", action or "")
        if scene_trig and method == "POST":
            is_prev = bool(body.get("preview", False))
            info = strat.trigger_scene(
                key, m, scene_trig.group(1), role=role,
                active_room=body.get("active_room"),
                preview=is_prev,
                draft=body.get("draft"),
                actor_id=body.get("actor_id"),
                force_whole_home=bool(body.get("force_whole_home", False)),
            )
            sim_m = info.pop("sim_model", None)
            snap = ctrl.project_snapshot(key, role, model_override=sim_m if is_prev else None)
            return {**info, "snapshot": snap}

        if action == "automations":
            if method == "GET":
                return {"automations": app.repo.read_automations(key)}
            if method == "POST":
                saved = strat.upsert_automation(key, body, role)
                return {"automation": saved, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "automations/reset" and method == "POST":
            rules = strat.reset_automations(key, role)
            return {"automations": rules, "snapshot": ctrl.project_snapshot(key, role)}

        auto_del = re.fullmatch(r"automations/([A-Za-z0-9_-]{1,80})", action or "")
        if auto_del and method == "DELETE":
            strat.delete_automation(key, auto_del.group(1), role)
            return ctrl.project_snapshot(key, role)

        if action == "weather/sync" and method == "POST":
            w = strat.sync_live_weather(key, m, reading=body["reading"])
            return {"weather": w, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "environment" and method == "POST":
            strat.update_environment(key, m, body)
            return ctrl.project_snapshot(key, role)

        if action == "members/preset" and method == "POST":
            members = strat.set_household_preset(key, m, str(body.get("preset", "family")), role=role)
            return {"members": members, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "members/active" and method == "POST":
            info = strat.set_active_member(key, m, str(body.get("member_id", "")), role=role, persist=False)
            return {**info, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "members" and method == "POST":
            mb = strat.upsert_member(key, m, body, role=role)
            return {"member": mb, "snapshot": ctrl.project_snapshot(key, role)}

        mb_apply = re.fullmatch(r"members/([A-Za-z0-9_-]{1,80})/apply", action or "")
        if mb_apply and method == "POST":
            info = strat.apply_member_comfort(key, m, mb_apply.group(1), room_id=body.get("room_id"), role=role)
            return {**info, "snapshot": ctrl.project_snapshot(key, role)}

        mb_ev = re.fullmatch(r"members/([A-Za-z0-9_-]{1,80})/event", action or "")
        if mb_ev and method == "POST":
            info = strat.member_event(key, m, mb_ev.group(1), str(body.get("event", "")), role=role)
            return {**info, "snapshot": ctrl.project_snapshot(key, role)}

        mb_del = re.fullmatch(r"members/([A-Za-z0-9_-]{1,80})", action or "")
        if mb_del and method == "DELETE":
            strat.delete_member(key, m, mb_del.group(1), role=role)
            return ctrl.project_snapshot(key, role)

        if action == "conflict/resolve" and method == "POST":
            info = strat.resolve_conflict(key, m, bool(body.get("accept")), role=role)
            return {**info, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "guest/pass":
            if method == "POST":
                gp = ctrl.create_guest_pass(key, m, body, role)
                if gp.get("linked_scene_id") and gp["linked_scene_id"] in app.repo.read_scenes(key):
                    strat.trigger_scene(key, m, gp["linked_scene_id"], role=role)
                return {"guest_pass": gp, "snapshot": ctrl.project_snapshot(key, role)}
            if method == "DELETE":
                linked = ctrl.revoke_guest_pass(key, m, role)
                if linked and linked in (m.get("active_activities") or {}):
                    strat.exit_activity(key, m, linked, role=role)
                return ctrl.project_snapshot(key, role)

        if action == "guest/requests" and method == "POST":
            req = ctrl.submit_guest_request(key, m, body)
            return {"request": req, "snapshot": ctrl.project_snapshot(key, role)}

        g_rev = re.fullmatch(r"guest/requests/([A-Za-z0-9_-]{1,80})/review", action or "")
        if g_rev and method == "POST":
            req = ctrl.review_guest_request(key, m, g_rev.group(1), bool(body.get("approve")), role)
            return {"request": req, "snapshot": ctrl.project_snapshot(key, role)}

        undo_m = re.fullmatch(r"undo/([A-Za-z0-9_-]{1,80})", action or "")
        if undo_m and method == "POST":
            info = ctrl.undo_change(key, m, undo_m.group(1), role)
            return {**info, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "inspect" and method == "POST":
            alert = strat.run_home_inspection(key, m, force=True)
            return {"alert": alert, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "inspect/apply" and method == "POST":
            info = strat.apply_inspection(key, m, role)
            return {**info, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "inspect/dismiss" and method == "POST":
            m["inspection_alert"] = None
            app.repo.write_model(key, m)
            return ctrl.project_snapshot(key, role)

        if action == "butler/chat" and method == "POST":
            reply = app.butler_router.handle_chat(key, m, body, role=role, session_key=session_tok)
            return {**reply, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "butler/confirm" and method == "POST":
            confirmed = ctrl.execute_confirmed_token(
                key, m, str(body.get("confirm_token", "")), role=role,
                scene_runner=lambda sc: strat.trigger_scene(
                    key, m, sc["mode"], role=role,
                    active_room=sc.get("active_room"),
                    actor_id=sc.get("actor_id"),
                    force_whole_home=bool(sc.get("force_whole_home", False)),
                ),
            )
            return {**confirmed, "snapshot": ctrl.project_snapshot(key, role)}

        if action == "logs" and method == "GET":
            try:
                limit = int(query.get("limit", ["80"])[0])
            except (TypeError, ValueError):
                limit = 80
            limit = max(1, min(200, limit))
            dev_filter = (query.get("device_id", [""])[0] or "").strip() or None
            src_filter = (query.get("source", [""])[0] or "").strip() or None
            if role == "guest":
                snap = ctrl.project_snapshot(key, role)
                allowed_ids = [it["id"] for it in snap["plan"]["items"]]
                events = app.repo.query_events(key, device_id=dev_filter, limit=limit, allowed_devices=allowed_ids)
                events = ctrl.guest_events(events, set(allowed_ids))
            else:
                events = app.repo.query_events(key, device_id=dev_filter, limit=limit)
            if src_filter:
                events = [ev for ev in events if ev.get("source") == src_filter]
            return {
                "events": events,
                "actor_ttl_sec": 3600,
                "role": role,
            }

        dev_match = re.fullmatch(r"devices/([A-Za-z0-9_-]{1,80})(?:/(history|state-logs|command))?", action or "")
        if dev_match:
            dev_id, leaf = dev_match.groups()
            if leaf == "command" and method == "POST":
                detail = ctrl.dispatch_command(
                    key, m, dev_id, body, role=role,
                    on_manual_override=strat.evaluate_ambient_and_occupancy,
                    actor_id=body.get("actor_id"),
                )
                return {**detail, "snapshot": ctrl.project_snapshot(key, role)}
            if leaf in ("history", "state-logs") and method == "GET":
                item = ctrl._find_item(m, dev_id)
                ctrl.check_room_access(role, m["plan"], item)
                events = app.repo.query_events(key, dev_id, limit=40)
                if role == "guest":
                    visible = {it["id"] for it in ctrl.project_snapshot(key, role)["plan"]["items"]}
                    events = ctrl.guest_events(events, visible)
                return {"events": events}
            if leaf is None and method == "PUT":
                item = ctrl.update_device(key, m, dev_id, body, role=role, on_after_change=strat.evaluate_ambient_and_occupancy)
                return {"item": item, "snapshot": ctrl.project_snapshot(key, role)}
            if leaf is None and method == "DELETE":
                force = query.get("force", ["0"])[0] in ("1", "true")
                ctrl.remove_device(key, m, dev_id, role=role, force=force, on_after_change=strat.evaluate_ambient_and_occupancy)
                return ctrl.project_snapshot(key, role)

        raise Problem("未定义的接口动作。", 404)

    def serve_static(self, path: str) -> None:
        root: Path = self.server.app.root
        rel = path.lstrip("/") or "index.html"
        p = (root / rel).resolve()
        allowed = (
            (p.parent == root and p.suffix in (".html", ".css", ".js"))
            or (p.is_relative_to(root / "frontend") and p.suffix in (".js", ".css"))
            or any(p.is_relative_to(root / d) for d in ("assets", "vendor"))
        )
        if not allowed or not p.is_file():
            raise Problem("静态资源文件不存在。", 404)
        content = p.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(p.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self) -> None:
        self.dispatch("GET")

    def do_POST(self) -> None:
        self.dispatch("POST")

    def do_PUT(self) -> None:
        self.dispatch("PUT")

    def do_DELETE(self) -> None:
        self.dispatch("DELETE")


def main(default_root: Path | None = None) -> None:
    root = default_root or Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description="5-Layer Smart Home System Server")
    parser.add_argument("--port", type=int, default=8768)
    parser.add_argument("--db", type=Path, default=root / ".local/demo.sqlite3")
    parser.add_argument("--verbose", action="store_true")
    opts = parser.parse_args()

    opts.db.parent.mkdir(parents=True, exist_ok=True)
    pin = os.environ.get("HOME_DEMO_PIN", "2468")
    app = SmartHomeApp(root=root, db_path=opts.db, admin_pin=pin)

    server = ThreadingHTTPServer(("127.0.0.1", opts.port), SmartHomeHTTPHandler)
    server.app = app
    server.verbose = opts.verbose

    stop = threading.Event()

    def background_worker() -> None:
        while not stop.wait(0.3):
            for key in app.repo.list_plan_keys():
                try:
                    with app.repo.lock, app.repo.db:
                        app.strategy_layer.tick_plan(key, time.time())
                except Exception:
                    logging.exception("Scheduled task failed for %s", key)
                    stop.wait(1)

    threading.Thread(target=background_worker, daemon=True).start()
    print(f"智能家居系统 (五层架构)  http://127.0.0.1:{opts.port}/", flush=True)
    print("家庭成员免口令直入 ｜ 访客临时口令: 0000（或管理页生成的 4 位访客口令）", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        server.server_close()
