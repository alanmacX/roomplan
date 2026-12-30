import { computed, reactive, ref, shallowRef } from 'vue';
import { child, indexWorkspace, type NodeBlock as Block } from '../../shared/program.ts';
import { catalog } from './editor.ts';
import {
  Play,
  Zap,
  Lightbulb,
  House,
  Clock3,
  Layers,
  GitBranch,
  Repeat2,
  Timer,
  Split,
  Variable,
  Calculator,
  SquareFunction,
  Activity,
  Eye,
  SlidersHorizontal,
  Type,
  Sunrise,
  CalendarDays,
  CalendarRange,
  ShieldCheck,
  ToggleRight,
  ArrowUpDown,
  Thermometer,
  Users,
  UserCheck,
  UserRound,
  Bell,
  DoorOpen,
  Settings2,
  Sliders,
  Sparkles,
  Scale,
  Ban,
  Brackets,
  TextSearch,
  Hash,
  Combine,
  Globe,
  RefreshCw,
  Sigma,
  Minimize2,
  OctagonX,
  HeartHandshake,
  MapPin,
  KeyRound,
  Radio,
  BedDouble,
} from 'lucide-vue-next';

export type Category = 'trigger' | 'condition' | 'action' | 'control' | 'data' | 'var';

export const labels: Record<string, string> = {
  manual: '手动场景入口',
  when: '当满足条件',
  weekday: '星期 / 工作日',
  window: '生效时间段',
  sun_event: '日出 / 日落',
  interval: '每隔一段时间',
  held: '持续满足一段时间',
  at_time: '每天定时',
  member_event: '有人回家 / 离家 / 入睡',
  person_event: '某人回家 / 离家 / 入睡',
  geofence_distance: '距家距离（地理围栏）',
  lock_unlock: '成员通过门锁开门',
  button_press: '无线开关按键触发',
  sleep_detect: '睡眠监测带状态',
  changed: '状态发生变化',
  changed_to: '状态变为指定值',
  member_state: '某位成员状态',
  member_pref: '成员温光偏好',
  family_state: '在家 / 睡眠 / 昼夜',
  read_device: '读取设备状态',
  climate: '室内外温湿 / 空气',
  room_env: '房间温湿 / 照度 / CO₂',
  count_devices: '开启设备数量',
  member_in_room: '某人在指定房间',
  presence: '房间有人 / 无人',
  room_state: '房间免打扰 / 隐私',
  clock: '当前时刻 (小时)',
  meter: '功率 / 用电量',
  energy_state: '用电 / 功率上限 / 预算状态',
  energy_shed: '节能降载策略',
  device_multi: '控制单台设备',
  set_device: '按表达式设置属性',
  set_group: '批量控制房间设备',
  toggle_group: '批量切换房间开关',
  toggle_device: '开关反转',
  step_device: '调高 / 调低',
  ramp_device: '渐变调节（缓亮/缓暗）',
  restore_device: '恢复设备原状',
  toggle_automation: '启用 / 停用规则',
  scene: '启动场景',
  set_security: '切换布防状态',
  set_room_policy: '免打扰与隐私',
  notify: '发送提醒',
  show: '记录运行日志',
  controls_if: '如果满足就执行',
  controls_repeat_ext: '重复几次',
  controls_whileUntil: '满足时持续循环',
  wait: '等待一会儿',
  wait_until: '等到条件成立',
  cooldown: '执行冷却防抖',
  guard: '不满足就停止',
  parallel: '同时执行',
  logic_boolean: '是 / 否（开 / 关）',
  logic_compare: '大小 / 相等比较',
  logic_operation: '同时满足 / 任一满足',
  logic_negate: '条件取反',
  between: '在数值范围内',
  contains: '包含文字',
  math_number: '固定数值',
  math_arithmetic: '加减乘除',
  math_unary: '取整 / 随机数',
  math_clamp: '限制在上下限内',
  text: '固定文字',
  text_join: '组合文字',
  variables_set: '记一个临时值',
  variables_get: '读取临时值',
  math_change: '临时值加减',
  shared_var_set: '记一个全屋共享值',
  shared_var_get: '读取全屋共享值',
  procedures_defnoreturn: '封装复用步骤',
  procedures_defreturn: '封装自定义计算',
  procedures_callnoreturn: '运行复用步骤',
  procedures_callreturn: '使用自定义计算',
};

