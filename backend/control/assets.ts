import {
  type Row,
  type Home,
  Problem,
  token,
  good_id,
  good_name,
  is_num,
  is_point,
  is_polygon,
  point_in_poly,
  segment_distance_to_box,
  room_for_item,
  isRow,
  size,
  hasValue,
  contains,
  take,
  sequence,
  entries,
  enumerate,
  sum,
  numeric,
  integer,
  round,
  parseCsv,
  exportCsv,
  ZONE_TYPES,
} from '../domain.ts';
import { check_edit_permission } from './projection.ts';
import { _find_item } from './service.ts';
import { get_types, ensure_defaults, valid_cap_value } from '../device/registry.ts';
import { deriveGeofenceZone } from '../device/contract.ts';
import { normalize_member_profile } from '../data/profiles.ts';
import defaults from '../data/defaults.json' with { type: 'json' };
import { build_default_builtin_scene } from '../data/presets.ts';
export function replace_plan(
  home: Home,
  key: string,
  m: Row,
  body: Row,
  role: string,
  on_after_change: any = null,
): string | null {
  check_edit_permission(home, role);
  const p = body.plan;
  if (body.rev !== m.rev) {
    throw new Problem('版本冲突 (409)：户型已在其他窗口更新，请刷新后再保存。', 409);
  }
  if (!isRow(p) || p.key !== key || !is_polygon(p.outline)) {
    throw new Problem('户型外边界多边形无效。');
  }
  if (!good_name(p.title)) {
    throw new Problem('请输入 1–70 字符的有效户型名称。');
  }
  for (let field of ['walls', 'doors', 'windows']) {
    const segs = p[field];
    if (
      !Array.isArray(segs) ||
      size(segs) > 280 ||
      segs.some((w) => !isRow(w) || !is_point(w.a) || !is_point(w.b) || String(w.a) === String(w.b))
    ) {
      throw new Problem(`空间线段数据 (${field}) 无效。`);
    }
  }
  const rooms = p.rooms;
  if (!Array.isArray(rooms) || size(rooms) > 35) {
    throw new Problem('房间列表无效。');
  }
  const r_ids = new Set<any>();
  const clean_rooms: any[] = [];

  for (let r of rooms) {
    if (
      !isRow(r) ||
      !good_id(r.id) ||
      contains(r_ids, r.id) ||
      !good_name(r.name) ||
      !is_polygon(r.p) ||
      !is_point(r.tag)
    ) {
      throw new Problem('房间编号、名称或多边形轮廓无效。');
    }
    r_ids.add(r.id);
    const zone = contains(ZONE_TYPES, r.zone) ? r.zone : hasValue(r.sleep) ? 'rest' : 'public';
    clean_rooms.push({
      id: r.id,
      name: r.name.trim(),
      p: r.p,
      tag: r.tag,
      zone: zone,
      sleep: hasValue(r.sleep ?? zone === 'rest'),
      private: typeof r.private === 'boolean' ? r.private : ['rest', 'work'].includes(zone),
    });
  }
  const items = p.items;
  if (!Array.isArray(items) || size(items) > 260) {
    throw new Problem('物品列表无效。');
  }
  const types = get_types(home);
  const old_items: any = Object.fromEntries(m.plan.items.map((v) => [v.id, v]));
  const new_ids = new Set<any>(items.filter((v) => isRow(v)).map((v) => v.id));
  const removed_ids = new Set<any>(
    [...new Set<any>(Object.keys(old_items))].filter((id) => !new_ids.has(id)),
  );
  if (hasValue(removed_ids) && !hasValue(body.force)) {
    _check_scene_references(home, key, removed_ids, old_items);
  }
  const seen_ids = new Set<any>();
  const clean_items: any[] = [];
  let portal_warning: any = null;

  for (let v of items) {
    if (
      !isRow(v) ||
      !good_id(v.id) ||
      contains(seen_ids, v.id) ||
      !good_name(v.name) ||
      !(typeof v.type === 'string') ||
      ![...Object.keys(types), 'scanned'].includes(v.type) ||
      ![
        ['x', -15000, 15000],
        ['y', -15000, 15000],
        ['w', 5, 2200],
        ['h', 5, 2200],
        ['angle', -3600, 3600],
      ].every(([k, lo, hi]) => is_num(v[k], Number(lo), Number(hi)))
    ) {
      throw new Problem('物品坐标、尺寸、类型或名称不合法。');
    }
    seen_ids.add(v.id);
    const prev = old_items[v.id];
    if (hasValue(prev) && prev.mount === 'ceiling') {
      clean_items.push({ ...prev, name: v.name.trim() });
      continue;
    }
    if (!['lamp', 'switch', 'curtain', 'sensor', 'scanned'].includes(v.type)) {
      for (let door of p.doors) {
        if (segment_distance_to_box(door.a, door.b, v.x, v.y) < Math.max(18.0, Math.min(v.w, v.h) * 0.35)) {
          portal_warning = `提示：「${v.name}」靠近门洞通行净空区，建议微调位置保障无障碍通行。`;
        }
      }
    }
    const obj: any = Object.fromEntries(
      ['id', 'type', 'name', 'x', 'y', 'w', 'h', 'angle'].map((k) => [k, v[k]]),
    );
    obj.name = obj.name.trim();
    if (hasValue(prev)) {
      if (contains(prev, 'sim_fault')) obj.sim_fault = prev.sim_fault;
      if (contains(prev, 'power_on_behavior')) obj.power_on_behavior = prev.power_on_behavior;
      if (prev.type === v.type && contains(prev, 'owner_member')) obj.owner_member = prev.owner_member;
      if (prev.type === v.type && contains(prev, 'energy_profile')) obj.energy_profile = prev.energy_profile;
      if (prev.type === v.type && contains(prev, 'lumens_gain')) obj.lumens_gain = prev.lumens_gain;
    }
    const tspec = types[v.type];
    if (hasValue(tspec)) {
      for (let [ck, domain] of entries(tspec.caps ?? {})) {
        if (hasValue(prev) && prev.type === v.type && contains(prev, ck)) {
          obj[ck] = prev[ck];
        } else if (contains(v, ck) && valid_cap_value(domain, v[ck])) {
          obj[ck] = v[ck];
        }
      }
      if (hasValue(prev) && prev.type === v.type) {
        const teleKeys = new Set([
          ...Object.keys(tspec.read_caps ?? {}),
          ...Object.keys(tspec.telemetry_defaults ?? {}),
        ]);
        for (const tk of teleKeys) {
          if (tk !== 'online' && contains(prev, tk)) obj[tk] = prev[tk];
        }
      }
      ensure_defaults(obj, tspec);
    }
    clean_items.push(obj);
  }
  const clean_openings = Array.isArray(p.openings)
    ? p.openings
        .slice(0, 120)
        .filter((o: any) => isRow(o) && is_num(o.x, -20000, 20000) && is_num(o.y, -20000, 20000))
        .map((o: any, idx: number) => ({
          id: good_id(o.id) ? o.id : `op_${idx + 1}`,
          kind: o.kind === 'window' ? 'window' : 'door',
          x: Number(o.x),
          y: Number(o.y),
          ux: is_num(o.ux, -2, 2) ? Number(o.ux) : 1,
          uz: is_num(o.uz, -2, 2) ? Number(o.uz) : 0,
          width: is_num(o.width, 20, 1200) ? Number(o.width) : 90,
          flip: Number(o.flip) < 0 ? -1 : 1,
          sill: is_num(o.sill, 0, 200) ? Number(o.sill) : 0,
        }))
    : undefined;
  const clean_furniture = Array.isArray(p.furniture)
    ? p.furniture
        .slice(0, 160)
        .filter((f: any) => isRow(f) && is_num(f.x, -20000, 20000) && is_num(f.y, -20000, 20000))
        .map((f: any, idx: number) => ({
          id: good_id(f.id) ? f.id : `fn_${idx + 1}`,
          kind: String(f.kind || 'sofa3').slice(0, 40),
          label: String(f.label || '').slice(0, 40),
          x: Number(f.x),
          y: Number(f.y),
          w: is_num(f.w, 10, 1200) ? Number(f.w) : 80,
          d: is_num(f.d, 10, 1200) ? Number(f.d) : 80,
          angle: is_num(f.angle, -3600, 3600) ? Number(f.angle) : 0,
        }))
    : undefined;
  m.plan = {
    key: key,
    title: p.title.trim(),
    outline: p.outline,
    rooms: clean_rooms,
    walls: p.walls,
    doors: p.doors,
    windows: p.windows,
    items: clean_items,
    ...(p.custom_built ? { custom_built: true } : {}),
    ...(clean_openings ? { openings: clean_openings } : {}),
    ...(clean_furniture ? { furniture: clean_furniture } : {}),
  };
  if (hasValue(body.replace)) {
    Object.assign(m, { mode: 'normal', occupied: {}, overrides: {}, due: {} });
    for (const sid of Object.keys(defaults.DEFAULT_SCENES)) {
      home.repo.save_scene(key, sid, build_default_builtin_scene(m.plan, sid));
    }
  }
  if (hasValue(removed_ids)) {
    _cleanup_removed_devices(home, key, m, removed_ids, hasValue(body.force));
  }
  const valid_room_ids = new Set<any>(clean_rooms.map((r) => r.id));

  if (isRow(m.occupied)) {
    m.occupied = Object.fromEntries(entries(m.occupied).filter(([rid, v]) => contains(valid_room_ids, rid)));
  }
  if (isRow(m.due)) {
    m.due = Object.fromEntries(entries(m.due).filter(([rid, v]) => contains(valid_room_ids, rid)));
  }
  if (Array.isArray(m.members)) {
    m.members = m.members.map((mb) => normalize_member_profile(mb, m.plan));
  }
  m.rev += 1;
  const msg = '已保存户型与空间资产布局' + (hasValue(portal_warning) ? `（${portal_warning}）` : '');
  home.repo.record_event(key, null, 'ok', msg, undefined, 'layout');
  if (hasValue(on_after_change)) {
    on_after_change(key, m);
  }
  home.repo.write_model(key, m);
  return portal_warning;
}

