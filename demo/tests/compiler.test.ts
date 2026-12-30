import test from 'node:test';
import assert from 'node:assert/strict';
import { Repository } from '../backend/data/repository.ts';
import { type Home, room_for_item } from '../backend/domain.ts';
import { readDeviceCapability, readDeviceCapabilitySafe, validateDeviceWrite } from '../backend/device/contract.ts';
import { runSandboxScenario } from '../backend/studio/sandbox.ts';
import { compileWorkspace } from '../backend/studio/compiler.ts';
import { studio, readEnergyConfig, saveEnergyConfig } from '../backend/studio/service.ts';
import { runBindings } from '../backend/studio/binding.ts';
import { advance } from '../backend/studio/runtime.ts';
import { member_event } from '../backend/strategy/household.ts';
import { fromRecord } from '../shared/binding.ts';
import { type NodeBlock } from '../shared/program.ts';
import { update_device, replace_plan } from '../backend/control/assets.ts';
import { project_snapshot } from '../backend/control/projection.ts';
import { submit_guest_request } from '../backend/control/guests.ts';
import { sync_live_weather } from '../backend/strategy/climate.ts';
import { get_types } from '../backend/device/registry.ts';
import { delete_automation, reset_automations } from '../backend/strategy/rule_schema.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
    ).includes('E_CONTRADICTORY_CONDITION'),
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
    ).includes('E_CONTRADICTORY_CONDITION'),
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
  const oscRep = compileWorkspace(h, key, {}, { kind: 'automations', id: '__new__', workspace: oscBad, runDynamic: false });
  assert.equal(oscRep.ok, true, 'W_OSCILLATION should remain a non-blocking warning');
  assert.ok(oscRep.diagnostics.some((d) => d.code === 'W_OSCILLATION' && d.severity === 'warning'));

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
  const directConflictWs = ws(block('when', {}, { IF: block('at_time', { HOUR: 22 }) }, block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(false) })));
  const directConflictRep = compileWorkspace(h, key, {}, { kind: 'automations', id: '__new__', workspace: directConflictWs, runDynamic: false });
  assert.equal(directConflictRep.ok, false, 'E_RULE_CONFLICT must block save');
  assert.ok(directConflictRep.diagnostics.some((d) => d.code === 'E_RULE_CONFLICT' && d.severity === 'error'));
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
      const badWarnings = report.diagnostics.filter((d) => ['W_OSCILLATION', 'E_RULE_CONFLICT'].includes(d.code));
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