export const keywords: Record<string, string> = {
  when: '触发 入口 自动',
  manual: '场景 入口 手动',
  weekday: '周一 周末 工作日 日期',
  window: '夜间 白天 区间 小时',
  sun_event: '日出 日落 天黑 天亮 傍晚',
  interval: '周期 每隔 循环 定时',
  held: '保持 持续 延迟 超过',
  at_time: '几点 定时 闹钟 每天',
  member_event: '回家 离家 入睡 起床 成员',
  person_event: '谁 爸爸 妈妈 长辈 回家 离家',
  geofence_distance: '距离 围栏 米 快到家 回家 离家 手机 定位 GPS',
  lock_unlock: '开门 开锁 指纹 人脸 NFC 密码 门锁 身份',
  button_press: '无线开关 按钮 单击 双击 长按 旋转',
  sleep_detect: '睡眠 在床 浅睡 深睡 起床 监测带',
  changed: '变化 改变 变动',
  changed_to: '变成 切换',
  member_state: '在家 离家 睡觉 成员',
  member_pref: '偏好 温度 亮度 色温 作息',
  family_state: '有人 无人 白天 夜间 睡觉',
  read_device: '读 状态 开关 亮度 温度 传感器 存在 湿度 照度 在线',
  climate: '温度 湿度 PM2.5 空气 天气 下雨 照度',
  room_env: '房间 温度 湿度 照度 二氧化碳 CO2 传感',
  count_devices: '数量 几台 开着 灯光 统计 计数',
  member_in_room: '谁 在 房间 客厅 卧室 书房 位置 成员',
  presence: '人 在场 有人 无人 传感器',
  room_state: '房间 免打扰 手动 接管 隐私 访客',
  clock: '时间 小时 钟点',
  meter: '功耗 功率 用电 电池 电量 预算',
  energy_state: '功率 超上限 预算 浪费 低电量 用电',
  energy_shed: '节能 降载 省电 关闭 闲置 空调',
  device_multi: '灯 空调 窗帘 摄像头 净化器 多个 属性',
  set_device: '灯 空调 窗帘 摄像头 开关 亮度 温度 模式 调高 调低',
  set_group: '全屋 卧室 客厅 批量 全部 灯光 空调 窗帘 调高 调低 加 减',
  toggle_group: '批量 反转 切换 开关 全屋 客厅 卧室',
  toggle_device: '开关 反转 切换',
  step_device: '调高 调低 加 减 亮度 温度 偏移',
  ramp_device: '渐变 缓亮 缓暗 唤醒 助眠 过渡 调光',
  restore_device: '恢复 还原 复原 之前 状态 原状',
  toggle_automation: '启用 停用 开启 关闭 自动化 规则 联动',
  scene: '观影 睡眠 回家 离家 联动',
  set_security: '安防 警戒 撤防 夜间',
  set_room_policy: '隐私 访客 开放 免打扰',
  notify: '通知 弹窗 提醒 推送 消息',
  show: '日志 打印 调试 输出',
  controls_if: '判断 分支 条件 如果 否则',
  controls_repeat_ext: '循环 多次',
  controls_whileUntil: '循环 直到 当',
  wait: '延时 暂停 秒',
  wait_until: '等待 超时',
  cooldown: '冷却 防抖 节流 频繁 间隔 跳过',
  guard: '停止 中断 退出 保护',
  parallel: '同时 并发 并行',
  logic_operation: '并且 或者 and or 组合',
  logic_compare: '大于 小于 等于 >= <= ==',
  logic_negate: '不是 不满足 取反 not',
  between: '范围 区间 之间',
  contains: '天气 下雨 包含 字符',
  math_unary: '四舍五入 取整 绝对值 随机',
  math_clamp: '限制 最大 最小 范围',
  shared_var_set: '全局 共享 跨规则 变量',
  shared_var_get: '全局 共享 跨规则 变量',
  procedures_defreturn: '函数 返回 计算 封装 复用',
  procedures_callreturn: '函数 返回 计算 复用',
};

export const icons: Record<string, any> = {
  manual: Play,
  when: Zap,
  weekday: CalendarDays,
  window: CalendarRange,
  sun_event: Sunrise,
  interval: Timer,
  held: Timer,
  at_time: Clock3,
  member_event: UserCheck,
  person_event: UserRound,
  geofence_distance: MapPin,
  lock_unlock: KeyRound,
  button_press: Radio,
  sleep_detect: BedDouble,
  changed: RefreshCw,
  changed_to: RefreshCw,
  member_state: Users,
  member_pref: HeartHandshake,
  family_state: House,
  read_device: SlidersHorizontal,
  climate: Thermometer,
  room_env: Thermometer,
  count_devices: Hash,
  member_in_room: UserCheck,
  presence: DoorOpen,
  room_state: Settings2,
  clock: Clock3,
  meter: Activity,
  energy_state: Zap,
  energy_shed: Zap,
  device_multi: Sliders,
  set_device: Lightbulb,
  set_group: Layers,
  toggle_group: ToggleRight,
  toggle_device: ToggleRight,
  step_device: ArrowUpDown,
  ramp_device: Sunrise,
  restore_device: RefreshCw,
  toggle_automation: ToggleRight,
  scene: Sparkles,
  set_security: ShieldCheck,
  set_room_policy: Settings2,
  notify: Bell,
  show: Eye,
  controls_if: GitBranch,
  controls_repeat_ext: Repeat2,
  controls_whileUntil: Repeat2,
  wait: Timer,
  wait_until: Timer,
  cooldown: Timer,
  guard: OctagonX,
  parallel: Split,
  logic_boolean: ToggleRight,
  logic_compare: Scale,
  logic_operation: Combine,
  logic_negate: Ban,
  between: Brackets,
  contains: TextSearch,
  math_number: Hash,
  math_arithmetic: Calculator,
  math_unary: Sigma,
  math_clamp: Minimize2,
  text: Type,
  text_join: Type,
  variables_set: Variable,
  variables_get: Variable,
  math_change: Variable,
  shared_var_set: Globe,
  shared_var_get: Globe,
  procedures_defnoreturn: SquareFunction,
  procedures_defreturn: SquareFunction,
  procedures_callnoreturn: SquareFunction,
  procedures_callreturn: SquareFunction,
};
export const icon = (t: string) => icons[t] ?? Sparkles;

export const categoryOf = (t: string): Category => {
  if (
    [
      'manual',
      'when',
      'weekday',
      'window',
      'sun_event',
      'interval',
      'held',
      'at_time',
      'member_event',
      'person_event',
      'geofence_distance',
      'lock_unlock',
      'button_press',
      'sleep_detect',
    ].includes(t)
  )
    return 'trigger';
  if (['changed', 'changed_to', 'member_state', 'member_pref', 'member_in_room', 'family_state', 'read_device', 'climate', 'room_env', 'count_devices', 'presence', 'room_state', 'clock', 'meter', 'energy_state'].includes(t))
    return 'condition';
  if (['device_multi', 'set_device', 'set_group', 'toggle_group', 'toggle_device', 'step_device', 'ramp_device', 'restore_device', 'toggle_automation', 'energy_shed', 'scene', 'set_security', 'set_room_policy', 'notify', 'show'].includes(t))
    return 'action';
  if (['controls_if', 'controls_repeat_ext', 'controls_whileUntil', 'wait', 'wait_until', 'cooldown', 'guard', 'parallel'].includes(t))
    return 'control';
  if (['variables_set', 'variables_get', 'math_change', 'shared_var_set', 'shared_var_get', 'procedures_defnoreturn', 'procedures_defreturn', 'procedures_callnoreturn', 'procedures_callreturn'].includes(t))
    return 'var';
  return 'data';
};

