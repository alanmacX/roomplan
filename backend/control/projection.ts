import {
  type Row,
  type Home,
  Problem,
  room_for_item,
  isRow,
  hasValue,
  contains,
  take,
  sequence,
  entries,
  numeric,
  integer,
  round,
} from '../domain.ts';
import { get_types } from '../device/registry.ts';
const ROLE_POLICIES: Row = {
  admin: {
    label: '家庭成员',
    can_edit_layout: true,
    can_manage_types: true,
    can_import_export: true,
    allowed_zones: new Set<any>(['public', 'rest', 'work', 'guest']),
    hide_private_occupancy: false,
  },
  member: {
    label: '家庭成员',
    can_edit_layout: true,
    can_manage_types: true,
    can_import_export: true,
    allowed_zones: new Set<any>(['public', 'rest', 'work', 'guest']),
    hide_private_occupancy: false,
  },
  guest: {
    label: '访客模式',
    can_edit_layout: false,
    can_manage_types: false,
    can_import_export: false,
    allowed_zones: new Set<any>(['public', 'guest']),
    hide_private_occupancy: true,
  },
};
export function check_edit_permission(home: Home, role: string): void {
  if (!hasValue((ROLE_POLICIES[role] ?? ROLE_POLICIES.guest).can_edit_layout)) {
    throw new Problem('访客模式无权修改，请先切回家庭成员。', 403);
  }
}

export function is_room_private(room: Row | null | undefined): boolean {
  if (typeof room?.private === 'boolean') return room.private;
  return ['rest', 'work'].includes(room?.zone ?? 'public');
}

export function has_temp_room_grant(
  guest_pass: Row | null | undefined,
  room_id: string | null | undefined,
  now: number = Date.now() / 1000,
): boolean {
  return (
    isRow(guest_pass) &&
    hasValue(guest_pass.active) &&
    numeric(guest_pass.expires_at ?? 0) > now &&
    isRow(guest_pass.temp_rooms) &&
    room_id != null &&
    numeric(guest_pass.temp_rooms[room_id] ?? 0) > now
  );
}

export function check_room_access(
  home: Home,
  role: string,
  plan: Row,
  item: Row,
  guest_pass: Row | null = null,
): Row | null {
  const room = room_for_item(plan, item);
  if (role === 'guest' && has_temp_room_grant(guest_pass, room?.id)) {
    return room;
  }
  const policy = ROLE_POLICIES[role] ?? ROLE_POLICIES.guest;
  const zone = (room || {}).zone ?? 'public';
  if (role === 'guest' && is_room_private(room)) {
    throw new Problem(`「${room ? room.name : zone}」已开启隐私保护，访客无权操作。`, 403);
  }
  if (!contains(policy.allowed_zones, zone) && !(role === 'guest' && room && !is_room_private(room))) {
    throw new Problem(`访客模式下不能操作「${room ? room.name : zone}」。`, 403);
  }
  return room;
}

export function guest_events(
  events: any,
  visible: any,
  rooms: Array<Row> = [],
  members: Array<Row> = [],
): any {
  const privateRoomNames = new Set<string>(['主卧', '长辈']);
  for (const r of rooms || []) {
    if (is_room_private(r) && r?.name) privateRoomNames.add(String(r.name));
  }
  const memberNames = (members || [])
    .map((mb) => String(mb?.name ?? '').trim())
    .filter((n) => n.length >= 2)
    .sort((a, b) => b.length - a.length);
  return events
    .filter((ev) => {
      if (!contains(visible, ev.device)) return false;
      const msg = String(ev.message ?? '');
      for (const rn of privateRoomNames) {
        if (rn && msg.includes(rn)) return false;
      }
      return true;
    })
    .map((ev) => {
      let msg = String(ev.message ?? '');
      if (ev.actor) msg = msg.replace(`${ev.actor} · `, '');
      for (const mn of memberNames) {
        msg = msg.replaceAll(mn, '成员');
      }
      return {
        ...ev,
        actor: null,
        actor_redacted: true,
        actor_remaining_sec: 0,
        message: msg,
      };
    });
}

