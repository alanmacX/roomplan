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
  take,
  entries,
  enumerate,
  numeric,
  integer,
  round,
} from '../domain.ts';
import {
  check_edit_permission,
  check_room_access,
  has_temp_room_grant,
  is_room_private,
} from './projection.ts';
import { get_types, valid_cap_value, execute_simulated } from '../device/registry.ts';
export function apply_state_internal(
  home: Home,
  key: string,
  m: Row,
  item: Row,
  cap: string,
  val: any,
  reason: string,
  source: string = 'strategy',
): boolean {
  // Internal state write invoked by Strategy Layer after arbitration.
  const types = get_types(home);
  const tspec = types[item.type] ?? {};
  const caps = tspec.caps ?? {};
  if (item.sim_fault === 'offline' || item.sim_fault === 'timeout') {
    return false;
  }
  if (!contains(caps, cap) || !valid_cap_value(caps[cap], val)) {
    return false;
  }
  const field = (tspec.cap_meta ?? {})[cap] ?? {};

  if (
    hasValue(field.readonly) ||
    field.writable === false ||
    entries(field.readonly_when ?? {}).some(([k, v]) => item[k] === v)
  ) {
    return false;
  }
  if (item[cap] === val) {
    return false;
  }
  const prev_val = item[cap];
  if (hasValue(m._preview)) {
    item[cap] = val;
    return true;
  }
  execute_simulated(item, cap, val, 'ok');
  const snapshot_state: any = Object.fromEntries(
    Object.keys(caps)
      .filter((k) => contains(item, k))
      .map((k) => [k, item[k]]),
  );
  const info = _format_cap_change(home, item, cap, val);
  home.repo.record_event(key, item.id, 'ok', `${item.name} · ${info}（${reason}）`, snapshot_state, source);
  _push_undo(m, item, cap, prev_val, `${item.name} · ${info}（${reason}）`, source);
  return true;
}

export function _push_undo(
  m: Row,
  item: Row,
  cap: string,
  prev_val: any,
  summary: string,
  source: string,
): void {
  if (prev_val == null) {
    return;
  }
  const stack = (m.undo_stack ??= []);
  stack.unshift({
    id: 'u_' + token(3),
    device_id: item.id,
    name: item.name,
    capability: cap,
    prev_value: prev_val,
    summary: summary,
    source: source,
    ts: Date.now() / 1000,
  });
  m.undo_stack = stack.slice(0, 15);
}

export function undo_change(home: Home, key: string, m: Row, undo_id: string, role: string): Row {
  check_edit_permission(home, role);
  const stack = m.undo_stack || [];
  const idx =
    enumerate(stack, 0)
      .filter(([i, u]) => u.id === undo_id)
      .map(([i, u]) => i)[0] ?? -1;
  if (idx < 0) {
    throw new Problem('该记录已过期或已撤回。', 404);
  }
  const entry = stack.splice(idx, 1)[0];
  const item = _find_item(m, entry.device_id);
  execute_simulated(item, entry.capability, entry.prev_value, 'ok');
  const info = _format_cap_change(home, item, entry.capability, entry.prev_value);
  home.repo.record_event(key, item.id, 'ok', `${item.name} · 已撤回并恢复为${info}`, undefined, 'manual');
  home.repo.write_model(key, m);
  return { restored: `${item.name}已恢复为${info}` };
}

