import { indexWorkspace, validateProgram } from '../../shared/program.ts';
import { fromRecord, nativeRule, nativeScene } from '../../shared/binding.ts';
import { type Row, type Home, good_id, good_name, Problem, token } from '../domain.ts';
import { upsert_automation } from '../strategy/rule_schema.ts';
import { reset_scene, upsert_scene } from '../strategy/scenes.ts';
import { compileWorkspace } from './compiler.ts';
import { runSandboxScenario } from './sandbox.ts';
import { advance } from './runtime.ts';
import { type ArbitrationIntent, applyArbitratedIntents } from './arbiter.ts';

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
  if (b.op === 'compile') {
    const workspace = b.workspace;
    if (!workspace || JSON.stringify(workspace).length > 160000) throw new Problem('工作区过大');
    return compileWorkspace(home, key, s, {
      kind: b.kind,
      id: old?.id ?? b.id,
      workspace,
      name: b.name,
      runDynamic: b.runDynamic !== false,
    });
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
  if (b.op === 'preview') {
    const scenario =
      b.sim && typeof b.sim === 'object'
        ? { ...b.sim, forceTrigger: Boolean(b.forceTrigger) }
        : b.forceTrigger
          ? { forceTrigger: true }
          : undefined;
    const simResult = runSandboxScenario(home, key, s, {
      workspace,
      isScene: scene,
      scenario,
    });
    const compile = compileWorkspace(home, key, s, {
      kind: b.kind,
      id: old?.id ?? b.id,
      workspace,
      name: b.name,
      runDynamic: false,
    });
    if (!simResult.ok && simResult.error) {
      throw new Problem(
        JSON.stringify({
          id: simResult.error.id,
          message: simResult.error.message,
          trace: simResult.trace,
          diagnostics: compile.diagnostics,
        }),
        400,
      );
    }
    return { ...simResult, compile };
  }
  const roots = workspace.blocks?.blocks ?? [];
  const starts = roots.filter((r) => ['manual', 'when'].includes(r.type));
  const manualRoots = roots.filter((r) => r.type === 'manual');
  const whenRoots = roots.filter((r) => r.type === 'when');
  const root = scene ? manualRoots[0] : whenRoots[0];
  const name = String(scene ? (root?.fields?.NAME ?? '') : (b.name ?? '')).trim();
  const report = compileWorkspace(home, key, s, {
    kind: b.kind,
    id: old?.id ?? b.id,
    workspace,
    name,
    runDynamic: true,
  });
  if (!report.ok) {
    const firstErr = report.diagnostics.find((d) => d.severity === 'error') ?? report.diagnostics[0];
    throw new Problem(
      JSON.stringify({
        id: firstErr?.nodeId,
        message: firstErr?.message ?? '编译未通过',
        diagnostics: report.diagnostics,
      }),
      400,
    );
  }
  let nodes: ReturnType<typeof indexWorkspace>;
  try {
    nodes = validateProgram(workspace);
  } catch (e: any) {
    throw new Problem(e.message);
  }
  if (!good_name(name))
    throw new Problem(scene ? '请输入合法的场景标识 ID 与场景中文名称。' : '请输入合法的自动化规则名称。');
  const id = old?.id ?? (scene ? 'scene_' : 'rule_') + token(6);
  const sceneNative =
    scene &&
    manualRoots.length === 1 &&
    !Array.from(nodes.values()).some((n) => n.disabledReasons?.length)
      ? nativeScene(root)
      : null;
  const native =
    !workspace.cooldown &&
    (!workspace.policy || workspace.policy === 'parallel') &&
    (!workspace.manual_policy || workspace.manual_policy === 'yield') &&
    (!workspace.on_exit || workspace.on_exit === 'keep') &&
    starts.length === 1 &&
    roots.length === 1 &&
    whenRoots.length === (scene ? 0 : 1) &&
    !Array.from(nodes.values()).some((n) => n.disabledReasons?.length)
      ? scene
        ? sceneNative
        : nativeRule(root)
      : null;
  let saved: Row;
  if (scene) {
    saved = upsert_scene(
      home,
      key,
      {
        id,
        name,
        description: b.description ?? record.description ?? '',
        auto_trigger: whenRoots.length > 0 ? { enabled: true } : false,
        pinned: b.pinned,
        scope: record.scope ?? 'whole_home',
        kind: record.builtin ? record.kind : b.restore ? 'activity' : 'stage',
        global_actions: b.security
          ? [
              ...(record.global_actions ?? []).filter((a) => !a.security),
              ...(b.security === 'none' ? [] : [{ security: b.security }]),
            ]
          : record.global_actions,
        ...(native ?? sceneNative),
        actions: (native ?? sceneNative)?.actions ?? [],
        group_actions: (native ?? sceneNative)?.group_actions ?? [],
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
  return { saved: id, compile: report };
}

export function runBindings(home: Home, key: string, s: Row, now: number) {
  const baseModel = home.repo.read_model(key);
  const starts: string[] = baseModel.studioStarts ?? [];
  const workingModel = structuredClone(baseModel);
  let workingDirty = false;
  if (starts.length) {
    delete workingModel.studioStarts;
    workingDirty = true;
  }
  const programs = [
    ...home.repo.read_automations(key).filter((r) => r.enabled),
    ...Object.values<Row>(home.repo.read_scenes(key)),
  ].filter((r) => r.program);
  const next: Row = {};
  const tickIntents: ArbitrationIntent[] = [];
  const activityRuns: Row[] = [];
  const baseItemsById = new Map<string, Row>(baseModel.plan.items.map((i: Row) => [i.id, i]));
  const baseRoomsById = new Map<string, Row>(baseModel.plan.rooms.map((r: Row) => [r.id, r]));
  const baseNoticeKeys = new Set<string>(
    (baseModel.automationNotices ?? []).map((n: Row) => `${n.at}\0${n.message}`),
  );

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
    if (manual && !hasAutoTrigger && p.kind === 'activity' && !launch && !baseModel.active_activities?.[p.id]) {
      state.jobs = [];
      continue;
    }

    const ruleIntents: ArbitrationIntent[] = [];
    const evalModel = structuredClone(baseModel);
    const rev = home.repo.revisions[key];
    home.repo.db.exec('SAVEPOINT script');
    try {
      const run: Row = {
        ...structuredClone(state),
        workspace: p.program,
        devices: s.devices,
        total: s.total,
        sharedVars: structuredClone((s.sharedVars ??= {})),
        intentCollector: ruleIntents,
        deferWrite: true,
        noticeHost: s,
        ruleMeta: { id: p.id, name: p.name || p.id, builtin: Boolean(p.builtin) },
      };
      advance(
        home,
        key,
        evalModel,
        run,
        now,
        manual ? (launch ? '__all__' : hasAutoTrigger ? '' : '-') : '',
      );
      s.sharedVars = run.sharedVars;
      tickIntents.push(...ruleIntents);

      // Merge non-device mutations made during this isolated rule evaluation into workingModel.
      if (evalModel.security !== baseModel.security) {
        workingModel.security = evalModel.security;
        workingDirty = true;
      }
      if (evalModel.mode !== baseModel.mode) {
        workingModel.mode = evalModel.mode;
        workingDirty = true;
      }
      if (evalModel.guest_pass?.allowed_rooms && JSON.stringify(evalModel.guest_pass.allowed_rooms) !== JSON.stringify(baseModel.guest_pass?.allowed_rooms)) {
        if (workingModel.guest_pass) workingModel.guest_pass.allowed_rooms = evalModel.guest_pass.allowed_rooms;
        workingDirty = true;
      }
      for (const r of evalModel.plan.rooms) {
        const br = baseRoomsById.get(r.id);
        if (!br) continue;
        const wr = workingModel.plan.rooms.find((x: Row) => x.id === r.id);
        if (!wr) continue;
        if (r.sleep !== br.sleep) {
          wr.sleep = r.sleep;
          workingDirty = true;
        }
        if (r.private !== br.private) {
          wr.private = r.private;
          workingDirty = true;
        }
      }
      // Forward any direct item mutations (e.g., from nested trigger_scene) into the unified arbiter,
      // skipping (deviceId, cap) pairs already captured with accurate scope/policy in ruleIntents.
      const collectedKeys = new Set(ruleIntents.map((ri) => `${ri.deviceId}\0${ri.capability}`));
      for (const it of evalModel.plan.items) {
        const bi = baseItemsById.get(it.id);
        if (!bi) continue;
        for (const cap of Object.keys(it)) {
          if (typeof it[cap] === 'object' || it[cap] === bi[cap]) continue;
          if (collectedKeys.has(`${it.id}\0${cap}`)) continue;
          tickIntents.push({
            deviceId: it.id,
            capability: cap,
            value: it[cap],
            ruleId: p.id,
            ruleName: p.name || p.id,
            scopeLevel: 3,
            isCustom: !p.builtin,
            isSceneFlow: manual || evalModel.mode !== baseModel.mode,
            manualPolicy: p.program?.manual_policy === 'takeover' ? 'takeover' : 'yield',
          });
        }
      }
      // Propagate deduplicated notices emitted during evalModel (e.g., notify, sensor degradation).
      const evalNotices: Row[] = evalModel.automationNotices ?? [];
      const freshNotices = evalNotices.filter((n: Row) => !baseNoticeKeys.has(`${n.at}\0${n.message}`));
      if (freshNotices.length) {
        workingModel.automationNotices = [...(workingModel.automationNotices ?? []), ...freshNotices].slice(-12);
        workingDirty = true;
      }
      if (manual && p.kind === 'activity' && (launch || run.matched)) {
        activityRuns.push(p);
      }
      if (
        manual &&
        run.matched &&
        !launch &&
        ['arriving', 'home', 'away', 'sleep'].includes(p.id)
      ) {
        workingModel.mode = p.id === 'home' ? 'normal' : p.id;
        const secAct = (p.global_actions ?? []).find((a: Row) => a?.security);
        if (secAct?.security) workingModel.security = secAct.security;
        workingDirty = true;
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

  // Unified high-pressure arbitration & single batch commit across all rules in this tick.
  const arb = applyArbitratedIntents(home, key, workingModel, s, tickIntents, now);
  if (arb.dirty) workingDirty = true;

  if (activityRuns.length) {
    for (const p of activityRuns) {
      const activity = ((workingModel.active_activities ??= {})[p.id] ??= {
        name: p.name,
        rooms: [],
        snapshot: {},
        ts: now / 1000,
      });
      for (const item of workingModel.plan.items) {
        const old = baseItemsById.get(item.id);
        if (!old) continue;
        for (const cap of Object.keys(item)) {
          if (typeof item[cap] === 'object' || item[cap] === old[cap]) continue;
          (activity.snapshot[item.id] ??= {})[cap] ??= old[cap];
          (workingModel.device_scene_owner ??= {})[item.id] = { scene_id: p.id, ts: now / 1000 };
        }
      }
      workingDirty = true;
    }
  }

  if (workingDirty) {
    home.repo.write_model(key, workingModel);
  }
  s.bound = next;
  s.active = programs.length > 0;
}
