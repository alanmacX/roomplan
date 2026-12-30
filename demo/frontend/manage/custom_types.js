import { computeEnergyWatts, validateEnergyFormula } from '../../shared/energy_formula.ts';

const CATEGORIES = [
  ['appliance', '通用电器'],
  ['climate', '温湿环境'],
  ['hvac', '暖通空调'],
  ['lighting', '照明灯具'],
  ['shade', '窗帘遮阳'],
  ['security', '安防门锁'],
  ['media', '影音娱乐'],
  ['power', '电源插座'],
  ['sensor', '环境传感'],
  ['trigger', '触发器'],
];

const ROLES = [
  ['lighting', '灯光'],
  ['hvac', '空调'],
  ['floor_heat', '地暖'],
  ['shade', '窗帘'],
  ['air_purifier', '净化'],
  ['humidifier', '加湿'],
  ['dehumidifier', '除湿'],
  ['security_lock', '门锁'],
  ['power_outlet', '插座'],
  ['cleaning', '清洁'],
  ['media', '影音'],
  ['sensor', '传感器'],
];

const SHAPES = [
  ['box', '方块'],
  ['cylinder', '圆柱'],
  ['puck', '扁圆'],
  ['panel', '壁挂板'],
  ['tall', '立柱'],
  ['dome', '半球'],
];

const COLORS = ['#60a5fa', '#34d399', '#fbbf24', '#fb923c', '#a78bfa', '#f472b6', '#94a3b8'];

const CURVE_MODES = [
  ['constant', '恒定'],
  ['linear', '随档位线性'],
  ['delta_temp', '随温差变频'],
  ['duty_cycle', '间歇启停'],
  ['formula', '自定义公式'],
];

const FORMULA_TEMPLATES = [
  ['指数调光', 'idle + (rated - idle) * pow(val / 100, 1.6)'],
  ['变频温差', 'idle + (rated - idle) * clamp(abs(indoor - val) / 8, 0.2, 1)'],
  ['三档阶梯', 'val <= 33 ? rated * 0.35 : (val <= 66 ? rated * 0.65 : rated)'],
  ['室内外温差', 'idle + (rated - idle) * clamp(abs(outdoor - indoor) / 15, 0.25, 1)'],
];

const FORMULA_VARS = [
  ['rated', '额定功率'],
  ['idle', '待机功率'],
  ['val', '当前调节值'],
  ['indoor', '室温'],
  ['outdoor', '室外温度'],
  ['eco', '节能模式'],
  ['t', '运行秒数'],
];

const FORMULA_FUNCS = [
  ['pow(, 2)', '次方'],
  ['clamp(, 0, 1)', '限幅'],
  ['abs()', '绝对值'],
];

