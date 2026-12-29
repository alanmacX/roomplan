import test from 'node:test';
import assert from 'node:assert/strict';
import { Repository } from '../backend/data/repository.ts';
import { type Home, room_for_item } from '../backend/domain.ts';
import { readDeviceCapability, validateDeviceWrite } from '../backend/device/contract.ts';
import { runSandboxScenario } from '../backend/studio/sandbox.ts';
import { compileWorkspace } from '../backend/studio/compiler.ts';
import { studio } from '../backend/studio/service.ts';
import { fromRecord } from '../shared/binding.ts';
import { type NodeBlock } from '../shared/program.ts';

function home(): Home {
  const repo = new Repository(':memory:');
  return { repo, mount_origin: repo.mount_origin, pending_confirms: {}, _catalog: null };
}

function block(type: string, fields: Record<string, any> = {}, args: Record<string, NodeBlock> = {}, next?: NodeBlock): NodeBlock {
  return {
    type,
    id: crypto.randomUUID(),
    fields,
    inputs: Object.fromEntries(Object.entries(args).map(([k, b]) => [k, { block: b }])),
    next: next ? { block: next } : undefined,
  };
}
const num = (NUM: number) => block('math_number', { NUM });
const bool = (v: boolean) => block('logic_boolean', { BOOL: v ? 'TRUE' : 'FALSE' });
const txt = (TEXT: string) => block('text', { TEXT });
const ws = (...blocks: NodeBlock[]) => ({ blocks: { blocks } });

test('Layer 1: device contract enforces readonly sensors, high-risk locks, ranges and readonly_when', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const m = h.repo.read_model('house');
  const sensor = m.plan.items.find((i: any) => i.type === 'sensor');
  const lock = m.plan.items.find((i: any) => i.type === 'lock');
  const lamp = m.plan.items.find((i: any) => i.id === 'living-lamp');
  const ac = m.plan.items.find((i: any) => i.type === 'ac');
  assert.ok(sensor && lock && lamp && ac);

  assert.equal(validateDeviceWrite(h, undefined, 'power', true, true)[0]?.code, 'E_MISSING_DEVICE');
  assert.equal(validateDeviceWrite(h, sensor, 'occupied', true, true)[0]?.code, 'E_SENSOR_READONLY');
  assert.equal(validateDeviceWrite(h, lock, 'locked', false, true)[0]?.code, 'E_HIGH_RISK_TARGET');
  assert.equal(validateDeviceWrite(h, lamp, 'nonexistent_cap', true, true)[0]?.code, 'E_UNKNOWN_CAP');
  assert.equal(validateDeviceWrite(h, lamp, 'level', 500, true)[0]?.code, 'E_VALUE_OUT_OF_RANGE');
  assert.equal(validateDeviceWrite(h, ac, 'mode', '无效模式', true)[0]?.code, 'E_VALUE_OUT_OF_RANGE');

  // readonly_when check (ac target when mode is 送风)
  const rwChecks = validateDeviceWrite(h, ac, 'target', 25, true, { mode: '送风' });
  assert.ok(rwChecks.some((c) => c.code === 'W_READONLY_WHEN' && c.severity === 'warning'));

  // Offline sensor fail-closed semantics
  const offlineSensor = { ...sensor, sim_fault: 'offline' };
  assert.equal(readDeviceCapability(h, m, offlineSensor, 'online'), false);
  assert.equal(readDeviceCapability(h, m, offlineSensor, 'occupied'), false);
  assert.throws(() => readDeviceCapability(h, m, offlineSensor, 'temperature'), /离线/);
});

