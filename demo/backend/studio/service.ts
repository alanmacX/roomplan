import { room_for_item, type Home, type Row, Problem } from '../domain.ts';
import { indexWorkspace } from '../../shared/program.ts';
import { get_types } from '../device/registry.ts';
import { measure, history } from './energy.ts';
import { binding, runBindings } from './binding.ts';
import { advance } from './runtime.ts';

function read(home: Home, key: string): Row {
  const row = home.repo.db.prepare('SELECT state FROM studio WHERE plan=?').get(key);
  return row
    ? JSON.parse(String(row.state))
    : {
        devices: {},
        price: 0.6,
        threshold: 2500,
        hours: 4,
        workspace: {},
        version: 0,
        vars: {},
        sharedVars: {},
        edges: {},
        jobs: [],
        trace: [],
        serial: 0,
      };
}
export function readAlerts(home: Home, key: string) {
  const row = home.repo.db
    .prepare("SELECT json_extract(state,'$.alerts') alerts FROM studio WHERE plan=?")
    .get(key);
  return row?.alerts ? JSON.parse(String(row.alerts)) : [];
}
function write(home: Home, key: string, s: Row) {
  const alerts = Object.values<Row>(s.devices)
    .filter((d) => d.alerts.length)
    .map((d) => d.name + ' · ' + d.alerts.join(' · '));
  if (JSON.stringify(alerts) !== JSON.stringify(s.alerts ?? [])) home.repo.revisions[key]++;
  s.alerts = alerts;
  home.repo.db.prepare('INSERT OR REPLACE INTO studio VALUES (?,?)').run(key, JSON.stringify(s));
}
export function studioTick(home: Home, key: string, now: number) {
  const s = read(home, key);
  if (now - s.ts < (s.active || s.enabled || s.jobs.length ? 300 : 4000)) return;
  const m = home.repo.read_model(key);
  measure(home, key, m, s, now);
  s.ts = now;
  if (s.active) runBindings(home, key, s, now);
  if (s.enabled || s.jobs.length) {
    const revision = home.repo.revisions[key];
    home.repo.db.exec('SAVEPOINT program');
    try {
      advance(home, key, s.active ? home.repo.read_model(key) : m, s, now, s.enabled ? '' : '-');
    } catch (e: any) {
      home.repo.db.exec('ROLLBACK TO program');
      home.repo.revisions[key] = revision;
      s.jobs = [];
      s.enabled = false;
      let error;
      try {
        error = JSON.parse(e.message);
      } catch {
        error = { message: e.message };
      }
      s.trace.push({ id: error.id, time: now, message: '⚠ ' + error.message });
    } finally {
      home.repo.db.exec('RELEASE program');
    }
  }
  write(home, key, s);
}
export function studio(home: Home, key: string, m: Row, body: Row): Row {
  const now = Date.now();
  const s = read(home, key);
  if (body.kind && body.op !== 'load') {
    if (!s.ts) {
      measure(home, key, m, s, now);
      s.ts = now;
      write(home, key, s);
    }
    return binding(home, key, s, body);
  }
  measure(home, key, m, s, now);
  if (body.op === 'save' || body.op === 'preview') {
    if (body.version !== s.version) throw new Problem('版本已更新', 409);
    try {
      if (!body.workspace || JSON.stringify(body.workspace).length > 256000) throw Error('工作区过大');
      indexWorkspace(body.workspace);
    } catch (e: any) {
      throw new Problem(e.message);
    }
    Object.assign(s, {
      workspace: body.workspace,
      version: s.version + 1,
      edges: {},
      vars: {},
      trace: [],
      jobs: [],
      enabled: body.enabled === true,
    });
  }
  if (body.op === 'stop') {
    s.enabled = false;
    s.jobs = [];
    s.version++;
  }
  if (body.op === 'run' || body.op === 'preview') {
    if (body.start && !s.workspace.blocks?.blocks.some((b) => b.id === body.start && b.type === 'manual'))
      throw new Problem('找不到流程');
    if (body.op === 'run' && body.version != null && s.version !== body.version)
      throw new Problem('版本已更新', 409);
    if (body.op === 'run' && !body.start) throw new Problem('请选择流程');
    if (body.op === 'preview') {
      const rev = home.repo.revisions[key];
      home.repo.db.exec('SAVEPOINT preview');
      try {
        advance(home, key, m, s, now, body.start, true);
        return { trace: s.trace };
      } finally {
        home.repo.db.exec('ROLLBACK TO preview; RELEASE preview');
        home.repo.revisions[key] = rev;
      }
    }
    advance(home, key, m, s, now, body.start);
  }
  write(home, key, s);
  if (body.op === 'poll')
    return { jobs: s.jobs.length, version: s.version, trace: s.trace, enabled: s.enabled };
  const catalog = get_types(home);
  const SENSOR_CAPS: Row = {
    occupied: [true, false],
    temperature: [-5, 48],
    humidity: [5, 100],
    lux: [0, 2000],
    online: [true, false],
  };
  const SENSOR_META: Row = {
    occupied: { label: '人体存在', kind: 'bool', readonly: true },
    temperature: { label: '室内温度', kind: 'range', min: -5, max: 48, unit: '°C', readonly: true },
    humidity: { label: '相对湿度', kind: 'range', min: 5, max: 100, unit: '%', readonly: true },
    lux: { label: '环境照度', kind: 'range', min: 0, max: 2000, unit: ' lx', readonly: true },
    online: { label: '在线状态', kind: 'bool', readonly: true },
  };
  const devices = m.plan.items
    .filter((i) => i.type === 'sensor' || (catalog[i.type]?.caps && Object.keys(catalog[i.type].caps).length > 0))
    .map((i) =>
      i.type === 'sensor'
        ? {
            id: i.id,
            name: i.name,
            room: room_for_item(m.plan, i)?.id,
            roles: catalog[i.type]?.automation_roles ?? ['sensor'],
            type: i.type,
            caps: SENSOR_CAPS,
            meta: SENSOR_META,
            readonly: true,
            high: false,
          }
        : {
            id: i.id,
            name: i.name,
            room: room_for_item(m.plan, i)?.id,
            roles: catalog[i.type].automation_roles,
            type: i.type,
            caps: catalog[i.type].caps,
            meta: catalog[i.type].cap_meta,
            readonly: false,
            high: catalog[i.type].risk_level === 'high',
          },
    );
  return {
    ...s,
    sharedVars: s.sharedVars ?? {},
    bound: undefined,
    ...(body.kind ? binding(home, key, s, body) : {}),
    jobs: s.jobs.length,
    devicesList: devices,
    members: m.members.map((member) => [member.name, member.id]),
    rooms: m.plan.rooms.map((r) => [r.name, r.id]),
    scenes: Object.entries<any>(home.repo.read_scenes(key)).map(([id, v]) => [v.name || id, id]),
    history: history(home, key),
  };
}
