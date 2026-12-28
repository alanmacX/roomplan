import {
  type Row,
  type Home,
  room_for_item,
  isRow,
  size,
  hasValue,
  sum,
  numeric,
  integer,
  round,
} from '../domain.ts';
import { evaluate_environmental_appliances } from './automation.ts';
import { evaluate_ambient_and_occupancy } from './occupancy.ts';
import { _current_hour } from './climate.ts';
import { check_edit_permission } from '../control/projection.ts';
import { apply_state_internal, execute_action_batch } from '../control/service.ts';
export function run_home_inspection(home: Home, key: string, m: Row, force: boolean = false): Row | null {
  // Periodic or on-demand inspection flagging idle running ACs/lights in unoccupied rooms.
  const now = Date.now() / 1000;
  m.last_inspect_ts = now;
  const occ = m.occupied || {};
  const findings: any[] = [];
  const fix_actions: any[] = [];
  for (let it of m.plan.items) {
    const rm = room_for_item(m.plan, it);
    if (!rm || hasValue(rm.restricted)) {
      continue;
    }
    const rid = rm.id;
    const sleepersInRoom = (m.members ?? []).some(
      (mb) => mb.presence === 'home' && mb.sleeping && mb.bedroom_id === rid,
    );
    if (it.type === 'ac' && hasValue(it.power) && !hasValue(occ[rid]) && !hasValue(rm.sleep) && !sleepersInRoom) {
      findings.push(`${rm.name}无人但空调仍在 ${it.target ?? 26}°C 运行`);
      fix_actions.push({ deviceId: it.id, capability: 'power', value: false });
    } else if (
      ['lamp', 'switch'].includes(it.type) &&
      hasValue(it.power) &&
      !hasValue(occ[rid]) &&
      m.mode === 'away'
    ) {
      findings.push(`${rm.name}离家后仍有灯光开启`);
      fix_actions.push({ deviceId: it.id, capability: 'power', value: false });
    }
  }
  if (!hasValue(findings)) {
    m.inspection_alert = null;
    if (hasValue(force)) {
      home.repo.write_model(key, m);
    }
    return null;
  }
  const alert: Row = {
    id: `ins_${integer(now) % 100000}`,
    summary: findings.slice(0, 2).join('；'),
    actions: fix_actions,
    ts: now,
  };
  m.inspection_alert = alert;
  if (hasValue(force)) {
    home.repo.record_event(key, null, 'ok', `定时巡检提醒：${alert.summary}`, undefined, 'strategy');
    home.repo.write_model(key, m);
  }
  return alert;
}

export function apply_inspection(home: Home, key: string, m: Row, role: string): Row {
  check_edit_permission(home, role);
  const alert = m.inspection_alert;
  m.inspection_alert = null;
  if (!hasValue(alert) || !hasValue(alert.actions)) {
    home.repo.write_model(key, m);
    return { applied: 0 };
  }
  const items: any = Object.fromEntries(m.plan.items.map((it) => [it.id, it]));
  const actions: any[] = [];
  for (let action of alert.actions) {
    const did = action.deviceId;
    const item = items[did];
    if (
      !item ||
      !hasValue(item.power) ||
      (((m.device_overrides ?? {})[did] ?? {}).ts ?? 0) > (alert.ts ?? 0)
    ) {
      continue;
    }
    const room = room_for_item(m.plan, item);
    if (!room || hasValue((m.occupied ?? {})[room.id])) {
      continue;
    }
    if (item.type !== 'ac' && m.mode !== 'away') {
      continue;
    }
    actions.push(action);
  }
  const res = execute_action_batch(home, key, m, actions, role, 'strategy', '一键处理巡检提醒');
  home.repo.write_model(key, m);
  return { applied: size(res) };
}

