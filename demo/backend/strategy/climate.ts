import { type Row, type Home, hasValue, numeric, integer, round } from '../domain.ts';
import { evaluate_environmental_appliances } from './automation.ts';
import { evaluate_ambient_and_occupancy } from './occupancy.ts';
import { compute_solar_lux, hour_to_tod, missingWeather } from './weather.ts';

export function comfort_target(season: any, value: any): any {
  let [lo, hi] = { 冬: [18, 22], 夏: [24, 28] }[season] ?? [18, 28];
  return Math.max(lo, Math.min(hi, numeric(value)));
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
