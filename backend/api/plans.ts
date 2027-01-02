import { evaluate_ambient_and_occupancy } from '../strategy/occupancy.ts';
import { studioTick } from '../studio/service.ts';
import { type Row, type Home, Problem, hasValue, contains, take, integer } from '../domain.ts';
import { update_environment } from '../strategy/engine.ts';
import { sync_live_weather } from '../strategy/climate.ts';
import { run_home_inspection, apply_inspection } from '../strategy/scheduler.ts';
import {
  upsert_scene,
  delete_scene,
  reset_scene,
  exit_activity,
  trigger_scene,
} from '../strategy/scenes.ts';
import {
  resolve_conflict,
  set_active_member,
  upsert_member,
  delete_member,
  member_event,
} from '../strategy/household.ts';
import { upsert_automation, delete_automation, reset_automations } from '../strategy/rule_schema.ts';
import {
  replace_plan,
  remove_device,
  add_device_to_room,
  update_device,
  save_walls,
  import_items_batch,
} from '../control/assets.ts';
import { check_room_access, guest_events, project_snapshot } from '../control/projection.ts';
import { undo_change, dispatch_command, execute_confirmed_token, _find_item } from '../control/service.ts';
import {
  create_guest_pass,
  update_guest_pass,
  revoke_guest_pass,
  submit_guest_request,
  review_guest_request,
} from '../control/guests.ts';
function matchRoute(pattern: string, action: string) {
  return new RegExp('^' + pattern + '$').exec(action);
}
export function planAction(
  home: Home,
  key: string,
  m: Row,
  action: string,
  method: string,
  body: Row,
  query: Row,
  role: string,
): Row {
  const ambient = evaluate_ambient_and_occupancy.bind(null, home);
  let snap: any;
  if (!action) {
    if (method === 'GET') {
      return project_snapshot(home, key, role, m);
    }
    if (method === 'PUT') {
      const warn = replace_plan(home, key, m, body, role, ambient);
      snap = project_snapshot(home, key, role);
      if (hasValue(warn)) {
        snap.warning = warn;
      }
      return snap;
    }
  }
  let item: any;
  if (action === 'import/preview' && method === 'POST') {
    return import_items_batch(home, key, m, body, role, true) as Row;
  }
  if (action === 'import' && method === 'POST') {
    const count = import_items_batch(home, key, m, body, role, false);
    return { imported: count, snapshot: project_snapshot(home, key, role) };
  }
  if (action === 'devices' && method === 'POST') {
    item = add_device_to_room(home, key, m, body, role, ambient);
    return { item: item, snapshot: project_snapshot(home, key, role) };
  }
  if (action === 'walls' && method === 'PUT') {
    save_walls(home, key, m, body.walls, role);
    return { snapshot: project_snapshot(home, key, role) };
  }
  let info: any;
  if (action === 'scene' && method === 'POST') {
    info = trigger_scene(
      home,
      key,
      m,
      String(body.mode ?? 'normal'),
      role,
      body.active_room,
      hasValue(body.preview ?? false),
      undefined,
      body.actor_id,
      hasValue(body.force_whole_home ?? false),
    );
    const sim_model = take(info, 'sim_model');
    return { ...info, ...project_snapshot(home, key, role, sim_model) };
  }
  let saved: any;
  if (action === 'scenes') {
    if (method === 'GET') {
      return { scenes: home.repo.read_scenes(key) };
    }
    if (method === 'POST') {
      saved = upsert_scene(home, key, body, role);
      return { scene: saved, snapshot: project_snapshot(home, key, role) };
    }
  }
  const scene_reset = matchRoute('scenes/([A-Za-z0-9_-]{1,80})/reset', action);
  if (scene_reset && method === 'POST') {
    const restored = reset_scene(home, key, m, scene_reset[1], role);
    return { scene: restored, snapshot: project_snapshot(home, key, role) };
  }
  const scene_exit = matchRoute('scenes/([A-Za-z0-9_-]{1,80})/exit', action);
  if (scene_exit && method === 'POST') {
    info = exit_activity(home, key, m, scene_exit[1], role);
    return { ...info, snapshot: project_snapshot(home, key, role) };
  }
  const scene_del = matchRoute('scenes/([A-Za-z0-9_-]{1,80})', action);
  if (scene_del && method === 'DELETE') {
    delete_scene(home, key, scene_del[1], role);
    return project_snapshot(home, key, role);
  }
  const scene_trig = matchRoute('scenes/([A-Za-z0-9_-]{1,80})/trigger', action);
  if (scene_trig && method === 'POST') {
    const is_prev = hasValue(body.preview ?? false);
    info = trigger_scene(
      home,
      key,
      m,
      scene_trig[1],
      role,
      body.active_room,
      is_prev,
      body.draft,
      body.actor_id,
      hasValue(body.force_whole_home ?? false),
    );
    const sim_m = take(info, 'sim_model');
    snap = project_snapshot(home, key, role, hasValue(is_prev) ? sim_m : null);
    return { ...info, snapshot: snap };
  }
  if (action === 'automations') {
    if (method === 'GET') {
      return { automations: home.repo.read_automations(key) };
    }
    if (method === 'POST') {
      saved = upsert_automation(home, key, body, role);
      return { automation: saved, snapshot: project_snapshot(home, key, role) };
    }
  }
  if (action === 'automations/reset' && method === 'POST') {
    const rules = reset_automations(home, key, role);
    return { automations: rules, snapshot: project_snapshot(home, key, role) };
  }
  const auto_del = matchRoute('automations/([A-Za-z0-9_-]{1,80})', action);
  if (auto_del && method === 'DELETE') {
    delete_automation(home, key, auto_del[1], role);
    return project_snapshot(home, key, role);
  }
  if (action === 'weather/sync' && method === 'POST') {
    const w = sync_live_weather(home, key, m, undefined, body.reading);
    return { weather: w, snapshot: project_snapshot(home, key, role) };
  }
  if (action === 'environment' && method === 'POST') {
    update_environment(home, key, m, body);
    return project_snapshot(home, key, role);
  }
  if (action === 'members/active' && method === 'POST') {
    info = set_active_member(home, key, m, String(body.member_id ?? ''), role, false);
    return { ...info, snapshot: project_snapshot(home, key, role) };
  }
  if (action === 'members' && method === 'POST') {
    const mb = upsert_member(home, key, m, body, role);
    return { member: mb, snapshot: project_snapshot(home, key, role) };
  }
  const mb_ev = matchRoute('members/([A-Za-z0-9_-]{1,80})/event', action);
  if (mb_ev && method === 'POST') {
    info = member_event(home, key, m, mb_ev[1], String(body.event ?? ''), role);
    return { ...info, snapshot: project_snapshot(home, key, role) };
  }
  const mb_del = matchRoute('members/([A-Za-z0-9_-]{1,80})', action);
  if (mb_del && method === 'DELETE') {
    delete_member(home, key, m, mb_del[1], role);
    return project_snapshot(home, key, role);
  }
  if (action === 'conflict/resolve' && method === 'POST') {
    info = resolve_conflict(home, key, m, hasValue(body.accept), role);
    return { ...info, snapshot: project_snapshot(home, key, role) };
  }
  if (action === 'guest/pass') {
    if (method === 'POST') {
      const gp = create_guest_pass(home, key, m, body, role);
      if (hasValue(gp.linked_scene_id) && contains(home.repo.read_scenes(key), gp.linked_scene_id)) {
        trigger_scene(home, key, m, gp.linked_scene_id, role);
      }
      return { guest_pass: gp, snapshot: project_snapshot(home, key, role) };
    }
    if (method === 'PATCH') {
      const gp = update_guest_pass(home, key, m, body, role);
      return { guest_pass: gp, snapshot: project_snapshot(home, key, role) };
    }
    if (method === 'DELETE') {
      const linked = revoke_guest_pass(home, key, m, role);
      if (linked && contains(m.active_activities || {}, linked)) {
        exit_activity(home, key, m, linked, role);
      }
      return project_snapshot(home, key, role);
    }
  }
  let req: any;
  if (action === 'guest/requests' && method === 'POST') {
    req = submit_guest_request(home, key, m, body);
    return { request: req, snapshot: project_snapshot(home, key, role) };
  }
  const g_rev = matchRoute('guest/requests/([A-Za-z0-9_-]{1,80})/review', action);
  if (g_rev && method === 'POST') {
    req = review_guest_request(home, key, m, g_rev[1], hasValue(body.approve), role);
    return { request: req, snapshot: project_snapshot(home, key, role) };
  }
  const undo_m = matchRoute('undo/([A-Za-z0-9_-]{1,80})', action);
  if (undo_m && method === 'POST') {
    info = undo_change(home, key, m, undo_m[1], role);
    return { ...info, snapshot: project_snapshot(home, key, role) };
  }
  if (action === 'inspect' && method === 'POST') {
    const alert = run_home_inspection(home, key, m, true);
    return { alert: alert, snapshot: project_snapshot(home, key, role) };
  }
  if (action === 'inspect/apply' && method === 'POST') {
    info = apply_inspection(home, key, m, role);
    return { ...info, snapshot: project_snapshot(home, key, role) };
  }
  if (action === 'inspect/dismiss' && method === 'POST') {
    m.inspection_alert = null;
    home.repo.write_model(key, m);
    return project_snapshot(home, key, role);
  }
  if (action === 'butler/confirm' && method === 'POST') {
    const confirmed = execute_confirmed_token(home, key, m, String(body.confirm_token ?? ''), role, (sc) =>
      trigger_scene(
        home,
        key,
        m,
        sc.mode,
        role,
        sc.active_room,
        undefined,
        undefined,
        sc.actor_id,
        hasValue(sc.force_whole_home ?? false),
      ),
    );
    return { ...confirmed, snapshot: project_snapshot(home, key, role) };
  }
  let events: any;

  if (action === 'logs' && method === 'GET') {
    let limit: any;
    try {
      limit = integer((query.limit ?? ['80'])[0]);
    } catch (error) {
      limit = 80;
    }
    limit = Math.max(1, Math.min(200, limit));
    const dev_filter = ((query.device_id ?? [''])[0] || '').trim() || null;
    const src_filter = ((query.source ?? [''])[0] || '').trim() || null;
    if (role === 'guest') {
      snap = project_snapshot(home, key, role);
      const allowed_ids = snap.plan.items.map((it) => it.id);
      events = home.repo.query_events(key, dev_filter, limit, allowed_ids);
      events = guest_events(events, new Set<any>(allowed_ids), m.plan?.rooms || [], m.members || []);
    } else {
      events = home.repo.query_events(key, dev_filter, limit);
    }
    if (hasValue(src_filter)) {
      events = events.filter((ev) => ev.source === src_filter);
    }
    return { events: events, actor_ttl_sec: 3600, role: role };
  }
  const dev_match = matchRoute('devices/([A-Za-z0-9_-]{1,80})(?:/(history|state-logs|command))?', action);
  if (dev_match) {
    let [dev_id, leaf] = dev_match.slice(1);
    if (leaf === 'command' && method === 'POST') {
      const detail = dispatch_command(home, key, m, dev_id, body, role, ambient, body.actor_id);
      return { ...detail, snapshot: project_snapshot(home, key, role) };
    }
    if (['history', 'state-logs'].includes(leaf) && method === 'GET') {
      item = _find_item(m, dev_id);
      check_room_access(home, role, m.plan, item, m.guest_pass);
      if (role === 'guest') {
        const visible = new Set<any>(project_snapshot(home, key, role).plan.items.map((it) => it.id));
        if (!visible.has(dev_id)) {
          throw new Problem('访客模式无权查看该设备记录。', 403);
        }
        events = guest_events(home.repo.query_events(key, dev_id, 40), visible, m.plan?.rooms || [], m.members || []);
      } else {
        events = home.repo.query_events(key, dev_id, 40);
      }
      return { events: events };
    }
    if (leaf == null && method === 'PUT') {
      item = update_device(home, key, m, dev_id, body, role, ambient);
      if (hasValue(body.telemetry) || hasValue(body.trigger_event)) {
        studioTick(home, key, Date.now(), true);
      }
      return { item: item, snapshot: project_snapshot(home, key, role) };
    }
    if (leaf == null && method === 'DELETE') {
      const force = ['1', 'true'].includes((query.force ?? ['0'])[0]);
      remove_device(home, key, m, dev_id, role, force, ambient);
      return project_snapshot(home, key, role);
    }
  }
  throw new Problem('未定义的接口动作。', 404);
}
