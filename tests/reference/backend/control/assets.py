from __future__ import annotations

import csv
import io
import json
import math
import secrets
from backend.common import ZONE_TYPES, Problem, distance_to_edges, good_id, good_name, is_num, is_point, is_polygon, point_in_poly, room_for_item, segment_distance_to_box
from backend.data.repository import normalize_member_profile


class AssetManagement:
    def replace_plan(self, key: str, m: dict, body: dict, role: str, on_after_change=None) -> str | None:
        self.check_edit_permission(role)
        p = body.get("plan")
        if body.get("rev") != m["rev"]:
            raise Problem("版本冲突 (409)：户型已在其他窗口更新，请刷新后再保存。", 409)
        if not isinstance(p, dict) or p.get("key") != key or not is_polygon(p.get("outline")):
            raise Problem("户型外边界多边形无效。")
        if not good_name(p.get("title")):
            raise Problem("请输入 1–70 字符的有效户型名称。")

        for field in ("walls", "doors", "windows"):
            segs = p.get(field)
            if not isinstance(segs, list) or len(segs) > 280 or any(
                not isinstance(w, dict) or not is_point(w.get("a")) or not is_point(w.get("b")) or w["a"] == w["b"]
                for w in segs
            ):
                raise Problem(f"空间线段数据 ({field}) 无效。")

        rooms = p.get("rooms")
        if not isinstance(rooms, list) or len(rooms) > 35:
            raise Problem("房间列表无效。")
        r_ids = set()
        clean_rooms = []
        for r in rooms:
            if (not isinstance(r, dict) or not good_id(r.get("id")) or r["id"] in r_ids
                    or not good_name(r.get("name")) or not is_polygon(r.get("p")) or not is_point(r.get("tag"))):
                raise Problem("房间编号、名称或多边形轮廓无效。")
            r_ids.add(r["id"])
            zone = r.get("zone") if r.get("zone") in ZONE_TYPES else ("rest" if r.get("sleep") else "public")
            clean_rooms.append({
                "id": r["id"],
                "name": r["name"].strip(),
                "p": r["p"],
                "tag": r["tag"],
                "zone": zone,
                "sleep": bool(r.get("sleep", zone == "rest")),
                "autonomy": r.get("autonomy") if r.get("autonomy") in ("occupancy", "vacancy", "manual") else "occupancy",
            })

        items = p.get("items")
        if not isinstance(items, list) or len(items) > 260:
            raise Problem("物品列表无效。")

        types = self.device_layer.get_types()
        old_items = {v["id"]: v for v in m["plan"]["items"]}
        new_ids = {v.get("id") for v in items if isinstance(v, dict)}

        # Referential integrity check when deleting items referenced by custom scenes
        removed_ids = set(old_items.keys()) - new_ids
        if removed_ids and not body.get("force"):
            self._check_scene_references(key, removed_ids, old_items)

        seen_ids = set()
        clean_items = []
        portal_warning = None

        for v in items:
            if (not isinstance(v, dict) or not good_id(v.get("id")) or v["id"] in seen_ids
                    or not good_name(v.get("name")) or not isinstance(v.get("type"), str)
                    or v["type"] not in (*types.keys(), "scanned")
                    or not all(is_num(v.get(k), lo, hi) for k, lo, hi in (
                        ("x", -15000, 15000), ("y", -15000, 15000),
                        ("w", 5, 2200), ("h", 5, 2200), ("angle", -3600, 3600)
                    ))):
                raise Problem("物品坐标、尺寸、类型或名称不合法。")
            seen_ids.add(v["id"])
            prev = old_items.get(v["id"])
            if prev and prev.get("mount") == "ceiling":
                clean_items.append({**prev, "name": v["name"].strip()})
                continue

            # Portal clearance warning check (deep domain 1: doorway blockage)
            if v["type"] not in ("lamp", "switch", "curtain", "sensor", "scanned"):
                for door in p["doors"]:
                    if segment_distance_to_box(door["a"], door["b"], v["x"], v["y"]) < max(18.0, min(v["w"], v["h"]) * 0.35):
                        portal_warning = f"提示：「{v['name']}」靠近门洞通行净空区，建议微调位置保障无障碍通行。"

            obj = {k: v[k] for k in ("id", "type", "name", "x", "y", "w", "h", "angle")}
            obj["name"] = obj["name"].strip()
            tspec = types.get(v["type"])
            if tspec:
                for ck, domain in tspec.get("caps", {}).items():
                    if prev and prev["type"] == v["type"] and ck in prev:
                        obj[ck] = prev[ck]
                    elif ck in v and self.device_layer.valid_cap_value(domain, v[ck]):
                        obj[ck] = v[ck]
                self.device_layer.ensure_defaults(obj, tspec)
            clean_items.append(obj)

        m["plan"] = {
            "key": key,
            "title": p["title"].strip(),
            "outline": p["outline"],
            "rooms": clean_rooms,
            "walls": p["walls"],
            "doors": p["doors"],
            "windows": p["windows"],
            "items": clean_items,
        }
        if body.get("replace"):
            m.update(mode="normal", occupied={}, overrides={}, due={})
        if removed_ids:
            self._cleanup_removed_devices(key, m, removed_ids, force=bool(body.get("force")))
        valid_room_ids = {r["id"] for r in clean_rooms}
        if isinstance(m.get("occupied"), dict):
            m["occupied"] = {rid: v for rid, v in m["occupied"].items() if rid in valid_room_ids}
        if isinstance(m.get("due"), dict):
            m["due"] = {rid: v for rid, v in m["due"].items() if rid in valid_room_ids}
        if isinstance(m.get("members"), list):
            m["members"] = [normalize_member_profile(mb, m["plan"]) for mb in m["members"]]
        m["rev"] += 1
        msg = "已保存户型与空间资产布局" + (f"（{portal_warning}）" if portal_warning else "")
        self.repo.record_event(key, None, "ok", msg, source="layout")
        if on_after_change:
            on_after_change(key, m)
        self.repo.write_model(key, m)
        return portal_warning

    def _cleanup_removed_devices(self, key: str, m: dict, removed_ids: set[str], force: bool = False) -> None:
        """Cascade-clean per-device overrides, actor/scene ownership, delayed timers, scenes, and automations."""
        if not removed_ids:
            return
        for map_key in ("overrides", "device_overrides", "device_last_actor", "device_scene_owner"):
            bucket = m.get(map_key)
            if isinstance(bucket, dict):
                for did in list(bucket.keys()):
                    if did in removed_ids:
                        bucket.pop(did, None)
        if isinstance(m.get("delayed_queue"), list):
            m["delayed_queue"] = [q for q in m["delayed_queue"] if q.get("deviceId") not in removed_ids]
        if force:
            scenes = self.repo.read_scenes(key)
            for sid, sdata in scenes.items():
                orig = sdata.get("actions") or []
                kept = [a for a in orig if a.get("deviceId") not in removed_ids]
                if len(kept) != len(orig):
                    sdata["actions"] = kept
                    self.repo.save_scene(key, sid, sdata)
        for rule in self.repo.read_automations(key):
            if any(rule.get(field) in removed_ids for field in ("device_id", "deviceId", "trigger_device")):
                rule.update(enabled=False, device_id=None)
                self.repo.save_automation(key, rule["id"], rule)

    def _check_scene_references(self, key: str, removed_ids: set[str], old_items: dict[str, dict]) -> None:
        scenes = self.repo.read_scenes(key)
        for sid, sdata in scenes.items():
            for act in sdata.get("actions", []):
                did = act.get("deviceId")
                if did in removed_ids:
                    dname = old_items[did]["name"]
                    raise Problem(
                        f"「{dname}」正被场景「{sdata.get('name', sid)}」使用，移除会同时从场景解绑。",
                        409
                    )

    def mount_ceiling_lamp(self, key: str, m: dict, data: dict, role: str, on_after_change=None) -> dict:
        self.check_edit_permission(role)
        u, v = data.get("u"), data.get("v")
        if key not in ("apple", "house") or not is_num(u, -25, 25) or not is_num(v, -25, 25):
            raise Problem("请在扫描客厅有效范围内选点安装吸顶灯。")
        if key == "house":
            origin = [816.2013, 825.0033]
            living_rm = next((r for r in m["plan"]["rooms"] if r["id"] == "living"), None)
            poly = living_rm["p"] if living_rm else m["plan"]["outline"]
        else:
            origin = self.mount_origin
            poly = m["plan"]["outline"]
        x, y = [100 * a + b for a, b in zip((u, v), origin)]
        if not point_in_poly(x, y, poly) or distance_to_edges(x, y, poly) < 16:
            raise Problem("边界阻断：安装点位于客厅外或距墙不足 16 厘米。")
        mounted = [o for o in m["plan"]["items"] if o.get("mount") == "ceiling"]
        if len(mounted) >= 4:
            raise Problem("样例客厅最多允许安装 4 盏吸顶灯。")
        if any(math.hypot(o["x"] - x, o["y"] - y) < 28 for o in mounted):
            raise Problem("间距阻断：安装点距已有吸顶灯不足 28 厘米。")

        n = 1 + max((o.get("n", 0) for o in mounted), default=0)
        obj = {
            "id": "bulb-" + secrets.token_hex(4),
            "type": "lamp",
            "mount": "ceiling",
            "n": n,
            "name": f"吸顶灯 {n}",
            "x": round(x, 4),
            "y": round(y, 4),
            "w": 18,
            "h": 18,
            "angle": 0,
            "power": False,
            "level": 65,
            "color_temp": "暖白",
        }
        m["plan"]["items"].append(obj)
        m["rev"] += 1
        self.repo.record_event(key, obj["id"], "ok", f"三维射线安装 {obj['name']}", {"power": False, "level": 65}, source="layout")
        if on_after_change:
            on_after_change(key, m)
        self.repo.write_model(key, m)
        return obj

    def remove_device(self, key: str, m: dict, device_id: str, role: str, force: bool = False, on_after_change=None) -> None:
        self.check_edit_permission(role)
        obj = self._find_item(m, device_id)
        if not force:
            self._check_scene_references(key, {device_id}, {device_id: obj})
        m["plan"]["items"].remove(obj)
        self._cleanup_removed_devices(key, m, {device_id}, force=force)
        m["rev"] += 1
        self.repo.record_event(key, device_id, "ok", f"已移除资产 {obj['name']}", source="layout")
        if on_after_change:
            on_after_change(key, m)
        self.repo.write_model(key, m)

    def export_items_csv(self, key: str, role: str) -> str:
        if role == "guest":
            raise Problem("访客无权导出家庭资产清单。", 403)
        m = self.repo.read_model(key)
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["id", "name", "type", "room", "x", "y", "w", "h", "angle", "power", "level", "mode", "target", "position"])
        for it in m["plan"]["items"]:
            rm = room_for_item(m["plan"], it)
            writer.writerow([
                it["id"], it["name"], it["type"], rm["name"] if rm else "",
                round(it["x"], 2), round(it["y"], 2), round(it["w"], 2), round(it["h"], 2), round(it.get("angle", 0), 1),
                "" if "power" not in it else str(it["power"]).lower(),
                it.get("level", ""), it.get("mode", ""), it.get("target", ""), it.get("position", ""),
            ])
        return buf.getvalue()

    def _pick_room_point(self, plan: dict, room: dict, existing_items: list[dict]) -> tuple[float, float]:
        """Compute a clean non-overlapping coordinate inside a room polygon near its label anchor."""
        poly = room.get("p") or plan.get("outline") or []
        tx, ty = room.get("tag", [0.0, 0.0])
        if not poly:
            return round(float(tx), 2), round(float(ty), 2)
        cx = sum(p[0] for p in poly) / len(poly)
        cy = sum(p[1] for p in poly) / len(poly)
        base_x, base_y = (float(tx), float(ty)) if point_in_poly(tx, ty, poly) else (cx, cy)
        offsets = [
            (0, 0), (26, 0), (-26, 0), (0, 26), (0, -26),
            (32, 24), (-32, 24), (32, -24), (-32, -24), (52, 0), (-52, 0),
        ]
        for dx, dy in offsets:
            cand_x, cand_y = base_x + dx, base_y + dy
            if not point_in_poly(cand_x, cand_y, poly):
                continue
            if all(math.hypot(cand_x - o["x"], cand_y - o["y"]) >= 20 for o in existing_items):
                return round(cand_x, 2), round(cand_y, 2)
        return round(base_x, 2), round(base_y, 2)

    def _resolve_room_by_hint(self, plan: dict, hint: str) -> dict | None:
        h = (hint or "").strip()
        if not h:
            return None
        for r in plan.get("rooms", []):
            if r["id"] == h or r["name"] == h:
                return r
        for r in plan.get("rooms", []):
            if h in r["name"] or r["name"] in h:
                return r
        return None

    def add_device_to_room(self, key: str, m: dict, body: dict, role: str, on_after_change=None) -> dict:
        """Quick-add a smart device or furniture item into a chosen room with auto placement."""
        self.check_edit_permission(role)
        types = self.device_layer.get_types()
        itype = str(body.get("type", "")).strip()
        if itype not in types:
            raise Problem(f"未知的设备类型 '{itype}'。")
        tspec = types[itype]
        room = self._resolve_room_by_hint(m["plan"], str(body.get("room_id", body.get("room", ""))))
        if not room:
            rooms = m["plan"].get("rooms", [])
            if not rooms:
                raise Problem("当前户型尚未创建房间，请先添加房间。")
            room = rooms[0]

        raw_name = str(body.get("name", "")).strip() or f"{room['name']}{tspec['name']}"
        if not good_name(raw_name):
            raise Problem("请输入 1–70 字符的有效设备名称。")
        raw_id = str(body.get("id", "")).strip() or f"{room['id']}-{itype}-{secrets.token_hex(2)}"
        if not good_id(raw_id) or any(o["id"] == raw_id for o in m["plan"]["items"]):
            raw_id = f"{itype}-{secrets.token_hex(4)}"

        if "x" in body and "y" in body and is_num(body.get("x"), -15000, 15000) and is_num(body.get("y"), -15000, 15000):
            x, y = round(float(body["x"]), 2), round(float(body["y"]), 2)
            if not point_in_poly(x, y, m["plan"]["outline"]):
                raise Problem("摆放位置超出当前户型范围。")
            landed_rm = room_for_item(m["plan"], {"x": x, "y": y})
            if landed_rm:
                room = landed_rm
        else:
            x, y = self._pick_room_point(m["plan"], room, m["plan"]["items"])
        obj = {
            "id": raw_id,
            "type": itype,
            "name": raw_name,
            "x": x,
            "y": y,
            "w": float(tspec.get("w", 40)),
            "h": float(tspec.get("h", 40)),
            "angle": 0,
        }
        self.device_layer.ensure_defaults(obj, tspec)
        m["plan"]["items"].append(obj)
        m["rev"] += 1
        self.repo.record_event(key, obj["id"], "ok", f"已添加设备「{obj['name']}」至 {room['name']}", source="layout")
        if on_after_change:
            on_after_change(key, m)
        self.repo.write_model(key, m)
        return obj

    def update_device(self, key: str, m: dict, device_id: str, body: dict, role: str, on_after_change=None) -> dict:
        """Update device display name or reassign it to another room cleanly."""
        self.check_edit_permission(role)
        obj = self._find_item(m, device_id)
        changed = []
        if "name" in body:
            new_name = str(body["name"]).strip()
            if not good_name(new_name):
                raise Problem("请输入 1–70 字符的有效设备名称。")
            if new_name != obj["name"]:
                obj["name"] = new_name
                changed.append(f"重命名为「{new_name}」")
        if "room_id" in body and body["room_id"]:
            target_rm = self._resolve_room_by_hint(m["plan"], str(body["room_id"]))
            if not target_rm:
                raise Problem("找不到目标房间。")
            cur_rm = room_for_item(m["plan"], obj)
            if not cur_rm or cur_rm["id"] != target_rm["id"]:
                nx, ny = self._pick_room_point(m["plan"], target_rm, [o for o in m["plan"]["items"] if o["id"] != device_id])
                obj["x"], obj["y"] = nx, ny
                if obj.get("mount") == "ceiling":
                    obj.pop("mount", None)
                changed.append(f"移至 {target_rm['name']}")
        if changed:
            m["rev"] += 1
            self.repo.record_event(key, obj["id"], "ok", f"{obj['name']} · {'，'.join(changed)}", source="layout")
            if on_after_change:
                on_after_change(key, m)
            self.repo.write_model(key, m)
        return obj

    def import_items_batch(self, key: str, m: dict, body: dict, role: str, dry_run: bool = False) -> int | dict:
        """Atomic CSV or JSON batch item import with smart room-name auto-placement & dry-run preview (F1)."""
        self.check_edit_permission(role)
        fmt = body.get("format", "csv")
        raw_text = body.get("content", "")
        mode = body.get("mode", "merge")
        if mode not in ("merge", "replace"):
            mode = "merge"
        if not isinstance(raw_text, str) or not raw_text.strip():
            raise Problem("导入文件内容为空。")

        types = self.device_layer.get_types()
        outline = m["plan"]["outline"]
        existing_by_id = {o["id"]: o for o in m["plan"]["items"]}
        rows_to_apply: list[dict] = []
        preview_rows: list[dict] = []
        placed_pool = list(m["plan"]["items"]) if mode == "merge" else []

        if fmt == "csv":
            reader = csv.DictReader(io.StringIO(raw_text.strip()))
            fields = set(reader.fieldnames or [])
            if not {"id", "name", "type"}.issubset(fields) or (not {"x", "y"}.issubset(fields) and "room" not in fields):
                raise Problem("CSV 表头需包含 id, name, type，以及 (x, y) 坐标或 room 房间列。")
            raw_list = list(reader)
        else:
            try:
                parsed = json.loads(raw_text)
                raw_list = parsed["items"] if isinstance(parsed, dict) and "items" in parsed else parsed
            except ValueError:
                raise Problem("JSON 格式解析失败。")
            if not isinstance(raw_list, list):
                raise Problem("JSON 资产文件需为物品数组。")

        if len(raw_list) == 0 or len(raw_list) > 200:
            raise Problem("单次批量导入条数需在 1–200 条之间。")

        seen = set()
        for idx, row in enumerate(raw_list, start=2 if fmt == "csv" else 1):
            prefix = f"第 {idx} 行校验失败（整批已原子回滚）："
            iid = str(row.get("id", "")).strip()
            iname = str(row.get("name", "")).strip()
            itype = str(row.get("type", "")).strip()
            room_hint = str(row.get("room", "")).strip()
            row_err = None

            if not good_id(iid) or iid in seen:
                row_err = f"物品编号 '{iid}' 非法或重复。"
            else:
                seen.add(iid)
            if not row_err and not good_name(iname):
                row_err = "物品名称无效。"
            if not row_err and itype not in (*types.keys(), "scanned"):
                row_err = f"未知的设备/家具类型 '{itype}'。"

            x = y = w = h = ang = 0.0
            resolved_room_name = ""
            if not row_err:
                tspec = types.get(itype, {})
                x_raw = str(row.get("x", "")).strip()
                y_raw = str(row.get("y", "")).strip()
                try:
                    w = float(row["w"]) if str(row.get("w", "")).strip() else float(tspec.get("w", 40))
                    h = float(row["h"]) if str(row.get("h", "")).strip() else float(tspec.get("h", 40))
                    ang = float(row["angle"]) if str(row.get("angle", "")).strip() else 0.0
                    if x_raw != "" and y_raw != "":
                        x = float(x_raw)
                        y = float(y_raw)
                    elif room_hint:
                        rm_hit = self._resolve_room_by_hint(m["plan"], room_hint)
                        if not rm_hit:
                            row_err = f"未找到名称为 '{room_hint}' 的房间。"
                        else:
                            x, y = self._pick_room_point(m["plan"], rm_hit, placed_pool)
                            resolved_room_name = rm_hit["name"]
                    else:
                        row_err = "缺少坐标 (x, y) 且未提供所属房间 (room)。"
                except (KeyError, ValueError, TypeError):
                    row_err = "坐标或尺寸数值格式错误。"

            if not row_err and not point_in_poly(x, y, outline):
                row_err = f"坐标 ({x}, {y}) 越出当前户型外边界。"

            obj = None
            if not row_err:
                obj = {"id": iid, "name": iname, "type": itype, "x": x, "y": y, "w": w, "h": h, "angle": ang}
                if not resolved_room_name:
                    rm_auto = room_for_item(m["plan"], obj)
                    resolved_room_name = rm_auto["name"] if rm_auto else "公共区"
                if itype in types:
                    self.device_layer.ensure_defaults(obj, types[itype])
                    caps = types[itype].get("caps", {})
                    for ck, dom in caps.items():
                        raw_v = row.get(ck)
                        if raw_v is None or str(raw_v).strip() == "":
                            continue
                        s_v = str(raw_v).strip()
                        if isinstance(dom[0], bool):
                            lo_s = s_v.lower()
                            if lo_s not in ("true", "1", "yes", "on", "false", "0", "no", "off"):
                                row_err = f"字段 {ck} 布尔值无效 '{s_v}'。"
                                break
                            obj[ck] = lo_s in ("true", "1", "yes", "on")
                        elif type(dom[0]) in (int, float):
                            try:
                                nv = float(s_v)
                                nv = int(nv) if nv.is_integer() else nv
                            except ValueError:
                                row_err = f"字段 {ck} 不是有效数字。"
                                break
                            if not self.device_layer.valid_cap_value(dom, nv):
                                row_err = f"字段 {ck}={nv} 超出允许值域 {dom}。"
                                break
                            obj[ck] = nv
                        else:
                            if not self.device_layer.valid_cap_value(dom, s_v):
                                row_err = f"不支持的 {ck} 取值 '{s_v}'。"
                                break
                            obj[ck] = s_v

            if row_err:
                if not dry_run:
                    raise Problem(f"{prefix}{row_err}")
                preview_rows.append({
                    "line": idx, "id": iid or "-", "name": iname or "-", "type": itype or "-",
                    "room": room_hint or "-", "action": "error", "ok": False, "error": row_err,
                })
                continue

            action_kind = "update" if iid in existing_by_id else "new"
            rows_to_apply.append(obj)
            placed_pool.append(obj)
            preview_rows.append({
                "line": idx, "id": iid, "name": iname, "type": itype,
                "type_label": types.get(itype, {}).get("name", itype),
                "room": resolved_room_name, "action": action_kind, "ok": True, "error": None,
            })

        if dry_run:
            valid_c = sum(1 for r in preview_rows if r["ok"])
            invalid_c = len(preview_rows) - valid_c
            return {
                "total": len(preview_rows),
                "valid": valid_c,
                "invalid": invalid_c,
                "new_count": sum(1 for r in preview_rows if r["action"] == "new"),
                "update_count": sum(1 for r in preview_rows if r["action"] == "update"),
                "rows": preview_rows,
            }

        if mode == "replace":
            m["plan"]["items"] = list(rows_to_apply)
        else:
            by_id = {o["id"]: o for o in m["plan"]["items"]}
            for new_obj in rows_to_apply:
                by_id[new_obj["id"]] = new_obj
            m["plan"]["items"] = list(by_id.values())
        m["rev"] += 1
        self.repo.record_event(key, None, "ok", f"批量原子导入成功：共更新/新增 {len(rows_to_apply)} 件家居资产", source="import")
        self.repo.write_model(key, m)
        return len(rows_to_apply)
