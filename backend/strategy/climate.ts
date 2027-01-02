import { type Row, type Home, hasValue, numeric, integer, round } from '../domain.ts';
import { evaluate_environmental_appliances } from './automation.ts';
import { evaluate_ambient_and_occupancy } from './occupancy.ts';
import { compute_solar_lux, hour_to_tod, missingWeather } from './weather.ts';

export interface ComfortHvacDecision {
  season: string;
  indoor: number;
  outdoor: number;
  humidity: number;
  stale: boolean;
  mode: '制冷' | '制热' | '除湿' | '送风';
  target: number;
  should_power: boolean;
  hysteresis_hold: boolean;
  ventilation_recommended: boolean;
  on_threshold: number | null;
  off_threshold: number | null;
  reason: string;
}

export function comfort_target(season: any, value: any): any {
  let [lo, hi] = { 冬: [18, 22], 夏: [24, 28] }[season] ?? [18, 28];
  return Math.max(lo, Math.min(hi, numeric(value)));
}

function roundHalf(v: number): number {
  return Math.round(v * 2) / 2;
}

export function compute_comfort_hvac(
  clim: Row,
  opts: { sleep?: boolean; current_power?: boolean; now?: number } = {},
): ComfortHvacDecision {
  const now = opts.now ?? Date.now() / 1000;
  const season = String(clim?.season ?? '夏');
  const indoor = round(numeric(clim?.indoor ?? 25.0), 1);
  const outdoor = round(numeric(clim?.outdoor ?? 26.0), 1);
  const humidity = integer(round(numeric(clim?.humidity ?? 55)));
  const sleep = Boolean(opts.sleep);
  const currentPower = Boolean(opts.current_power);
  const updatedTs = clim?.updated_ts != null ? numeric(clim.updated_ts) : now;
  const ttl = numeric(clim?.ttl ?? 300);
  const stale = hasValue(clim?.stale_sim) || (updatedTs > 0 && now - updatedTs > ttl);

  if (stale) {
    const safeTarget = season === '夏' ? 26 : season === '冬' ? 20 : 24;
    const safeMode: '制冷' | '制热' | '送风' = season === '夏' ? '制冷' : season === '冬' ? '制热' : '送风';
    const shouldPower = season === '夏' || season === '冬';
    return {
      season,
      indoor,
      outdoor,
      humidity,
      stale: true,
      mode: safeMode,
      target: safeTarget,
      should_power: shouldPower,
      hysteresis_hold: false,
      ventilation_recommended: !shouldPower,
      on_threshold: null,
      off_threshold: null,
      reason: `传感读数已超时（>${integer(ttl)}s），已回退${season}季安全基准温度 ${safeTarget}°C（${safeMode}）`,
    };
  }

  const evalCooling = (tag: string): ComfortHvacDecision => {
    const raw =
      28.0 -
      Math.max(0, indoor - 26.0) * 0.25 -
      (humidity >= 70 ? 0.5 : 0) -
      (outdoor >= 36 ? 0.5 : 0) +
      (sleep ? 0.5 : 0);
    const target = roundHalf(comfort_target('夏', raw));
    const onAt = round(target + 1.0, 1);
    const offAt = round(target - 1.0, 1);
    if (indoor >= onAt) {
      return {
        season,
        indoor,
        outdoor,
        humidity,
        stale: false,
        mode: '制冷',
        target,
        should_power: true,
        hysteresis_hold: false,
        ventilation_recommended: false,
        on_threshold: onAt,
        off_threshold: offAt,
        reason: `当前室温 ${indoor}°C、室外 ${outdoor}°C、湿度 ${humidity}%，按照${tag}温控策略，设定目标温度 ${target}°C（制冷）`,
      };
    }
    if (indoor <= offAt) {
      return {
        season,
        indoor,
        outdoor,
        humidity,
        stale: false,
        mode: '制冷',
        target,
        should_power: false,
        hysteresis_hold: false,
        ventilation_recommended: false,
        on_threshold: onAt,
        off_threshold: offAt,
        reason: `当前室温 ${indoor}°C 已低于目标 ${target}°C 下限缓冲（${offAt}°C，±1°C 滞回），关闭空调保持节能`,
      };
    }
    return {
      season,
      indoor,
      outdoor,
      humidity,
      stale: false,
      mode: '制冷',
      target,
      should_power: currentPower,
      hysteresis_hold: true,
      ventilation_recommended: false,
      on_threshold: onAt,
      off_threshold: offAt,
      reason: `当前室温 ${indoor}°C 处于目标 ${target}°C 的 ±1°C 滞回缓冲区（${offAt}–${onAt}°C），保持空调当前${currentPower ? '开启' : '关闭'}状态防止频繁启停`,
    };
  };

  const evalHeating = (tag: string): ComfortHvacDecision => {
    const raw =
      19.5 +
      Math.max(0, 18.0 - indoor) * 0.2 +
      (outdoor <= 4 ? 0.5 : 0) -
      (sleep ? 1.0 : 0);
    const target = roundHalf(comfort_target('冬', raw));
    const onAt = round(target - 1.0, 1);
    const offAt = round(target + 1.0, 1);
    if (indoor <= onAt) {
      return {
        season,
        indoor,
        outdoor,
        humidity,
        stale: false,
        mode: '制热',
        target,
        should_power: true,
        hysteresis_hold: false,
        ventilation_recommended: false,
        on_threshold: onAt,
        off_threshold: offAt,
        reason: `当前室温 ${indoor}°C、室外 ${outdoor}°C、湿度 ${humidity}%，按照${tag}温控策略，设定目标温度 ${target}°C（制热）`,
      };
    }
    if (indoor >= offAt) {
      return {
        season,
        indoor,
        outdoor,
        humidity,
        stale: false,
        mode: '制热',
        target,
        should_power: false,
        hysteresis_hold: false,
        ventilation_recommended: false,
        on_threshold: onAt,
        off_threshold: offAt,
        reason: `当前室温 ${indoor}°C 已高于目标 ${target}°C 上限缓冲（${offAt}°C，±1°C 滞回），关闭制热保持节能`,
      };
    }
    return {
      season,
      indoor,
      outdoor,
      humidity,
      stale: false,
      mode: '制热',
      target,
      should_power: currentPower,
      hysteresis_hold: true,
      ventilation_recommended: false,
      on_threshold: onAt,
      off_threshold: offAt,
      reason: `当前室温 ${indoor}°C 处于目标 ${target}°C 的 ±1°C 滞回缓冲区（${onAt}–${offAt}°C），保持空调当前${currentPower ? '开启' : '关闭'}状态防止频繁启停`,
    };
  };

  if (season === '夏') return evalCooling('夏季');
  if (season === '冬') return evalHeating('冬季');

  if (humidity >= 75 && indoor >= 20) {
    return {
      season,
      indoor,
      outdoor,
      humidity,
      stale: false,
      mode: '除湿',
      target: 24,
      should_power: true,
      hysteresis_hold: false,
      ventilation_recommended: false,
      on_threshold: null,
      off_threshold: null,
      reason: `当前为${season}季且湿度偏高（室温 ${indoor}°C、湿度 ${humidity}%），按高湿除湿策略开启除湿（基准 24°C）`,
    };
  }
  if (indoor >= 27.5) return evalCooling(`${season}季偏热`);
  if (indoor <= 17.5) return evalHeating(`${season}季偏冷`);

  return {
    season,
    indoor,
    outdoor,
    humidity,
    stale: false,
    mode: '送风',
    target: 24,
    should_power: false,
    hysteresis_hold: false,
    ventilation_recommended: true,
    on_threshold: null,
    off_threshold: null,
    reason: `当前为${season}季过渡季节（室温 ${indoor}°C、室外 ${outdoor}°C、湿度 ${humidity}%），处于舒适区间，已关闭空调并优先建议自然通风`,
  };
}

