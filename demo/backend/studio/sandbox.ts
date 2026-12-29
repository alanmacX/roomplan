import { type Home, type Row, token } from '../domain.ts';
import { formatCapValue, getDeviceContract } from '../device/contract.ts';
import { advance } from './runtime.ts';

export interface SandboxScenario {
  name?: string;
  hour?: number;
  indoor?: number;
  outdoor?: number;
  humidity?: number;
  pm25?: number;
  lux?: number;
  weather?: string;
  season?: string;
  mode?: string;
  occupied?: Record<string, boolean>;
  sleepRooms?: Record<string, boolean>;
  faults?: Record<string, string | null>;
  manualOverrides?: Record<string, { kind: 'manual' | 'pinned' }>;
  memberEvent?: { event: string; member_id?: string };
  lockUnlock?: { member_id?: string; method?: string; device_id?: string };
  buttonPress?: { device_id?: string; action: string };
  telemetry?: Record<string, Record<string, any>>;
  forceTrigger?: boolean;
  strictOfflineProbe?: boolean;
}

export interface SandboxDiff {
  deviceId: string;
  name: string;
  roomName: string;
  capability: string;
  capLabel: string;
  before: any;
  after: any;
  beforeText: string;
  afterText: string;
}

export interface SandboxBlocked {
  deviceId: string;
  name: string;
  capability: string;
  value: any;
  reason: string;
  detail: string;
}

export interface SandboxRoomChange {
  roomId: string;
  roomName: string;
  field: 'sleep' | 'private';
  before: boolean;
  after: boolean;
}

export interface SandboxResult {
  ok: boolean;
  scenarioName: string;
  matched: boolean;
  forced: boolean;
  trace: Row[];
  evals: Row;
  diffs: SandboxDiff[];
  blocked: SandboxBlocked[];
  securityChange?: { before: string; after: string };
  roomChanges?: SandboxRoomChange[];
  error?: { id?: string; message: string };
}

export interface SandboxMatrixReport {
  scenariosRun: number;
  triggeredCount: number;
  diffCount: number;
  blockedCount: number;
  runtimeErrors: Array<{ scenarioName: string; id?: string; message: string }>;
  offlineSensorErrors: Array<{ scenarioName: string; id?: string; message: string }>;
  results: SandboxResult[];
}

