import {
  type Row,
  type Home,
  Problem,
  token,
  room_for_item,
  isRow,
  size,
  hasValue,
  contains,
  integer,
  randomInt,
} from '../domain.ts';
import { check_edit_permission, is_room_private } from './projection.ts';
import { execute_action_batch } from './service.ts';
import { get_types, valid_cap_value } from '../device/registry.ts';
export function create_guest_pass(home: Home, key: string, m: Row, body: Row, role: string): Row {
  check_edit_permission(home, role);
  let preset: any = String(body.preset ?? 'party');
  if (!['party', 'stay', 'service'].includes(preset)) {
    preset = 'party';
  }
  const rooms = m.plan.rooms ?? [];
  let allow_voice: any;
  let default_hours: any;
  let default_label: any;
  let default_rooms: any;

  const open_rooms = rooms.filter((r) => !is_room_private(r));
  let temp_bounds: any;
  if (preset === 'stay') {
    default_rooms = open_rooms.filter((r) => ['public', 'guest'].includes(r.zone)).map((r) => r.id);
    [default_hours, default_label, temp_bounds, allow_voice] = [48, '亲友留宿', [22, 27], true];
  } else if (preset === 'service') {
    default_rooms = open_rooms.filter((r) => r.zone === 'public').map((r) => r.id);
    [default_hours, default_label, temp_bounds, allow_voice] = [2, '家政服务', [24, 27], false];
  } else {
    default_rooms = open_rooms.filter((r) => r.zone === 'public').map((r) => r.id);
    [default_hours, default_label, temp_bounds, allow_voice] = [4, '朋友聚会', [23, 27], true];
  }
  if (Array.isArray(body.temp_bounds) && body.temp_bounds.length === 2) {
    const rawLo = Number(body.temp_bounds[0]);
    const rawHi = Number(body.temp_bounds[1]);
    if (Number.isFinite(rawLo) && Number.isFinite(rawHi)) {
      const lo = Math.max(16, Math.min(30, Math.round(rawLo)));
      const hi = Math.max(16, Math.min(30, Math.round(rawHi)));
      temp_bounds = [Math.min(lo, hi), Math.max(lo, hi)];
    }
  }
  if (typeof body.allow_voice === 'boolean') {
    allow_voice = body.allow_voice;
  }
  let allowed_rooms: any = body.allowed_rooms;
  if (!Array.isArray(allowed_rooms) || !hasValue(allowed_rooms)) {
    allowed_rooms = default_rooms;
  }
  const valid_rids = new Set<any>(open_rooms.map((r) => r.id));
  allowed_rooms = allowed_rooms.filter((rid) => contains(valid_rids, rid));
  if (!hasValue(allowed_rooms)) {
    allowed_rooms = default_rooms;
  }
  const hours = Math.max(1, Math.min(168, integer(body.hours ?? default_hours)));
  let pin: any = String(body.pin ?? '').trim();
  if (!(/^\d+$/.test(pin) && size(pin) === 4 && !['2468', '1357', '0000'].includes(pin))) {
    while (hasValue(true)) {
      const cand = `${randomInt(9000) + 1000}`;
      if (!['2468', '1357', '0000'].includes(cand)) {
        pin = cand;
        break;
      }
    }
  }
  const now = Date.now() / 1000;
  const gp: Row = {
    pass_id: 'gp_' + token(3),
    preset: preset,
    label: String(body.label ?? default_label).trim() || default_label,
    pin: pin,
    allowed_rooms: allowed_rooms,
    temp_bounds: temp_bounds,
    allow_voice: allow_voice,
    allow_camera: false,
    wifi_note: String(body.wifi_note ?? 'Home_5G')
      .trim()
      .slice(0, 40),
    linked_scene_id: body.linked_scene_id || null,
    created_at: now,
    expires_at: now + hours * 3600,
    active: true,
  };
  m.guest_pass = gp;
  m.guest_requests = [];
  home.repo.record_event(
    key,
    null,
    'ok',
    `已生成访客通行证「${gp.label}」（有效期 ${hours} 小时）`,
    undefined,
    'guest',
  );
  home.repo.write_model(key, m);
  return gp;
}

