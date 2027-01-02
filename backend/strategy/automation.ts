import {
  type Row,
  type Home,
  room_for_item,
  isRow,
  size,
  hasValue,
  contains,
  take,
  clearKeys,
  sequence,
  entries,
  sortBy,
  numeric,
  integer,
} from '../domain.ts';
import { _current_hour, compute_comfort_hvac } from './climate.ts';
import { _item_matches_scope, trigger_scene } from './scenes.ts';
import { member_event } from './household.ts';
import { apply_state_internal } from '../control/service.ts';
import { get_types, supports_actions, valid_cap_value } from '../control/catalog.ts';

interface Intent {
  device: Row;
  capability: string;
  value: any;
  rule: Row;
  rank: string;
}
function makeIntent(device: Row, capability: string, value: any, rule: Row): Intent {
  const scope = rule.scope ?? 'whole_home';
  const level =
    rule.action_type === 'device' ? 3 : scope.startsWith('room:') ? 2 : scope === 'whole_home' ? 0 : 1;
  return { device, capability, value, rule, rank: String(level) + (rule.builtin ? '0' : '1') + rule.id };
}
export function _matches_trigger(clim: Row, trig: Row): boolean {
  const metric = trig.metric;
  const op = trig.op;
  const target = trig.value;
  if (metric === 'weather') {
    const cur = String(clim.weather ?? '晴');
    return contains(cur, String(target));
  }
  let cur_num: any;
  let tgt_num: any;
  try {
    cur_num = numeric(clim[metric]);
    tgt_num = numeric(target);
  } catch (error) {
    return false;
  }
  if (op === '>=') {
    return cur_num >= tgt_num;
  }
  if (op === '<=') {
    return cur_num <= tgt_num;
  }
  return false;
}

export function _conditions_match(
  m: Row,
  conditions: Array<Row>,
  cur_hour: number,
  condition_logic: string = 'all',
): boolean {
  if (!hasValue(conditions)) {
    return true;
  }
  const cur_mode = m.mode ?? 'normal';
  const members = m.members || [];
  const anyone_home = hasValue(members) ? members.some((mb) => mb.presence === 'home') : cur_mode !== 'away';
  const anyone_sleeping = members.some((mb) => mb.presence === 'home' && hasValue(mb.sleeping));
  const results: any[] = [];
  for (let cond of conditions) {
    const ck = cond.kind;
    const cv = cond.value;
    let ok: any = true;
    if (ck === 'mode') {
      ok = cur_mode === cv;
    } else if (ck === 'mode_not') {
      ok = cur_mode !== cv;
    } else if (ck === 'someone_home') {
      ok = !(cur_mode === 'away' || (hasValue(members) && !hasValue(anyone_home)));
    } else if (ck === 'all_away') {
      ok = !(cur_mode !== 'away' && hasValue(anyone_home));
    } else if (ck === 'anyone_sleeping') {
      ok = !(cur_mode !== 'sleep' && !hasValue(anyone_sleeping));
    } else if (ck === 'nobody_sleeping') {
      ok = !(cur_mode === 'sleep' || hasValue(anyone_sleeping));
    } else if (ck === 'time_window') {
      if (cv === 'night') {
        ok = cur_hour >= 22.0 || cur_hour < 6.0;
      } else if (cv === 'day') {
        ok = 7.0 <= cur_hour && cur_hour < 19.0;
      }
    } else if (ck === 'metric') {
      ok = _matches_trigger(m.climate || {}, cond);
    } else if (ck === 'room_occupancy') {
      let occupancy: any = m.occupied || {};
      if (!hasValue(occupancy) && hasValue(m.occupancy)) {
        occupancy = Object.fromEntries(
          entries(m.occupancy)
            .filter(([k, v]) => isRow(v))
            .map(([k, v]) => [k, v.occupied]),
        );
      }
      const room = cond.room;
      const ids = room === 'corridor' ? ['entry', 'hall'] : room === 'any' ? occupancy : [room];
      const readings = sequence(ids)
        .filter((rid) => contains(occupancy, rid))
        .map((rid) => occupancy[rid]);
      ok = readings.some((value) => hasValue(value) === (cond.state === 'occupied'));
    } else {
      ok = false;
    }
    results.push(ok);
  }
  if (condition_logic === 'any') {
    return results.some(Boolean);
  }
  return results.every(Boolean);
}