const TEMPLATES = {
  lamp: {
    label: '吸顶灯', code: 'custom_lamp', name: '吸顶灯', device_kind: 'actuator', category: 'lighting',
    automation_roles: ['lighting'], shape3d: 'dome', color: '#fbbf24', w: 38, h: 38, height3d: 12,
    lumens_gain: 220, risk_level: 'normal', hide_in_main: false, non_spatial: false, participation_mode: 'auto',
    capabilities: [
      { key: 'power', label: '开关', kind: 'bool', default: false },
      { key: 'level', label: '亮度', kind: 'range', min: 1, max: 100, step: 1, unit: '%', default: 65, staged_when_off: true },
      { key: 'color_temp', label: '色温', kind: 'enum', options: '暖白, 自然光, 冷白', default: '暖白', staged_when_off: true },
    ],
    read_capabilities: [],
    energy_profile: {
      supply: 'mains', rated_w: 24, idle_w: 0.3, battery_wh: 0, curve_mode: 'linear', curve_cap: 'level',
      duty_period_s: 120, duty_ratio: 0.5, formula: 'idle + (rated - idle) * (val / 100)',
      low_power_mode: { enabled: true, cap: 'eco_mode', value: true, factor: 0.6 },
    },
  },
  ac: {
    label: '空调', code: 'custom_ac', name: '空调', device_kind: 'actuator', category: 'hvac',
    automation_roles: ['hvac'], shape3d: 'panel', color: '#60a5fa', w: 76, h: 28, height3d: 30,
    lumens_gain: 0, risk_level: 'normal', hide_in_main: false, non_spatial: false, participation_mode: 'auto',
    capabilities: [
      { key: 'power', label: '开关', kind: 'bool', default: false },
      { key: 'mode', label: '模式', kind: 'enum', options: '制冷, 制热, 除湿, 送风', default: '制冷' },
      { key: 'target', label: '目标温度', kind: 'range', min: 16, max: 30, step: 1, unit: '°C', default: 25, staged_when_off: true, readonly_when: { mode: '送风' } },
      { key: 'fan_speed', label: '风速', kind: 'range', min: 1, max: 5, step: 1, unit: '档', default: 3 },
    ],
    read_capabilities: [],
    energy_profile: {
      supply: 'mains', rated_w: 1500, idle_w: 2, battery_wh: 0, curve_mode: 'delta_temp', curve_cap: 'target',
      duty_period_s: 120, duty_ratio: 0.5, formula: 'idle + (rated - idle) * clamp(abs(indoor - val) / 8, 0.2, 1) * (eco ? 0.65 : 1)',
      low_power_mode: { enabled: true, cap: 'eco_mode', value: true, factor: 0.65 },
    },
  },
  heater: {
    label: '电暖器', code: 'custom_heater', name: '电暖器', device_kind: 'hybrid', category: 'hvac',
    automation_roles: ['floor_heat', 'hvac'], shape3d: 'panel', color: '#fb923c', w: 62, h: 18, height3d: 58,
    lumens_gain: 0, risk_level: 'normal', hide_in_main: false, non_spatial: false, participation_mode: 'auto',
    capabilities: [
      { key: 'power', label: '开关', kind: 'bool', default: false },
      { key: 'mode', label: '模式', kind: 'enum', options: '舒适, 节能, 防冻', default: '舒适' },
      { key: 'target', label: '目标温度', kind: 'range', min: 16, max: 32, step: 1, unit: '°C', default: 24, staged_when_off: true, readonly_when: { mode: '防冻' } },
    ],
    read_capabilities: [
      { key: 'surface_temp', label: '机身温度', kind: 'range', min: 15, max: 85, unit: '°C', default: 36 },
    ],
    energy_profile: {
      supply: 'mains', rated_w: 2000, idle_w: 2, battery_wh: 0, curve_mode: 'delta_temp', curve_cap: 'target',
      duty_period_s: 120, duty_ratio: 0.5, formula: 'idle + (rated - idle) * clamp(abs(indoor - val) / 8, 0.2, 1) * (eco ? 0.55 : 1)',
      low_power_mode: { enabled: true, cap: 'eco_mode', value: true, factor: 0.55 },
    },
  },
  humidifier: {
    label: '加湿器', code: 'custom_humidifier', name: '加湿器', device_kind: 'hybrid', category: 'climate',
    automation_roles: ['humidifier'], shape3d: 'cylinder', color: '#34d399', w: 26, h: 26, height3d: 36,
    lumens_gain: 0, risk_level: 'normal', hide_in_main: false, non_spatial: false, participation_mode: 'auto',
    capabilities: [
      { key: 'power', label: '开关', kind: 'bool', default: false },
      { key: 'target_rh', label: '目标湿度', kind: 'range', min: 35, max: 75, step: 5, unit: '%', default: 55 },
      { key: 'mist', label: '雾量', kind: 'range', min: 1, max: 3, step: 1, unit: '档', default: 2 },
    ],
    read_capabilities: [
      { key: 'water_pct', label: '剩余水量', kind: 'range', min: 0, max: 100, unit: '%', default: 80 },
    ],
    energy_profile: {
      supply: 'mains', rated_w: 35, idle_w: 0.5, battery_wh: 0, curve_mode: 'linear', curve_cap: 'mist',
      duty_period_s: 120, duty_ratio: 0.5, formula: 'idle + (rated - idle) * (val / 3)',
      low_power_mode: { enabled: true, cap: 'eco_mode', value: true, factor: 0.5 },
    },
  },
  curtain: {
    label: '电动窗帘', code: 'custom_curtain', name: '电动窗帘', device_kind: 'actuator', category: 'shade',
    automation_roles: ['shade'], shape3d: 'panel', color: '#34d399', w: 120, h: 16, height3d: 180,
    lumens_gain: 0, risk_level: 'normal', hide_in_main: false, non_spatial: false, participation_mode: 'auto',
    capabilities: [
      { key: 'position', label: '开合度', kind: 'range', min: 0, max: 100, step: 5, unit: '%', default: 80 },
    ],
    read_capabilities: [],
    energy_profile: {
      supply: 'mains', rated_w: 45, idle_w: 0.4, battery_wh: 0, curve_mode: 'duty_cycle', curve_cap: 'position',
      duty_period_s: 60, duty_ratio: 0.15, formula: 'eco ? idle : rated',
      low_power_mode: { enabled: false, cap: 'eco_mode', value: true, factor: 0.7 },
    },
  },
  outlet: {
    label: '智能插座', code: 'custom_outlet', name: '智能插座', device_kind: 'hybrid', category: 'power',
    automation_roles: ['power_outlet'], shape3d: 'box', color: '#94a3b8', w: 18, h: 18, height3d: 18,
    lumens_gain: 0, risk_level: 'normal', hide_in_main: false, non_spatial: false, participation_mode: 'auto',
    capabilities: [
      { key: 'power', label: '供电开关', kind: 'bool', default: false },
      { key: 'eco_cut', label: '待机断电', kind: 'bool', default: true },
    ],
    read_capabilities: [
      { key: 'load_w', label: '实时功率', kind: 'range', min: 0, max: 2500, unit: 'W', default: 120 },
    ],
    energy_profile: {
      supply: 'mains', rated_w: 100, idle_w: 0.5, battery_wh: 0, curve_mode: 'constant', curve_cap: '',
      duty_period_s: 120, duty_ratio: 0.5, formula: 'idle + rated',
      low_power_mode: { enabled: false, cap: 'eco_mode', value: true, factor: 0.5 },
    },
  },
  vacuum: {
    label: '扫地机器人', code: 'custom_vacuum', name: '扫地机器人', device_kind: 'hybrid', category: 'appliance',
    automation_roles: ['cleaning'], shape3d: 'puck', color: '#60a5fa', w: 36, h: 36, height3d: 12,
    lumens_gain: 0, risk_level: 'normal', hide_in_main: false, non_spatial: false, participation_mode: 'none',
    capabilities: [
      { key: 'power', label: '清扫', kind: 'bool', default: false },
      { key: 'mode', label: '模式', kind: 'enum', options: '自动清扫, 沿边, 回充', default: '自动清扫' },
      { key: 'suction', label: '吸力', kind: 'enum', options: '轻柔, 标准, 强力', default: '标准' },
    ],
    read_capabilities: [
      { key: 'dust_pct', label: '尘盒余量', kind: 'range', min: 0, max: 100, unit: '%', default: 65 },
    ],
    energy_profile: {
      supply: 'battery', rated_w: 45, idle_w: 0.4, battery_wh: 65, curve_mode: 'constant', curve_cap: '',
      duty_period_s: 120, duty_ratio: 0.5, formula: 'eco ? rated * 0.6 : rated',
      low_power_mode: { enabled: true, cap: 'eco_mode', value: true, factor: 0.6 },
    },
  },
  lock: {
    label: '智能门锁', code: 'custom_lock', name: '智能门锁', device_kind: 'actuator', category: 'security',
    automation_roles: ['security_lock'], shape3d: 'box', color: '#94a3b8', w: 20, h: 16, height3d: 36,
    lumens_gain: 0, risk_level: 'high', hide_in_main: false, non_spatial: false, participation_mode: 'none',
    capabilities: [
      { key: 'locked', label: '门锁锁定', kind: 'bool', default: true },
      { key: 'auto_lock', label: '自动上锁', kind: 'bool', default: true },
    ],
    read_capabilities: [],
    energy_profile: {
      supply: 'battery', rated_w: 0.04, idle_w: 0.01, battery_wh: 16, curve_mode: 'constant', curve_cap: '',
      duty_period_s: 120, duty_ratio: 0.5, formula: 'idle',
      low_power_mode: { enabled: false, cap: 'eco_mode', value: true, factor: 0.5 },
    },
  },
  temp_sensor: {
    label: '温湿度传感器', code: 'custom_temp_sensor', name: '温湿度传感器', device_kind: 'sensor', category: 'sensor',
    automation_roles: ['sensor'], shape3d: 'puck', color: '#60a5fa', w: 14, h: 14, height3d: 8,
    lumens_gain: 0, risk_level: 'normal', hide_in_main: true, non_spatial: false, participation_mode: 'none',
    capabilities: [],
    read_capabilities: [
      { key: 'temperature', label: '温度', kind: 'range', min: -10, max: 50, unit: '°C', default: 24 },
      { key: 'humidity', label: '湿度', kind: 'range', min: 0, max: 100, unit: '%', default: 52 },
    ],
    energy_profile: {
      supply: 'battery', rated_w: 0.01, idle_w: 0.002, battery_wh: 5, curve_mode: 'constant', curve_cap: '',
      duty_period_s: 120, duty_ratio: 0.5, formula: 'idle',
      low_power_mode: { enabled: false, cap: 'eco_mode', value: true, factor: 0.5 },
    },
  },
  air_sensor: {
    label: '空气质量传感器', code: 'custom_air_sensor', name: '空气质量传感器', device_kind: 'sensor', category: 'sensor',
    automation_roles: ['sensor'], shape3d: 'puck', color: '#34d399', w: 16, h: 16, height3d: 10,
    lumens_gain: 0, risk_level: 'normal', hide_in_main: true, non_spatial: false, participation_mode: 'none',
    capabilities: [],
    read_capabilities: [
      { key: 'co2_ppm', label: 'CO₂', kind: 'range', min: 350, max: 5000, unit: 'ppm', default: 620 },
      { key: 'pm25', label: 'PM2.5', kind: 'range', min: 0, max: 500, unit: 'μg/m³', default: 22 },
      { key: 'air_level', label: '等级', kind: 'enum', options: '优, 良, 差', default: '优' },
    ],
    energy_profile: {
      supply: 'mains', rated_w: 2.5, idle_w: 0.5, battery_wh: 0, curve_mode: 'constant', curve_cap: '',
      duty_period_s: 120, duty_ratio: 0.5, formula: 'idle + rated * 0.4',
      low_power_mode: { enabled: false, cap: 'eco_mode', value: true, factor: 0.5 },
    },
  },
  blank: {
    label: '空白设备', code: '', name: '', device_kind: 'actuator', category: 'appliance',
    automation_roles: [], shape3d: 'box', color: '#94a3b8', w: 40, h: 36, height3d: 40,
    lumens_gain: 0, risk_level: 'normal', hide_in_main: false, non_spatial: false, participation_mode: 'auto',
    capabilities: [{ key: 'power', label: '开关', kind: 'bool', default: false }],
    read_capabilities: [],
    energy_profile: {
      supply: 'mains', rated_w: 100, idle_w: 0.5, battery_wh: 0, curve_mode: 'constant', curve_cap: '',
      duty_period_s: 120, duty_ratio: 0.5, formula: 'idle + (rated - idle) * (val / 100)',
      low_power_mode: { enabled: false, cap: 'eco_mode', value: true, factor: 0.5 },
    },
  },
};