export function _format_cap_change(home: Home, item: Row, cap: string, val: any, m: Row | null = null): string {
  if (cap === 'power') {
    if (['lamp', 'switch'].includes(item.type)) {
      return hasValue(val) ? '开灯' : '关灯';
    }
    if (item.type === 'camera') {
      return hasValue(val) ? '开启镜头' : '休眠镜头';
    }
    return hasValue(val) ? '开机' : '关机';
  }
  if (cap === 'target_room') {
    if (val === 'all') return '清扫区域 全屋';
    const rm = (m?.plan?.rooms ?? []).find((r: Row) => r.id === val);
    return `清扫区域 ${rm?.name ?? val}`;
  }
  if (cap === 'locked') {
    return hasValue(val) ? '已上锁' : '已开锁';
  }
  if (cap === 'level') {
    return `亮度 ${val}%`;
  }
  if (cap === 'color_temp') {
    return `色温 ${val}`;
  }
  if (cap === 'position') {
    return `窗帘开合 ${val}%`;
  }
  if (cap === 'target') {
    return `目标温度 ${val}°C`;
  }
  if (cap === 'pan') {
    return `云台视角 ${val}°`;
  }
  if (cap === 'night_vision') {
    return `红外夜视 ${val}`;
  }
  if (cap === 'mode') {
    return `模式 ${val}`;
  }
  if (cap === 'fan_speed') {
    return `风速 ${val}`;
  }
  const meta = ((get_types(home)[item.type ?? ''] ?? {}).cap_meta ?? {})[cap] ?? {};
  const label = meta.label ?? cap;
  if (typeof val === 'boolean') {
    if (hasValue(val) && hasValue(meta.true_label)) {
      return String(meta.true_label);
    }
    if (!hasValue(val) && hasValue(meta.false_label)) {
      return String(meta.false_label);
    }
    return `${hasValue(val) ? '开启' : '关闭'}${label}`;
  }
  const unit = meta.unit ?? '';
  return `${label} ${val}${unit}`;
}

function is_room_sleep_dnd(m: Row, room: Row | null | undefined): boolean {
  if (!room) return false;
  if (hasValue(room.sleep)) return true;
  return (m.members ?? []).some(
    (mb: Row) => mb.presence === 'home' && hasValue(mb.sleeping) && mb.bedroom_id === room.id,
  );
}

function validate_vacuum_action(
  m: Row,
  role: string,
  item: Row,
  cap: string,
  val: any,
): { skippedSleepRooms: string[] } {
  const skippedSleepRooms: string[] = [];
  if (item.type !== 'vacuum') return { skippedSleepRooms };

  const checkGuestRoomAllowed = (targetRoom: Row) => {
    if (role !== 'guest') return;
    const tempGranted = has_temp_room_grant(m.guest_pass, targetRoom.id);
    if (is_room_private(targetRoom) && !tempGranted) {
      throw new Problem(`访客模式不能指派扫拖机器人清扫「${targetRoom.name ?? targetRoom.id}」。`, 403);
    }
    const gp = m.guest_pass;
    if (isRow(gp) && hasValue(gp.active) && numeric(gp.expires_at ?? 0) > Date.now() / 1000) {
      if (Array.isArray(gp.allowed_rooms) && !contains(gp.allowed_rooms, targetRoom.id) && !tempGranted) {
        throw new Problem(`访客模式不能指派扫拖机器人清扫「${targetRoom.name ?? targetRoom.id}」。`, 403);
      }
    }
  };

  if (cap === 'target_room' && val !== 'all') {
    const targetRoom = (m.plan?.rooms ?? []).find((r: Row) => r.id === val);
    if (!targetRoom) {
      throw new Problem('找不到指定的清扫房间。', 400);
    }
    checkGuestRoomAllowed(targetRoom);
    if (is_room_sleep_dnd(m, targetRoom) && Boolean(item.power) && item.mode !== '回充') {
      throw new Problem(`「${targetRoom.name ?? val}」正处于睡眠免打扰，暂不派扫拖机器人进入。`, 409);
    }
  }

  const willClean =
    (cap === 'power' && val === true) ||
    (cap === 'mode' && val !== '回充');
  if (willClean) {
    const effTarget = item.target_room || 'all';
    if (effTarget !== 'all') {
      const targetRoom = (m.plan?.rooms ?? []).find((r: Row) => r.id === effTarget);
      if (targetRoom) {
        checkGuestRoomAllowed(targetRoom);
        if (is_room_sleep_dnd(m, targetRoom)) {
          throw new Problem(`「${targetRoom.name ?? effTarget}」正处于睡眠免打扰，请先结束睡眠或更换清扫区域。`, 409);
        }
      }
    } else {
      for (const r of m.plan?.rooms ?? []) {
        if (is_room_sleep_dnd(m, r) && !(role === 'guest' && is_room_private(r))) {
          skippedSleepRooms.push(String(r.name ?? r.id));
        }
      }
    }
  }
  return { skippedSleepRooms };
}

