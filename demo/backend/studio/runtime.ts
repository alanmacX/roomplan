import { type NodeBlock as Block, child, indexWorkspace } from '../../shared/program.ts';
import { type Row, type Home, Problem, room_for_item } from '../domain.ts';
import { is_room_private } from '../control/projection.ts';
import { get_types, valid_cap_value } from '../device/registry.ts';
import { readDeviceCapability, readDeviceCapabilitySafe } from '../device/contract.ts';
import { execute_action_batch } from '../control/service.ts';
import { _conditions_match } from '../strategy/automation.ts';
import { _current_hour } from '../strategy/climate.ts';
import { _item_matches_scope, trigger_scene } from '../strategy/scenes.ts';
import { type ArbitrationIntent, pushAutomationNotice } from './arbiter.ts';

const OFFLINE_UNAVAILABLE = Symbol('offline_unavailable');
const toBool = (x: any) => (x === OFFLINE_UNAVAILABLE ? false : Boolean(x));

const operations: Record<string, (a: any, b: any) => any> = {
  ADD: (a, b) => {
    if (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE) throw Error('目标设备离线，无法参与数值计算');
    return Number(a) + Number(b);
  },
  MINUS: (a, b) => {
    if (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE) throw Error('目标设备离线，无法参与数值计算');
    return a - b;
  },
  MULTIPLY: (a, b) => {
    if (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE) throw Error('目标设备离线，无法参与数值计算');
    return a * b;
  },
  DIVIDE: (a, b) => {
    if (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE) throw Error('目标设备离线，无法参与数值计算');
    if (Number(b) === 0) throw Error('除数不能为 0');
    return Number(a) / Number(b);
  },
  POWER: (a, b) => {
    if (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE) throw Error('目标设备离线，无法参与数值计算');
    return a ** b;
  },
  EQ: (a, b) => (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE ? false : a === b),
  NEQ: (a, b) => (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE ? false : a !== b),
  LT: (a, b) => (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE ? false : a < b),
  LTE: (a, b) => (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE ? false : a <= b),
  GT: (a, b) => (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE ? false : a > b),
  GTE: (a, b) => (a === OFFLINE_UNAVAILABLE || b === OFFLINE_UNAVAILABLE ? false : a >= b),
};
function verify(v: any) {
  if (v === OFFLINE_UNAVAILABLE) return v;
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
        if (next === OFFLINE_UNAVAILABLE) {
          v = false;
          break;
        }
        v =
          Object.hasOwn(state, 'last') && state.last !== next && (n.type === 'changed' || expected === next);
        state.last = next;
        if (v) pulse = true;
        break;
      }
      case 'held': {
        const state = slot(n.id);
        if (!toBool(read('IF'))) delete state.since;
        else state.since ??= time;
        v = state.since != null && time - state.since >= f.SECONDS * 1000;
        break;
      }
      case 'between': {
        const x = read('VALUE'),
          lo = read('MIN'),
          hi = read('MAX');
        if (x === OFFLINE_UNAVAILABLE || lo === OFFLINE_UNAVAILABLE || hi === OFFLINE_UNAVAILABLE) {
          v = false;
          break;
        }
        v = x >= lo && x <= hi;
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
      case 'geofence_distance': {
        const who = String(f.WHO ?? 'any');
        const op = String(f.OP ?? 'LTE');
        const meters = Number(f.METERS ?? 1500);
        const dir = String(f.DIR ?? 'any');
        const allTrackers = (m.plan?.items ?? []).filter((it: Row) => it.type === 'phone_tracker');
        const memberStateSample = (mb: Row) =>
          mb.presence === 'home'
            ? { d: 15, toward: false }
            : mb.presence === 'arriving'
              ? { d: 800, toward: true }
              : { d: 3200, toward: false };
        const matchOne = (sample: { d: number; toward: boolean }) => {
          const distOk = op === 'GTE' ? sample.d >= meters : sample.d <= meters;
          const dirOk =
            dir === 'any' ? true : dir === 'approaching' ? sample.toward === true : sample.toward === false;
          return distOk && dirOk;
        };
        const isOffline = (it: Row) => it.sim_fault === 'offline' || it.sim_fault === 'timeout';
        if (who === 'all') {
          const members: Row[] = m.members ?? [];
          if (members.length) {
            v = members.every((mb) => {
              const bound = allTrackers.find((t: Row) => t.owner_member === mb.id);
              if (bound) {
                if (isOffline(bound)) return false;
                return matchOne({
                  d: Number(bound.distance_m ?? 20),
                  toward: Boolean(bound.moving_toward_home ?? false),
                });
              }
              return matchOne(memberStateSample(mb));
            });
          } else {
            const online = allTrackers.filter((t: Row) => !isOffline(t));
            v =
              online.length > 0 &&
              online.every((t: Row) =>
                matchOne({ d: Number(t.distance_m ?? 20), toward: Boolean(t.moving_toward_home ?? false) }),
              );
          }
        } else {
          const targets =
            who === 'any' ? allTrackers : allTrackers.filter((t: Row) => t.owner_member === who);
          if (targets.length) {
            v = targets.some(
              (t: Row) =>
                !isOffline(t) &&
                matchOne({ d: Number(t.distance_m ?? 20), toward: Boolean(t.moving_toward_home ?? false) }),
            );
          } else {
            const fallbackMembers = (m.members ?? []).filter(
              (mb: Row) => who === 'any' || mb.id === who,
            );
            v = fallbackMembers.some((mb: Row) => matchOne(memberStateSample(mb)));
          }
        }
        break;
      }
      case 'lock_unlock': {
        const state = slot(n.id);
        const who = String(f.WHO ?? 'any');
        const method = String(f.METHOD ?? 'any');
        const event = events.findLast(
          (e) =>
            e.event === 'lock_unlock' &&
            (who === 'any' || e.member_id === who) &&
            (method === 'any' || e.method === method) &&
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
      case 'button_press': {
        const state = slot(n.id);
        const targetId = String(f.ID ?? 'any');
        const action = String(f.ACTION ?? '单击');
        const event = events.findLast(
          (e) =>
            e.event === 'button_press' &&
            (targetId === 'any' || e.device_id === targetId) &&
            e.action === action &&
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
      case 'sleep_detect': {
        const who = String(f.WHO ?? 'any');
        const want = String(f.STATE ?? 'asleep');
        const allBedSensors = (m.plan?.items ?? []).filter((it: Row) => it.type === 'bed_sensor');
        const isOffline = (it: Row) => it.sim_fault === 'offline' || it.sim_fault === 'timeout';
        const matchOne = (sample: { in_bed: boolean; stage: string }) => {
          if (want === 'in_bed') return sample.in_bed;
          if (want === 'asleep') return sample.in_bed && (sample.stage === '浅睡' || sample.stage === '深睡');
          if (want === 'deep_sleep') return sample.in_bed && sample.stage === '深睡';
          if (want === 'out_of_bed') return !sample.in_bed;
          return false;
        };
        const sensorForMember = (mb: Row) =>
          allBedSensors.find(
            (bs: Row) =>
              bs.owner_member === mb.id ||
              (mb.bedroom_id && room_for_item(m.plan, bs)?.id === mb.bedroom_id),
          );
        if (who === 'all') {
          const members: Row[] = m.members ?? [];
          if (members.length) {
            v = members.every((mb) => {
              const bs = sensorForMember(mb);
              if (bs) {
                if (isOffline(bs)) return false;
                return matchOne({
                  in_bed: Boolean(bs.in_bed ?? false),
                  stage: String(bs.sleep_stage ?? '清醒'),
                });
              }
              return matchOne(
                mb.sleeping ? { in_bed: true, stage: '浅睡' } : { in_bed: false, stage: '清醒' },
              );
            });
          } else {
            const online = allBedSensors.filter((bs: Row) => !isOffline(bs));
            v =
              online.length > 0 &&
              online.every((bs: Row) =>
                matchOne({ in_bed: Boolean(bs.in_bed ?? false), stage: String(bs.sleep_stage ?? '清醒') }),
              );
          }
        } else {
          const memberObj = (m.members ?? []).find((mb: Row) => mb.id === who);
          const targets =
            who === 'any'
              ? allBedSensors
              : allBedSensors.filter(
                  (bs: Row) =>
                    bs.owner_member === who ||
                    (memberObj?.bedroom_id && room_for_item(m.plan, bs)?.id === memberObj.bedroom_id),
                );
          if (targets.length) {
            v = targets.some(
              (bs: Row) =>
                !isOffline(bs) &&
                matchOne({ in_bed: Boolean(bs.in_bed ?? false), stage: String(bs.sleep_stage ?? '清醒') }),
            );
          } else {
            const fallbackMembers = (m.members ?? []).filter(
              (mb: Row) => who === 'any' || mb.id === who,
            );
            v = fallbackMembers.some((mb: Row) =>
              matchOne(mb.sleeping ? { in_bed: true, stage: '浅睡' } : { in_bed: false, stage: '清醒' }),
            );
          }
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
      case 'logic_negate': {
        const operand = read('BOOL');
        v = operand === OFFLINE_UNAVAILABLE ? false : !operand;
        break;
      }
      case 'logic_operation':
        {
          const a = toBool(read('A')),
            b = toBool(read('B'));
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
      case 'room_env': {
        const room = m.plan.rooms.find((r: Row) => r.id === f.ROOM);
        const sensors = m.plan.items.filter(
          (i: Row) =>
            i.sim_fault !== 'offline' &&
            i.sim_fault !== 'timeout' &&
            room_for_item(m.plan, i)?.id === f.ROOM,
        );
        const readSensor = (cap: string): number | undefined => {
          for (const it of sensors) {
            if (typeof it[cap] === 'number' && Number.isFinite(it[cap])) return it[cap];
          }
          return undefined;
        };
        if (f.KEY === 'temp') {
          const direct = readSensor('temperature') ?? readSensor('temp');
          if (direct !== undefined) v = direct;
          else {
            const ac = sensors.find((i: Row) => i.type === 'ac' && i.power);
            const base = Number(m.climate?.indoor ?? 24);
            v = ac && typeof ac.target === 'number' ? Number(((base + ac.target) / 2).toFixed(1)) : base;
          }
        } else if (f.KEY === 'humidity') {
          v = readSensor('humidity') ?? Number(m.climate?.humidity ?? 50);
        } else if (f.KEY === 'lux') {
          const direct = readSensor('lux');
          if (direct !== undefined) v = direct;
          else {
            const lampOn = sensors.some((i: Row) => i.type === 'lamp' && i.power);
            v = Number(m.climate?.lux ?? 120) + (lampOn ? 180 : 0);
          }
        } else if (f.KEY === 'co2') {
          v = readSensor('co2_ppm') ?? readSensor('co2') ?? (room && m.occupied?.[room.id] ? 700 : 480);
        } else {
          v = 0;
        }
        break;
      }
      case 'count_devices': {
        const types = get_types(home);
        v = m.plan.items.filter((i: Row) => {
          const spec = types[i.type];
          if (!spec || spec.risk_level === 'high' || i.type === 'lock') return false;
          if (!(f.ROLE === 'all' || spec.automation_roles?.includes(f.ROLE))) return false;
          if (!_item_matches_scope(m.plan, i, f.SCOPE)) return false;
          return i.type === 'curtain' ? Number(i.position ?? 0) > 0 : Boolean(i.power);
        }).length;
        break;
      }
      case 'member_in_room': {
        const who = String(f.WHO ?? 'any');
        const roomId = String(f.ROOM ?? '');
        const matchRoom = (mb: Row) => {
          if (roomId === 'any') return true;
          if (roomId === 'corridor') {
            return m.plan.rooms.some((r: Row) => r.id === mb.room_id && /玄关|走廊|过道/.test(r.name ?? ''));
          }
          return mb.room_id === roomId;
        };
        v = (m.members ?? []).some(
          (mb: Row) => mb.presence === 'home' && (who === 'any' || mb.id === who) && matchRoom(mb),
        );
        break;
      }
      case 'clock':
        v = m.climate.sim_hour ?? new Date(time).getHours() + new Date(time).getMinutes() / 60;
        break;
      case 'climate':
        v = f.KEY === 'mode' ? m.mode : m.climate[f.KEY];
        break;
      case 'read_device': {
        const item = m.plan.items.find((i) => i.id === f.ID);
        if (s.strictOfflineProbe === true) {
          v = readDeviceCapability(home, m, item, f.CAP);
        } else {
          const res = readDeviceCapabilitySafe(home, m, item, f.CAP);
          if (res.degraded && res.reason) {
            note(res.reason);
            if (!debug) {
              if (
                pushAutomationNotice(
                  m,
                  s.noticeHost ?? s,
                  `sensor_degraded:${item?.id ?? f.ID}`,
                  res.reason,
                  time,
                )
              ) {
                dirty = true;
              }
            }
          }
          if (!res.ok) {
            if (res.reason) note(res.reason);
            v = OFFLINE_UNAVAILABLE;
          } else {
            v = res.value;
          }
        }
        break;
      }
      case 'meter':
        v = (f.ID === '*' ? s.total : get(s.devices ?? {}, f.ID))?.[f.KEY];
        break;
      case 'energy_state': {
        const tot = s.total ?? {};
        const devs = Object.values<Row>(s.devices ?? {});
        if (f.KEY === 'over_threshold') v = Boolean(tot.over_threshold ?? Number(tot.watts ?? 0) >= Number(s.threshold ?? 2500));
        else if (f.KEY === 'over_budget') v = Boolean(tot.over_budget ?? Number(tot.kwh ?? 0) >= Number(s.daily_budget ?? 15));
        else if (f.KEY === 'has_waste') v = Boolean(tot.has_waste ?? devs.some((d) => d.waste));
        else if (f.KEY === 'any_low_battery') v = Boolean(tot.any_low_battery ?? devs.some((d) => d.capacity && d.battery <= 20));
        else v = false;
        break;
      }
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
        const raw = read('NUM');
        if (raw === OFFLINE_UNAVAILABLE) throw Error('目标设备离线，无法参与数值计算');
        const x = Number(raw);
        if (f.OP === 'ROUND') v = Math.round(x);
        else if (f.OP === 'FLOOR') v = Math.floor(x);
        else if (f.OP === 'CEIL') v = Math.ceil(x);
        else if (f.OP === 'ABS') v = Math.abs(x);
        else if (f.OP === 'RAND') v = Math.random() * x;
        else throw Error('未知数学运算');
        break;
      }
      case 'math_clamp': {
        const rawX = read('VALUE'),
          rawLo = read('MIN'),
          rawHi = read('MAX');
        if (rawX === OFFLINE_UNAVAILABLE || rawLo === OFFLINE_UNAVAILABLE || rawHi === OFFLINE_UNAVAILABLE) {
          throw Error('目标设备离线，无法参与数值计算');
        }
        const x = Number(rawX);
        const lo = Number(rawLo);
        const hi = Number(rawHi);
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
              while (child(cur, 'IF' + i) && !toBool(value(child(cur, 'IF' + i), fnLocal))) i++;
              runSync(child(cur, child(cur, 'IF' + i) ? 'DO' + i : 'ELSE'), depth + 1);
            } else if (cur.type === 'controls_repeat_ext') {
              const times = Math.min(200, Math.max(0, Math.floor(Number(value(child(cur, 'TIMES'), fnLocal)))));
              for (let i = 0; i < times; i++) runSync(child(cur, 'DO'), depth + 1);
            } else if (cur.type === 'controls_whileUntil') {
              let loops = 0;
              while (toBool(value(child(cur, 'BOOL'), fnLocal)) !== (cf.MODE === 'UNTIL')) {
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
    recordEval(n.id, out === OFFLINE_UNAVAILABLE ? '离线不可用' : out, out === OFFLINE_UNAVAILABLE ? false : undefined);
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
  const exitMode = s.workspace.on_exit === 'restore' ? 'restore' : 'keep';
  const restoreDelayMs = Math.max(0, Math.min(3600, Number(s.workspace.restore_delay ?? 0))) * 1000;
  const runSnapshots: Record<string, Row> = {};
  const SNAP_KEYS = ['power', 'level', 'color_temp', 'target', 'mode', 'fan_speed', 'position', 'volume'];
  function captureSnapshot(deviceId: string) {
    const item = m.plan.items.find((i) => i.id === deviceId);
    if (!item) return;
    if (!runSnapshots[deviceId]) {
      const snap: Row = {};
      for (const k of SNAP_KEYS) {
        if (item[k] !== undefined) snap[k] = item[k];
      }
      runSnapshots[deviceId] = snap;
    }
    if (exitMode === 'restore' && !debug) {
      const exitSnaps: Record<string, Row> = (memory.exitSnapshots ??= {});
      if (!exitSnaps[deviceId]) {
        const snap: Row = {};
        for (const k of SNAP_KEYS) {
          if (item[k] !== undefined) snap[k] = item[k];
        }
        exitSnaps[deviceId] = snap;
      }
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
        if (!debug) {
          if (
            pushAutomationNotice(
              m,
              s.noticeHost ?? s,
              `offline:${item.id}`,
              `设备「${item.name}」离线，规则「${s.ruleMeta?.name ?? '自动化'}」未能生效`,
              time,
            )
          ) {
            dirty = true;
          }
        }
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

  const intentCollector: ArbitrationIntent[] | null =
    !debug && Array.isArray(s.intentCollector) ? s.intentCollector : null;
  function scopeToLevel(scope?: string): 0 | 1 | 2 | 3 {
    if (!scope || scope === 'whole_home') return 0;
    if (scope.startsWith('room:')) return 2;
    return 1;
  }
  function emitActions(actions: Row[], scopeLevel: 0 | 1 | 2 | 3, isGroup = false): Row[] {
    const allowed = filterActionsForPolicy(actions, isGroup);
    if (!allowed.length) return [];
    if (intentCollector) {
      const ruleId = String(s.ruleMeta?.id ?? 'program');
      const ruleName = String(s.ruleMeta?.name ?? '自动化');
      const isCustom = !s.ruleMeta?.builtin;
      for (const act of allowed) {
        // Apply to this rule's isolated evalModel so sequential steps inside the same rule
        // (e.g. device_multi -> step_device, set_device -> restore_device) observe prior writes,
        // without mutating baseModel or other concurrent rules.
        const localItem = m.plan.items.find((i: Row) => i.id === act.deviceId);
        if (localItem) localItem[act.capability] = act.value;
        const intent: ArbitrationIntent = {
          deviceId: act.deviceId,
          capability: act.capability,
          value: act.value,
          ruleId,
          ruleName,
          scopeLevel,
          isCustom,
          isSceneFlow,
          manualPolicy,
          isGroup,
        };
        const existingIdx = intentCollector.findIndex(
          (x) => x.ruleId === ruleId && x.deviceId === act.deviceId && x.capability === act.capability,
        );
        if (existingIdx >= 0) intentCollector[existingIdx] = intent;
        else intentCollector.push(intent);
      }
      return allowed;
    }
    execute_action_batch(home, key, m, allowed, 'admin', 'strategy', '自动化');
    dirty = true;
    return allowed;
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
        const match = toBool(value(child(root, 'IF'), {}));
        current = root.id;
        recordEval(root.id, match ? '已满足' : '未满足', match);
        if (debug) {
          note('当 · ' + (match ? '✓' : '✕'));
          if (match) s.matched = true;
        }
        const last = memory.fired ?? -Infinity;
        const wasMatched = Boolean(get(s.edges, root.id));
        const shouldFire = debug
          ? match || s.forceTrigger === true
          : match && (pulse || !wasMatched) && time - last >= (s.workspace.cooldown ?? 0) * 1000;
        if (exitMode === 'restore' && !debug) {
          if (match) {
            delete memory.exitRestoreAt;
          } else if (wasMatched && memory.exitSnapshots && Object.keys(memory.exitSnapshots).length) {
            memory.exitRestoreAt = time + restoreDelayMs;
          }
        }
        if (shouldFire) {
          if (match) s.matched = true;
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
    if (
      exitMode === 'restore' &&
      !debug &&
      memory.exitRestoreAt != null &&
      time >= Number(memory.exitRestoreAt) &&
      memory.exitSnapshots &&
      Object.keys(memory.exitSnapshots).length
    ) {
      const types = get_types(home);
      const restoreBatch: Row[] = [];
      for (const [did, snap] of Object.entries<Row>(memory.exitSnapshots)) {
        const item = m.plan.items.find((i: Row) => i.id === did);
        const spec = types[item?.type];
        if (!item || !spec || spec.risk_level === 'high' || item.type === 'lock') continue;
        if (item.sim_fault === 'offline' || item.sim_fault === 'timeout') continue;
        if (m.device_overrides?.[did]) continue;
        for (const [cap, val] of Object.entries(snap)) {
          if (cap === 'locked' || !Object.hasOwn(spec.caps ?? {}, cap)) continue;
          if (item[cap] !== val) restoreBatch.push({ deviceId: did, capability: cap, value: val });
        }
      }
      if (restoreBatch.length) {
        emitActions(restoreBatch, 3);
      }
      note(`条件结束，已恢复 ${restoreBatch.length} 项设备状态`);
      delete memory.exitSnapshots;
      delete memory.exitRestoreAt;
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
            (frame.deadline == null || time < frame.deadline) && toBool(value(child(n, 'IF'), frame.local));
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
          cooldown: '冷却',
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
          energy_shed: '节能降载',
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
            if (!toBool(read('IF'))) {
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
            while (child(n, 'IF' + i) && !toBool(read('IF' + i))) i++;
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
            if (repeat ? count > 0 : toBool(read('BOOL')) !== (f.MODE === 'UNTIL')) {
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
          case 'cooldown': {
            const sec = Math.max(1, Math.min(86400, Number(f.SECONDS ?? 300)));
            const st = slot(n.id);
            const last = Number(st.lastAt ?? -Infinity);
            if (!debug && time - last < sec * 1000) {
              note(`冷却中（${Math.ceil((sec * 1000 - (time - last)) / 1000)}s），跳过执行`);
              job.stack = [];
              break;
            }
            if (debug && last > 0 && time - last < sec * 1000) {
              recordEval(n.id, '冷却中', false);
              note('冷却中，跳过后续步骤');
              job.stack = [];
              break;
            }
            st.lastAt = time;
            recordEval(n.id, '已通过', true);
            break;
          }
          case 'set_group': {
            const v = read('VALUE'),
              op = String(f.OP ?? 'set'),
              types = get_types(home);
            const isRel = op === 'inc' || op === 'dec';
            const delta = isRel ? Number(v) : 0;
            if (isRel && !Number.isFinite(delta)) {
              note('相对调节数值无效，已跳过');
              break;
            }
            const actions = m.plan.items
              .filter((i) => {
                const spec = types[i.type];
                const dom = spec?.caps?.[f.CAP];
                return (
                  spec?.caps &&
                  Object.hasOwn(spec.caps, f.CAP) &&
                  i.type !== 'lock' &&
                  spec.risk_level !== 'high' &&
                  f.CAP !== 'locked' &&
                  (!isRel || (Array.isArray(dom) && typeof dom[0] === 'number')) &&
                  (f.ROLE === 'all' || spec.automation_roles?.includes(f.ROLE)) &&
                  _item_matches_scope(m.plan, i, f.SCOPE)
                );
              })
              .map((i) => {
                if (!isRel) return { deviceId: i.id, capability: f.CAP, value: v };
                const spec = types[i.type];
                const meta = spec?.cap_meta?.[f.CAP];
                const dom = spec.caps[f.CAP];
                const min = meta?.min ?? dom[0];
                const max = meta?.max ?? dom[1];
                const step = meta?.step ?? (f.CAP === 'target' ? 0.5 : 1);
                const cur = Number(i[f.CAP] ?? meta?.default ?? min);
                const raw = cur + (op === 'inc' ? delta : -delta);
                const next = Math.min(max, Math.max(min, Math.round(raw / step) * step));
                return { deviceId: i.id, capability: f.CAP, value: next };
              });
            for (const act of actions) captureSnapshot(act.deviceId);
            const allowed = emitActions(actions, scopeToLevel(f.SCOPE), true);
            note(allowed.length);
            break;
          }
          case 'toggle_group': {
            const types = get_types(home);
            const matched = m.plan.items.filter((i: Row) => {
              const spec = types[i.type];
              if (!spec?.caps || spec.risk_level === 'high' || i.type === 'lock') return false;
              if (!Object.hasOwn(spec.caps, 'power') && !Object.hasOwn(spec.caps, 'position')) return false;
              return (
                (f.ROLE === 'all' || spec.automation_roles?.includes(f.ROLE)) &&
                _item_matches_scope(m.plan, i, f.SCOPE)
              );
            });
            const anyOn = matched.some((i: Row) =>
              Object.hasOwn(types[i.type].caps, 'power') ? Boolean(i.power) : Number(i.position ?? 0) > 0,
            );
            const batch = matched.map((i: Row) => {
              const hasPower = Object.hasOwn(types[i.type].caps, 'power');
              return hasPower
                ? { deviceId: i.id, capability: 'power', value: !anyOn }
                : { deviceId: i.id, capability: 'position', value: anyOn ? 0 : 80 };
            });
            for (const act of batch) captureSnapshot(act.deviceId);
            const allowed = emitActions(batch, scopeToLevel(f.SCOPE), true);
            note(`${anyOn ? '全部关闭' : '全部开启'} · ${allowed.length} 台`);
            recordEval(n.id, anyOn ? '全关' : '全开', true);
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
            if (v === OFFLINE_UNAVAILABLE) {
              note('来源设备离线，已跳过设定');
              break;
            }
            const op = String(f.OP ?? 'set');
            let nextVal: any = v;
            if (op === 'inc' || op === 'dec') {
              const dom = spec.caps[f.CAP];
              if (!Array.isArray(dom) || typeof dom[0] !== 'number') {
                throw Error('该属性不支持相对调高或调低');
              }
              const delta = Number(v);
              if (!Number.isFinite(delta)) throw Error('相对调节数值无效');
              const meta = spec.cap_meta?.[f.CAP];
              const min = meta?.min ?? dom[0];
              const max = meta?.max ?? dom[1];
              const step = meta?.step ?? (f.CAP === 'target' ? 0.5 : 1);
              const cur = Number(item[f.CAP] ?? meta?.default ?? min);
              const raw = cur + (op === 'inc' ? delta : -delta);
              nextVal = Math.min(max, Math.max(min, Math.round(raw / step) * step));
            }
            if (intentCollector || filterActionsForPolicy([{ deviceId: f.ID, capability: f.CAP, value: nextVal }]).length) {
              captureSnapshot(f.ID);
            }
            const allowed = emitActions([{ deviceId: f.ID, capability: f.CAP, value: nextVal }], 3);
            if (allowed.length) {
              note(item.name + ' · ' + (spec.cap_meta?.[f.CAP]?.label || f.CAP) + ' = ' + allowed[0].value);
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
              const val = read('VAL_' + cap);
              if (val === OFFLINE_UNAVAILABLE) continue;
              batch.push({ deviceId: f.ID, capability: cap, value: val });
            }
            if (batch.length) captureSnapshot(f.ID);
            const allowed = emitActions(batch, 3);
            if (allowed.length) {
              note(
                item.name +
                  ' · ' +
                  allowed
                    .map((a) => `${spec.cap_meta?.[a.capability]?.label || a.capability}=${a.value}`)
                    .join('，'),
              );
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
            captureSnapshot(f.ID);
            const allowed = emitActions([{ deviceId: f.ID, capability: cap, value: nextVal }], 3);
            if (allowed.length) {
              const fv = allowed[0].value;
              note(item.name + ' · 切换为 ' + (cap === 'power' ? (fv ? '开启' : '关闭') : fv + '%'));
              recordEval(n.id, cap === 'power' ? (fv ? '开启' : '关闭') : fv + '%', true);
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
            captureSnapshot(f.ID);
            const allowed = emitActions([{ deviceId: f.ID, capability: f.CAP, value: nextVal }], 3);
            if (allowed.length) {
              note(`${item.name} · ${meta?.label || f.CAP} → ${allowed[0].value}${meta?.unit || ''}`);
              recordEval(n.id, `${allowed[0].value}${meta?.unit || ''}`, true);
            }
            break;
          }
          case 'ramp_device': {
            const item = m.plan.items.find((i) => i.id === f.ID);
            const spec = get_types(home)[item?.type];
            if (!item || !spec || spec.risk_level === 'high' || item.type === 'lock' || f.CAP === 'locked')
              throw Error('设备不存在或需要确认');
            const meta = spec.cap_meta?.[f.CAP];
            const dom = spec.caps?.[f.CAP];
            if (!dom || typeof dom[0] !== 'number') throw Error('该属性不支持渐变调节');
            const min = meta?.min ?? dom[0];
            const max = meta?.max ?? dom[1];
            const sec = Number(read('SECONDS'));
            if (!Number.isFinite(sec) || sec < 1 || sec > 3600) throw Error('渐变时长需在 1 ~ 3600 秒内');
            const targetVal = Math.min(max, Math.max(min, Number(read('VALUE'))));
            const batch: Row[] = [{ deviceId: f.ID, capability: f.CAP, value: targetVal }];
            if (f.CAP === 'level' && targetVal > 0 && !item.power && Object.hasOwn(spec.caps, 'power')) {
              batch.unshift({ deviceId: f.ID, capability: 'power', value: true });
            }
            captureSnapshot(f.ID);
            const allowed = emitActions(batch, 3);
            if (allowed.length) {
              note(`${item.name} · ${meta?.label || f.CAP} 在 ${sec} 秒内渐变 → ${targetVal}${meta?.unit || ''}`);
              recordEval(n.id, `${targetVal}${meta?.unit || ''}`, true);
            }
            break;
          }
          case 'restore_device': {
            const item = m.plan.items.find((i) => i.id === f.ID);
            const spec = get_types(home)[item?.type];
            if (!item || !spec || spec.risk_level === 'high' || item.type === 'lock')
              throw Error('设备不存在或需要确认');
            const prev = runSnapshots[f.ID];
            if (!prev) {
              note(`${item.name} · 本次运行前未改动，无需恢复`);
              recordEval(n.id, '无变更', true);
              break;
            }
            const batch: Row[] = Object.entries(prev)
              .filter(([k, v]) => Object.hasOwn(spec.caps, k) && k !== 'locked' && item[k] !== v)
              .map(([k, v]) => ({ deviceId: f.ID, capability: k, value: v }));
            if (!batch.length) {
              note(`${item.name} · 状态与触发前一致，无需恢复`);
              recordEval(n.id, '无需恢复', true);
              break;
            }
            const allowed = emitActions(batch, 3);
            if (allowed.length) {
              note(`${item.name} · 已恢复触发前状态`);
              recordEval(n.id, '已恢复', true);
            }
            break;
          }
          case 'toggle_automation': {
            const targetRule = home.repo.read_automations(key).find((r) => r.id === f.RULE);
            if (!targetRule) throw Error('找不到目标自动化规则');
            const enable = f.ENABLE !== 'off';
            home.repo.save_automation(key, targetRule.id, { ...targetRule, enabled: enable });
            note(`${enable ? '已启用' : '已停用'}自动化 · ${targetRule.name}`);
            recordEval(n.id, enable ? '已启用' : '已停用', true);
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
          case 'energy_shed': {
            const mode = String(f.MODE ?? 'turn_off_waste');
            const types = get_types(home);
            const batch: Row[] = [];
            if (mode === 'turn_off_waste') {
              for (const item of m.plan.items) {
                const d = s.devices?.[item.id];
                const spec = types[item.type];
                if (!spec || spec.risk_level === 'high' || item.type === 'lock') continue;
                const room = room_for_item(m.plan, item);
                const sleepers = room && (m.members ?? []).some((mb: Row) => mb.presence === 'home' && mb.sleeping && mb.bedroom_id === room.id);
                const vacant = room && !m.occupied?.[room.id] && !room.sleep && !sleepers;
                const isWaste = d ? Boolean(d.waste) : Boolean(item.power && vacant && ['ac', 'lamp', 'fan', 'floor_heat', 'purifier'].includes(item.type));
                if (isWaste && item.power && Object.hasOwn(spec.caps ?? {}, 'power')) {
                  batch.push({ deviceId: item.id, capability: 'power', value: false });
                }
              }
            } else if (mode === 'shed_non_essential') {
              for (const item of m.plan.items) {
                const spec = types[item.type];
                if (!spec || spec.risk_level === 'high' || !item.power) continue;
                if (['floor_heat', 'dehumidifier', 'purifier'].includes(item.type) && Object.hasOwn(spec.caps ?? {}, 'power')) {
                  batch.push({ deviceId: item.id, capability: 'power', value: false });
                } else if (item.type === 'ac' && Object.hasOwn(spec.caps ?? {}, 'target')) {
                  const [lo, hi] = spec.caps.target;
                  const delta = item.mode === '制热' ? -2 : 2;
                  const next = Math.min(hi, Math.max(lo, Number(item.target ?? 25) + delta));
                  if (next !== item.target) batch.push({ deviceId: item.id, capability: 'target', value: next });
                }
              }
            } else if (mode === 'eco_hvac') {
              for (const item of m.plan.items) {
                const spec = types[item.type];
                if (item.type !== 'ac' || !item.power || !Object.hasOwn(spec?.caps ?? {}, 'target')) continue;
                const room = room_for_item(m.plan, item);
                if (room?.sleep) continue;
                const [lo, hi] = spec.caps.target;
                const cur = Number(item.target ?? 25);
                const next = item.mode === '制热' ? Math.min(cur, Math.max(lo, 20)) : Math.max(cur, Math.min(hi, 26));
                if (next !== cur) batch.push({ deviceId: item.id, capability: 'target', value: next });
              }
            } else {
              throw Error('无效节能策略');
            }
            const allowed = emitActions(batch, 0, true);
            const labelMap: Record<string, string> = {
              turn_off_waste: '关闭闲置设备',
              shed_non_essential: '高负荷降载',
              eco_hvac: '空调切节能',
            };
            note(`${labelMap[mode]} · ${allowed.length} 项`);
            recordEval(n.id, `${allowed.length} 项`, true);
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
    if (dirty && !s.deferWrite) home.repo.write_model(key, m);
  } catch (e: any) {
    throw new Problem(JSON.stringify({ id: current, message: e.message, trace: s.trace.slice(-20) }));
  }
}