function cloneDraft(src) {
  return JSON.parse(JSON.stringify(src));
}

export function defaultCustomTypeDraft() {
  return cloneDraft(TEMPLATES.heater);
}

export function specToDraft(code, spec) {
  const deviceKind = spec.device_kind || (spec.readonly ? 'sensor' : (spec.read_caps && Object.keys(spec.read_caps).length ? 'hybrid' : 'actuator'));
  const capabilities = Object.entries(spec.caps || {}).map(([k, dom]) => {
    const m = spec.cap_meta?.[k] || {};
    if (m.kind === 'bool' || typeof dom[0] === 'boolean') {
      return { key: k, label: m.label || k, kind: 'bool', default: Boolean(m.default ?? false), readonly_when: m.readonly_when || null };
    }
    if (m.kind === 'range' || typeof dom[0] === 'number') {
      return {
        key: k, label: m.label || k, kind: 'range',
        min: m.min ?? dom[0], max: m.max ?? dom[1], step: m.step ?? 1, unit: m.unit || '',
        default: m.default ?? dom[0], staged_when_off: Boolean(m.staged_when_off),
        readonly_when: m.readonly_when || null,
      };
    }
    return {
      key: k, label: m.label || k, kind: 'enum',
      options: (m.options || dom || []).join(', '),
      default: m.default ?? dom[0],
      staged_when_off: Boolean(m.staged_when_off),
      readonly_when: m.readonly_when || null,
    };
  });
  const read_capabilities = Object.entries(spec.read_caps || {}).map(([k, dom]) => {
    const m = spec.read_meta?.[k] || {};
    const def = spec.telemetry_defaults?.[k];
    if (m.kind === 'bool' || typeof dom[0] === 'boolean') {
      return { key: k, label: m.label || k, kind: 'bool', default: Boolean(def ?? false) };
    }
    if (m.kind === 'range' || typeof dom[0] === 'number') {
      return { key: k, label: m.label || k, kind: 'range', min: m.min ?? dom[0], max: m.max ?? dom[1], unit: m.unit || '', default: def ?? dom[0] };
    }
    return { key: k, label: m.label || k, kind: 'enum', options: (m.options || dom || []).join(', '), default: def ?? dom[0] };
  });
  const ep = spec.energy_profile || {};
  return {
    code,
    name: spec.name || code,
    device_kind: deviceKind,
    category: spec.category || 'appliance',
    automation_roles: Array.isArray(spec.automation_roles) ? [...spec.automation_roles] : [],
    shape3d: spec.shape3d || 'box',
    color: spec.color || '#60a5fa',
    w: spec.w ?? 40, h: spec.h ?? 36, height3d: spec.height3d ?? 40,
    lumens_gain: spec.lumens_gain ?? 0,
    risk_level: spec.risk_level === 'high' ? 'high' : 'normal',
    hide_in_main: Boolean(spec.hide_in_main),
    non_spatial: Boolean(spec.non_spatial),
    participation_mode: spec.participation === null ? 'none' : 'auto',
    capabilities,
    read_capabilities,
    energy_profile: {
      supply: ep.supply === 'battery' ? 'battery' : 'mains',
      rated_w: ep.rated_w ?? 100,
      idle_w: ep.idle_w ?? 0.5,
      battery_wh: ep.battery_wh ?? 20,
      curve_mode: ep.curve_mode || 'constant',
      curve_cap: ep.curve_cap || '',
      duty_period_s: ep.duty_period_s ?? 120,
      duty_ratio: ep.duty_ratio ?? 0.5,
      formula: ep.formula || 'idle + (rated - idle) * (val / 100) * (eco ? 0.5 : 1)',
      low_power_mode: {
        enabled: Boolean(ep.low_power_mode?.enabled),
        cap: ep.low_power_mode?.cap || 'eco_mode',
        value: ep.low_power_mode?.value ?? true,
        factor: ep.low_power_mode?.factor ?? 0.5,
      },
    },
  };
}