test('Layer 2: sandbox respects when condition, reports exact diffs & blocked guards, and rolls back', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const m = h.repo.read_model(key);
  const ac = m.plan.items.find((i: any) => i.type === 'ac');
  const bedroomLamp = m.plan.items.find((i: any) => i.type === 'lamp' && i.id.includes('bed'));
  assert.ok(ac && bedroomLamp);

  const acRule = ws(
    block(
      'when',
      {},
      { IF: block('logic_compare', { OP: 'GTE' }, { A: block('climate', { KEY: 'indoor' }), B: num(28) }) },
      block('set_device', { ID: ac.id, CAP: 'power' }, { VALUE: bool(true) }),
    ),
  );

  // Set AC off initially
  m.plan.items.find((i: any) => i.id === ac.id).power = false;
  h.repo.write_model(key, m);

  // Regression test for old debug bug: indoor 22 < 28 MUST NOT execute actions
  const miss = runSandboxScenario(h, key, {}, { workspace: acRule, isScene: false, scenario: { indoor: 22 } });
  assert.equal(miss.ok, true);
  assert.equal(miss.matched, false);
  assert.equal(miss.diffs.length, 0);

  // With forceTrigger: true, actions execute and return exact diff, yet DB rolls back
  const forced = runSandboxScenario(h, key, {}, {
    workspace: acRule,
    isScene: false,
    scenario: { indoor: 22, forceTrigger: true },
  });
  assert.equal(forced.ok, true);
  assert.equal(forced.matched, false);
  assert.equal(forced.forced, true);
  assert.ok(forced.diffs.some((d) => d.deviceId === ac.id && d.capability === 'power' && d.before === false && d.after === true));
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === ac.id).power, false);

  // Match succeeds on indoor 30
  const hit = runSandboxScenario(h, key, {}, { workspace: acRule, isScene: false, scenario: { indoor: 30 } });
  assert.equal(hit.matched, true);
  assert.ok(hit.diffs.some((d) => d.deviceId === ac.id && d.after === true));

  // Guard interceptions: sleep DND, manual_override, pinned, sim_fault
  const curModel = h.repo.read_model(key);
  const masterLamp = curModel.plan.items.find((i: any) => {
    if (i.type !== 'lamp') return false;
    const r = room_for_item(curModel.plan, i);
    return r && (/主卧/.test(r.name) || /卧/.test(r.name) || /bed/.test(r.id));
  });
  const bedRoom = masterLamp ? room_for_item(curModel.plan, masterLamp) : undefined;
  assert.ok(bedRoom && masterLamp);
  const lampRule = ws(
    block('when', {}, { IF: bool(true) }, block('set_device', { ID: masterLamp.id, CAP: 'power' }, { VALUE: bool(true) })),
  );

  const dndRes = runSandboxScenario(h, key, {}, {
    workspace: lampRule,
    isScene: false,
    scenario: { sleepRooms: { [bedRoom.id]: true } },
  });
  assert.ok(dndRes.blocked.some((b) => b.deviceId === masterLamp.id && b.reason === 'sleep_dnd'));

  const manualRes = runSandboxScenario(h, key, {}, {
    workspace: lampRule,
    isScene: false,
    scenario: { manualOverrides: { [masterLamp.id]: { kind: 'manual' } } },
  });
  assert.ok(manualRes.blocked.some((b) => b.deviceId === masterLamp.id && b.reason === 'manual_override'));

  const pinRes = runSandboxScenario(h, key, {}, {
    workspace: lampRule,
    isScene: false,
    scenario: { manualOverrides: { [masterLamp.id]: { kind: 'pinned' } } },
  });
  assert.ok(pinRes.blocked.some((b) => b.deviceId === masterLamp.id && b.reason === 'pinned'));

  const faultRes = runSandboxScenario(h, key, {}, {
    workspace: lampRule,
    isScene: false,
    scenario: { faults: { [masterLamp.id]: 'offline' } },
  });
  assert.ok(faultRes.blocked.some((b) => b.deviceId === masterLamp.id && b.reason === 'sim_fault'));
});

