import { room_for_item, type Home, type Row } from '../domain.ts';
import { get_types, valid_cap_value } from './registry.ts';

export const SENSOR_READ_CAPS: Row = {
  occupied: [true, false],
  temperature: [-5, 48],
  humidity: [5, 100],
  lux: [0, 2000],
  online: [true, false],
};

export const SENSOR_READ_META: Row = {
  occupied: { label: '人体存在', kind: 'bool', readonly: true },
  temperature: { label: '室内温度', kind: 'range', min: -5, max: 48, unit: '°C', readonly: true },
  humidity: { label: '相对湿度', kind: 'range', min: 5, max: 100, unit: '%', readonly: true },
  lux: { label: '环境照度', kind: 'range', min: 0, max: 2000, unit: ' lx', readonly: true },
  online: { label: '在线状态', kind: 'bool', readonly: true },
};

export function deriveGeofenceZone(distanceM: number, approaching: boolean): string {
  const d = Number(distanceM ?? 0);
  if (d <= 80) return '在家';
  if (d <= 300) return '近家';
  if (d <= 2000 && approaching) return '归途';
  return '外出';
}

export interface DeviceContract {
  id: string;
  name: string;
  type: string;
  roomId?: string;
  roomName?: string;
  roles: string[];
  caps: Row;
  meta: Row;
  readCaps: Row;
  readMeta: Row;
  readonly: boolean;
  highRisk: boolean;
  fault: string | null;
  powerOnBehavior: string;
}

export interface ContractCheck {
  ok: boolean;
  severity: 'error' | 'warning';
  code: string;
  message: string;
  suggestion?: string;
}

export function getDeviceContract(home: Home, item: Row, plan?: Row): DeviceContract | null {
  if (!item) return null;
  const catalog = get_types(home);
  const spec = catalog[item.type];
  const room = plan ? room_for_item(plan, item) : undefined;
  const fault = item.sim_fault === 'offline' || item.sim_fault === 'timeout' ? item.sim_fault : null;
  const powerOnBehavior = String(item.power_on_behavior ?? 'restore');
  const onlineMeta = { label: '在线状态', kind: 'bool', readonly: true };
  if (item.type === 'sensor' || spec?.readonly) {
    const readCaps: Row = {
      ...(spec?.read_caps ?? SENSOR_READ_CAPS),
      online: [true, false],
    };
    const readMeta: Row = {
      ...(spec?.read_meta ?? SENSOR_READ_META),
      online: onlineMeta,
    };
    return {
      id: item.id,
      name: item.name,
      type: item.type,
      roomId: room?.id,
      roomName: room?.name,
      roles: spec?.automation_roles ?? ['sensor'],
      caps: {},
      meta: {},
      readCaps,
      readMeta,
      readonly: true,
      highRisk: false,
      fault,
      powerOnBehavior,
    };
  }
  if (!spec?.caps) return null;
  const readCaps: Row = {
    ...spec.caps,
    ...(spec.read_caps ?? {}),
    online: [true, false],
  };
  const readMeta: Row = {
    ...(spec.cap_meta ?? {}),
    ...(spec.read_meta ?? {}),
    online: onlineMeta,
  };
  return {
    id: item.id,
    name: item.name,
    type: item.type,
    roomId: room?.id,
    roomName: room?.name,
    roles: spec.automation_roles ?? [],
    caps: spec.caps,
    meta: spec.cap_meta ?? {},
    readCaps,
    readMeta,
    readonly: false,
    highRisk: spec.risk_level === 'high' || item.type === 'lock',
    fault,
    powerOnBehavior,
  };
}

export function listStudioDevices(home: Home, m: Row) {
  const out: Row[] = [];
  for (const item of m.plan.items) {
    const c = getDeviceContract(home, item, m.plan);
    if (!c) continue;
    if (Object.keys(c.readCaps).length === 0) continue;
    out.push({
      id: c.id,
      name: c.name,
      room: c.roomId,
      roles: c.roles,
      type: c.type,
      caps: c.readonly ? c.readCaps : c.caps,
      meta: c.readonly ? c.readMeta : c.meta,
      readCaps: c.readCaps,
      readMeta: c.readMeta,
      owner_member: item.owner_member ?? null,
      readonly: c.readonly,
      high: c.highRisk,
    });
  }
  return out;
}

export interface SafeReadResult {
  ok: boolean;
  value: any;
  offline: boolean;
  degraded: boolean;
  fallbackSource?: string;
  reason?: string;
}

