import {
  type Row,
  type Home,
  Problem,
  good_id,
  good_name,
  room_for_item,
  isRow,
  size,
  hasValue,
  contains,
  take,
  sequence,
  entries,
  enumerate,
  sortBy,
  numeric,
  integer,
} from '../domain.ts';
import { evaluate_ambient_and_occupancy } from './occupancy.ts';
import { _current_hour, compute_comfort_hvac, type ComfortHvacDecision } from './climate.ts';
import { member_event } from './household.ts';
import { check_edit_permission } from '../control/projection.ts';
import { apply_state_internal } from '../control/service.ts';
import { get_types, supports_actions } from '../control/catalog.ts';
import { build_default_builtin_scene } from '../data/presets.ts';
import RULE_SCHEMA from '../../shared/rules.json' with { type: 'json' };
import defaults from '../data/defaults.json' with { type: 'json' };
const DEFAULT_SCENES: Row = defaults.DEFAULT_SCENES;
export function upsert_scene(home: Home, key: string, body: Row, role: string): Row {
  check_edit_permission(home, role);
  const sid = body.id;
  const name = body.name;
  if (!good_id(sid) || !good_name(name)) {
    throw new Problem('请输入合法的场景标识 ID 与场景中文名称。');
  }
  const existing = home.repo.read_scenes(key)[sid] ?? {};
  const actions = body.actions ?? existing.actions ?? [];
  if (!Array.isArray(actions) || size(actions) > 200) {
    throw new Problem('场景动作列表需为 0–200 项数组。');
  }
  for (let a of actions) {
    if (!isRow(a) || !good_id(a.deviceId) || !(typeof a.capability === 'string')) {
      throw new Problem('场景动作需包含合法的 deviceId、capability 与 value。');
    }
  }
  const valid_scopes = RULE_SCHEMA.scopes;
  const valid_roles = [
    'all',
    'lighting',
    'hvac',
    'shade',
    'security',
    'air_purifier',
    'dehumidifier',
    'humidifier',
    'floor_heat',
  ];
  const valid_metrics = [
    'outdoor',
    'indoor',
    'humidity',
    'pm25',
    'lux',
    'weather',
    'time_window',
    'anyone_sleeping',
    'someone_home',
  ];
  const valid_ops = ['<=', '>=', '==', 'contains'];
  const raw_groups = body.group_actions ?? existing.group_actions ?? [];
  if (!Array.isArray(raw_groups) || size(raw_groups) > 20) {
    throw new Problem('批量组动作最多 20 项。');
  }
  const group_actions: any[] = [];
  for (let [idx, ga] of enumerate(raw_groups, 0)) {
    if (!isRow(ga)) {
      throw new Problem('批量组动作格式无效。');
    }
    const g_scope = String(ga.scope ?? 'whole_home');
    if (!contains(valid_scopes, g_scope) && !g_scope.startsWith('room:')) {
      throw new Problem(`不支持的批量范围：${g_scope}`);
    }
    const g_role = String(ga.role ?? 'all');
    if (!contains(valid_roles, g_role)) {
      throw new Problem(`不支持的设备品类：${g_role}`);
    }
    const g_caps = ga.caps;
    if (!isRow(g_caps) || !hasValue(g_caps)) {
      throw new Problem('批量组动作至少需包含一项控制属性。');
    }
    const g_when = ga.when;
    let clean_when: any = null;
    if (isRow(g_when) && hasValue(g_when.metric)) {
      const wm = String(g_when.metric);
      const wop = String(g_when.op ?? '==');
      if (!contains(valid_metrics, wm)) {
        throw new Problem(`不支持的场景条件指标：${wm}`);
      }
      if (!contains(valid_ops, wop)) {
        throw new Problem(`不支持的场景条件运算符：${wop}`);
      }
      clean_when = { metric: wm, op: wop, value: g_when.value };
    }
    const item_ga: Row = {
      id: String(ga.id || `ga_${idx + 1}`),
      scope: g_scope,
      role: g_role,
      caps: g_caps,
      delay_sec: Math.max(0, integer((ga.delay_sec ?? 0) || 0)),
    };
    if (clean_when != null) {
      item_ga.when = clean_when;
      const g_else_caps = ga.else_caps;
      if (isRow(g_else_caps) && hasValue(g_else_caps)) {
        item_ga.else_caps = g_else_caps;
      }
    }
    group_actions.push(item_ga);
  }
  const spec: Row = {
    ...existing,
    id: sid,
    name: name.trim(),
    builtin: hasValue(existing.builtin ?? false),
    customized: true,
    kind: ['stage', 'activity'].includes(body.kind) ? body.kind : (existing.kind ?? 'activity'),
    scope: ['rooms', 'follow_user', 'public', 'whole_home'].includes(body.scope)
      ? body.scope
      : (existing.scope ?? 'rooms'),
    pinned: hasValue(body.pinned ?? existing.pinned ?? false),
    global_actions: body.global_actions ?? existing.global_actions ?? [],
    description: String(body.description ?? existing.description ?? '').slice(0, 180),
    corridor_light_level: integer(body.corridor_light_level ?? existing.corridor_light_level ?? 25),
    entry_light_level: integer(body.entry_light_level ?? existing.entry_light_level ?? 80),
    curtain_position: integer(body.curtain_position ?? existing.curtain_position ?? 80),
    group_actions: group_actions,
    actions: actions,
    auto_trigger: body.auto_trigger ?? existing.auto_trigger,
  };
  home.repo.save_scene(key, sid, spec);
  home.repo.record_event(key, null, 'ok', `已保存场景「${spec.name}」`, undefined, 'strategy');
  return spec;
}

