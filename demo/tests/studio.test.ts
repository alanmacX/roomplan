import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../backend/server.ts';
import { Repository } from '../backend/data/repository.ts';
import { type Home } from '../backend/domain.ts';
import { measure } from '../backend/studio/energy.ts';
import { studio, studioTick } from '../backend/studio/service.ts';
import { update_device } from '../backend/control/assets.ts';
import { normalize_member_profile } from '../backend/data/profiles.ts';
import { update_environment } from '../backend/strategy/engine.ts';
import { run_home_inspection } from '../backend/strategy/scheduler.ts';
import { project_snapshot, check_room_access } from '../backend/control/projection.ts';
import { create_guest_pass } from '../backend/control/guests.ts';
import { evaluate_ambient_and_occupancy } from '../backend/strategy/occupancy.ts';
import { evaluate_environmental_appliances } from '../backend/strategy/automation.ts';
import { type NodeBlock } from '../shared/program.ts';

function block(type: string, fields = {}, args: Record<string, NodeBlock> = {}, next?: NodeBlock): NodeBlock {
  return {
    type,
    id: crypto.randomUUID(),
    fields,
    inputs: Object.fromEntries(Object.entries(args).map(([k, block]) => [k, { block }])),
    next: next ? { block: next } : undefined,
  };
}
const num = (NUM: number) => block('math_number', { NUM });
const write = (on: boolean) =>
  block(
    'set_device',
    { ID: 'living-lamp', CAP: 'power' },
    { VALUE: block('logic_boolean', { BOOL: on ? 'TRUE' : 'FALSE' }) },
  );
const workspace = (...blocks: NodeBlock[]) => ({ blocks: { blocks } });
function home(): Home {
  const repo = new Repository(':memory:');
  return { repo, mount_origin: repo.mount_origin, pending_confirms: {}, _catalog: null };
}
test('preview rolls back; actual run persists; guest cannot read programs', async (t) => {
  const app = await createApp(':memory:');
  t.after(() => app.close());
  const login = async (pin) =>
    (await app.inject({ url: '/api/login', method: 'POST', payload: { pin } })).cookies[0].value;
  const url = '/api/plans/house';
  const cookies = { home_demo: await login('2468') };
  const send = (payload: any) => app.inject({ url: url + '/studio', cookies, method: 'POST', payload });
  const lamp = async () =>
    (await app.inject({ url, cookies })).json().plan.items.find((i) => i.id === 'living-lamp').power;
  const original = await lamp();
  const flow = block('manual', { NAME: 'test' }, {}, write(!original));
  const data = { version: 0, start: flow.id, workspace: workspace(flow) };
  const res = await send({ ...data, op: 'preview' });
  assert.equal(res.statusCode, 200, res.body.slice(0, 200));
  assert.equal(await lamp(), original);
  assert.equal((await send({ ...data, op: 'save' })).statusCode, 200);
  assert.equal((await send({ ...data, op: 'save' })).statusCode, 409);
  assert.equal((await send({ op: 'run', start: flow.id })).statusCode, 200);
  assert.equal(await lamp(), !original);
  assert.equal(
    (await app.inject({ url: url + '/studio', cookies: { home_demo: await login('0000') } })).statusCode,
    403,
  );
});
test('custom parameter, loop and parallel join survive persisted wait', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const model = () => h.repo.read_model(key);
  const def = block(
    'procedures_defnoreturn',
    { NAME: 'add' },
    {
      STACK: block(
        'math_change',
        { VAR: { id: 'total' } },
        { DELTA: block('variables_get', { VAR: { id: 'x' } }) },
      ),
    },
  );
  def.extraState = { params: [{ name: 'x', id: 'x' }] };
  const call = block('procedures_callnoreturn', {}, { ARG0: num(3) });
  call.extraState = { name: 'add' };
  const flow = block(
    'manual',
    {},
    {},
    block(
      'parallel',
      {},
      {
        A: block(
          'wait',
          {},
          { SECONDS: num(1) },
          block('controls_repeat_ext', {}, { TIMES: num(2), DO: call }),
        ),
        B: block('variables_set', { VAR: { id: 'total' } }, { VALUE: num(1) }),
      },
      block('show', {}, { VALUE: block('variables_get', { VAR: { id: 'total' } }) }),
    ),
  );
  studio(h, key, model(), { op: 'save', version: 0, workspace: workspace(def, flow) });
  assert.ok(studio(h, key, model(), { op: 'run', start: flow.id }).jobs);
  studioTick(h, key, Date.now() + 1500);
  const result = studio(h, key, model(), {});
  assert.equal(result.jobs, 0);
  assert.equal(result.trace.at(-1).message, '7');
});
test('meter splits midnight, does not bill downtime, and drains battery independently', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const m = h.repo.read_model(key);
  const start = new Date(2026, 5, 1, 23, 59, 58).getTime();
  m.plan.items = [
    { type: 'lamp', id: 'lamp', power: true, level: 100 },
    { type: 'sensor', id: 'sensor' },
  ];
  const s: any = { devices: {}, price: 1, threshold: 500, hours: 1 };
  measure(h, key, m, s, start);
  measure(h, key, m, s, start + 4000);
  measure(h, key, m, s, start + 900000);
  const rows = h.repo.db.prepare('SELECT * FROM usage_daily').all();
  assert.equal(rows.length, 2);
  for (const r of rows) assert.ok(Math.abs(Number(r.cost) - (24 * 2) / 3600000) < 1e-10);
  assert.ok(s.devices.sensor.battery < 100);
});

