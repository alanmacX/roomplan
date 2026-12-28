import { child, indexWorkspace, validateProgram } from '../../shared/program.ts';
import { fromRecord, nativeRule, nativeScene } from '../../shared/binding.ts';
import { type Row, type Home, good_id, good_name, Problem, token } from '../domain.ts';
import { upsert_automation } from '../strategy/rule_schema.ts';
import { reset_scene, upsert_scene } from '../strategy/scenes.ts';
import { advance } from './runtime.ts';

export function binding(home: Home, key: string, s: Row, b: Row) {
  const scene = b.kind === 'scenes';
  if ((!scene && b.kind !== 'automations') || !good_id(b.id)) throw new Problem('找不到流程');
  const old = scene
    ? home.repo.read_scenes(key)[b.id]
    : home.repo.read_automations(key).find((r) => r.id === b.id);
  if (!old && b.id !== '__new__') throw new Problem('找不到流程', 404);
  const record = old ?? {};
  const version = JSON.stringify(record);
  const trace = s.bound?.[b.id]?.trace ?? [];
  if (b.op === 'load') {
    const library = [...home.repo.read_automations(key), ...Object.values<Row>(home.repo.read_scenes(key))]
      .filter((item) => item.id !== b.id && item.program)
      .flatMap((item) => {
        const blocks = item.program.blocks.blocks.filter((n) =>
          ['procedures_defnoreturn', 'procedures_defreturn'].includes(n.type),
        );
        return blocks.length
          ? [{ name: item.name, id: item.id, blocks: { blocks }, variables: item.program.variables }]
          : [];
      });
    return { record, version, workspace: fromRecord(b.kind, record), trace, library, sharedVars: s.sharedVars ?? {} };
  }
  if (b.version !== version) throw new Problem('版本已更新', 409);
  if (b.op === 'poll') return { version, trace, sharedVars: s.sharedVars ?? {} };
  if (b.op === 'reset' && scene) {
    reset_scene(home, key, home.repo.read_model(key), b.id, 'admin');
    return { saved: b.id };
  }
  if (b.op !== 'save' && b.op !== 'preview') throw new Problem('找不到流程');
  const workspace = b.workspace;
  if (!workspace || JSON.stringify(workspace).length > 160000) throw new Problem('工作区过大');
  let nodes: ReturnType<typeof indexWorkspace>;
  try {
    nodes = validateProgram(workspace);
  } catch (e: any) {
    throw new Problem(e.message);
  }
  const roots = workspace.blocks?.blocks ?? [];
  const starts = roots.filter((r) => ['manual', 'when'].includes(r.type));
  const manualRoots = roots.filter((r) => r.type === 'manual');
  const whenRoots = roots.filter((r) => r.type === 'when');
  if (scene) {
    if (manualRoots.length < 1 || manualRoots.some((r) => !r.next?.block))
      throw new Problem('场景至少需要一个执行动作');
    if (whenRoots.some((r) => !child(r, 'IF')))
      throw new Problem('场景的自动触发条件不能为空');
  } else {
    if (
      whenRoots.length < 1 ||
      manualRoots.length > 0 ||
      whenRoots.some((r) => !r.next?.block || !child(r, 'IF'))
    )
      throw new Problem('每条触发流程都需要填写条件和至少一个动作');
  }
  if (
    b.op === 'save' &&
    roots.some((r) => !['manual', 'when', 'procedures_defnoreturn', 'procedures_defreturn'].includes(r.type))
  )
    throw new Problem('流程包含不支持的顶层节点');
  const root = scene ? manualRoots[0] : whenRoots[0];
  if (b.op === 'preview') {
    const m = home.repo.read_model(key);
    if (b.sim && typeof b.sim === 'object') {
      m.climate = { ...m.climate };
      if (b.sim.hour != null && Number.isFinite(Number(b.sim.hour))) m.climate.sim_hour = Number(b.sim.hour);
      if (b.sim.indoor != null && Number.isFinite(Number(b.sim.indoor))) m.climate.indoor = Number(b.sim.indoor);
      if (b.sim.humidity != null && Number.isFinite(Number(b.sim.humidity)))
        m.climate.humidity = Number(b.sim.humidity);
      if (b.sim.pm25 != null && Number.isFinite(Number(b.sim.pm25))) m.climate.pm25 = Number(b.sim.pm25);
      if (b.sim.lux != null && Number.isFinite(Number(b.sim.lux))) m.climate.lux = Number(b.sim.lux);
      if (typeof b.sim.weather === 'string' && b.sim.weather) m.climate.weather = b.sim.weather;
      if (b.sim.occupied && typeof b.sim.occupied === 'object')
        m.occupied = { ...(m.occupied ?? {}), ...b.sim.occupied };
    }
    const rev = home.repo.revisions[key];
    home.repo.db.exec('SAVEPOINT trial');
    try {
      const run: Row = {
        ...s,
        workspace,
        edges: {},
        jobs: [],
        vars: {},
        sharedVars: structuredClone(s.sharedVars ?? {}),
        trace: [],
        evals: {},
      };
      advance(home, key, m, run, Date.now(), scene ? '__all__' : '', true);
      return { trace: run.trace, evals: run.evals };
    } finally {
      home.repo.db.exec('ROLLBACK TO trial; RELEASE trial');
      home.repo.revisions[key] = rev;
    }
  }
  const name = String(scene ? (root.fields?.NAME ?? '') : (b.name ?? '')).trim();
  if (!good_name(name))
    throw new Problem(scene ? '请输入合法的场景标识 ID 与场景中文名称。' : '请输入合法的自动化规则名称。');
  const id = old?.id ?? (scene ? 'scene_' : 'rule_') + token(6);
  const native =
    !workspace.cooldown &&
    (!workspace.policy || workspace.policy === 'parallel') &&
    (!workspace.manual_policy || workspace.manual_policy === 'yield') &&
    starts.length === 1 &&
    roots.length === 1 &&
    whenRoots.length === (scene ? 0 : 1) &&
    !Array.from(nodes.values()).some((n) => n.disabledReasons?.length)
      ? scene
        ? nativeScene(root)
        : nativeRule(root)
      : null;
  let saved: Row;
  if (scene) {
    if (!native) {
      const all = home.repo.read_scenes(key);
      const callsSelf = (graph, seen = new Set<string>()) => {
        for (const n of indexWorkspace(graph).values()) {
          if (n.type !== 'scene') continue;
          const target = n.fields?.ID;
          if (target === id) return true;
          if (all[target]?.program && !seen.has(target)) {
            seen.add(target);
            if (callsSelf(all[target].program, seen)) return true;
          }
        }
        return false;
      };
      if (callsSelf(workspace)) throw new Problem('场景不能循环调用自身');
    }
    saved = upsert_scene(
      home,
      key,
      {
        id,
        name,
        description: b.description ?? record.description ?? '',
        auto_trigger: whenRoots.length > 0 ? { enabled: true } : null,
        pinned: b.pinned,
        scope: record.scope ?? 'whole_home',
        kind: record.builtin ? record.kind : b.restore ? 'activity' : 'stage',
        global_actions: b.security
          ? [
              ...(record.global_actions ?? []).filter((a) => !a.security),
              ...(b.security === 'none' ? [] : [{ security: b.security }]),
            ]
          : record.global_actions,
        ...native,
        actions: native?.actions ?? [],
        group_actions: native?.group_actions ?? [],
      },
      'admin',
    );
  } else if (native)
    saved = upsert_automation(home, key, { ...native, id, name, enabled: b.enabled }, 'admin');
  else
    saved = {
      id,
      name,
      builtin: !!record.builtin,
      enabled: b.enabled !== false,
      manual_policy: workspace.manual_policy === 'takeover' ? 'takeover' : 'yield',
      trigger: { kind: 'program' },
      action_type: 'program',
      actions: [],
      conditions: [],
    };
  saved.program = native ? undefined : workspace;

  saved.programId = native ? undefined : token(8);
  if (scene) home.repo.save_scene(key, id, saved);
  else home.repo.save_automation(key, id, saved);
  home.repo.db
    .prepare("UPDATE studio SET state=json_set(state,'$.active',json('true')) WHERE plan=?")
    .run(key);
  return { saved: id };
}

