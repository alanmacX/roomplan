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
from backend.data.profiles import normalize_member_profile, default_members_for_plan
from backend.data.presets import DEFAULT_SCENES, DEFAULT_AUTOMATIONS, build_default_builtin_scene
from backend.data.fixtures import _build_multigen_apartment, _enrich_house_scan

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
        self.revisions = dict.fromkeys(self._plan_keys, 0)
        self.catalog_revision = 0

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
        self.revisions[key] += 1
        model["seq"] = int(model.get("seq", 1)) + 1
        self.db.execute("UPDATE plans SET payload=? WHERE id=?", (packed(model), key))

    def read_types(self) -> dict[str, dict]:
        rows = self.db.execute("SELECT code, payload FROM device_types ORDER BY rowid ASC").fetchall()
        return {r["code"]: json.loads(r["payload"]) for r in rows}

    def save_type(self, code: str, spec: dict) -> None:
        self.catalog_revision += 1
        self.db.execute("INSERT OR REPLACE INTO device_types VALUES (?, ?)", (code, packed(spec)))

    def read_scenes(self, key: str) -> dict[str, dict]:
        rows = self.db.execute("SELECT scene_id, payload FROM scenes WHERE plan=? ORDER BY rowid ASC", (key,)).fetchall()
        return {r["scene_id"]: json.loads(r["payload"]) for r in rows}

    def save_scene(self, key: str, scene_id: str, spec: dict) -> None:
        self.revisions[key] += 1
        self.db.execute("INSERT INTO scenes VALUES (?, ?, ?) ON CONFLICT(plan, scene_id) DO UPDATE SET payload=excluded.payload", (key, scene_id, packed(spec)))

    def delete_scene(self, key: str, scene_id: str) -> None:
        self.revisions[key] += 1
        self.db.execute("DELETE FROM scenes WHERE plan=? AND scene_id=?", (key, scene_id))

    def read_automations(self, key: str) -> list[dict]:
        rows = self.db.execute("SELECT payload FROM automations WHERE plan=? ORDER BY rowid ASC", (key,)).fetchall()
        return [json.loads(r["payload"]) for r in rows]

    def save_automation(self, key: str, rule_id: str, spec: dict) -> None:
        self.revisions[key] += 1
        self.db.execute("INSERT INTO automations VALUES (?, ?, ?) ON CONFLICT(plan, rule_id) DO UPDATE SET payload=excluded.payload", (key, rule_id, packed(spec)))

    def delete_automation(self, key: str, rule_id: str) -> None:
        self.revisions[key] += 1
        self.db.execute("DELETE FROM automations WHERE plan=? AND rule_id=?", (key, rule_id))

    def reset_automations(self, key: str) -> list[dict]:
        self.revisions[key] += 1
        for rule in DEFAULT_AUTOMATIONS:
            self.db.execute("INSERT INTO automations VALUES (?, ?, ?) ON CONFLICT(plan, rule_id) DO UPDATE SET payload=excluded.payload", (key, rule["id"], packed(rule)))
        return self.read_automations(key)

    def record_event(self, key: str, device_id: str | None, status: str,
                     message: str, state: dict | None = None, source: str = "system",
                     actor: str | None = None) -> None:
        self.revisions[key] += 1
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
