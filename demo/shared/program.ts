export type NodeBlock = {
  type: string;
  id: string;
  fields?: Record<string, any>;
  extraState?: any;
  inputs?: Record<string, { block?: NodeBlock; shadow?: NodeBlock }>;
  next?: { block?: NodeBlock };
  data?: string;
  disabledReasons?: string[];
};
export type Workspace = {
  cooldown?: number;
  policy?: 'parallel' | 'restart' | 'single';
  manual_policy?: 'yield' | 'takeover';
  on_exit?: 'keep' | 'restore';
  restore_delay?: number;
  blocks?: { languageVersion?: number; blocks: NodeBlock[] };
  variables?: { id: string; name: string }[];
};
export const palette = {
  start: ['manual', 'when'],
  home: [
    'device_multi',
    'read_device',
    'set_device',
    'set_group',
    'toggle_group',
    'toggle_device',
    'step_device',
    'ramp_device',
    'restore_device',
    'toggle_automation',
    'set_security',
    'set_room_policy',
    'room_state',
    'room_env',
    'count_devices',
    'member_in_room',
    'member_pref',
    'family_state',
    'member_event',
    'at_time',
    'contains',
    'climate',
    'presence',
    'clock',
    'scene',
  ],
  energy: ['meter', 'energy_state', 'energy_shed'],
  schedule: [
    'weekday',
    'window',
    'sun_event',
    'interval',
    'held',
    'changed',
    'member_state',
    'person_event',
    'geofence_distance',
    'lock_unlock',
    'button_press',
    'sleep_detect',
    'between',
    'changed_to',
  ],
  control: [
    'controls_if',
    'controls_repeat_ext',
    'controls_whileUntil',
    'wait',
    'wait_until',
    'cooldown',
    'guard',
    'notify',
    'parallel',
  ],
  value: [
    'logic_boolean',
    'logic_compare',
    'logic_operation',
    'logic_negate',
    'math_number',
    'math_arithmetic',
    'math_unary',
    'math_clamp',
    'text',
    'text_join',
    'show',
  ],
};
export const supported = new Set([
  ...Object.values(palette).flat(),
  'variables_set',
  'variables_get',
  'shared_var_set',
  'shared_var_get',
  'math_change',
  'procedures_defnoreturn',
  'procedures_callnoreturn',
  'procedures_defreturn',
  'procedures_callreturn',
]);
export function child(n: NodeBlock, k: string) {
  return n.inputs?.[k]?.block ?? n.inputs?.[k]?.shadow;
}
export function indexWorkspace(w: Workspace) {
  const nodes = new Map<string, NodeBlock>();
  function walk(n: NodeBlock | undefined, depth = 0) {
    if (!n) return;
    if (
      nodes.size >= 600 ||
      depth > 100 ||
      typeof n.id !== 'string' ||
      nodes.has(n.id) ||
      !supported.has(n.type)
    )
      throw Error('无效节点：' + n.type);
    nodes.set(n.id, n);
    for (const k of Object.keys(n.inputs ?? {})) walk(child(n, k), depth + 1);
    walk(n.next?.block, depth + 1);
  }
  for (const root of w.blocks?.blocks ?? []) walk(root);
  return nodes;
}

const required: Record<string, string[]> = {
  when: ['IF'],
  guard: ['IF'],
  held: ['IF'],
  wait_until: ['IF'],
  controls_if: ['IF0'],
  controls_repeat_ext: ['TIMES'],
  controls_whileUntil: ['BOOL'],
  logic_negate: ['BOOL'],
  wait: ['SECONDS'],
  math_change: ['DELTA'],
  step_device: ['DELTA'],
  ramp_device: ['SECONDS', 'VALUE'],
  math_unary: ['NUM'],
  math_clamp: ['VALUE', 'MIN', 'MAX'],
  between: ['MIN', 'VALUE', 'MAX'],
  procedures_defreturn: ['RETURN'],
};
for (const t of ['changed', 'notify', 'show', 'set_device', 'set_group', 'variables_set', 'shared_var_set'])
  required[t] = ['VALUE'];
for (const t of ['changed_to', 'logic_operation', 'logic_compare', 'math_arithmetic', 'contains'])
  required[t] = ['A', 'B'];
export function validateProgram(w: Workspace) {
  const nodes = indexWorkspace(w);
  const seconds = (s: number, min: number) => Number.isFinite(s) && s >= min && s <= 604800;
  if (
    !seconds(w.cooldown ?? 0, 0) ||
    !seconds(w.restore_delay ?? 0, 0) ||
    !['parallel', 'single', 'restart'].includes(w.policy ?? 'parallel') ||
    !['yield', 'takeover'].includes(w.manual_policy ?? 'yield') ||
    !['keep', 'restore'].includes(w.on_exit ?? 'keep')
  )
    throw Error('无效数值或找不到数据');
  const definitions = new Map(
    w.blocks?.blocks.filter((n) => n.type === 'procedures_defnoreturn').map((n) => [n.fields?.NAME, n]),
  );
  const returnDefinitions = new Map(
    w.blocks?.blocks.filter((n) => n.type === 'procedures_defreturn').map((n) => [n.fields?.NAME, n]),
  );
  for (const n of nodes.values()) {
    if (n.disabledReasons?.length) continue;
    const f = n.fields ?? {};
    const fail = (message: string) => {
      throw Error(JSON.stringify({ id: n.id, message, trace: [] }));
    };
    if (['held', 'interval', 'wait_until', 'cooldown'].includes(n.type) && !seconds(f.SECONDS, 1))
      fail('等待时间超出范围');
    if (n.type === 'window' && ![f.FROM, f.TO].every((t) => /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(t)))
      fail('定时触发时间无效。');
    if (n.type === 'at_time' && !(Number.isFinite(f.HOUR) && f.HOUR >= 0 && f.HOUR < 24))
      fail('定时触发时间无效。');
    if (n.type === 'sun_event' && (!Number.isFinite(Number(f.OFFSET ?? 0)) || Math.abs(Number(f.OFFSET ?? 0)) > 240))
      fail('日出/日落偏移时间需在 -240 至 240 分钟内');
    if (n.type === 'geofence_distance' && (!Number.isFinite(Number(f.METERS)) || Number(f.METERS) < 0 || Number(f.METERS) > 50000))
      fail('地理围栏距离需在 0 至 50000 米之间');
    let keys = required[n.type] ?? [];
    if (n.type === 'device_multi') {
      const caps: string[] = Array.isArray(n.extraState?.caps) ? n.extraState.caps : [];
      if (!caps.length) fail('请至少添加一个设备属性');
      keys = caps.map((c) => 'VAL_' + c);
    }
    if (n.type === 'procedures_callnoreturn') {
      const def = definitions.get(n.extraState?.name);
      if (!def) fail('找不到该子流程');
      keys = (def?.extraState?.params ?? []).map((_, i) => 'ARG' + i);
    }
    if (n.type === 'procedures_callreturn') {
      const def = returnDefinitions.get(n.extraState?.name);
      if (!def) fail('找不到该函数');
      keys = (def?.extraState?.params ?? []).map((_, i) => 'ARG' + i);
    }
    if (n.type === 'text_join') {
      const count = n.extraState?.itemCount ?? 2;
      if (!Number.isInteger(count) || count < 0 || count > 32) fail('输入过多');
      keys = Array.from({ length: count }, (_, i) => 'ADD' + i);
    }
    if (keys.some((k) => !child(n, k))) fail('缺少输入');
  }
  return nodes;
}