test('Compiler v2: recursive nested/parallel/ramp/scene conflict detection, E_CROSS_RULE_CYCLE, W_TARGET_OFFLINE, W_UNPROTECTED_SENSOR_READ', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const m = h.repo.read_model(key);
  const lamp = m.plan.items.find((i: any) => i.id === 'living-lamp');
  const ac = m.plan.items.find((i: any) => i.type === 'ac');
  const sensor = m.plan.items.find((i: any) => i.type === 'sensor');
  assert.ok(lamp && ac && sensor);

  // Nested parallel + ramp_device (level > 0 implies power: true) conflicts with at_time 21:00 power: false
  const ruleOn = {
    id: 'r_ramp_on',
    name: '21点渐变开灯',
    enabled: true,
    builtin: false,
    trigger: { kind: 'program' },
    action_type: 'program',
    actions: [],
    conditions: [],
    programId: 'p1',
    program: ws(
      block(
        'when',
        {},
        { IF: block('at_time', { HOUR: 21 }) },
        block(
          'parallel',
          {},
          {
            A: block('ramp_device', { ID: lamp.id, CAP: 'level' }, { VALUE: num(60), SECONDS: num(10) }),
          },
        ),
      ),
    ),
  };
  h.repo.save_automation(key, ruleOn.id, ruleOn);

  const nestedOffReport = compileWorkspace(h, key, {}, {
    kind: 'automations',
    id: '__new__',
    name: '21点嵌套关灯',
    runDynamic: false,
    workspace: ws(
      block(
        'when',
        {},
        { IF: block('at_time', { HOUR: 21 }) },
        block(
          'controls_if',
          {},
          {
            IF0: block('family_state', { KEY: 'someone_home' }),
            DO0: block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(false) }),
          },
        ),
      ),
    ),
  });
  assert.ok(
    nestedOffReport.diagnostics.some((d) => d.code === 'E_RULE_CONFLICT' && d.severity === 'error' && d.relatedRuleId === ruleOn.id),
    `expected E_RULE_CONFLICT from parallel/ramp vs nested if, got: ${JSON.stringify(nestedOffReport.diagnostics)}`,
  );

  // Scene action expansion in Pass 4: away scene turns off living-lamp, conflicting with rule turning it on at 22:00
  const sceneOnRule = {
    id: 'r_scene_22',
    name: '22点开灯',
    enabled: true,
    builtin: false,
    trigger: { kind: 'program' },
    action_type: 'program',
    actions: [],
    conditions: [],
    programId: 'p_s22',
    program: ws(block('when', {}, { IF: block('at_time', { HOUR: 22 }) }, block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }))),
  };
  h.repo.save_automation(key, sceneOnRule.id, sceneOnRule);
  const callAwayReport = compileWorkspace(h, key, {}, {
    kind: 'automations',
    id: '__new__',
    name: '22点执行离家',
    runDynamic: false,
    workspace: ws(block('when', {}, { IF: block('at_time', { HOUR: 22 }) }, block('scene', { ID: 'away' }))),
  });
  assert.ok(
    callAwayReport.diagnostics.some((d) => d.code === 'E_RULE_CONFLICT' && d.severity === 'error' && d.relatedRuleId === sceneOnRule.id),
    `expected E_RULE_CONFLICT via scene expansion, got: ${JSON.stringify(callAwayReport.diagnostics)}`,
  );

  // Cross-rule feedback cycle via device (A reads lamp.power -> writes ac.power; B reads ac.power -> writes lamp.power)
  const devRuleA = {
    id: 'cyc_dev_a',
    name: '灯开则开空调',
    enabled: true,
    builtin: false,
    trigger: { kind: 'program' },
    action_type: 'program',
    actions: [],
    conditions: [],
    programId: 'pa',
    program: ws(
      block(
        'when',
        {},
        { IF: block('logic_compare', { OP: 'EQ' }, { A: block('read_device', { ID: lamp.id, CAP: 'power' }), B: bool(true) }) },
        block('set_device', { ID: ac.id, CAP: 'power' }, { VALUE: bool(true) }),
      ),
    ),
  };
  h.repo.save_automation(key, devRuleA.id, devRuleA);
  const loaded = studio(h, key, m, { kind: 'automations', id: '__new__', op: 'load' });
  const devCycleWs = ws(
    block(
      'when',
      {},
      { IF: block('logic_compare', { OP: 'EQ' }, { A: block('read_device', { ID: ac.id, CAP: 'power' }), B: bool(true) }) },
      block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }),
    ),
  );
  const devCycleRep = compileWorkspace(h, key, {}, { kind: 'automations', id: '__new__', name: '空调开则开灯', workspace: devCycleWs, runDynamic: false });
  assert.ok(devCycleRep.diagnostics.some((d) => d.code === 'E_CROSS_RULE_CYCLE' && d.severity === 'error'));
  assert.throws(
    () =>
      studio(h, key, m, {
        kind: 'automations',
        id: '__new__',
        op: 'save',
        name: '空调开则开灯',
        version: loaded.version,
        workspace: devCycleWs,
      }),
    (err: any) => err.status === 400 && /循环/.test(err.message),
  );

  // Cross-rule feedback cycle via shared_var
  const varRuleA = {
    id: 'cyc_var_a',
    name: '变量A到B',
    enabled: true,
    builtin: false,
    trigger: { kind: 'program' },
    action_type: 'program',
    actions: [],
    conditions: [],
    programId: 'pva',
    program: ws(
      block(
        'when',
        {},
        { IF: block('logic_compare', { OP: 'EQ' }, { A: block('shared_var_get', { NAME: 'flag_a' }), B: num(1) }) },
        block('shared_var_set', { NAME: 'flag_b' }, { VALUE: num(1) }),
      ),
    ),
  };
  h.repo.save_automation(key, varRuleA.id, varRuleA);
  const varCycleRep = compileWorkspace(h, key, {}, {
    kind: 'automations',
    id: '__new__',
    name: '变量B到A',
    runDynamic: false,
    workspace: ws(
      block(
        'when',
        {},
        { IF: block('logic_compare', { OP: 'EQ' }, { A: block('shared_var_get', { NAME: 'flag_b' }), B: num(1) }) },
        block('shared_var_set', { NAME: 'flag_a' }, { VALUE: num(1) }),
      ),
    ),
  });
  assert.ok(varCycleRep.diagnostics.some((d) => d.code === 'E_CROSS_RULE_CYCLE' && d.severity === 'error'));

  // W_TARGET_OFFLINE & W_UNPROTECTED_SENSOR_READ + Pass 5 strict offline probe W_SENSOR_OFFLINE_UNHANDLED
  const m2 = h.repo.read_model(key);
  m2.plan.items.find((i: any) => i.id === sensor.id).sim_fault = 'offline';
  h.repo.write_model(key, m2);
  const sensorWs = ws(
    block(
      'when',
      {},
      { IF: block('logic_compare', { OP: 'GTE' }, { A: block('read_device', { ID: sensor.id, CAP: 'temperature' }), B: num(26) }) },
      block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }),
    ),
  );
  const sensorRep = compileWorkspace(h, key, {}, {
    kind: 'automations',
    id: '__new__',
    name: '传感器读温',
    workspace: sensorWs,
    runDynamic: true,
  });
  assert.ok(sensorRep.diagnostics.some((d) => d.code === 'W_TARGET_OFFLINE'));
  assert.ok(sensorRep.diagnostics.some((d) => d.code === 'W_UNPROTECTED_SENSOR_READ'));
  assert.ok(sensorRep.diagnostics.some((d) => d.code === 'W_SENSOR_OFFLINE_UNHANDLED'));

  // Adding online check clears W_UNPROTECTED_SENSOR_READ
  const guardedSensorWs = ws(
    block(
      'when',
      {},
      {
        IF: block(
          'logic_operation',
          { OP: 'AND' },
          {
            A: block('logic_compare', { OP: 'EQ' }, { A: block('read_device', { ID: sensor.id, CAP: 'online' }), B: bool(true) }),
            B: block('logic_compare', { OP: 'GTE' }, { A: block('read_device', { ID: sensor.id, CAP: 'temperature' }), B: num(26) }),
          },
        ),
      },
      block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }),
    ),
  );
  const guardedRep = compileWorkspace(h, key, {}, {
    kind: 'automations',
    id: '__new__',
    name: '带在线保护读温',
    workspace: guardedSensorWs,
    runDynamic: false,
  });
  assert.equal(guardedRep.diagnostics.some((d) => d.code === 'W_UNPROTECTED_SENSOR_READ'), false);
});