export function update_guest_pass(home: Home, key: string, m: Row, body: Row, role: string): Row {
  check_edit_permission(home, role);
  const gp = m.guest_pass;
  const now = Date.now() / 1000;
  if (!isRow(gp) || !hasValue(gp.active) || Number(gp.expires_at ?? 0) <= now) {
    throw new Problem('当前没有生效中的访客通行证。', 404);
  }
  if (typeof body.allow_voice === 'boolean') {
    gp.allow_voice = body.allow_voice;
  }
  m.rev = (m.rev ?? 0) + 1;
  home.repo.record_event(
    key,
    null,
    'ok',
    gp.allow_voice ? '已开启访客语音助手' : '已停用访客语音助手',
    undefined,
    'guest',
  );
  home.repo.write_model(key, m);
  return gp;
}

export function revoke_guest_pass(home: Home, key: string, m: Row, role: string): string | null {
  check_edit_permission(home, role);
  const old = m.guest_pass;
  const linked = isRow(old) ? old.linked_scene_id : null;
  m.guest_pass = null;
  m.guest_requests = [];
  home.repo.record_event(key, null, 'ok', '已结束访客接待并收回临时通行证', undefined, 'guest');
  home.repo.write_model(key, m);
  return linked;
}

export function submit_guest_request(home: Home, key: string, m: Row, body: Row): Row {
  const kind = String(body.kind ?? 'device_action').trim();
  const note = String(body.note ?? '').trim().slice(0, 36);
  const now = Date.now() / 1000;
  const gp = m.guest_pass;
  const gpActive = isRow(gp) && hasValue(gp.active) && Number(gp.expires_at ?? 0) > now;

  if (kind === 'room_access') {
    if (!gpActive) {
      throw new Problem('当前未启用访客通行证，无法申请临时区域权限。', 400);
    }
    const roomId = String(body.room_id ?? '').trim();
    const room = (m.plan?.rooms ?? []).find((r: Row) => r.id === roomId) ?? null;
    if (!room) {
      throw new Problem('找不到要申请的房间。', 400);
    }
    const durationMin = Math.max(10, Math.min(180, integer(body.duration_min ?? 30)));
    const summary = `临时开放「${room.name}」（${durationMin} 分钟）${note ? ' ' + note : ''}`.slice(0, 120);
    const req: Row = {
      req_id: 'gr_' + token(3),
      kind: 'room_access',
      room_id: room.id,
      duration_min: durationMin,
      summary,
      actions: [],
      status: 'pending',
      created_at: now,
    };
    const reqs = (m.guest_requests ??= []);
    reqs.unshift(req);
    m.guest_requests = reqs.slice(0, 12);
    home.repo.record_event(key, null, 'ok', `访客发起临时申请：${summary}`, undefined, 'guest');
    home.repo.write_model(key, m);
    return req;
  }

  if (kind === 'extend_pass') {
    if (!gpActive) {
      throw new Problem('当前未启用访客通行证，无法申请延时。', 400);
    }
    const hours = Math.max(1, Math.min(12, integer(body.hours ?? 1)));
    const summary = `延长通行证 ${hours} 小时${note ? ' ' + note : ''}`.slice(0, 120);
    const req: Row = {
      req_id: 'gr_' + token(3),
      kind: 'extend_pass',
      hours,
      summary,
      actions: [],
      status: 'pending',
      created_at: now,
    };
    const reqs = (m.guest_requests ??= []);
    reqs.unshift(req);
    m.guest_requests = reqs.slice(0, 12);
    home.repo.record_event(key, null, 'ok', `访客发起临时申请：${summary}`, undefined, 'guest');
    home.repo.write_model(key, m);
    return req;
  }

  const summary = String(body.summary ?? '')
    .trim()
    .slice(0, 80);
  const rawActions = body.actions ?? [];
  if (!hasValue(summary) || !Array.isArray(rawActions) || !hasValue(rawActions)) {
    throw new Problem('请填写具体的临时申请内容。');
  }
  const types = get_types(home);
  const itemsById = new Map<string, Row>((m.plan?.items ?? []).map((it: Row) => [it.id, it]));
  const sanitizedActions: Row[] = [];
  const targetNames: string[] = [];
  for (const act of rawActions.slice(0, 6)) {
    if (!isRow(act)) throw new Problem('申请动作格式不正确。');
    const devId = String(act.deviceId ?? act.device_id ?? '').trim();
    const cap = String(act.capability ?? '').trim();
    const item = itemsById.get(devId);
    const spec = item ? types[item.type] : null;
    if (!item || !spec) throw new Problem('申请包含不存在的设备。', 400);
    const room = room_for_item(m.plan, item);
    if (room && is_room_private(room)) {
      throw new Problem('访客不可申请控制私密房间内的设备。', 403);
    }
    if (
      item.type === 'camera' ||
      item.type === 'lock' ||
      spec.risk_level === 'high' ||
      spec.readonly ||
      spec.hide_in_main ||
      spec.non_spatial
    ) {
      throw new Problem('访客不可申请控制门锁、摄像头或传感器设备。', 403);
    }
    if (!spec.caps || !contains(spec.caps, cap) || !valid_cap_value(spec.caps[cap], act.value)) {
      throw new Problem('申请包含不支持的设备能力或参数。', 400);
    }
    sanitizedActions.push({ deviceId: devId, capability: cap, value: act.value });
    if (item.name && !targetNames.includes(String(item.name))) {
      targetNames.push(String(item.name));
    }
  }
  const finalSummary =
    targetNames.length && !targetNames.some((n) => summary.includes(n))
      ? `${summary}（${targetNames.join('、')}）`.slice(0, 120)
      : summary;
  const req: Row = {
    req_id: 'gr_' + token(3),
    summary: finalSummary,
    actions: sanitizedActions,
    status: 'pending',
    created_at: Date.now() / 1000,
  };
  const reqs = (m.guest_requests ??= []);
  reqs.unshift(req);
  m.guest_requests = reqs.slice(0, 12);
  home.repo.record_event(key, null, 'ok', `访客发起临时申请：${summary}`, undefined, 'guest');
  home.repo.write_model(key, m);
  return req;
}