export const groups: Record<string, string[]> = {
  常用操作: ['device_multi', 'set_group', 'toggle_group', 'toggle_device', 'step_device', 'ramp_device', 'restore_device', 'toggle_automation', 'energy_shed', 'scene', 'set_security', 'set_room_policy', 'notify'],
  逻辑与等待: ['controls_if', 'wait', 'wait_until', 'cooldown', 'guard', 'controls_repeat_ext', 'parallel'],
  环境与状态: [
    'geofence_distance',
    'lock_unlock',
    'button_press',
    'sleep_detect',
    'read_device',
    'climate',
    'room_env',
    'count_devices',
    'presence',
    'member_in_room',
    'family_state',
    'member_state',
    'member_event',
    'person_event',
    'window',
    'at_time',
    'sun_event',
    'weekday',
    'held',
    'changed',
    'changed_to',
    'room_state',
    'member_pref',
    'meter',
    'energy_state',
    'interval',
    'clock',
  ],
  比较与计算: [
    'logic_compare',
    'logic_operation',
    'logic_negate',
    'between',
    'contains',
    'math_arithmetic',
    'math_unary',
    'math_clamp',
    'text_join',
    'math_number',
    'text',
    'logic_boolean',
  ],
  进阶工具: [
    'set_device',
    'controls_whileUntil',
    'show',
    'variables_set',
    'variables_get',
    'math_change',
    'shared_var_set',
    'shared_var_get',
    'procedures_defnoreturn',
    'procedures_defreturn',
    'procedures_callnoreturn',
    'procedures_callreturn',
  ],
};

const CAT_HEX: Record<Category, string> = {
  trigger: '#f59e0b',
  condition: '#0284c7',
  action: '#10b981',
  control: '#8b5cf6',
  data: '#06b6d4',
  var: '#ec4899',
};

// Render an opaque, solid drag ghost so Safari never snapshots backdrop-filter content behind <dialog>.
export function setCleanDragImage(event: DragEvent, label: string, category: Category) {
  const dt = event.dataTransfer;
  if (!dt) return;
  dt.effectAllowed = 'copyMove';
  const ghost = document.createElement('div');
  ghost.className = 'studio-drag-ghost';
  const dot = document.createElement('span');
  dot.className = 'studio-drag-ghost-dot';
  dot.style.background = CAT_HEX[category] ?? '#0284c7';
  const txt = document.createElement('span');
  txt.textContent = label;
  ghost.append(dot, txt);
  document.body.append(ghost);
  dt.setDragImage(ghost, 22, 18);
  requestAnimationFrame(() => ghost.remove());
}

export const copy = (o: any) => JSON.parse(JSON.stringify(o));
export const uid = () => crypto.randomUUID();
export function rows(head?: Block) {
  const list: Block[] = [];
  while (head) {
    list.push(head);
    head = head.next?.block;
  }
  return list;
}
export const rootType = (t: string) =>
  ['manual', 'when', 'procedures_defnoreturn', 'procedures_defreturn'].includes(t);
export const isCompound = (n?: Block) =>
  !!n &&
  [
    'logic_operation',
    'logic_compare',
    'logic_negate',
    'math_arithmetic',
    'math_unary',
    'math_clamp',
    'between',
    'contains',
    'held',
    'changed',
    'changed_to',
    'text_join',
  ].includes(n.type);

export type ValueSpec = {
  kind: 'number' | 'enum' | 'bool';
  unit?: string;
  defaultOp: string;
  defaultVal: any;
  min?: number;
  max?: number;
  step?: number;
  options?: [string, string][];
};