export function createCustomTypesView({ ctx, state, esc, render }) {
  function ensureState() {
    if (!state.ctDraft) state.ctDraft = defaultCustomTypeDraft();
    if (!state.ctTab) state.ctTab = 'basic';
    if (!Array.isArray(state.ctList)) state.ctList = [];
  }

  async function loadTypes() {
    try {
      const all = await ctx.api.types();
      state.ctCatalog = all || {};
      state.ctList = Object.entries(all || {})
        .filter(([, s]) => s && s.custom)
        .map(([code, spec]) => ({ code, spec }));
    } catch {}
    render();
  }

  function renderCurvePreview(draft) {
    const ep = draft.energy_profile;
    const rated = Math.max(1, Number(ep.rated_w || 10));
    const idle = Math.max(0, Number(ep.idle_w || 0));
    const rangeCap = draft.capabilities.find(c => c.key === ep.curve_cap && c.kind === 'range');
    const vMin = rangeCap ? Number(rangeCap.min) : 0;
    const vMax = rangeCap ? Number(rangeCap.max) : 100;
    const period = Math.max(10, Number(ep.duty_period_s || 120));
    const samples = 36;
    const stdPts = [];
    const ecoPts = [];
    let maxW = rated;

    for (let i = 0; i < samples; i++) {
      const frac = i / (samples - 1);
      const val = ep.curve_mode === 'delta_temp' ? 16 + frac * 16 : vMin + frac * (vMax - vMin);
      const tSec = frac * period * 1.5;
      const wStd = computeEnergyWatts(ep, { rated, idle, val, valMin: vMin, valMax: vMax, indoor: 24, outdoor: 20, eco: false, tSec });
      const wEco = computeEnergyWatts(ep, { rated, idle, val, valMin: vMin, valMax: vMax, indoor: 24, outdoor: 20, eco: true, tSec });
      stdPts.push(wStd);
      ecoPts.push(wEco);
      if (wStd > maxW) maxW = wStd;
      if (wEco > maxW) maxW = wEco;
    }

    const W = 420, H = 96, padL = 6, padR = 6, padT = 8, padB = 8;
    const toPath = pts => pts.map((y, i) => {
      const px = padL + (i / (samples - 1)) * (W - padL - padR);
      const py = padT + (1 - Math.min(1, y / Math.max(1, maxW * 1.08))) * (H - padT - padB);
      return `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`;
    }).join(' ');

    const peakStd = Math.round(Math.max(...stdPts));
    const peakEco = Math.round(Math.max(...ecoPts));
    const midIdx = Math.floor(samples / 2);
    const midStd = Math.round(stdPts[midIdx]);
    const midEco = Math.round(ecoPts[midIdx]);
    const xStart = ep.curve_mode === 'delta_temp'
      ? '16°C'
      : ep.curve_mode === 'duty_cycle'
        ? '0s'
        : `${vMin}${rangeCap?.unit || ''}`;
    const xEnd = ep.curve_mode === 'delta_temp'
      ? '32°C'
      : ep.curve_mode === 'duty_cycle'
        ? `${Math.round(period * 1.5)}s`
        : `${vMax}${rangeCap?.unit || ''}`;
    return `
      <div class="ct-curve-card">
        <div class="ct-curve-head">
          <span>功率曲线预览</span>
          <div class="ct-curve-stats">
            <span class="ct-metric"><em>峰值</em><strong>${peakStd}W</strong></span>
            <span class="ct-metric"><em>中位</em><strong>${midStd}W</strong></span>
            ${ep.low_power_mode?.enabled ? `<span class="ct-metric is-eco"><em>节能</em><strong>${midEco}W</strong></span>` : ''}
          </div>
        </div>
        <svg class="ct-curve-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
          <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" class="ct-curve-axis"/>
          <path d="${toPath(stdPts)}" class="ct-curve-line"/>
          ${ep.low_power_mode?.enabled ? `<path d="${toPath(ecoPts)}" class="ct-curve-line is-eco"/>` : ''}
        </svg>
        <div class="ct-curve-axes">
          <span>${esc(xStart)}</span>
          <span>0W – ${Math.round(maxW)}W</span>
          <span>${esc(xEnd)}</span>
        </div>
      </div>`;
  }

  function renderBasicTab(d) {
    return `
      <div class="mg-spec-band ct-basic-band">
        <div class="mg-kv-row">
          <span class="mg-kv-lbl">名称</span>
          <div class="mg-kv-val">
            <input class="mg-input mg-kv-input" data-ct-f="name" value="${esc(d.name)}" placeholder="例如：智能取暖器">
          </div>
        </div>
        <div class="mg-kv-row">
          <span class="mg-kv-lbl">设备类型</span>
          <div class="mg-kv-val mg-chip-row">
            ${[['actuator', '可控设备'], ['sensor', '传感器'], ['hybrid', '可控 + 传感']].map(([k, l]) =>
              `<button type="button" class="mg-mini-pill ${d.device_kind === k ? 'is-on' : ''}" data-ct-kind="${k}">${l}</button>`
            ).join('')}
          </div>
        </div>
        <div class="mg-kv-row">
          <span class="mg-kv-lbl">所属分类</span>
          <div class="mg-kv-val mg-chip-row">
            ${CATEGORIES.map(([k, l]) =>
              `<button type="button" class="mg-mini-pill ${d.category === k ? 'is-on' : ''}" data-ct-cat="${k}">${l}</button>`
            ).join('')}
          </div>
        </div>
        <div class="mg-kv-row">
          <span class="mg-kv-lbl">分组角色</span>
          <div class="mg-kv-val mg-chip-row">
            ${ROLES.map(([k, l]) =>
              `<button type="button" class="mg-mini-pill ${d.automation_roles.includes(k) ? 'is-on' : ''}" data-ct-role="${k}">${l}</button>`
            ).join('')}
          </div>
        </div>
        <div class="mg-kv-row is-top">
          <span class="mg-kv-lbl">外观与颜色</span>
          <div class="mg-kv-val ct-appear-val">
            <div class="mg-chip-row">
              ${SHAPES.map(([k, l]) =>
                `<button type="button" class="mg-mini-pill ${d.shape3d === k ? 'is-on' : ''}" data-ct-shape="${k}">${l}</button>`
              ).join('')}
            </div>
            <div class="ct-color-row">
              ${COLORS.map(col =>
                `<button type="button" class="ct-swatch ${d.color === col ? 'is-on' : ''}" style="background:${col}" data-ct-color="${col}" aria-label="${col}"></button>`
              ).join('')}
            </div>
          </div>
        </div>
      </div>

      <details class="ct-adv" ${state.ctAdvOpen ? 'open' : ''}>
        <summary>更多设置</summary>
        <div class="ct-adv-body">
          <div class="mg-kv-row">
            <span class="mg-kv-lbl">类型编码</span>
            <div class="mg-kv-val">
              <input class="mg-input mg-kv-input ct-mono-left" data-ct-f="code" value="${esc(d.code)}" placeholder="留空自动生成">
            </div>
          </div>
          <div class="mg-kv-row">
            <span class="mg-kv-lbl">尺寸规格</span>
            <div class="mg-kv-val mg-kv-inline">
              <label class="mg-num-inline"><span>宽</span><input class="mg-input" type="number" min="12" max="400" data-ct-num="w" value="${esc(d.w)}"><em>cm</em></label>
              <label class="mg-num-inline"><span>深</span><input class="mg-input" type="number" min="12" max="400" data-ct-num="h" value="${esc(d.h)}"><em>cm</em></label>
              <label class="mg-num-inline"><span>高</span><input class="mg-input" type="number" min="8" max="260" data-ct-num="height3d" value="${esc(d.height3d)}"><em>cm</em></label>
            </div>
          </div>
          <div class="mg-kv-row">
            <span class="mg-kv-lbl">照度增益</span>
            <div class="mg-kv-val">
              <label class="mg-num-inline"><input class="mg-input" type="number" min="0" max="800" data-ct-num="lumens_gain" value="${esc(d.lumens_gain || 0)}"><em>lx</em></label>
            </div>
          </div>
          <div class="ct-switch-list">
            <label class="ct-toggle-row"><span>操作二次确认</span><input type="checkbox" class="mg-switch" data-ct-bool-risk ${d.risk_level === 'high' ? 'checked' : ''}></label>
            <label class="ct-toggle-row"><span>响应全关</span><input type="checkbox" class="mg-switch" data-ct-bool-part ${d.participation_mode !== 'none' ? 'checked' : ''}></label>
            <label class="ct-toggle-row"><span>主界面隐藏</span><input type="checkbox" class="mg-switch" data-ct-bool="hide_in_main" ${d.hide_in_main ? 'checked' : ''}></label>
            <label class="ct-toggle-row"><span>不绑定房间</span><input type="checkbox" class="mg-switch" data-ct-bool="non_spatial" ${d.non_spatial ? 'checked' : ''}></label>
          </div>
        </div>
      </details>`;
  }

  function renderCapsTab(d) {
    const canWrite = d.device_kind !== 'sensor';
    const canRead = d.device_kind !== 'actuator';
    const enumCaps = d.capabilities.filter(c => c.kind === 'enum');
    return `
      ${canWrite ? `
        <section class="ct-section">
          <div class="ct-sec-head">
            <h4>控制项</h4>
            <div class="mg-head-links">
              <button type="button" class="mg-act-btn" data-ct-add-cap="bool">+ 开关</button>
              <button type="button" class="mg-act-btn" data-ct-add-cap="range">+ 数值滑块</button>
              <button type="button" class="mg-act-btn" data-ct-add-cap="enum">+ 模式选择</button>
            </div>
          </div>
          <div class="ct-cap-list">
            ${d.capabilities.length ? d.capabilities.map((c, i) => `
              <div class="ct-cap-card" data-ct-ci="${i}">
                <div class="ct-cap-card-head">
                  <span class="ct-cap-type">${c.kind === 'bool' ? '开关' : c.kind === 'range' ? '数值滑块' : '模式选择'}</span>
                  <label class="ct-cap-name-field">
                    <span>名称</span>
                    <input class="mg-input" data-ct-cf="label" value="${esc(c.label)}" placeholder="例如：风速、目标温度">
                  </label>
                  <button type="button" class="mg-act-btn danger ct-cap-del" data-ct-del-cap="${i}" aria-label="删除">×</button>
                </div>
                <div class="ct-cap-card-body">
                  ${c.kind === 'range' ? `
                    <div class="ct-cap-fields-4">
                      <label class="ct-micro-field">
                        <span>最小值</span>
                        <input class="mg-input" type="number" data-ct-cf="min" value="${esc(c.min)}" placeholder="0">
                      </label>
                      <label class="ct-micro-field">
                        <span>最大值</span>
                        <input class="mg-input" type="number" data-ct-cf="max" value="${esc(c.max)}" placeholder="100">
                      </label>
                      <label class="ct-micro-field">
                        <span>步长</span>
                        <input class="mg-input" type="number" step="0.5" data-ct-cf="step" value="${esc(c.step ?? 1)}" placeholder="1">
                      </label>
                      <label class="ct-micro-field">
                        <span>单位</span>
                        <input class="mg-input" data-ct-cf="unit" value="${esc(c.unit || '')}" placeholder="如 °C / %">
                      </label>
                    </div>
                  ` : c.kind === 'enum' ? `
                    <label class="ct-micro-field">
                      <span>可选项（逗号分隔）</span>
                      <input class="mg-input" data-ct-cf="options" value="${esc(c.options)}" placeholder="如：标准, 节能, 强力">
                    </label>
                  ` : `
                    <div class="ct-cap-inline-row">
                      <span class="ct-micro-lbl">初始状态</span>
                      <div class="mg-chip-row">
                        <button type="button" class="mg-mini-pill ${!c.default ? 'is-on' : ''}" data-ct-bool-def="${i}:0">默认关</button>
                        <button type="button" class="mg-mini-pill ${c.default ? 'is-on' : ''}" data-ct-bool-def="${i}:1">默认开</button>
                      </div>
                    </div>
                  `}
                  ${c.kind !== 'bool' ? `
                    <div class="ct-cap-sub">
                      <label class="ct-inline-chk"><input type="checkbox" class="mg-switch" data-ct-cb="staged_when_off" ${c.staged_when_off ? 'checked' : ''}>关机时可预设</label>
                      ${enumCaps.length && c.kind === 'range' ? `
                        <div class="ct-inline-sel">
                          <span>以下模式不可调</span>
                          <div class="mg-chip-row">
                            <button type="button" class="mg-mini-pill ${!(c.readonly_when && Object.keys(c.readonly_when).length) ? 'is-on' : ''}" data-ct-lock-pick="${i}:">不限</button>
                            ${enumCaps.flatMap(ec => String(ec.options || '').split(/[,，]/).map(s => s.trim()).filter(Boolean).map(opt => {
                              const val = `${ec.key}=${opt}`;
                              const cur = c.readonly_when && Object.entries(c.readonly_when)[0];
                              const sel = cur && `${cur[0]}=${cur[1]}` === val;
                              return `<button type="button" class="mg-mini-pill ${sel ? 'is-on' : ''}" data-ct-lock-pick="${i}:${esc(val)}">${esc(ec.label)} ${esc(opt)}</button>`;
                            })).join('')}
                          </div>
                        </div>` : ''}
                    </div>` : ''}
                </div>
              </div>
            `).join('') : '<p class="mg-empty-inline">暂无控制项</p>'}
          </div>
        </section>` : ''}

      ${canRead ? `
        <section class="ct-section">
          <div class="ct-sec-head">
            <h4>传感数据</h4>
            <div class="mg-head-links">
              <button type="button" class="mg-act-btn" data-ct-add-rcap="range">+ 数值读数</button>
              <button type="button" class="mg-act-btn" data-ct-add-rcap="bool">+ 状态开关</button>
              <button type="button" class="mg-act-btn" data-ct-add-rcap="enum">+ 状态等级</button>
            </div>
          </div>
          <div class="ct-cap-list">
            ${d.read_capabilities.length ? d.read_capabilities.map((c, i) => `
              <div class="ct-cap-card" data-ct-rci="${i}">
                <div class="ct-cap-card-head">
                  <span class="ct-cap-type">${c.kind === 'bool' ? '状态开关' : c.kind === 'range' ? '数值读数' : '状态等级'}</span>
                  <label class="ct-cap-name-field">
                    <span>名称</span>
                    <input class="mg-input" data-ct-rcf="label" value="${esc(c.label)}" placeholder="例如：温度、CO₂">
                  </label>
                  <button type="button" class="mg-act-btn danger ct-cap-del" data-ct-del-rcap="${i}" aria-label="删除">×</button>
                </div>
                <div class="ct-cap-card-body">
                  ${c.kind === 'range' ? `
                    <div class="ct-cap-fields-3">
                      <label class="ct-micro-field">
                        <span>最小值</span>
                        <input class="mg-input" type="number" data-ct-rcf="min" value="${esc(c.min)}" placeholder="0">
                      </label>
                      <label class="ct-micro-field">
                        <span>最大值</span>
                        <input class="mg-input" type="number" data-ct-rcf="max" value="${esc(c.max)}" placeholder="100">
                      </label>
                      <label class="ct-micro-field">
                        <span>单位</span>
                        <input class="mg-input" data-ct-rcf="unit" value="${esc(c.unit || '')}" placeholder="如 °C / %">
                      </label>
                    </div>
                  ` : c.kind === 'enum' ? `
                    <label class="ct-micro-field">
                      <span>可选项（逗号分隔）</span>
                      <input class="mg-input" data-ct-rcf="options" value="${esc(c.options)}" placeholder="如：优, 良, 差">
                    </label>
                  ` : `<span class="mg-muted ct-bool-ro">开关状态（是 / 否）</span>`}
                </div>
              </div>
            `).join('') : '<p class="mg-empty-inline">暂无传感数据</p>'}
          </div>
        </section>` : ''}`;
  }

  function renderEnergyTab(d) {
    const ep = d.energy_profile;
    const rangeCaps = d.capabilities.filter(c => c.kind === 'range');
    const fCheck = ep.curve_mode === 'formula'
      ? validateEnergyFormula(ep.formula, [...d.capabilities.map(c => c.key), ...d.read_capabilities.map(c => c.key)])
      : { ok: true };
    const ecoPct = Math.round(Number(ep.low_power_mode?.factor ?? 0.5) * 100);
    return `
      <div class="mg-spec-band ct-energy-band">
        <div class="mg-kv-row">
          <span class="mg-kv-lbl">供电方式</span>
          <div class="mg-kv-val mg-kv-inline">
            <div class="mg-chip-row">
              <button type="button" class="mg-mini-pill ${ep.supply === 'mains' ? 'is-on' : ''}" data-ct-supply="mains">插电</button>
              <button type="button" class="mg-mini-pill ${ep.supply === 'battery' ? 'is-on' : ''}" data-ct-supply="battery">电池</button>
            </div>
            ${ep.supply === 'battery' ? `
              <label class="mg-num-inline">
                <span>电池容量</span>
                <input class="mg-input" type="number" min="0.5" max="2000" step="0.5" data-ct-ep="battery_wh" value="${esc(ep.battery_wh || 20)}">
                <em>Wh</em>
              </label>` : ''}
          </div>
        </div>

        <div class="mg-kv-row">
          <span class="mg-kv-lbl">功率规格</span>
          <div class="mg-kv-val mg-kv-inline">
            <label class="mg-num-inline">
              <span>额定</span>
              <input class="mg-input" type="number" min="0" max="10000" step="0.5" data-ct-ep="rated_w" value="${esc(ep.rated_w)}">
              <em>W</em>
            </label>
            <label class="mg-num-inline">
              <span>待机</span>
              <input class="mg-input" type="number" min="0" max="500" step="0.1" data-ct-ep="idle_w" value="${esc(ep.idle_w)}">
              <em>W</em>
            </label>
          </div>
        </div>

        <div class="mg-kv-row">
          <span class="mg-kv-lbl">低能耗模式</span>
          <div class="mg-kv-val mg-kv-eco">
            <input type="checkbox" class="mg-switch" data-ct-lpm-en ${ep.low_power_mode?.enabled ? 'checked' : ''} aria-label="低能耗模式">
            ${ep.low_power_mode?.enabled ? `
              <div class="ct-lpm-row mg-kv-lpm">
                <span>节能倍率</span>
                <input type="range" min="10" max="90" step="5" data-ct-lpm-factor value="${ecoPct}">
                <strong class="ct-mono">${ecoPct}%</strong>
              </div>` : ''}
          </div>
        </div>

        <div class="mg-kv-row">
          <span class="mg-kv-lbl">功耗曲线</span>
          <div class="mg-kv-val mg-chip-row">
            ${CURVE_MODES.map(([k, l]) =>
              `<button type="button" class="mg-mini-pill ${ep.curve_mode === k ? 'is-on' : ''}" data-ct-curve="${k}">${l}</button>`
            ).join('')}
          </div>
        </div>

        ${(ep.curve_mode === 'linear' || ep.curve_mode === 'delta_temp') && rangeCaps.length ? `
          <div class="mg-kv-row">
            <span class="mg-kv-lbl">关联控制项</span>
            <div class="mg-kv-val mg-chip-row">
              ${rangeCaps.map(c =>
                `<button type="button" class="mg-mini-pill ${ep.curve_cap === c.key ? 'is-on' : ''}" data-ct-curve-cap="${esc(c.key)}">${esc(c.label)}</button>`
              ).join('')}
            </div>
          </div>` : ''}

        ${ep.curve_mode === 'duty_cycle' ? `
          <div class="mg-kv-row">
            <span class="mg-kv-lbl">间歇参数</span>
            <div class="mg-kv-val mg-kv-inline">
              <label class="mg-num-inline">
                <span>周期</span>
                <input class="mg-input" type="number" min="10" max="3600" data-ct-ep="duty_period_s" value="${esc(ep.duty_period_s || 120)}">
                <em>秒</em>
              </label>
              <label class="mg-num-inline">
                <span>占空比</span>
                <input class="mg-input" type="number" min="5" max="100" data-ct-duty-pct value="${Math.round(Number(ep.duty_ratio ?? 0.5) * 100)}">
                <em>%</em>
              </label>
            </div>
          </div>` : ''}
      </div>

      ${ep.curve_mode === 'formula' ? `
        <div class="ct-formula-card">
          <div class="ct-formula-row">
            <span class="ct-formula-lbl">常用功耗模板</span>
            <div class="mg-chip-row">
              ${FORMULA_TEMPLATES.map(([lbl, expr]) =>
                `<button type="button" class="mg-mini-pill ${ep.formula === expr ? 'is-on' : ''}" data-ct-formula-tpl="${esc(expr)}">${esc(lbl)}</button>`
              ).join('')}
            </div>
          </div>
          <label class="ct-micro-field">
            <span>公式表达式（输出单位 W）</span>
            <input id="ctFormulaInput" class="mg-input ct-formula-input" data-ct-formula value="${esc(ep.formula || '')}" placeholder="idle + (rated - idle) * pow(val / 100, 1.6)">
          </label>
          <div class="ct-formula-vars">
            <div class="ct-var-group">
              <span class="ct-var-lbl">插入变量</span>
              <div class="ct-var-row">
                ${FORMULA_VARS.map(([code, lbl]) =>
                  `<button type="button" class="ct-var-chip" data-ct-ins-var="${esc(code)}"><span>${esc(lbl)}</span><code>${esc(code)}</code></button>`
                ).join('')}
              </div>
            </div>
            <div class="ct-var-group">
              <span class="ct-var-lbl">函数</span>
              <div class="ct-var-row">
                ${FORMULA_FUNCS.map(([code, lbl]) =>
                  `<button type="button" class="ct-var-chip" data-ct-ins-var="${esc(code)}"><span>${esc(lbl)}</span><code>${esc(code.split('(')[0])}()</code></button>`
                ).join('')}
              </div>
            </div>
          </div>
          <p class="err-text ct-formula-err" ${fCheck.ok ? 'hidden' : ''}>${fCheck.ok ? '' : esc(fCheck.error)}</p>
        </div>` : ''}

      ${renderCurvePreview(d)}`;
  }

  function renderTemplateTrigger() {
    ensureState();
    const isOpen = Boolean(state.ctTplOpen);
    return `
      <div class="mg-filter-wrap ct-tpl-wrap">
        <button type="button" class="mg-act-btn ${isOpen ? 'is-on' : ''}" data-ct-tpl-toggle aria-expanded="${isOpen}">
          <span>模板</span>
          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5L6 7.5L9 4.5"/></svg>
        </button>
        ${isOpen ? `
          <div class="glass-popover-menu ct-tpl-pop" role="menu" aria-label="选择模板">
            ${Object.entries(TEMPLATES).map(([k, t]) =>
              `<button type="button" class="ct-tpl-opt" role="menuitem" data-ct-tpl="${k}">${esc(t.label)}</button>`
            ).join('')}
          </div>` : ''}
      </div>`;
  }

  function renderCustomTypesBody() {
    ensureState();
    const d = state.ctDraft;
    return `
      ${state.ctList.length ? `
        <div class="ct-saved-list">
          ${state.ctList.map(({ code, spec }) => `
            <div class="ct-saved-item ${d.code === code ? 'is-on' : ''}">
              <button type="button" class="ct-saved-main" data-ct-edit="${esc(code)}">
                <span class="ct-saved-dot" style="background:${esc(spec.color || '#94a3b8')}"></span>
                <strong>${esc(spec.name)}</strong>
              </button>
              <button type="button" class="mg-act-btn" data-ct-add-dev="${esc(code)}">添加</button>
              <button type="button" class="mg-act-btn danger" data-ct-delete="${esc(code)}">删除</button>
            </div>
          `).join('')}
        </div>` : ''}

      <div class="ct-tabs" role="tablist">
        <button type="button" role="tab" aria-selected="${state.ctTab === 'basic'}" data-ct-tab="basic">基本</button>
        <button type="button" role="tab" aria-selected="${state.ctTab === 'caps'}" data-ct-tab="caps">功能</button>
        <button type="button" role="tab" aria-selected="${state.ctTab === 'energy'}" data-ct-tab="energy">能耗</button>
      </div>

      <div class="ct-pane">
        ${state.ctTab === 'caps' ? renderCapsTab(d) : state.ctTab === 'energy' ? renderEnergyTab(d) : renderBasicTab(d)}
      </div>`;
  }

  function renderCustomTypesView() {
    return `
      <div class="mg-head">
        <div class="ct-head-left">
          <button type="button" class="mg-act-btn" data-ct-back>← 返回</button>
          <h3>自定义设备类型</h3>
        </div>
        <div class="mg-head-links">
          ${renderTemplateTrigger()}
          <button type="button" class="mg-pill-btn primary" data-ct-save>保存类型</button>
        </div>
      </div>
      ${renderCustomTypesBody()}`;
  }

  function buildPayload(d) {
    const capabilities = d.capabilities.map(c => {
      if (c.kind === 'bool') return { key: c.key.trim(), label: c.label.trim(), kind: 'bool', default: Boolean(c.default) };
      if (c.kind === 'range') {
        return {
          key: c.key.trim(), label: c.label.trim(), kind: 'range',
          min: Number(c.min), max: Number(c.max), step: Number(c.step || 1), unit: String(c.unit || ''),
          default: c.default !== undefined ? Number(c.default) : Number(c.min),
          staged_when_off: Boolean(c.staged_when_off),
          ...(c.readonly_when ? { readonly_when: c.readonly_when } : {}),
        };
      }
      const opts = String(c.options || '').split(/[,，、/]/).map(s => s.trim()).filter(Boolean);
      return {
        key: c.key.trim(), label: c.label.trim(), kind: 'enum', options: opts,
        default: opts.includes(c.default) ? c.default : opts[0],
        staged_when_off: Boolean(c.staged_when_off),
      };
    });
    const read_capabilities = d.read_capabilities.map(c => {
      if (c.kind === 'bool') return { key: c.key.trim(), label: c.label.trim(), kind: 'bool', default: Boolean(c.default) };
      if (c.kind === 'range') {
        return { key: c.key.trim(), label: c.label.trim(), kind: 'range', min: Number(c.min), max: Number(c.max), unit: String(c.unit || ''), default: Number(c.default ?? c.min) };
      }
      const opts = String(c.options || '').split(/[,，、/]/).map(s => s.trim()).filter(Boolean);
      return { key: c.key.trim(), label: c.label.trim(), kind: 'enum', options: opts, default: opts[0] };
    });
    const finalCode = String(d.code || '').trim() || `custom_${Date.now().toString(36)}`;
    return {
      code: finalCode,
      name: String(d.name || '').trim(),
      device_kind: d.device_kind,
      category: d.category,
      automation_roles: d.automation_roles,
      shape3d: d.shape3d,
      color: d.color,
      w: Number(d.w || 40),
      h: Number(d.h || 36),
      height3d: Number(d.height3d || 40),
      lumens_gain: Number(d.lumens_gain || 0),
      risk_level: d.risk_level,
      hide_in_main: Boolean(d.hide_in_main),
      non_spatial: Boolean(d.non_spatial),
      participation: d.participation_mode === 'none' ? 'none' : 'auto',
      capabilities: d.device_kind === 'sensor' ? [] : capabilities,
      read_capabilities: d.device_kind === 'actuator' ? [] : read_capabilities,
      energy_profile: {
        supply: d.energy_profile.supply,
        rated_w: Number(d.energy_profile.rated_w || 0),
        idle_w: Number(d.energy_profile.idle_w || 0),
        battery_wh: Number(d.energy_profile.battery_wh || 20),
        curve_mode: d.energy_profile.curve_mode,
        curve_cap: d.energy_profile.curve_cap || '',
        duty_period_s: Number(d.energy_profile.duty_period_s || 120),
        duty_ratio: Number(d.energy_profile.duty_ratio || 0.5),
        formula: String(d.energy_profile.formula || ''),
        low_power_mode: d.energy_profile.low_power_mode,
      },
    };
  }

  async function handleClick(t) {
    ensureState();
    const d = state.ctDraft;
    if (t.closest('[data-ct-back]')) { state.showCustomTypes = false; render(); return true; }
    const tab = t.closest('[data-ct-tab]');
    if (tab) { state.ctTab = tab.dataset.ctTab; render(); return true; }
    if (t.closest('[data-ct-tpl-toggle]')) { state.ctTplOpen = !state.ctTplOpen; render(); return true; }
    const tpl = t.closest('[data-ct-tpl]');
    if (tpl) { state.ctDraft = cloneDraft(TEMPLATES[tpl.dataset.ctTpl] || TEMPLATES.blank); state.ctTplOpen = false; render(); return true; }
    const edit = t.closest('[data-ct-edit]');
    if (edit) {
      const code = edit.dataset.ctEdit;
      const spec = state.ctCatalog?.[code];
      if (spec) { state.ctDraft = specToDraft(code, spec); render(); }
      return true;
    }
    const del = t.closest('[data-ct-delete]');
    if (del) {
      const code = del.dataset.ctDelete;
      try {
        await ctx.api.deleteType(code);
        ctx.showToast('已删除设备类型');
        await loadTypes();
      } catch (err) { ctx.showToast(err.message, true); }
      return true;
    }
    const kind = t.closest('[data-ct-kind]');
    if (kind) { d.device_kind = kind.dataset.ctKind; render(); return true; }
    const cat = t.closest('[data-ct-cat]');
    if (cat) { d.category = cat.dataset.ctCat; render(); return true; }
    const role = t.closest('[data-ct-role]');
    if (role) {
      const rk = role.dataset.ctRole;
      d.automation_roles = d.automation_roles.includes(rk) ? d.automation_roles.filter(x => x !== rk) : [...d.automation_roles, rk];
      render(); return true;
    }
    const shape = t.closest('[data-ct-shape]');
    if (shape) { d.shape3d = shape.dataset.ctShape; render(); return true; }
    const color = t.closest('[data-ct-color]');
    if (color) { d.color = color.dataset.ctColor; render(); return true; }
    const supply = t.closest('[data-ct-supply]');
    if (supply) { d.energy_profile.supply = supply.dataset.ctSupply; render(); return true; }
    const curve = t.closest('[data-ct-curve]');
    if (curve) { d.energy_profile.curve_mode = curve.dataset.ctCurve; render(); return true; }
    const curveCap = t.closest('[data-ct-curve-cap]');
    if (curveCap) { d.energy_profile.curve_cap = curveCap.dataset.ctCurveCap; render(); return true; }
    const lockPick = t.closest('[data-ct-lock-pick]');
    if (lockPick) {
      const raw = String(lockPick.dataset.ctLockPick || '');
      const colonIdx = raw.indexOf(':');
      const ci = Number(raw.slice(0, colonIdx));
      const val = raw.slice(colonIdx + 1);
      const cap = d.capabilities[ci];
      if (cap) {
        if (!val) cap.readonly_when = null;
        else {
          const [k, v] = val.split('=');
          cap.readonly_when = { [k]: v };
        }
        render();
      }
      return true;
    }
    const boolDef = t.closest('[data-ct-bool-def]');
    if (boolDef) {
      const [idxStr, valStr] = String(boolDef.dataset.ctBoolDef || '').split(':');
      const cap = d.capabilities[Number(idxStr)];
      if (cap) { cap.default = valStr === '1'; render(); }
      return true;
    }
    const fTpl = t.closest('[data-ct-formula-tpl]');
    if (fTpl) {
      d.energy_profile.formula = fTpl.dataset.ctFormulaTpl || '';
      render();
      return true;
    }
    const insVar = t.closest('[data-ct-ins-var]');
    if (insVar) {
      const snippet = insVar.dataset.ctInsVar || '';
      const inp = document.getElementById('ctFormulaInput');
      if (inp && typeof inp.selectionStart === 'number') {
        const start = inp.selectionStart;
        const end = inp.selectionEnd ?? start;
        const cur = inp.value;
        const next = cur.slice(0, start) + snippet + cur.slice(end);
        d.energy_profile.formula = next;
        inp.value = next;
        const caret = snippet.endsWith('()') ? start + snippet.length - 1
          : snippet.includes('(,') ? start + snippet.indexOf('(') + 1
          : start + snippet.length;
        inp.focus();
        inp.setSelectionRange(caret, caret);
        const pane = inp.closest('.ct-pane');
        const box = pane?.querySelector('.ct-curve-card');
        if (box) box.outerHTML = renderCurvePreview(d);
        const errEl = pane?.querySelector('.ct-formula-err');
        if (errEl) {
          const chk = validateEnergyFormula(next, [...d.capabilities.map(c => c.key), ...d.read_capabilities.map(c => c.key)]);
          errEl.hidden = chk.ok;
          errEl.textContent = chk.ok ? '' : chk.error;
        }
      } else {
        d.energy_profile.formula = (d.energy_profile.formula || '') + snippet;
        render();
      }
      return true;
    }
    const addCap = t.closest('[data-ct-add-cap]');
    if (addCap) {
      const k = addCap.dataset.ctAddCap;
      const idx = d.capabilities.length + 1;
      if (k === 'bool') d.capabilities.push({ key: `flag_${idx}`, label: '新开关', kind: 'bool', default: false });
      else if (k === 'range') d.capabilities.push({ key: `level_${idx}`, label: '调节值', kind: 'range', min: 0, max: 100, step: 1, unit: '%', default: 50 });
      else d.capabilities.push({ key: `mode_${idx}`, label: '模式', kind: 'enum', options: '标准, 节能, 强力', default: '标准' });
      render(); return true;
    }
    const delCap = t.closest('[data-ct-del-cap]');
    if (delCap) { d.capabilities.splice(Number(delCap.dataset.ctDelCap), 1); render(); return true; }
    const addR = t.closest('[data-ct-add-rcap]');
    if (addR) {
      const k = addR.dataset.ctAddRcap;
      const idx = d.read_capabilities.length + 1;
      if (k === 'bool') d.read_capabilities.push({ key: `state_${idx}`, label: '状态', kind: 'bool', default: false });
      else if (k === 'range') d.read_capabilities.push({ key: `sensor_${idx}`, label: '读数', kind: 'range', min: 0, max: 100, unit: '', default: 25 });
      else d.read_capabilities.push({ key: `level_${idx}`, label: '等级', kind: 'enum', options: '优, 良, 差', default: '优' });
      render(); return true;
    }
    const delR = t.closest('[data-ct-del-rcap]');
    if (delR) { d.read_capabilities.splice(Number(delR.dataset.ctDelRcap), 1); render(); return true; }
    if (t.closest('[data-ct-save]')) {
      try {
        const payload = buildPayload(d);
        const res = await ctx.api.registerType(payload);
        if (res?.types && ctx.setTypes) ctx.setTypes(res.types);
        ctx.showToast(`已保存「${payload.name}」`);
        await loadTypes();
      } catch (err) { ctx.showToast(err.message, true); }
      return true;
    }
    return false;
  }

  function handleInput(t) {
    ensureState();
    const d = state.ctDraft;
    if (t.dataset.ctF) { d[t.dataset.ctF] = t.value; return true; }
    if (t.dataset.ctNum) { d[t.dataset.ctNum] = Number(t.value); return true; }
    if (t.dataset.ctEp) {
      d.energy_profile[t.dataset.ctEp] = Number(t.value);
      const box = t.closest('.ct-pane')?.querySelector('.ct-curve-card');
      if (box) box.outerHTML = renderCurvePreview(d);
      return true;
    }
    if (t.hasAttribute('data-ct-duty-pct')) {
      d.energy_profile.duty_ratio = Math.max(0.05, Math.min(1, Number(t.value) / 100));
      const box = t.closest('.ct-pane')?.querySelector('.ct-curve-card');
      if (box) box.outerHTML = renderCurvePreview(d);
      return true;
    }
    if (t.hasAttribute('data-ct-formula')) {
      d.energy_profile.formula = t.value;
      const pane = t.closest('.ct-pane');
      const box = pane?.querySelector('.ct-curve-card');
      if (box) box.outerHTML = renderCurvePreview(d);
      const errEl = pane?.querySelector('.ct-formula-err');
      if (errEl) {
        const chk = validateEnergyFormula(t.value, [...d.capabilities.map(c => c.key), ...d.read_capabilities.map(c => c.key)]);
        errEl.hidden = chk.ok;
        errEl.textContent = chk.ok ? '' : chk.error;
      }
      return true;
    }
    if (t.hasAttribute('data-ct-lpm-factor')) {
      d.energy_profile.low_power_mode.factor = Number(t.value) / 100;
      const lbl = t.parentElement?.querySelector('.ct-mono');
      if (lbl) lbl.textContent = `${t.value}%`;
      const box = t.closest('.ct-pane')?.querySelector('.ct-curve-card');
      if (box) box.outerHTML = renderCurvePreview(d);
      return true;
    }
    const ci = t.closest('[data-ct-ci]')?.dataset.ctCi;
    if (ci !== undefined && t.dataset.ctCf) {
      const c = d.capabilities[Number(ci)];
      const f = t.dataset.ctCf;
      c[f] = ['min', 'max', 'step'].includes(f) ? Number(t.value) : t.value;
      return true;
    }
    const rci = t.closest('[data-ct-rci]')?.dataset.ctRci;
    if (rci !== undefined && t.dataset.ctRcf) {
      const c = d.read_capabilities[Number(rci)];
      const f = t.dataset.ctRcf;
      c[f] = ['min', 'max'].includes(f) ? Number(t.value) : t.value;
      return true;
    }
    return false;
  }

  function handleChange(t) {
    ensureState();
    const d = state.ctDraft;
    if (t.hasAttribute('data-ct-bool-risk')) { d.risk_level = t.checked ? 'high' : 'normal'; return true; }
    if (t.hasAttribute('data-ct-bool-part')) { d.participation_mode = t.checked ? 'auto' : 'none'; return true; }
    if (t.dataset.ctBool) { d[t.dataset.ctBool] = t.checked; return true; }
    if (t.hasAttribute('data-ct-lpm-en')) { d.energy_profile.low_power_mode.enabled = t.checked; render(); return true; }
    if (t.dataset.ctEpSel) { d.energy_profile[t.dataset.ctEpSel] = t.value; render(); return true; }
    if (t.hasAttribute('data-ct-lock')) {
      const c = d.capabilities[Number(t.dataset.ctLock)];
      if (c) {
        if (!t.value) c.readonly_when = null;
        else {
          const [k, v] = t.value.split('=');
          c.readonly_when = { [k]: v };
        }
      }
      return true;
    }
    const ci = t.closest('[data-ct-ci]')?.dataset.ctCi;
    if (ci !== undefined && t.dataset.ctCb) {
      d.capabilities[Number(ci)][t.dataset.ctCb] = t.checked;
      return true;
    }
    return false;
  }

  function loadSpecIntoDraft(code, spec) {
    state.ctDraft = specToDraft(code, spec);
    state.ctTab = 'basic';
    state.ctQr = null;
  }

  return { renderCustomTypesView, renderCustomTypesBody, renderTemplateTrigger, loadTypes, loadSpecIntoDraft, handleClick, handleInput, handleChange };
}
