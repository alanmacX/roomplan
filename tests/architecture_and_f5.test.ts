import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Repository } from '../backend/data/repository.ts';
import { type Home } from '../backend/domain.ts';
import { compute_comfort_hvac } from '../backend/strategy/climate.ts';
import { trigger_scene, upsert_scene } from '../backend/strategy/scenes.ts';

function walkTs(dir: string): string[] {
  const out: string[] = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkTs(full));
    else if (ent.isFile() && ent.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

function makeHome(): Home {
  const repo = new Repository(':memory:');
  return { repo, mount_origin: repo.mount_origin, _catalog: null, pending_confirms: {} };
}

test('Architecture 5-layer unidirectional import check (0 reverse, 0 skip-layer)', () => {
  const root = join(process.cwd(), 'backend');
  const layerRank: Record<string, number> = {
    api: 0,
    strategy: 1,
    studio: 1,
    control: 2,
    device: 3,
    data: 4,
  };
  const violations: string[] = [];

  for (const file of walkTs(root)) {
    const rel = relative(root, file).replace(/\\/g, '/');
    const parts = rel.split('/');
    if (parts.length < 2) continue;
    const srcLayer = parts[0];
    if (!(srcLayer in layerRank)) continue;

    const text = readFileSync(file, 'utf8');
    const re = /from\s+['"](\.\.\/[^'"]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const imp = m[1];
      const targetLayer = imp.split('/')[1];
      if (!(targetLayer in layerRank) || targetLayer === srcLayer || targetLayer === 'data') {
        continue;
      }
      const sRank = layerRank[srcLayer];
      const tRank = layerRank[targetLayer];
      if (tRank < sRank) {
        violations.push(`REVERSE: ${rel} (${srcLayer}) -> ${imp} (${targetLayer})`);
      } else if (tRank - sRank > 1 && srcLayer !== 'api') {
        violations.push(`SKIP-LAYER: ${rel} (${srcLayer}) -> ${imp} (${targetLayer})`);
      }
    }
  }

  assert.deepEqual(violations, [], `Architecture layering violations found:\n${violations.join('\n')}`);
});

test('F5 dynamic comfort calculation: seasonal bands, humidity compensation, ±1°C hysteresis, ventilation, stale fallback', () => {
  const now = 1_750_000_000;

  // 1. Summer hot & humid (32°C, 75% RH) -> dynamic 26°C cooling with explicit rationale
  const summerHot = compute_comfort_hvac(
    { season: '夏', indoor: 32, outdoor: 34, humidity: 75, updated_ts: now, ttl: 300 },
    { current_power: false, now },
  );
  assert.equal(summerHot.mode, '制冷');
  assert.equal(summerHot.target, 26);
  assert.equal(summerHot.should_power, true);
  assert.ok(summerHot.target >= 24 && summerHot.target <= 28);
  assert.match(summerHot.reason, /室温 32°C.*湿度 75%.*夏季.*26°C/);

  // 2. Summer extreme heat (36°C, outdoor 38°C, 80% RH) -> colder target within [24, 28]
  const summerExtreme = compute_comfort_hvac(
    { season: '夏', indoor: 36, outdoor: 38, humidity: 80, updated_ts: now, ttl: 300 },
    { current_power: false, now },
  );
  assert.equal(summerExtreme.target, 24.5);
  assert.ok(summerExtreme.target >= 24 && summerExtreme.target <= 28);

  // 3. Summer ±1°C hysteresis deadband: indoor 27.5°C vs target 27.5°C holds current state (does not flap)
  const hystOff = compute_comfort_hvac(
    { season: '夏', indoor: 27.5, outdoor: 30, humidity: 50, updated_ts: now, ttl: 300 },
    { current_power: false, now },
  );
  assert.equal(hystOff.hysteresis_hold, true);
  assert.equal(hystOff.should_power, false);
  assert.match(hystOff.reason, /±1°C 滞回/);

  const hystOn = compute_comfort_hvac(
    { season: '夏', indoor: 27.5, outdoor: 30, humidity: 50, updated_ts: now, ttl: 300 },
    { current_power: true, now },
  );
  assert.equal(hystOn.hysteresis_hold, true);
  assert.equal(hystOn.should_power, true);

  // 4. Winter cold (indoor 12°C, outdoor 2°C) -> dynamic heating within [18, 22]
  const winterCold = compute_comfort_hvac(
    { season: '冬', indoor: 12, outdoor: 2, humidity: 45, updated_ts: now, ttl: 300 },
    { current_power: false, now },
  );
  assert.equal(winterCold.mode, '制热');
  assert.equal(winterCold.should_power, true);
  assert.ok(winterCold.target >= 18 && winterCold.target <= 22);
  assert.match(winterCold.reason, /冬季.*制热/);

  // 5. Spring/Autumn comfortable -> power off AC & recommend natural ventilation
  const springMild = compute_comfort_hvac(
    { season: '春', indoor: 22, outdoor: 21, humidity: 55, updated_ts: now, ttl: 300 },
    { current_power: true, now },
  );
  assert.equal(springMild.should_power, false);
  assert.equal(springMild.ventilation_recommended, true);
  assert.match(springMild.reason, /自然通风/);

  // 6. Stale sensor (>300s) -> fallback to safe seasonal baseline
  const stale = compute_comfort_hvac(
    { season: '夏', indoor: 38, outdoor: 39, humidity: 80, updated_ts: now - 600, ttl: 300 },
    { current_power: false, now },
  );
  assert.equal(stale.stale, true);
  assert.equal(stale.target, 26);
  assert.match(stale.reason, /超时/);
});

test('F5 trigger_scene applies dynamic comfort HVAC & rationale on builtin scenes while respecting user customization', (t) => {
  const h = makeHome();
  t.after(() => h.repo.db.close());
  const key = 'apartment';
  const m = h.repo.read_model(key);
  const now = Date.now() / 1000;

  // Builtin home scene in hot summer -> dynamic 26°C + rationale text
  m.climate = { ...m.climate, season: '夏', indoor: 32, outdoor: 34, humidity: 75, updated_ts: now, stale_sim: false };
  const ac = m.plan.items.find((it: any) => it.type === 'ac');
  assert.ok(ac);
  ac.power = false;
  h.repo.write_model(key, m);

  const resHot = trigger_scene(h, key, h.repo.read_model(key), 'home', 'admin', null, false, null, null, true);
  const acHot = h.repo.read_model(key).plan.items.find((it: any) => it.id === ac.id);
  assert.equal(acHot.power, true);
  assert.equal(acHot.mode, '制冷');
  assert.equal(acHot.target, 26);
  assert.match(resHot.explanation, /室温 32°C.*湿度 75%.*26°C/);
  assert.equal(resHot.climate_advice?.target, 26);

  // Builtin home scene in comfortable spring -> turns off AC and suggests natural ventilation
  const mSpring = h.repo.read_model(key);
  mSpring.climate = { ...mSpring.climate, season: '春', indoor: 22, outdoor: 21, humidity: 50, updated_ts: now, stale_sim: false };
  h.repo.write_model(key, mSpring);
  const resSpring = trigger_scene(h, key, h.repo.read_model(key), 'home', 'admin', null, false, null, null, true);
  const acSpring = h.repo.read_model(key).plan.items.find((it: any) => it.id === ac.id);
  assert.equal(acSpring.power, false);
  assert.match(resSpring.explanation, /自然通风/);

  // User-customized scene overrides dynamic HVAC completely
  upsert_scene(
    h,
    key,
    {
      id: 'home',
      name: '回家',
      group_actions: [{ id: 'custom_ac', scope: 'public', role: 'hvac', caps: { power: true, mode: '制冷', target: 23 }, delay_sec: 0 }],
    },
    'admin',
  );
  const resCustom = trigger_scene(h, key, h.repo.read_model(key), 'home', 'admin', null, false, null, null, true);
  const acCustom = h.repo.read_model(key).plan.items.find((it: any) => it.id === ac.id);
  assert.equal(acCustom.power, true);
  assert.equal(acCustom.target, 23);
  assert.equal(resCustom.climate_advice, undefined);
});
