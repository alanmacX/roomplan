import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import { Problem, type Row, type Home } from '../domain.ts';
import { check_edit_permission, project_snapshot } from '../control/projection.ts';
import { execute_action_batch, create_confirm_token } from '../control/service.ts';
import { get_types } from '../device/registry.ts';
import { trigger_scene, exit_activity, upsert_scene, delete_scene } from '../strategy/scenes.ts';
import { member_event, apply_member_comfort } from '../strategy/household.ts';
import { run_home_inspection } from '../strategy/scheduler.ts';
import { update_environment } from '../strategy/engine.ts';
import { upsert_automation, delete_automation } from '../strategy/rule_schema.ts';
import { validateProgram } from '../../shared/program.ts';
import { token } from '../domain.ts';
import { studio, readEnergyConfig, saveEnergyConfig, readMeasuredStudio } from '../studio/service.ts';
import { compileWorkspace } from '../studio/compiler.ts';
import { runSandboxScenario } from '../studio/sandbox.ts';
import { fromRecord } from '../../shared/binding.ts';
import { update_device } from '../control/assets.ts';

function invoke(home: Home, key: string, role: string, m: Row, call: Row) {
  const { repo } = home,
    a = call.args,
    k = call.kwargs;
  switch (call.tool) {
    case 'project_snapshot':
      return project_snapshot(home, key, role, m);
    case 'get_types':
    case 'read_types':
      return get_types(home);
    case 'read_automations':
      return role === 'guest' ? [] : repo.read_automations(key);
    case 'read_scenes':
      return role === 'guest' ? {} : repo.read_scenes(key);
    case 'query_events':
      check_edit_permission(home, role);
      return repo.query_events(key, null, k.limit);
    case 'query_events_sql':
      check_edit_permission(home, role);
      return repo.query_events_sql(
        key,
        a[1],
        role === 'guest' ? project_snapshot(home, key, role, m).plan.items.map((i) => i.id) : null,
        k.max_rows,
      );
    case 'check_edit_permission':
      return check_edit_permission(home, role);
    case 'create_confirm_token':
      check_edit_permission(home, role);
      return create_confirm_token(
        home,
        key,
        k.actions ?? a[1],
        k.explanation ?? a[2],
        k.tier_used ?? a[3],
        k.scene_request ?? a[4],
        k.risk_summary,
      );
    case 'execute_action_batch':
      return execute_action_batch(home, key, m, a[2], role, k.source, k.reason, k.actor);
    case 'explain':
      m.last_explanation = a[0];
      return repo.write_model(key, m);
    case 'get_energy_report': {
      check_edit_permission(home, role);
      const data = studio(home, key, m, {});
      const roomFilter = k.room_id ?? null;
      const onlyActive = Boolean(k.only_active);
      const devices = Object.values<Row>(data.devices ?? {})
        .filter((d) => (!roomFilter || d.room === roomFilter) && (!onlyActive || d.on))
        .sort((a, b) => Number(b.watts ?? 0) - Number(a.watts ?? 0))
        .map((d) => ({
          id: d.id,
          name: d.name,
          type: d.type,
          room: d.room,
          room_name: d.roomName,
          on: Boolean(d.on),
          watts: Number((d.watts ?? 0).toFixed(2)),
          idle_watts: Number((d.idle ?? 0).toFixed(2)),
          kwh: Number((d.kwh ?? 0).toFixed(4)),
          cost: Number((d.cost ?? 0).toFixed(4)),
          battery: d.capacity ? Number((d.battery ?? 100).toFixed(1)) : null,
          waste: Boolean(d.waste),
          alerts: d.alerts ?? [],
        }));
      const byDay = new Map<string, { day: string; kwh: number; cost: number }>();
      for (const row of data.history ?? []) {
        if (roomFilter && row.room !== roomFilter) continue;
        const entry = byDay.get(row.day) ?? { day: row.day, kwh: 0, cost: 0 };
        entry.kwh += Number(row.kwh ?? 0);
        entry.cost += Number(row.cost ?? 0);
        byDay.set(row.day, entry);
      }
      const daily_history = [...byDay.values()]
        .sort((a, b) => a.day.localeCompare(b.day))
        .slice(-7)
        .map((d) => ({ day: d.day, kwh: Number(d.kwh.toFixed(4)), cost: Number(d.cost.toFixed(4)) }));
      return { total: data.total, alerts: data.alerts ?? [], devices, daily_history };
    }
    case 'update_energy_config': {
      check_edit_permission(home, role);
      return saveEnergyConfig(home, key, m, k);
    }
    case 'get_energy_config': {
      check_edit_permission(home, role);
      return readEnergyConfig(home, key, m);
    }
    case 'diagnose_automation': {
      check_edit_permission(home, role);
      const kind: 'automations' | 'scenes' = k.kind === 'scenes' ? 'scenes' : 'automations';
      const targetId = String(k.target_id ?? '');
      const rec =
        kind === 'scenes'
          ? repo.read_scenes(key)[targetId]
          : repo.read_automations(key).find((r) => r.id === targetId);
      if (!rec) return { ok: false, error: '未找到指定场景或自动化规则' };
      const workspace = rec.program ?? fromRecord(kind, rec);
      const studioState = readMeasuredStudio(home, key, m);
      return compileWorkspace(
        home,
        key,
        studioState,
        { kind, id: targetId, workspace, name: rec.name, runDynamic: true },
      );
    }
  }
  check_edit_permission(home, role);
  switch (call.tool) {
    case 'update_device_settings': {
      const patch: Row = {};
      if (k.power_on_behavior != null) patch.power_on_behavior = String(k.power_on_behavior);
      if (k.sim_fault !== undefined) patch.sim_fault = k.sim_fault === 'none' ? null : k.sim_fault;
      if (k.pin_manual !== undefined) patch.pin_manual = Boolean(k.pin_manual);
      if (k.name != null) patch.name = String(k.name);
      if (k.room_id != null) patch.room_id = String(k.room_id);
      if (k.x != null && k.y != null) {
        patch.x = Number(k.x);
        patch.y = Number(k.y);
      }
      if (k.angle != null) patch.angle = Number(k.angle);
      return update_device(home, key, m, String(k.device_id ?? ''), patch, role);
    }
    case 'trigger_scene':
      return trigger_scene(
        home,
        key,
        m,
        a[2],
        role,
        k.active_room,
        false,
        null,
        k.actor_id,
        k.force_whole_home,
      );
    case 'exit_activity':
      return exit_activity(home, key, m, a[2], role);
    case 'upsert_scene':
      return upsert_scene(home, key, a[1], role);
    case 'delete_scene':
      return delete_scene(home, key, a[1], role);
    case 'upsert_automation':
      return upsert_automation(home, key, a[1], role);
    case 'save_studio_automation': {
      const rawId = String(a[0] ?? '').trim();
      const updated = a[1];
      if (!updated?.program) throw new Problem('缺少流程定义', 400);
      const id = !rawId || rawId === '__new__' ? 'rule_' + token(6) : rawId;
      validateProgram(updated.program);
      const studioState = readMeasuredStudio(home, key, m);
      const report = compileWorkspace(home, key, studioState, {
        kind: 'automations',
        id,
        workspace: updated.program,
        name: updated.name,
        runDynamic: false,
      });
      if (!report.ok) {
        const firstErr = report.diagnostics.find((d: any) => d.severity === 'error');
        throw new Problem(firstErr?.message ?? '自动化流程编译未通过', 400);
      }
      const saved: Row = {
        ...updated,
        id,
        enabled: updated.enabled !== false,
        manual_policy: updated.program.manual_policy === 'takeover' ? 'takeover' : 'yield',
        trigger: updated.trigger ?? { kind: 'program' },
        action_type: updated.action_type ?? 'program',
        actions: updated.actions ?? [],
        conditions: updated.conditions ?? [],
        programId: token(8),
      };
      home.repo.save_automation(key, id, saved);
      home.repo.db
        .prepare("UPDATE studio SET state=json_set(state,'$.active',json('true')) WHERE plan=?")
        .run(key);
      return {
        ok: true,
        id,
        name: saved.name,
        enabled: saved.enabled,
        warnings: report.warningCount,
        diagnostics: report.diagnostics,
      };
    }
    case 'simulate_automation': {
      const kind: 'automations' | 'scenes' = k.kind === 'scenes' ? 'scenes' : 'automations';
      const targetId = String(k.target_id ?? '');
      const rec =
        kind === 'scenes'
          ? repo.read_scenes(key)[targetId]
          : repo.read_automations(key).find((r) => r.id === targetId);
      if (!rec) return { ok: false, error: '未找到指定场景或自动化规则' };
      const workspace = rec.program ?? fromRecord(kind, rec);
      const studioState = readMeasuredStudio(home, key, m);
      return runSandboxScenario(home, key, studioState, {
        workspace,
        isScene: kind === 'scenes',
        scenario: k.scenario && typeof k.scenario === 'object' ? k.scenario : undefined,
      });
    }
    case 'delete_automation':
      return delete_automation(home, key, a[1], role);
    case 'update_environment':
      return update_environment(home, key, m, a[2]);
    case 'member_event':
      return member_event(home, key, m, a[2], a[3], role);
    case 'apply_member_comfort':
      return apply_member_comfort(home, key, m, a[2], k.room_id, role);
    case 'run_home_inspection':
      return run_home_inspection(home, key, m, k.force);
    default:
      throw new Problem('未定义的接口动作。', 404);
  }
}
export class Inference {
  private queue: Promise<unknown> = Promise.resolve();
  private worker: ReturnType<typeof start> | null = null;
  private llmConfig: Row | null = null;
  run(req: Row, tool?: (call: Row) => Row): Promise<Row> {
    const task = this.queue.then(async () => {
      const fresh = !this.worker;
      const w = (this.worker ??= start());
      const timer = setTimeout(() => w.child.kill(), 90000);
      try {
        if (fresh && this.llmConfig) {
          w.send({ set_llm_config: this.llmConfig });
          await w.lines.next();
        }
        w.send(req);
        while (true) {
          const { value, done } = await w.lines.next();
          if (done) throw Error('Inference worker stopped');
          const msg = JSON.parse(value);
          if (msg.error) throw new Problem(msg.error, msg.status);
          if (!msg.tool) return msg.value;
          try {
            w.send(tool!(msg));
          } catch (e: any) {
            w.send({ error: e.message, status: e.status });
          }
        }
      } catch (e) {
        if (!(e instanceof Problem)) {
          w.child.kill();
          this.worker = null;
        }
        throw e;
      } finally {
        clearTimeout(timer);
      }
    });
    this.queue = task.catch(() => {});
    return task;
  }
  async setLlmConfig(cfg: Row): Promise<Row> {
    this.llmConfig = { ...cfg };
    if (!this.worker) return this.run({ status: true });
    return this.run({ set_llm_config: this.llmConfig });
  }
  async testLlm(): Promise<Row> {
    return this.run({ test_llm: true });
  }
  async listLlmModels(cfg: Row = {}): Promise<Row> {
    return this.run({ list_llm_models: cfg });
  }
  chat(home: Home, key: string, role: string, body: Row, session: string, validate: () => void) {
    const { repo } = home;
    const visible = () => (role === 'guest' ? project_snapshot(home, key, role) : repo.read_model(key));
    return this.run({ key, role, body, session, model: visible() }, (msg) => {
      validate();
      return repo.transaction(() => ({
        value: invoke(home, key, role, repo.read_model(key), msg),
        model: visible(),
      }));
    });
  }
  close() {
    this.worker?.child.kill();
  }
}
function start() {
  const python =
    process.env.HOME_AI_PYTHON ||
    (existsSync('/opt/miniconda3/bin/python') ? '/opt/miniconda3/bin/python' : 'python3');
  const child = spawn(python, ['-B', '-u', '-m', 'ai_service.worker'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  child.on('error', console.error);
  child.stdin.on('error', () => {});
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return { child, lines, send: (data: Row) => child.stdin.write(JSON.stringify(data) + '\n') };
}