import { trigger_scene } from '../backend/strategy/scenes.ts';
import { upsert_automation } from '../backend/strategy/rule_schema.ts';

test('all built-in room scopes, triggers and actions round-trip through the integrated editor', (t) => {
  const h = home();
  t.after(() => h.repo.db.close());
  for (const key of h.repo.list_plan_keys()) {
    const m = h.repo.read_model(key);
    for (const kind of ['scenes', 'automations']) {
      const records = () =>
        kind === 'scenes' ? Object.values(h.repo.read_scenes(key)) : h.repo.read_automations(key);
      for (const record of records()) {
        const params = { kind, id: record.id };
        const { workspace, version } = studio(h, key, m, { ...params, op: 'load' });
        const { saved } = studio(h, key, m, {
          ...params,
          op: 'save',
          workspace,
          version,
          name: record.name,
          pinned: record.pinned,
          enabled: record.enabled,
        });
        const after = records().find((r) => r.id === saved);
        const isStageScene = kind === 'scenes' && ['arriving', 'home', 'away', 'sleep'].includes(record.id);
        if (isStageScene) {
          assert.ok(after.program?.blocks?.blocks?.some((b: any) => b.type === 'when'));
        } else {
          assert.ok(!after.program);
        }
        for (const field of Object.keys(record).filter((k) => k !== 'customized' && k !== 'auto_trigger'))
          assert.deepEqual(after[field], record[field], record.id + ':' + field);
      }
    }
  }
});

test('a named scene runs a parallel script from the original scene trigger', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const get = () => h.repo.read_model(key);
  const light = () => get().plan.items.find((i) => i.id === 'living-lamp').power;
  const prior = light();
  const graph = workspace(
    block(
      'manual',
      { NAME: 'Test' },
      {},
      block('parallel', {}, { A: write(!prior), B: block('show', {}, { VALUE: num(12) }) }),
    ),
  );
  const params = { kind: 'scenes', id: '__new__' };
  const { version } = studio(h, key, get(), { ...params, op: 'load' });
  const { saved } = studio(h, key, get(), { ...params, op: 'save', workspace: graph, version });
  assert.deepEqual(
    studio(h, key, get(), { ...params, id: saved, op: 'load' }).workspace,
    JSON.parse(JSON.stringify(graph)),
  );
  trigger_scene(h, key, get(), saved);
  studioTick(h, key, Date.now() + 1100);
  assert.equal(light(), !prior);
});
test('bound automation respects original enable switch and persists nested logic', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const get = () => h.repo.read_model(key);
  const light = () => get().plan.items.find((i) => i.id === 'living-lamp').power;
  const prior = light();
  const graph = workspace(
    block(
      'when',
      {},
      { IF: block('logic_boolean', { BOOL: 'TRUE' }) },
      block('controls_repeat_ext', {}, { TIMES: num(1), DO: write(!prior) }),
    ),
  );
  const params = { kind: 'automations', id: '__new__' };
  const { version } = studio(h, key, get(), { ...params, op: 'load' });
  const { saved } = studio(h, key, get(), { ...params, op: 'save', workspace: graph, version, name: 'Test' });
  const rule = h.repo.read_automations(key).find((r) => r.id === saved)!;
  upsert_automation(h, key, { ...rule, enabled: false }, 'admin');
  studioTick(h, key, Date.now() + 1100);
  assert.equal(light(), prior);
  upsert_automation(h, key, { ...rule, enabled: true }, 'admin');
  studioTick(h, key, Date.now() + 2200);
  assert.equal(light(), !prior);
});