export function delete_scene(home: Home, key: string, scene_id: string, role: string): void {
  check_edit_permission(home, role);
  const scenes = home.repo.read_scenes(key);
  const target = scenes[scene_id];
  if (!hasValue(target)) {
    throw new Problem('找不到要删除的场景。', 404);
  }
  if (hasValue(target.builtin)) {
    throw new Problem('默认场景不能删。', 400);
  }
  const model = home.repo.read_model(key);
  if (contains(model.active_activities ?? {}, scene_id)) {
    exit_activity(home, key, model, scene_id, role);
  }
  model.delayed_queue = (model.delayed_queue ?? []).filter((job) => job.scene_id !== scene_id);
  for (let rule of home.repo.read_automations(key)) {
    if (rule.scene_id === scene_id) {
      Object.assign(rule, { enabled: false, scene_id: null });
      home.repo.save_automation(key, rule.id, rule);
    }
  }
  for (let member of model.members ?? []) {
    member.favorite_scenes = (member.favorite_scenes ?? []).filter((x) => x !== scene_id);
  }
  home.repo.write_model(key, model);
  home.repo.delete_scene(key, scene_id);
  home.repo.record_event(key, null, 'ok', `已删除场景「${target.name ?? scene_id}」`, undefined, 'strategy');
}

export function reset_scene(home: Home, key: string, m: Row, scene_id: string, role: string): Row {
  // Restore a built-in scene to its factory-default definition and device actions for the current floorplan.
  check_edit_permission(home, role);
  if (!contains(DEFAULT_SCENES, scene_id)) {
    throw new Problem('只有默认场景可以恢复默认。', 400);
  }
  const spec = build_default_builtin_scene(m.plan, scene_id);
  home.repo.save_scene(key, scene_id, spec);
  home.repo.record_event(key, null, 'ok', `已将「${spec.name}」恢复为默认配置`, undefined, 'strategy');
  return spec;
}

export function _item_matches_scope(plan: Row, item: Row, scope: string): boolean {
  if (!hasValue(scope) || scope === 'whole_home') {
    return true;
  }
  const rm = room_for_item(plan, item);
  const rid = rm ? rm.id : null;
  const zone = rm ? rm.zone : null;
  if (scope === 'public') {
    return rm == null || zone === 'public';
  }
  if (scope === 'public_main') {
    return rm == null || (zone === 'public' && !['entry', 'hall'].includes(rid));
  }
  if (scope === 'rest') {
    return zone === 'rest';
  }
  if (scope === 'work') {
    return zone === 'work';
  }
  if (scope === 'corridor') {
    return ['entry', 'hall'].includes(rid);
  }
  if (scope.startsWith('room:')) {
    return rid === scope.split(':')[1];
  }
  return false;
}

export function _group_when_matches(home: Home, m: Row, when: Row | null): boolean {
  // Evaluate optional 'when' (`IF` condition) on a composable scene group_action block.
  if (!isRow(when) || !hasValue(when.metric)) {
    return true;
  }
  const metric = String(when.metric);
  const op = String(when.op ?? '==');
  const target = when.value;
  const clim = m.climate ?? {};
  const cur_hour = _current_hour(clim);
  const members = m.members || [];
  let actual: any;
  if (metric === 'time_window') {
    const is_night = cur_hour >= 22.0 || cur_hour < 6.0;
    actual = hasValue(is_night) ? 'night' : 7.0 <= cur_hour && cur_hour < 19.0 ? 'day' : 'evening';
  } else if (metric === 'anyone_sleeping') {
    actual =
      members.some((x) => hasValue(x.sleeping) && x.presence === 'home') ||
      ((m.plan ?? {}).rooms ?? []).some((r) => hasValue(r.sleep));
  } else if (metric === 'someone_home') {
    actual = members.some((x) => x.presence === 'home') || size(members) === 0;
  } else if (['outdoor', 'indoor', 'humidity', 'pm25', 'lux', 'weather'].includes(metric)) {
    actual = clim[metric];
  } else {
    return true;
  }
  if (op === 'contains') {
    return contains(String(actual || ''), String(target || ''));
  }
  if (op === '==') {
    if (typeof actual === 'boolean' || typeof target === 'boolean') {
      const t_bool = typeof target === 'boolean' ? target : String(target).toLowerCase() === 'true';
      return hasValue(actual) === t_bool;
    }
    return String(actual) === String(target);
  }
  let a_num: any;
  let t_num: any;
  try {
    a_num = numeric(actual);
    t_num = numeric(target);
  } catch (error) {
    return false;
  }
  if (op === '<=') {
    return a_num <= t_num;
  }
  if (op === '>=') {
    return a_num >= t_num;
  }
  return false;
}

