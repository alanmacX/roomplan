import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/server.ts';
import { schema } from '../shared/contracts.ts';

function moveBlock<T>(items: T[], from: number, to: number) {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length || to === from) return false;
  items.splice(to, 0, items.splice(from, 1)[0]);
  return true;
}

test('ordered branches survive a restart; rejected edits do not overwrite the rule', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'automation-'));
  const db = join(dir, 'home.sqlite3');
  let app = await createApp(db);
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function login() {
    const res = await app.inject({ method: 'POST', url: '/api/login', payload: { pin: '2468' } });
    assert.equal(res.statusCode, 200);
    return { home_demo: res.cookies[0].value };
  }
  let cookies = await login();
  const url = '/api/plans/house';
  const conditions = [{ kind: 'someone_home' }, { kind: 'time_window', value: 'day' }];
  moveBlock(conditions, 1, 0);
  const rule = {
    id: 'persist',
    name: '测试规则',
    trigger: { kind: 'time', hour: 8.5 },
    action_type: 'device',
    device_id: 'living-lamp',
    conditions,
    condition_logic: 'any',
    actions: [{ capability: 'power', value: true }],
    else_actions: [{ capability: 'power', value: false }],
  };
  const save = (payload: object) =>
    app.inject({ method: 'POST', url: url + '/automations', cookies, payload });
  const res = await save(rule);
  assert.equal(res.statusCode, 200, res.body.slice(0, 160));
  assert.equal(
    (await save({ ...rule, conditions: Array(schema.max_conditions + 1).fill(conditions[0]) })).statusCode,
    400,
  );
  await app.close();
  app = await createApp(db);
  assert.equal((await app.inject({ url, cookies })).statusCode, 401);
  cookies = await login();
  const snap = (await app.inject({ url, cookies })).json();
  assert.deepEqual(snap.rule_schema, schema);
  const saved = snap.automations.find((r: { id: string }) => r.id === rule.id);
  assert.deepEqual(
    saved.conditions.map((c: { kind: string }) => c.kind),
    ['time_window', 'someone_home'],
  );
  assert.equal(saved.condition_logic, 'any');
  assert.deepEqual(saved.else_actions, rule.else_actions);
  assert.deepEqual(saved.actions, rule.actions);
});