export function _is_ac_overridden(m: Row, ac: Row, rid: string, now: number): boolean {
  if (((m.overrides ?? {})[rid] ?? 0) > now) {
    return true;
  }
  return hasValue((m.device_overrides ?? {})[ac.id]);
}

export function sync_live_weather(
  home: Home,
  key: string,
  m: Row,
  city: string = '上海',
  reading: any = null,
): Row {
  // Fetch real outdoor weather & PM2.5, update season/indoor baseline, and dispatch visible automation rules.
  const clim = m.climate;
  const prev_hour = _current_hour(clim);
  const was_live = hasValue(clim.weather_live);
  const w = reading != null ? reading : missingWeather();
  const out_t = numeric(w.outdoor);
  clim.outdoor = out_t;
  clim.outdoor_humidity = w.outdoor_humidity;
  clim.weather = w.weather;
  clim.pm25 = w.pm25;
  clim.weather_city = w.city;
  clim.weather_live = w.live;
  clim.stale_sim = false;
  clim.updated_ts = Date.now() / 1000;
  const month = new Date().getMonth() + 1;
  const fallbackSeason = month >= 3 && month <= 5 ? '春' : '秋';
  clim.season = out_t <= 14.0 ? '冬' : out_t >= 27.0 ? '夏' : fallbackSeason;
  const any_hvac = ((m.plan ?? {}).items ?? []).some(
    (it) => hasValue(it.power) && ['ac', 'floor_heat'].includes(it.type),
  );
  if (!hasValue(was_live) || (!hasValue(any_hvac) && Math.abs(numeric(clim.indoor ?? 25.0) - out_t) > 15.0)) {
    clim.indoor = round(Math.max(15.0, Math.min(29.0, out_t * 0.45 + 13.5)), 1);
    clim.humidity = Math.max(35, Math.min(80, integer(round(numeric(w.outdoor_humidity) * 0.85))));
  }
  let h_now: any = clim.sim_hour;
  if (h_now == null) {
    const dt = new Date();
    h_now = dt.getHours() + dt.getMinutes() / 60.0;
  }
  clim.lux = compute_solar_lux(h_now, w.weather);
  clim.time_of_day = hour_to_tod(h_now);
  const env_note = evaluate_environmental_appliances(home, key, m, prev_hour);
  const lux_note = evaluate_ambient_and_occupancy(home, key, m);
  m.last_explanation =
    env_note || lux_note || `已同步${w.city}实时天气：${w.weather} ${w.outdoor}°C · PM2.5 ${w.pm25}`;
  home.repo.write_model(key, m);
  return w;
}

export function _current_hour(clim: Row): number {
  const sh = clim.sim_hour;
  if (sh != null) {
    try {
      return numeric(sh) % 24.0;
    } catch (error) {}
  }
  const dt = new Date();
  return dt.getHours() + dt.getMinutes() / 60.0;
}