export function _cleanup_removed_devices(
  home: Home,
  key: string,
  m: Row,
  removed_ids: Set<string>,
  force: boolean = false,
): void {
  // Cascade-clean per-device overrides, actor/scene ownership, delayed timers, scenes, and automations.
  if (!hasValue(removed_ids)) {
    return;
  }
  for (let map_key of ['overrides', 'device_overrides', 'device_last_actor', 'device_scene_owner']) {
    const bucket = m[map_key];
    if (isRow(bucket)) {
      for (let did of sequence(Object.keys(bucket))) {
        if (contains(removed_ids, did)) {
          take(bucket, did);
        }
      }
    }
  }
  if (Array.isArray(m.delayed_queue)) {
    m.delayed_queue = m.delayed_queue.filter((q) => !contains(removed_ids, q.deviceId));
  }
  if (hasValue(force)) {
    const scenes = home.repo.read_scenes(key);
    for (let [sid, sdata] of entries(scenes)) {
      const orig = sdata.actions || [];
      const kept = orig.filter((a) => !contains(removed_ids, a.deviceId));
      if (size(kept) !== size(orig)) {
        sdata.actions = kept;
        home.repo.save_scene(key, sid, sdata);
      }
    }
  }
  for (let rule of home.repo.read_automations(key)) {
    if (['device_id', 'deviceId', 'trigger_device'].some((field) => contains(removed_ids, rule[field]))) {
      Object.assign(rule, { enabled: false, device_id: null });
      home.repo.save_automation(key, rule.id, rule);
    }
  }
}

export function _check_scene_references(
  home: Home,
  key: string,
  removed_ids: Set<string>,
  old_items: Row,
): void {
  const scenes = home.repo.read_scenes(key);
  for (let [sid, sdata] of entries(scenes)) {
    for (let act of sdata.actions ?? []) {
      const did = act.deviceId;
      if (contains(removed_ids, did)) {
        const dname = old_items[did].name;
        throw new Problem(`「${dname}」正被场景「${sdata.name ?? sid}」使用，移除会同时从场景解绑。`, 409);
      }
    }
  }
}

