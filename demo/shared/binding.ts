import { child, type NodeBlock as B, type Workspace } from './program.ts';
type Row = Record<string, any>;
const node = (type: string, fields: Row = {}, inputs: Row = {}): B => ({
  id: crypto.randomUUID(),
  type,
  fields,
  inputs: Object.fromEntries(
    Object.entries(inputs)
      .filter(([, v]) => v)
      .map(([k, block]) => [k, { block }]),
  ),
});
function chain(list: B[]) {
  for (let i = 1; i < list.length; i++) list[i - 1].next = { block: list[i] };
  return list[0];
}
function literal(v: any) {
  return typeof v === 'number'
    ? node('math_number', { NUM: v })
    : typeof v === 'boolean'
      ? node('logic_boolean', { BOOL: v ? 'TRUE' : 'FALSE' })
      : node('text', { TEXT: String(v) });
}
function predicate(c: Row): B {
  if (c.kind === 'time') return node('at_time', { HOUR: c.hour });
  if (c.kind === 'member_event') return node('member_event', { EVENT: c.event });
  if (['occupancy', 'room_occupancy'].includes(c.kind)) {
    const p = node('presence', { ROOM: c.room });
    return c.state === 'vacant' ? node('logic_negate', {}, { BOOL: p }) : p;
  }
  if (c.kind === 'metric') {
    const A = node('climate', { KEY: c.metric }),
      B = literal(c.value);
    return c.op === 'contains'
      ? node('contains', {}, { A, B })
      : node('logic_compare', { OP: c.op === '>=' ? 'GTE' : c.op === '<=' ? 'LTE' : 'EQ' }, { A, B });
  }
  if (c.kind === 'mode' || c.kind === 'mode_not')
    return node(
      'logic_compare',
      { OP: c.kind === 'mode' ? 'EQ' : 'NEQ' },
      { A: node('climate', { KEY: 'mode' }), B: literal(c.value) },
    );
  return node('family_state', { KEY: c.kind === 'time_window' ? c.value : c.kind });
}
function branch(IF0: B, yes: B[], no: B[]) {
  const b = node('controls_if', {}, { IF0, DO0: chain(yes), ELSE: chain(no) });
  if (no.length) b.extraState = { hasElse: true };
  return b;
}
function action(a: Row, target: Row) {
  const fields = { CAP: a.capability };
  const inputs = { VALUE: literal(a.value) };
  return target.deviceId
    ? node('set_device', { ...fields, ID: target.deviceId }, inputs)
    : node('set_group', { ...fields, SCOPE: target.scope || 'whole_home', ROLE: target.role }, inputs);
}
export function fromRecord(kind: string, r: Row): Workspace {
  if (r.program) return r.program;
  const scene = kind === 'scenes';
  const root = scene
    ? node('manual', { NAME: r.name || '场景' })
    : node('when', {}, { IF: r.trigger && predicate(r.trigger) });
  const list = [root];
  if (scene) {
    for (const g of r.group_actions ?? []) {
      const make = (caps) =>
        Object.entries(caps ?? {}).map(([capability, value]) => action({ capability, value }, g));
      const yes = make(g.caps);
      if (g.when) {
        const c = g.when;
        const p = ['time_window', 'someone_home', 'anyone_sleeping'].includes(c.metric)
          ? { kind: c.metric, value: c.value }
          : { kind: 'metric', ...c };
        list.push(branch(predicate(p), yes, make(g.else_caps)));
      } else list.push(...yes);
      for (const b of yes) {
        b.fields!.DELAY = g.delay_sec ?? 0;
        b.data = JSON.stringify({ group: g.id });
      }
    }
    for (const a of r.actions ?? []) {
      const b = action(a, a);
      b.fields!.DELAY = a.delay_sec ?? 0;
      list.push(b);
    }
  } else if (r.trigger) {
    const make = (arr) =>
      (arr ?? []).map((a) =>
        action(a, {
          deviceId: r.action_type === 'device' ? r.device_id : null,
          scope: r.scope,
          role: r.target_role,
        }),
      );
    const yes = r.action_type === 'scene' ? [node('scene', { ID: r.scene_id })] : make(r.actions);
    const test = (r.conditions ?? [])
      .map(predicate)
      .reduce(
        (a, b) =>
          a ? node('logic_operation', { OP: r.condition_logic === 'any' ? 'OR' : 'AND' }, { A: a, B: b }) : b,
        null,
      );
    if (test) list.push(branch(test, yes, make(r.else_actions)));
    else list.push(...yes);
  }
  chain(list);
  const BUILTIN_STAGE_TRIGGERS: Record<string, () => B> = {
    arriving: () =>
      node('when', {}, { IF: node('geofence_distance', { WHO: 'any', OP: 'LTE', METERS: 1500, DIR: 'approaching' }) }),
    home: () =>
      node(
        'when',
        {},
        {
          IF: node(
            'logic_operation',
            { OP: 'OR' },
            {
              A: node('geofence_distance', { WHO: 'any', OP: 'LTE', METERS: 80, DIR: 'any' }),
              B: node('lock_unlock', { WHO: 'any', METHOD: 'any' }),
            },
          ),
        },
      ),
    away: () =>
      node('when', {}, { IF: node('geofence_distance', { WHO: 'all', OP: 'GTE', METERS: 300, DIR: 'leaving' }) }),
    sleep: () => node('when', {}, { IF: node('sleep_detect', { WHO: 'any', STATE: 'asleep' }) }),
  };
  const blocks = [Object.assign(root, { x: 36, y: 36 })];
  if (scene && r.auto_trigger !== false && r.id && BUILTIN_STAGE_TRIGGERS[r.id]) {
    blocks.push(Object.assign(BUILTIN_STAGE_TRIGGERS[r.id](), { x: 36, y: 240 }));
  }
  return { blocks: { languageVersion: 0, blocks } };
}

