import type { Row } from '../domain.ts';
export function compute_solar_lux(h: number, weather = '晴') {
  const sunlight = h < 5.5 || h > 19.3 ? 14 : 18 + Math.sin(((h - 5.5) / 13.8) * Math.PI) ** 1.35 * 560;
  const factor: Record<string, number> = {
    晴: 1,
    多云: 0.76,
    阴: 0.52,
    雾: 0.48,
    小雨: 0.42,
    阵雨: 0.4,
    雨: 0.35,
    大雨: 0.28,
    雷阵雨: 0.24,
    雪: 0.6,
  };
  return Math.round(Math.max(10, sunlight * (factor[weather] ?? 0.85)));
}
export function hour_to_tod(h: number) {
  return h < 5.5 || h >= 19.5 ? 'night' : h < 9 ? 'morning' : h < 17 ? 'day' : 'dusk';
}
const labels: Record<number, string> = {
  0: '晴',
  1: '晴',
  2: '多云',
  3: '阴',
  45: '雾',
  48: '雾',
  51: '小雨',
  53: '小雨',
  55: '雨',
  61: '小雨',
  63: '雨',
  65: '大雨',
  71: '雪',
  73: '雪',
  75: '雪',
  80: '阵雨',
  81: '阵雨',
  82: '大雨',
  95: '雷阵雨',
};
let cache: Row | null = null;
export function missingWeather(city = '上海'): Row {
  return {
    city,
    outdoor: 24.5,
    outdoor_humidity: 62,
    weather: '多云',
    pm25: 36,
    live: false,
    updated_ts: Date.now() / 1000,
  };
}
export async function fetchWeather(city = '上海') {
  if (cache && cache.city === city && Date.now() / 1000 - cache.updated_ts < 900) return cache;
  const current = async (host: string, fields: string) => {
    const r = await fetch(
      'https://' + host + '?latitude=31.23&longitude=121.47&timezone=auto&current=' + fields,
      { signal: AbortSignal.timeout(2500) },
    );
    if (!r.ok) throw Error();
    return ((await r.json()) as Row).current;
  };
  const [w, a] = await Promise.allSettled([
    current('api.open-meteo.com/v1/forecast', 'temperature_2m,relative_humidity_2m,weather_code'),
    current('air-quality-api.open-meteo.com/v1/air-quality', 'pm2_5'),
  ]);
  const result = missingWeather(city);
  if (w.status === 'fulfilled' && w.value?.temperature_2m != null) {
    Object.assign(result, {
      outdoor: w.value.temperature_2m,
      outdoor_humidity: w.value.relative_humidity_2m,
      weather: labels[w.value.weather_code] ?? '多云',
      pm25: Math.round(a.status === 'fulfilled' ? (a.value?.pm2_5 ?? 35) : 35),
      live: true,
    });
  }
  cache = result;
  return result;
}