export function remove_device(
  home: Home,
  key: string,
  m: Row,
  device_id: string,
  role: string,
  force: boolean = false,
  on_after_change: any = null,
): void {
  check_edit_permission(home, role);
  const obj = _find_item(m, device_id);
  if (!hasValue(force)) {
    _check_scene_references(home, key, new Set<any>([device_id]), { [device_id]: obj });
  }
  m.plan.items.splice(m.plan.items.indexOf(obj), 1);
  _cleanup_removed_devices(home, key, m, new Set<any>([device_id]), force);
  m.rev += 1;
  home.repo.record_event(key, device_id, 'ok', `已移除资产 ${obj.name}`, undefined, 'layout');
  if (hasValue(on_after_change)) {
    on_after_change(key, m);
  }
  home.repo.write_model(key, m);
}

export function export_items_csv(home: Home, key: string, role: string): string {
  if (role === 'guest') {
    throw new Problem('访客无权导出家庭资产清单。', 403);
  }
  const m = home.repo.read_model(key);
  const buf: any = [];
  const writer = buf;
  writer.push([
    'id',
    'name',
    'type',
    'room',
    'x',
    'y',
    'w',
    'h',
    'angle',
    'power',
    'level',
    'mode',
    'target',
    'position',
  ]);
  for (let it of m.plan.items) {
    const rm = room_for_item(m.plan, it);
    writer.push([
      it.id,
      it.name,
      it.type,
      rm ? rm.name : '',
      round(it.x, 2),
      round(it.y, 2),
      round(it.w, 2),
      round(it.h, 2),
      round(it.angle ?? 0, 1),
      !contains(it, 'power') ? '' : String(it.power).toLowerCase(),
      it.level ?? '',
      it.mode ?? '',
      it.target ?? '',
      it.position ?? '',
    ]);
  }
  return exportCsv(buf);
}