test('High-pressure arbiter: 20+ concurrent rules arbitrate deterministically with error isolation and circuit breaker', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const m = h.repo.read_model(key);
  const lamp = m.plan.items.find((i: any) => i.id === 'living-lamp');
  assert.ok(lamp);
  lamp.power = false;
  h.repo.write_model(key, m);

  // Disable built-ins so we strictly measure our 22 rules
  for (const r of h.repo.read_automations(key)) {
    h.repo.save_automation(key, r.id, { ...r, enabled: false });
  }

  // 18 whole-home group rules trying to turn lamps OFF (scopeLevel=0)
  for (let i = 0; i < 18; i++) {
    h.repo.save_automation(key, `hp_off_${String(i).padStart(2, '0')}`, {
      id: `hp_off_${String(i).padStart(2, '0')}`,
      name: `全屋关灯_${i}`,
      enabled: true,
      builtin: false,
      trigger: { kind: 'program' },
      action_type: 'program',
      actions: [],
      conditions: [],
      programId: `p_off_${i}`,
      program: ws(block('when', {}, { IF: bool(true) }, block('set_group', { SCOPE: 'whole_home', ROLE: 'lighting', CAP: 'power' }, { VALUE: bool(false) }))),
    });
  }
  // 1 room-scope rule turning living room lamps OFF (scopeLevel=2)
  h.repo.save_automation(key, 'hp_room_off', {
    id: 'hp_room_off',
    name: '客厅群组关灯',
    enabled: true,
    builtin: false,
    trigger: { kind: 'program' },
    action_type: 'program',
    actions: [],
    conditions: [],
    programId: 'p_room_off',
    program: ws(block('when', {}, { IF: bool(true) }, block('set_group', { SCOPE: 'room:living', ROLE: 'lighting', CAP: 'power' }, { VALUE: bool(false) }))),
  });
  // 1 crashing rule (divide by zero) that MUST NOT abort sibling healthy rules
  h.repo.save_automation(key, 'hp_crash', {
    id: 'hp_crash',
    name: '崩溃规则',
    enabled: true,
    builtin: false,
    trigger: { kind: 'program' },
    action_type: 'program',
    actions: [],
    conditions: [],
    programId: 'p_crash',
    program: ws(
      block(
        'when',
        {},
        { IF: bool(true) },
        block('set_device', { ID: lamp.id, CAP: 'level' }, { VALUE: block('math_arithmetic', { OP: 'DIVIDE' }, { A: num(10), B: num(0) }) }),
      ),
    ),
  });
  // 1 builtin single-device rule turning living-lamp OFF (scopeLevel=3, isCustom=false)
  h.repo.save_automation(key, 'hp_builtin_single', {
    id: 'hp_builtin_single',
    name: '默认单灯关',
    enabled: true,
    builtin: true,
    trigger: { kind: 'program' },
    action_type: 'program',
    actions: [],
    conditions: [],
    programId: 'p_builtin_single',
    program: ws(block('when', {}, { IF: bool(true) }, block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(false) }))),
  });
  // 1 custom single-device rule turning living-lamp ON (scopeLevel=3, isCustom=true) -> MUST WIN!
  h.repo.save_automation(key, 'hp_custom_win', {
    id: 'hp_custom_win',
    name: '自定义单灯开',
    enabled: true,
    builtin: false,
    trigger: { kind: 'program' },
    action_type: 'program',
    actions: [],
    conditions: [],
    programId: 'p_custom_win',
    program: ws(block('when', {}, { IF: bool(true) }, block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }))),
  });

  const s: any = { devices: {}, total: {}, sharedVars: {}, bound: {} };
  const t0 = 1_700_000_000_000;
  let writeCount = 0;
  const origWriteModel = h.repo.write_model.bind(h.repo);
  h.repo.write_model = (k: string, model: any) => {
    writeCount++;
    return origWriteModel(k, model);
  };
  try {
    runBindings(h, key, s, t0);
  } finally {
    h.repo.write_model = origWriteModel;
  }
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamp.id).power, true);
  assert.equal(writeCount, 1, 'all 22 rules should commit in a single batch write_model');
  assert.ok(s.bound.hp_crash.retryAt > t0, 'crashing rule should be isolated with backoff retry');

  // Circuit breaker: oscillate living-lamp.power 4 times within 60s via sharedVar toggle
  for (const r of h.repo.read_automations(key)) {
    h.repo.save_automation(key, r.id, { ...r, enabled: false });
  }
  const toggleRule = {
    id: 'osc_rule',
    name: '震荡规则',
    enabled: true,
    builtin: false,
    trigger: { kind: 'program' },
    action_type: 'program',
    actions: [],
    conditions: [],
    programId: 'p_osc',
    program: ws(
      block(
        'when',
        {},
        { IF: block('logic_compare', { OP: 'EQ' }, { A: block('shared_var_get', { NAME: 'sig' }), B: num(1) }) },
        block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }),
      ),
      block(
        'when',
        {},
        { IF: block('logic_compare', { OP: 'EQ' }, { A: block('shared_var_get', { NAME: 'sig' }), B: num(2) }) },
        block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(false) }),
      ),
    ),
  };
  h.repo.save_automation(key, toggleRule.id, toggleRule);

  // Reset breaker history so the oscillation test starts cleanly from 0 flips.
  s.breaker = {};
  // Flip 1 (true -> false), Flip 2 (false -> true), Flip 3 (true -> false), Flip 4 (trips breaker!)
  s.sharedVars = { sig: 2 };
  runBindings(h, key, s, t0 + 1000); // false (flip 1)
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamp.id).power, false);
  s.sharedVars = { sig: 1 };
  runBindings(h, key, s, t0 + 2000); // true (flip 2)
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamp.id).power, true);
  s.sharedVars = { sig: 2 };
  runBindings(h, key, s, t0 + 3000); // false (flip 3)
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamp.id).power, false);
  s.sharedVars = { sig: 1 };
  runBindings(h, key, s, t0 + 4000); // flip 4 -> tripped, stays false!
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamp.id).power, false);
  const notices = h.repo.read_model(key).automationNotices ?? [];
  assert.ok(notices.some((n: any) => /熔断/.test(n.message)), `expected breaker notice, got ${JSON.stringify(notices)}`);

  // During 120s cooldown, flip attempts stay blocked and notice is NOT duplicated
  const noticeCount = notices.length;
  s.sharedVars = { sig: 2 };
  runBindings(h, key, s, t0 + 5000);
  s.sharedVars = { sig: 1 };
  runBindings(h, key, s, t0 + 6000);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamp.id).power, false);
  assert.equal((h.repo.read_model(key).automationNotices ?? []).length, noticeCount);
});