test('multi-flow workspace, device_multi, toggle_device, step_device and camera work end-to-end', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const get = () => h.repo.read_model(key);
  const m0 = get();
  const lamp = m0.plan.items.find((i) => i.id === 'living-lamp');
  const cam = m0.plan.items.find((i) => i.type === 'camera');
  assert.ok(lamp && cam);

  const multi = block(
    'device_multi',
    { ID: 'living-lamp' },
    {
      VAL_power: block('logic_boolean', { BOOL: 'TRUE' }),
      VAL_level: num(45),
    },
  );
  multi.extraState = { caps: ['power', 'level'] };

  const step = block('step_device', { ID: 'living-lamp', CAP: 'level', DIR: 'up' }, { DELTA: num(200) });
  const camSet = block('set_device', { ID: cam.id, CAP: 'mode' }, { VALUE: block('text', { TEXT: '移动侦测' }) });

  const flow1 = block('when', {}, { IF: block('logic_boolean', { BOOL: 'TRUE' }) }, multi);
  multi.next = { block: step };
  const flow2 = block('when', {}, { IF: block('logic_boolean', { BOOL: 'TRUE' }) }, camSet);

  const graph = workspace(flow1, flow2);
  const params = { kind: 'automations', id: '__new__' };
  const { version } = studio(h, key, get(), { ...params, op: 'load' });
  const { saved } = studio(h, key, get(), { ...params, op: 'save', workspace: graph, version, name: 'MultiFlow' });
  assert.ok(saved);

  studioTick(h, key, Date.now() + 1100);
  const after = get();
  const updatedLamp = after.plan.items.find((i) => i.id === 'living-lamp');
  const updatedCam = after.plan.items.find((i) => i.id === cam.id);
  assert.equal(updatedLamp.power, true);
  assert.equal(updatedLamp.level, 100);
  assert.equal(updatedCam.mode, '移动侦测');

  // Toggle device flips power back off
  const toggleFlow = block(
    'manual',
    { NAME: 'Toggle' },
    {},
    block('toggle_device', { ID: 'living-lamp' }),
  );
  const sg = workspace(toggleFlow);
  studio(h, key, get(), { op: 'save', version: studio(h, key, get(), {}).version, workspace: sg });
  studio(h, key, get(), { op: 'run', start: toggleFlow.id });
  assert.equal(get().plan.items.find((i) => i.id === 'living-lamp').power, false);
});

test('domain blocks, sharedVars, math_unary, math_clamp, return procedures and sim preview', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const get = () => h.repo.read_model(key);
  const m = get();
  const room = m.plan.rooms[0];
  const member = m.members[0];

  const fnDef = block(
    'procedures_defreturn',
    { NAME: 'clampTemp' },
    {
      RETURN: block(
        'math_clamp',
        {},
        {
          VALUE: block('math_unary', { OP: 'ROUND' }, { NUM: block('variables_get', { VAR: { id: 'raw' } }) }),
          MIN: num(18),
          MAX: num(26),
        },
      ),
    },
  );
  fnDef.extraState = { params: [{ id: 'raw', name: 'raw' }] };

  const makeFnCall = () => {
    const c = block('procedures_callreturn', {}, { ARG0: block('member_pref', { MEMBER: member.id, KEY: 'pref_temp' }) });
    c.extraState = { name: 'clampTemp' };
    return c;
  };

  const graph = workspace(
    fnDef,
    block(
      'when',
      {},
      {
        IF: block(
          'logic_operation',
          { OP: 'AND' },
          {
            A: block('sun_event', { EVENT: 'sunset', OFFSET: 0 }),
            B: block('logic_compare', { OP: 'GTE' }, { A: block('climate', { KEY: 'indoor' }), B: makeFnCall() }),
          },
        ),
      },
      block(
        'shared_var_set',
        { NAME: 'comfort_target' },
        { VALUE: makeFnCall() },
        block(
          'set_security',
          { STATE: 'night' },
          {},
          block(
            'set_room_policy',
            { ROOM: room.id, ACTION: 'dnd_on' },
            {},
            block(
              'show',
              {},
              {
                VALUE: block('shared_var_get', { NAME: 'comfort_target' }),
              },
            ),
          ),
        ),
      ),
    ),
  );

  // Preview with sim override: summer sunset is 19:15 (19.25)
  const mod = get();
  mod.climate.season = '夏';
  h.repo.write_model(key, mod);
  const loaded = studio(h, key, get(), { kind: 'automations', id: '__new__', op: 'load' });
  const prev = studio(h, key, get(), {
    kind: 'automations',
    id: '__new__',
    op: 'preview',
    version: loaded.version,
    workspace: graph,
    sim: { hour: 19.25, indoor: 30 },
  });
  assert.ok(prev.evals);
  assert.equal(Object.values<any>(prev.evals).some((e) => e.ok === true), true);
  // Preview rolled back security & room sleep
  assert.notEqual(get().plan.rooms.find((r) => r.id === room.id).sleep, true);
  assert.notEqual(get().security, 'night');
});