function _distToSeg2D(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  if (l2 < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function _inwardRoomNormal(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): [number, number] {
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len, ny = dx / len;
  const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5;
  if ((cx - mx) * nx + (cy - my) * ny < 0) { nx = -nx; ny = -ny; }
  return [nx, ny];
}

function _pointHitsFurniture(px: number, py: number, furniture: Array<Row>, margin = 24): boolean {
  for (const f of furniture) {
    if (!f || f.kind === 'rug') continue;
    const fx = numeric(f.x ?? 0), fy = numeric(f.y ?? 0);
    const hw = numeric(f.w ?? 60) * 0.5 + margin;
    const hd = numeric(f.d ?? 60) * 0.5 + margin;
    const ang = (-numeric(f.angle ?? 0) * Math.PI) / 180;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const dx = px - fx, dy = py - fy;
    const lx = dx * ca - dy * sa;
    const ly = dx * sa + dy * ca;
    if (Math.abs(lx) <= hw && Math.abs(ly) <= hd) return true;
  }
  return false;
}

export function _pick_room_point(
  home: Home,
  plan: Row,
  room: Row,
  existing_items: Array<Row>,
  itype: string = '',
): [number, number, number] {
  // Physically aware placement: curtains -> windows, locks -> doors, wall mounts -> solid walls, floor -> clear of furniture.
  const poly: number[][] = Array.isArray(room.p) && room.p.length >= 3 ? room.p : (plan.outline || []);
  let [tx, ty] = room.tag ?? [0.0, 0.0];
  if (!hasValue(poly)) {
    return [round(numeric(tx), 2), round(numeric(ty), 2), 0];
  }
  const cx = sum(poly.map((p) => p[0])) / size(poly);
  const cy = sum(poly.map((p) => p[1])) / size(poly);
  const [base_x, base_y] = hasValue(point_in_poly(tx, ty, poly)) ? [numeric(tx), numeric(ty)] : [cx, cy];

  const edges: Array<{ ax: number; ay: number; bx: number; by: number; len: number; nx: number; ny: number }> = [];
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 20) continue;
    const [nx, ny] = _inwardRoomNormal(ax, ay, bx, by, cx, cy);
    edges.push({ ax, ay, bx, by, len, nx, ny });
  }

  const allOpenings: Array<Row> = Array.isArray(plan.openings) ? plan.openings : [];
  const winOps = allOpenings.length
    ? allOpenings.filter((o) => o.kind === 'window').map((o) => ({ x: numeric(o.x), y: numeric(o.y), w: numeric(o.width ?? 120), ux: numeric(o.ux ?? 1), uz: numeric(o.uz ?? 0) }))
    : (plan.windows || []).map((w: Row) => ({ x: (numeric(w.a[0]) + numeric(w.b[0])) * 0.5, y: (numeric(w.a[1]) + numeric(w.b[1])) * 0.5, w: Math.hypot(numeric(w.b[0]) - numeric(w.a[0]), numeric(w.b[1]) - numeric(w.a[1])), ux: numeric(w.b[0]) - numeric(w.a[0]), uz: numeric(w.b[1]) - numeric(w.a[1]) }));
  const doorOps = allOpenings.length
    ? allOpenings.filter((o) => o.kind === 'door').map((o) => ({ x: numeric(o.x), y: numeric(o.y), w: numeric(o.width ?? 90), ux: numeric(o.ux ?? 1), uz: numeric(o.uz ?? 0) }))
    : (plan.doors || []).map((d: Row) => ({ x: (numeric(d.a[0]) + numeric(d.b[0])) * 0.5, y: (numeric(d.a[1]) + numeric(d.b[1])) * 0.5, w: Math.hypot(numeric(d.b[0]) - numeric(d.a[0]), numeric(d.b[1]) - numeric(d.a[1])), ux: numeric(d.b[0]) - numeric(d.a[0]), uz: numeric(d.b[1]) - numeric(d.a[1]) }));

  const normAng = (dx: number, dy: number) => round((Math.atan2(dy, dx) * 180) / Math.PI, 1);

  if (itype === 'curtain' && winOps.length) {
    const matched = winOps
      .map((op) => {
        const edge = edges.find((e) => _distToSeg2D(op.x, op.y, e.ax, e.ay, e.bx, e.by) <= 28);
        return edge ? { op, edge } : null;
      })
      .filter(Boolean) as Array<{ op: any; edge: any }>;
    const free = matched.find(({ op }) => existing_items.every((o) => o.type !== 'curtain' || Math.hypot(op.x - o.x, op.y - o.y) >= 35));
    const pick = free || matched[0];
    if (pick) {
      const px = pick.op.x + pick.edge.nx * 16;
      const py = pick.op.y + pick.edge.ny * 16;
      return [round(px, 2), round(py, 2), normAng(pick.edge.bx - pick.edge.ax, pick.edge.by - pick.edge.ay)];
    }
  }

  if (itype === 'lock' && doorOps.length) {
    const otherRooms = (plan.rooms || []).filter((r: Row) => r.id !== room.id && Array.isArray(r.p));
    const matched = doorOps
      .map((op) => {
        const edge = edges.find((e) => _distToSeg2D(op.x, op.y, e.ax, e.ay, e.bx, e.by) <= 28);
        if (!edge) return null;
        const shared = otherRooms.some((or: Row) => {
          for (let i = 0; i < or.p.length; i++) {
            const [ax, ay] = or.p[i], [bx, by] = or.p[(i + 1) % or.p.length];
            if (_distToSeg2D(op.x, op.y, ax, ay, bx, by) <= 28) return true;
          }
          return false;
        });
        return { op, edge, shared };
      })
      .filter(Boolean) as Array<{ op: any; edge: any; shared: boolean }>;
    matched.sort((a, b) => Number(a.shared) - Number(b.shared));
    if (matched[0]) {
      const { op, edge } = matched[0];
      const len = edge.len || 1;
      const ux = (edge.bx - edge.ax) / len, uy = (edge.by - edge.ay) / len;
      const px = op.x + ux * Math.min(op.w * 0.42, 34) + edge.nx * 14;
      const py = op.y + uy * Math.min(op.w * 0.42, 34) + edge.ny * 14;
      return [round(px, 2), round(py, 2), normAng(edge.bx - edge.ax, edge.by - edge.ay)];
    }
  }

  if (['ac', 'camera', 'switch'].includes(itype) && edges.length) {
    const allOps = [...winOps, ...doorOps];
    const solidEdges = [...edges].sort((a, b) => b.len - a.len);
    for (const edge of solidEdges) {
      if (edge.len < 80) continue;
      const fracs = [0.5, 0.28, 0.72, 0.18, 0.82];
      for (const f of fracs) {
        const wx = edge.ax + (edge.bx - edge.ax) * f;
        const wy = edge.ay + (edge.by - edge.ay) * f;
        if (allOps.some((op) => Math.hypot(wx - op.x, wy - op.y) < op.w * 0.55 + 24)) continue;
        const px = wx + edge.nx * 18;
        const py = wy + edge.ny * 18;
        if (!hasValue(point_in_poly(px, py, poly))) continue;
        if (existing_items.some((o) => Math.hypot(px - o.x, py - o.y) < 42)) continue;
        return [round(px, 2), round(py, 2), normAng(edge.bx - edge.ax, edge.by - edge.ay)];
      }
    }
  }

  if (itype === 'lamp') {
    return [round(base_x, 2), round(base_y, 2), 0];
  }

  const furniture: Array<Row> = Array.isArray(plan.furniture) ? plan.furniture : [];
  if (furniture.length) {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const minX = Math.min(...xs) + 26, maxX = Math.max(...xs) - 26;
    const minY = Math.min(...ys) + 26, maxY = Math.max(...ys) - 26;
    const cands: Array<[number, number, number]> = [];
    for (let gy = minY; gy <= maxY; gy += 28) {
      for (let gx = minX; gx <= maxX; gx += 28) {
        if (!hasValue(point_in_poly(gx, gy, poly))) continue;
        if (_pointHitsFurniture(gx, gy, furniture, 22)) continue;
        if (edges.some((e) => _distToSeg2D(gx, gy, e.ax, e.ay, e.bx, e.by) < 20)) continue;
        if (existing_items.some((o) => Math.hypot(gx - o.x, gy - o.y) < 32)) continue;
        cands.push([gx, gy, Math.hypot(gx - base_x, gy - base_y)]);
      }
    }
    if (cands.length) {
      cands.sort((a, b) => a[2] - b[2]);
      return [round(cands[0][0], 2), round(cands[0][1], 2), 0];
    }
  }

  const offsets = [
    [0, 0], [26, 0], [-26, 0], [0, 26], [0, -26],
    [32, 24], [-32, 24], [32, -24], [-32, -24], [52, 0], [-52, 0],
  ];
  for (let [dx, dy] of offsets) {
    let [cand_x, cand_y] = [base_x + dx, base_y + dy];
    if (!hasValue(point_in_poly(cand_x, cand_y, poly))) continue;
    if (existing_items.every((o) => Math.hypot(cand_x - o.x, cand_y - o.y) >= 20)) {
      return [round(cand_x, 2), round(cand_y, 2), 0];
    }
  }
  return [round(base_x, 2), round(base_y, 2), 0];
}

export function _resolve_room_by_hint(home: Home, plan: Row, hint: string): Row | null {
  const h = (hint || '').trim();
  if (!hasValue(h)) {
    return null;
  }

  for (let r of plan.rooms ?? []) {
    if (r.id === h || r.name === h) {
      return r;
    }
  }
  for (let r of plan.rooms ?? []) {
    if (contains(r.name, h) || contains(h, r.name)) {
      return r;
    }
  }
  return null;
}

