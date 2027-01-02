import { type Home, type Row, Problem } from '../domain.ts';
import { indexWorkspace } from '../../shared/program.ts';
import { listStudioDevices } from '../control/catalog.ts';
import { measure, history, energyConfigView, applyEnergyConfigPatch } from './energy.ts';
import { binding, runBindings } from './binding.ts';
import { advance } from './runtime.ts';

function read(home: Home, key: string): Row {
  const row = home.repo.db.prepare('SELECT state FROM studio WHERE plan=?').get(key);
  return row
    ? JSON.parse(String(row.state))
    : {
        devices: {},
        price: 0.6,
        valley_price: 0.35,
        tou_enabled: false,
        peak_start: '08:00',
        peak_end: '22:00',
        threshold: 2500,
        daily_budget: 15,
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
export function readMeasuredStudio(home: Home, key: string, m: Row) {
  const s = read(home, key);
  measure(home, key, m, s, Date.now());
  return s;
}
export function readEnergyConfig(home: Home, key: string, m: Row) {
  const s = read(home, key);
  const now = Date.now();
  if (measure(home, key, m, s, now)?.modelChanged) home.repo.write_model(key, m);
  s.ts = now;
  write(home, key, s);
  return { config: energyConfigView(s), total: s.total, alerts: s.alerts ?? [] };
}
export function saveEnergyConfig(home: Home, key: string, m: Row, patch: Row) {
  const s = read(home, key);
  applyEnergyConfigPatch(s, patch);
  const now = Date.now();
  if (measure(home, key, m, s, now)?.modelChanged) home.repo.write_model(key, m);
  s.ts = now;
  write(home, key, s);
  home.repo.revisions[key]++;
  return { config: energyConfigView(s), total: s.total, alerts: s.alerts ?? [] };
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
  if (s.total?.over_threshold) alerts.unshift('全屋功率超出上限');
  if (s.total?.over_budget) alerts.unshift('今日用电超出预算');
  if (JSON.stringify(alerts) !== JSON.stringify(s.alerts ?? [])) home.repo.revisions[key]++;
  s.alerts = alerts;
  home.repo.db.prepare('INSERT OR REPLACE INTO studio VALUES (?,?)').run(key, JSON.stringify(s));
}
export function studioTick(home: Home, key: string, now: number, force = false) {
  const s = read(home, key);
  if (!force && now - s.ts < (s.active || s.enabled || s.jobs.length ? 300 : 4000)) return;
  const m = home.repo.read_model(key);
  if (measure(home, key, m, s, now)?.modelChanged) home.repo.write_model(key, m);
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
      if (measure(home, key, m, s, now)?.modelChanged) home.repo.write_model(key, m);
      s.ts = now;
      write(home, key, s);
    }
    return binding(home, key, s, body);
  }
  if (measure(home, key, m, s, now)?.modelChanged) home.repo.write_model(key, m);
  if (body.op === 'energy_config') {
    applyEnergyConfigPatch(s, body);
    if (measure(home, key, m, s, now)?.modelChanged) home.repo.write_model(key, m);
    s.ts = now;
    write(home, key, s);
    home.repo.revisions[key]++;
    return { config: energyConfigView(s), total: s.total, alerts: s.alerts ?? [] };
  }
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
  const devices = listStudioDevices(home, m);
  return {
    ...s,
    energyConfig: energyConfigView(s),
    sharedVars: s.sharedVars ?? {},
    bound: undefined,
    ...(body.kind ? binding(home, key, s, body) : {}),
    jobs: s.jobs.length,
    devicesList: devices,
    members: m.members.map((member) => [member.name, member.id]),
    rooms: m.plan.rooms.map((r) => [r.name, r.id]),
    scenes: Object.entries<any>(home.repo.read_scenes(key)).map(([id, v]) => [v.name || id, id]),
    automations: home.repo.read_automations(key).map((r) => [r.name || r.id, r.id]),
    history: history(home, key),
  };
}