function sync_vacuum_coherence(item: Row, cap: string, val: any): void {
  if (item.type !== 'vacuum') return;
  if (cap === 'power' && val === true && item.mode === '回充') {
    item.mode = '自动清扫';
  } else if (cap === 'mode' && val === '回充') {
    item.power = false;
  } else if (cap === 'mode' && (val === '自动清扫' || val === '沿边') && !item.power) {
    item.power = true;
  }
}

export function check_guest_command(home: Home, role: any, m: Row, item: Row, cap: any, val: any): any {
  if (role === 'guest') {
    if (item.type === 'camera') {
      throw new Problem('访客模式无权操作室内摄像头。', 403);
    }
    if (item.type === 'lock') {
      throw new Problem('访客模式无权操作智能门锁。', 403);
    }
    const spec = get_types(home)[item.type];
    if (spec?.risk_level === 'high' || spec?.readonly || spec?.hide_in_main || spec?.non_spatial) {
      throw new Problem('访客模式无权操作该高敏感或只读设备。', 403);
    }
    const roomCheck = room_for_item(m.plan, item);
    const gp = m.guest_pass;
    const tempGranted = has_temp_room_grant(gp, roomCheck?.id);
    if (roomCheck && is_room_private(roomCheck) && !tempGranted) {
      throw new Problem(`访客模式下不能操作「${roomCheck.name ?? ''}」。`, 403);
    }
    if (isRow(gp) && hasValue(gp.active) && numeric(gp.expires_at ?? 0) > Date.now() / 1000) {
      const room = roomCheck || {};
      if (Array.isArray(gp.allowed_rooms) && !contains(gp.allowed_rooms, room.id) && !tempGranted) {
        throw new Problem(`访客模式下不能操作「${room.name ?? ''}」。`, 403);
      }
      if (cap === 'target' && Array.isArray(gp.temp_bounds) && size(gp.temp_bounds) === 2) {
        let [lo_t, hi_t] = gp.temp_bounds;
        if (typeof val === 'number' && !(lo_t <= val && val <= hi_t)) {
          throw new Problem(`当前访客温度范围为 ${lo_t}–${hi_t}°C，可向主人发起一次性申请。`, 403);
        }
      }
      if (gp.preset === 'service' && !['lamp', 'switch', 'curtain'].includes(item.type)) {
        throw new Problem('当前家政卡仅开放照明与窗帘。', 403);
      }
    }
  }
}