test('Layer 3: compiler catches static errors, cycles, contradictions, oscillation, conflicts, and gates save', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const m = h.repo.read_model(key);
  const sensor = m.plan.items.find((i: any) => i.type === 'sensor');
  const lock = m.plan.items.find((i: any) => i.type === 'lock');
  const ac = m.plan.items.find((i: any) => i.type === 'ac');
  const lamp = m.plan.items.find((i: any) => i.id === 'living-lamp');

  const codes = (graph: any, opts: { kind?: 'automations' | 'scenes'; id?: string; runDynamic?: boolean } = {}) =>
    compileWorkspace(h, key, {}, {
      kind: opts.kind ?? 'automations',
      id: opts.id ?? '__new__',
      workspace: graph,
      runDynamic: opts.runDynamic ?? true,
    }).diagnostics.map((d) => d.code);

  // Sensor write
  assert.ok(codes(ws(block('when', {}, { IF: bool(true) }, block('set_device', { ID: sensor.id, CAP: 'occupied' }, { VALUE: bool(true) })))).includes('E_SENSOR_READONLY'));

  // High risk lock write
  assert.ok(codes(ws(block('when', {}, { IF: bool(true) }, block('set_device', { ID: lock.id, CAP: 'locked' }, { VALUE: bool(false) })))).includes('E_HIGH_RISK_TARGET'));

  // Out of range value
  assert.ok(codes(ws(block('when', {}, { IF: bool(true) }, block('set_device', { ID: lamp.id, CAP: 'level' }, { VALUE: num(999) })))).includes('E_VALUE_OUT_OF_RANGE'));

  // Missing device & room
  assert.ok(codes(ws(block('when', {}, { IF: bool(true) }, block('set_device', { ID: 'ghost-dev', CAP: 'power' }, { VALUE: bool(true) })))).includes('E_MISSING_DEVICE'));
  assert.ok(codes(ws(block('when', {}, { IF: bool(true) }, block('set_room_policy', { ROOM: 'ghost-room', ACTION: 'dnd_on' })))).includes('E_MISSING_ROOM'));

  // Divide by zero
  assert.ok(
    codes(
      ws(
        block(
          'when',
          {},
          { IF: bool(true) },
          block('set_device', { ID: lamp.id, CAP: 'level' }, { VALUE: block('math_arithmetic', { OP: 'DIVIDE' }, { A: num(50), B: num(0) }) }),
        ),
      ),
    ).includes('E_DIVIDE_BY_ZERO'),
  );

  // Infinite loop
  assert.ok(
    codes(ws(block('when', {}, { IF: bool(true) }, block('controls_whileUntil', { MODE: 'WHILE' }, { BOOL: bool(true), DO: block('show', {}, { VALUE: txt('x') }) })))).includes(
      'E_INFINITE_LOOP',
    ),
  );

  // Procedure cycle
  const callB = block('procedures_callnoreturn');
  callB.extraState = { name: 'procB' };
  const callA1 = block('procedures_callnoreturn');
  callA1.extraState = { name: 'procA' };
  const callA2 = block('procedures_callnoreturn');
  callA2.extraState = { name: 'procA' };
  const procA = block('procedures_defnoreturn', { NAME: 'procA' }, { STACK: callB });
  const procB = block('procedures_defnoreturn', { NAME: 'procB' }, { STACK: callA1 });
  assert.ok(codes(ws(procA, procB, block('when', {}, { IF: bool(true) }, callA2))).includes('E_CYCLE'));

  // Scene cycle
  assert.ok(
    codes(ws(block('manual', { NAME: 'Self' }, {}, block('scene', { ID: 'home' }))), { kind: 'scenes', id: 'home' }).includes(
      'E_SCENE_CYCLE',
    ),
  );

  // Contradictory AND conditions
  assert.ok(
    codes(
      ws(
        block(
          'when',
          {},
          { IF: block('logic_operation', { OP: 'AND' }, { A: block('family_state', { KEY: 'someone_home' }), B: block('family_state', { KEY: 'all_away' }) }) },
          block('show', {}, { VALUE: txt('never') }),
        ),
      ),
    ).includes('W_CONTRADICTORY_CONDITION'),
  );
  assert.ok(
    codes(
      ws(
        block(
          'when',
          {},
          {
            IF: block(
              'logic_operation',
              { OP: 'AND' },
              {
                A: block('logic_compare', { OP: 'GTE' }, { A: block('climate', { KEY: 'indoor' }), B: num(28) }),
                B: block('logic_compare', { OP: 'LTE' }, { A: block('climate', { KEY: 'indoor' }), B: num(20) }),
              },
            ),
          },
          block('show', {}, { VALUE: txt('never') }),
        ),
      ),
    ).includes('W_CONTRADICTORY_CONDITION'),
  );

  // Dead trigger is warning (NOT error)
  const deadReport = compileWorkspace(h, key, {}, {
    kind: 'automations',
    id: '__new__',
    workspace: ws(block('when', {}, { IF: bool(false) }, block('show', {}, { VALUE: txt('x') }))),
  });
  assert.equal(deadReport.ok, true);
  assert.ok(deadReport.diagnostics.some((d) => d.code === 'W_DEAD_TRIGGER' && d.severity === 'warning'));

  // Empty group warning
  assert.ok(
    codes(ws(block('when', {}, { IF: bool(true) }, block('set_group', { SCOPE: 'whole_home', ROLE: 'nonexistent_role', CAP: 'power' }, { VALUE: bool(true) })))).includes(
      'W_EMPTY_GROUP',
    ),
  );

  // Takeover warning
  assert.ok(
    codes({ manual_policy: 'takeover', ...ws(block('when', {}, { IF: bool(true) }, block('show', {}, { VALUE: txt('ok') }))) }).includes(
      'W_TAKEOVER_MANUAL',
    ),
  );

  // Oscillation warning against built-in auto_hot_cool (indoor >= 28 -> public hvac power:true)
  const oscBad = ws(
    block(
      'when',
      {},
      { IF: block('logic_compare', { OP: 'LTE' }, { A: block('climate', { KEY: 'indoor' }), B: num(29) }) },
      block('set_device', { ID: ac.id, CAP: 'power' }, { VALUE: bool(false) }),
    ),
  );
  assert.ok(codes(oscBad).includes('W_OSCILLATION'));

  // indoor <= 24 still overlaps with built-in auto_cold_heat (indoor <= 16 -> power:true) on (-∞, 16]
  const oscColdOverlap = ws(
    block(
      'when',
      {},
      { IF: block('logic_compare', { OP: 'LTE' }, { A: block('climate', { KEY: 'indoor' }), B: num(24) }) },
      block('set_device', { ID: ac.id, CAP: 'power' }, { VALUE: bool(false) }),
    ),
  );
  const coldReport = compileWorkspace(h, key, {}, { kind: 'automations', id: '__new__', workspace: oscColdOverlap, runDynamic: false });
  assert.ok(coldReport.diagnostics.some((d) => d.code === 'W_OSCILLATION' && d.relatedRuleId === 'auto_cold_heat'));

  // Safe hysteresis deadband (18 <= indoor <= 26) sits strictly between auto_cold_heat (<= 16) and auto_hot_cool (>= 28)
  const oscGood = ws(
    block(
      'when',
      {},
      {
        IF: block(
          'logic_operation',
          { OP: 'AND' },
          {
            A: block('logic_compare', { OP: 'GTE' }, { A: block('climate', { KEY: 'indoor' }), B: num(18) }),
            B: block('logic_compare', { OP: 'LTE' }, { A: block('climate', { KEY: 'indoor' }), B: num(26) }),
          },
        ),
      },
      block('set_device', { ID: ac.id, CAP: 'power' }, { VALUE: bool(false) }),
    ),
  );
  assert.equal(codes(oscGood).includes('W_OSCILLATION'), false);

  // Pre-save gate blocks error rules (400), allows warning-only rules
  const loaded = studio(h, key, m, { kind: 'automations', id: '__new__', op: 'load' });
  assert.throws(
    () =>
      studio(h, key, m, {
        kind: 'automations',
        id: '__new__',
        op: 'save',
        name: 'BadSensorWrite',
        version: loaded.version,
        workspace: ws(block('when', {}, { IF: bool(true) }, block('set_device', { ID: sensor.id, CAP: 'occupied' }, { VALUE: bool(true) }))),
      }),
    (err: any) => err.status === 400 && /只读物理传感器/.test(err.message),
  );
  const savedWarn = studio(h, key, m, {
    kind: 'automations',
    id: '__new__',
    op: 'save',
    name: 'DeadTriggerOk',
    version: loaded.version,
    workspace: ws(block('when', {}, { IF: bool(false) }, block('show', {}, { VALUE: txt('x') }))),
  });
  assert.ok(savedWarn.saved);

  // Direct trigger conflict between two rules at 22:00 writing opposite living-lamp.power
  const r1Load = studio(h, key, m, { kind: 'automations', id: '__new__', op: 'load' });
  studio(h, key, m, {
    kind: 'automations',
    id: '__new__',
    op: 'save',
    name: 'LampOn22',
    version: r1Load.version,
    workspace: ws(block('when', {}, { IF: block('at_time', { HOUR: 22 }) }, block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }))),
  });
  assert.ok(
    codes(ws(block('when', {}, { IF: block('at_time', { HOUR: 22 }) }, block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(false) })))).includes(
      'W_RULE_CONFLICT',
    ),
  );
});

test('all built-in automations and scenes compile with 0 errors and 0 cross-rule conflicts', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  for (const key of h.repo.list_plan_keys()) {
    for (const rule of h.repo.read_automations(key)) {
      const report = compileWorkspace(h, key, {}, {
        kind: 'automations',
        id: rule.id,
        name: rule.name,
        workspace: fromRecord('automations', rule),
        runDynamic: true,
      });
      assert.equal(report.errorCount, 0, `${key}/automation/${rule.id}: ${JSON.stringify(report.diagnostics)}`);
      const badWarnings = report.diagnostics.filter((d) => ['W_OSCILLATION', 'W_RULE_CONFLICT'].includes(d.code));
      assert.equal(badWarnings.length, 0, `${key}/automation/${rule.id} conflicts: ${JSON.stringify(badWarnings)}`);
    }
    for (const scene of Object.values<any>(h.repo.read_scenes(key))) {
      const report = compileWorkspace(h, key, {}, {
        kind: 'scenes',
        id: scene.id,
        name: scene.name,
        workspace: fromRecord('scenes', scene),
        runDynamic: true,
      });
      assert.equal(report.errorCount, 0, `${key}/scene/${scene.id}: ${JSON.stringify(report.diagnostics)}`);
    }
  }
});