export function readDeviceCapability(home: Home, m: Row, item: Row | undefined, cap: string): any {
  if (!item) return undefined;
  const offline = item.sim_fault === 'offline' || item.sim_fault === 'timeout';
  if (cap === 'online') return !offline;
  if (item.type === 'sensor') {
    if (offline) {
      if (cap === 'occupied') return false;
      throw Error(`${item.name}离线，无法读取传感数据`);
    }
    const rm = room_for_item(m.plan, item);
    if (cap === 'occupied') return Boolean(rm && m.occupied?.[rm.id]);
    if (cap === 'temperature') return Number(m.climate?.indoor ?? 24);
    if (cap === 'humidity') return Number(m.climate?.humidity ?? 55);
    if (cap === 'lux') return Number(m.climate?.lux ?? 110);
    throw Error(`传感器不支持读取属性：${cap}`);
  }
  const spec = get_types(home)[item.type];
  if (spec?.readonly) {
    if (offline) {
      throw Error(`${item.name}离线，无法读取传感数据`);
    }
    if (item.type === 'phone_tracker' && cap === 'zone') {
      const dist = Number(item.distance_m ?? spec.telemetry_defaults?.distance_m ?? 20);
      const toward = Boolean(item.moving_toward_home ?? spec.telemetry_defaults?.moving_toward_home ?? false);
      return deriveGeofenceZone(dist, toward);
    }
    if (Object.hasOwn(item, cap)) return item[cap];
    if (spec.telemetry_defaults && Object.hasOwn(spec.telemetry_defaults, cap)) {
      return spec.telemetry_defaults[cap];
    }
    throw Error(`传感器不支持读取属性：${cap}`);
  }
  if (Object.hasOwn(item, cap)) return item[cap];
  if (spec?.telemetry_defaults && Object.hasOwn(spec.telemetry_defaults, cap)) {
    return spec.telemetry_defaults[cap];
  }
  return item[cap];
}

export function readDeviceCapabilitySafe(
  home: Home,
  m: Row,
  item: Row | undefined,
  cap: string,
): SafeReadResult {
  if (!item) {
    return { ok: false, value: undefined, offline: true, degraded: false, reason: '设备不存在' };
  }
  const offline = item.sim_fault === 'offline' || item.sim_fault === 'timeout';
  if (cap === 'online') {
    return { ok: true, value: !offline, offline, degraded: false };
  }
  if (item.type === 'sensor') {
    if (!offline) {
      return {
        ok: true,
        value: readDeviceCapability(home, m, item, cap),
        offline: false,
        degraded: false,
      };
    }
    const rm = room_for_item(m.plan, item);
    if (rm) {
      const peer = (m.plan?.items ?? []).find(
        (p: Row) =>
          p.type === 'sensor' &&
          p.id !== item.id &&
          p.sim_fault !== 'offline' &&
          p.sim_fault !== 'timeout' &&
          room_for_item(m.plan, p)?.id === rm.id,
      );
      if (peer) {
        return {
          ok: true,
          value: readDeviceCapability(home, m, peer, cap),
          offline: true,
          degraded: true,
          fallbackSource: peer.name,
          reason: `${item.name}离线，已改用同房间传感器「${peer.name}」`,
        };
      }
    }
    if (cap === 'occupied') {
      return {
        ok: true,
        value: false,
        offline: true,
        degraded: true,
        fallbackSource: 'fail_safe',
        reason: `${item.name}离线，人体存在按无人保守处理`,
      };
    }
    if (['temperature', 'humidity', 'lux'].includes(cap) && !m.climate?.stale_sim) {
      const fallbackMap: Record<string, number> = {
        temperature: Number(m.climate?.indoor ?? 24),
        humidity: Number(m.climate?.humidity ?? 55),
        lux: Number(m.climate?.lux ?? 110),
      };
      return {
        ok: true,
        value: fallbackMap[cap],
        offline: true,
        degraded: true,
        fallbackSource: 'home_climate',
        reason: `${item.name}离线，已降级使用全屋环境均值`,
      };
    }
    return {
      ok: false,
      value: undefined,
      offline: true,
      degraded: false,
      reason: `${item.name}离线且无可用降级数据源`,
    };
  }
  const spec = get_types(home)[item.type];
  if (offline) {
    if (item.type === 'air_sensor' && ['temperature', 'humidity', 'pm25'].includes(cap) && !m.climate?.stale_sim) {
      const fallbackMap: Record<string, number> = {
        temperature: Number(m.climate?.indoor ?? 24),
        humidity: Number(m.climate?.humidity ?? 55),
        pm25: Number(m.climate?.pm25 ?? 22),
      };
      return {
        ok: true,
        value: fallbackMap[cap],
        offline: true,
        degraded: true,
        fallbackSource: 'home_climate',
        reason: `${item.name}离线，已降级使用全屋环境均值`,
      };
    }
    return {
      ok: false,
      value: undefined,
      offline: true,
      degraded: false,
      reason: `${item.name}离线，无法读取实时状态`,
    };
  }
  if (item.type === 'phone_tracker' && cap === 'zone') {
    const dist = Number(item.distance_m ?? spec?.telemetry_defaults?.distance_m ?? 20);
    const toward = Boolean(item.moving_toward_home ?? spec?.telemetry_defaults?.moving_toward_home ?? false);
    return { ok: true, value: deriveGeofenceZone(dist, toward), offline: false, degraded: false };
  }
  if (Object.hasOwn(item, cap)) {
    return { ok: true, value: item[cap], offline: false, degraded: false };
  }
  if (spec?.telemetry_defaults && Object.hasOwn(spec.telemetry_defaults, cap)) {
    return { ok: true, value: spec.telemetry_defaults[cap], offline: false, degraded: false };
  }
  return { ok: true, value: item[cap], offline: false, degraded: false };
}