export function dispatch_command(
  home: Home,
  key: string,
  m: Row,
  device_id: string,
  body: Row,
  role: string = 'admin',
  on_manual_override: any = null,
  actor_id: string | null = null,
): Row {
  const item = _find_item(m, device_id);
  const room = check_room_access(home, role, m.plan, item, m.guest_pass);
  const cap = body.capability;
  const val = body.value;
  const types = get_types(home);
  const tspec = types[item.type] ?? {};
  const caps = tspec.caps ?? {};
  const cap_meta = tspec.cap_meta ?? {};
  if (!(typeof cap === 'string') || !contains(caps, cap)) {
    throw new Problem(`白名单拦截：设备「${item.name}」不支持能力项 ${cap}。`, 400);
  }
  if (!valid_cap_value(caps[cap], val)) {
    throw new Problem(`参数值域越界：${cap} 允许范围为 ${caps[cap]}，当前传入 ${val}。`, 400);
  }
  const readonly_guard = (cap_meta[cap] ?? {}).readonly_when;
  if (isRow(readonly_guard)) {
    for (let [gk, gv] of entries(readonly_guard)) {
      if (item[gk] === gv) {
        throw new Problem(`跨属性互斥拦截：当前处于「${gv}」模式，${cap_meta[cap].label}已锁定只读。`, 400);
      }
    }
  }
  check_guest_command(home, role, m, item, cap, val);
  const { skippedSleepRooms } = validate_vacuum_action(m, role, item, cap, val);
  const outcome = body.outcome ?? (item.sim_fault && item.sim_fault !== 'ok' ? item.sim_fault : 'ok');
  if (!['ok', 'offline', 'fail', 'timeout'].includes(outcome)) {
    throw new Problem('未知的回执模拟状态。', 400);
  }
  const eff_actor_id = role === 'guest' ? null : actor_id || body.actor_id || m.active_member_id;
  const actor_mb = hasValue(eff_actor_id)
    ? ((m.members || []).find((x) => x.id === eff_actor_id) ?? null)
    : null;
  const prev_val = item[cap];
  const now = Date.now() / 1000;
  const exec_res = execute_simulated(item, cap, val, outcome);
  if (outcome === 'ok') {
    sync_vacuum_coherence(item, cap, val);
    if (item.type === 'vacuum' && item.power === true) {
      exec_res.staged = false;
    }
    const snapshot_state: any = Object.fromEntries(
      Object.keys(caps)
        .filter((k) => contains(item, k))
        .map((k) => [k, item[k]]),
    );
    const staged_suffix = hasValue(exec_res.staged) ? ' [关机预配置 Staged]' : '';
    const sleep_skip_suffix = skippedSleepRooms.length > 0
      ? `（已自动避开睡眠中的${skippedSleepRooms.join('、')}）`
      : '';
    const info = _format_cap_change(home, item, cap, val, m);
    let extra_note: any = '';
    if (actor_mb && room && room.zone === 'public') {
      const last_map = (m.device_last_actor ??= {});
      const prev_touch = last_map[item.id];
      if (
        hasValue(prev_touch) &&
        hasValue(prev_touch.actor_id) &&
        prev_touch.actor_id !== actor_mb.id &&
        now - numeric(prev_touch.ts ?? 0) <= 60.0 &&
        prev_touch.cap === cap
      ) {
        if (
          item.type === 'ac' &&
          cap === 'target' &&
          typeof prev_val === 'number' &&
          typeof val === 'number' &&
          Math.abs(numeric(prev_val) - numeric(val)) >= 1.5
        ) {
          const sug_t = round(((numeric(prev_val) + numeric(val)) / 2) * 2) / 2;
          const sug_fan = '自动';
          m.conflict_notice = {
            id: `cf_${integer(now) % 100000}`,
            device_id: item.id,
            device_name: item.name,
            actor_a: prev_touch.actor_name,
            actor_b: actor_mb.name,
            val_a: prev_val,
            val_b: val,
            suggested_target: sug_t,
            suggested_fan: sug_fan,
            summary: `${prev_touch.actor_name}刚设 ${prev_val}°C、${actor_mb.name}刚改 ${val}°C，建议折中为 ${sug_t}°C`,
            ts: now,
          };
        } else {
          extra_note = `（与${prev_touch.actor_name}刚刚调整交替）`;
        }
      }
      last_map[item.id] = {
        actor_id: actor_mb.id,
        actor_name: actor_mb.name,
        cap: cap,
        value: val,
        ts: now,
      };
    }
    const actor_prefix = actor_mb ? `${actor_mb.name} · ` : '';
    home.repo.record_event(
      key,
      item.id,
      'ok',
      `${actor_prefix}${item.name} · ${info}${staged_suffix}${sleep_skip_suffix}${extra_note}（手动控制）`,
      snapshot_state,
      'manual',
      actor_mb ? actor_mb.name : null,
    );
    _record_human_intent_override(m, item, room, cap, val, actor_mb);
    if (hasValue(on_manual_override)) {
      on_manual_override(key, m);
    }
  } else {
    const err_msg = {
      offline: `${item.name}离线，请检查电源或重试`,
      fail: `${item.name}操作失败，已保留原状态`,
      timeout: `${item.name}响应超时，已保留原状态`,
    }[outcome];
    home.repo.record_event(key, item.id, outcome, err_msg, null, 'manual');
  }
  home.repo.write_model(key, m);
  return { result: outcome, staged: exec_res.staged, item: item };
}