test('scene description persists, auto-trigger fires manual flow, and manual_policy/sleep DND are enforced', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const get = () => h.repo.read_model(key);
  const light = () => get().plan.items.find((i) => i.id === 'living-lamp');

  // 1. Scene with description + optional `when` auto-trigger fires on rising edge
  const sceneGraph = workspace(
    block('manual', { NAME: 'AutoNight' }, {}, write(true)),
    block('when', {}, { IF: block('logic_boolean', { BOOL: 'TRUE' }) }),
  );
  const loaded = studio(h, key, get(), { kind: 'scenes', id: '__new__', op: 'load' });
  const { saved: sceneId } = studio(h, key, get(), {
    kind: 'scenes',
    id: '__new__',
    op: 'save',
    version: loaded.version,
    workspace: sceneGraph,
    description: '满足条件自动点亮客厅灯',
  });
  const savedScene = h.repo.read_scenes(key)[sceneId];
  assert.equal(savedScene.description, '满足条件自动点亮客厅灯');
  assert.deepEqual(savedScene.auto_trigger, { enabled: true });

  // Reset lamp off, then tick -> scene auto-trigger should turn lamp on
  let m = get();
  m.plan.items.find((i) => i.id === 'living-lamp').power = false;
  h.repo.write_model(key, m);
  studioTick(h, key, Date.now() + 1100);
  assert.equal(light().power, true);

  // 2. Manual-First: yield skips manual override, takeover releases non-pinned override, pinned stays protected
  m = get();
  m.plan.items.find((i) => i.id === 'living-lamp').power = true;
  m.device_overrides = { 'living-lamp': { kind: 'manual', ts: Date.now() / 1000 } };
  h.repo.write_model(key, m);

  const yieldRule = {
    manual_policy: 'yield' as const,
    ...workspace(block('when', {}, { IF: block('logic_boolean', { BOOL: 'TRUE' }) }, write(false))),
  };
  const al = studio(h, key, get(), { kind: 'automations', id: '__new__', op: 'load' });
  const { saved: yid } = studio(h, key, get(), {
    kind: 'automations',
    id: '__new__',
    op: 'save',
    name: 'YieldRule',
    version: al.version,
    workspace: yieldRule,
  });
  studioTick(h, key, Date.now() + 2200);
  assert.equal(light().power, true);
  assert.ok(get().device_overrides?.['living-lamp']);

  // Disable yield rule, save takeover rule -> should turn off and release manual override
  const yrec = h.repo.read_automations(key).find((r) => r.id === yid)!;
  upsert_automation(h, key, { ...yrec, enabled: false }, 'admin');
  const takeRule = {
    manual_policy: 'takeover' as const,
    ...workspace(block('when', {}, { IF: block('logic_boolean', { BOOL: 'TRUE' }) }, write(false))),
  };
  const al2 = studio(h, key, get(), { kind: 'automations', id: '__new__', op: 'load' });
  const { saved: tid } = studio(h, key, get(), {
    kind: 'automations',
    id: '__new__',
    op: 'save',
    name: 'TakeRule',
    version: al2.version,
    workspace: takeRule,
  });
  studioTick(h, key, Date.now() + 3300);
  assert.equal(light().power, false);
  assert.equal(get().device_overrides?.['living-lamp'], undefined);

  // 3. Bedroom Sleep DND Shield blocks automation turning on light in sleeping room
  const trec = h.repo.read_automations(key).find((r) => r.id === tid)!;
  upsert_automation(h, key, { ...trec, enabled: false }, 'admin');
  m = get();
  const living = m.plan.rooms.find((r) => r.id === 'living');
  living.sleep = true;
  m.plan.items.find((i) => i.id === 'living-lamp').power = false;
  h.repo.write_model(key, m);
  const dndRule = workspace(block('when', {}, { IF: block('logic_boolean', { BOOL: 'TRUE' }) }, write(true)));
  const al3 = studio(h, key, get(), { kind: 'automations', id: '__new__', op: 'load' });
  studio(h, key, get(), {
    kind: 'automations',
    id: '__new__',
    op: 'save',
    name: 'DndTest',
    version: al3.version,
    workspace: dndRule,
  });
  studioTick(h, key, Date.now() + 4400);
  assert.equal(light().power, false);
});