test('Fault resilience: offline sensor degrades gracefully, offline actuator executes partially, offline controllable read fails safe', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const m = h.repo.read_model(key);
  const sensor = m.plan.items.find((i: any) => i.type === 'sensor');
  const lamp = m.plan.items.find((i: any) => i.id === 'living-lamp');
  const ac = m.plan.items.find((i: any) => i.type === 'ac');
  assert.ok(sensor && lamp && ac);

  // Mark sensor offline + AC offline (with cached stale power=true), lamp healthy (power=false)
  sensor.sim_fault = 'offline';
  ac.sim_fault = 'offline';
  ac.power = true;
  lamp.power = false;
  m.climate.indoor = 29;
  h.repo.write_model(key, m);

  // Safe read on offline sensor falls back to home climate baseline instead of throwing
  const sRead = readDeviceCapabilitySafe(h, m, sensor, 'temperature');
  assert.equal(sRead.ok, true);
  assert.equal(sRead.degraded, true);
  assert.equal(sRead.value, 29);

  // Safe read on offline controllable device does NOT return stale power=true
  const acRead = readDeviceCapabilitySafe(h, m, ac, 'power');
  assert.equal(acRead.ok, false);
  assert.equal(acRead.offline, true);
  assert.equal(acRead.value, undefined);
  assert.equal(readDeviceCapability(h, m, ac, 'online'), false);

  // Production advance() degrades sensor read smoothly AND executes healthy lamp while skipping offline AC
  const ruleWs = ws(
    block(
      'when',
      {},
      { IF: block('logic_compare', { OP: 'GTE' }, { A: block('read_device', { ID: sensor.id, CAP: 'temperature' }), B: num(28) }) },
      block(
        'set_device',
        { ID: ac.id, CAP: 'power' },
        { VALUE: bool(false) },
        block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }),
      ),
    ),
  );
  const runState: any = { workspace: ruleWs, vars: {}, edges: {}, trace: [], jobs: [], serial: 0, ruleMeta: { id: 'r_res', name: '容错规则', builtin: false } };
  advance(h, key, h.repo.read_model(key), runState, 1_700_000_010_000);
  const after = h.repo.read_model(key);
  assert.equal(after.plan.items.find((i: any) => i.id === lamp.id).power, true, 'healthy sibling lamp should still run');
  assert.equal(after.plan.items.find((i: any) => i.id === ac.id).power, true, 'offline AC should be skipped');
  assert.ok((after.automationNotices ?? []).some((n: any) => /离线/.test(n.message)));

  // Comparison on offline controllable device evaluates to false (never stale true)
  const staleWs = ws(
    block(
      'when',
      {},
      { IF: block('logic_compare', { OP: 'EQ' }, { A: block('read_device', { ID: ac.id, CAP: 'power' }), B: bool(true) }) },
      block('set_device', { ID: lamp.id, CAP: 'level' }, { VALUE: num(10) }),
    ),
  );
  const staleState: any = { workspace: staleWs, vars: {}, edges: {}, trace: [], jobs: [], serial: 0 };
  advance(h, key, h.repo.read_model(key), staleState, 1_700_000_020_000);
  assert.notEqual(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamp.id).level, 10);
});

test('Single-Owner stage scene: auto_trigger=false and custom when-program prevent native double-trigger in household.ts', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const m = h.repo.read_model(key);
  for (const mb of m.members) {
    mb.presence = 'home';
    mb.sleeping = true;
  }
  m.members[0].sleeping = false;
  m.security = 'disarmed';
  h.repo.write_model(key, m);

  // Case 1: sleep scene auto_trigger = false -> last member sleeping MUST NOT auto-fire native sleep scene
  const sleepScene = h.repo.read_scenes(key).sleep;
  assert.ok(sleepScene);
  h.repo.save_scene(key, 'sleep', { ...sleepScene, auto_trigger: false });
  const res1 = member_event(h, key, h.repo.read_model(key), m.members[0].id, 'sleep', 'admin');
  assert.notEqual(h.repo.read_model(key).security, 'night', 'sleep scene with auto_trigger=false should not run');
  assert.match(res1.explanation, /已关闭自动触发/);

  // Case 2: away scene with custom `when` program -> last member leaving delegates to runBindings (no native trigger_scene)
  const awayScene = h.repo.read_scenes(key).away;
  assert.ok(awayScene);
  h.repo.save_scene(key, 'away', {
    ...awayScene,
    auto_trigger: { enabled: true },
    programId: 'custom_away_prog',
    program: ws(
      block('manual', { NAME: awayScene.name }, {}, block('set_security', { STATE: 'armed' })),
      block('when', {}, { IF: block('family_state', { KEY: 'all_away' }) }),
    ),
  });
  const m2 = h.repo.read_model(key);
  for (const mb of m2.members) {
    mb.presence = 'away';
    mb.sleeping = false;
  }
  m2.members[0].presence = 'home';
  m2.security = 'disarmed';
  h.repo.write_model(key, m2);
  const res2 = member_event(h, key, h.repo.read_model(key), m2.members[0].id, 'leave', 'admin');
  assert.equal(h.repo.read_model(key).security, 'disarmed', 'native away trigger should yield to custom when program');
  assert.match(res2.explanation, /自定义规则接管/);
});