export function add_device_to_room(
  home: Home,
  key: string,
  m: Row,
  body: Row,
  role: string,
  on_after_change: any = null,
): Row {
  // Quick-add a smart device or furniture item into a chosen room with auto placement.
  check_edit_permission(home, role);
  const types = get_types(home);
  const itype = String(body.type ?? '').trim();
  if (!contains(types, itype)) {
    throw new Problem(`未知的设备类型 '${itype}'。`);
  }
  const tspec = types[itype];
  let room: any = _resolve_room_by_hint(home, m.plan, String(body.room_id ?? body.room ?? ''));
  if (!room) {
    const rooms = m.plan.rooms ?? [];
    if (!hasValue(rooms)) {
      throw new Problem('当前户型尚未创建房间，请先添加房间。');
    }
    room = rooms[0];
  }
  const raw_name = String(body.name ?? '').trim() || `${room.name}${tspec.name}`;
  if (!good_name(raw_name)) {
    throw new Problem('请输入 1–70 字符的有效设备名称。');
  }
  let raw_id: any = String(body.id ?? '').trim() || `${room.id}-${itype}-${token(2)}`;
  if (!good_id(raw_id) || m.plan.items.some((o) => o.id === raw_id)) {
    raw_id = `${itype}-${token(4)}`;
  }
  let x: any;
  let y: any;
  let autoAngle = 0;
  if (
    contains(body, 'x') &&
    contains(body, 'y') &&
    is_num(body.x, -15000, 15000) &&
    is_num(body.y, -15000, 15000)
  ) {
    [x, y] = [round(numeric(body.x), 2), round(numeric(body.y), 2)];
    if (!hasValue(point_in_poly(x, y, m.plan.outline))) {
      throw new Problem('摆放位置超出当前户型范围。');
    }
    const landed_rm = room_for_item(m.plan, { x: x, y: y });
    if (hasValue(landed_rm)) {
      room = landed_rm;
    }
  } else {
    [x, y, autoAngle] = _pick_room_point(home, m.plan, room, m.plan.items, itype);
  }
  const obj: Row = {
    id: raw_id,
    type: itype,
    name: raw_name,
    x: x,
    y: y,
    w: numeric(tspec.w ?? 40),
    h: numeric(tspec.h ?? 40),
    angle: is_num(Number(body.angle), -3600, 3600) ? Number(body.angle) : autoAngle,
  };
  ensure_defaults(obj, tspec);
  if (['off', 'restore', 'on'].includes(String(body.power_on_behavior))) {
    obj.power_on_behavior = String(body.power_on_behavior);
  }
  if (body.lumens_gain !== undefined && is_num(Number(body.lumens_gain), 0, 800)) {
    obj.lumens_gain = Number(body.lumens_gain);
  }
  if (isRow(body.energy_profile)) {
    const ep = body.energy_profile;
    const rated_w = Number(ep.rated_w ?? 10);
    const idle_w = Number(ep.idle_w ?? 0.3);
    const supply = ep.supply === 'battery' ? 'battery' : 'mains';
    const battery_wh = is_num(Number(ep.battery_wh ?? 20), 0.1, 2000) ? Number(ep.battery_wh ?? 20) : 20;
    const curve_mode = ['constant', 'linear', 'delta_temp', 'duty_cycle', 'formula'].includes(String(ep.curve_mode))
      ? String(ep.curve_mode)
      : 'constant';
    if (is_num(rated_w, 0, 10000) && is_num(idle_w, 0, 500)) {
      obj.energy_profile = {
        rated_w,
        idle_w,
        supply,
        ...(supply === 'battery' ? { battery_wh } : {}),
        curve_mode,
        ...(ep.curve_cap ? { curve_cap: String(ep.curve_cap).slice(0, 48) } : {}),
        ...(isRow(ep.low_power_mode) && ep.low_power_mode.enabled
          ? {
              low_power_mode: {
                enabled: true,
                cap: String(ep.low_power_mode.cap || 'eco_mode'),
                value: ep.low_power_mode.value !== undefined ? ep.low_power_mode.value : true,
                factor: is_num(Number(ep.low_power_mode.factor ?? 0.5), 0.05, 0.95) ? Number(ep.low_power_mode.factor ?? 0.5) : 0.5,
              },
            }
          : {}),
      };
      if (obj.energy_profile.low_power_mode && !contains(obj, 'eco_mode')) {
        obj.eco_mode = false;
      }
    }
  }
  if (isRow(body.initial)) {
    for (const [k, v] of entries(body.initial)) {
      if (contains(tspec.caps ?? {}, k) && valid_cap_value(tspec.caps[k], v)) {
        obj[k] = v;
      } else if (contains(tspec.read_caps ?? {}, k) && valid_cap_value(tspec.read_caps[k], v)) {
        obj[k] = v;
      }
    }
  }
  m.plan.items.push(obj);
  m.rev += 1;
  home.repo.record_event(key, obj.id, 'ok', `已添加设备「${obj.name}」至 ${room.name}`, undefined, 'layout');
  if (hasValue(on_after_change)) {
    on_after_change(key, m);
  }
  home.repo.write_model(key, m);
  return obj;
}