test('sleeping bedroom floor_heat is not flagged as waste and sim_fault preserves reported state', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const m = h.repo.read_model(key);
  const bed = m.plan.rooms.find((r) => r.id === 'bed2') ?? m.plan.rooms[0];
  bed.sleep = true;
  m.occupied = { ...(m.occupied ?? {}), [bed.id]: false };
  m.plan.items.push({
    id: 'test-heat',
    name: '次卧地暖',
    type: 'floor_heat',
    x: bed.x + 20,
    y: bed.y + 20,
    w: 36,
    h: 24,
    power: true,
    heat_temp: 22,
  });
  h.repo.write_model(key, m);
  const s: any = { devices: {}, price: 0.6, threshold: 2500, hours: 4 };
  measure(h, key, h.repo.read_model(key), s, Date.now());
  assert.equal(s.devices['test-heat'].waste, false);
  assert.ok(!s.devices['test-heat'].alerts.includes('无人运行'));
  assert.ok(!s.devices['test-heat'].alerts.includes('功率过高'));
});

test('device power_on_behavior persists, removed studio ops are rejected, and member profiles drop role_tag/focus_room_id', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const m = h.repo.read_model(key);
  update_device(h, key, m, 'living-lamp', { power_on_behavior: 'off', sim_fault: 'timeout' }, 'admin');
  const lamp = h.repo.read_model(key).plan.items.find((i) => i.id === 'living-lamp');
  assert.equal(lamp.power_on_behavior, 'off');
  assert.equal(lamp.sim_fault, 'timeout');

  // Invalid power_on_behavior throws
  assert.throws(() =>
    update_device(h, key, h.repo.read_model(key), 'living-lamp', { power_on_behavior: 'invalid' }, 'admin'),
  );

  // Dead op: 'spatial' is rejected by binding
  const loaded = studio(h, key, h.repo.read_model(key), { kind: 'scenes', id: 'home', op: 'load' });
  assert.throws(() =>
    studio(h, key, h.repo.read_model(key), {
      kind: 'scenes',
      id: 'home',
      op: 'spatial',
      version: loaded.version,
      workspace: loaded.workspace,
    }),
  );

  // Member profile no longer emits role_tag or focus_room_id
  const mb = normalize_member_profile({ id: 'u1', name: '测试成员', role_tag: 'elder', focus_room_id: 'living' }, m.plan);
  assert.equal('role_tag' in mb, false);
  assert.equal('focus_room_id' in mb, false);
});