export function _expand_group_actions(
  home: Home,
  m: Row,
  scene_cfg: Row,
  types: Row,
  explicit_ids: Set<string>,
): Array<Row> {
  // Expand dynamic Matter group_actions across live items while letting per-device explicit actions take precedence.
  const expanded: Row = {};
  const useDynamicHvac = !hasValue(scene_cfg.customized) && !hasValue(scene_cfg.program);
  for (let ga of scene_cfg.group_actions || []) {
    if (useDynamicHvac && /^ga_(arr|home|sleep)_(cold_heat|hot_cool)$/.test(String(ga.id ?? ''))) {
      continue;
    }
    let g_caps: any;
    if (hasValue(_group_when_matches(home, m, ga.when))) {
      g_caps = ga.caps || {};
    } else if (isRow(ga.else_caps) && hasValue(ga.else_caps)) {
      g_caps = ga.else_caps;
    } else {
      continue;
    }
    const g_scope = String(ga.scope ?? 'whole_home');
    const g_role = String(ga.role ?? 'all');
    const g_delay = Math.max(0, integer((ga.delay_sec ?? 0) || 0));
    if (!hasValue(g_caps)) {
      continue;
    }
    for (let it of m.plan.items) {
      const did = it.id;
      if (contains(explicit_ids, did)) {
        continue;
      }
      if (!hasValue(_item_matches_scope(m.plan, it, g_scope))) {
        continue;
      }
      const tspec = types[it.type] ?? {};
      const caps_map = tspec.caps || {};
      if (!hasValue(caps_map)) {
        continue;
      }
      const roles_list = tspec.automation_roles || [];
      if (g_role !== 'all' && !contains(roles_list, g_role)) {
        continue;
      }
      if (g_role !== 'all' && !hasValue(supports_actions(home, tspec, g_caps))) {
        continue;
      }
      if (g_role === 'all') {
        if (contains(roles_list, 'security') && g_caps.power === false) {
          continue;
        }
        if (!contains(caps_map, 'power') && !Object.keys(g_caps).some((k) => contains(caps_map, k))) {
          continue;
        }
      }
      const dev_acts: any[] = [];
      const ordered_caps = sortBy(entries(g_caps), (kv) => (kv[0] === 'mode' ? 0 : 1));
      const eff_mode = g_caps.mode ?? it.mode;
      for (let [ck, cv] of ordered_caps) {
        if (!contains(caps_map, ck)) {
          continue;
        }
        if (ck === 'target' && eff_mode === '送风') {
          continue;
        }
        dev_acts.push({ deviceId: did, capability: ck, value: cv, delay_sec: g_delay });
      }
      if (hasValue(dev_acts)) {
        expanded[did] = dev_acts;
      }
    }
  }
  const out: any[] = [];
  for (let acts of Object.values<any>(expanded)) {
    out.push(...acts);
  }
  return out;
}

