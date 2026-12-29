import {
  type Row,
  type Home,
  Problem,
  good_id,
  good_name,
  is_num,
  isRow,
  size,
  hasValue,
  contains,
  sequence,
  entries,
  numeric,
  integer,
} from '../domain.ts';
import catalog from '../data/types.json' with { type: 'json' };
const DEFAULT_DEVICE_TYPES: Row = catalog;
export function _enrich_matter_metadata(code: string, spec: Row): Row {
  // Backfill Matter-like clusters, participation, and automation_roles onto persisted or custom types.
  const base = DEFAULT_DEVICE_TYPES[code];
  const out = { ...spec };
  const caps = out.caps || {};
  // The bundled humidity rule predates the current dehumidifier mode list.
  if (code === 'dehumidifier' && Array.isArray(caps.mode) && !caps.mode.includes('除湿')) {
    out.caps = { ...caps, mode: [...caps.mode, '除湿'] };
  }
  const cap_meta = { ...(out.cap_meta || {}) };

  if (hasValue(base)) {
    out.clusters ??= base.clusters ?? [];
    out.risk_level ??= base.risk_level ?? 'normal';
    if (base.readonly != null) out.readonly = base.readonly;
    if (base.hide_in_main != null) out.hide_in_main = base.hide_in_main;
    if (base.non_spatial != null) out.non_spatial = base.non_spatial;
    if (base.read_caps) out.read_caps = { ...base.read_caps, ...(out.read_caps ?? {}) };
    if (base.read_meta) out.read_meta = { ...base.read_meta, ...(out.read_meta ?? {}) };
    if (base.telemetry_defaults) out.telemetry_defaults = { ...base.telemetry_defaults, ...(out.telemetry_defaults ?? {}) };
    if (contains(base, 'participation') && !contains(out, 'participation')) {
      out.participation = { ...base.participation };
    }
    if (['floor_heat', 'fan'].includes(code)) {
      out.automation_roles = sequence(base.automation_roles);
    } else {
      out.automation_roles ??= sequence(base.automation_roles ?? []);
    }
    for (let [ck, cm] of entries(base.cap_meta ?? {})) {
      if (contains(cap_meta, ck)) {
        cap_meta[ck] = { ...cm, ...cap_meta[ck] };
      } else if (contains(caps, ck)) {
        cap_meta[ck] = { ...cm };
      }
    }
  } else {
    out.risk_level ??= ['lock', 'camera'].includes(code) ? 'high' : 'normal';
    if (!contains(out, 'participation') && hasValue(caps) && code !== 'lock') {
      if (contains(caps, 'power')) {
        out.participation = { cap: 'power', on: true, off: false };
      } else if (contains(caps, 'position')) {
        out.participation = { cap: 'position', on: 80, off: 0 };
      }
    }
    if (!contains(out, 'clusters')) {
      const cl: any[] = [];
      if (contains(caps, 'power')) {
        cl.push({ id: '0x0006', name: '开关控制' });
      }
      if (contains(caps, 'locked')) {
        cl.push({ id: '0x0101', name: '门锁控制' });
      }
      if (contains(caps, 'level')) {
        cl.push({ id: '0x0008', name: '亮度控制' });
      }
      if (contains(caps, 'color_temp')) {
        cl.push({ id: '0x0300', name: '色温控制' });
      }
      if (contains(caps, 'target') || contains(caps, 'heat_temp')) {
        cl.push({ id: '0x0201', name: '恒温控制' });
      }
      if (contains(caps, 'fan_speed') || contains(caps, 'fan_level')) {
        cl.push({ id: '0x0202', name: '风速控制' });
      }
      if (contains(caps, 'position')) {
        cl.push({ id: '0x0102', name: '窗帘开合' });
      }
      if (contains(caps, 'target_rh')) {
        cl.push({ id: '0x0405', name: '湿度控制' });
      }
      if (contains(caps, 'volume')) {
        cl.push({ id: '0x050C', name: '媒体音频' });
      }
      if (contains(caps, 'suction')) {
        cl.push({ id: '0x0054', name: '清洁路径' });
      }
      out.clusters = cl;
    }
    if (!contains(out, 'automation_roles')) {
      const roles: any[] = [];
      const name_s = String(out.name ?? '');
      const cat = String(out.category ?? '');
      if (code === 'lock' || contains(caps, 'locked') || contains(name_s, '门锁')) {
        roles.push('security_lock');
      }
      if (code === 'outlet' || cat === 'power' || contains(name_s, '插座')) {
        roles.push('power_outlet');
      }
      if (code === 'vacuum' || contains(caps, 'suction') || contains(name_s, '扫')) {
        roles.push('cleaning');
      }
      if (code === 'speaker' || contains(caps, 'volume') || cat === 'media') {
        roles.push('media');
      }
      if (code === 'purifier' || contains(caps, 'fan_level') || contains(name_s, '净化')) {
        roles.push('air_purifier');
      }
      if (code === 'dehumidifier' || (contains(caps, 'target_rh') && contains(name_s, '除湿'))) {
        roles.push('dehumidifier');
      }
      if (code === 'humidifier' || (contains(caps, 'target_rh') && contains(name_s, '加湿'))) {
        roles.push('humidifier');
      }
      if (code === 'floor_heat' || contains(caps, 'heat_temp') || contains(name_s, '地暖')) {
        roles.push('floor_heat');
      }
      if (contains(caps, 'position') || cat === 'shade') {
        roles.push('shade');
      }
      if (cat === 'lighting' || contains(caps, 'level')) {
        roles.push('lighting');
      }
      if (cat === 'hvac' || contains(caps, 'target') || contains(caps, 'fan_speed')) {
        roles.push('hvac');
      }
      out.automation_roles = roles;
    }
  }
  const default_labels: Row = {
    power: '开关',
    locked: '门锁锁定',
    auto_lock: '自动上锁',
    eco_cut: '待机断电',
    child_lock: '童锁',
    oscillate: '摇头',
    mute: '静音',
    volume: '音量',
    fan_level: '风速档位',
    fan_speed: '风速',
    target_rh: '目标湿度',
    heat_temp: '地暖温度',
    suction: '吸力',
    mode: '模式',
    level: '亮度',
    target: '目标温度',
    position: '开合',
    color_temp: '色温',
    pan: '云台视角',
    night_vision: '红外夜视',
  };
  for (let [ck, dom] of entries(caps)) {
    if (!contains(cap_meta, ck) && Array.isArray(dom) && hasValue(dom)) {
      if (typeof dom[0] === 'boolean') {
        cap_meta[ck] = { label: default_labels[ck] ?? ck, kind: 'bool', default: hasValue(dom[0]) && false };
      } else if (['number', 'number'].includes(typeof dom[0])) {
        cap_meta[ck] = {
          label: default_labels[ck] ?? ck,
          kind: 'range',
          min: dom[0],
          max: dom[1],
          default: dom[0],
        };
      } else {
        cap_meta[ck] = {
          label: default_labels[ck] ?? ck,
          kind: 'enum',
          options: sequence(dom),
          default: dom[0],
        };
      }
    }
  }
  if (code === 'dehumidifier' && cap_meta.mode) cap_meta.mode = { ...cap_meta.mode, options: out.caps.mode };
  out.cap_meta = cap_meta;
  return out;
}