export function update_device(
  home: Home,
  key: string,
  m: Row,
  device_id: string,
  body: Row,
  role: string,
  on_after_change: any = null,
): Row {
  // Update device display name or reassign it to another room cleanly.
  check_edit_permission(home, role);
  const obj = _find_item(m, device_id);
  const changed: any[] = [];
  if (contains(body, 'name')) {
    const new_name = String(body.name).trim();
    if (!good_name(new_name)) {
      throw new Problem('请输入 1–70 字符的有效设备名称。');
    }
    if (new_name !== obj.name) {
      obj.name = new_name;
      changed.push(`重命名为「${new_name}」`);
    }
  }
  if (contains(body, 'room_id') && hasValue(body.room_id)) {
    const target_rm = _resolve_room_by_hint(home, m.plan, String(body.room_id));
    if (!target_rm) {
      throw new Problem('找不到目标房间。');
    }
    const cur_rm = room_for_item(m.plan, obj);
    if (!cur_rm || cur_rm.id !== target_rm.id) {
      let [nx, ny, autoAngle] = _pick_room_point(
        home,
        m.plan,
        target_rm,
        m.plan.items.filter((o) => o.id !== device_id),
        obj.type,
      );
      [obj.x, obj.y] = [nx, ny];
      if (!contains(body, 'angle') && autoAngle) {
        obj.angle = autoAngle;
      }
      if (obj.mount === 'ceiling') {
        take(obj, 'mount');
      }
      changed.push(`移至 ${target_rm.name}`);
    }
  }
  if (contains(body, 'x') && contains(body, 'y')) {
    if (!is_num(body.x, -15000, 15000) || !is_num(body.y, -15000, 15000)) {
      throw new Problem('设备坐标不合法。');
    }
    const nx = round(Number(body.x), 1);
    const ny = round(Number(body.y), 1);
    if (nx !== obj.x || ny !== obj.y) {
      obj.x = nx;
      obj.y = ny;
      if (obj.mount === 'ceiling') take(obj, 'mount');
      changed.push('移动位置');
    }
  }
  if (contains(body, 'angle')) {
    if (!is_num(body.angle, -3600, 3600)) {
      throw new Problem('设备旋转角度不合法。');
    }
    const nextAngle = round(((Number(body.angle) % 360) + 360) % 360, 1);
    if (nextAngle !== (obj.angle ?? 0)) {
      obj.angle = nextAngle;
      changed.push(`旋转至 ${nextAngle}°`);
    }
  }
  if (contains(body, 'sim_fault')) {
    const fault = String(body.sim_fault ?? 'ok');
    if (!['ok', 'offline', 'timeout'].includes(fault)) {
      throw new Problem('不支持的故障模拟状态。');
    }
    if (fault === 'ok') {
      take(obj, 'sim_fault');
      changed.push('恢复模拟在线');
    } else {
      obj.sim_fault = fault;
      changed.push(fault === 'offline' ? '设为模拟离线' : '设为模拟超时');
    }
  }
  if (contains(body, 'power_on_behavior')) {
    const pob = String(body.power_on_behavior ?? 'restore');
    if (!['off', 'restore', 'on'].includes(pob)) {
      throw new Problem('不支持的通电恢复行为。');
    }
    const labelMap: Row = { off: '保持关闭', restore: '恢复断电前', on: '通电即开' };
    obj.power_on_behavior = pob;
    changed.push(`断电恢复设为${labelMap[pob]}`);
  }
  if (contains(body, 'pin_manual')) {
    const pin = Boolean(body.pin_manual);
    const devOvs = (m.device_overrides ??= {});
    if (pin) {
      devOvs[obj.id] = { kind: 'pinned', ts: Date.now() / 1000, actor_name: '设备锁定' };
      changed.push('已开启手动锁定保护');
    } else if (devOvs[obj.id]) {
      delete devOvs[obj.id];
      changed.push('已解除手动锁定');
    }
  }
  const tspec = get_types(home)[obj.type] ?? {};
  const deferredMemberEvents: Array<{ memberId: string; event: string }> = [];
  if (contains(body, 'telemetry') && isRow(body.telemetry)) {
    const patch = body.telemetry;
    const readCaps: Row = tspec.read_caps ?? {};
    const defaults: Row = tspec.telemetry_defaults ?? {};
    const prevDist = Number(obj.distance_m ?? defaults.distance_m ?? 20);
    const prevToward = Boolean(obj.moving_toward_home ?? defaults.moving_toward_home ?? false);
    const prevInBed = Boolean(obj.in_bed ?? defaults.in_bed ?? false);
    const prevStage = String(obj.sleep_stage ?? defaults.sleep_stage ?? '清醒');
    if (contains(patch, 'owner_member')) {
      const nextOwner = patch.owner_member ? String(patch.owner_member) : '';
      if (!nextOwner || (m.members ?? []).some((mb: Row) => mb.id === nextOwner)) {
        obj.owner_member = nextOwner || null;
        changed.push('更新绑定成员');
      }
    }
    for (const [tk, rawVal] of entries(patch)) {
      if (tk === 'owner_member' || tk === 'online') continue;
      if (!Object.hasOwn(readCaps, tk) && !Object.hasOwn(defaults, tk)) continue;
      const dom = readCaps[tk];
      let val: any = rawVal;
      if (tk === 'last_unlock_member') {
        val = String(rawVal ?? '').slice(0, 64);
      } else if (Array.isArray(dom) && dom.length >= 2) {
        if (typeof dom[0] === 'boolean') {
          val = Boolean(rawVal);
        } else if (typeof dom[0] === 'number') {
          const n = numeric(rawVal);
          if (!Number.isFinite(n)) continue;
          val = Math.min(dom[1], Math.max(dom[0], Math.round(n * 10) / 10));
        } else if (typeof dom[0] === 'string') {
          if (!dom.includes(String(rawVal))) {
            continue;
          }
          val = String(rawVal);
        }
      }
      obj[tk] = val;
      changed.push(`${tspec.read_meta?.[tk]?.label || tk}=${val}`);
    }
    if (obj.type === 'phone_tracker') {
      const dist = Number(obj.distance_m ?? 20);
      const toward = Boolean(obj.moving_toward_home ?? false);
      obj.zone = deriveGeofenceZone(dist, toward);
      const ownerId = obj.owner_member;
      if (ownerId && (m.members ?? []).some((mb: Row) => mb.id === ownerId)) {
        if (prevDist > 80 && dist <= 80) {
          deferredMemberEvents.push({ memberId: ownerId, event: 'arrive' });
        } else if (prevDist > 80 && (prevDist > 1500 || !prevToward) && dist <= 1500 && dist > 80 && toward) {
          deferredMemberEvents.push({ memberId: ownerId, event: 'arriving' });
        } else if ((prevDist < 300 || prevToward) && dist >= 300 && !toward) {
          deferredMemberEvents.push({ memberId: ownerId, event: 'leave' });
        }
      }
    } else if (obj.type === 'bed_sensor') {
      if (patch.in_bed === false) {
        obj.sleep_stage = '清醒';
      } else if (['浅睡', '深睡'].includes(String(patch.sleep_stage ?? ''))) {
        obj.in_bed = true;
      }
      const nextInBed = Boolean(obj.in_bed ?? false);
      const nextStage = String(obj.sleep_stage ?? '清醒');
      const ownerId = obj.owner_member;
      if (ownerId && (m.members ?? []).some((mb: Row) => mb.id === ownerId)) {
        if (prevStage === '清醒' && ['浅睡', '深睡'].includes(nextStage)) {
          deferredMemberEvents.push({ memberId: ownerId, event: 'sleep' });
        } else if ((prevStage !== '清醒' && nextStage === '清醒') || (prevInBed && !nextInBed)) {
          const owner = (m.members ?? []).find((mb: Row) => mb.id === ownerId);
          if (owner?.sleeping || (prevStage !== '清醒' && nextStage === '清醒')) {
            deferredMemberEvents.push({ memberId: ownerId, event: 'wake' });
          }
        }
      }
    }
  }
  if (contains(body, 'trigger_event') && isRow(body.trigger_event)) {
    const ev = body.trigger_event;
    const nowMs = Date.now();
    if (ev.kind === 'button_press' && obj.type === 'wireless_button') {
      const action = String(ev.action ?? '单击');
      if (!['单击', '双击', '长按', '旋转'].includes(action)) {
        throw new Problem('不支持的按键动作。');
      }
      obj.last_action = action;
      m.studioEvents = [
        ...(m.studioEvents ?? []),
        { event: 'button_press', device_id: obj.id, action, at: nowMs },
      ].slice(-20);
      changed.push(`触发${action}`);
    } else if (ev.kind === 'lock_unlock' && obj.type === 'lock') {
      const method = String(ev.method ?? '指纹');
      if (!['指纹', '人脸', 'NFC', '密码', '钥匙', 'App'].includes(method)) {
        throw new Problem('不支持的开锁方式。');
      }
      const members = m.members ?? [];
      const member =
        members.find((mb: Row) => mb.id === ev.member_id) ??
        members.find((mb: Row) => mb.id === m.active_member_id) ??
        members[0];
      const memberId = member?.id ?? '';
      const memberName = member?.name ?? '成员';
      obj.locked = false;
      obj.last_unlock_method = method;
      obj.last_unlock_member = memberId;
      m.studioEvents = [
        ...(m.studioEvents ?? []),
        { event: 'lock_unlock', device_id: obj.id, member_id: memberId, method, at: nowMs },
      ].slice(-20);
      changed.push(`${memberName}通过${method}开锁`);
      if (member && member.presence !== 'home') {
        deferredMemberEvents.push({ memberId: member.id, event: 'arrive' });
      }
    }
  }
  if (hasValue(changed)) {
    m.rev += 1;
    home.repo.record_event(key, obj.id, 'ok', `${obj.name} · ${changed.join('，')}`, undefined, 'layout');
    if (hasValue(on_after_change)) {
      on_after_change(key, m);
    }
    home.repo.write_model(key, m);
    for (const de of deferredMemberEvents) {
      try {
        if (home.on_member_event) {
          home.on_member_event(home, key, m, de.memberId, de.event, role);
        } else {
          const mb = (m.members ?? []).find((x: Row) => x.id === de.memberId);
          if (mb) {
            if (de.event === 'sleep') {
              mb.presence = 'home';
              mb.sleeping = true;
            } else if (de.event === 'wake') {
              mb.presence = 'home';
              mb.sleeping = false;
            } else if (de.event === 'arrive') {
              mb.presence = 'home';
            } else if (de.event === 'leave') {
              mb.presence = 'away';
              mb.sleeping = false;
            }
            home.repo.write_model(key, m);
          }
        }
      } catch {
        // Ignore non-fatal member event bridge failure in simulation mode
      }
    }
  }
  return obj;
}