// Preserve native scheduling, priority and room policy for representable graphs.
function scalar(b?: B) {
  if (b?.type === 'math_number') return b.fields?.NUM;
  if (b?.type === 'logic_boolean') return b.fields?.BOOL === 'TRUE' || b.fields?.BOOL === true;
  if (b?.type === 'text') return b.fields?.TEXT;
}
function condition(b?: B, trigger = false): Row | undefined {
  if (!b) return;
  const f = b.fields ?? {};
  if (b.type === 'at_time' && trigger) return { kind: 'time', hour: f.HOUR };
  if (b.type === 'member_event' && trigger) return { kind: 'member_event', event: f.EVENT };
  const p = b.type === 'logic_negate' ? child(b, 'BOOL') : b;
  if (p?.type === 'presence')
    return {
      kind: trigger ? 'occupancy' : 'room_occupancy',
      room: p.fields?.ROOM,
      state: p === b ? 'occupied' : 'vacant',
    };
  if (!trigger && b.type === 'family_state')
    return ['day', 'night'].includes(f.KEY)
      ? { kind: 'time_window', value: f.KEY }
      : { kind: f.KEY, value: true };
  const a = child(b, 'A'),
    value = scalar(child(b, 'B'));
  if (a?.type !== 'climate' || value === undefined) return;
  const metric = a.fields?.KEY;
  if (metric === 'mode' && !trigger && ['EQ', 'NEQ'].includes(f.OP))
    return { kind: f.OP === 'EQ' ? 'mode' : 'mode_not', value };
  const op = b.type === 'contains' ? 'contains' : { GTE: '>=', LTE: '<=', EQ: '==' }[f.OP];
  if (op && metric !== 'mode') return { kind: 'metric', metric, op, value };
}
function unpack(b: B) {
  if (!['set_device', 'set_group'].includes(b.type)) return;
  const value = scalar(child(b, 'VALUE')),
    f = b.fields!;
  if (value === undefined) return;
  const meta = b.data ? JSON.parse(b.data) : {};
  return {
    value,
    capability: f.CAP,
    deviceId: f.ID,
    scope: f.SCOPE,
    role: f.ROLE,
    delay_sec: f.DELAY ?? 0,
    group: meta.group,
    when: meta.when,
  };
}
export function nativeRule(root: B): Row | undefined {
  const trigger = condition(child(root, 'IF'), true);
  if (!trigger || trigger.op === '==') return;
  const out: Row = {
    trigger,
    conditions: [],
    condition_logic: 'all',
    actions: [],
    else_actions: [],
    device_id: null,
    target_role: null,
    scene_id: null,
    scope: 'whole_home',
  };
  let yes = root.next?.block,
    no: B | undefined;
  if (yes?.type === 'controls_if') {
    if (yes.next || child(yes, 'IF1')) return;
    const first = child(yes, 'IF0');
    if (first?.fields?.OP === 'OR') out.condition_logic = 'any';
    const split = (b?: B): boolean => {
      if (b?.type === 'logic_operation' && b.fields?.OP === (out.condition_logic === 'any' ? 'OR' : 'AND'))
        return split(child(b, 'A')) && split(child(b, 'B'));
      const c = condition(b);
      if (!c || c.op === '==') return false;
      out.conditions.push(c);
      return true;
    };
    if (!split(first) || out.conditions.length > 5) return;
    no = child(yes, 'ELSE');
    yes = child(yes, 'DO0');
  }
  if (!yes) return;
  if (yes.type === 'scene' && !yes.next && !no)
    return { ...out, action_type: 'scene', scene_id: yes.fields?.ID };
  const first = unpack(yes);
  if (!first) return;
  Object.assign(
    out,
    first.deviceId
      ? { action_type: 'device', device_id: first.deviceId }
      : { action_type: 'cluster_role', scope: first.scope, target_role: first.role },
  );
  for (const [start, arr] of [
    [yes, out.actions],
    [no, out.else_actions],
  ] as const) {
    for (let b = start; b; b = b.next?.block) {
      const a = unpack(b);
      if (
        !a ||
        a.delay_sec ||
        a.deviceId !== first.deviceId ||
        a.role !== first.role ||
        a.scope !== first.scope ||
        arr.some((x) => x.capability === a.capability)
      )
        return;
      arr.push({ capability: a.capability, value: a.value });
    }
  }
  return out;
}
export function nativeScene(root: B): Row | undefined {
  const actions: Row[] = [],
    group_actions: Row[] = [];
  function collect(start: B | undefined, when?: Row, otherwise = false) {
    let last: Row | undefined;
    for (let b = start; b; b = b.next?.block) {
      if (b.type === 'controls_if' && !when && !child(b, 'IF1')) {
        const c = condition(child(b, 'IF0'));
        if (
          !c ||
          !child(b, 'DO0') ||
          ![
            'outdoor',
            'indoor',
            'humidity',
            'pm25',
            'lux',
            'weather',
            'time_window',
            'anyone_sleeping',
            'someone_home',
          ].includes(c.metric ?? c.kind)
        )
          return false;
        const test = { metric: c.metric ?? c.kind, op: c.op ?? '==', value: c.value };
        if (!collect(child(b, 'DO0'), test) || !collect(child(b, 'ELSE'), test, true)) return false;
        last = undefined;
        continue;
      }
      const a = unpack(b);
      if (!a) return false;
      const { deviceId, capability, value, delay_sec, scope, role } = a;
      if (deviceId) {
        if (when || actions.some((x) => x.deviceId === deviceId && x.capability === capability)) return false;
        actions.push({ deviceId, capability, value, delay_sec });
        last = undefined;
      } else if (otherwise) {
        const g = group_actions.find((g) => g.when === when && g.scope === scope && g.role === role);
        if (!g) return false;
        (g.else_caps ??= {})[capability] = value;
      } else {
        if (
          !last ||
          last.scope !== scope ||
          last.role !== role ||
          (last.id !== a.group && a.group) ||
          last.delay_sec !== delay_sec ||
          Object.hasOwn(last.caps, capability)
        ) {
          last = { id: a.group ?? 'ga_' + b.id, scope, role, delay_sec, when, caps: {} };
          group_actions.push(last);
        }
        last.caps[capability] = value;
      }
    }
    return true;
  }
  if (collect(root.next?.block)) return { actions, group_actions };
}