export function project_snapshot(
  home: Home,
  key: string,
  role: string = 'admin',
  model_override: Row | null = null,
): Row {
  const m = model_override != null ? model_override : home.repo.read_model(key);
  const policy = ROLE_POLICIES[role] ?? ROLE_POLICIES.guest;
  const types = get_types(home);
  const scenes = role === 'guest' ? {} : home.repo.read_scenes(key);
  const automations = role === 'guest' ? [] : home.repo.read_automations(key);
  let events: any = home.repo.query_events(key, undefined, 18);
  let now: any = Date.now() / 1000;
  const clim = m.climate ?? {};
  const is_stale =
    hasValue(clim.stale_sim) || now - numeric(clim.updated_ts ?? now) > numeric(clim.ttl ?? 300);
  const total_lux = numeric(clim.lux ?? 110);
  let lamp_gain: any = 0.0;

  for (let it of m.plan.items) {
    const tspec = types[it.type] ?? {};
    if (hasValue(it.power) && (tspec.lumens_gain ?? 0) > 0) {
      const lvl = numeric(it.level ?? 100) / 100.0;
      lamp_gain += tspec.lumens_gain * lvl;
    }
  }
  const ambient_lux = round(Math.max(0.0, total_lux - lamp_gain * 0.45), 1);
  const plan_out = JSON.parse(JSON.stringify(m.plan));
  for (let r of plan_out.rooms ?? []) {
    r.private = is_room_private(r);
  }
  const occupied_out = { ...(m.occupied ?? {}) };
  now = Date.now() / 1000;
  let g_pass: any = m.guest_pass;
  if (isRow(g_pass) && hasValue(g_pass.active) && numeric(g_pass.expires_at ?? 0) <= now) {
    g_pass = null;
  }
  let g_reqs: any = (m.guest_requests || []).filter((r) => now - numeric(r.created_at ?? 0) < 3600 * 6);
  let hidden_room_ids: any = new Set<any>();
  const guest_requestable_items: Row[] = [];

  let rid: any;
  if (hasValue(policy.hide_private_occupancy)) {
    const private_rids = plan_out.rooms.filter((r) => is_room_private(r)).map((r) => r.id);
    if (isRow(g_pass) && hasValue(g_pass.active) && Array.isArray(g_pass.allowed_rooms)) {
      const allowed_rids = new Set<any>(g_pass.allowed_rooms);
      hidden_room_ids = new Set<any>([
        ...private_rids,
        ...plan_out.rooms.filter((r) => !contains(allowed_rids, r.id)).map((r) => r.id),
      ]);
    } else {
      hidden_room_ids = new Set<any>(private_rids);
    }
    hidden_room_ids = new Set<any>(
      [...hidden_room_ids].filter((rid) => !has_temp_room_grant(g_pass, rid, now)),
    );
    for (let r of plan_out.rooms) {
      if (contains(hidden_room_ids, r.id)) {
        r.restricted = true;
      }
    }
    const types = get_types(home);
    for (const it of m.plan.items || []) {
      const spec = types[it.type];
      if (!spec || !isRow(spec.caps) || Object.keys(spec.caps).length === 0) continue;
      if (it.type === 'camera' || it.type === 'lock') continue;
      if (spec.risk_level === 'high' || spec.readonly || spec.hide_in_main || spec.non_spatial) continue;
      const rm = room_for_item(m.plan, it);
      const isHiddenRoom = Boolean(rm && contains(hidden_room_ids, rm.id));
      const isServiceFiltered = Boolean(
        isRow(g_pass) &&
          hasValue(g_pass.active) &&
          g_pass.preset === 'service' &&
          !['lamp', 'switch', 'curtain'].includes(it.type),
      );
      if (isHiddenRoom || isServiceFiltered) {
        guest_requestable_items.push({
          id: it.id,
          name: it.name,
          type: it.type,
          room_id: rm?.id ?? null,
          room_name: rm?.name ?? '',
          restricted_room: isHiddenRoom,
          is_private: Boolean(rm && is_room_private(rm)),
        });
      }
    }
    plan_out.items = plan_out.items.filter((it) => {
      const spec = types[it.type];
      if (it.type === 'camera' || it.type === 'lock') return false;
      if (spec?.risk_level === 'high' || spec?.readonly || spec?.hide_in_main || spec?.non_spatial) return false;
      if (contains(hidden_room_ids, (room_for_item(plan_out, it) || {}).id)) return false;
      if (isRow(g_pass) && hasValue(g_pass.active) && g_pass.preset === 'service') {
        return ['lamp', 'switch', 'curtain'].includes(it.type);
      }
      return true;
    });
    for (let rid of hidden_room_ids) {
      take(occupied_out, rid);
    }
    g_reqs = g_reqs.slice(0, 3).map((r) => ({
      req_id: r.req_id,
      summary: r.summary,
      status: r.status,
      created_at: r.created_at,
    }));
    if (hasValue(g_pass)) {
      const activeTempRooms = isRow(g_pass.temp_rooms)
        ? Object.fromEntries(entries(g_pass.temp_rooms).filter(([, exp]) => numeric(exp) > now))
        : {};
      g_pass = Object.fromEntries(
        ['active', 'preset', 'label', 'expires_at', 'wifi_note', 'temp_bounds', 'allow_voice']
          .filter((k) => contains(g_pass, k))
          .map((k) => [k, g_pass[k]]),
      );
      if (Object.keys(activeTempRooms).length) {
        g_pass.temp_rooms = activeTempRooms;
      }
    }
    const visible = new Set<any>(plan_out.items.map((it) => it.id));
    events = guest_events(events, visible, m.plan?.rooms || [], m.members || []);
  }
  const dev_ovs_raw = m.device_overrides ?? {};
  const visible_item_ids = new Set<any>(plan_out.items.map((it) => it.id));
  const device_overrides_out: any = Object.fromEntries(
    entries(dev_ovs_raw)
      .filter(([did, info]) => contains(visible_item_ids, did) && isRow(info))
      .map(([did, info]) => [
        did,
        role === 'guest'
          ? Object.fromEntries(entries(info).filter(([k, v]) => !['actor_id', 'actor_name'].includes(k)))
          : info,
      ]),
  );
  const PINNED_THRESHOLD = now + 7200;
  const active_overrides: any = Object.fromEntries(
    entries(m.overrides ?? {})
      .filter(([rid, exp]) => exp > now && !contains(hidden_room_ids, rid))
      .map(([rid, exp]) => [rid, exp >= PINNED_THRESHOLD ? -1 : Math.max(1, integer(round(exp - now)))]),
  );

  for (let [did, info] of entries(device_overrides_out)) {
    rid = info.room_id;
    if (hasValue(rid) && !contains(active_overrides, rid)) {
      active_overrides[rid] = info.kind === 'pinned' ? -1 : 1;
    }
  }
  const active_due: Row = {};
  return {
    plan: plan_out,
    rev: m.rev,
    seq: m.seq,
    mode: m.mode,
    security: m.security ?? 'disarmed',
    members:
      role === 'guest'
        ? []
        : sequence(m.members || []).map((mb: Row) => ({
            ...mb,
            ac_fan: mb.ac_fan === '低风' || !['静音', '自动', '强风'].includes(mb.ac_fan) ? (mb.ac_fan === '低风' ? '静音' : '自动') : mb.ac_fan,
            sleep_ac_fan:
              mb.sleep_ac_fan === '低风' || !['静音', '自动', '强风'].includes(mb.sleep_ac_fan)
                ? '静音'
                : mb.sleep_ac_fan,
          })),
    active_member_id: role === 'guest' ? null : m.active_member_id,
    conflict_notice: role === 'guest' ? null : m.conflict_notice,
    active_activities:
      role === 'guest'
        ? {}
        : Object.fromEntries(
            entries(m.active_activities || {}).map(([sid, info]) => [
              sid,
              { id: sid, name: info.name ?? sid, rooms: info.rooms ?? [] },
            ]),
          ),
    guest_pass: isRow(g_pass) && hasValue(g_pass.active) ? g_pass : null,
    guest_requests: g_reqs,
    guest_requestable_items: role === 'guest' ? guest_requestable_items : [],
    inspection_alert: role === 'guest' ? null : m.inspection_alert,
    undo_stack: role === 'guest' ? [] : (m.undo_stack || []).slice(0, 6),
    occupied: occupied_out,
    overrides: active_overrides,
    device_overrides: device_overrides_out,
    due: active_due,
    climate: { ...clim, is_stale: is_stale, ambient_lux: ambient_lux },
    delay: m.delay ?? 6,
    last_explanation: role === 'guest' ? '' : (m.last_explanation ?? ''),
    scenes: scenes,
    automations: automations,
    automationNotices: role === 'guest' ? [] : (m.automationNotices ?? []),
    events: events,
    home_title: String(home.repo.read_setting('home_name') || '').trim() || undefined,
    mountOrigin: home.mount_origin,
    role: role,
    roleLabel: policy.label,
    permissions: {
      canEditLayout: policy.can_edit_layout,
      canManageTypes: policy.can_manage_types,
      canImportExport: policy.can_import_export,
      allowedZones: Array.from(policy.allowed_zones).sort(),
    },
  };
}