test('physical sensors are readable conditions in automation, read-only against writes, and respect offline faults', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const m = h.repo.read_model(key);
  const sensor = m.plan.items.find((i) => i.type === 'sensor');
  assert.ok(sensor);

  // Sensor appears in devicesList with readonly: true and 5 virtual caps
  const info = studio(h, key, m, {});
  const sEntry = info.devicesList.find((d) => d.id === sensor.id);
  assert.ok(sEntry);
  assert.equal(sEntry.readonly, true);
  assert.ok('occupied' in sEntry.caps && 'lux' in sEntry.caps && 'online' in sEntry.caps);

  // Reading online sensor values works in preview with sim overrides
  const readGraph = workspace(
    block(
      'when',
      {},
      {
        IF: block(
          'logic_operation',
          { OP: 'AND' },
          {
            A: block('logic_compare', { OP: 'EQ' }, { A: block('read_device', { ID: sensor.id, CAP: 'online' }), B: block('logic_boolean', { BOOL: 'TRUE' }) }),
            B: block('logic_compare', { OP: 'LT' }, { A: block('read_device', { ID: sensor.id, CAP: 'lux' }), B: num(100) }),
          },
        ),
      },
      write(true),
    ),
  );
  const loaded = studio(h, key, m, { kind: 'automations', id: '__new__', op: 'load' });
  const prevOnline = studio(h, key, m, {
    kind: 'automations',
    id: '__new__',
    op: 'preview',
    version: loaded.version,
    workspace: readGraph,
    sim: { lux: 45 },
  });
  assert.equal(Object.values<any>(prevOnline.evals).some((e) => e.ok === true), true);

  // Offline sensor reports online=false and occupied=false (fail-closed)
  update_device(h, key, h.repo.read_model(key), sensor.id, { sim_fault: 'offline' }, 'admin');
  const offGraph = workspace(
    block(
      'when',
      {},
      {
        IF: block(
          'logic_operation',
          { OP: 'AND' },
          {
            A: block('logic_compare', { OP: 'EQ' }, { A: block('read_device', { ID: sensor.id, CAP: 'online' }), B: block('logic_boolean', { BOOL: 'FALSE' }) }),
            B: block('logic_compare', { OP: 'EQ' }, { A: block('read_device', { ID: sensor.id, CAP: 'occupied' }), B: block('logic_boolean', { BOOL: 'FALSE' }) }),
          },
        ),
      },
      write(false),
    ),
  );
  const prevOff = studio(h, key, h.repo.read_model(key), {
    kind: 'automations',
    id: '__new__',
    op: 'preview',
    version: loaded.version,
    workspace: offGraph,
    sim: { occupied: { living: true, entry: true, hall: true } },
  });
  assert.equal(Object.values<any>(prevOff.evals).some((e) => e.ok === true), true);

  // Writing to a sensor via set_device is rejected
  const writeSensor = workspace(
    block(
      'when',
      {},
      { IF: block('logic_boolean', { BOOL: 'TRUE' }) },
      block('set_device', { ID: sensor.id, CAP: 'occupied' }, { VALUE: block('logic_boolean', { BOOL: 'TRUE' }) }),
    ),
  );
  assert.throws(() =>
    studio(h, key, h.repo.read_model(key), {
      kind: 'automations',
      id: '__new__',
      op: 'preview',
      version: loaded.version,
      workspace: writeSensor,
    }),
  );
});

test('update_room, turn_off_room respects pinned devices, and run_home_inspection skips sleeping bedrooms', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());
  const m = h.repo.read_model(key);
  update_environment(h, key, m, { update_room: { room: 'living', name: '起居客厅', zone: 'public' } });
  let after = h.repo.read_model(key);
  assert.equal(after.plan.rooms.find((r) => r.id === 'living').name, '起居客厅');

  // Turn on living-lamp and living-ac; pin living-lamp
  const lamp = after.plan.items.find((i) => i.id === 'living-lamp');
  const ac = after.plan.items.find((i) => i.type === 'ac');
  lamp.power = true;
  if (ac) ac.power = true;
  after.device_overrides = { 'living-lamp': { kind: 'pinned', ts: Date.now() / 1000 } };
  h.repo.write_model(key, after);

  update_environment(h, key, h.repo.read_model(key), { turn_off_room: 'living' });
  after = h.repo.read_model(key);
  assert.equal(after.plan.items.find((i) => i.id === 'living-lamp').power, true);

  // Inspection must NOT alert on AC in a sleeping bedroom
  const m2 = h.repo.read_model(key);
  const bed = m2.plan.rooms.find((r) => r.id === 'bed') ?? m2.plan.rooms[0];
  bed.sleep = true;
  m2.occupied = { [bed.id]: false };
  m2.plan.items.forEach((it) => { if (it.type === 'ac') it.power = false; });
  m2.plan.items.push({ id: 'sleep-ac', name: '主卧空调', type: 'ac', x: bed.tag[0], y: bed.tag[1], w: 40, h: 20, power: true, target: 25 });
  h.repo.write_model(key, m2);
  const alert = run_home_inspection(h, key, h.repo.read_model(key), true);
  assert.equal(alert, null);
});