export function get_types(home: Home): any {
  if (home._catalog == null) {
    home._catalog = Object.fromEntries(
      entries(home.repo.read_types()).map(([code, spec]) => [code, _enrich_matter_metadata(code, spec)]),
    );
  }
  return home._catalog;
}

export function supports_actions(home: Home, spec: Row, values: Row): boolean {
  // Do not partially power an appliance that cannot perform the requested mode.
  const domains = spec.caps ?? {};
  const metadata = spec.cap_meta ?? {};
  for (let [cap, value] of entries(values)) {
    const field = metadata[cap] ?? {};
    if (hasValue(field.readonly) || field.writable === false) {
      return false;
    }
    if (!valid_cap_value(domains[cap], value)) {
      return false;
    }
    if (entries(field.readonly_when ?? {}).some(([k, v]) => values[k] === v)) {
      return false;
    }
  }
  return hasValue(values);
}

export function register_type(home: Home, body: Row): Row {
  // Dynamic configuration-driven registration of a new device type (F2 OCP).
  const code = body.code;
  const name = body.name;
  if (!good_id(code) || code === 'scanned') {
    throw new Problem('设备类型编码需为 1–80 位字母、数字、下划线或连字符。');
  }
  if (!good_name(name)) {
    throw new Problem('请输入有效的设备类型中文名称。');
  }
  const w = body.w ?? 46;
  const h = body.h ?? 42;
  if (!is_num(w, 12, 400) || !is_num(h, 12, 400)) {
    throw new Problem('默认尺寸需在 12–400 厘米之间。');
  }
  const raw_caps = body.capabilities;
  if (!Array.isArray(raw_caps) || size(raw_caps) > 8) {
    throw new Problem('能力定义列表需为 0–8 项数组。');
  }
  const caps: Row = {};
  const cap_meta: Row = {};
  for (let c of raw_caps) {
    if (!isRow(c) || !good_id(c.key) || !good_name(c.label)) {
      throw new Problem('能力项需包含合法的键名 key 与显示名 label。');
    }
    const key = c.key;
    const kind = c.kind ?? 'bool';
    if (kind === 'bool') {
      caps[key] = [true, false];
      cap_meta[key] = { label: c.label, kind: 'bool', default: hasValue(c.default ?? false) };
    } else if (kind === 'range') {
      let [lo, hi] = [c.min ?? 0, c.max ?? 100];
      if (!is_num(lo, -50, 5000) || !is_num(hi, -50, 5000) || lo >= hi) {
        throw new Problem(`能力 ${key} 的取值范围下限必须小于上限。`);
      }
      caps[key] = [
        hasValue(Number.isInteger(numeric(lo))) ? integer(lo) : lo,
        hasValue(Number.isInteger(numeric(hi))) ? integer(hi) : hi,
      ];
      cap_meta[key] = {
        label: c.label,
        kind: 'range',
        min: caps[key][0],
        max: caps[key][1],
        unit: String(c.unit ?? '').slice(0, 12),
        default: c.default ?? caps[key][0],
      };
    } else if (kind === 'enum') {
      const opts = c.options;

      if (!Array.isArray(opts) || !(2 <= size(opts) && size(opts) <= 8) || !opts.every((x) => good_name(x))) {
        throw new Problem(`枚举能力 ${key} 需提供 2–8 个有效选项。`);
      }
      caps[key] = opts.map((x) => String(x).trim());
      cap_meta[key] = { label: c.label, kind: 'enum', options: caps[key], default: caps[key][0] };
    } else {
      throw new Problem(`不支持的能力数据类型：${kind}`);
    }
  }
  const spec = _enrich_matter_metadata(code, {
    name: name.trim(),
    matter: String(body.matter ?? 'Custom Matter Cluster').slice(0, 48),
    category: String(body.category ?? 'appliance').slice(0, 24),
    mark: String(body.mark ?? '◈').slice(0, 2) || '◈',
    w: w,
    h: h,
    height3d: is_num(body.height3d ?? 55, 8, 260) ? (body.height3d ?? 55) : 55,
    color: String(body.color ?? '#c7d9d8').slice(0, 16),
    lumens_gain: is_num(body.lumens_gain ?? 0, 0, 800) ? (body.lumens_gain ?? 0) : 0,
    svg: "<rect x='5' y='5' width='22' height='22' rx='5' fill='#e0f2fe' stroke='#0369a1' stroke-width='1.6'/><circle cx='16' cy='16' r='4' fill='#0284c7'/>",
    caps: caps,
    cap_meta: cap_meta,
  });
  home.repo.save_type(code, spec);
  home._catalog = null;
  return { [code]: spec };
}

