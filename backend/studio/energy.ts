import { type Row, type Home, Problem, room_for_item, hasValue } from '../domain.ts';
import { get_types } from '../control/catalog.ts';
import { computeEnergyWatts } from '../../shared/energy_formula.ts';

// Rated W, standby W, battery Wh. These are simulation defaults, not meter readings.
const defaults: Record<string, number[]> = {
  lamp: [24, 0.3],
  ac: [1500, 2],
  curtain: [45, 0.4],
  camera: [8, 1],
  switch: [1, 0.2],
  sensor: [0.002, 0.001, 5],
  lock: [0.04, 0.01, 16],
  outlet: [100, 0.5],
  purifier: [60, 1],
  dehumidifier: [300, 1],
  humidifier: [35, 0.5],
  floor_heat: [1800, 2],
  fan: [60, 0.5],
  speaker: [20, 1],
  vacuum: [45, 0.4, 65],
};
export function day(t: number) {
  const d = new Date(t);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
function hhmmToMinutes(s: string, fallback: number) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(s ?? ''));
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}
export function isPeakTariff(s: Row, now: number): boolean {
  if (!s.tou_enabled) return true;
  const d = new Date(now);
  const cur = d.getHours() * 60 + d.getMinutes();
  const start = hhmmToMinutes(s.peak_start ?? '08:00', 8 * 60);
  const end = hhmmToMinutes(s.peak_end ?? '22:00', 22 * 60);
  if (start === end) return true;
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}
export function energyConfigView(s: Row) {
  return {
    threshold: Number(s.threshold ?? 2500),
    daily_budget: Number(s.daily_budget ?? 15),
  };
}
export function applyEnergyConfigPatch(s: Row, patch: Row) {
  const checkRange = (val: any, min: number, max: number, label: string) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < min || n > max) throw new Problem(`${label}范围：${min} ~ ${max}`, 400);
    return n;
  };
  if (patch.threshold !== undefined) s.threshold = Math.round(checkRange(patch.threshold, 100, 25000, '功率上限'));
  if (patch.daily_budget !== undefined) s.daily_budget = checkRange(patch.daily_budget, 0.5, 500, '日预算上限');
}
export function measure(home: Home, key: string, m: Row, s: Row, now: number): { modelChanged: boolean } {
  const db = home.repo.db,
    types = get_types(home);
  const peak = isPeakTariff(s, now);
  const unitPrice = peak ? Number(s.price ?? 0.6) : Number(s.valley_price ?? 0.35);
  const threshold = Number(s.threshold ?? 2500);
  const dailyBudget = Number(s.daily_budget ?? 15);
  const longHours = Number(s.hours ?? 4);
  const devices: Row[] = [];
  let modelChanged = false;
  const add = db.prepare(
    'INSERT INTO usage_daily VALUES (?,?,?,?,?,?) ON CONFLICT DO UPDATE SET kwh=kwh+excluded.kwh,cost=cost+excluded.cost',
  );
  for (const item of m.plan.items) {
    const spec = types[item.type];
    if (!spec || (!defaults[item.type] && !spec.energy_profile && !Object.keys(spec.caps ?? {}).length)) continue;
    const isVacuum = item.type === 'vacuum';
    const ep = item.energy_profile ?? spec.energy_profile;
    const [defRated, defIdle, defCap = 0] = defaults[item.type] ?? [10, 0.3];
    const rated = Number(ep?.rated_w ?? defRated);
    const idle = Number(ep?.idle_w ?? defIdle);
    const capacity = ep?.supply === 'battery' ? Number(ep.battery_wh ?? 20) : Number(ep?.supply === 'mains' ? 0 : defCap);
    const room = room_for_item(m.plan, item);
    const prev = Object.hasOwn(s.devices, item.id) ? s.devices[item.id] : null;
    const initialBat = typeof item.battery === 'number' && Number.isFinite(item.battery)
      ? Math.max(0, Math.min(100, item.battery))
      : 100;
    const d: Row = prev?.type === item.type
      ? { ...prev, rated, idle, capacity }
      : { rated, idle, capacity, battery: initialBat, since: now };
    // Only integrate observed intervals. Never bill time while the simulator was stopped.
    let t = now - d.ts <= 10000 ? d.ts : now;
    if (t === now && d.ts !== now) d.since = now;
    while (t < now) {
      const date = new Date(t);
      const end = Math.min(now, date.setHours(24, 0, 0, 0));
      const wh = (d.watts * (end - t)) / 3600000;
      if (isVacuum && d.capacity) {
        if (d.on) {
          d.battery = Math.max(0, d.battery - (wh * 100) / d.capacity);
        } else {
          const chargeWh = (26 * (end - t)) / 3600000;
          d.battery = Math.min(100, d.battery + (chargeWh * 100) / d.capacity);
        }
      } else if (d.capacity) {
        d.battery = Math.max(0, d.battery - (wh * 100) / d.capacity);
      } else if (wh) {
        add.run(key, day(t), item.id, d.room, wh / 1000, (wh * unitPrice) / 1000);
      }
      t = end;
    }
    let on = isVacuum
      ? Boolean(item.power) && item.mode !== '回充'
      : (item.power ?? item.running ?? ['lock', 'sensor'].includes(item.type));
    if (isVacuum && on && d.capacity && d.battery <= 15) {
      item.mode = '回充';
      item.power = false;
      on = false;
      modelChanged = true;
      home.repo.record_event(
        key,
        item.id,
        'ok',
        `${item.name} · 电量不足 ${Math.round(d.battery)}%，自动回充`,
        {
          power: false,
          mode: '回充',
          suction: item.suction,
          target_room: item.target_room ?? 'all',
        },
        'strategy',
      );
    }
    if (!on || !d.on) d.since = now;
    let watts = d.idle;
    if (d.capacity && d.battery <= 0) {
      watts = 0;
    } else if (on) {
      if (ep) {
        const capKey = String(ep.curve_cap ?? '');
        const capDom = capKey && Array.isArray(spec.caps?.[capKey]) ? spec.caps[capKey] : null;
        const val = capKey && Number.isFinite(Number(item[capKey]))
          ? Number(item[capKey])
          : Number(item.level ?? item.target ?? item.heat_temp ?? item.fan_speed ?? 50);
        const valMin = capDom && typeof capDom[0] === 'number' ? Number(capDom[0]) : 0;
        const valMax = capDom && typeof capDom[1] === 'number' ? Number(capDom[1]) : 100;
        const lpm = ep.low_power_mode;
        const ecoActive = Boolean(lpm?.enabled && item[lpm.cap ?? 'eco_mode'] === (lpm.value ?? true));
        const extraVars: Record<string, number> = {};
        for (const [k, v] of Object.entries(item)) {
          if (typeof v === 'number' && Number.isFinite(v)) extraVars[k] = v;
          else if (typeof v === 'boolean') extraVars[k] = v ? 1 : 0;
        }
        watts = computeEnergyWatts(ep, {
          rated,
          idle,
          val,
          valMin,
          valMax,
          indoor: Number(m.climate?.indoor ?? 24),
          outdoor: Number(m.climate?.outdoor ?? 20),
          eco: ecoActive,
          tSec: now / 1000,
          extraVars,
        });
      } else {
        let load = item.level != null ? item.level / 100 : 1;
        if (item.type === 'ac') load = 0.2 + Math.min(0.8, Math.abs(m.climate.indoor - item.target) / 8);
        if (typeof item.fan_speed === 'number') load = item.fan_speed / 5;
        if (isVacuum) {
          load = item.suction === '轻柔' ? 0.65 : item.suction === '强力' ? 1.0 : 0.85;
        }
        if (!Number.isFinite(load)) load = 1;
        watts = d.idle + (d.rated - d.idle) * Math.min(1, Math.max(0, load));
      }
    }
    if (isVacuum && d.capacity) {
      const roundedBat = Math.round(d.battery);
      if (item.battery !== roundedBat) {
        item.battery = roundedBat;
        modelChanged = true;
      }
    }
    const sleepersInRoom =
      !!room &&
      (m.members ?? []).some(
        (mb) => mb.presence === 'home' && mb.sleeping && mb.bedroom_id === room.id,
      );
    const arrivingInRoom =
      !!room &&
      ['ac', 'floor_heat'].includes(item.type) &&
      (m.members ?? []).some((mb) => mb.presence === 'arriving' && mb.bedroom_id === room.id);
    const vacant = !!room && !hasValue(m.occupied[room.id]) && !room.sleep && !sleepersInRoom && !arrivingInRoom;
    const waste = on && vacant && ['ac', 'lamp', 'fan', 'floor_heat', 'purifier'].includes(item.type);
    const alerts: string[] = [];
    if (waste) alerts.push('无人运行');
    if (on && now - d.since >= longHours * 3600000) alerts.push('长时间运行');
    if (d.capacity && d.battery <= 20) alerts.push('低电量');
    if (!d.capacity && watts >= threshold) alerts.push('功率过高');
    if (alerts.length && alerts.join() !== d.alerts?.join())
      home.repo.record_event(key, item.id, 'ok', item.name + ' · ' + alerts.join(' · '), null, 'strategy');
    devices.push(
      Object.assign(d, {
        name: item.name,
        id: item.id,
        type: item.type,
        room: room?.id ?? '',
        roomName: room?.name ?? '—',
        watts,
        on,
        alerts,
        ts: now,
        waste,
      }),
    );
  }
  s.devices = Object.fromEntries(devices.map((d) => [d.id, d]));
  const totals = db
    .prepare(
      'SELECT device,sum(kwh) kwh,sum(cost) cost FROM usage_daily WHERE plan=? AND day=? GROUP BY device',
    )
    .all(key, day(now));
  const byId = new Map(totals.map((x) => [x.device, x]));
  for (const d of devices)
    Object.assign(d, { kwh: byId.get(d.id)?.kwh ?? 0, cost: byId.get(d.id)?.cost ?? 0 });
  const totalWatts = devices.reduce((a, d) => a + (d.capacity ? 0 : d.watts), 0);
  const totalKwh = totals.reduce((a, d) => a + Number(d.kwh), 0);
  const totalCost = totals.reduce((a, d) => a + Number(d.cost), 0);
  s.total = {
    watts: totalWatts,
    kwh: totalKwh,
    cost: totalCost,
    unit_price: unitPrice,
    peak_tariff: peak,
    threshold,
    daily_budget: dailyBudget,
    budget_pct: Math.round((totalKwh / Math.max(0.1, dailyBudget)) * 1000) / 10,
    over_threshold: totalWatts >= threshold,
    over_budget: totalKwh >= dailyBudget,
    has_waste: devices.some((d) => d.waste),
    any_low_battery: devices.some((d) => d.capacity && d.battery <= 20),
  };
  return { modelChanged };
}
export function history(home: Home, key: string) {
  return home.repo.db
    .prepare(
      "SELECT day,device,room,kwh,cost FROM usage_daily WHERE plan=? AND day>=date('now','localtime','-1 year') ORDER BY day",
    )
    .all(key);
}