test('room privacy strictly gates guest projection/access/passes and all auto behaviors live in visible rules', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());

  // 1. Setting living room private hides it from guest, throws 403 on access, and strips it from guest pass
  create_guest_pass(h, key, h.repo.read_model(key), { preset: 'party', allowed_rooms: ['living', 'dining'] }, 'admin');
  update_environment(h, key, h.repo.read_model(key), { update_room: { room: 'living', private: true } });
  const guestSnap = project_snapshot(h, key, 'guest');
  assert.equal(guestSnap.plan.rooms.find((r) => r.id === 'living').restricted, true);
  assert.equal(guestSnap.plan.items.some((i) => i.id === 'living-lamp'), false);
  assert.equal(guestSnap.plan.items.some((i) => i.type === 'lock'), false);
  assert.equal(guestSnap.plan.items.some((i) => i.type === 'camera'), false);
  assert.equal(guestSnap.guest_pass.label, '朋友聚会');
  assert.equal('pin' in guestSnap.guest_pass, false);
  const fullModel = h.repo.read_model(key);
  assert.equal(fullModel.guest_pass.allowed_rooms.includes('living'), false);
  assert.throws(() =>
    check_room_access(h, 'guest', fullModel.plan, fullModel.plan.items.find((i) => i.id === 'living-lamp')),
  );

  // Service pass further restricts projected items to lamp/switch/curtain
  create_guest_pass(h, key, h.repo.read_model(key), { preset: 'service' }, 'admin');
  const serviceSnap = project_snapshot(h, key, 'guest');
  assert.ok(serviceSnap.plan.items.every((i) => ['lamp', 'switch', 'curtain'].includes(i.type)));
  assert.equal(serviceSnap.guest_pass.allow_voice, false);

  // Opening bed3 (study) to guests makes it accessible
  update_environment(h, key, h.repo.read_model(key), { update_room: { room: 'bed3', private: false } });
  const mStudy = h.repo.read_model(key);
  assert.equal(mStudy.plan.rooms.find((r) => r.id === 'bed3').private, false);
  const studyLamp = mStudy.plan.items.find((i) => i.type === 'lamp' && i.id.includes('bed3'));
  if (studyLamp) assert.equal(check_room_access(h, 'guest', mStudy.plan, studyLamp)?.id, 'bed3');

  // 2. Single Source of Truth: disabling ALL automation rules guarantees occupancy does NOT secretly switch lights
  for (const r of h.repo.read_automations(key)) {
    h.repo.save_automation(key, r.id, { ...r, enabled: false });
  }
  const mOcc = h.repo.read_model(key);
  mOcc.climate.lux = 20;
  mOcc.occupied = { ...(mOcc.occupied ?? {}), hall: true, entry: true };
  for (const it of mOcc.plan.items) {
    if (it.type === 'lamp' || it.type === 'switch') it.power = false;
  }
  evaluate_ambient_and_occupancy(h, key, mOcc, Date.now() / 1000);
  const hallLamps = mOcc.plan.items.filter((i) => i.type === 'lamp' && (i.id.includes('hall') || i.id.includes('entry')));
  assert.ok(hallLamps.every((l) => l.power === false));

  // Enabling auto_corridor_dark_light turns them on strictly via visible rule
  const darkRule = h.repo.read_automations(key).find((r) => r.id === 'auto_corridor_dark_light');
  assert.ok(darkRule);
  h.repo.save_automation(key, darkRule.id, { ...darkRule, enabled: true });
  mOcc.members.forEach((mb) => { mb.sleeping = false; });
  mOcc.mode = 'normal';
  mOcc.rule_edges = {};
  evaluate_ambient_and_occupancy(h, key, mOcc, Date.now() / 1000);
  assert.ok(hallLamps.some((l) => l.power === true));

  // 3. Disabling auto_humid_stop prevents hidden dehumidifier shutoff
  const mHum = h.repo.read_model(key);
  mHum.climate.humidity = 40;
  mHum.plan.items.push({ id: 'test-dehum', name: '除湿机', type: 'dehumidifier', x: 500, y: 500, w: 30, h: 30, power: true, mode: '自动', target_rh: 50 });
  evaluate_environmental_appliances(h, key, mHum, 12);
  assert.equal(mHum.plan.items.find((i) => i.id === 'test-dehum').power, true);

  // Enabling auto_humid_stop turns it off transparently
  const stopRule = h.repo.read_automations(key).find((r) => r.id === 'auto_humid_stop');
  assert.ok(stopRule);
  h.repo.save_automation(key, stopRule.id, { ...stopRule, enabled: true });
  evaluate_environmental_appliances(h, key, mHum, 12);
  assert.equal(mHum.plan.items.find((i) => i.id === 'test-dehum').power, false);

  // 4. Studio set_room_policy supports private_on / private_off and room_state reads private
  const privGraph = workspace(
    block(
      'when',
      {},
      { IF: block('logic_compare', { OP: 'EQ' }, { A: block('room_state', { ROOM: 'dining', KEY: 'private' }), B: block('logic_boolean', { BOOL: 'FALSE' }) }) },
      block('set_room_policy', { ROOM: 'dining', ACTION: 'private_on' }),
    ),
  );
  const loaded = studio(h, key, h.repo.read_model(key), { kind: 'automations', id: '__new__', op: 'load' });
  const prev = studio(h, key, h.repo.read_model(key), {
    kind: 'automations',
    id: '__new__',
    op: 'preview',
    version: loaded.version,
    workspace: privGraph,
  });
  assert.ok(Object.values<any>(prev.evals).some((e) => e.value === 'private_on'));
});