export function save_walls(home: Home, key: string, m: Row, walls: any, role: string): Row[] {
  check_edit_permission(home, role);
  if (!Array.isArray(walls) || walls.length > 200) {
    throw new Problem('墙体数据无效或数量超过上限（200）。');
  }
  const cleanWalls: Row[] = [];
  for (const w of walls) {
    if (!isRow(w) || !is_point(w.a) || !is_point(w.b)) {
      throw new Problem('墙体端点坐标不合法。');
    }
    const [x1, y1] = w.a;
    const [x2, y2] = w.b;
    if (
      !is_num(x1, -15000, 15000) ||
      !is_num(y1, -15000, 15000) ||
      !is_num(x2, -15000, 15000) ||
      !is_num(y2, -15000, 15000)
    ) {
      throw new Problem('墙体坐标超出有效范围。');
    }
    if (Math.hypot(x2 - x1, y2 - y1) < 1) continue;
    cleanWalls.push({
      a: [round(Number(x1), 1), round(Number(y1), 1)],
      b: [round(Number(x2), 1), round(Number(y2), 1)],
      ...(w.custom ? { custom: true } : {}),
    });
  }
  m.plan.walls = cleanWalls;
  m.rev += 1;
  const customCount = cleanWalls.filter((w) => w.custom).length;
  home.repo.record_event(key, null, 'ok', `更新户型墙体（含 ${customCount} 段自定义墙体）`, undefined, 'layout');
  home.repo.write_model(key, m);
  return cleanWalls;
}

