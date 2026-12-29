import { indexWorkspace } from '../../shared/program.ts';

type Data = Record<string, any>;
const input = (name: string, check?: string) => ({ type: 'input_value', name, check });
const slot = (name: string) => ({ type: 'input_statement', name });
const drop = (name: string, options: any[]) => ({
  type: 'field_dropdown',
  name,
  options: options.length ? options : [['—', '-']],
});
const action = { previousStatement: null, nextStatement: null };
const reporter = { output: null };
export function catalog(data: Data) {
  const devices = data.devicesList.filter((d) => Object.keys(d.caps).length);
  const names = devices.map((d) => [d.name, d.id]);
  const writable = devices
    .filter((d) => !d.high && !d.readonly && d.type !== 'lock' && d.type !== 'sensor')
    .map((d) => [d.name, d.id]);
  const numericWritable = devices
    .filter(
      (d) =>
        !d.high &&
        !d.readonly &&
        d.type !== 'lock' &&
        d.type !== 'sensor' &&
        Object.values<any>(d.caps).some((dom) => Array.isArray(dom) && typeof dom[0] === 'number'),
    )
    .map((d) => [d.name, d.id]);
  // Never let a removed device silently bind to the first remaining one on reload.
  for (const n of indexWorkspace(data.workspace).values()) {
    const id = n.fields?.ID;
    const list =
      n.type === 'read_device'
        ? names
        : ['set_device', 'device_multi', 'toggle_device'].includes(n.type)
          ? writable
          : n.type === 'step_device'
            ? numericWritable
            : n.type === 'scene'
              ? data.scenes
              : null;
    if (list && id && !list.some((pair) => pair[1] === id)) list.push(['⚠ ' + id, id]);
  }
  const labels = (entries: Data) => Object.entries(entries).map(([k, v]) => [v, k]);
  const caps = labels(
    Object.assign(
      {},
      ...devices.map((d) => Object.fromEntries(Object.keys(d.caps).map((k) => [k, d.meta?.[k]?.label || k]))),
    ),
  );
  const defs: any[] = [];
  const add = (type: string, colour: string, message0: string, args0: any[], extra: Data) =>
    defs.push({ type, colour, message0, args0, ...extra });
  const amber = '#f59e0b',
    sky = '#38bdf8',
    emerald = '#10b981',
    violet = '#8b5cf6',
    cyan = '#06b6d4',
    rose = '#ec4899';
  const bool = { output: 'Boolean' };
  const num = { output: 'Number' };
  const seconds = (value: number) => ({ type: 'field_number', name: 'SECONDS', value });
  const time = (name: string, value: string) => ({ type: 'time', name, value });
  const member = drop('MEMBER', data.members ?? []);
  const roomOptions = [...data.rooms, ['玄关与走廊', 'corridor'], ['全屋', 'any']];

  // --- Triggers & Time ---
  add('manual', amber, '%1', [{ type: 'field_input', name: 'NAME', text: '新场景' }], {
    nextStatement: null,
  });
  add('when', amber, '当 %1', [input('IF', 'Boolean')], { nextStatement: null });
  add(
    'weekday',
    amber,
    '今天是 %1',
    [
      drop(
        'DAY',
        labels({
          weekdays: '周一至周五',
          weekend: '周末',
          mon: '周一',
          tue: '周二',
          wed: '周三',
          thu: '周四',
          fri: '周五',
          sat: '周六',
          sun: '周日',
        }),
      ),
    ],
    bool,
  );
  add('window', amber, '在 %1 至 %2', [time('FROM', '22:00'), time('TO', '06:00')], bool);
  add(
    'sun_event',
    amber,
    '%1 偏移 %2 分钟',
    [
      drop('EVENT', labels({ sunrise: '日出', sunset: '日落' })),
      { type: 'field_number', name: 'OFFSET', value: 0 },
    ],
    bool,
  );
  add('interval', amber, '每隔 %1 秒触发', [seconds(3600)], bool);
  add('held', amber, '%1 持续 %2 秒', [input('IF', 'Boolean'), seconds(300)], bool);
  add(
    'at_time',
    amber,
    '到达 %1',
    [{ type: 'field_number', name: 'HOUR', value: 8, min: 0, max: 23.999 }],
    bool,
  );
  add('clock', sky, '当前小时数', [], num);
  add(
    'member_event',
    amber,
    '任意成员 %1',
    [
      drop(
        'EVENT',
        labels({ arrive: '回家', arriving: '快到家', leave: '离家', sleep: '入睡', wake: '起床' }),
      ),
    ],
    bool,
  );
  add(
    'person_event',
    amber,
    '%1 %2',
    [
      member,
      drop(
        'EVENT',
        labels({ arrive: '回家', arriving: '快到家', leave: '离家', sleep: '入睡', wake: '起床' }),
      ),
    ],
    bool,
  );

  // --- Conditions & Home Status ---
  add('changed', sky, '%1 状态变化', [input('VALUE')], bool);
  add('changed_to', sky, '%1 变为 %2', [input('A'), input('B')], bool);
  add(
    'member_state',
    sky,
    '%1 处于 %2',
    [member, drop('STATE', labels({ home: '在家', away: '离家', sleep: '睡眠', awake: '清醒' }))],
    bool,
  );
  add(
    'member_pref',
    sky,
    '%1 的 %2',
    [
      member,
      drop(
        'KEY',
        labels({
          pref_temp: '舒适温度',
          sleep_temp: '睡眠温度',
          light_level: '偏好亮度',
          light_temp: '偏好色温',
        }),
      ),
    ],
    reporter,
  );
  add(
    'family_state',
    sky,
    '%1',
    [
      drop(
        'KEY',
        labels({
          someone_home: '有人在家',
          all_away: '全员离家',
          anyone_sleeping: '有人睡眠',
          nobody_sleeping: '无人睡眠',
          day: '白天时段',
          night: '夜间时段',
        }),
      ),
    ],
    bool,
  );
  add('read_device', sky, '%1 的 %2', [drop('ID', names), drop('CAP', caps)], reporter);
  add(
    'climate',
    sky,
    '%1',
    [
      drop(
        'KEY',
        labels({
          indoor: '室内温度',
          outdoor: '室外温度',
          humidity: '室内湿度',
          pm25: 'PM2.5',
          lux: '环境照度',
          weather: '天气',
          mode: '当前模式',
        }),
      ),
    ],
    reporter,
  );
  add('presence', sky, '%1 有人', [drop('ROOM', roomOptions)], bool);
  add(
    'room_state',
    sky,
    '%1 的 %2',
    [
      drop('ROOM', data.rooms),
      drop(
        'KEY',
        labels({
          occupied: '是否有人',
          sleep: '免打扰中',
          private: '隐私房间',
          manual_override: '手动接管中',
        }),
      ),
    ],
    reporter,
  );
  add(
    'meter',
    sky,
    '%1 · %2',
    [
      drop('ID', [['全屋', '*'], ...Object.values<any>(data.devices).map((d) => [d.name, d.id])]),
      drop('KEY', labels({ watts: '实时功率 W', kwh: '今日电量 kWh', cost: '今日电费 ¥', battery: '剩余电量 %' })),
    ],
    num,
  );

  // --- Device & System Actions ---
  add('device_multi', emerald, '控制 %1', [drop('ID', writable)], action);
  add(
    'set_device',
    emerald,
    '设置 %1 的 %2 为 %3',
    [drop('ID', writable), drop('CAP', caps), input('VALUE')],
    action,
  );
  const scopes = labels({
    whole_home: '全屋',
    public: '所有公共区',
    public_main: '公共活动区 · 不含走廊',
    rest: '所有卧室',
    work: '书房/工作区',
    corridor: '玄关与走廊',
  }).concat(data.rooms.map(([n, id]) => [n, 'room:' + id]));
  const roles = labels({
    all: '所有可开关设备',
    lighting: '灯光',
    hvac: '空调',
    shade: '窗帘',
    air_purifier: '空气净化器',
    dehumidifier: '除湿机',
    humidifier: '加湿器',
    floor_heat: '地暖',
    security: '安防监控',
  });
  const groupCaps = labels({
    ...Object.fromEntries(caps.map(([label, k]) => [k, label])),
    power: '电源开关',
    level: '亮度',
    target: '目标温度',
    position: '开合度',
    mode: '运行模式',
  });
  add(
    'set_group',
    emerald,
    '%1 %2 · %3 设为 %4',
    [drop('SCOPE', scopes), drop('ROLE', roles), drop('CAP', groupCaps), input('VALUE')],
    action,
  );
  add('toggle_device', emerald, '切换 %1 开关', [drop('ID', writable)], action);
  add(
    'step_device',
    emerald,
    '将 %1 的 %2 %3 %4',
    [
      drop('ID', numericWritable.length ? numericWritable : writable),
      drop('CAP', caps),
      drop('DIR', labels({ up: '增加', down: '减少' })),
      input('DELTA', 'Number'),
    ],
    action,
  );
  add('scene', emerald, '启动场景 %1', [drop('ID', data.scenes)], action);
  add(
    'set_security',
    emerald,
    '布防切换为 %1',
    [drop('STATE', labels({ disarmed: '撤防', armed: '离家警戒', night: '夜间警戒' }))],
    action,
  );
  add(
    'set_room_policy',
    emerald,
    '将 %1 设为 %2',
    [
      drop('ROOM', data.rooms),
      drop(
        'ACTION',
        labels({
          dnd_on: '开启免打扰',
          dnd_off: '关闭免打扰',
          private_on: '设为隐私房间',
          private_off: '对访客开放',
        }),
      ),
    ],
    action,
  );
  add('notify', emerald, '发送提醒 %1', [input('VALUE')], action);
  add('show', emerald, '记录日志 %1', [input('VALUE')], action);

  // --- Flow Control ---
  add('controls_if', violet, '如果 %1', [input('IF0', 'Boolean')], action);
  add('controls_repeat_ext', violet, '重复 %1 次', [input('TIMES', 'Number')], action);
  add(
    'controls_whileUntil',
    violet,
    '%1 %2 时循环',
    [drop('MODE', labels({ WHILE: '当', UNTIL: '直到' })), input('BOOL', 'Boolean')],
    action,
  );
  add('wait', violet, '等待 %1 秒', [input('SECONDS', 'Number')], action);
  add('wait_until', violet, '等到 %1 · 最多等 %2 秒', [input('IF', 'Boolean'), seconds(300)], action);
  add('guard', violet, '若 %1 不满足则停止', [input('IF', 'Boolean')], action);
  add('parallel', violet, '同时执行 %1 %2', [slot('A'), slot('B')], action);

  // --- Logic, Math & Text ---
  const choices = (name, items) =>
    drop(
      name,
      Object.entries(items).map(([k, v]) => [v, k]),
    );
  add(
    'math_arithmetic',
    cyan,
    '%1 %2 %3',
    [input('A', 'Number'), choices('OP', { ADD: '＋', MINUS: '−', MULTIPLY: '×', DIVIDE: '÷', POWER: '^' }), input('B', 'Number')],
    num,
  );
  add(
    'math_unary',
    cyan,
    '%1 %2',
    [
      choices('OP', { ROUND: '四舍五入', FLOOR: '向下取整', CEIL: '向上取整', ABS: '绝对值', RAND: '随机 0~' }),
      input('NUM', 'Number'),
    ],
    num,
  );
  add(
    'math_clamp',
    cyan,
    '限制 %1 在 %2 ~ %3',
    [input('VALUE', 'Number'), input('MIN', 'Number'), input('MAX', 'Number')],
    num,
  );
  add(
    'logic_compare',
    cyan,
    '%1 %2 %3',
    [input('A'), choices('OP', { EQ: '=', NEQ: '≠', LT: '<', LTE: '≤', GT: '>', GTE: '≥' }), input('B')],
    bool,
  );
  add(
    'logic_operation',
    cyan,
    '%1 %2 %3',
    [input('A', 'Boolean'), choices('OP', { AND: '且', OR: '或' }), input('B', 'Boolean')],
    bool,
  );
  add('between', cyan, '%1 在 %2 ~ %3 之间', [input('VALUE', 'Number'), input('MIN', 'Number'), input('MAX', 'Number')], bool);
  add('contains', cyan, '%1 包含 %2', [input('A'), input('B')], bool);
  add('logic_boolean', cyan, '%1', [choices('BOOL', { TRUE: '开启', FALSE: '关闭' })], bool);
  add('logic_negate', cyan, '非 %1', [input('BOOL', 'Boolean')], bool);
  add('math_number', cyan, '%1', [{ name: 'NUM', type: 'field_number', value: 0 }], num);
  add('text', cyan, '%1', [{ name: 'TEXT', type: 'field_input', text: '' }], reporter);
  add('text_join', cyan, '%1 + %2', [input('ADD0'), input('ADD1')], reporter);

  // --- Variables & Custom Blocks ---
  const variable = { type: 'var', name: 'VAR' };
  add('variables_get', rose, '%1', [variable], reporter);
  add('variables_set', rose, '设置 %1 为 %2', [variable, input('VALUE')], action);
  add('math_change', rose, '将 %1 增加 %2', [variable, input('DELTA', 'Number')], action);
  add('shared_var_get', rose, '全屋共享值 %1', [{ type: 'field_input', name: 'NAME', text: '状态' }], reporter);
  add(
    'shared_var_set',
    rose,
    '设置共享值 %1 为 %2',
    [{ type: 'field_input', name: 'NAME', text: '状态' }, input('VALUE')],
    action,
  );
  add(
    'procedures_defnoreturn',
    rose,
    '复用步骤 %1',
    [{ name: 'NAME', type: 'field_input', text: '复用步骤' }],
    {},
  );
  add(
    'procedures_defreturn',
    rose,
    '自定义计算 %1',
    [{ name: 'NAME', type: 'field_input', text: '自定义计算' }],
    {},
  );
  add('procedures_callnoreturn', rose, '运行 %1', [{ type: 'call', name: 'NAME' }], action);
  add('procedures_callreturn', rose, '%1', [{ type: 'call_ret', name: 'NAME' }], reporter);
  return Object.fromEntries(defs.map((d) => [d.type, d]));
}