export function _simulate_indoor_sensors(home: Home, m: Row, now: number): boolean {
  // Simulate closed-loop indoor temp, humidity & PM2.5 responses from running HVAC/purifiers/humidifiers.
  const clim = m.climate;
  if (!isRow(clim) || hasValue(clim.stale_sim)) {
    return false;
  }
  let changed: any = false;
  if (now - numeric(clim.updated_ts ?? 0) >= 60.0) {
    clim.updated_ts = now;
    changed = true;
  }
  if (now - numeric(clim.sim_ts ?? 0) < 3.0) {
    return changed;
  }
  clim.sim_ts = now;
  const items = (m.plan ?? {}).items ?? [];
  const outdoor = numeric(clim.outdoor ?? 24.0);
  const indoor = numeric(clim.indoor ?? 24.0);
  const humidity = integer(round(numeric(clim.humidity ?? 55)));
  const pm25 = integer(round(numeric(clim.pm25 ?? 35)));
  const hvac_targets: any[] = [];
  const dehum_targets: any[] = [];
  const hum_targets: any[] = [];
  let purifier_rate: any = 0;
  let cooling_dehum: any = false;
  for (let it of items) {
    if (!hasValue(it.power)) {
      continue;
    }
    const t = it.type;
    if (t === 'ac') {
      const mode = it.mode ?? '制冷';
      if (['制冷', '制热', '除湿'].includes(mode)) {
        hvac_targets.push(numeric(it.target ?? 25.0));
      }
      if (['制冷', '除湿'].includes(mode)) {
        cooling_dehum = true;
      }
    } else if (t === 'floor_heat') {
      hvac_targets.push(numeric(it.heat_temp ?? it.target ?? 22.0));
    } else if (t === 'dehumidifier') {
      dehum_targets.push(numeric(it.target_rh ?? 50));
    } else if (t === 'humidifier') {
      hum_targets.push(numeric(it.target_rh ?? 55));
    } else if (t === 'purifier') {
      const mode = it.mode ?? '自动';
      const spd = integer((it.fan_level ?? 2) || 2);
      purifier_rate = Math.max(purifier_rate, mode === '强力' || spd >= 4 ? 5 : mode === '睡眠' ? 2 : 3);
    }
  }
  if (hasValue(hvac_targets)) {
    const tgt_t = sum(hvac_targets) / size(hvac_targets);
    const diff_t = tgt_t - indoor;
    if (Math.abs(diff_t) > 0.08) {
      const step_t = Math.max(-0.25, Math.min(0.25, diff_t * 0.35));
      const next_t = round(indoor + step_t, 1);
      if (next_t !== indoor) {
        clim.indoor = next_t;
        changed = true;
      }
    }
  } else {
    const passive_t = Math.max(14.0, Math.min(30.0, outdoor * 0.45 + 13.5));
    const diff_t = passive_t - indoor;
    if (Math.abs(diff_t) >= 0.2) {
      const next_t = round(indoor + (diff_t > 0 ? 0.1 : -0.1), 1);
      if (next_t !== indoor) {
        clim.indoor = next_t;
        changed = true;
      }
    }
  }
  if (hasValue(dehum_targets)) {
    const tgt_rh = Math.min(...dehum_targets);
    if (humidity > tgt_rh) {
      clim.humidity = Math.max(25, humidity - tgt_rh <= 1 ? integer(round(tgt_rh)) : humidity - 1);
      changed = true;
    }
  } else if (hasValue(hum_targets)) {
    const tgt_rh = Math.max(...hum_targets);
    if (humidity < tgt_rh) {
      clim.humidity = Math.min(90, tgt_rh - humidity <= 1 ? integer(round(tgt_rh)) : humidity + 1);
      changed = true;
    }
  } else if (hasValue(cooling_dehum) && humidity > 52) {
    clim.humidity = Math.max(45, humidity - 1);
    changed = true;
  }
  if (hasValue(purifier_rate) && pm25 > 10) {
    clim.pm25 = Math.max(10, pm25 - purifier_rate);
    changed = true;
  }
  return changed;
}

export function tick_background(home: Home): void {
  // Periodic timer checking delayed scene actions, physical sensors, grace pre-dimming & 3h inspection.
  const now = Date.now() / 1000;
  for (let key of home.repo.list_plan_keys()) {
    tick_plan(home, key, now);
  }
}

export function tick_plan(home: Home, key: string, now: number): void {
  const m = home.repo.read_model(key);
  const sensor_change = _simulate_indoor_sensors(home, m, now);
  let changed: any = sensor_change;
  if (now - numeric(m.last_inspect_ts ?? 0) >= 3600 * 3) {
    run_home_inspection(home, key, m, false);
    changed = true;
  }
  const dq = m.delayed_queue || [];
  if (hasValue(dq)) {
    const remaining: any[] = [];
    const by_id: any = Object.fromEntries(m.plan.items.map((it) => [it.id, it]));
    const dev_ovs = m.device_overrides ?? {};
    for (let job of dq) {
      if (now >= numeric(job.run_at ?? 0)) {
        const did = job.deviceId;
        const it = by_id[did];
        const created_at = numeric(job.created_at ?? 0);
        const ov = dev_ovs[did];
        const owner = (m.device_scene_owner || {})[did];
        const superseded_by_scene = hasValue(
          hasValue(owner) && owner.scene_id !== job.scene_id && numeric(owner.ts ?? 0) > created_at,
        );
        const superseded = superseded_by_scene || hasValue(hasValue(ov) && numeric(ov.ts ?? 0) > created_at);
        const rm = hasValue(it) ? room_for_item(m.plan, it) : null;
        const dnd_blocked = hasValue(
          !hasValue(job.ignore_sleep) &&
            rm &&
            ((hasValue(rm.sleep) && rm.zone === 'rest') || ((m.overrides ?? {})[rm.id] ?? 0) > now + 7200),
        );
        if (hasValue(it) && !hasValue(superseded) && !hasValue(dnd_blocked)) {
          apply_state_internal(
            home,
            key,
            m,
            it,
            job.capability,
            job.value,
            job.reason ?? '延时场景动作',
            'scene',
          );
        }
        changed = true;
      } else {
        remaining.push(job);
      }
    }
    if (hasValue(changed)) {
      m.delayed_queue = remaining;
    }
  }
  const climate = m.climate ?? {};
  const prev_h = m.last_eval_hour;
  const cur_h = _current_hour(climate);
  const clock_changed = climate.sim_hour == null && (prev_h == null || cur_h !== prev_h);
  if (hasValue(sensor_change) || hasValue(clock_changed)) {
    const t_note = evaluate_environmental_appliances(home, key, m, hasValue(clock_changed) ? prev_h : cur_h);
    if (hasValue(t_note)) {
      m.last_explanation = t_note;
    }
    changed = true;
  }
  let needs_eval: any = false;
  for (let d_val of Object.values<any>(m.due ?? {})) {
    if (isRow(d_val)) {
      if (now >= d_val.exp || (d_val.stage === 'wait' && now >= (d_val.grace_ts ?? d_val.exp))) {
        needs_eval = true;
      }
    } else if (numeric(d_val) <= now) {
      needs_eval = true;
    }
  }
  if (Object.values<any>(m.overrides ?? {}).some((exp) => exp <= now)) {
    needs_eval = true;
  }
  if (hasValue(needs_eval)) {
    const note = evaluate_ambient_and_occupancy(home, key, m, now);
    if (hasValue(note)) {
      m.last_explanation = note;
    }
    changed = true;
  }
  if (hasValue(changed)) {
    home.repo.write_model(key, m);
  }
}