function applyScenario(m: Row, scenario: SandboxScenario | undefined, now: number) {
  if (!scenario) return;
  m.climate = { ...(m.climate ?? {}) };
  if (scenario.hour != null && Number.isFinite(Number(scenario.hour))) m.climate.sim_hour = Number(scenario.hour);
  if (scenario.indoor != null && Number.isFinite(Number(scenario.indoor)))
    m.climate.indoor = Number(scenario.indoor);
  if (scenario.outdoor != null && Number.isFinite(Number(scenario.outdoor)))
    m.climate.outdoor = Number(scenario.outdoor);
  if (scenario.humidity != null && Number.isFinite(Number(scenario.humidity)))
    m.climate.humidity = Number(scenario.humidity);
  if (scenario.pm25 != null && Number.isFinite(Number(scenario.pm25))) m.climate.pm25 = Number(scenario.pm25);
  if (scenario.lux != null && Number.isFinite(Number(scenario.lux))) m.climate.lux = Number(scenario.lux);
  if (typeof scenario.weather === 'string' && scenario.weather) m.climate.weather = scenario.weather;
  if (typeof scenario.season === 'string' && scenario.season) m.climate.season = scenario.season;
  if (typeof scenario.mode === 'string' && scenario.mode) m.mode = scenario.mode;
  if (scenario.occupied && typeof scenario.occupied === 'object') {
    m.occupied = { ...(m.occupied ?? {}), ...scenario.occupied };
  }
  if (scenario.sleepRooms && typeof scenario.sleepRooms === 'object') {
    for (const room of m.plan.rooms) {
      if (Object.hasOwn(scenario.sleepRooms, room.id)) {
        room.sleep = Boolean(scenario.sleepRooms[room.id]);
      }
    }
  }
  if (scenario.faults && typeof scenario.faults === 'object') {
    for (const item of m.plan.items) {
      if (Object.hasOwn(scenario.faults, item.id)) {
        const f = scenario.faults[item.id];
        if (f) item.sim_fault = f;
        else delete item.sim_fault;
      }
    }
  }
  if (scenario.manualOverrides && typeof scenario.manualOverrides === 'object') {
    m.device_overrides = { ...(m.device_overrides ?? {}) };
    for (const [id, ov] of Object.entries(scenario.manualOverrides)) {
      m.device_overrides[id] = { kind: ov.kind, ts: now / 1000 };
    }
  }
  if (scenario.memberEvent?.event) {
    const memberId = scenario.memberEvent.member_id ?? m.members?.[0]?.id;
    m.studioEvents = [
      ...(m.studioEvents ?? []),
      { event: scenario.memberEvent.event, member_id: memberId, at: now },
    ].slice(-20);
  }
  if (scenario.telemetry && typeof scenario.telemetry === 'object') {
    for (const [id, patch] of Object.entries(scenario.telemetry)) {
      const it = m.plan.items.find((x: Row) => x.id === id);
      if (it && patch && typeof patch === 'object') Object.assign(it, patch);
    }
  }
  if (scenario.lockUnlock) {
    const memberId = scenario.lockUnlock.member_id ?? m.members?.[0]?.id ?? '';
    const deviceId =
      scenario.lockUnlock.device_id ?? m.plan.items.find((x: Row) => x.type === 'lock')?.id ?? '';
    m.studioEvents = [
      ...(m.studioEvents ?? []),
      {
        event: 'lock_unlock',
        device_id: deviceId,
        member_id: memberId,
        method: scenario.lockUnlock.method ?? '指纹',
        at: now,
      },
    ].slice(-20);
  }
  if (scenario.buttonPress?.action) {
    const deviceId =
      scenario.buttonPress.device_id ?? m.plan.items.find((x: Row) => x.type === 'wireless_button')?.id ?? '';
    m.studioEvents = [
      ...(m.studioEvents ?? []),
      {
        event: 'button_press',
        device_id: deviceId,
        action: scenario.buttonPress.action,
        at: now,
      },
    ].slice(-20);
  }
}