test('Energy config API & energy_state/energy_shed automation blocks compile and run', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const m = h.repo.read_model(key);

  const saved = saveEnergyConfig(h, key, m, {
    threshold: 1800,
    daily_budget: 12,
  });
  assert.equal(saved.config.threshold, 1800);
  assert.equal(saved.config.daily_budget, 12);
  const reread = readEnergyConfig(h, key, h.repo.read_model(key));
  assert.equal(reread.config.daily_budget, 12);
  assert.equal(reread.config.threshold, 1800);
  assert.ok(!('price' in reread.config), 'energy config should only expose limits, not pricing');

  // Invalid bounds rejected
  assert.throws(() => saveEnergyConfig(h, key, m, { threshold: 50 }), /功率上限/);

  // energy_state + energy_shed compile cleanly
  const shedWs = ws(
    block(
      'when',
      {},
      { IF: block('energy_state', { KEY: 'over_threshold' }) },
      block('energy_shed', { MODE: 'eco_hvac' }),
    ),
  );
  const rep = compileWorkspace(h, key, { total: { watts: 2200, over_threshold: true } }, {
    kind: 'automations',
    id: '__new__',
    name: '超功率空调切节能',
    workspace: shedWs,
    runDynamic: false,
  });
  assert.equal(rep.errorCount, 0, JSON.stringify(rep.diagnostics));

  // Runtime execution shifts active cooling AC target up to at least 26°C
  const m2 = h.repo.read_model(key);
  const ac = m2.plan.items.find((i: any) => i.type === 'ac');
  assert.ok(ac);
  ac.power = true;
  ac.mode = '制冷';
  ac.target = 22;
  h.repo.write_model(key, m2);
  const runState: any = {
    workspace: shedWs,
    vars: {},
    edges: {},
    trace: [],
    jobs: [],
    serial: 0,
    total: { watts: 2200, over_threshold: true },
    devices: {},
  };
  advance(h, key, h.repo.read_model(key), runState, 1_700_000_050_000);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === ac.id).target, 26);

  // Settings persistence for LLM config
  h.repo.write_setting('llm_config', { base_url: 'https://api.openai.com/v1', api_key: 'sk-test1234', model: 'gpt-4o-mini', thinking_budget: 2048 });
  const llmCfg = h.repo.read_setting('llm_config');
  assert.equal(llmCfg.model, 'gpt-4o-mini');
  assert.equal(llmCfg.thinking_budget, 2048);
});

test('pure sensors/triggers, observable trigger blocks, telemetry simulation and stage scene compilation', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const types = get_types(h);
  const sensorTypes = [
    'phone_tracker',
    'contact_sensor',
    'bed_sensor',
    'wireless_button',
    'water_leak',
    'smoke_gas',
    'air_sensor',
  ];
  for (const st of sensorTypes) {
    assert.equal(types[st]?.readonly, true, `${st} must be readonly`);
    assert.equal(types[st]?.hide_in_main, true, `${st} must hide in main UI`);
    assert.equal(Object.keys(types[st]?.caps ?? {}).length, 0, `${st} must have empty writable caps`);
    assert.ok(Object.keys(types[st]?.read_caps ?? {}).length >= 3, `${st} must declare read_caps`);
  }

  const m = h.repo.read_model(key);
  const phone = m.plan.items.find((i: any) => i.type === 'phone_tracker');
  const contact = m.plan.items.find((i: any) => i.type === 'contact_sensor');
  const bed = m.plan.items.find((i: any) => i.type === 'bed_sensor');
  const btn = m.plan.items.find((i: any) => i.type === 'wireless_button');
  const leak = m.plan.items.find((i: any) => i.type === 'water_leak');
  const smoke = m.plan.items.find((i: any) => i.type === 'smoke_gas');
  const air = m.plan.items.find((i: any) => i.type === 'air_sensor');
  const lock = m.plan.items.find((i: any) => i.type === 'lock');
  const lamp = m.plan.items.find((i: any) => i.id === 'living-lamp');
  assert.ok(phone && contact && bed && btn && leak && smoke && air && lock && lamp);

  // Readonly enforcement: writing to any pure sensor/trigger returns E_SENSOR_READONLY
  for (const dev of [phone, contact, bed, btn, leak, smoke, air]) {
    assert.equal(validateDeviceWrite(h, dev, 'power', true, true)[0]?.code, 'E_SENSOR_READONLY');
  }

  // Offline degradation: air_sensor degrades temperature/humidity/pm25; others fail gracefully
  const offlineAir = { ...air, sim_fault: 'offline' };
  const airDeg = readDeviceCapabilitySafe(h, m, offlineAir, 'temperature');
  assert.equal(airDeg.ok, true);
  assert.equal(airDeg.degraded, true);
  assert.throws(() => readDeviceCapability(h, m, offlineAir, 'co2_ppm'), /离线/);
  const offlineLeak = { ...leak, sim_fault: 'offline' };
  assert.equal(readDeviceCapabilitySafe(h, m, offlineLeak, 'leak').ok, false);

  // Lock telemetry reads cleanly
  assert.equal(readDeviceCapability(h, m, lock, 'last_unlock_method'), '无');

  // Telemetry simulation updates phone zone & triggers geofence_distance
  update_device(h, key, m, phone.id, { telemetry: { distance_m: 850, moving_toward_home: true } }, 'admin');
  const afterPhone = h.repo.read_model(key).plan.items.find((i: any) => i.id === phone.id);
  assert.equal(afterPhone.zone, '归途');

  const geofenceWs = ws(
    block(
      'when',
      {},
      { IF: block('geofence_distance', { WHO: 'any', OP: 'LTE', METERS: 1500, DIR: 'approaching' }) },
      block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }),
    ),
  );
  const gfHit = runSandboxScenario(h, key, {}, {
    workspace: geofenceWs,
    isScene: false,
    scenario: { telemetry: { [phone.id]: { distance_m: 900, moving_toward_home: true } } },
  });
  assert.equal(gfHit.matched, true);
  const gfMiss = runSandboxScenario(h, key, {}, {
    workspace: geofenceWs,
    isScene: false,
    scenario: { telemetry: { [phone.id]: { distance_m: 2500, moving_toward_home: false } } },
  });
  assert.equal(gfMiss.matched, false);

  // lock_unlock pulse trigger matches member + method
  const unlockWs = ws(
    block(
      'when',
      {},
      { IF: block('lock_unlock', { WHO: 'dad', METHOD: '指纹' }) },
      block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }),
    ),
  );
  const ulHit = runSandboxScenario(h, key, {}, {
    workspace: unlockWs,
    isScene: false,
    scenario: { lockUnlock: { member_id: 'dad', method: '指纹' } },
  });
  assert.equal(ulHit.matched, true);
  const ulMiss = runSandboxScenario(h, key, {}, {
    workspace: unlockWs,
    isScene: false,
    scenario: { lockUnlock: { member_id: 'mom', method: '密码' } },
  });
  assert.equal(ulMiss.matched, false);

  // button_press pulse trigger via update_device trigger_event
  const mFresh = h.repo.read_model(key);
  update_device(h, key, mFresh, btn.id, { trigger_event: { kind: 'button_press', action: '双击' } }, 'admin');
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === btn.id).last_action, '双击');
  const btnWs = ws(
    block(
      'when',
      {},
      { IF: block('button_press', { ID: btn.id, ACTION: '双击' }) },
      block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) }),
    ),
  );
  assert.equal(runSandboxScenario(h, key, {}, { workspace: btnWs, isScene: false }).matched, true);

  // sleep_detect reads bed_sensor state
  const sleepWs = ws(
    block(
      'when',
      {},
      { IF: block('sleep_detect', { WHO: 'any', STATE: 'asleep' }) },
      block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(false) }),
    ),
  );
  assert.equal(
    runSandboxScenario(h, key, {}, {
      workspace: sleepWs,
      isScene: false,
      scenario: { telemetry: { [bed.id]: { in_bed: true, sleep_stage: '深睡' } } },
    }).matched,
    true,
  );
  assert.equal(
    runSandboxScenario(h, key, {}, {
      workspace: sleepWs,
      isScene: false,
      scenario: { telemetry: { [bed.id]: { in_bed: false, sleep_stage: '清醒' } } },
    }).matched,
    false,
  );

  // Built-in stage scenes load grounded observable trigger blocks and compile cleanly on all 4 plans
  for (const planKey of h.repo.list_plan_keys()) {
    const scenes = h.repo.read_scenes(planKey);
    const arrivingWs = fromRecord('scenes', scenes.arriving);
    const homeWs = fromRecord('scenes', scenes.home);
    assert.ok(arrivingWs.blocks?.blocks?.some((b: any) => b.type === 'when' && b.inputs?.IF?.block?.type === 'geofence_distance'));
    assert.ok(homeWs.blocks?.blocks?.some((b: any) => b.type === 'when' && b.inputs?.IF?.block?.type === 'logic_operation'));
    for (const sid of ['arriving', 'home', 'away', 'sleep']) {
      const rep = compileWorkspace(h, planKey, {}, {
        kind: 'scenes',
        id: sid,
        name: scenes[sid].name,
        workspace: fromRecord('scenes', scenes[sid]),
        runDynamic: true,
      });
      assert.equal(rep.errorCount, 0, `${planKey}/${sid}: ${JSON.stringify(rep.diagnostics)}`);
    }
  }
});

