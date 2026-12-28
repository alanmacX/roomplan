import test from 'node:test';
import assert from 'node:assert/strict';
import { Repository } from '../backend/data/repository.ts';
import { studio, studioTick } from '../backend/studio/service.ts';
import { flow } from '../frontend/studio/flow.ts';
import { child, validateProgram } from '../shared/program.ts';
import type { Home } from '../backend/domain.ts';
function setup(t) {
  const repo = new Repository(':memory:');
  t.after(() => repo.db.close());
  const h: Home = { repo, mount_origin: repo.mount_origin, pending_confirms: {}, _catalog: null };
  const key = 'house',
    read = () => repo.read_model(key);
  const call = (op: string, more = {}) =>
    studio(h, key, read(), { kind: 'automations', id: '__new__', op, ...more });
  const data = call('load');
  const f = flow(data, () => {});
  f.load(data.workspace);
  const root = f.roots.value[0];
  function add(parent, key, type, fields = {}) {
    f.insert(type, { parent, key, value: key !== 'next' && key !== 'STACK' });
    const n = key === 'next' ? parent.next.block : child(parent, key);
    Object.assign(n.fields, fields);
    return n;
  }
  function save(last = root) {
    add(add(last, 'next', 'notify'), 'VALUE', 'text', { TEXT: 'ok' });
    const workspace = f.save();
    const { saved } = call('save', { workspace, name: 'test', version: data.version });
    assert.deepEqual(call('load', { id: saved }).workspace, workspace);
    return saved;
  }
  const start = new Date(2034, 0, 2, 12).getTime();
  function tick(sec, hour: number, mutate = (m: any, now: number) => {}) {
    const m = read(),
      now = start + sec * 1000;
    m.climate.sim_hour = hour;
    mutate(m, now);
    repo.write_model(key, m);
    studioTick(h, key, now);
    return (read().automationNotices ?? []).length;
  }
  return { f, root, add, save, tick, call, data, read };
}
test('weekday plus overnight window includes start, excludes end and weekends', (t) => {
  const { add, root, save, tick } = setup(t);
  const and = add(root, 'IF', 'logic_operation', { OP: 'AND' });
  add(and, 'A', 'weekday', { DAY: 'weekdays' });
  add(and, 'B', 'window');
  save();
  assert.deepEqual(
    [21, 22, 23, 1, 6, 23].map((hour, i) => tick(i, hour)),
    [0, 1, 1, 1, 1, 2],
  );
  tick(6, 7);
  assert.equal(tick(5 * 86400, 23), 2);
});
test('held range resets when interrupted and rearms after leaving range', (t) => {
  const { add, root, save, tick } = setup(t);
  const range = add(add(root, 'IF', 'held', { SECONDS: 3 }), 'IF', 'between');
  add(range, 'MIN', 'math_number', { NUM: 8 });
  add(range, 'VALUE', 'clock');
  add(range, 'MAX', 'math_number', { NUM: 10 });
  save();
  assert.deepEqual(
    [8, 9, 7, 10, 10, 10, 10, 11, 9, 9, 9, 9].map((h, i) => tick(i, h)),
    [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2],
  );
});
test('recurring timer skips missed periods and respects cooldown', (t) => {
  const { add, root, save, tick, f } = setup(t);
  add(root, 'IF', 'interval', { SECONDS: 2 });
  f.doc.value.cooldown = 5;
  save();
  assert.deepEqual(
    [0, 2, 4, 6, 8, 99, 100].map((s) => tick(s, 9)),
    [0, 1, 1, 1, 2, 3, 3],
  );
});
test('selected member event filtered by presence and consumed once', (t) => {
  const { add, root, save, tick, read } = setup(t);
  const MEMBER = read().members[0].id;
  add(root, 'IF', 'person_event', { MEMBER, EVENT: 'arrive' });
  const guard = add(root, 'next', 'guard');
  add(guard, 'IF', 'member_state', { MEMBER, STATE: 'awake' });
  save(guard);
  const send = (member_id, sleeping) => (m, at) => {
    Object.assign(m.members[0], { presence: 'home', sleeping });
    m.studioEvents = [{ event: 'arrive', member_id, at }];
  };
  assert.equal(tick(0, 9, send('other', false)), 0);
  assert.equal(tick(1, 9, send(MEMBER, true)), 0);
  assert.equal(tick(2, 9, send(MEMBER, false)), 1);
  assert.equal(tick(3, 9), 1);
});
for (const [policy, count] of [
  ['parallel', 2],
  ['restart', 1],
  ['single', 1],
] as const)
  test(policy + ' during an active wait', (t) => {
    const { add, root, save, tick, f } = setup(t);
    f.doc.value.policy = policy;
    add(add(root, 'IF', 'changed'), 'VALUE', 'clock');
    add(add(root, 'next', 'wait'), 'SECONDS', 'math_number', { NUM: 4 });
    save(root.next!.block!);
    assert.deepEqual(
      [tick(0, 1), tick(1, 2), tick(2, 3), tick(5, 3), tick(6, 3)],
      [0, 0, 0, policy === 'restart' ? 0 : 1, count],
    );
  });