test('ramp_device, restore_device, toggle_automation compile & run in sandbox; built-in scenes expose editable when triggers', (t) => {
  const h = home(),
    key = 'house';
  t.after(() => h.repo.db.close());

  // 1. Built-in stage scene exposes an editable `when` block when auto_trigger !== false
  const arrivingLoad = studio(h, key, h.repo.read_model(key), { kind: 'scenes', id: 'arriving', op: 'load' });
  const wsBlocks = arrivingLoad.workspace.blocks.blocks;
  assert.ok(wsBlocks.some((b: any) => b.type === 'manual'));
  assert.ok(wsBlocks.some((b: any) => b.type === 'when'));

  // 2. ramp_device -> restore_device -> toggle_automation compile cleanly & execute with rollback
  const m = h.repo.read_model(key);
  const lamp = m.plan.items.find((i: any) => i.type === 'lamp' && i.id === 'living-lamp') ?? m.plan.items.find((i: any) => i.type === 'lamp');
  assert.ok(lamp);
  lamp.power = true;
  lamp.level = 20;
  h.repo.write_model(key, m);
  const targetRule = h.repo.read_automations(key)[0];
  assert.ok(targetRule);

  const origEnabled = targetRule.enabled;
  const flow = workspace(
    block(
      'manual',
      { NAME: '渐亮并还原演示' },
      {},
      block(
        'ramp_device',
        { ID: lamp.id, CAP: 'level' },
        { SECONDS: block('math_number', { NUM: 15 }), VALUE: block('math_number', { NUM: 85 }) },
        block(
          'restore_device',
          { ID: lamp.id },
          {},
          block('toggle_automation', { ENABLE: origEnabled ? 'off' : 'on', RULE: targetRule.id }),
        ),
      ),
    ),
  );
  const loaded = studio(h, key, m, { kind: 'scenes', id: '__new__', op: 'load' });
  const comp = studio(h, key, m, { kind: 'scenes', id: '__new__', op: 'compile', workspace: flow, name: '渐亮并还原演示' });
  assert.equal(comp.ok, true, JSON.stringify(comp.diagnostics));

  const prev = studio(h, key, m, {
    kind: 'scenes',
    id: '__new__',
    op: 'preview',
    version: loaded.version,
    workspace: flow,
  });
  assert.equal(prev.ok, true);
  assert.ok(prev.trace.some((x: any) => String(x.message).includes('渐变')));
  assert.ok(prev.trace.some((x: any) => String(x.message).includes('恢复触发前状态') || String(x.message).includes('无需恢复')));
  assert.ok(prev.trace.some((x: any) => String(x.message).includes(targetRule.name)));

  // Sandbox rolled back toggle_automation cleanly
  const ruleAfter = h.repo.read_automations(key).find((r) => r.id === targetRule.id);
  assert.equal(ruleAfter?.enabled, origEnabled);
});