test('default builtin automations can be deleted, stay deleted across restart, and restore on reset', () => {
  const dir = mkdtempSync(join(tmpdir(), 'smarthome-del-rule-'));
  const dbPath = join(dir, 'test.sqlite3');
  try {
    const repo1 = new Repository(dbPath);
    const h1: Home = { repo: repo1, mount_origin: repo1.mount_origin, pending_confirms: {}, _catalog: null };
    const before = repo1.read_automations('house');
    const target = before.find((r) => r.builtin);
    assert.ok(target, 'expected at least one builtin automation');
    delete_automation(h1, 'house', target.id, 'admin');
    assert.ok(!repo1.read_automations('house').some((r) => r.id === target.id));
    repo1.db.close();

    // Re-open on same DB: deleted default rule must NOT resurrect
    const repo2 = new Repository(dbPath);
    const h2: Home = { repo: repo2, mount_origin: repo2.mount_origin, pending_confirms: {}, _catalog: null };
    assert.ok(!repo2.read_automations('house').some((r) => r.id === target.id));

    // Reset restores all default rules cleanly
    reset_automations(h2, 'house', 'admin');
    assert.ok(repo2.read_automations('house').some((r) => r.id === target.id));
    repo2.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('audit regressions: guest privacy/auth, replace_plan telemetry, distinct trigger conflicts, WHO=all, telemetry bridge, weather season', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'apartment';

  // 1) Guest projection hides phone_tracker & readonly sensors even inside public entry room
  const guestSnap = project_snapshot(h, key, 'guest');
  assert.ok(!guestSnap.plan.items.some((i: any) => i.type === 'phone_tracker' || i.type === 'contact_sensor'));

  // 2) Guest request rejects lock / camera / readonly sensor actions
  const m = h.repo.read_model(key);
  const phone = m.plan.items.find((i: any) => i.type === 'phone_tracker');
  const bed = m.plan.items.find((i: any) => i.type === 'bed_sensor');
  const lamp = m.plan.items.find((i: any) => i.type === 'lamp');
  assert.ok(phone && bed && lamp);
  assert.throws(
    () =>
      submit_guest_request(h, key, m, {
        summary: '开灯',
        actions: [{ deviceId: phone.id, capability: 'power', value: true }],
      }),
    /不可申请控制/,
  );
  const okReq = submit_guest_request(h, key, m, {
    summary: '客厅开灯',
    actions: [{ deviceId: lamp.id, capability: 'power', value: true }],
  });
  assert.equal(okReq.actions[0].deviceId, lamp.id);

  // 3) replace_plan preserves owner_member and sensor telemetry
  update_device(h, key, m, phone.id, { telemetry: { distance_m: 800, moving_toward_home: true } }, 'admin');
  const mBeforeSave = h.repo.read_model(key);
  replace_plan(h, key, mBeforeSave, { rev: mBeforeSave.rev, plan: structuredClone(mBeforeSave.plan) }, 'admin');
  const phoneAfter = h.repo.read_model(key).plan.items.find((i: any) => i.id === phone.id);
  assert.equal(phoneAfter.owner_member, 'dad');
  assert.equal(phoneAfter.distance_m, 800);
  assert.equal(phoneAfter.zone, '归途');

  // 4) Distinct new trigger blocks do NOT produce false E_RULE_CONFLICT
  const ruleLock = {
    id: 'r_lock_on',
    name: '开锁开灯',
    enabled: true,
    builtin: false,
    trigger: { kind: 'program' },
    action_type: 'program',
    actions: [],
    conditions: [],
    programId: 'p_lock',
    program: ws(
      block('when', {}, { IF: block('lock_unlock', { WHO: 'any', METHOD: 'any' }) }, block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(true) })),
    ),
  };
  h.repo.save_automation(key, ruleLock.id, ruleLock);
  const sleepOffWs = ws(
    block('when', {}, { IF: block('sleep_detect', { WHO: 'any', STATE: 'asleep' }) }, block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(false) })),
  );
  const rep = compileWorkspace(h, key, {}, { kind: 'automations', id: '__new__', workspace: sleepOffWs, runDynamic: false });
  assert.equal(rep.errorCount, 0, JSON.stringify(rep.diagnostics));

  // 5) WHO='all' checks all 4 members in apartment (not just the 2 with trackers)
  const mAll = h.repo.read_model(key);
  for (const it of mAll.plan.items) {
    if (it.type === 'phone_tracker') {
      it.distance_m = 600;
      it.moving_toward_home = false;
      it.zone = '外出';
    }
  }
  h.repo.write_model(key, mAll);
  const allAwayWs = ws(
    block('when', {}, { IF: block('geofence_distance', { WHO: 'all', OP: 'GTE', METERS: 300, DIR: 'leaving' }) }, block('set_device', { ID: lamp.id, CAP: 'power' }, { VALUE: bool(false) })),
  );
  const partialLeave = runSandboxScenario(h, key, {}, { workspace: allAwayWs, isScene: false });
  assert.equal(partialLeave.matched, false, 'grandma and son are still home');

  // 6) bed_sensor wake bridge: 深睡 -> 清醒 -> 离床 sets owner sleeping=false
  const mBed = h.repo.read_model(key);
  update_device(h, key, mBed, bed.id, { telemetry: { in_bed: true, sleep_stage: '深睡' } }, 'admin');
  assert.equal(h.repo.read_model(key).members.find((mb: any) => mb.id === 'dad').sleeping, true);
  update_device(h, key, h.repo.read_model(key), bed.id, { telemetry: { sleep_stage: '清醒' } }, 'admin');
  update_device(h, key, h.repo.read_model(key), bed.id, { telemetry: { in_bed: false } }, 'admin');
  assert.equal(h.repo.read_model(key).members.find((mb: any) => mb.id === 'dad').sleeping, false);

  // 7) sync_live_weather always picks a valid season from ['春','夏','秋','冬']
  const mW = h.repo.read_model(key);
  sync_live_weather(h, key, mW, '上海', {
    outdoor: 20,
    outdoor_humidity: 55,
    weather: '晴',
    pm25: 18,
    city: '上海',
    live: true,
  });
  assert.ok(['春', '夏', '秋', '冬'].includes(mW.climate.season), `invalid season: ${mW.climate.season}`);
});

