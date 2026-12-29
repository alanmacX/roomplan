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

export interface DeviceContract {
  id: string;
  name: string;
  type: string;
  roomId?: string;
  roomName?: string;
  roles: string[];
  caps: Row;
  meta: Row;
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
  if (item.type === 'sensor') {
    return {
      id: item.id,
      name: item.name,
      type: item.type,
      roomId: room?.id,
      roomName: room?.name,
      roles: spec?.automation_roles ?? ['sensor'],
      caps: SENSOR_READ_CAPS,
      meta: SENSOR_READ_META,
      readonly: true,
      highRisk: false,
      fault,
      powerOnBehavior,
    };
  }
  if (!spec?.caps) return null;
  return {
    id: item.id,
    name: item.name,
    type: item.type,
    roomId: room?.id,
    roomName: room?.name,
    roles: spec.automation_roles ?? [],
    caps: spec.caps,
    meta: spec.cap_meta ?? {},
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
    if (!c.readonly && Object.keys(c.caps).length === 0) continue;
    out.push({
      id: c.id,
      name: c.name,
      room: c.roomId,
      roles: c.roles,
      type: c.type,
      caps: c.caps,
      meta: c.meta,
      readonly: c.readonly,
      high: c.highRisk,
    });
  }
  return out;
}

export function readDeviceCapability(home: Home, m: Row, item: Row | undefined, cap: string): any {
  if (!item) return undefined;
  if (item.type === 'sensor') {
    const offline = item.sim_fault === 'offline' || item.sim_fault === 'timeout';
    if (cap === 'online') return !offline;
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
  return item[cap];
}

export function validateDeviceRead(home: Home, item: Row | undefined, cap: string): ContractCheck[] {
  if (!item) {
    return [
      {
        ok: false,
        severity: 'error',
        code: 'E_MISSING_DEVICE',
        message: '引用的设备或传感器已不存在',
        suggestion: '请重新选择一个有效设备，或删除此条件节点',
      },
    ];
  }
  const c = getDeviceContract(home, item);
  if (!c || !Object.hasOwn(c.caps, cap)) {
    return [
      {
        ok: false,
        severity: 'error',
        code: 'E_UNKNOWN_CAP',
        message: `「${item.name}」不支持读取属性「${cap || '未选择'}」`,
        suggestion: '请切换为该设备支持的合法属性',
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
        message: '目标设备已不存在或已被移除',
        suggestion: '请重新选择设备，或移除该动作步骤',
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
        message: `「${item.name}」是只读物理传感器，不能写入属性`,
        suggestion: '传感器仅可用于条件判断，请改选可控执行设备',
      },
    ];
  }
  if (!c || c.highRisk || cap === 'locked') {
    return [
      {
        ok: false,
        severity: 'error',
        code: 'E_HIGH_RISK_TARGET',
        message: `「${item.name}」属于高风险安防设备，禁止自动化直接写入`,
        suggestion: '出于安全考虑，门锁等高风险设备需人工确认或改用通知提醒',
      },
    ];
  }
  if (!Object.hasOwn(c.caps, cap)) {
    return [
      {
        ok: false,
        severity: 'error',
        code: 'E_UNKNOWN_CAP',
        message: `「${item.name}」不支持属性「${cap || '未选择'}」`,
        suggestion: `可选属性：${Object.keys(c.caps)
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
      message: `「${item.name} · ${label}」取值「${literalValue}」超出允许范围`,
      suggestion: `合法取值：${describeDomain(domain, meta)}`,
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
          message: `当「${gLabel} = ${blockedVal}」时，「${item.name} · ${label}」为只读，设定可能不会生效`,
          suggestion: `请先将「${gLabel}」切换为其他模式，或移除该属性设定`,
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