export function validateDeviceRead(home: Home, item: Row | undefined, cap: string): ContractCheck[] {
  if (!item) {
    return [
      {
        ok: false,
        severity: 'error',
        code: 'E_MISSING_DEVICE',
        message: '引用的设备或传感器不存在',
        suggestion: '重选设备或删除',
      },
    ];
  }
  const c = getDeviceContract(home, item);
  if (c && cap === 'online') return [];
  if (!c || !Object.hasOwn(c.readCaps, cap)) {
    return [
      {
        ok: false,
        severity: 'error',
        code: 'E_UNKNOWN_CAP',
        message: `「${item.name}」不支持读取「${cap || '未选'}」`,
        suggestion: '切换合法属性',
      },
    ];
  }
  return [];
}

function describeDomain(domain: any[], meta?: Row): string {
  if (!domain?.length) return '';
  if (typeof domain[0] === 'boolean') return '开启 / 关闭';
  if (typeof domain[0] === 'number') {
    const unit = meta?.unit ?? '';
    return `${domain[0]}${unit} ~ ${domain[1]}${unit}`;
  }
  return domain.join(' / ');
}

export function validateDeviceWrite(
  home: Home,
  item: Row | undefined,
  cap: string,
  literalValue?: any,
  hasLiteral = false,
  siblingCaps?: Record<string, any>,
): ContractCheck[] {
  if (!item) {
    return [
      {
        ok: false,
        severity: 'error',
        code: 'E_MISSING_DEVICE',
        message: '目标设备不存在',
        suggestion: '重选设备或移除',
      },
    ];
  }
  const c = getDeviceContract(home, item);
  if (item.type === 'sensor' || c?.readonly) {
    return [
      {
        ok: false,
        severity: 'error',
        code: 'E_SENSOR_READONLY',
        message: `「${item.name}」是只读物理传感器，不能写入`,
        suggestion: '仅作条件读取',
      },
    ];
  }
  if (!c || c.highRisk || cap === 'locked') {
    return [
      {
        ok: false,
        severity: 'error',
        code: 'E_HIGH_RISK_TARGET',
        message: `「${item.name}」为高风险设备，禁止自动写入`,
        suggestion: '改为通知或人工确认',
      },
    ];
  }
  if (!Object.hasOwn(c.caps, cap)) {
    return [
      {
        ok: false,
        severity: 'error',
        code: 'E_UNKNOWN_CAP',
        message: `「${item.name}」不支持「${cap || '未选'}」`,
        suggestion: `可选：${Object.keys(c.caps)
          .map((k) => c.meta?.[k]?.label || k)
          .join('、')}`,
      },
    ];
  }
  const checks: ContractCheck[] = [];
  const domain = c.caps[cap];
  const meta = c.meta?.[cap];
  const label = meta?.label || cap;
  if (hasLiteral && !valid_cap_value(domain, literalValue)) {
    checks.push({
      ok: false,
      severity: 'error',
      code: 'E_VALUE_OUT_OF_RANGE',
      message: `「${item.name} · ${label}」值「${literalValue}」越界`,
      suggestion: `范围：${describeDomain(domain, meta)}`,
    });
  }
  const rw = meta?.readonly_when;
  if (rw && typeof rw === 'object') {
    for (const [guardKey, blockedVal] of Object.entries(rw)) {
      const effective =
        siblingCaps && Object.hasOwn(siblingCaps, guardKey) ? siblingCaps[guardKey] : item[guardKey];
      if (effective === blockedVal) {
        const gLabel = c.meta?.[guardKey]?.label || guardKey;
        checks.push({
          ok: false,
          severity: 'warning',
          code: 'W_READONLY_WHEN',
          message: `「${gLabel} = ${blockedVal}」时「${item.name} · ${label}」只读`,
          suggestion: `先切换「${gLabel}」`,
        });
      }
    }
  }
  return checks;
}

export function formatCapValue(meta: Row | undefined, value: any): string {
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  if (typeof value === 'number') return `${value}${meta?.unit ?? ''}`;
  if (value == null) return '—';
  return String(value);
}