test('Relative set_group/set_device OP (inc/dec) and new blocks (room_env, count_devices, member_in_room, toggle_group, cooldown)', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const m = h.repo.read_model(key);
  const acs = m.plan.items.filter((i: any) => i.type === 'ac');
  assert.ok(acs.length >= 1, 'fixture must include at least one AC');
  const ac = acs[0];
  ac.power = true;
  ac.target = 25;
  const lamps = m.plan.items.filter((i: any) => i.type === 'lamp');
  assert.ok(lamps.length >= 2);
  lamps[0].power = true;
  lamps[1].power = false;
  h.repo.write_model(key, m);

  // 1) set_group OP='inc' compiles with 0 errors and raises AC target by delta (clamped to domain)
  const incGroupWs = ws(
    block(
      'when',
      {},
      { IF: bool(true) },
      block('set_group', { SCOPE: 'whole_home', ROLE: 'hvac', CAP: 'target', OP: 'inc' }, { VALUE: num(2) }),
    ),
  );
  const repInc = compileWorkspace(h, key, {}, { kind: 'automations', id: '__rel_inc__', workspace: incGroupWs, runDynamic: false });
  assert.equal(repInc.errorCount, 0, JSON.stringify(repInc.diagnostics));
  advance(h, key, h.repo.read_model(key), { workspace: incGroupWs, vars: {}, edges: {}, trace: [], jobs: [], serial: 0 }, 1_700_000_100_000);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === ac.id).target, 27);

  // 2) set_device OP='dec' clamps cleanly to AC minimum
  const decDevWs = ws(
    block(
      'when',
      {},
      { IF: bool(true) },
      block('set_device', { ID: ac.id, CAP: 'target', OP: 'dec' }, { VALUE: num(50) }),
    ),
  );
  const repDec = compileWorkspace(h, key, {}, { kind: 'automations', id: '__rel_dec__', workspace: decDevWs, runDynamic: false });
  assert.equal(repDec.errorCount, 0, JSON.stringify(repDec.diagnostics));
  advance(h, key, h.repo.read_model(key), { workspace: decDevWs, vars: {}, edges: {}, trace: [], jobs: [], serial: 0 }, 1_700_000_101_000);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === ac.id).target, 16);

  // 3) room_env + count_devices + member_in_room compile cleanly and evaluate
  const firstRoom = m.plan.rooms[0];
  const m2 = h.repo.read_model(key);
  m2.members[0].presence = 'home';
  m2.members[0].room_id = firstRoom.id;
  h.repo.write_model(key, m2);

  const condWs = ws(
    block(
      'when',
      {},
      {
        IF: block(
          'logic_operation',
          { OP: 'AND' },
          {
            A: block('logic_compare', { OP: 'GTE' }, { A: block('room_env', { ROOM: firstRoom.id, KEY: 'temp' }), B: num(10) }),
            B: block(
              'logic_operation',
              { OP: 'AND' },
              {
                A: block('logic_compare', { OP: 'GTE' }, { A: block('count_devices', { SCOPE: 'whole_home', ROLE: 'lighting' }), B: num(1) }),
                B: block('member_in_room', { WHO: 'any', ROOM: firstRoom.id }),
              },
            ),
          },
        ),
      },
      block('toggle_group', { SCOPE: 'whole_home', ROLE: 'lighting' }),
    ),
  );
  const repCond = compileWorkspace(h, key, {}, { kind: 'automations', id: '__new_blocks__', workspace: condWs, runDynamic: false });
  assert.equal(repCond.errorCount, 0, JSON.stringify(repCond.diagnostics));
  // toggle_group turns all lighting OFF because at least one lamp is ON
  advance(h, key, h.repo.read_model(key), { workspace: condWs, vars: {}, edges: {}, trace: [], jobs: [], serial: 0 }, 1_700_000_102_000);
  assert.ok(h.repo.read_model(key).plan.items.filter((i: any) => i.type === 'lamp').every((i: any) => !i.power));

  // 4) cooldown executes once and skips within cooldown window
  const cdManual = block(
    'manual',
    { NAME: '防抖测试' },
    {},
    block('cooldown', { SECONDS: 300 }, {}, block('set_device', { ID: lamps[0].id, CAP: 'power', OP: 'set' }, { VALUE: bool(true) })),
  );
  const cdWs = ws(cdManual);
  const cdState: any = { workspace: cdWs, vars: {}, edges: {}, trace: [], jobs: [], serial: 0 };
  advance(h, key, h.repo.read_model(key), cdState, 1_700_000_200_000, cdManual.id);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamps[0].id).power, true);
  // Reset lamp off and fire again 30s later -> skipped by cooldown
  const mOff = h.repo.read_model(key);
  mOff.plan.items.find((i: any) => i.id === lamps[0].id).power = false;
  h.repo.write_model(key, mOff);
  advance(h, key, h.repo.read_model(key), cdState, 1_700_000_230_000, cdManual.id);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamps[0].id).power, false);
  // Fire after cooldown window -> runs again
  advance(h, key, h.repo.read_model(key), cdState, 1_700_000_510_000, cdManual.id);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamps[0].id).power, true);
});