export function ensure_defaults(item: Row, type_spec: Row | null): void {
  if (!type_spec) {
    return;
  }
  const meta_map = type_spec.cap_meta ?? {};
  for (let [k, domain] of entries(type_spec.caps ?? {})) {
    if (!contains(item, k)) {
      if (contains(meta_map, k) && contains(meta_map[k], 'default')) {
        item[k] = meta_map[k].default;
      } else if (typeof domain[0] === 'boolean') {
        item[k] = false;
      } else {
        item[k] = domain[0];
      }
    }
  }
  for (let [k, v] of entries(type_spec.telemetry_defaults ?? {})) {
    if (!contains(item, k)) {
      item[k] = v;
    }
  }
}

export function valid_cap_value(domain: any[] | null, value: any): boolean {
  if (!domain?.length) {
    return false;
  }
  if (typeof domain[0] === 'boolean') {
    return typeof value === 'boolean';
  }
  if (['number', 'number'].includes(typeof domain[0])) {
    return is_num(value, domain[0], domain[1]);
  }
  return typeof value === 'string' && contains(domain, value);
}

export function execute_simulated(item: Row, capability: string, value: any, outcome: string = 'ok'): Row {
  // Execute atomic capability write on simulated device instance.
  const now_str = new Date().toTimeString().slice(0, 8);
  const desired: Row = { ...(item.desired || {}), [capability]: value };
  item.desired = desired;
  if (outcome === 'ok') {
    item[capability] = value;
    item.online = true;
    item.last_status = 'ok';
    item.updated_at = now_str;
    return { status: 'ok', staged: hasValue(capability !== 'power' && item.power === false) };
  }
  if (outcome === 'offline') {
    item.online = false;
    item.last_status = 'offline';
    return { status: 'offline', staged: false };
  }
  if (outcome === 'timeout') {
    item.last_status = 'timeout';
    return { status: 'timeout', staged: false };
  }
  item.last_status = 'fail';
  return { status: 'fail', staged: false };
}