export function import_items_batch(
  home: Home,
  key: string,
  m: Row,
  body: Row,
  role: string,
  dry_run: boolean = false,
): number | Row {
  // Atomic CSV or JSON batch item import with smart room-name auto-placement & dry-run preview (F1).
  check_edit_permission(home, role);
  const fmt = body.format ?? 'csv';
  const raw_text = body.content ?? '';
  let mode: any = body.mode ?? 'merge';
  if (!['merge', 'replace'].includes(mode)) {
    mode = 'merge';
  }
  if (!(typeof raw_text === 'string') || !hasValue(raw_text.trim())) {
    throw new Problem('导入文件内容为空。');
  }
  const types = get_types(home);
  const outline = m.plan.outline;
  const existing_by_id: any = Object.fromEntries(m.plan.items.map((o) => [o.id, o]));
  const rows_to_apply: any[] = [];
  const preview_rows: any[] = [];
  const placed_pool = mode === 'merge' ? sequence(m.plan.items) : [];
  let raw_list: any;
  if (fmt === 'csv') {
    const reader = parseCsv(raw_text.trim());
    const fields = new Set<any>(reader.fieldnames || []);
    if (
      !hasValue(Array.from(new Set<any>(['id', 'name', 'type'])).every((k) => fields.has(k))) ||
      (!hasValue(Array.from(new Set<any>(['x', 'y'])).every((k) => fields.has(k))) &&
        !contains(fields, 'room'))
    ) {
      throw new Problem('CSV 表头需包含 id, name, type，以及 (x, y) 坐标或 room 房间列。');
    }
    raw_list = sequence(reader);
  } else {
    try {
      const parsed = JSON.parse(raw_text);
      raw_list = isRow(parsed) && contains(parsed, 'items') ? parsed.items : parsed;
    } catch (error) {
      throw new Problem('JSON 格式解析失败。');
    }
    if (!Array.isArray(raw_list)) {
      throw new Problem('JSON 资产文件需为物品数组。');
    }
  }
  if (size(raw_list) === 0 || size(raw_list) > 200) {
    throw new Problem('单次批量导入条数需在 1–200 条之间。');
  }
  const seen = new Set<any>();
  for (let [idx, row] of enumerate(raw_list, fmt === 'csv' ? 2 : 1)) {
    const prefix = `第 ${idx} 行校验失败（整批已原子回滚）：`;
    const iid = String(row.id ?? '').trim();
    const iname = String(row.name ?? '').trim();
    const itype = String(row.type ?? '').trim();
    const room_hint = String(row.room ?? '').trim();
    let row_err: any = null;
    if (!good_id(iid) || contains(seen, iid)) {
      row_err = `物品编号 '${iid}' 非法或重复。`;
    } else {
      seen.add(iid);
    }
    if (!hasValue(row_err) && !good_name(iname)) {
      row_err = '物品名称无效。';
    }
    if (!hasValue(row_err) && ![...Object.keys(types), 'scanned'].includes(itype)) {
      row_err = `未知的设备/家具类型 '${itype}'。`;
    }
    let x: any;
    let y: any;
    let w: any;
    let h: any;
    let ang: any;
    x = y = w = h = ang = 0.0;
    let resolved_room_name: any = '';
    if (!hasValue(row_err)) {
      const tspec = types[itype] ?? {};
      const x_raw = String(row.x ?? '').trim();
      const y_raw = String(row.y ?? '').trim();
      try {
        w = hasValue(String(row.w ?? '').trim()) ? numeric(row.w) : numeric(tspec.w ?? 40);
        h = hasValue(String(row.h ?? '').trim()) ? numeric(row.h) : numeric(tspec.h ?? 40);
        ang = hasValue(String(row.angle ?? '').trim()) ? numeric(row.angle) : 0.0;
        if (x_raw !== '' && y_raw !== '') {
          x = numeric(x_raw);
          y = numeric(y_raw);
        } else if (hasValue(room_hint)) {
          const rm_hit = _resolve_room_by_hint(home, m.plan, room_hint);
          if (!rm_hit) {
            row_err = `未找到名称为 '${room_hint}' 的房间。`;
          } else {
            [x, y] = _pick_room_point(home, m.plan, rm_hit, placed_pool);
            resolved_room_name = rm_hit.name;
          }
        } else {
          row_err = '缺少坐标 (x, y) 且未提供所属房间 (room)。';
        }
      } catch (error) {
        row_err = '坐标或尺寸数值格式错误。';
      }
    }
    if (!hasValue(row_err) && !hasValue(point_in_poly(x, y, outline))) {
      row_err = `坐标 (${x}, ${y}) 越出当前户型外边界。`;
    }
    let obj: any = null;
    if (!hasValue(row_err)) {
      obj = { id: iid, name: iname, type: itype, x: x, y: y, w: w, h: h, angle: ang };
      if (!hasValue(resolved_room_name)) {
        const rm_auto = room_for_item(m.plan, obj);
        resolved_room_name = rm_auto ? rm_auto.name : '公共区';
      }
      if (contains(types, itype)) {
        ensure_defaults(obj, types[itype]);
        const caps = types[itype].caps ?? {};
        for (let [ck, dom] of entries(caps)) {
          const raw_v = row[ck];
          if (raw_v == null || String(raw_v).trim() === '') {
            continue;
          }
          const s_v = String(raw_v).trim();
          if (typeof dom[0] === 'boolean') {
            const lo_s = s_v.toLowerCase();
            if (!['true', '1', 'yes', 'on', 'false', '0', 'no', 'off'].includes(lo_s)) {
              row_err = `字段 ${ck} 布尔值无效 '${s_v}'。`;
              break;
            }
            obj[ck] = ['true', '1', 'yes', 'on'].includes(lo_s);
          } else if (['number', 'number'].includes(typeof dom[0])) {
            let nv: any;
            try {
              nv = numeric(s_v);
              nv = Number.isInteger(nv) ? integer(nv) : nv;
            } catch (error) {
              row_err = `字段 ${ck} 不是有效数字。`;
              break;
            }
            if (!valid_cap_value(dom, nv)) {
              row_err = `字段 ${ck}=${nv} 超出允许值域 ${dom}。`;
              break;
            }
            obj[ck] = nv;
          } else {
            if (!valid_cap_value(dom, s_v)) {
              row_err = `不支持的 ${ck} 取值 '${s_v}'。`;
              break;
            }
            obj[ck] = s_v;
          }
        }
      }
    }
    if (hasValue(row_err)) {
      if (!hasValue(dry_run)) {
        throw new Problem(`${prefix}${row_err}`);
      }
      preview_rows.push({
        line: idx,
        id: iid || '-',
        name: iname || '-',
        type: itype || '-',
        room: room_hint || '-',
        action: 'error',
        ok: false,
        error: row_err,
      });
      continue;
    }
    const action_kind = contains(existing_by_id, iid) ? 'update' : 'new';
    rows_to_apply.push(obj);
    placed_pool.push(obj);
    preview_rows.push({
      line: idx,
      id: iid,
      name: iname,
      type: itype,
      type_label: (types[itype] ?? {}).name ?? itype,
      room: resolved_room_name,
      action: action_kind,
      ok: true,
      error: null,
    });
  }
  if (hasValue(dry_run)) {
    const valid_c = sum(preview_rows.filter((r) => hasValue(r.ok)).map((r) => 1));
    const invalid_c = size(preview_rows) - valid_c;
    return {
      total: size(preview_rows),
      valid: valid_c,
      invalid: invalid_c,
      new_count: sum(preview_rows.filter((r) => r.action === 'new').map((r) => 1)),
      update_count: sum(preview_rows.filter((r) => r.action === 'update').map((r) => 1)),
      rows: preview_rows,
    };
  }
  if (mode === 'replace') {
    m.plan.items = sequence(rows_to_apply);
  } else {
    const by_id: any = Object.fromEntries(m.plan.items.map((o) => [o.id, o]));
    for (let new_obj of rows_to_apply) {
      by_id[new_obj.id] = new_obj;
    }
    m.plan.items = sequence(Object.values<any>(by_id));
  }
  m.rev += 1;
  home.repo.record_event(
    key,
    null,
    'ok',
    `批量原子导入成功：共更新/新增 ${size(rows_to_apply)} 件家居资产`,
    undefined,
    'import',
  );
  home.repo.write_model(key, m);
  return size(rows_to_apply);
}