export function inferValueSpec(node: Block | undefined, data: any): ValueSpec | null {
  if (!node) return null;
  const f = node.fields ?? {};
  switch (node.type) {
    case 'meter':
      if (f.KEY === 'watts') return { kind: 'number', unit: 'W', defaultOp: 'GT', defaultVal: 1500, min: 0, max: 10000, step: 50 };
      if (f.KEY === 'kwh') return { kind: 'number', unit: 'kWh', defaultOp: 'GT', defaultVal: 15, min: 0, max: 200, step: 1 };
      if (f.KEY === 'budget_pct') return { kind: 'number', unit: '%', defaultOp: 'GTE', defaultVal: 80, min: 0, max: 200, step: 5 };
      if (f.KEY === 'battery') return { kind: 'number', unit: '%', defaultOp: 'LTE', defaultVal: 20, min: 0, max: 100, step: 5 };
      return { kind: 'number', unit: 'W', defaultOp: 'GT', defaultVal: 1500, min: 0, max: 10000, step: 50 };
    case 'climate':
      if (f.KEY === 'indoor' || f.KEY === 'outdoor') return { kind: 'number', unit: '°C', defaultOp: 'GTE', defaultVal: 28, min: -10, max: 50, step: 0.5 };
      if (f.KEY === 'humidity') return { kind: 'number', unit: '%', defaultOp: 'GTE', defaultVal: 70, min: 0, max: 100, step: 5 };
      if (f.KEY === 'pm25') return { kind: 'number', unit: 'μg/m³', defaultOp: 'GTE', defaultVal: 75, min: 0, max: 500, step: 5 };
      if (f.KEY === 'lux') return { kind: 'number', unit: 'lx', defaultOp: 'LTE', defaultVal: 100, min: 0, max: 2000, step: 20 };
      if (f.KEY === 'weather') return { kind: 'enum', defaultOp: 'EQ', defaultVal: '雨', options: [['晴', '晴'], ['多云', '多云'], ['阴', '阴'], ['雨', '雨'], ['雪', '雪']] };
      if (f.KEY === 'mode') return { kind: 'enum', defaultOp: 'EQ', defaultVal: '回家', options: [['回家', '回家'], ['离家', '离家'], ['睡眠', '睡眠']] };
      return null;
    case 'room_env':
      if (f.KEY === 'temp') return { kind: 'number', unit: '°C', defaultOp: 'GTE', defaultVal: 28, min: 0, max: 45, step: 0.5 };
      if (f.KEY === 'humidity') return { kind: 'number', unit: '%', defaultOp: 'GTE', defaultVal: 70, min: 0, max: 100, step: 5 };
      if (f.KEY === 'lux') return { kind: 'number', unit: 'lx', defaultOp: 'LTE', defaultVal: 100, min: 0, max: 2000, step: 20 };
      if (f.KEY === 'co2') return { kind: 'number', unit: 'ppm', defaultOp: 'GTE', defaultVal: 1000, min: 300, max: 3000, step: 50 };
      return null;
    case 'count_devices':
      return { kind: 'number', unit: '台', defaultOp: 'GTE', defaultVal: 1, min: 0, max: 50, step: 1 };
    case 'clock':
      return { kind: 'number', unit: '时', defaultOp: 'GTE', defaultVal: 22, min: 0, max: 23, step: 1 };
    case 'member_pref':
      if (f.KEY === 'pref_temp' || f.KEY === 'sleep_temp') return { kind: 'number', unit: '°C', defaultOp: 'GTE', defaultVal: 25, min: 16, max: 30, step: 0.5 };
      if (f.KEY === 'light_level') return { kind: 'number', unit: '%', defaultOp: 'LTE', defaultVal: 50, min: 0, max: 100, step: 5 };
      if (f.KEY === 'light_temp') return { kind: 'number', unit: 'K', defaultOp: 'LTE', defaultVal: 3500, min: 2700, max: 6500, step: 100 };
      return null;
    case 'read_device': {
      const dev = data?.devicesList?.find((d: any) => d.id === f.ID);
      const cap = f.CAP;
      const dom = dev?.readCaps?.[cap] ?? dev?.caps?.[cap];
      const meta = dev?.readMeta?.[cap] ?? dev?.meta?.[cap];
      if (!dom) return null;
      if (meta?.kind === 'bool' || typeof dom[0] === 'boolean') {
        return { kind: 'bool', defaultOp: 'EQ', defaultVal: true };
      }
      if (meta?.kind === 'enum' || (Array.isArray(dom) && typeof dom[0] === 'string')) {
        const opts: [string, string][] = (meta?.options ?? dom).map((x: string) => [String(x), String(x)]);
        return { kind: 'enum', defaultOp: 'EQ', defaultVal: opts[0]?.[1] ?? '', options: opts };
      }
      if (meta?.kind === 'range' || (Array.isArray(dom) && typeof dom[0] === 'number')) {
        const min = meta?.min ?? dom[0];
        const max = meta?.max ?? dom[1];
        const step = meta?.step ?? (cap === 'target' || cap === 'temperature' ? 0.5 : 1);
        const def = meta?.default ?? Math.round(((min + max) / 2) / step) * step;
        return { kind: 'number', unit: meta?.unit ?? '', defaultOp: 'GTE', defaultVal: def, min, max, step };
      }
      return null;
    }
    case 'room_state':
      return { kind: 'bool', defaultOp: 'EQ', defaultVal: true };
    default:
      return null;
  }
}

export type ExprTone = 'sensor' | 'trigger' | 'logic' | 'math' | 'var' | 'lit';
export function exprTone(t: string): ExprTone {
  if (['math_number', 'text', 'logic_boolean'].includes(t)) return 'lit';
  if (['logic_compare', 'logic_operation', 'logic_negate', 'between', 'contains', 'changed', 'changed_to', 'held'].includes(t))
    return 'logic';
  if (['math_arithmetic', 'math_unary', 'math_clamp', 'text_join'].includes(t)) return 'math';
  if (['variables_get', 'shared_var_get', 'procedures_callreturn'].includes(t)) return 'var';
  if (['weekday', 'window', 'sun_event', 'interval', 'at_time', 'member_event', 'person_event', 'geofence_distance', 'lock_unlock', 'button_press', 'sleep_detect'].includes(t))
    return 'trigger';
  return 'sensor';
}

const AUTO_WRAP_REPORTERS = new Set([
  'meter',
  'climate',
  'room_env',
  'count_devices',
  'read_device',
  'clock',
  'member_pref',
  'math_arithmetic',
  'math_unary',
  'math_clamp',
  'variables_get',
  'shared_var_get',
  'procedures_callreturn',
]);

export type Target = { parent: Block; key: string; value?: boolean };
export type EvalBadge = { value: any; ok?: boolean };