export function _apply_scene_actions(
  home: Home,
  key: string,
  m: Row,
  scene_cfg: Row,
  now: number,
  preview: boolean,
  kept_dev_ovs: Row,
  skipped_rooms: Array<string>,
  ignore_sleep: boolean = false,
  scene_id: string = '',
  actor_id: string | null = null,
): number {
  // Execute expanded group actions + explicit device overrides with delay_sec supersession & DND checks.
  let cnt: any = 0;
  const types = get_types(home);
  const explicit_actions = sequence(scene_cfg.actions || []);
  const explicit_ids = new Set<any>(
    explicit_actions.filter((a) => hasValue(a.deviceId)).map((a) => a.deviceId),
  );
  const all_actions = [
    ..._expand_group_actions(home, m, scene_cfg, types, explicit_ids),
    ...explicit_actions,
  ];
  const sid_tag = scene_id || (scene_cfg.id ?? 'scene');
  const activation_id = `${sid_tag}:${Number(now).toFixed(3)}`;
  for (let act of all_actions) {
    const did = act.deviceId;
    const item = m.plan.items.find((x) => x.id === did) ?? null;
    if (!item) {
      continue;
    }
    const rm = room_for_item(m.plan, item);
    if ((kept_dev_ovs[did] ?? {}).kind === 'pinned' && !hasValue(act.force)) {
      if (rm && !contains(skipped_rooms, rm.name)) {
        skipped_rooms.push(rm.name);
      }
      continue;
    }
    if (
      !hasValue(ignore_sleep) &&
      rm &&
      ((hasValue(rm.sleep) && rm.zone === 'rest') || ((m.overrides ?? {})[rm.id] ?? 0) > now + 7200) &&
      !hasValue(act.force)
    ) {
      if (!contains(skipped_rooms, rm.name)) {
        skipped_rooms.push(rm.name);
      }
      continue;
    }
    const d_sec = integer((act.delay_sec ?? 0) || 0);
    if (d_sec > 0 && !hasValue(preview)) {
      (m.delayed_queue ??= []).push({
        run_at: now + d_sec,
        created_at: now,
        scene_id: sid_tag,
        activation_id: activation_id,
        ignore_sleep: ignore_sleep,
        deviceId: did,
        capability: act.capability,
        value: act.value,
        reason: `场景「${scene_cfg.name ?? ''}」延时 ${d_sec}s 执行`,
      });
      cnt += 1;
    } else if (
      hasValue(
        apply_state_internal(
          home,
          key,
          m,
          item,
          act.capability,
          act.value,
          `场景:${scene_cfg.name ?? ''}`,
          'scene',
        ),
      )
    ) {
      if (!hasValue(preview)) {
        (m.device_scene_owner ??= {})[did] = { scene_id: sid_tag, ts: now, actor_id: actor_id };
        const cur_ovs = m.device_overrides ?? {};
        if ((cur_ovs[did] ?? {}).kind !== 'pinned') {
          take(cur_ovs, did);
        }
      }
      cnt += 1;
    }
  }
  return cnt;
}

function _apply_dynamic_comfort_hvac(
  home: Home,
  key: string,
  m: Row,
  opts: {
    scope: string;
    sleep: boolean;
    scene_name: string;
    scene_id: string;
    actor_id: string | null;
    kept_dev_ovs: Row;
    skipped_rooms: Array<string>;
    ignore_sleep: boolean;
    preview: boolean;
    now: number;
  },
): ComfortHvacDecision {
  const {
    scope,
    sleep,
    scene_name,
    scene_id,
    actor_id,
    kept_dev_ovs,
    skipped_rooms,
    ignore_sleep,
    preview,
    now,
  } = opts;
  const acItems = (m.plan.items ?? []).filter(
    (it: Row) => it.type === 'ac' && hasValue(_item_matches_scope(m.plan, it, scope)),
  );
  let lastDecision: ComfortHvacDecision = compute_comfort_hvac(m.climate ?? {}, { sleep, now });
  for (const ac of acItems) {
    const rm = room_for_item(m.plan, ac);
    if ((kept_dev_ovs[ac.id] ?? {}).kind === 'pinned') {
      if (rm && !contains(skipped_rooms, rm.name)) skipped_rooms.push(rm.name);
      continue;
    }
    if (
      !ignore_sleep &&
      rm &&
      ((hasValue(rm.sleep) && rm.zone === 'rest') || ((m.overrides ?? {})[rm.id] ?? 0) > now + 7200)
    ) {
      if (!contains(skipped_rooms, rm.name)) skipped_rooms.push(rm.name);
      continue;
    }
    const decision = compute_comfort_hvac(m.climate ?? {}, {
      sleep,
      current_power: hasValue(ac.power),
      now,
    });
    lastDecision = decision;
    const reasonTag = `场景:${scene_name}·${decision.reason}`;
    let touched = false;
    if (decision.should_power) {
      touched = apply_state_internal(home, key, m, ac, 'power', true, reasonTag, 'scene') || touched;
      touched = apply_state_internal(home, key, m, ac, 'mode', decision.mode, reasonTag, 'scene') || touched;
      if (decision.mode !== '送风') {
        touched = apply_state_internal(home, key, m, ac, 'target', decision.target, reasonTag, 'scene') || touched;
      }
      if (sleep && contains(ac, 'fan_speed')) {
        touched = apply_state_internal(home, key, m, ac, 'fan_speed', '静音', reasonTag, 'scene') || touched;
      }
    } else if (!decision.hysteresis_hold && hasValue(ac.power)) {
      touched = apply_state_internal(home, key, m, ac, 'power', false, reasonTag, 'scene') || touched;
    }
    if (touched && !preview) {
      (m.device_scene_owner ??= {})[ac.id] = { scene_id, ts: now, actor_id };
      const curOvs = m.device_overrides ?? {};
      if ((curOvs[ac.id] ?? {}).kind !== 'pinned') take(curOvs, ac.id);
    }
  }
  return lastDecision;
}

