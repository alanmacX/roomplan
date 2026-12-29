import { type NodeBlock as Block, child, indexWorkspace } from '../../shared/program.ts';
import { type Row, type Home, Problem, room_for_item } from '../domain.ts';
import { is_room_private } from '../control/projection.ts';
import { get_types, valid_cap_value } from '../device/registry.ts';
import { readDeviceCapability } from '../device/contract.ts';
import { execute_action_batch } from '../control/service.ts';
import { _conditions_match } from '../strategy/automation.ts';
import { _current_hour } from '../strategy/climate.ts';
import { _item_matches_scope, trigger_scene } from '../strategy/scenes.ts';

const operations: Record<string, (a: any, b: any) => any> = {
  ADD: (a, b) => Number(a) + Number(b),
  MINUS: (a, b) => a - b,
  MULTIPLY: (a, b) => a * b,
  DIVIDE: (a, b) => {
    if (Number(b) === 0) throw Error('除数不能为 0');
    return Number(a) / Number(b);
  },
  POWER: (a, b) => a ** b,
  EQ: (a, b) => a === b,
  NEQ: (a, b) => a !== b,
  LT: (a, b) => a < b,
  LTE: (a, b) => a <= b,
  GT: (a, b) => a > b,
  GTE: (a, b) => a >= b,
};
function verify(v: any) {
  if (typeof v === 'boolean' || Number.isFinite(v) || (typeof v === 'string' && v.length <= 512)) return v;
  throw Error('无效数值或找不到数据');
}
export function advance(home: Home, key: string, m: Row, s: Row, time: number, manual = '', debug = false) {
  const nodes = indexWorkspace(s.workspace);
  const roots: Block[] = s.workspace.blocks?.blocks ?? [];
  const jobs: Row[] = s.jobs;
  const memory: Row = (s.memory ??= {});
  const sharedVars: Row = (s.sharedVars ??= {});
  const evals: Row | null = debug ? (s.evals ??= {}) : null;
  const recordEval = (id: string, val: any, ok?: boolean) => {
    if (evals) evals[id] = { value: val, ok: ok ?? (typeof val === 'boolean' ? val : undefined) };
  };
  const seasonSun: Record<string, [number, number]> = {
    春: [6 * 60 + 15, 18 * 60 + 15],
    夏: [5 * 60 + 30, 19 * 60 + 15],
    秋: [6 * 60 + 30, 17 * 60 + 45],
    冬: [7 * 60 + 15, 17 * 60],
  };
  const minute = () =>
    m.climate.sim_hour != null
      ? Math.floor(m.climate.sim_hour * 60 + 1e-8) % 1440
      : new Date(time).getHours() * 60 + new Date(time).getMinutes();
  const slot = (id: string): Row => (memory['block:' + id] ??= {});
  let pulse = false;
  const minutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
  const events: Row[] = m.studioEvents ?? (m.lastStudioEvent ? [m.lastStudioEvent] : []);
  let current = '',
    dirty = false,
    budget = 1000;
  const note = (message: any) => {
    s.trace.push({ id: current, time, message: String(message) });
    s.trace = s.trace.slice(-100);
  };
  const guard = (n: Block) => {
    current = n.id;
    if (--budget < 0) throw Error('执行步数超限');
  };
  const get = (dict: Row, id: string) => (Object.hasOwn(dict, id) ? dict[id] : undefined);
  function value(n: Block | undefined, local: Row): any {
    if (!n) throw Error('缺少输入');
    guard(n);
    const f = n.fields ?? {};
    const read = (name: string) => value(child(n, name), local);
    let v: any;
    switch (n.type) {
      case 'weekday': {
        const day = new Date(time).getDay();
        v =
          f.DAY === 'weekdays'
            ? day > 0 && day < 6
            : f.DAY === 'weekend'
              ? day === 0 || day === 6
              : f.DAY === ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][day];
        break;
      }
      case 'window': {
        const from = minutes(f.FROM),
          to = minutes(f.TO),
          now = minute();
        v = from < to ? now >= from && now < to : now >= from || now < to;
        break;
      }
      case 'interval': {
        const state = slot(n.id),
          ms = f.SECONDS * 1000;
        state.due ??= time + ms;
        v = time >= state.due;
        if (v) {
          state.due += ms * (1 + Math.floor((time - state.due) / ms));
          pulse = true;
        }
        break;
      }
      case 'changed':
      case 'changed_to': {
        const state = slot(n.id),
          next = read(n.type === 'changed' ? 'VALUE' : 'A'),
          expected = n.type === 'changed_to' ? read('B') : null;
        v =
          Object.hasOwn(state, 'last') && state.last !== next && (n.type === 'changed' || expected === next);
        state.last = next;
        if (v) pulse = true;
        break;
      }
      case 'held': {
        const state = slot(n.id);
        if (!read('IF')) delete state.since;
        else state.since ??= time;
        v = state.since != null && time - state.since >= f.SECONDS * 1000;
        break;
      }
      case 'between': {
        const x = read('VALUE');
        v = x >= read('MIN') && x <= read('MAX');
        break;
      }
      case 'member_state': {
        const member = m.members.find((person) => person.id === f.MEMBER);
        v =
          !!member &&
          (f.STATE === 'away'
            ? member.presence === 'away'
            : member.presence === 'home' &&
              (f.STATE === 'home' || (f.STATE === 'sleep') === !!member.sleeping));
        break;
      }
      case 'at_time':
        v = minute() === Math.round(f.HOUR * 60) % 1440;
        break;
      case 'contains':
        v = String(read('A')).includes(String(read('B')));
        break;
      case 'person_event':
      case 'member_event': {
        const state = slot(n.id);
        const event = events.findLast(
          (e) =>
            e.event === f.EVENT &&
            (n.type === 'member_event' || e.member_id === f.MEMBER) &&
            time >= e.at &&
            time - e.at < 5000 &&
            e.at > (state.at ?? 0),
        );
        v = !!event;
        if (event) {
          state.at = event.at;
          pulse = true;
        }
        break;
      }
      case 'family_state':
        v = _conditions_match(
          m,
          [['day', 'night'].includes(f.KEY) ? { kind: 'time_window', value: f.KEY } : { kind: f.KEY }],
          _current_hour(m.climate),
        );
        break;
      case 'logic_boolean':
        v = f.BOOL === 'TRUE' || f.BOOL === true;
        break;
      case 'math_number':
        v = Number(f.NUM);
        break;
      case 'text':
        v = f.TEXT;
        break;
      case 'text_join': {
        const count = n.extraState?.itemCount ?? 2;
        if (count > 32) throw Error('输入过多');
        v = Array.from({ length: count }, (_, i) => read('ADD' + i)).join('');
        break;
      }
      case 'variables_get':
        v = get(local, f.VAR.id) ?? get(s.vars, f.VAR.id) ?? 0;
        break;
      case 'logic_negate':
        v = !read('BOOL');
        break;
      case 'logic_operation':
        {
          const a = read('A'),
            b = read('B');
          v = f.OP === 'AND' ? a && b : a || b;
        }
        break;
      case 'math_arithmetic':
      case 'logic_compare':
        v = get(operations, f.OP)(read('A'), read('B'));
        break;
      case 'presence':
        v = _conditions_match(
          m,
          [{ kind: 'room_occupancy', room: f.ROOM, state: 'occupied' }],
          _current_hour(m.climate),
        );
        break;
      case 'clock':
        v = m.climate.sim_hour ?? new Date(time).getHours() + new Date(time).getMinutes() / 60;
        break;
      case 'climate':
        v = f.KEY === 'mode' ? m.mode : m.climate[f.KEY];
        break;
      case 'read_device': {
        const item = m.plan.items.find((i) => i.id === f.ID);
        v = readDeviceCapability(home, m, item, f.CAP);
        break;
      }
      case 'meter':
        v = (f.ID === '*' ? s.total : get(s.devices, f.ID))?.[f.KEY];
        break;
      case 'sun_event': {
        const [rise, set] = seasonSun[m.climate?.season] ?? [6 * 60 + 30, 18 * 60];
        const base = f.EVENT === 'sunrise' ? rise : set;
        const targetMin = (((base + Number(f.OFFSET ?? 0)) % 1440) + 1440) % 1440;
        v = minute() === targetMin;
        break;
      }
      case 'room_state': {
        const room = m.plan.rooms.find((r) => r.id === f.ROOM);
        if (f.KEY === 'occupied') v = Boolean(m.occupied?.[f.ROOM]);
        else if (f.KEY === 'sleep') v = Boolean(room?.sleep);
        else if (f.KEY === 'private') v = is_room_private(room);
        else if (f.KEY === 'manual_override') v = Boolean(m.overrides?.[f.ROOM]);
        else v = is_room_private(room);
        break;
      }
      case 'member_pref': {
        const member = m.members.find((person) => person.id === f.MEMBER);
        v = member?.[f.KEY] ?? '';
        break;
      }
      case 'math_unary': {
        const x = Number(read('NUM'));
        if (f.OP === 'ROUND') v = Math.round(x);
        else if (f.OP === 'FLOOR') v = Math.floor(x);
        else if (f.OP === 'CEIL') v = Math.ceil(x);
        else if (f.OP === 'ABS') v = Math.abs(x);
        else if (f.OP === 'RAND') v = Math.random() * x;
        else throw Error('未知数学运算');
        break;
      }
      case 'math_clamp': {
        const x = Number(read('VALUE'));
        const lo = Number(read('MIN'));
        const hi = Number(read('MAX'));
        v = Math.min(hi, Math.max(lo, x));
        break;
      }
      case 'shared_var_get':
        v = get(sharedVars, f.NAME) ?? 0;
        break;
      case 'procedures_callreturn': {
        const def = roots.find(
          (x) => x.type === 'procedures_defreturn' && x.fields?.NAME === n.extraState?.name,
        );
        if (!def) throw Error('找不到该函数');
        const fnLocal: Row = Object.fromEntries(
          (def.extraState?.params ?? []).map((p, i) => [p.id, read('ARG' + i)]),
        );
        const runSync = (start: Block | undefined, depth: number) => {
          if (depth > 32) throw Error('调用层数超限');
          for (let cur = start; cur; cur = cur.next?.block) {
            if (cur.disabledReasons?.length) continue;
            guard(cur);
            const cf = cur.fields ?? {};
            if (cur.type === 'variables_set' || cur.type === 'math_change') {
              const vid = cf.VAR.id;
              const tgt = Object.hasOwn(fnLocal, vid) ? fnLocal : s.vars;
              const nv =
                cur.type === 'math_change'
                  ? Number(get(tgt, vid) ?? 0) + Number(value(child(cur, 'DELTA'), fnLocal))
                  : value(child(cur, 'VALUE'), fnLocal);
              Object.defineProperty(tgt, vid, {
                value: verify(nv),
                enumerable: true,
                configurable: true,
                writable: true,
              });
            } else if (cur.type === 'shared_var_set') {
              sharedVars[cf.NAME] = verify(value(child(cur, 'VALUE'), fnLocal));
            } else if (cur.type === 'controls_if') {
              let i = 0;
              while (child(cur, 'IF' + i) && !value(child(cur, 'IF' + i), fnLocal)) i++;
              runSync(child(cur, child(cur, 'IF' + i) ? 'DO' + i : 'ELSE'), depth + 1);
            } else if (cur.type === 'controls_repeat_ext') {
              const times = Math.min(200, Math.max(0, Math.floor(Number(value(child(cur, 'TIMES'), fnLocal)))));
              for (let i = 0; i < times; i++) runSync(child(cur, 'DO'), depth + 1);
            } else if (cur.type === 'controls_whileUntil') {
              let loops = 0;
              while (!!value(child(cur, 'BOOL'), fnLocal) !== (cf.MODE === 'UNTIL')) {
                if (++loops > 200) throw Error('循环步数超限');
                runSync(child(cur, 'DO'), depth + 1);
              }
            }
          }
        };
        if (child(def, 'STACK')) runSync(child(def, 'STACK'), 0);
        v = value(child(def, 'RETURN'), fnLocal);
        break;
      }
      default:
        throw Error('需要表达式');
    }
    current = n.id;
    const out = verify(v);
    recordEval(n.id, out);
    return out;
  }
  const isSceneFlow = roots.some((r) => r.type === 'manual');
  const manualPolicy: 'yield' | 'takeover' = s.workspace.manual_policy === 'takeover' ? 'takeover' : 'yield';
  const blocked: Row[] | null = debug ? (s.blocked ??= []) : null;
  function recordBlocked(item: Row, act: Row, reason: string, detail: string) {
    if (blocked) {
      blocked.push({
        deviceId: item.id,
        name: item.name,
        capability: act.capability,
        value: act.value,
        reason,
        detail,
      });
    }
  }
  function filterActionsForPolicy(actions: Row[], isGroup = false): Row[] {
    const types = get_types(home);
    const out: Row[] = [];
    for (const act of actions) {
      const item = m.plan.items.find((i) => i.id === act.deviceId);
      if (!item) continue;
      const spec = types[item.type];
      const room = room_for_item(m.plan, item);
      let nextVal = act.value;
      if (item.sim_fault === 'offline' || item.sim_fault === 'timeout') {
        const msg = `设备故障/离线，已跳过 · ${item.name}`;
        note(msg);
        recordBlocked(item, act, 'sim_fault', msg);
        continue;
      }
      const ov = m.device_overrides?.[item.id];
      if (!isSceneFlow) {
        if (ov) {
          if (manualPolicy === 'takeover' && ov.kind !== 'pinned') {
            delete m.device_overrides[item.id];
            dirty = true;
            note(`接管手动设定 · ${item.name}`);
          } else {
            const msg = ov.kind === 'pinned' ? `设备已锁定手动，已跳过 · ${item.name}` : `尊重手动设定，已跳过 ${item.name}`;
            note(msg);
            recordBlocked(item, act, ov.kind === 'pinned' ? 'pinned' : 'manual_override', msg);
            continue;
          }
        }
      } else if (ov && ov.kind !== 'pinned') {
        delete m.device_overrides[item.id];
        dirty = true;
      } else if (ov?.kind === 'pinned') {
        const msg = `设备已锁定手动，已跳过 · ${item.name}`;
        note(msg);
        recordBlocked(item, act, 'pinned', msg);
        continue;
      }
      if (room?.sleep && (!isSceneFlow || isGroup)) {
        if (act.capability === 'power' && nextVal === true && ['lamp', 'switch'].includes(item.type)) {
          const msg = `卧室免打扰，已跳过开灯 · ${item.name}`;
          note(msg);
          recordBlocked(item, act, 'sleep_dnd', msg);
          continue;
        }
        if (act.capability === 'position' && Number(nextVal) > Number(item.position ?? 0)) {
          const msg = `卧室免打扰，已跳过开帘 · ${item.name}`;
          note(msg);
          recordBlocked(item, act, 'sleep_dnd', msg);
          continue;
        }
        if (['mode', 'fan_speed'].includes(act.capability) && nextVal === '强力') {
          if (spec?.caps?.[act.capability] && valid_cap_value(spec.caps[act.capability], '静音')) {
            nextVal = '静音';
            recordBlocked(item, act, 'dnd_downgraded', `卧室免打扰，已将「强力」降为「静音」 · ${item.name}`);
          } else {
            const msg = `卧室免打扰，已跳过强力档 · ${item.name}`;
            note(msg);
            recordBlocked(item, act, 'sleep_dnd', msg);
            continue;
          }
        }
      }
      out.push({ ...act, value: nextVal });
    }
    return out;
  }

  function queue(id: string, local: Row = {}, parent?: number) {
    if (jobs.length >= 32) throw Error('并行任务过多');
    jobs.push({ uid: ++s.serial, stack: [{ id, local }], parent, wake: 0, steps: 0 });
  }
  try {
    for (const root of roots) {
      if (root.disabledReasons?.length) continue;
      if (root.type === 'manual' && (manual === '__all__' || manual === root.id)) {
        if (debug) s.matched = true;
        queue(root.id);
      }
      if (root.type === 'when' && !manual) {
        current = root.id;
        pulse = false;
        const match = !!value(child(root, 'IF'), {});
        current = root.id;
        recordEval(root.id, match ? '已满足' : '未满足', match);
        if (debug) {
          note('当 · ' + (match ? '✓' : '✕'));
          if (match) s.matched = true;
        }
        const last = memory.fired ?? -Infinity;
        const shouldFire = debug
          ? match || s.forceTrigger === true
          : match && (pulse || !get(s.edges, root.id)) && time - last >= (s.workspace.cooldown ?? 0) * 1000;
        if (shouldFire) {
          if (s.workspace.policy === 'restart') jobs.length = 0;
          if (s.workspace.policy !== 'single' || !jobs.length) {
            if (isSceneFlow && !root.next?.block) {
              for (const mr of roots) {
                if (!mr.disabledReasons?.length && mr.type === 'manual') queue(mr.id);
              }
            } else {
              queue(root.id);
            }
            memory.fired = time;
          }
        }
        Object.defineProperty(s.edges, root.id, { value: match, enumerable: true, configurable: true });
      }
    }
    for (let turn = 0; turn < (debug ? 500 : 16) && jobs.length; turn++) {
      let active = false;
      for (const job of [...jobs]) {
        if (job.wake > time || jobs.some((j) => j.parent === job.uid)) continue;
        active = true;
        const frame = job.stack.pop();
        if (!frame) {
          jobs.splice(jobs.indexOf(job), 1);
          continue;
        }
        const n = nodes.get(frame.id)!;
        guard(n);
        if (!n.disabledReasons?.length && n.type === 'wait_until') {
          const ready =
            (frame.deadline == null || time < frame.deadline) && value(child(n, 'IF'), frame.local);
          if (!ready) {
            frame.deadline ??= time + n.fields!.SECONDS * 1000;
            if (time >= frame.deadline) {
              note('超时停止');
              job.stack = [];
            } else {
              job.stack.push(frame);
              job.wake = debug ? frame.deadline : Math.min(time + 300, frame.deadline);
            }
            continue;
          }
        }
        if (++job.steps > 10000 || job.stack.length > 100) throw Error('循环或调用层数超限');
        const f = n.fields ?? {},
          local = frame.local;
        const push = (b?: Block, scope = local) => {
          if (b) job.stack.push({ id: b.id, local: scope });
        };
        const read = (k: string) => {
          current = n.id;
          const v = value(child(n, k), local);
          current = n.id;
          return v;
        };
        if (!frame.waited && f.DELAY > 0 && ['set_group', 'set_device'].includes(n.type)) {
          job.stack.push({ ...frame, waited: true });
          job.wake = time + Math.min(f.DELAY, 86400) * 1000;
          continue;
        }
        push(n.next?.block);
        if (n.disabledReasons?.length) continue;
        const title = {
          when: '当',
          manual: '场景',
          show: '显示',
          wait: '等待',
          guard: '不满足时停止',
          wait_until: '等待条件',
          parallel: '并行',
          scene: '运行',
          variables_set: '变量',
          shared_var_set: '家庭变量',
          math_change: '变量',
          controls_if: '如果',
          controls_repeat_ext: '重复',
          controls_whileUntil: '循环',
          device_multi: '控制设备',
          toggle_device: '切换开关',
          step_device: '微调设备',
          set_security: '安防状态',
          set_room_policy: '房间策略',
          procedures_callnoreturn: n.extraState?.name,
        };
        if (!['set_device', 'notify', 'device_multi'].includes(n.type)) note(f.NAME ?? title[n.type] ?? n.type);
        recordEval(n.id, '已执行', true);
        switch (n.type) {
          case 'manual':
          case 'when':
            break;
          case 'wait_until':
            break;
          case 'guard':
            if (!read('IF')) {
              recordEval(n.id, '已停止', false);
              job.stack = [];
            }
            break;
          case 'notify': {
            const message = String(read('VALUE'));
            note(message);
            recordEval(n.id, message, true);
            if (!debug) {
              m.automationNotices = [...(m.automationNotices ?? []), { message, at: time }].slice(-10);
              home.repo.record_event(key, null, 'ok', message, null, 'strategy');
              dirty = true;
            }
            break;
          }
          case 'show': {
            const sv = read('VALUE');
            note(sv);
            recordEval(n.id, sv, true);
            break;
          }
          case 'shared_var_set': {
            const sv = verify(read('VALUE'));
            sharedVars[f.NAME] = sv;
            note(f.NAME + ' = ' + sv);
            recordEval(n.id, sv, true);
            break;
          }
          case 'variables_set':
          case 'math_change': {
            const id = f.VAR.id,
              target = Object.hasOwn(local, id) ? local : s.vars;
            const v =
              n.type === 'math_change' ? Number(get(target, id) ?? 0) + Number(read('DELTA')) : read('VALUE');
            Object.defineProperty(target, id, {
              value: verify(v),
              enumerable: true,
              configurable: true,
              writable: true,
            });
            note(v);
            break;
          }
          case 'controls_if': {
            let i = 0;
            while (child(n, 'IF' + i) && !read('IF' + i)) i++;
            const k = child(n, 'IF' + i) ? 'DO' + i : 'ELSE';
            note(k === 'ELSE' ? '否则' : '✓');
            recordEval(n.id, k === 'ELSE' ? '执行否则' : `命中分支 ${i + 1}`, k !== 'ELSE');
            push(child(n, k));
            break;
          }
          case 'controls_repeat_ext':
          case 'controls_whileUntil': {
            const repeat = n.type === 'controls_repeat_ext';
            const count = repeat ? (frame.left ?? Math.floor(read('TIMES'))) : 0;
            if (repeat ? count > 0 : !!read('BOOL') !== (f.MODE === 'UNTIL')) {
              if (n.next?.block) job.stack.pop();
              job.stack.push({ ...frame, left: count - 1 });
              push(child(n, 'DO'));
            }
            break;
          }
          case 'wait': {
            const ms = Number(read('SECONDS')) * 1000;
            if (!Number.isFinite(ms) || ms < 0 || ms > 86400000) throw Error('等待时间超出范围');
            job.wake = time + ms;
            break;
          }
          case 'parallel':
            for (const k of ['A', 'B']) {
              const branch = child(n, k);
              if (branch) queue(branch.id, { ...local }, job.uid);
            }
            break;
          case 'procedures_callnoreturn': {
            const def = roots.find(
              (x) => x.type === 'procedures_defnoreturn' && x.fields?.NAME === n.extraState.name,
            );
            if (!def) throw Error('找不到该子流程');
            const args = Object.fromEntries(
              (def.extraState?.params ?? []).map((p, i) => [p.id, read('ARG' + i)]),
            );
            push(child(def, 'STACK'), args);
            break;
          }
          case 'scene':
            trigger_scene(home, key, m, f.ID);
            dirty = true;
            break;
          case 'set_group': {
            const v = read('VALUE'),
              types = get_types(home);
            const actions = m.plan.items
              .filter((i) => {
                const spec = types[i.type];
                return (
                  spec?.caps &&
                  Object.hasOwn(spec.caps, f.CAP) &&
                  i.type !== 'lock' &&
                  spec.risk_level !== 'high' &&
                  f.CAP !== 'locked' &&
                  (f.ROLE === 'all' || spec.automation_roles?.includes(f.ROLE)) &&
                  _item_matches_scope(m.plan, i, f.SCOPE)
                );
              })
              .map((i) => ({ deviceId: i.id, capability: f.CAP, value: v }));
            const allowed = filterActionsForPolicy(actions, true);
            if (allowed.length) {
              execute_action_batch(home, key, m, allowed, 'admin', 'strategy', '自动化');
              dirty = true;
            }
            note(allowed.length);
            break;
          }
          case 'set_device': {
            const item = m.plan.items.find((i) => i.id === f.ID);
            const spec = get_types(home)[item?.type];
            if (
              !item ||
              !spec ||
              spec.risk_level === 'high' ||
              item.type === 'lock' ||
              f.CAP === 'locked' ||
              !Object.hasOwn(spec.caps, f.CAP)
            )
              throw Error('设备不存在或需要确认');
            const v = read('VALUE');
            const allowed = filterActionsForPolicy([{ deviceId: f.ID, capability: f.CAP, value: v }]);
            if (allowed.length) {
              execute_action_batch(home, key, m, allowed, 'admin', 'strategy', '自动化');
              note(item.name + ' · ' + (spec.cap_meta?.[f.CAP]?.label || f.CAP) + ' = ' + allowed[0].value);
              dirty = true;
            }
            break;
          }
          case 'device_multi': {
            const item = m.plan.items.find((i) => i.id === f.ID);
            const spec = get_types(home)[item?.type];
            if (!item || !spec || spec.risk_level === 'high' || item.type === 'lock')
              throw Error('设备不存在或需要确认');
            const caps: string[] = Array.isArray(n.extraState?.caps) ? n.extraState.caps : [];
            const batch: Row[] = [];
            for (const cap of caps) {
              if (cap === 'locked' || !Object.hasOwn(spec.caps, cap))
                throw Error('设备不支持该属性: ' + cap);
              batch.push({ deviceId: f.ID, capability: cap, value: read('VAL_' + cap) });
            }
            const allowed = filterActionsForPolicy(batch);
            if (allowed.length) {
              execute_action_batch(home, key, m, allowed, 'admin', 'strategy', '自动化');
              note(
                item.name +
                  ' · ' +
                  allowed
                    .map((a) => `${spec.cap_meta?.[a.capability]?.label || a.capability}=${a.value}`)
                    .join('，'),
              );
              dirty = true;
            }
            break;
          }
          case 'toggle_device': {
            const item = m.plan.items.find((i) => i.id === f.ID);
            const spec = get_types(home)[item?.type];
            if (!item || !spec || spec.risk_level === 'high' || item.type === 'lock')
              throw Error('设备不存在或需要确认');
            const cap = Object.hasOwn(spec.caps, 'power')
              ? 'power'
              : Object.hasOwn(spec.caps, 'position')
                ? 'position'
                : null;
            if (!cap) throw Error('该设备不支持切换开关');
            const nextVal = cap === 'power' ? !item.power : Number(item.position ?? 0) > 0 ? 0 : 80;
            const allowed = filterActionsForPolicy([{ deviceId: f.ID, capability: cap, value: nextVal }]);
            if (allowed.length) {
              execute_action_batch(home, key, m, allowed, 'admin', 'strategy', '自动化');
              const fv = allowed[0].value;
              note(item.name + ' · 切换为 ' + (cap === 'power' ? (fv ? '开启' : '关闭') : fv + '%'));
              recordEval(n.id, cap === 'power' ? (fv ? '开启' : '关闭') : fv + '%', true);
              dirty = true;
            }
            break;
          }
          case 'step_device': {
            const item = m.plan.items.find((i) => i.id === f.ID);
            const spec = get_types(home)[item?.type];
            if (!item || !spec || spec.risk_level === 'high' || item.type === 'lock' || f.CAP === 'locked')
              throw Error('设备不存在或需要确认');
            const meta = spec.cap_meta?.[f.CAP];
            const dom = spec.caps?.[f.CAP];
            if (!dom || typeof dom[0] !== 'number') throw Error('该属性不支持增减');
            const min = meta?.min ?? dom[0];
            const max = meta?.max ?? dom[1];
            const cur = Number(item[f.CAP] ?? meta?.default ?? min);
            const delta = Number(read('DELTA'));
            const nextVal = Math.min(max, Math.max(min, cur + (f.DIR === 'down' ? -delta : delta)));
            const allowed = filterActionsForPolicy([{ deviceId: f.ID, capability: f.CAP, value: nextVal }]);
            if (allowed.length) {
              execute_action_batch(home, key, m, allowed, 'admin', 'strategy', '自动化');
              note(`${item.name} · ${meta?.label || f.CAP} → ${allowed[0].value}${meta?.unit || ''}`);
              recordEval(n.id, `${allowed[0].value}${meta?.unit || ''}`, true);
              dirty = true;
            }
            break;
          }
          case 'set_security': {
            if (!['disarmed', 'armed', 'night'].includes(f.STATE)) throw Error('无效安防状态');
            m.security = f.STATE;
            dirty = true;
            const secNames = { disarmed: '撤防', armed: '离家警戒', night: '夜间警戒' };
            note('安防 → ' + secNames[f.STATE]);
            recordEval(n.id, secNames[f.STATE], true);
            break;
          }
          case 'set_room_policy': {
            const room = m.plan.rooms.find((r) => r.id === f.ROOM);
            if (!room) throw Error('找不到目标房间');
            if (f.ACTION === 'dnd_on') room.sleep = true;
            else if (f.ACTION === 'dnd_off') room.sleep = false;
            else if (f.ACTION === 'private_on') {
              room.private = true;
              if (m.guest_pass?.allowed_rooms)
                m.guest_pass.allowed_rooms = m.guest_pass.allowed_rooms.filter((rid: string) => rid !== room.id);
            } else if (f.ACTION === 'private_off') room.private = false;
            else throw Error('无效房间策略');
            dirty = true;
            note(room.name + ' · 策略已更新');
            recordEval(n.id, f.ACTION, true);
            break;
          }
          default:
            throw Error('需要动作');
        }
      }
      if (!active) {
        if (!debug) break;
        const next = Math.min(...jobs.filter((j) => j.wake > time).map((j) => j.wake));
        if (!Number.isFinite(next)) break;
        time = next;
      }
    }
    if (debug && jobs.length) throw Error('调试步数超限');
    if (dirty) home.repo.write_model(key, m);
  } catch (e: any) {
    throw new Problem(JSON.stringify({ id: current, message: e.message, trace: s.trace.slice(-20) }));
  }
}
