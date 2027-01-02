import {
  type Row,
  type Home,
  Problem,
  SEASONS,
  ZONE_TYPES,
  good_name,
  is_num,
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
import { evaluate_environmental_appliances } from './automation.ts';
import { _on_room_vacated, evaluate_ambient_and_occupancy } from './occupancy.ts';
import { _current_hour } from './climate.ts';
import { compute_solar_lux, hour_to_tod } from './weather.ts';
import { apply_state_internal } from '../control/service.ts';
import { get_types } from '../control/catalog.ts';
const PINNED_UNTIL = 9_999_999_999;
export function update_environment(home: Home, key: string, m: Row, body: Row): Row {
  const now = Date.now() / 1000;
  const notes: any[] = [];
  const room_id = body.room;

  if (room_id != null) {
    const rooms_by_id: any = Object.fromEntries(m.plan.rooms.map((r) => [r.id, r]));
    if (
      !(typeof room_id === 'string') ||
      !contains(rooms_by_id, room_id) ||
      typeof body.occupied !== 'boolean'
    ) {
      throw new Problem('房间参数有误。');
    }
    const occ = body.occupied;
    if (hasValue(body.exclusive_walk) && hasValue(occ)) {
      for (let rid_old of sequence(Object.keys(m.occupied))) {
        if (rid_old !== room_id && hasValue(m.occupied[rid_old])) {
          m.occupied[rid_old] = false;
          _on_room_vacated(m, rid_old);
        }
      }
    }
    const was_occ = hasValue(m.occupied[room_id] ?? false);
    m.occupied[room_id] = occ;
    if (hasValue(was_occ) && !hasValue(occ)) {
      _on_room_vacated(m, room_id);
    }
    const r_obj = rooms_by_id[room_id];
    const src_tag = hasValue(body.exclusive_walk) ? '3D漫游跨门洞感应' : '存在传感器';
    const msg = `${r_obj.name} · ${hasValue(occ) ? '检测到有人进入' : '人员离开'}（${src_tag}）`;
    home.repo.record_event(key, null, 'ok', msg, undefined, 'sensor');
    notes.push(msg);
  }
  let r_target: any;
  if (contains(body, 'toggle_sleep_room')) {
    const tr_id = body.toggle_sleep_room;
    r_target = m.plan.rooms.find((r) => r.id === tr_id) ?? null;
    if (!r_target) {
      throw new Problem('找不到要切换免打扰锁的房间。');
    }
    r_target.sleep = !hasValue(r_target.sleep);
    const lock_msg = `${r_target.name}已${hasValue(r_target.sleep) ? '开启' : '关闭'}免打扰`;
    home.repo.record_event(key, null, 'ok', lock_msg, undefined, 'strategy');
    notes.push(lock_msg);
  }
  if (contains(body, 'update_room')) {
    const cfg = body.update_room;
    r_target = m.plan.rooms.find((r) => isRow(cfg) && r.id === cfg.room) ?? null;
    if (!r_target) {
      throw new Problem('找不到要编辑的房间。');
    }
    const changed: string[] = [];
    if (contains(cfg, 'name')) {
      const nextName = String(cfg.name ?? '').trim();
      if (!good_name(nextName)) {
        throw new Problem('请输入 1–70 字符的有效房间名称。');
      }
      if (nextName !== r_target.name) {
        r_target.name = nextName;
        changed.push(`名称改为「${nextName}」`);
      }
    }
    if (contains(cfg, 'zone')) {
      const nextZone = String(cfg.zone ?? '');
      if (!contains(ZONE_TYPES, nextZone)) {
        throw new Problem('不支持的空间分区类型。');
      }
      if (nextZone !== r_target.zone) {
        const zoneNames: Row = { public: '公共区', rest: '卧室休息区', work: '书房工作区', guest: '客房' };
        r_target.zone = nextZone;
        changed.push(`分区设为${zoneNames[nextZone] ?? nextZone}`);
      }
    }
    if (contains(cfg, 'private')) {
      const nextPriv = Boolean(cfg.private);
      r_target.private = nextPriv;
      if (nextPriv && isRow(m.guest_pass) && Array.isArray(m.guest_pass.allowed_rooms)) {
        m.guest_pass.allowed_rooms = m.guest_pass.allowed_rooms.filter((rid: string) => rid !== r_target.id);
      }
      changed.push(nextPriv ? '设为隐私房间（访客不可见）' : '对访客开放');
    }
    if (contains(cfg, 'sleep')) {
      const nextSleep = Boolean(cfg.sleep);
      if (Boolean(r_target.sleep) !== nextSleep) {
        r_target.sleep = nextSleep;
        changed.push(nextSleep ? '开启免打扰' : '关闭免打扰');
      }
    }
    if (hasValue(changed)) {
      m.rev += 1;
      const msg = `${r_target.name} · ${changed.join('，')}`;
      home.repo.record_event(key, null, 'ok', msg, undefined, 'layout');
      notes.push(msg);
    }
  }
  const dev_ovs = (m.device_overrides ??= {});
  let did: any;
  let it_t: any;

  if (contains(body, 'turn_off_room')) {
    const off_rid = String(body.turn_off_room);
    r_target = m.plan.rooms.find((r) => r.id === off_rid) ?? null;
    if (!r_target) {
      throw new Problem('找不到目标房间。');
    }
    const types = get_types(home);
    const turned: string[] = [];
    for (let it of m.plan.items) {
      const rm = room_for_item(m.plan, it);
      if (!rm || rm.id !== off_rid) continue;
      if (it.type === 'lock' || contains((types[it.type] ?? {}).automation_roles || [], 'security')) continue;
      if (dev_ovs[it.id]?.kind === 'pinned') continue;
      if (it.power === true && contains(it, 'power')) {
        apply_state_internal(home, key, m, it, 'power', false, '房间一键全关', 'manual');
        turned.push(it.name);
      }
    }
    const msg = hasValue(turned)
      ? `${r_target.name}已关闭 ${turned.length} 台设备（${turned.join('、')}）`
      : `${r_target.name}当前没有可关闭的运行设备`;
    home.repo.record_event(key, null, 'ok', msg, undefined, 'manual');
    notes.push(msg);
  }
  if (contains(body, 'release_device')) {
    did = String(body.release_device);
    take(dev_ovs, did);
    it_t = m.plan.items.find((x) => x.id === did) ?? null;
    if (it_t) {
      notes.push(`${it_t.name} · 已恢复自动托管`);
    }
  }
  if (contains(body, 'hold_override')) {
    const hr_id = body.hold_override;
    r_target = m.plan.rooms.find((r) => r.id === hr_id) ?? null;
    if (!r_target) {
      throw new Problem('找不到要锁定手动模式的房间。');
    }
    m.overrides[hr_id] = PINNED_UNTIL;
    for (let it of m.plan.items) {
      if (
        ['lamp', 'switch', 'ac', 'curtain'].includes(it.type) &&
        (room_for_item(m.plan, it) || {}).id === hr_id
      ) {
        dev_ovs[it.id] = {
          kind: 'pinned',
          room_id: hr_id,
          label: '已固定手动控制',
          short: '已固定',
          ts: now,
        };
      }
    }
    const hold_msg = `${r_target.name}已设为手动`;
    home.repo.record_event(key, null, 'ok', hold_msg, undefined, 'manual');
    notes.push(hold_msg);
  }
  if (contains(body, 'release_override')) {
    const rr_id = body.release_override;
    let rel_msg: any;
    if (rr_id === '__all__') {
      m.overrides = {};
      m.device_overrides = {};
      rel_msg = '全屋已恢复自动';
    } else {
      r_target = m.plan.rooms.find((r) => r.id === rr_id) ?? null;
      if (!r_target) {
        throw new Problem('找不到要恢复自动控制的房间。');
      }
      take(m.overrides, rr_id);
      for (let did of entries(dev_ovs)
        .filter(([k, v]) => v.room_id === rr_id)
        .map(([k, v]) => k)) {
        take(dev_ovs, did);
      }
      rel_msg = `${r_target.name}已恢复自动`;
    }
    home.repo.record_event(key, null, 'ok', rel_msg, undefined, 'strategy');
    notes.push(rel_msg);
  }
  if (contains(body, 'climate')) {
    const q = body.climate;
    if (!isRow(q)) {
      throw new Problem('环境参数格式无效。');
    }
    const clim = m.climate;
    const prev_hour = _current_hour(clim);
    if (contains(q, 'season')) {
      if (!contains(SEASONS, q.season)) {
        throw new Problem('季节必须为 春/夏/秋/冬。');
      }
      clim.season = q.season;
    }
    if (contains(q, 'indoor')) {
      if (!is_num(q.indoor, -5, 48)) {
        throw new Problem('室内温度需在 -5–48°C 之间。');
      }
      clim.indoor = round(numeric(q.indoor), 1);
    }
    if (contains(q, 'outdoor')) {
      if (!is_num(q.outdoor, -30, 52)) {
        throw new Problem('室外温度需在 -30–52°C 之间。');
      }
      clim.outdoor = round(numeric(q.outdoor), 1);
    }
    if (contains(q, 'humidity')) {
      if (!is_num(q.humidity, 5, 100)) {
        throw new Problem('相对湿度需在 5–100% 之间。');
      }
      clim.humidity = integer(round(numeric(q.humidity)));
    }
    if (contains(q, 'weather') && typeof q.weather === 'string') {
      clim.weather = q.weather.slice(0, 12);
    }
    if (contains(q, 'pm25') && is_num(q.pm25, 0, 600)) {
      clim.pm25 = integer(round(numeric(q.pm25)));
    }
    if (contains(q, 'sim_hour')) {
      const sh = q.sim_hour;
      let h_eff: any;
      if (sh == null) {
        clim.sim_hour = null;
        const dt = new Date();
        h_eff = dt.getHours() + dt.getMinutes() / 60.0;
      } else if (is_num(sh, 0, 24)) {
        h_eff = numeric(sh) % 24.0;
        clim.sim_hour = h_eff;
      } else {
        throw new Problem('小时需在 0–24 之间。');
      }
      clim.time_of_day = hour_to_tod(h_eff);
      if (!contains(q, 'lux')) {
        clim.lux = compute_solar_lux(h_eff, String(clim.weather ?? '晴'));
      }
    } else if (contains(q, 'time_of_day') && ['morning', 'day', 'dusk', 'night'].includes(q.time_of_day)) {
      const tod = q.time_of_day;
      clim.time_of_day = tod;
      const tod_h = { morning: 7.0, day: 13.0, dusk: 18.2, night: 22.5 }[tod];
      clim.sim_hour = tod_h;
      if (!contains(q, 'lux')) {
        clim.lux = compute_solar_lux(tod_h, String(clim.weather ?? '晴'));
      }
    }
    if (contains(q, 'lux')) {
      if (!is_num(q.lux, 0, 2000)) {
        throw new Problem('环境照度需在 0–2000 lx 之间。');
      }
      clim.lux = integer(round(numeric(q.lux)));
    }
    if (contains(q, 'stale_sim')) {
      clim.stale_sim = hasValue(q.stale_sim);
    }
    if (!hasValue(clim.stale_sim)) {
      clim.updated_ts = now;
    }
    const app_note = evaluate_environmental_appliances(home, key, m, prev_hour);
    if (hasValue(app_note)) {
      notes.push(app_note);
    }
  }
  if (contains(body, 'delay')) {
    if (!is_num(body.delay, 1, 120)) {
      throw new Problem('无人关灯延时需在 1–120 秒之间。');
    }
    m.delay = integer(body.delay);
    m.due = {};
  }
  const lux_note = evaluate_ambient_and_occupancy(home, key, m, now);
  if (hasValue(lux_note)) {
    notes.push(lux_note);
  }
  if (hasValue(notes)) {
    m.last_explanation = notes.at(-1);
  }
  home.repo.write_model(key, m);
  return m;
}