export function create_confirm_token(
  home: Home,
  key: string,
  actions: Array<Row>,
  explanation: string,
  tier_used: string,
  scene_request: Row | null = null,
  risk_summary: string = '',
): string {
  const tok = token(16);
  const now = Date.now() / 1000;
  home.pending_confirms = Object.fromEntries(entries(home.pending_confirms).filter(([k, v]) => v.exp > now));
  home.pending_confirms[tok] = {
    key: key,
    actions: actions,
    scene_request: scene_request,
    risk_summary: risk_summary || explanation,
    explanation: explanation,
    tier_used: tier_used,
    exp: now + 180,
  };
  return tok;
}

export function execute_confirmed_token(
  home: Home,
  key: string,
  m: Row,
  token: string,
  role: string,
  scene_runner: any = null,
): Row {
  const entry = take(home.pending_confirms, token);
  if (!hasValue(entry) || entry.key !== key || entry.exp < Date.now() / 1000) {
    throw new Problem('确认令牌已过期或无效，请重新发起指令。', 400);
  }
  const applied: any[] = [];
  if (hasValue(entry.actions)) {
    applied.push(...execute_action_batch(home, key, m, entry.actions, role, entry.tier_used, '二次确认执行'));
  }
  const sc_req = entry.scene_request;
  let expl: any;
  if (hasValue(sc_req) && hasValue(scene_runner)) {
    const sc_res = scene_runner(sc_req);
    applied.push({ name: `场景：${sc_req.mode}`, capability: 'scene', value: sc_req.mode });
    expl = sc_res.explanation || '已确认并切换场景。';
  } else {
    const bits = applied
      .map(
        (a) =>
          `${a.name ?? a.deviceId ?? ''}${a.capability === 'locked' && a.value === false ? '已开锁' : '已完成'}`,
      )
      .join('、');
    expl = hasValue(bits) ? `已确认执行：${bits}。` : '已确认并全部执行。';
  }
  m.last_explanation = expl;
  home.repo.write_model(key, m);
  return { applied: applied, reply: expl, explanation: expl, tier_used: entry.tier_used };
}

