import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Repository } from '../backend/data/repository.ts';
import { get_types, register_type, delete_type, ensure_defaults } from '../backend/device/registry.ts';
import { evalEnergyFormula, validateEnergyFormula, computeEnergyWatts } from '../shared/energy_formula.ts';
import { measure } from '../backend/studio/energy.ts';
import type { Home } from '../backend/domain.ts';

function makeHome(): { home: Home; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-home-ct-'));
  const repo = new Repository(path.join(dir, 'test.sqlite'));
  const home = { repo, _catalog: null } as unknown as Home;
  return {
    home,
    cleanup: () => {
      try { repo.db.close(); } catch {}
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('evalEnergyFormula computes math safely and rejects injection or invalid syntax', () => {
  const v = evalEnergyFormula('rated * (0.25 + 0.75 * pow(val / 100, 1.5)) * (eco ? 0.5 : 1)', {
    rated: 1000,
    val: 100,
    eco: 1,
  });
  assert.equal(Math.round(v), 500);

  const clampV = evalEnergyFormula('clamp(indoor - val, 0, 10) * 100', { indoor: 28, val: 22 });
  assert.equal(clampV, 600);

  // Security & syntax rejections
  assert.equal(validateEnergyFormula('process.exit(1)').ok, false);
  assert.equal(validateEnergyFormula('(() => 1)()').ok, false);
  assert.equal(validateEnergyFormula('unknown_var + 1').ok, false);
  assert.equal(validateEnergyFormula('rated + ').ok, false);
  assert.equal(validateEnergyFormula('idle + (rated - idle) * (val / 100)').ok, true);
});

test('computeEnergyWatts handles linear, duty_cycle, formula, and low_power_mode multiplier', () => {
  const linear = computeEnergyWatts(
    { rated_w: 100, idle_w: 10, curve_mode: 'linear', low_power_mode: { enabled: true, factor: 0.5 } },
    { rated: 100, idle: 10, val: 50, valMin: 0, valMax: 100, eco: false },
  );
  assert.equal(Math.round(linear), 55);

  const linearEco = computeEnergyWatts(
    { rated_w: 100, idle_w: 10, curve_mode: 'linear', low_power_mode: { enabled: true, factor: 0.5 } },
    { rated: 100, idle: 10, val: 50, valMin: 0, valMax: 100, eco: true },
  );
  assert.equal(Math.round(linearEco), 33);

  const dutyOn = computeEnergyWatts(
    { rated_w: 200, idle_w: 2, curve_mode: 'duty_cycle', duty_period_s: 100, duty_ratio: 0.4 },
    { rated: 200, idle: 2, tSec: 10 },
  );
  const dutyOff = computeEnergyWatts(
    { rated_w: 200, idle_w: 2, curve_mode: 'duty_cycle', duty_period_s: 100, duty_ratio: 0.4 },
    { rated: 200, idle: 2, tSec: 60 },
  );
  assert.equal(dutyOn, 200);
  assert.equal(dutyOff, 2);
});

test('register_type full hybrid schema + energy metering + low_power_mode + delete_type guards', () => {
  const { home, cleanup } = makeHome();
  try {
    const res = register_type(home, {
      code: 'custom_pro_heater',
      name: '专业取暖器',
      device_kind: 'hybrid',
      category: 'hvac',
      automation_roles: ['floor_heat', 'hvac'],
      risk_level: 'high',
      shape3d: 'panel',
      color: '#fb923c',
      w: 62,
      h: 18,
      height3d: 58,
      capabilities: [
        { key: 'power', label: '电源', kind: 'bool', default: false },
        { key: 'mode', label: '模式', kind: 'enum', options: ['舒适', '防冻'] },
        {
          key: 'target',
          label: '目标温度',
          kind: 'range',
          min: 16,
          max: 32,
          step: 0.5,
          unit: '°C',
          default: 24,
          staged_when_off: true,
          readonly_when: { mode: '防冻' },
        },
      ],
      read_capabilities: [
        { key: 'surface_temp', label: '机身温度', kind: 'range', min: 15, max: 90, unit: '°C', default: 42 },
      ],
      energy_profile: {
        supply: 'mains',
        rated_w: 2000,
        idle_w: 5,
        curve_mode: 'formula',
        curve_cap: 'target',
        formula: 'idle + (rated - idle) * (val / 32)',
        low_power_mode: { enabled: true, cap: 'eco_mode', value: true, factor: 0.5 },
      },
    });
    const spec = res.custom_pro_heater;
    assert.equal(spec.custom, true);
    assert.equal(spec.risk_level, 'high');
    assert.equal(spec.shape3d, 'panel');
    assert.deepEqual(spec.automation_roles, ['floor_heat', 'hvac']);
    assert.equal(spec.cap_meta.target.step, 0.5);
    assert.equal(spec.cap_meta.target.staged_when_off, true);
    assert.deepEqual(spec.cap_meta.target.readonly_when, { mode: '防冻' });
    assert.ok(spec.caps.eco_mode, 'low_power_mode should auto-inject eco_mode bool cap');
    assert.deepEqual(spec.read_caps.surface_temp, [15, 90]);
    assert.equal(spec.telemetry_defaults.surface_temp, 42);

    // Confirm invalid formula is rejected
    assert.throws(() => register_type(home, {
      code: 'bad_formula',
      name: '坏公式',
      energy_profile: { rated_w: 100, idle_w: 1, curve_mode: 'formula', formula: 'alert(1)' },
    }));

    // Confirm built-in type cannot be deleted
    assert.throws(() => delete_type(home, 'lamp'));

    // Test energy metering with custom formula + eco_mode multiplier
    const item: any = { id: 'ht1', name: '次卧取暖器', type: 'custom_pro_heater', x: 50, y: 50, w: 62, h: 18, power: true };
    ensure_defaults(item, get_types(home).custom_pro_heater);
    assert.equal(item.surface_temp, 42);
    assert.equal(item.eco_mode, false);

    const m: any = {
      plan: { rooms: [{ id: 'r1', name: '次卧', p: [[0, 0], [200, 0], [200, 200], [0, 200]] }], items: [item] },
      climate: { indoor: 20, outdoor: 10 },
      occupied: { r1: true },
      members: [],
    };
    const s: any = { devices: {} };
    measure(home, 'apartment', m, s, 100000);
    const stdWatts = s.devices.ht1.watts;
    assert.ok(Math.abs(stdWatts - (5 + 1995 * (24 / 32))) < 1, `expected ~1501W, got ${stdWatts}`);

    item.eco_mode = true;
    measure(home, 'apartment', m, s, 105000);
    const ecoWatts = s.devices.ht1.watts;
    assert.ok(Math.abs(ecoWatts - (5 + (stdWatts - 5) * 0.5)) < 1, `expected ~753W in eco mode, got ${ecoWatts}`);

    // Delete unused custom type succeeds
    delete_type(home, 'custom_pro_heater');
    assert.equal(get_types(home).custom_pro_heater, undefined);
  } finally {
    cleanup();
  }
});