export function _resolve_operator_room(home: Home, m: Row, active_room: string | null): any {
  // 5-level operator room resolution: explicit active room -> unique occupied room -> clarify occupied rooms.
  const rooms = m.plan.rooms.filter((r) => !hasValue(r.restricted));

  if (hasValue(active_room)) {
    const hit = rooms.find((r) => r.id === active_room) ?? null;
    if (hasValue(hit)) {
      return [hit, []];
    }
  }
  const occ_rooms = rooms.filter((r) => hasValue((m.occupied ?? {})[r.id]));
  if (size(occ_rooms) === 1) {
    return [occ_rooms[0], []];
  }
  if (size(occ_rooms) > 1) {
    return [null, occ_rooms];
  }
  return [null, rooms.slice(0, 5)];
}

export function exit_activity(
  home: Home,
  key: string,
  m: Row,
  scene_id: string,
  role: string = 'admin',
): Row {
  // Exit an active temporary activity scene non-destructively (skip devices taken over by newer scenes/users).
  const acts = (m.active_activities ??= {});
  const entry = take(acts, scene_id);
  if (!hasValue(entry)) {
    return { restored: 0, skipped: 0, explanation: '当前没有进行中的该活动场景。' };
  }
  const entry_ts = numeric(entry.ts ?? 0);
  const dq = m.delayed_queue || [];
  m.delayed_queue = dq.filter(
    (job) => job.scene_id !== scene_id && !String(job.activation_id ?? '').startsWith(`${scene_id}:`),
  );
  const owners = m.device_scene_owner || {};
  const dev_ovs = m.device_overrides || {};
  let restored: any = 0;
  let skipped: any = 0;
  const skipped_names: any[] = [];
  const by_id: any = Object.fromEntries(m.plan.items.map((it) => [it.id, it]));
  for (let [did, prev_state] of entries(entry.snapshot || {})) {
    const item = by_id[did];
    if (!item) {
      continue;
    }
    const owner = owners[did];
    const dev_ov = dev_ovs[did];
    const superseded_by_scene = hasValue(
      hasValue(owner) && owner.scene_id !== scene_id && numeric(owner.ts ?? 0) >= entry_ts,
    );
    const superseded_by_manual = hasValue(hasValue(dev_ov) && numeric(dev_ov.ts ?? 0) > entry_ts);
    if (hasValue(superseded_by_scene) || hasValue(superseded_by_manual)) {
      skipped += 1;
      skipped_names.push(item.name);
      continue;
    }
    for (let [ck, cv] of entries(prev_state)) {
      if (
        hasValue(
          apply_state_internal(
            home,
            key,
            m,
            item,
            ck,
            cv,
            `退出「${entry.name ?? scene_id}」恢复原状`,
            'scene',
          ),
        )
      ) {
        restored += 1;
      }
    }
    if (hasValue(owner) && owner.scene_id === scene_id) {
      take(owners, did);
    }
  }
  const skip_note = hasValue(skipped_names)
    ? `（${skipped_names.join('、')}已由新场景或他人接管，保持当前状态）`
    : '';
  const expl = `已退出「${entry.name ?? scene_id}」，恢复 ${restored} 项设备至之前状态${skip_note}。`;
  m.last_explanation = expl;
  home.repo.record_event(key, null, 'ok', expl, undefined, 'scene');
  home.repo.write_model(key, m);
  return { restored: restored, skipped: skipped, explanation: expl };
}