export function execute_action_batch(
  home: Home,
  key: string,
  m: Row,
  actions: Array<Row>,
  role: string,
  source: string,
  reason: string,
  actor: string | null = null,
): Array<Row> {
  const types = get_types(home);
  const applied: any[] = [];
  const rejected: any[] = [];
  for (let act of actions) {
    const dev_id = act.deviceId;
    const cap = act.capability;
    const val = act.value;
    let item: any;
    try {
      item = _find_item(m, dev_id);
    } catch (error) {
      rejected.push({ deviceId: dev_id, error: `白名单拦截：不存在设备 ID ${dev_id}` });
      continue;
    }
    check_room_access(home, role, m.plan, item, m.guest_pass);
    check_guest_command(home, role, m, item, cap, val);
    const tspec = types[item.type] ?? {};
    const caps = tspec.caps ?? {};
    if (!contains(caps, cap) || !valid_cap_value(caps[cap], val)) {
      rejected.push({ deviceId: dev_id, error: `白名单拦截：${item.name} 参数 ${cap}=${val} 越界或不支持` });
      continue;
    }
    const readonly_guard = ((tspec.cap_meta ?? {})[cap] ?? {}).readonly_when;
    if (isRow(readonly_guard) && entries(readonly_guard).some(([gk, gv]) => item[gk] === gv)) {
      rejected.push({ deviceId: dev_id, error: `互斥拦截：${item.name} 当前模式下 ${cap} 不可调` });
      continue;
    }
    const { skippedSleepRooms } = validate_vacuum_action(m, role, item, cap, val);
    const prev_val = item[cap];
    execute_simulated(item, cap, val, 'ok');
    sync_vacuum_coherence(item, cap, val);
    const snapshot_state: any = Object.fromEntries(
      Object.keys(caps)
        .filter((k) => contains(item, k))
        .map((k) => [k, item[k]]),
    );
    const info = _format_cap_change(home, item, cap, val, m);
    const sleep_skip_suffix = skippedSleepRooms.length > 0
      ? `（已自动避开睡眠中的${skippedSleepRooms.join('、')}）`
      : '';
    const actor_prefix = hasValue(actor) ? `${actor} · ` : '';
    home.repo.record_event(
      key,
      item.id,
      'ok',
      `${actor_prefix}${item.name} · ${info}${sleep_skip_suffix}（${reason}）`,
      snapshot_state,
      source,
      actor,
    );
    _push_undo(m, item, cap, prev_val, `${item.name} · ${info}（${reason}）`, source);
    if (['slot_engine', 'fallback', 'local_vlm', 'home_harness'].includes(source)) {
      const rm_hit = room_for_item(m.plan, item);
      _record_human_intent_override(m, item, rm_hit, cap, val);
    }
    applied.push({ deviceId: item.id, name: item.name, capability: cap, value: val });
  }
  if (hasValue(rejected) && !hasValue(applied)) {
    const err_detail = rejected.map((r) => r.error).join('；');
    home.repo.record_event(key, null, 'fail', err_detail, null, source);
    throw new Problem(err_detail, 400);
  }
  return applied;
}

export function _record_human_intent_override(
  m: Row,
  item: Row,
  room: Row | null,
  cap: string,
  val: any,
  actor_mb: Row | null = null,
): void {
  // Zero-Fallback Manual-First arbitration: every manual command enters MANUAL until explicitly released,
  const dev_ovs = (m.device_overrides ??= {});
  const rid = room ? room.id : item.mount === 'ceiling' ? 'living' : '';
  const prev = dev_ovs[item.id] ?? {};
  if (prev.kind === 'pinned') {
    return;
  }
  const now = Date.now() / 1000;
  if (['lamp', 'switch'].includes(item.type) && hasValue(rid)) {
    const due_entry = take(m.due ?? {}, rid);
    if (isRow(due_entry) && hasValue(due_entry.saved_levels)) {
      for (let [lp_id, sv_lvl] of entries(due_entry.saved_levels)) {
        if (lp_id !== item.id || cap === 'power') {
          const lp_obj = m.plan.items.find((x) => x.id === lp_id) ?? null;
          if (hasValue(lp_obj) && contains(lp_obj, 'level')) {
            lp_obj.level = sv_lvl;
          }
        }
      }
    }
  }
  dev_ovs[item.id] = {
    kind: 'manual',
    room_id: rid,
    cap: cap,
    label: '手动优先控制',
    short: '手动',
    ts: now,
  };
  if (actor_mb) {
    dev_ovs[item.id].actor_id = actor_mb.id;
    dev_ovs[item.id].actor_name = actor_mb.name;
  }
}

export function _find_item(m: Row, device_id: any): any {
  if (!(typeof device_id === 'string')) {
    throw new Problem('设备标识无效。');
  }
  const item = m.plan.items.find((o) => o.id === device_id) ?? null;
  if (item == null) {
    throw new Problem(`找不到设备 '${device_id}'。`, 404);
  }
  return item;
}