export function flow(data: any, notify: () => void) {
  const revision = ref(0),
    defs = catalog(data),
    doc = ref<any>({}),
    target = shallowRef<Target>(),
    active = ref(''),
    picker = ref(false),
    drag = ref(''),
    hoverJoint = ref(''),
    hoverSlot = ref(''),
    hoverStep = ref<{ id: string; edge: 'before' | 'after' } | null>(null),
    query = ref(''),
    collapsed = reactive(new Set<string>()),
    evals = ref<Record<string, EvalBadge>>({}),
    diagnostics = ref<Record<string, 'error' | 'warning'>>({});
  const history: string[] = [],
    redo: string[] = [];
  const save = () => copy(doc.value);
  const roots = computed<Block[]>(() => doc.value.blocks?.blocks ?? []);
  const procedures = computed(() => roots.value.filter((n) => n.type === 'procedures_defnoreturn'));
  const returnProcedures = computed(() => roots.value.filter((n) => n.type === 'procedures_defreturn'));
  const variables = computed<{ id: string; name: string }[]>(() => doc.value.variables ?? []);
  const sharedVarNames = computed<string[]>(() => {
    const names = new Set<string>(Object.keys(data.sharedVars ?? {}));
    try {
      for (const n of indexWorkspace(doc.value).values()) {
        if (['shared_var_get', 'shared_var_set'].includes(n.type) && n.fields?.NAME) names.add(n.fields.NAME);
      }
    } catch {}
    return [...names];
  });
  const expression = (t: string) => Object.hasOwn(defs[t], 'output');
  const isDraggingExpr = computed(() => !!drag.value && !!defs[drag.value] && expression(drag.value));
  const isDraggingStmt = computed(() => !!drag.value && (!defs[drag.value] || !expression(drag.value)));
  const outputType = (t: string): string | undefined => defs[t]?.output ?? undefined;
  const expectedCheck = (at?: Target): string | undefined => {
    if (!at?.value) return undefined;
    if (at.key === 'IF' || /^IF\d+$/.test(at.key)) return 'Boolean';
    const arg = defs[at.parent.type]?.args0?.find((a) => a.name === at.key);
    return arg?.check ?? undefined;
  };
  const accepts = (t: string, check?: string) => {
    if (!expression(t)) return false;
    if (!check) return true;
    const out = outputType(t);
    if (out === null || out === undefined || out === check) return true;
    if (check === 'Boolean' && AUTO_WRAP_REPORTERS.has(t)) return true;
    return false;
  };
  function findEmptyExprTarget(): Target | undefined {
    const visit = (n?: Block): Target | undefined => {
      if (!n) return;
      const spec = defs[n.type];
      for (const a of spec?.args0 ?? []) {
        if (a.type === 'input_value') {
          const cur = child(n, a.name);
          if (!cur) return { parent: n, key: a.name, value: true };
          const nested = visit(cur);
          if (nested) return nested;
        }
      }
      if (n.type === 'controls_if') {
        for (const k of Object.keys(n.inputs ?? {})) {
          if (/^IF\d+$/.test(k)) {
            const cur = child(n, k);
            if (!cur) return { parent: n, key: k, value: true };
            const nested = visit(cur);
            if (nested) return nested;
          }
          if (/^DO\d+$/.test(k) || k === 'ELSE') {
            const nested = visit(child(n, k));
            if (nested) return nested;
          }
        }
      }
      if (n.type === 'procedures_defreturn' && !child(n, 'RETURN'))
        return { parent: n, key: 'RETURN', value: true };
      for (const k of ['DO', 'STACK', 'A', 'B']) {
        const nested = visit(child(n, k));
        if (nested) return nested;
      }
      return visit(n.next?.block);
    };
    for (const r of roots.value) {
      const hit = visit(r);
      if (hit) return hit;
    }
  }

  function load(w: any) {
    revision.value++;
    doc.value = copy(w);
    target.value = undefined;
    picker.value = false;
  }
  function commit(fn: () => void) {
    const state = JSON.stringify(doc.value);
    try {
      fn();
      indexWorkspace(doc.value);
    } catch (e) {
      load(JSON.parse(state));
      throw e;
    }
    history.push(state);
    if (history.length > 75) history.shift();
    redo.length = 0;
    evals.value = {};
    notify();
  }
  function undo(forward = false) {
    const [from, to] = forward ? [redo, history] : [history, redo];
    if (!from.length) return;
    to.push(JSON.stringify(doc.value));
    load(JSON.parse(from.pop()!));
    notify();
  }
  function choose(at?: Target) {
    target.value = at;
    picker.value = true;
    query.value = '';
  }
  function makeLiteralForCap(domain: any) {
    if (typeof domain?.[0] === 'boolean') return create('logic_boolean');
    if (typeof domain?.[0] === 'number') {
      const v = create('math_number');
      v.fields!.NUM = domain[0];
      return v;
    }
    const v = create('text');
    v.fields!.TEXT = domain?.[0] ?? '';
    return v;
  }
  function create(type: string): Block {
    const fields: any = {},
      n: Block = { id: uid(), type, fields };
    for (const a of defs[type].args0) {
      if (a.options) fields[a.name] = a.options[0][1];
      if (a.type === 'time') fields[a.name] = a.value;
      if (a.type === 'field_input') fields[a.name] = a.text;
      if (a.type === 'field_number') fields[a.name] = a.value;
      if (a.type === 'var') {
        if (!variables.value.length) (doc.value.variables ??= []).push({ name: '变量', id: uid() });
        fields.VAR = { id: variables.value[0].id };
      }
    }
    if (type === 'procedures_defnoreturn') {
      fields.NAME = '子流程 ' + (procedures.value.length + 1);
      n.extraState = { params: [] };
    }
    if (type === 'procedures_defreturn') {
      fields.NAME = '函数 ' + (returnProcedures.value.length + 1);
      n.extraState = { params: [] };
      n.inputs = { RETURN: { block: create('math_number') } };
    }
    if (type === 'procedures_callnoreturn') n.extraState = { name: procedures.value[0]?.fields?.NAME };
    if (type === 'procedures_callreturn') n.extraState = { name: returnProcedures.value[0]?.fields?.NAME };
    if (type === 'set_device')
      fields.CAP = Object.keys(data.devicesList.find((d) => d.id === fields.ID)?.caps ?? {})[0];
    if (type === 'read_device') {
      const dev = data.devicesList.find((d) => d.id === fields.ID);
      fields.CAP = Object.keys(dev?.readCaps ?? dev?.caps ?? {})[0];
    }
    if (type === 'step_device') {
      const dev = data.devicesList.find((d) => d.id === fields.ID);
      const numCap = Object.entries<any>(dev?.caps ?? {}).find(([, dom]) => typeof dom?.[0] === 'number');
      fields.CAP = numCap?.[0] ?? Object.keys(dev?.caps ?? {})[0];
      const delta = create('math_number');
      delta.fields!.NUM = numCap?.[0] === 'target' ? 1 : 10;
      n.inputs = { DELTA: { block: delta } };
    }
    if (type === 'ramp_device') {
      const dev = data.devicesList.find((d) => d.id === fields.ID);
      const numCap = Object.entries<any>(dev?.caps ?? {}).find(([, dom]) => typeof dom?.[0] === 'number');
      fields.CAP = numCap?.[0] ?? Object.keys(dev?.caps ?? {})[0];
      const sec = create('math_number');
      sec.fields!.NUM = 30;
      const val = create('math_number');
      val.fields!.NUM = numCap?.[0] === 'target' ? 25 : 80;
      n.inputs = { SECONDS: { block: sec }, VALUE: { block: val } };
    }
    if (type === 'toggle_automation') {
      fields.ENABLE = 'on';
      fields.RULE = data.automations?.[0]?.[1] ?? '';
    }
    if (type === 'device_multi') {
      const dev = data.devicesList.find((d) => d.id === fields.ID);
      const firstCap = Object.keys(dev?.caps ?? {})[0];
      const caps = firstCap ? [firstCap] : [];
      n.extraState = { caps };
      n.inputs = firstCap ? { ['VAL_' + firstCap]: { block: makeLiteralForCap(dev.caps[firstCap]) } } : {};
    }
    if (type === 'set_group') {
      fields.CAP = 'power';
      fields.OP = 'set';
    }
    if (type === 'set_device') {
      fields.OP = 'set';
    }
    if (type === 'set_device' || type === 'set_group') {
      const domain = data.devicesList.find((d) => d.id === fields.ID)?.caps?.[fields.CAP];
      const v = type === 'set_group' ? create('logic_boolean') : makeLiteralForCap(domain);
      n.inputs = { VALUE: { block: v } };
    }
    if (type === 'logic_compare') {
      const rhs = create('math_number');
      rhs.fields!.NUM = 0;
      n.inputs = { B: { block: rhs } };
    }
    if (type === 'wait') {
      const s = create('math_number');
      s.fields!.NUM = 10;
      n.inputs = { SECONDS: { block: s } };
    }
    if (type === 'controls_repeat_ext') {
      const t = create('math_number');
      t.fields!.NUM = 3;
      n.inputs = { TIMES: { block: t } };
    }
    if (type === 'math_unary') n.inputs = { NUM: { block: create('math_number') } };
    if (type === 'math_clamp') {
      const lo = create('math_number');
      lo.fields!.NUM = 0;
      const hi = create('math_number');
      hi.fields!.NUM = 100;
      n.inputs = { VALUE: { block: create('math_number') }, MIN: { block: lo }, MAX: { block: hi } };
    }
    if (type === 'shared_var_set') n.inputs = { VALUE: { block: create('math_number') } };
    if (type === 'variables_set') n.inputs = { VALUE: { block: create('math_number') } };
    if (type === 'math_change') {
      const d = create('math_number');
      d.fields!.NUM = 1;
      n.inputs = { DELTA: { block: d } };
    }
    return n;
  }
  function put(at: Target, n?: Block) {
    const { parent: p, key: k } = at;
    if (k === 'next') {
      if (n) p.next = { block: n };
      else delete p.next;
    } else if (n) (p.inputs ??= {})[k] = { block: n };
    else if (p.inputs) delete p.inputs[k];
  }
  function get(at: Target) {
    return at.key === 'next' ? at.parent.next?.block : child(at.parent, at.key);
  }
  function detach(n: Block) {
    for (const b of indexWorkspace(doc.value).values()) {
      if (b.next?.block?.id === n.id) {
        put({ parent: b, key: 'next' }, n.next?.block);
        return;
      }
      for (const k in b.inputs)
        if (child(b, k)?.id === n.id) {
          put({ parent: b, key: k }, n.next?.block);
          return;
        }
    }
    const i = roots.value.findIndex((b) => b.id === n.id);
    if (i >= 0) roots.value.splice(i, 1);
  }
  function reid(node: Block): Block {
    const cloned = copy(node);
    const walk = (b?: Block) => {
      if (!b) return;
      b.id = uid();
      for (const k of Object.keys(b.inputs ?? {})) {
        if (b.inputs![k].block) walk(b.inputs![k].block);
        if (b.inputs![k].shadow) walk(b.inputs![k].shadow);
      }
      if (b.next?.block) walk(b.next.block);
    };
    walk(cloned);
    return cloned;
  }
  function insert(type: string, at = target.value, source?: Block, init?: (n: Block) => void) {
    if (at?.value !== true && expression(type)) return;
    if (at?.value && !expression(type)) return;
    if (source && at) {
      if (get(at)?.id === source.id) return;
      if (
        source.id === at.parent.id ||
        indexWorkspace({ blocks: { blocks: [{ ...source, next: undefined }] } }).has(at.parent.id)
      )
        return;
    }
    let selected = '';
    commit(() => {
      let n = source ?? create(type);
      if (init) init(n);
      if (source) {
        detach(n);
        delete n.next;
      }
      // Smart Auto-Wrap: dropping a numeric/value reporter into a Boolean condition slot
      // wraps it into `logic_compare` with sensible default operator and unit-matched threshold.
      if (
        at?.value === true &&
        expectedCheck(at) === 'Boolean' &&
        outputType(n.type) !== 'Boolean' &&
        AUTO_WRAP_REPORTERS.has(n.type)
      ) {
        const vs = inferValueSpec(n, data);
        const wrapper = create('logic_compare');
        wrapper.fields!.OP = vs?.defaultOp ?? 'GT';
        let rhs: Block;
        if (vs?.kind === 'bool') {
          rhs = create('logic_boolean');
          rhs.fields!.BOOL = vs.defaultVal ? 'TRUE' : 'FALSE';
        } else if (vs?.kind === 'enum') {
          rhs = create('text');
          rhs.fields!.TEXT = String(vs.defaultVal ?? '');
        } else {
          rhs = create('math_number');
          rhs.fields!.NUM = vs?.defaultVal ?? 0;
        }
        wrapper.inputs = { A: { block: n }, B: { block: rhs } };
        n = wrapper;
      }
      selected = n.id;
      if (rootType(type) || !at) {
        (doc.value.blocks ??= { languageVersion: 0, blocks: [] }).blocks.push(n);
      } else {
        const existing = get(at);
        if (existing && !at.value) n.next = { block: existing };
        put(at, n);
      }
    });
    picker.value = false;
    query.value = '';
    active.value = selected;
    target.value = undefined;
  }
  function wrap(at: Target, wrapperType: string, op?: string) {
    const existing = get(at);
    if (!existing) return;
    commit(() => {
      const wrapper = create(wrapperType);
      if (op && wrapper.fields) wrapper.fields.OP = op;
      if (wrapperType === 'logic_negate') {
        wrapper.inputs = { BOOL: { block: existing } };
      } else if (wrapperType === 'held') {
        wrapper.inputs = { IF: { block: existing } };
      } else if (wrapperType === 'changed') {
        wrapper.inputs = { VALUE: { block: existing } };
      } else if (wrapperType === 'math_unary') {
        wrapper.inputs = { NUM: { block: existing } };
      } else if (wrapperType === 'math_clamp') {
        wrapper.inputs = { ...wrapper.inputs, VALUE: { block: existing } };
      } else if (wrapperType === 'between') {
        const lo = create('math_number');
        lo.fields!.NUM = 18;
        const hi = create('math_number');
        hi.fields!.NUM = 26;
        wrapper.inputs = { VALUE: { block: existing }, MIN: { block: lo }, MAX: { block: hi } };
      } else if (wrapperType === 'logic_compare') {
        const rhs = create('math_number');
        rhs.fields!.NUM = existing.type === 'climate' && existing.fields?.KEY === 'pm25' ? 75 : 26;
        wrapper.inputs = { A: { block: existing }, B: { block: rhs } };
      } else if (wrapperType === 'logic_operation') {
        wrapper.inputs = { A: { block: existing } };
      } else if (wrapperType === 'math_arithmetic') {
        const rhs = create('math_number');
        rhs.fields!.NUM = 1;
        wrapper.inputs = { A: { block: existing }, B: { block: rhs } };
      } else {
        wrapper.inputs = { A: { block: existing } };
      }
      put(at, wrapper);
      active.value = wrapper.id;
    });
  }
  function duplicate(n: Block) {
    commit(() => {
      const clone = reid({ ...n, next: undefined });
      if (n.next?.block) clone.next = { block: n.next.block };
      n.next = { block: clone };
      active.value = clone.id;
    });
  }
  function toggleDisable(n: Block) {
    commit(() => {
      if (n.disabledReasons?.length) delete n.disabledReasons;
      else n.disabledReasons = ['disabled'];
    });
  }
  function addElseIf(n: Block) {
    commit(() => {
      const inputs = (n.inputs ??= {});
      let idx = 1;
      while (Object.hasOwn(inputs, 'IF' + idx) || Object.hasOwn(inputs, 'DO' + idx)) idx++;
      inputs['IF' + idx] = { block: create('logic_boolean') };
      inputs['DO' + idx] = {} as any;
    });
  }
  function removeElseIf(n: Block, idx: number) {
    commit(() => {
      const inputs = n.inputs ?? {};
      const indices = Object.keys(inputs)
        .filter((k) => /^IF\d+$/.test(k))
        .map((k) => Number(k.slice(2)))
        .sort((a, b) => a - b);
      const nextInputs: Record<string, any> = {};
      if (inputs.ELSE) nextInputs.ELSE = inputs.ELSE;
      let cursor = 0;
      for (const old of indices) {
        if (old === idx) continue;
        if (inputs['IF' + old]) nextInputs['IF' + cursor] = inputs['IF' + old];
        if (inputs['DO' + old]) nextInputs['DO' + cursor] = inputs['DO' + old];
        cursor++;
      }
      n.inputs = nextInputs;
    });
  }
  function toggleElse(n: Block) {
    commit(() => {
      const has = Boolean(n.extraState?.hasElse || child(n, 'ELSE'));
      if (has) {
        if (n.inputs) delete n.inputs.ELSE;
        if (n.extraState) delete n.extraState.hasElse;
      } else {
        (n.extraState ??= {}).hasElse = true;
      }
    });
  }
  function resizeJoin(n: Block, delta: number) {
    commit(() => {
      const count = Math.min(16, Math.max(2, (n.extraState?.itemCount ?? 2) + delta));
      (n.extraState ??= {}).itemCount = count;
      if (delta < 0 && n.inputs) delete n.inputs['ADD' + count];
    });
  }
  function removeParam(n: Block, paramId: string) {
    commit(() => {
      if (n.extraState?.params) n.extraState.params = n.extraState.params.filter((p) => p.id !== paramId);
    });
  }
  function addMultiCap(n: Block, cap: string) {
    commit(() => {
      const dev = data.devicesList.find((d) => d.id === n.fields?.ID);
      const caps = ((n.extraState ??= {}).caps ??= []);
      if (!caps.includes(cap)) {
        caps.push(cap);
        (n.inputs ??= {})['VAL_' + cap] = { block: makeLiteralForCap(dev?.caps?.[cap]) };
      }
    });
  }
  function removeMultiCap(n: Block, cap: string) {
    commit(() => {
      if (n.extraState?.caps) n.extraState.caps = n.extraState.caps.filter((c) => c !== cap);
      if (n.inputs) delete n.inputs['VAL_' + cap];
    });
  }
  function addFlow(type: 'when' | 'manual') {
    commit(() => {
      const n = create(type);
      if (type === 'manual') n.fields!.NAME = '并行入口 ' + (roots.value.filter((r) => r.type === 'manual').length + 1);
      (doc.value.blocks ??= { languageVersion: 0, blocks: [] }).blocks.push(n);
      active.value = n.id;
    });
  }
  function addVar(name = '') {
    commit(() => {
      const vName = name.trim() || '变量 ' + (variables.value.length + 1);
      (doc.value.variables ??= []).push({ id: uid(), name: vName });
    });
  }
  function renameVar(id: string, name: string) {
    const v = name.trim();
    if (!v) return;
    commit(() => {
      for (const p of [
        ...variables.value,
        ...[...procedures.value, ...returnProcedures.value].flatMap((b) => b.extraState?.params ?? []),
      ])
        if (p.id === id) p.name = v;
    });
  }
  function deleteVar(id: string) {
    commit(() => {
      doc.value.variables = variables.value.filter((v) => v.id !== id);
    });
  }
  function drop(at: Target) {
    const source = indexWorkspace(doc.value).get(drag.value);
    const type = source?.type ?? drag.value;
    drag.value = '';
    hoverJoint.value = '';
    hoverSlot.value = '';
    hoverStep.value = null;
    if (!type || !defs[type] || rootType(type)) return;
    if (at.value && expression(type)) insert(type, at, source);
    else if (!at.value && !expression(type)) insert(type, at, source);
  }
  function reuse(source: any) {
    const library = copy(source);
    const names = new Set([...procedures.value, ...returnProcedures.value].map((d) => d.fields!.NAME));
    const rename = new Map<string, string>();
    const ids = new Map<string, string>();
    const remap = (id: string) => {
      if (!ids.has(id)) ids.set(id, uid());
      return ids.get(id)!;
    };
    for (const def of library.blocks.blocks) {
      const base = def.fields.NAME;
      let name = base;
      for (let i = 2; names.has(name); i++) name = base + ' ' + i;
      names.add(name);
      rename.set(base, name);
      def.fields.NAME = name;
      for (const p of def.extraState?.params ?? []) p.id = remap(p.id);
    }
    for (const n of indexWorkspace(library).values()) {
      n.id = uid();
      if (n.fields?.VAR) n.fields.VAR.id = remap(n.fields.VAR.id);
      if (['procedures_callnoreturn', 'procedures_callreturn'].includes(n.type))
        n.extraState.name = rename.get(n.extraState.name);
    }
    commit(() => {
      for (const v of library.variables ?? [])
        if (ids.has(v.id)) (doc.value.variables ??= []).push({ ...v, id: remap(v.id) });
      roots.value.push(...library.blocks.blocks);
    });
    active.value = library.blocks.blocks[0].id;
    picker.value = false;
    target.value = undefined;
  }
  function remove(n: Block) {
    commit(() => detach(n));
    target.value = undefined;
  }
  function findSlotOf(nodeId: string): Target | undefined {
    for (const b of indexWorkspace(doc.value).values()) {
      for (const k of Object.keys(b.inputs ?? {})) {
        if (child(b, k)?.id === nodeId) return { parent: b, key: k, value: true };
      }
    }
  }
  function removeExprAt(at: Target) {
    if (!at?.value) return;
    commit(() => {
      // Deleting one side of A 且/或 B cleanly collapses the operator to the surviving side.
      if (at.parent.type === 'logic_operation' && (at.key === 'A' || at.key === 'B')) {
        const siblingKey = at.key === 'A' ? 'B' : 'A';
        const sibling = child(at.parent, siblingKey);
        const parentSlot = findSlotOf(at.parent.id);
        if (sibling && parentSlot) {
          put(parentSlot, sibling);
          return;
        }
      }
      // On device capability slots, restore the smart default literal instead of leaving an empty hole.
      if (
        ['set_device', 'set_group', 'device_multi'].includes(at.parent.type) &&
        (at.key === 'VALUE' || at.key.startsWith('VAL_'))
      ) {
        const cap = at.parent.type === 'device_multi' ? at.key.slice(4) : at.parent.fields?.CAP;
        let domain: any;
        if (at.parent.type === 'set_group') {
          const dev = data.devicesList.find(
            (d: any) =>
              !d.high &&
              d.type !== 'lock' &&
              (at.parent.fields?.ROLE === 'all' || d.roles?.includes(at.parent.fields?.ROLE)) &&
              Object.hasOwn(d.caps, cap),
          );
          domain = dev?.caps?.[cap];
        } else {
          domain = data.devicesList.find((d: any) => d.id === at.parent.fields?.ID)?.caps?.[cap];
        }
        if (domain?.length) {
          put(at, makeLiteralForCap(domain));
          return;
        }
      }
      put(at);
    });
    target.value = undefined;
  }
  function toggleCollapse(id: string) {
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
  }
  return {
    revision,
    defs,
    doc,
    data,
    reuse,
    roots,
    procedures,
    returnProcedures,
    variables,
    sharedVarNames,
    active,
    target,
    picker,
    query,
    drag,
    hoverJoint,
    hoverSlot,
    hoverStep,
    isDraggingExpr,
    isDraggingStmt,
    findEmptyExprTarget,
    collapsed,
    evals,
    diagnostics,
    save,
    load,
    commit,
    undo,
    choose,
    insert,
    wrap,
    duplicate,
    toggleDisable,
    addElseIf,
    removeElseIf,
    toggleElse,
    resizeJoin,
    removeParam,
    addMultiCap,
    removeMultiCap,
    addFlow,
    addVar,
    renameVar,
    deleteVar,
    drop,
    remove,
    removeExprAt,
    toggleCollapse,
    expression,
    expectedCheck,
    accepts,
    makeLiteralForCap,
    put,
    get,
  };
}
export type Flow = ReturnType<typeof flow>;