test('wait until resumes only before timeout; malformed edits cannot overwrite', (t) => {
  const { add, root, save, tick, call } = setup(t);
  const change = add(root, 'IF', 'changed_to');
  add(change, 'A', 'clock');
  add(change, 'B', 'math_number', { NUM: 8 });
  const wait = add(root, 'next', 'wait_until', { SECONDS: 3 });
  add(wait, 'IF', 'at_time', { HOUR: 9 });
  const id = save(wait);
  assert.deepEqual(
    [7, 8, 8, 8, 8, 9, 8, 9].map((h, i) => tick(i, h)),
    [0, 0, 0, 0, 0, 0, 0, 1],
  );
  const { workspace, version } = call('load', { id });
  workspace.blocks.blocks[0].next.block.fields.SECONDS = -1;
  assert.throws(() => validateProgram(workspace));
  assert.throws(() => call('save', { id, workspace, version, name: 'test' }));
  assert.equal(call('load', { id }).version, version);
});

test('reuse a parameterized routine across rules with independent names and bindings', (t) => {
  const { add, root, f, save, call, tick, read } = setup(t);
  add(root, 'IF', 'logic_boolean', { BOOL: 'FALSE' });
  f.insert('procedures_defnoreturn');
  const def = f.procedures.value[0];
  const arg = { id: 'param', name: 'message' };
  def.extraState.params = [arg];
  f.doc.value.variables = [arg];
  const note = add(def, 'STACK', 'notify');
  add(note, 'VALUE', 'variables_get', { VAR: { id: 'param' } });
  const id = save();
  const data = call('load');
  const other = flow(data, () => {});
  other.load(data.workspace);
  other.reuse(data.library[0]);
  other.reuse(data.library[0]);
  const [a, b] = other.procedures.value;
  assert.notEqual(a.fields!.NAME, b.fields!.NAME);
  assert.notEqual(a.extraState.params[0].id, b.extraState.params[0].id);
  const start = other.roots.value[0];
  other.insert('window', { parent: start, key: 'IF', value: true });
  other.insert('procedures_callnoreturn', { parent: start, key: 'next' });
  const run = start.next!.block!;
  run.extraState.name = b.fields!.NAME;
  other.insert('text', { parent: run, key: 'ARG0', value: true });
  child(run, 'ARG0')!.fields!.TEXT = 'test copy';
  call('save', { workspace: other.save(), name: 'copy', version: data.version });
  assert.equal(tick(0, 23), 1);
  assert.equal(read().automationNotices[0].message, 'test copy');
  assert.deepEqual(call('load', { id }).workspace, f.save());
});