export function runSandboxScenario(
  home: Home,
  key: string,
  s: Row,
  opts: { workspace: Row; isScene: boolean; scenario?: SandboxScenario; now?: number },
): SandboxResult {
  const now = opts.now ?? Date.now();
  const scenario = opts.scenario;
  const scenarioName = scenario?.name || '当前模拟环境';
  const forced = Boolean(scenario?.forceTrigger);
  const rev = home.repo.revisions[key];
  const sp = `sandbox_${token(4)}`;
  home.repo.db.exec(`SAVEPOINT ${sp}`);
  try {
    const m = structuredClone(home.repo.read_model(key));
    applyScenario(m, scenario, now);

    // Snapshot before state (after scenario injection so diffs reflect rule actions only)
    const beforeItems = new Map<string, Row>();
    for (const item of m.plan.items) {
      beforeItems.set(item.id, structuredClone(item));
    }
    const beforeSecurity = String(m.security ?? 'disarmed');
    const beforeRooms = new Map<string, { name: string; sleep: boolean; private: boolean }>();
    for (const r of m.plan.rooms) {
      beforeRooms.set(r.id, { name: r.name, sleep: Boolean(r.sleep), private: Boolean(r.private) });
    }

    // Persist scenario baseline inside savepoint so sub-actions (like trigger_scene) observe it.
    home.repo.write_model(key, m);

    const run: Row = {
      ...s,
      workspace: opts.workspace,
      edges: {},
      jobs: [],
      vars: {},
      memory: {},
      sharedVars: structuredClone(s.sharedVars ?? {}),
      serial: 0,
      trace: [],
      evals: {},
      blocked: [],
      matched: false,
      forceTrigger: forced,
      strictOfflineProbe: Boolean(scenario?.strictOfflineProbe),
    };

    try {
      advance(home, key, structuredClone(m), run, now, opts.isScene ? '__all__' : '', true);
    } catch (e: any) {
      let err: { id?: string; message: string; trace?: Row[] };
      try {
        err = JSON.parse(e.message);
      } catch {
        err = { message: e.message ?? String(e) };
      }
      return {
        ok: false,
        scenarioName,
        matched: Boolean(run.matched),
        forced,
        trace: err.trace ?? run.trace ?? [],
        evals: run.evals ?? {},
        diffs: [],
        blocked: run.blocked ?? [],
        error: { id: err.id, message: err.message },
      };
    }

    const afterModel = home.repo.read_model(key);
    const diffs: SandboxDiff[] = [];
    for (const item of afterModel.plan.items) {
      const prev = beforeItems.get(item.id);
      if (!prev) continue;
      const contract = getDeviceContract(home, item, afterModel.plan);
      if (!contract || contract.readonly) continue;
      for (const cap of Object.keys(contract.caps)) {
        if (prev[cap] === item[cap]) continue;
        const meta = contract.meta?.[cap];
        diffs.push({
          deviceId: item.id,
          name: item.name,
          roomName: contract.roomName ?? '',
          capability: cap,
          capLabel: meta?.label || cap,
          before: prev[cap],
          after: item[cap],
          beforeText: formatCapValue(meta, prev[cap]),
          afterText: formatCapValue(meta, item[cap]),
        });
      }
    }

    const afterSecurity = String(afterModel.security ?? 'disarmed');
    const securityChange =
      beforeSecurity !== afterSecurity ? { before: beforeSecurity, after: afterSecurity } : undefined;

    const roomChanges: SandboxRoomChange[] = [];
    for (const r of afterModel.plan.rooms) {
      const prev = beforeRooms.get(r.id);
      if (!prev) continue;
      if (prev.sleep !== Boolean(r.sleep)) {
        roomChanges.push({
          roomId: r.id,
          roomName: r.name,
          field: 'sleep',
          before: prev.sleep,
          after: Boolean(r.sleep),
        });
      }
      if (prev.private !== Boolean(r.private)) {
        roomChanges.push({
          roomId: r.id,
          roomName: r.name,
          field: 'private',
          before: prev.private,
          after: Boolean(r.private),
        });
      }
    }

    return {
      ok: true,
      scenarioName,
      matched: Boolean(run.matched),
      forced,
      trace: run.trace ?? [],
      evals: run.evals ?? {},
      diffs,
      blocked: run.blocked ?? [],
      securityChange,
      roomChanges: roomChanges.length ? roomChanges : undefined,
    };
  } finally {
    home.repo.db.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`);
    home.repo.revisions[key] = rev;
  }
}

export function runSandboxMatrix(
  home: Home,
  key: string,
  s: Row,
  opts: { workspace: Row; isScene: boolean },
): SandboxMatrixReport {
  const m = home.repo.read_model(key);
  const allRooms = m.plan.rooms ?? [];
  const bedrooms = allRooms.filter((r: Row) => /卧|睡|床/.test(r.name) || /bed/.test(r.id));
  const publicOccupied = Object.fromEntries(
    allRooms.map((r: Row) => [r.id, !bedrooms.some((b: Row) => b.id === r.id)]),
  );
  const allOccupied = Object.fromEntries(allRooms.map((r: Row) => [r.id, true]));
  const bedOccupied = Object.fromEntries(
    allRooms.map((r: Row) => [r.id, bedrooms.some((b: Row) => b.id === r.id)]),
  );
  const bedSleep = Object.fromEntries(bedrooms.map((b: Row) => [b.id, true]));
  const sensorFaults = Object.fromEntries(
    m.plan.items.filter((i: Row) => i.type === 'sensor').map((i: Row) => [i.id, 'offline']),
  );

  const scenarios: SandboxScenario[] = [
    {
      name: '白天居家常规',
      hour: 14,
      indoor: 24,
      outdoor: 22,
      humidity: 55,
      pm25: 25,
      lux: 320,
      weather: '晴',
      occupied: publicOccupied,
    },
    {
      name: '夜间卧室免打扰',
      hour: 23,
      indoor: 25,
      outdoor: 16,
      humidity: 58,
      pm25: 25,
      lux: 20,
      weather: '晴',
      occupied: bedOccupied,
      sleepRooms: bedSleep,
    },
    {
      name: '高温潮湿重污峰值',
      hour: 15,
      indoor: 31,
      outdoor: 34,
      humidity: 82,
      pm25: 110,
      lux: 450,
      weather: '雾霾',
      occupied: publicOccupied,
    },
    {
      name: '低温干燥暗光有人',
      hour: 20,
      indoor: 13,
      outdoor: 4,
      humidity: 28,
      pm25: 20,
      lux: 40,
      weather: '雨',
      occupied: allOccupied,
    },
  ];

  const results: SandboxResult[] = [];
  const runtimeErrors: SandboxMatrixReport['runtimeErrors'] = [];
  const offlineSensorErrors: SandboxMatrixReport['offlineSensorErrors'] = [];
  let triggeredCount = 0;
  let diffCount = 0;
  let blockedCount = 0;

  for (const scenario of scenarios) {
    const res = runSandboxScenario(home, key, s, {
      workspace: opts.workspace,
      isScene: opts.isScene,
      scenario,
    });
    results.push(res);
    if (res.matched) triggeredCount++;
    diffCount += res.diffs.length;
    blockedCount += res.blocked.length;
    if (!res.ok && res.error) {
      runtimeErrors.push({ scenarioName: res.scenarioName, id: res.error.id, message: res.error.message });
    }
  }

  // Scenario 5: Sensor-offline fault probe
  if (Object.keys(sensorFaults).length > 0) {
    const faultRes = runSandboxScenario(home, key, s, {
      workspace: opts.workspace,
      isScene: opts.isScene,
      scenario: {
        name: '传感器全离线故障',
        hour: 14,
        indoor: 24,
        humidity: 55,
        pm25: 25,
        lux: 100,
        faults: sensorFaults,
        strictOfflineProbe: true,
      },
    });
    results.push(faultRes);
    if (!faultRes.ok && faultRes.error) {
      if (faultRes.error.message.includes('离线')) {
        offlineSensorErrors.push({
          scenarioName: faultRes.scenarioName,
          id: faultRes.error.id,
          message: faultRes.error.message,
        });
      } else {
        runtimeErrors.push({
          scenarioName: faultRes.scenarioName,
          id: faultRes.error.id,
          message: faultRes.error.message,
        });
      }
    }
  }

  // Scenario 6: Forced action-path probe if none of the 4 normal scenarios triggered an automation
  if (!opts.isScene && triggeredCount === 0 && runtimeErrors.length === 0) {
    const probeRes = runSandboxScenario(home, key, s, {
      workspace: opts.workspace,
      isScene: false,
      scenario: {
        ...scenarios[0],
        name: '动作路径强制探测',
        forceTrigger: true,
      },
    });
    results.push(probeRes);
    diffCount += probeRes.diffs.length;
    blockedCount += probeRes.blocked.length;
    if (!probeRes.ok && probeRes.error) {
      runtimeErrors.push({
        scenarioName: probeRes.scenarioName,
        id: probeRes.error.id,
        message: probeRes.error.message,
      });
    }
  }

  return {
    scenariosRun: results.length,
    triggeredCount,
    diffCount,
    blockedCount,
    runtimeErrors,
    offlineSensorErrors,
    results,
  };
}