export function* _candidates(home: Home, m: Row, rule: Row, types: Row, actions: any): Generator<Intent> {
  const values: any = Object.fromEntries(actions.map((a) => [a.capability, a.value]));
  if (!hasValue(values)) {
    return null;
  }
  for (let item of m.plan.items) {
    if (item.sim_fault === 'offline' || item.sim_fault === 'timeout') {
      continue;
    }
    const spec = types[item.type] ?? {};
    if (rule.action_type === 'device') {
      if (item.id !== rule.device_id) {
        continue;
      }
    } else {
      if (!contains(spec.automation_roles ?? [], rule.target_role)) {
        continue;
      }
      if (!hasValue(_item_matches_scope(m.plan, item, rule.scope ?? 'whole_home'))) {
        continue;
      }
    }
    if (!hasValue(supports_actions(home, spec, values))) {
      continue;
    }
    const devOv = (m.device_overrides ?? {})[item.id];
    if (hasValue(devOv)) {
      if (rule.manual_policy !== 'takeover' || devOv.kind === 'pinned') {
        continue;
      }
    }
    const room = room_for_item(m.plan, item) || {};
    if (((m.overrides ?? {})[room.id] ?? 0) > Date.now() / 1000 + 7200) {
      continue;
    }
    for (let [cap, value] of entries(values)) {
      if (hasValue(room.sleep)) {
        if (cap === 'power' && hasValue(value) && ['lamp', 'switch'].includes(item.type)) {
          continue;
        }
        if (cap === 'position' && value > (item.position ?? 0)) {
          continue;
        }
        if (['mode', 'fan_speed'].includes(cap) && value === '强力') {
          if (!valid_cap_value(spec.caps[cap], '静音')) {
            continue;
          }
          value = '静音';
        }
      }
      if (cap === 'position' && ['auto_rain_shade', 'auto_sunset_shade'].includes(rule.id)) {
        if ((item.position ?? 0) <= value) {
          continue;
        }
      }
      yield makeIntent(item, cap, value, rule);
    }
  }
}

export function _dispatch_rules(
  home: Home,
  key: any,
  m: Row,
  rules: any,
  hour: any,
  event_room: any = null,
): any {
  // Evaluate all branches against the same input before writing any device.
  const types = get_types(home);
  const winners: Row = {};
  const scenes: Row = {};
  const notes: any[] = [];

  let rule: any;
  for (let rule of rules) {
    try {
      const matched = _conditions_match(m, rule.conditions ?? [], hour, rule.condition_logic ?? 'all');
      if (rule.action_type === 'scene') {
        if (hasValue(matched) && hasValue(rule.scene_id)) {
          scenes[rule.scene_id] = rule;
        }
        continue;
      }
      const actions = rule[hasValue(matched) ? 'actions' : 'else_actions'] ?? [];
      for (let intent of _candidates(home, m, rule, types, actions)) {
        const target = JSON.stringify([intent.device.id, intent.capability]);
        if (!contains(winners, target) || intent.rank > winners[target].rank) {
          winners[target] = intent;
        }
      }
    } catch (error) {
      console.error('Invalid stored automation %s', rule.id);
    }
  }
  for (let sid of Object.keys(scenes).sort()) {
    rule = scenes[sid];
    if (!contains(home.repo.read_scenes(key), sid)) {
      continue;
    }
    const result = trigger_scene(home, key, m, sid, undefined, rule._event_room ?? event_room);
    notes.push(`触发「${rule.name}」→ ${result.explanation ?? ''}`);
  }
  const applied: Row = Object.create(null);
  const comfortNotes: string[] = [];
  let name: any;
  for (let intent of sortBy(Object.values<any>(winners), (x) => x.capability !== 'mode')) {
    let [item, cap, value] = [intent.device, intent.capability, intent.value];
    name = intent.rule.name;
    let reason = `规则:${name}`;
    if (
      ['auto_hot_cool', 'auto_cold_heat'].includes(intent.rule.id) &&
      !intent.rule.program &&
      item.type === 'ac' &&
      cap === 'target'
    ) {
      const dec = compute_comfort_hvac(m.climate ?? {}, { current_power: hasValue(item.power) });
      value = dec.target;
      reason = `规则:${name}·${dec.reason}`;
      if (!comfortNotes.includes(dec.reason)) comfortNotes.push(dec.reason);
    }
    if (
      intent.rule.manual_policy === 'takeover' &&
      m.device_overrides?.[item.id] &&
      m.device_overrides[item.id].kind !== 'pinned'
    ) {
      delete m.device_overrides[item.id];
    }
    if (hasValue(apply_state_internal(home, key, m, item, cap, value, reason, 'strategy'))) {
      (applied[name] ??= {})[item.id] = item.name;
    }
  }
  notes.push(
    ...entries(applied).map(([name, items]) => `「${name}」已联动 ${Object.values<any>(items).join('、')}`),
    ...comfortNotes,
  );
  return notes;
}