export function runBindings(home: Home, key: string, s: Row, now: number) {
  const m = home.repo.read_model(key);
  const starts = m.studioStarts ?? [];
  if (starts.length) {
    delete m.studioStarts;
    home.repo.write_model(key, m);
  }
  const programs = [
    ...home.repo.read_automations(key).filter((r) => r.enabled),
    ...Object.values<Row>(home.repo.read_scenes(key)),
  ].filter((r) => r.program);
  const next: Row = {};
  for (const p of programs) {
    const manual = p.program.blocks.blocks.some((n) => n.type === 'manual');
    const hasAutoTrigger = p.program.blocks.blocks.some((n) => n.type === 'when');
    const state: Row =
      s.bound?.[p.id]?.programId === p.programId
        ? s.bound[p.id]
        : { programId: p.programId, vars: {}, edges: {}, trace: [], jobs: [], serial: 0 };
    next[p.id] = state;
    const launch = starts.includes(p.id);
    if ((state.retryAt > now && !launch) || (manual && !hasAutoTrigger && !launch && !state.jobs.length))
      continue;
    const rev = home.repo.revisions[key];
    home.repo.db.exec('SAVEPOINT script');
    try {
      const before = home.repo.read_model(key);
      const run: Row = {
        ...structuredClone(state),
        workspace: p.program,
        devices: s.devices,
        total: s.total,
        sharedVars: (s.sharedVars ??= {}),
      };
      if (manual && !hasAutoTrigger && p.kind === 'activity' && !launch && !before.active_activities?.[p.id]) {
        state.jobs = [];
        continue;
      }
      advance(
        home,
        key,
        structuredClone(before),
        run,
        now,
        manual ? (launch ? '__all__' : hasAutoTrigger ? '' : '-') : '',
      );
      s.sharedVars = run.sharedVars;
      if (manual && p.kind === 'activity') {
        const after = home.repo.read_model(key);
        const activity = ((after.active_activities ??= {})[p.id] ??= {
          name: p.name,
          rooms: [],
          snapshot: {},
          ts: now / 1000,
        });
        const previous = new Map<string, Row>(before.plan.items.map((i) => [i.id, i]));
        for (const item of after.plan.items) {
          const old = previous.get(item.id);
          if (!old) continue;
          for (const cap of Object.keys(item)) {
            if (typeof item[cap] === 'object' || item[cap] === old[cap]) continue;
            (activity.snapshot[item.id] ??= {})[cap] ??= old[cap];
            (after.device_scene_owner ??= {})[item.id] = { scene_id: p.id, ts: now / 1000 };
          }
        }
        home.repo.write_model(key, after);
      }
      state.memory = run.memory;
      state.jobs = run.jobs;
      state.vars = run.vars;
      state.edges = run.edges;
      delete state.retryAt;
      state.serial = run.serial;
      state.trace = run.trace;
    } catch (e: any) {
      home.repo.db.exec('ROLLBACK TO script');
      home.repo.revisions[key] = rev;
      state.retryAt = now + 30000;
      state.jobs = [];
      let error;
      try {
        error = JSON.parse(e.message);
      } catch {
        error = e;
      }
      state.trace.push({ id: error.id, message: '⚠ ' + error.message, time: now });
    } finally {
      home.repo.db.exec('RELEASE script');
    }
  }
  s.bound = next;
  s.active = programs.length > 0;
}