export function review_guest_request(
  home: Home,
  key: string,
  m: Row,
  req_id: string,
  approve: boolean,
  role: string,
): Row {
  check_edit_permission(home, role);
  const reqs = m.guest_requests || [];
  const req = reqs.find((r) => r.req_id === req_id) ?? null;
  if (!hasValue(req)) {
    throw new Problem('找不到该访客申请。', 404);
  }
  if (req.status !== 'pending') {
    return req;
  }
  if (hasValue(approve)) {
    const now = Date.now() / 1000;
    const gp = m.guest_pass;
    const gpActive = isRow(gp) && hasValue(gp.active) && Number(gp.expires_at ?? 0) > now;
    if (req.kind === 'room_access') {
      if (gpActive && req.room_id) {
        const durMin = Math.max(10, Math.min(180, Number(req.duration_min || 30)));
        gp.temp_rooms = isRow(gp.temp_rooms) ? gp.temp_rooms : {};
        gp.temp_rooms[String(req.room_id)] = now + durMin * 60;
        m.rev = (m.rev ?? 0) + 1;
      }
    } else if (req.kind === 'extend_pass') {
      if (gpActive) {
        const addHrs = Math.max(1, Math.min(12, Number(req.hours || 1)));
        gp.expires_at = Math.min(
          now + 168 * 3600,
          Math.max(now, Number(gp.expires_at ?? now)) + addHrs * 3600,
        );
        m.rev = (m.rev ?? 0) + 1;
      }
    } else {
      execute_action_batch(home, key, m, req.actions ?? [], 'admin', 'guest_grant', '主人审批单次放行');
    }
    req.status = 'granted';
    home.repo.record_event(key, null, 'ok', `已批准访客申请：${req.summary}`, undefined, 'guest');
  } else {
    req.status = 'denied';
    home.repo.record_event(key, null, 'ok', `已婉拒访客申请：${req.summary}`, undefined, 'guest');
  }
  home.repo.write_model(key, m);
  return req;
}