test('on_exit restore restores changed device after restore_delay and skips manual_override devices', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const m = h.repo.read_model(key);
  const ac = m.plan.items.find((i: any) => i.type === 'ac');
  const lamp = m.plan.items.find((i: any) => i.type === 'lamp');
  assert.ok(ac && lamp);
  ac.power = true;
  ac.target = 24;
  lamp.power = false;
  h.repo.write_model(key, m);

  const exitWs: any = {
    ...ws(
      block(
        'when',
        {},
        { IF: block('logic_compare', { OP: 'EQ' }, { A: block('shared_var_get', { NAME: 'hot' }), B: num(1) }) },
        block(
          'set_device',
          { ID: ac.id, CAP: 'target', OP: 'inc' },
          { VALUE: num(2) },
          block('set_device', { ID: lamp.id, CAP: 'power', OP: 'set' }, { VALUE: bool(true) }),
        ),
      ),
    ),
    on_exit: 'restore',
    restore_delay: 60,
  };
  const st: any = { workspace: exitWs, vars: {}, sharedVars: { hot: 1 }, edges: {}, trace: [], jobs: [], serial: 0 };
  advance(h, key, h.repo.read_model(key), st, 1_700_000_000_000);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === ac.id).target, 26);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamp.id).power, true);

  // User manually overrides lamp -> restore must skip lamp, restore AC only
  const mOv = h.repo.read_model(key);
  mOv.device_overrides = { ...(mOv.device_overrides ?? {}), [lamp.id]: { kind: 'manual', ts: 1_700_000_010 } };
  h.repo.write_model(key, mOv);

  // Condition turns false -> not restored yet before 60s delay
  st.sharedVars.hot = 0;
  advance(h, key, h.repo.read_model(key), st, 1_700_000_020_000);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === ac.id).target, 26);

  // After 60s delay -> AC restored to 24, manually overridden lamp stays true
  advance(h, key, h.repo.read_model(key), st, 1_700_000_085_000);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === ac.id).target, 24);
  assert.equal(h.repo.read_model(key).plan.items.find((i: any) => i.id === lamp.id).power, true);
});

test('F3 spatial edit: update_device persists x/y/angle and save_walls persists custom walls with bounds check', async (t) => {
  const { save_walls } = await import('../backend/control/assets.ts');
  const h = home();
  t.after(() => h.repo.db.close());
  const key = 'house';
  const m = h.repo.read_model(key);
  const lamp = m.plan.items.find((i: any) => i.type === 'lamp');
  assert.ok(lamp);

  // Move & rotate device
  update_device(h, key, m, lamp.id, { x: 250, y: 300, angle: -45 }, 'admin');
  const updated = h.repo.read_model(key).plan.items.find((i: any) => i.id === lamp.id);
  assert.equal(updated.x, 250);
  assert.equal(updated.y, 300);
  assert.equal(updated.angle, 315);

  // Save custom wall
  const baseWalls = h.repo.read_model(key).plan.walls ?? [];
  const nextWalls = [...baseWalls, { a: [100, 100], b: [350, 100], custom: true }];
  save_walls(h, key, h.repo.read_model(key), nextWalls, 'admin');
  const savedWalls = h.repo.read_model(key).plan.walls;
  assert.ok(savedWalls.some((w: any) => w.custom && w.a[0] === 100 && w.b[0] === 350));

  // Reject out-of-bounds wall
  assert.throws(() =>
    save_walls(h, key, h.repo.read_model(key), [{ a: [99999, 0], b: [100, 0], custom: true }], 'admin'),
  );
  // Guest cannot save walls
  assert.throws(() =>
    save_walls(h, key, h.repo.read_model(key), nextWalls, 'guest'),
  );
});
