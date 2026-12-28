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
      return repo.query_events_sql(
        key,
        a[1],
        role === 'guest' ? project_snapshot(home, key, role, m).plan.items.map((i) => i.id) : null,
        k.max_rows,
      );
    case 'check_edit_permission':
      return check_edit_permission(home, role);
    case 'create_confirm_token':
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
  }
  check_edit_permission(home, role);
  switch (call.tool) {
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
  run(req: Row, tool?: (call: Row) => Row): Promise<Row> {
    const task = this.queue.then(async () => {
      const w = (this.worker ??= start());
      const timer = setTimeout(() => w.child.kill(), 90000);
      try {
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