export function evaluate_environmental_appliances(
  home: Home,
  key: string,
  m: Row,
  prev_hour: number | null = null,
): string | null {
  // Evaluate persisted data-driven Automation Rules (metric & time triggers + conditions + Matter scope).
  const clim = m.climate ?? {};
  const now = Date.now() / 1000;
  const pm25 = integer(clim.pm25 ?? 35);
  const humidity = integer(clim.humidity ?? 55);
  void pm25;
  void humidity;
  const cur_hour = _current_hour(clim);
  const is_stale =
    hasValue(clim.stale_sim) || now - numeric(clim.updated_ts ?? now) > numeric(clim.ttl ?? 300);
  const rules = home.repo.read_automations(key);
  const edges = (m.rule_edges ??= {});
  const fired_hours = (m.rule_fired ??= {});
  const midnight = prev_hour != null && prev_hour >= 22 && cur_hour < 2;
  if (hasValue(midnight)) {
    clearKeys(fired_hours);
    prev_hour = -1e-9;
  }
  const pending: any[] = [];
  for (let rule of rules) {
    if (!hasValue(rule.enabled ?? true)) {
      continue;
    }
    const trig = rule.trigger || {};
    const t_kind = trig.kind ?? 'metric';
    if (!['metric', 'time'].includes(t_kind)) {
      continue;
    }
    const rid = rule.id;
    if (t_kind === 'time') {
      const target_h = numeric(trig.hour ?? 18.5);
      if (cur_hour < target_h) {
        take(fired_hours, rid);
        continue;
      }
      const crossed =
        (prev_hour != null && prev_hour < target_h && target_h <= cur_hour) ||
        (prev_hour == null && 0 <= cur_hour - target_h && cur_hour - target_h < 1 / 60);
      if (hasValue(fired_hours[rid]) || !hasValue(crossed)) {
        continue;
      }
      fired_hours[rid] = true;
    } else {
      if (hasValue(is_stale) && trig.metric !== 'weather') {
        continue;
      }
      const matched = _matches_trigger(clim, trig);
      const prev_edge = hasValue(edges[rid] ?? false);
      edges[rid] = matched;
      if (!hasValue(matched)) {
        continue;
      }
      if (rule.action_type === 'scene' && hasValue(prev_edge)) {
        continue;
      }
    }
    pending.push(rule);
  }
  const notes = _dispatch_rules(home, key, m, pending, cur_hour);
  m.last_eval_hour = cur_hour;
  const sched_fired = (m.member_sched_fired ??= {});
  if (hasValue(midnight)) {
    clearKeys(sched_fired);
  }
  if (prev_hour != null && 0 < cur_hour - prev_hour && cur_hour - prev_hour <= 2.0) {
    function _hhmm_hr(txt: string | null): number | null {
      const parts = String(txt || '').split(':');
      if (size(parts) === 2 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
        return integer(parts[0]) + integer(parts[1]) / 60.0;
      }
      return null;
    }
    for (let mb of sequence(m.members || [])) {
      if (!hasValue(mb.auto_schedule) || mb.presence !== 'home') {
        continue;
      }
      for (let [ev_name, field] of [
        ['sleep', 'bedtime'],
        ['wake', 'waketime'],
      ]) {
        const sh = _hhmm_hr(mb[field]);
        if (sh == null) {
          continue;
        }
        const skey = `${mb.id}:${ev_name}`;
        if (cur_hour < sh) {
          take(sched_fired, skey);
          continue;
        }
        if (prev_hour < sh && sh <= cur_hour && !hasValue(sched_fired[skey])) {
          sched_fired[skey] = true;
          if (
            (ev_name === 'sleep' && !hasValue(mb.sleeping)) ||
            (ev_name === 'wake' && hasValue(mb.sleeping))
          ) {
            const res = member_event(home, key, m, mb.id, ev_name, 'admin');
            if (hasValue(res.explanation)) {
              notes.push(`定时作息：${res.explanation}`);
            }
          }
        }
      }
    }
  }
  return hasValue(notes) ? notes.join('；') : null;
}