export function trigger_scene(
  home: Home,
  key: string,
  m: Row,
  mode: string,
  role: string = 'admin',
  active_room: string | null = null,
  preview: boolean = false,
  draft: Row | null = null,
  actor_id: string | null = null,
  force_whole_home: boolean = false,
): Row {
  check_edit_permission(home, role);
  const scenes = home.repo.read_scenes(key);
  if (mode !== 'normal' && !contains(scenes, mode) && !(hasValue(preview) && isRow(draft))) {
    throw new Problem(`未知的场景模式：${mode}`, 400);
  }
  if (hasValue(preview)) {
    m = structuredClone(m);
    m._preview = true;
  }
  const members_list = m.members || [];
  const actor_mb = hasValue(actor_id) ? (members_list.find((x) => x.id === actor_id) ?? null) : null;

  if (!hasValue(preview) && actor_mb && size(members_list) > 1 && !hasValue(force_whole_home)) {
    if (mode === 'sleep') {
      const other_awake = members_list.some(
        (x) => x.id !== actor_mb.id && x.presence === 'home' && !hasValue(x.sleeping),
      );
      if (hasValue(other_awake)) {
        const res = member_event(home, key, m, actor_mb.id, 'sleep', role);
        return {
          mode: m.mode ?? 'normal',
          scoped_to_member: actor_mb.id,
          explanation: `${res.explanation}（家中仍有他人清醒）`,
          skipped: [],
        };
      }
    } else if (mode === 'away') {
      const other_home = members_list.some((x) => x.id !== actor_mb.id && x.presence === 'home');
      if (hasValue(other_home)) {
        const res = member_event(home, key, m, actor_mb.id, 'leave', role);
        return {
          mode: m.mode ?? 'normal',
          scoped_to_member: actor_mb.id,
          explanation: res.explanation,
          skipped: [],
        };
      }
    } else if (mode === 'normal') {
      let res: any;
      if (actor_mb.presence !== 'home') {
        res = member_event(home, key, m, actor_mb.id, 'arrive', role);
        return {
          mode: m.mode ?? 'normal',
          scoped_to_member: actor_mb.id,
          explanation: res.explanation,
          skipped: [],
        };
      }
      if (hasValue(actor_mb.sleeping)) {
        res = member_event(home, key, m, actor_mb.id, 'wake', role);
        return {
          mode: m.mode ?? 'normal',
          scoped_to_member: actor_mb.id,
          explanation: res.explanation,
          skipped: [],
        };
      }
    } else if (mode === 'arriving') {
      const other_home = members_list.some((x) => x.id !== actor_mb.id && x.presence === 'home');
      if (hasValue(other_home)) {
        const res = member_event(home, key, m, actor_mb.id, 'arriving', role);
        return {
          mode: m.mode ?? 'normal',
          scoped_to_member: actor_mb.id,
          explanation: res.explanation,
          skipped: [],
        };
      }
    } else if (mode === 'home') {
      const other_home = members_list.some((x) => x.id !== actor_mb.id && x.presence === 'home');
      if (hasValue(other_home)) {
        const res = member_event(home, key, m, actor_mb.id, 'arrive', role);
        return {
          mode: m.mode ?? 'normal',
          scoped_to_member: actor_mb.id,
          explanation: res.explanation,
          skipped: [],
        };
      }
    }
  }
  const now = Date.now() / 1000;
  const scene_cfg = { ...(scenes[mode] ?? {}) };
  if (hasValue(preview) && isRow(draft)) {
    Object.assign(scene_cfg, Object.fromEntries(entries(draft).filter(([k, v]) => v != null)));
    scene_cfg.name ??= draft.name || '新场景预览';
  }
  const is_activity = mode !== 'normal' && scene_cfg.kind === 'activity';
  if (hasValue(is_activity) && !hasValue(preview) && contains(m.active_activities ?? {}, mode)) {
    return { mode: m.mode, explanation: m.last_explanation ?? '', skipped: [] };
  }
  let did: any;
  let kept_dev_ovs: any;

  if (!hasValue(preview) && !hasValue(is_activity)) {
    const pinned_overrides = ['normal', 'away'].includes(mode)
      ? {}
      : Object.fromEntries(entries(m.overrides ?? {}).filter(([rid, exp]) => exp > now + 7200));
    const prev_dev_ovs = m.device_overrides ?? {};
    kept_dev_ovs = ['normal', 'away'].includes(mode)
      ? {}
      : Object.fromEntries(entries(prev_dev_ovs).filter(([did, info]) => info.kind === 'pinned'));
    Object.assign(m, { mode: mode, overrides: pinned_overrides, device_overrides: kept_dev_ovs, due: {} });
    if (['normal', 'arriving', 'home', 'sleep'].includes(mode)) {
      if (hasValue(members_list) && members_list.every((mb) => mb.presence === 'away')) {
        for (let mb of members_list) {
          mb.presence = 'home';
          mb.sleeping = mode === 'sleep';
        }
      } else if (mode === 'normal' && hasValue(force_whole_home)) {
        for (let mb of members_list) {
          if (hasValue(mb.sleeping)) {
            mb.sleeping = false;
          }
        }
      }
    }
    if (['normal', 'away'].includes(mode)) {
      m.active_activities = {};
      m.delayed_queue = [];
    }
  } else {
    kept_dev_ovs = Object.fromEntries(
      entries(m.device_overrides ?? {}).filter(([did, info]) => info.kind === 'pinned'),
    );
  }
  let expl: any;
  if (mode === 'normal') {
    m.security = 'disarmed';
    expl = '已切回「日常」';
    m.last_explanation = expl;
    if (hasValue(preview)) {
      take(m, '_preview');
      return { mode: mode, explanation: expl, skipped: [], sim_model: m };
    }
    home.repo.record_event(key, null, 'ok', expl, undefined, 'scene');
    home.repo.write_model(key, m);
    return { mode: mode, explanation: expl, skipped: [] };
  }
  const skipped_rooms: any[] = [];
  let executed_count: any = 0;
  if (!hasValue(preview)) {
    for (let g_act of scene_cfg.global_actions ?? []) {
      if (contains(g_act, 'security')) {
        m.security = g_act.security;
      }
    }
  }
  let climate_advice: ComfortHvacDecision | null = null;
  const useDynamicHvac = !hasValue(scene_cfg.customized) && !hasValue(scene_cfg.program);
  if (mode === 'arriving') {
    if (!hasValue(scene_cfg.global_actions) && !hasValue(preview)) {
      m.security = 'disarmed';
    }
    for (let r of m.plan.rooms) {
      if (hasValue(r.sleep) && r.zone === 'rest' && !contains(skipped_rooms, r.name)) {
        skipped_rooms.push(r.name);
      }
    }
    executed_count += _apply_scene_actions(
      home,
      key,
      m,
      scene_cfg,
      now,
      preview,
      kept_dev_ovs,
      skipped_rooms,
      false,
      mode,
      actor_id,
    );
    if (useDynamicHvac) {
      climate_advice = _apply_dynamic_comfort_hvac(home, key, m, {
        scope: 'public',
        sleep: false,
        scene_name: scene_cfg.name ?? '快到家',
        scene_id: mode,
        actor_id,
        kept_dev_ovs,
        skipped_rooms,
        ignore_sleep: false,
        preview,
        now,
      });
    }
    const skip_note = hasValue(skipped_rooms) ? `（已跳过：${skipped_rooms.join('、')}）` : '';
    const advice_note = climate_advice ? ` ${climate_advice.reason}。` : '';
    expl = `已${hasValue(preview) ? '预览' : '开启'}「${scene_cfg.name ?? '快到家'}」${skip_note}。${advice_note}`.trim();
  } else if (mode === 'away') {
    if (!hasValue(scene_cfg.global_actions) && !hasValue(preview)) {
      m.security = 'armed';
    }
    if (!hasValue(preview)) {
      for (let mb of m.members || []) {
        mb.presence = 'away';
        mb.sleeping = false;
      }
    }
    executed_count += _apply_scene_actions(
      home,
      key,
      m,
      scene_cfg,
      now,
      preview,
      kept_dev_ovs,
      skipped_rooms,
      true,
      mode,
      actor_id,
    );
    expl = `已${hasValue(preview) ? '预览' : '开启'}「${scene_cfg.name ?? '离家'}」，警戒已开。`.trim();
  } else if (mode === 'home') {
    if (!hasValue(scene_cfg.global_actions) && !hasValue(preview)) {
      m.security = 'disarmed';
    }
    for (let r of m.plan.rooms) {
      if (
        ((hasValue(r.sleep) && r.zone === 'rest') || ((m.overrides ?? {})[r.id] ?? 0) > now + 7200) &&
        !contains(skipped_rooms, r.name)
      ) {
        skipped_rooms.push(r.name);
      }
    }
    executed_count += _apply_scene_actions(
      home,
      key,
      m,
      scene_cfg,
      now,
      preview,
      kept_dev_ovs,
      skipped_rooms,
      false,
      mode,
      actor_id,
    );
    if (useDynamicHvac) {
      climate_advice = _apply_dynamic_comfort_hvac(home, key, m, {
        scope: 'public',
        sleep: false,
        scene_name: scene_cfg.name ?? '回家',
        scene_id: mode,
        actor_id,
        kept_dev_ovs,
        skipped_rooms,
        ignore_sleep: false,
        preview,
        now,
      });
    }
    const skip_note = hasValue(skipped_rooms) ? `（已跳过：${skipped_rooms.join('、')}）` : '';
    const advice_note = climate_advice ? ` ${climate_advice.reason}。` : '';
    expl = `已${hasValue(preview) ? '预览' : '开启'}「${scene_cfg.name ?? '回家'}」${skip_note}。${advice_note}`.trim();
  } else if (mode === 'sleep') {
    if (!hasValue(scene_cfg.global_actions) && !hasValue(preview)) {
      m.security = 'night';
    }
    executed_count += _apply_scene_actions(
      home,
      key,
      m,
      scene_cfg,
      now,
      preview,
      kept_dev_ovs,
      skipped_rooms,
      true,
      mode,
      actor_id,
    );
    if (useDynamicHvac) {
      climate_advice = _apply_dynamic_comfort_hvac(home, key, m, {
        scope: 'whole_home',
        sleep: true,
        scene_name: scene_cfg.name ?? '睡眠',
        scene_id: mode,
        actor_id,
        kept_dev_ovs,
        skipped_rooms,
        ignore_sleep: true,
        preview,
        now,
      });
    }
    if (!hasValue(preview)) {
      evaluate_ambient_and_occupancy(home, key, m);
    }
    const advice_note = climate_advice ? ` ${climate_advice.reason}。` : '';
    expl = `已${hasValue(preview) ? '预览' : '开启'}「${scene_cfg.name ?? '睡眠'}」，夜间警戒已开。${advice_note}`.trim();
  } else {
    const scope = scene_cfg.scope ?? 'rooms';
    let resolved_room: any = null;
    if (scope === 'follow_user') {
      let cand_rooms: any;
      [resolved_room, cand_rooms] = _resolve_operator_room(home, m, active_room);
      if (!hasValue(resolved_room)) {
        return {
          mode: m.mode ?? 'normal',
          needs_room: true,
          scene: mode,
          scene_name: scene_cfg.name ?? mode,
          options: cand_rooms.map((r) => ({ id: r.id, name: r.name })),
          explanation: `请在哪个房间开启「${scene_cfg.name ?? mode}」？`,
          skipped: [],
        };
      }
    }
    const pre_snap: Row = {};
    const touched_rooms: any[] = [];
    let delayed_cnt: any = 0;
    const types = get_types(home);
    const actions_list = sequence(scene_cfg.actions ?? []);
    const explicit_ids = new Set<any>(
      actions_list.filter((a) => hasValue(a.deviceId)).map((a) => a.deviceId),
    );
    const group_expanded = _expand_group_actions(home, m, scene_cfg, types, explicit_ids);
    const expanded_actions = sequence(group_expanded);

    for (let act of actions_list) {
      if (hasValue(act.deviceId)) {
        expanded_actions.push(act);
      } else if (hasValue(resolved_room) && hasValue(act.deviceType)) {
        for (let it of m.plan.items) {
          const rm_it = room_for_item(m.plan, it);
          if (rm_it && rm_it.id === resolved_room.id && it.type === act.deviceType) {
            expanded_actions.push({ ...act, deviceId: it.id });
          }
        }
      }
    }
    for (let act of expanded_actions) {
      did = act.deviceId;
      const item = m.plan.items.find((x) => x.id === did) ?? null;
      if (!item) {
        continue;
      }
      const rm = room_for_item(m.plan, item);
      if ((kept_dev_ovs[did] ?? {}).kind === 'pinned' && !hasValue(act.force)) {
        if (rm && !contains(skipped_rooms, rm.name)) {
          skipped_rooms.push(rm.name);
        }
        continue;
      }
      if (
        rm &&
        hasValue(rm.sleep) &&
        !hasValue(act.force) &&
        (!hasValue(resolved_room) || resolved_room.id !== rm.id)
      ) {
        if (!contains(skipped_rooms, rm.name)) {
          skipped_rooms.push(rm.name);
        }
        continue;
      }
      if (hasValue(is_activity) && !hasValue(preview) && contains(item, act.capability)) {
        const cap = act.capability;
        (pre_snap[did] ??= {})[cap] ??= item[cap];
      }
      if (rm && !contains(touched_rooms, rm.name)) {
        touched_rooms.push(rm.name);
      }
      const d_sec = integer((act.delay_sec ?? 0) || 0);
      if (d_sec > 0 && !hasValue(preview)) {
        (m.delayed_queue ??= []).push({
          run_at: now + d_sec,
          created_at: now,
          scene_id: mode,
          activation_id: `${mode}:${Number(now).toFixed(3)}`,
          ignore_sleep: false,
          deviceId: did,
          capability: act.capability,
          value: act.value,
          reason: `场景「${scene_cfg.name}」延时 ${d_sec}s 执行`,
        });
        delayed_cnt += 1;
      } else if (
        hasValue(
          apply_state_internal(
            home,
            key,
            m,
            item,
            act.capability,
            act.value,
            `场景:${scene_cfg.name}`,
            'scene',
          ),
        )
      ) {
        if (!hasValue(preview)) {
          (m.device_scene_owner ??= {})[did] = { scene_id: mode, ts: now, actor_id: actor_id };
        }
        executed_count += 1;
      }
    }
    if (hasValue(is_activity) && !hasValue(preview) && hasValue(pre_snap)) {
      (m.active_activities ??= {})[mode] = {
        name: scene_cfg.name ?? mode,
        rooms: touched_rooms,
        snapshot: pre_snap,
        triggered_by: actor_mb ? actor_mb.name : null,
        ts: now,
      };
    }
    const skip_note = hasValue(skipped_rooms) ? `（已跳过：${skipped_rooms.join('、')}）` : '';
    const delay_note = hasValue(delayed_cnt) ? `，另有 ${delayed_cnt} 项将在延时后执行` : '';
    expl = `已${hasValue(preview) ? '预览' : '开启'}「${scene_cfg.name}」${skip_note}${delay_note}。`.trim();
  }
  if (!hasValue(preview)) {
    const hasInlineActions =
      Boolean(scene_cfg.actions?.length) || Boolean(scene_cfg.group_actions?.length);
    if (scene_cfg.program && !hasInlineActions) (m.studioStarts ??= []).push(mode);
    m.last_explanation = expl;
    home.repo.record_event(key, null, 'ok', expl, undefined, 'scene');
    home.repo.write_model(key, m);
    return {
      mode: m.mode ?? mode,
      explanation: expl,
      skipped: skipped_rooms,
      ...(climate_advice ? { climate_advice } : {}),
    };
  }
  m.last_explanation = expl;
  take(m, '_preview');
  return {
    mode: m.mode ?? mode,
    explanation: expl,
    skipped: skipped_rooms,
    ...(climate_advice ? { climate_advice } : {}),
    sim_model: m,
  };
}
