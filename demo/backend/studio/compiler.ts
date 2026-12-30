import { type NodeBlock as Block, child, indexWorkspace, validateProgram } from '../../shared/program.ts';
import { fromRecord } from '../../shared/binding.ts';
import { type Home, type Row, room_for_item } from '../domain.ts';
import { get_types, valid_cap_value } from '../device/registry.ts';
import { getDeviceContract, validateDeviceRead, validateDeviceWrite } from '../device/contract.ts';
import { _item_matches_scope } from '../strategy/scenes.ts';
import { runSandboxMatrix } from './sandbox.ts';

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  code: string;
  severity: DiagnosticSeverity;
  nodeId?: string;
  message: string;
  suggestion?: string;
  relatedRuleId?: string;
  relatedRuleName?: string;
}

export interface CompileReport {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  diagnostics: Diagnostic[];
  sandbox?: {
    scenariosRun: number;
    triggeredCount: number;
    diffCount: number;
    blockedCount: number;
  };
}

const METRIC_LABELS: Record<string, string> = {
  indoor: '室内温度',
  outdoor: '室外温度',
  humidity: '相对湿度',
  pm25: 'PM2.5',
  lux: '环境照度',
};

const FAMILY_LABELS: Record<string, string> = {
  someone_home: '家中有人',
  all_away: '全员离家',
  anyone_sleeping: '有人睡眠',
  nobody_sleeping: '无人睡眠',
  day: '白天',
  night: '夜间',
};

function readLiteral(n?: Block): { ok: true; value: any } | { ok: false } {
  if (!n) return { ok: false };
  if (n.type === 'math_number') {
    const v = Number(n.fields?.NUM);
    return Number.isFinite(v) ? { ok: true, value: v } : { ok: false };
  }
  if (n.type === 'logic_boolean') {
    return { ok: true, value: n.fields?.BOOL === 'TRUE' || n.fields?.BOOL === true };
  }
  if (n.type === 'text') {
    return { ok: true, value: String(n.fields?.TEXT ?? '') };
  }
  return { ok: false };
}

function flattenAnd(b?: Block): Block[] {
  if (!b) return [];
  if (b.type === 'logic_operation' && b.fields?.OP === 'AND') {
    return [...flattenAnd(child(b, 'A')), ...flattenAnd(child(b, 'B'))];
  }
  return [b];
}

function splitTopOr(b?: Block): Block[] {
  if (!b) return [];
  if (b.type === 'logic_operation' && b.fields?.OP === 'OR') {
    return [...splitTopOr(child(b, 'A')), ...splitTopOr(child(b, 'B'))];
  }
  return [b];
}

interface MetricBound {
  min: number;
  max: number;
  minStrict: boolean;
  maxStrict: boolean;
}

interface GeofencePred {
  who: string;
  op: 'LTE' | 'GTE';
  meters: number;
  dir: string;
}

interface PredSummary {
  family: Set<string>;
  presence: Map<string, boolean>; // roomId -> occupied?
  metrics: Map<string, MetricBound>;
  atTime: number | null;
  sunEvent: string | null;
  windows: Array<{ from: number; to: number }>;
  deviceReads: Array<{ deviceId: string; cap: string; value?: any; hasValue: boolean }>;
  memberEvent: string | null;
  geofences: GeofencePred[];
  lockUnlock: boolean;
  buttonPress: { id: string; action: string } | null;
  sleepDetect: { who: string; state: string } | null;
  hasContradiction?: { code: string; message: string; suggestion: string };
}

function emptyPred(): PredSummary {
  return {
    family: new Set(),
    presence: new Map(),
    metrics: new Map(),
    atTime: null,
    sunEvent: null,
    windows: [],
    deviceReads: [],
    memberEvent: null,
    geofences: [],
    lockUnlock: false,
    buttonPress: null,
    sleepDetect: null,
  };
}

function hhmmToMin(v: any): number | null {
  const s = String(v ?? '');
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function windowSegments(w: { from: number; to: number }): Array<[number, number]> {
  return w.from < w.to
    ? [[w.from, w.to]]
    : [
        [w.from, 1440],
        [0, w.to],
      ];
}

function windowsOverlap(a: { from: number; to: number }, b: { from: number; to: number }): boolean {
  for (const [a1, a2] of windowSegments(a)) {
    for (const [b1, b2] of windowSegments(b)) {
      if (Math.max(a1, b1) < Math.min(a2, b2)) return true;
    }
  }
  return false;
}

function mergeMetric(map: Map<string, MetricBound>, metric: string, op: string, val: number) {
  const cur: MetricBound = map.get(metric) ?? {
    min: -Infinity,
    max: Infinity,
    minStrict: false,
    maxStrict: false,
  };
  if (op === 'GT') {
    if (val > cur.min || (val === cur.min && !cur.minStrict)) {
      cur.min = val;
      cur.minStrict = true;
    }
  } else if (op === 'GTE') {
    if (val > cur.min) {
      cur.min = val;
      cur.minStrict = false;
    }
  } else if (op === 'LT') {
    if (val < cur.max || (val === cur.max && !cur.maxStrict)) {
      cur.max = val;
      cur.maxStrict = true;
    }
  } else if (op === 'LTE') {
    if (val < cur.max) {
      cur.max = val;
      cur.maxStrict = false;
    }
  } else if (op === 'EQ') {
    if (val > cur.min) {
      cur.min = val;
      cur.minStrict = false;
    }
    if (val < cur.max) {
      cur.max = val;
      cur.maxStrict = false;
    }
  }
  map.set(metric, cur);
}

function summarizeAndTerms(terms: Block[], roomsById: Map<string, Row>): PredSummary {
  const out = emptyPred();
  for (const t of terms) {
    if (t.type === 'family_state' && t.fields?.KEY) {
      out.family.add(String(t.fields.KEY));
    } else if (t.type === 'presence' && t.fields?.ROOM) {
      const rid = String(t.fields.ROOM);
      if (out.presence.get(rid) === false) {
        const rn = roomsById.get(rid)?.name ?? rid;
        out.hasContradiction = {
          code: 'E_CONTRADICTORY_CONDITION',
          message: `「${rn}」同时要求有人和无人，条件矛盾`,
          suggestion: '删掉其中一个或改用「或」',
        };
      }
      out.presence.set(rid, true);
    } else if (t.type === 'logic_negate') {
      const inner = child(t, 'BOOL');
      if (inner?.type === 'presence' && inner.fields?.ROOM) {
        const rid = String(inner.fields.ROOM);
        if (out.presence.get(rid) === true) {
          const rn = roomsById.get(rid)?.name ?? rid;
          out.hasContradiction = {
            code: 'E_CONTRADICTORY_CONDITION',
            message: `「${rn}」同时要求有人和无人，条件矛盾`,
            suggestion: '删掉其中一个或改用「或」',
          };
        }
        out.presence.set(rid, false);
      }
    } else if (t.type === 'at_time' && Number.isFinite(Number(t.fields?.HOUR))) {
      out.atTime = Number(t.fields!.HOUR);
    } else if (t.type === 'sun_event' && t.fields?.EVENT) {
      out.sunEvent = `${t.fields.EVENT}:${Number(t.fields.OFFSET ?? 0)}`;
    } else if (t.type === 'window' && t.fields?.FROM && t.fields?.TO) {
      const from = hhmmToMin(t.fields.FROM);
      const to = hhmmToMin(t.fields.TO);
      if (from != null && to != null) out.windows.push({ from, to });
    } else if (t.type === 'member_event' && t.fields?.EVENT) {
      out.memberEvent = String(t.fields.EVENT);
    } else if (t.type === 'geofence_distance') {
      out.geofences.push({
        who: String(t.fields?.WHO ?? 'any'),
        op: t.fields?.OP === 'GTE' ? 'GTE' : 'LTE',
        meters: Number(t.fields?.METERS ?? 1500),
        dir: String(t.fields?.DIR ?? 'any'),
      });
    } else if (t.type === 'lock_unlock') {
      out.lockUnlock = true;
    } else if (t.type === 'button_press') {
      out.buttonPress = {
        id: String(t.fields?.ID ?? 'any'),
        action: String(t.fields?.ACTION ?? '单击'),
      };
    } else if (t.type === 'sleep_detect') {
      out.sleepDetect = {
        who: String(t.fields?.WHO ?? 'any'),
        state: String(t.fields?.STATE ?? 'asleep'),
      };
    } else if (t.type === 'read_device' && t.fields?.ID && t.fields?.CAP) {
      out.deviceReads.push({ deviceId: String(t.fields.ID), cap: String(t.fields.CAP), value: true, hasValue: true });
    } else if (t.type === 'changed' || t.type === 'changed_to') {
      const target = child(t, t.type === 'changed' ? 'VALUE' : 'A');
      if (target?.type === 'read_device' && target.fields?.ID && target.fields?.CAP) {
        const lit = t.type === 'changed_to' ? readLiteral(child(t, 'B')) : { ok: false as const };
        out.deviceReads.push({
          deviceId: String(target.fields.ID),
          cap: String(target.fields.CAP),
          value: lit.ok ? lit.value : undefined,
          hasValue: lit.ok,
        });
      }
    } else if (t.type === 'logic_compare') {
      const a = child(t, 'A');
      const b = child(t, 'B');
      const op = String(t.fields?.OP ?? '');
      if (a?.type === 'climate' && a.fields?.KEY && b) {
        const lit = readLiteral(b);
        if (lit.ok && typeof lit.value === 'number' && ['GT', 'GTE', 'LT', 'LTE', 'EQ'].includes(op)) {
          mergeMetric(out.metrics, String(a.fields.KEY), op, lit.value);
        }
      } else if (a?.type === 'read_device' && a.fields?.ID && a.fields?.CAP && b && op === 'EQ') {
        const lit = readLiteral(b);
        if (lit.ok) {
          out.deviceReads.push({
            deviceId: String(a.fields.ID),
            cap: String(a.fields.CAP),
            value: lit.value,
            hasValue: true,
          });
        }
      } else if (b?.type === 'read_device' && b.fields?.ID && b.fields?.CAP && a && op === 'EQ') {
        const lit = readLiteral(a);
        if (lit.ok) {
          out.deviceReads.push({
            deviceId: String(b.fields.ID),
            cap: String(b.fields.CAP),
            value: lit.value,
            hasValue: true,
          });
        }
      }
    }
  }
  if (!out.hasContradiction) {
    const pairs: Array<[string, string]> = [
      ['someone_home', 'all_away'],
      ['anyone_sleeping', 'nobody_sleeping'],
      ['day', 'night'],
    ];
    for (const [k1, k2] of pairs) {
      if (out.family.has(k1) && out.family.has(k2)) {
        out.hasContradiction = {
          code: 'E_CONTRADICTORY_CONDITION',
          message: `「${FAMILY_LABELS[k1] ?? k1}」与「${FAMILY_LABELS[k2] ?? k2}」互斥，无法同时成立`,
          suggestion: '删掉一个或改用「或」',
        };
        break;
      }
    }
  }
  if (!out.hasContradiction) {
    for (const [metric, bound] of out.metrics.entries()) {
      const impossible =
        bound.min > bound.max || (bound.min === bound.max && (bound.minStrict || bound.maxStrict));
      if (impossible) {
        const label = METRIC_LABELS[metric] ?? metric;
        out.hasContradiction = {
          code: 'E_CONTRADICTORY_CONDITION',
          message: `「${label}」区间矛盾（≥${bound.min} 且 ≤${bound.max}）`,
          suggestion: '调整阈值使区间有交集',
        };
        break;
      }
    }
  }
  return out;
}

function mergePred(a: PredSummary, b: PredSummary): PredSummary {
  const out = emptyPred();
  for (const x of a.family) out.family.add(x);
  for (const x of b.family) out.family.add(x);
  for (const [k, v] of a.presence) out.presence.set(k, v);
  for (const [k, v] of b.presence) out.presence.set(k, v);
  for (const [m, mb] of a.metrics) out.metrics.set(m, { ...mb });
  for (const [m, mb] of b.metrics) {
    if (mb.min > -Infinity) mergeMetric(out.metrics, m, mb.minStrict ? 'GT' : 'GTE', mb.min);
    if (mb.max < Infinity) mergeMetric(out.metrics, m, mb.maxStrict ? 'LT' : 'LTE', mb.max);
  }
  out.atTime = a.atTime ?? b.atTime;
  out.sunEvent = a.sunEvent ?? b.sunEvent;
  out.windows = [...a.windows, ...b.windows];
  out.deviceReads = [...a.deviceReads, ...b.deviceReads];
  out.memberEvent = a.memberEvent ?? b.memberEvent;
  out.geofences = [...a.geofences, ...b.geofences];
  out.lockUnlock = a.lockUnlock || b.lockUnlock;
  out.buttonPress = a.buttonPress ?? b.buttonPress;
  out.sleepDetect = a.sleepDetect ?? b.sleepDetect;
  return out;
}

function arePredsMutuallyExclusive(a: PredSummary, b: PredSummary): boolean {
  const pairs: Array<[string, string]> = [
    ['someone_home', 'all_away'],
    ['anyone_sleeping', 'nobody_sleeping'],
    ['day', 'night'],
  ];
  for (const [k1, k2] of pairs) {
    if ((a.family.has(k1) && b.family.has(k2)) || (a.family.has(k2) && b.family.has(k1))) return true;
  }
  for (const [rid, occA] of a.presence) {
    if (b.presence.has(rid) && b.presence.get(rid) !== occA) return true;
  }
  for (const [metric, mbA] of a.metrics) {
    const mbB = b.metrics.get(metric);
    if (!mbB) continue;
    const lo = Math.max(mbA.min, mbB.min);
    const hi = Math.min(mbA.max, mbB.max);
    if (lo > hi) return true;
    if (lo === hi) {
      const loStrict = mbA.min === lo && mbA.minStrict ? true : mbB.min === lo && mbB.minStrict;
      const hiStrict = mbA.max === hi && mbA.maxStrict ? true : mbB.max === hi && mbB.maxStrict;
      if (loStrict || hiStrict) return true;
    }
  }
  // Geofence mutual exclusions
  for (const ga of a.geofences) {
    for (const gb of b.geofences) {
      const dirClash =
        (ga.dir === 'approaching' && gb.dir === 'leaving') ||
        (ga.dir === 'leaving' && gb.dir === 'approaching');
      const scopeOverlap = ga.who === gb.who || ga.who === 'all' || gb.who === 'all';
      if (dirClash && scopeOverlap) return true;
      if (ga.who === 'any' && ga.op === 'LTE' && gb.who === 'all' && gb.op === 'GTE' && ga.meters < gb.meters)
        return true;
      if (gb.who === 'any' && gb.op === 'LTE' && ga.who === 'all' && ga.op === 'GTE' && gb.meters < ga.meters)
        return true;
    }
  }
  // Lock unlock or in-bed sleep excludes all-away geofence >= 100m
  if (a.lockUnlock && b.geofences.some((g) => g.who === 'all' && g.op === 'GTE' && g.meters >= 100)) return true;
  if (b.lockUnlock && a.geofences.some((g) => g.who === 'all' && g.op === 'GTE' && g.meters >= 100)) return true;
  if (
    a.sleepDetect &&
    ['in_bed', 'asleep', 'deep_sleep'].includes(a.sleepDetect.state) &&
    b.geofences.some((g) => g.who === 'all' && g.op === 'GTE' && g.meters >= 100)
  )
    return true;
  if (
    b.sleepDetect &&
    ['in_bed', 'asleep', 'deep_sleep'].includes(b.sleepDetect.state) &&
    a.geofences.some((g) => g.who === 'all' && g.op === 'GTE' && g.meters >= 100)
  )
    return true;
  if (
    a.sleepDetect &&
    b.sleepDetect &&
    (a.sleepDetect.who === b.sleepDetect.who || a.sleepDetect.who === 'all' || b.sleepDetect.who === 'all')
  ) {
    const aIn = ['in_bed', 'asleep', 'deep_sleep'].includes(a.sleepDetect.state);
    const bIn = ['in_bed', 'asleep', 'deep_sleep'].includes(b.sleepDetect.state);
    if ((aIn && b.sleepDetect.state === 'out_of_bed') || (bIn && a.sleepDetect.state === 'out_of_bed'))
      return true;
  }
  if (
    a.buttonPress &&
    b.buttonPress &&
    a.buttonPress.id === b.buttonPress.id &&
    a.buttonPress.action !== b.buttonPress.action
  )
    return true;
  return false;
}

interface RuleWrite {
  deviceIds: string[];
  cap: string;
  value: any;
  isLiteral: boolean;
  nodeId?: string;
}

interface RuleBranchSig {
  triggerKind:
    | 'metric'
    | 'occupancy'
    | 'time'
    | 'sun_event'
    | 'window'
    | 'read_device'
    | 'member_event'
    | 'geofence'
    | 'lock_unlock'
    | 'button_press'
    | 'sleep_detect'
    | 'always';
  triggerMetric?: string;
  pred: PredSummary;
  writes: RuleWrite[];
}

interface RuleSig {
  id: string;
  name: string;
  branches: RuleBranchSig[];
}

function expandGroupDevices(home: Home, m: Row, scope: string, role: string, cap: string): string[] {
  const types = get_types(home);
  return m.plan.items
    .filter((i: Row) => {
      const spec = types[i.type];
      return (
        spec?.caps &&
        Object.hasOwn(spec.caps, cap) &&
        i.type !== 'lock' &&
        spec.risk_level !== 'high' &&
        cap !== 'locked' &&
        (role === 'all' || spec.automation_roles?.includes(role)) &&
        _item_matches_scope(m.plan, i, scope)
      );
    })
    .map((i: Row) => i.id);
}

interface WriteWalkCtx {
  home: Home;
  m: Row;
  allScenes: Record<string, Row>;
  procDefs: Map<string, Block>;
  visitedScenes: Set<string>;
  visitedProcs: Set<string>;
  visitedNodes: Set<string>;
}

function collectWrites(
  ctx: WriteWalkCtx,
  start?: Block,
  out: RuleWrite[] = [],
  includeBranchBodies = false,
): RuleWrite[] {
  const { home, m } = ctx;
  const types = get_types(home);
  for (let b = start; b; b = b.next?.block) {
    if (b.disabledReasons?.length) continue;
    if (ctx.visitedNodes.has(b.id)) continue;
    ctx.visitedNodes.add(b.id);
    const f = b.fields ?? {};
    if (b.type === 'set_device' && f.ID && f.CAP) {
      const isRel = f.OP === 'inc' || f.OP === 'dec';
      const lit = isRel ? { ok: false, value: undefined } : readLiteral(child(b, 'VALUE'));
      out.push({
        deviceIds: [String(f.ID)],
        cap: String(f.CAP),
        value: lit.ok ? lit.value : undefined,
        isLiteral: lit.ok,
        nodeId: b.id,
      });
    } else if (b.type === 'device_multi' && f.ID && Array.isArray(b.extraState?.caps)) {
      for (const cap of b.extraState.caps) {
        const lit = readLiteral(child(b, 'VAL_' + cap));
        out.push({
          deviceIds: [String(f.ID)],
          cap: String(cap),
          value: lit.ok ? lit.value : undefined,
          isLiteral: lit.ok,
          nodeId: b.id,
        });
      }
    } else if (b.type === 'set_group' && f.CAP) {
      const isRel = f.OP === 'inc' || f.OP === 'dec';
      const lit = isRel ? { ok: false, value: undefined } : readLiteral(child(b, 'VALUE'));
      const ids = expandGroupDevices(home, m, String(f.SCOPE ?? 'whole_home'), String(f.ROLE ?? 'all'), String(f.CAP));
      if (ids.length) {
        out.push({
          deviceIds: ids,
          cap: String(f.CAP),
          value: lit.ok ? lit.value : undefined,
          isLiteral: lit.ok,
          nodeId: b.id,
        });
      }
    } else if (b.type === 'toggle_group') {
      const powerIds = expandGroupDevices(home, m, String(f.SCOPE ?? 'whole_home'), String(f.ROLE ?? 'all'), 'power');
      const posIds = expandGroupDevices(home, m, String(f.SCOPE ?? 'whole_home'), String(f.ROLE ?? 'all'), 'position');
      if (powerIds.length) {
        out.push({ deviceIds: powerIds, cap: 'power', value: undefined, isLiteral: false, nodeId: b.id });
      }
      if (posIds.length) {
        out.push({ deviceIds: posIds, cap: 'position', value: undefined, isLiteral: false, nodeId: b.id });
      }
    } else if (b.type === 'ramp_device' && f.ID && f.CAP) {
      const lit = readLiteral(child(b, 'VALUE'));
      out.push({
        deviceIds: [String(f.ID)],
        cap: String(f.CAP),
        value: lit.ok ? lit.value : undefined,
        isLiteral: lit.ok,
        nodeId: b.id,
      });
      if (f.CAP === 'level' && lit.ok && Number(lit.value) > 0) {
        const item = m.plan.items.find((i: Row) => i.id === f.ID);
        if (item && Object.hasOwn(types[item.type]?.caps ?? {}, 'power')) {
          out.push({ deviceIds: [String(f.ID)], cap: 'power', value: true, isLiteral: true, nodeId: b.id });
        }
      }
    } else if (b.type === 'toggle_device' && f.ID) {
      const item = m.plan.items.find((i: Row) => i.id === f.ID);
      const caps = types[item?.type]?.caps ?? {};
      const cap = Object.hasOwn(caps, 'power') ? 'power' : Object.hasOwn(caps, 'position') ? 'position' : null;
      if (cap) out.push({ deviceIds: [String(f.ID)], cap, value: undefined, isLiteral: false, nodeId: b.id });
    } else if (b.type === 'step_device' && f.ID && f.CAP) {
      out.push({ deviceIds: [String(f.ID)], cap: String(f.CAP), value: undefined, isLiteral: false, nodeId: b.id });
    } else if (b.type === 'energy_shed') {
      const mode = String(b.fields?.MODE ?? 'turn_off_waste');
      const targetTypes =
        mode === 'eco_hvac'
          ? ['ac']
          : mode === 'shed_non_essential'
            ? ['floor_heat', 'dehumidifier', 'purifier', 'ac']
            : ['ac', 'lamp', 'fan', 'floor_heat', 'purifier'];
      for (const item of m.plan.items) {
        if (!targetTypes.includes(item.type)) continue;
        const cap = mode === 'eco_hvac' ? 'target' : item.type === 'ac' && mode === 'shed_non_essential' ? 'target' : 'power';
        if (Object.hasOwn(types[item.type]?.caps ?? {}, cap)) {
          out.push({ deviceIds: [item.id], cap, value: undefined, isLiteral: false, nodeId: b.id });
        }
      }
    } else if (b.type === 'restore_device' && f.ID) {
      const item = m.plan.items.find((i: Row) => i.id === f.ID);
      const caps = types[item?.type]?.caps ?? {};
      for (const cap of Object.keys(caps)) {
        if (cap !== 'locked') out.push({ deviceIds: [String(f.ID)], cap, value: undefined, isLiteral: false, nodeId: b.id });
      }
    } else if (b.type === 'controls_repeat_ext' || b.type === 'controls_whileUntil') {
      collectWrites(ctx, child(b, 'DO'), out, true);
    } else if (b.type === 'parallel') {
      collectWrites(ctx, child(b, 'A'), out, true);
      collectWrites(ctx, child(b, 'B'), out, true);
    } else if (b.type === 'controls_if' && includeBranchBodies) {
      for (let i = 0; child(b, 'IF' + i); i++) {
        collectWrites(ctx, child(b, 'DO' + i), out, true);
      }
      collectWrites(ctx, child(b, 'ELSE'), out, true);
    } else if (b.type === 'procedures_callnoreturn') {
      const pname = String(b.extraState?.name ?? '');
      const def = ctx.procDefs.get(pname);
      if (def && !ctx.visitedProcs.has(pname)) {
        ctx.visitedProcs.add(pname);
        collectWrites(ctx, child(def, 'STACK'), out, true);
      }
    } else if (b.type === 'scene' && f.ID) {
      const sid = String(f.ID);
      const sc = ctx.allScenes[sid];
      if (sc && !ctx.visitedScenes.has(sid)) {
        ctx.visitedScenes.add(sid);
        let sws: Row | null = null;
        try {
          sws = sc.program ?? fromRecord('scenes', sc);
        } catch {}
        const sRoots: Block[] = sws?.blocks?.blocks ?? [];
        const sProcs = new Map<string, Block>();
        for (const sr of sRoots) {
          if (sr.type === 'procedures_defnoreturn' && sr.fields?.NAME) sProcs.set(String(sr.fields.NAME), sr);
        }
        const subCtx: WriteWalkCtx = {
          ...ctx,
          procDefs: sProcs,
          visitedProcs: new Set(),
          visitedNodes: new Set(),
        };
        for (const sr of sRoots) {
          if (sr.type === 'manual' && !sr.disabledReasons?.length) {
            const inner: RuleWrite[] = [];
            collectWrites(subCtx, sr.next?.block, inner, true);
            for (const w of inner) out.push({ ...w, nodeId: b.id });
          }
        }
      }
    }
  }
  return out;
}

function makeWalkCtx(home: Home, m: Row, workspace: Row, allScenes: Record<string, Row>): WriteWalkCtx {
  const procDefs = new Map<string, Block>();
  for (const r of workspace?.blocks?.blocks ?? []) {
    if (r.type === 'procedures_defnoreturn' && r.fields?.NAME) procDefs.set(String(r.fields.NAME), r);
  }
  return {
    home,
    m,
    allScenes,
    procDefs,
    visitedScenes: new Set(),
    visitedProcs: new Set(),
    visitedNodes: new Set(),
  };
}

function collectBranchSigs(
  home: Home,
  m: Row,
  allScenes: Record<string, Row>,
  workspace: Row,
  start: Block | undefined,
  triggerKind: RuleBranchSig['triggerKind'],
  triggerMetric: string | undefined,
  pred: PredSummary,
  roomsById: Map<string, Row>,
  out: RuleBranchSig[],
  seen = new Set<string>(),
) {
  let seqWrites: RuleWrite[] = [];
  const flush = () => {
    if (seqWrites.length) {
      out.push({ triggerKind, triggerMetric, pred, writes: seqWrites });
      seqWrites = [];
    }
  };
  for (let b = start; b; b = b.next?.block) {
    if (b.disabledReasons?.length || seen.has(b.id)) continue;
    seen.add(b.id);
    if (b.type === 'controls_if') {
      flush();
      for (let i = 0; child(b, 'IF' + i); i++) {
        const guardPred = summarizeAndTerms(flattenAnd(child(b, 'IF' + i)), roomsById);
        collectBranchSigs(
          home,
          m,
          allScenes,
          workspace,
          child(b, 'DO' + i),
          triggerKind,
          triggerMetric,
          mergePred(pred, guardPred),
          roomsById,
          out,
          new Set(seen),
        );
      }
      if (child(b, 'ELSE')) {
        collectBranchSigs(
          home,
          m,
          allScenes,
          workspace,
          child(b, 'ELSE'),
          triggerKind,
          triggerMetric,
          pred,
          roomsById,
          out,
          new Set(seen),
        );
      }
    } else {
      const ctx = makeWalkCtx(home, m, workspace, allScenes);
      const localWrites = collectWrites(ctx, { ...b, next: undefined }, [], false);
      seqWrites.push(...localWrites);
    }
  }
  flush();
}

function extractRuleSig(
  home: Home,
  m: Row,
  id: string,
  name: string,
  workspace: Row,
  roomsById: Map<string, Row>,
  allScenes: Record<string, Row>,
): RuleSig {
  const branches: RuleBranchSig[] = [];
  const roots: Block[] = workspace?.blocks?.blocks ?? [];
  for (const root of roots) {
    if (root.type !== 'when' || root.disabledReasons?.length) continue;
    const ifNode = child(root, 'IF');
    for (const orBranch of splitTopOr(ifNode)) {
      const trigTerms = flattenAnd(orBranch);
      const trigPred = summarizeAndTerms(trigTerms, roomsById);
      let triggerKind: RuleBranchSig['triggerKind'] = 'always';
      let triggerMetric: string | undefined;
      if (trigPred.atTime != null) triggerKind = 'time';
      else if (trigPred.sunEvent) triggerKind = 'sun_event';
      else if (trigPred.memberEvent) triggerKind = 'member_event';
      else if (trigPred.geofences.length) triggerKind = 'geofence';
      else if (trigPred.lockUnlock) triggerKind = 'lock_unlock';
      else if (trigPred.buttonPress) triggerKind = 'button_press';
      else if (trigPred.sleepDetect) triggerKind = 'sleep_detect';
      else if (trigPred.deviceReads.length > 0) triggerKind = 'read_device';
      else if (trigPred.presence.size > 0) triggerKind = 'occupancy';
      else if (trigPred.metrics.size > 0) {
        triggerKind = 'metric';
        triggerMetric = trigPred.metrics.keys().next().value;
      } else if (trigPred.windows.length > 0) triggerKind = 'window';

      collectBranchSigs(
        home,
        m,
        allScenes,
        workspace,
        root.next?.block,
        triggerKind,
        triggerMetric,
        trigPred,
        roomsById,
        branches,
      );
    }
  }
  return { id, name, branches };
}

interface RuleIO {
  id: string;
  name: string;
  reads: Set<string>;
  writes: Set<string>;
  readNodes: Map<string, string>;
  writeNodes: Map<string, string>;
}

function collectExprReads(b: Block | undefined, reads: Set<string>, readNodes: Map<string, string>, seen = new Set<string>()) {
  if (!b || b.disabledReasons?.length || seen.has(b.id)) return;
  seen.add(b.id);
  const f = b.fields ?? {};
  if (b.type === 'read_device' && f.ID && f.CAP && f.CAP !== 'online') {
    const k = `dev:${f.ID}:${f.CAP}`;
    reads.add(k);
    if (!readNodes.has(k)) readNodes.set(k, b.id);
  } else if (b.type === 'shared_var_get' && f.NAME) {
    const k = `var:${f.NAME}`;
    reads.add(k);
    if (!readNodes.has(k)) readNodes.set(k, b.id);
  }
  for (const inp of Object.values(b.inputs ?? {})) collectExprReads(inp?.block, reads, readNodes, seen);
}

function extractRuleIO(
  home: Home,
  m: Row,
  id: string,
  name: string,
  workspace: Row,
  allScenes: Record<string, Row>,
): RuleIO {
  const reads = new Set<string>();
  const writes = new Set<string>();
  const readNodes = new Map<string, string>();
  const writeNodes = new Map<string, string>();
  const roots: Block[] = workspace?.blocks?.blocks ?? [];

  const walkStmtForIO = (start: Block | undefined, seen = new Set<string>()) => {
    for (let b = start; b; b = b.next?.block) {
      if (b.disabledReasons?.length || seen.has(b.id)) continue;
      seen.add(b.id);
      if (b.type === 'when' || b.type === 'guard' || b.type === 'wait_until') {
        collectExprReads(child(b, 'IF'), reads, readNodes);
      } else if (b.type === 'controls_if') {
        for (let i = 0; child(b, 'IF' + i); i++) {
          collectExprReads(child(b, 'IF' + i), reads, readNodes);
          walkStmtForIO(child(b, 'DO' + i), seen);
        }
        walkStmtForIO(child(b, 'ELSE'), seen);
      } else if (b.type === 'controls_whileUntil') {
        collectExprReads(child(b, 'BOOL'), reads, readNodes);
        walkStmtForIO(child(b, 'DO'), seen);
      } else if (b.type === 'controls_repeat_ext') {
        walkStmtForIO(child(b, 'DO'), seen);
      } else if (b.type === 'parallel') {
        walkStmtForIO(child(b, 'A'), seen);
        walkStmtForIO(child(b, 'B'), seen);
      } else if (b.type === 'shared_var_set' && b.fields?.NAME) {
        const k = `var:${b.fields.NAME}`;
        writes.add(k);
        if (!writeNodes.has(k)) writeNodes.set(k, b.id);
      }
    }
  };

  for (const r of roots) {
    if (r.type !== 'when' || r.disabledReasons?.length) continue;
    walkStmtForIO(r);
    const ctx = makeWalkCtx(home, m, workspace, allScenes);
    const wsWrites = collectWrites(ctx, r.next?.block, [], true);
    for (const w of wsWrites) {
      for (const did of w.deviceIds) {
        const k = `dev:${did}:${w.cap}`;
        writes.add(k);
        if (w.nodeId && !writeNodes.has(k)) writeNodes.set(k, w.nodeId);
      }
    }
  }
  return { id, name, reads, writes, readNodes, writeNodes };
}

function formatIOKey(k: string, itemsById: Map<string, Row>): string {
  if (k.startsWith('var:')) return `家庭变量「${k.slice(4)}」`;
  if (k.startsWith('dev:')) {
    const [, did, cap] = k.split(':');
    return `「${itemsById.get(did)?.name ?? did} · ${cap}」`;
  }
  return k;
}

function fmtBound(mb: MetricBound): string {
  const lo = Number.isFinite(mb.min) ? `${mb.minStrict ? '(' : '['}${mb.min}` : '(-∞';
  const hi = Number.isFinite(mb.max) ? `${mb.max}${mb.maxStrict ? ')' : ']'}` : '+∞)';
  return `${lo}, ${hi}`;
}

export function compileWorkspace(
  home: Home,
  key: string,
  s: Row,
  opts: {
    kind: 'automations' | 'scenes';
    id: string;
    workspace: Row;
    name?: string;
    runDynamic?: boolean;
  },
): CompileReport {
  const diagnostics: Diagnostic[] = [];
  const push = (d: Diagnostic) => diagnostics.push(d);
  const isScene = opts.kind === 'scenes';
  const m = home.repo.read_model(key);
  const itemsById = new Map<string, Row>(m.plan.items.map((i: Row) => [i.id, i]));
  const roomsById = new Map<string, Row>(m.plan.rooms.map((r: Row) => [r.id, r]));
  const membersById = new Map<string, Row>(m.members.map((p: Row) => [p.id, p]));
  const allScenes = home.repo.read_scenes(key);

  // ── Pass 1: Structural & Graph Pass ──────────────────────────────────────
  let nodes: ReturnType<typeof indexWorkspace>;
  try {
    nodes = validateProgram(opts.workspace);
  } catch (e: any) {
    let parsed: any = null;
    try {
      parsed = JSON.parse(e.message);
    } catch {}
    push({
      code: 'E_STRUCTURE',
      severity: 'error',
      nodeId: parsed?.id,
      message: parsed?.message ?? e.message ?? '结构不合法',
      suggestion: '检查空白条件或动作槽位',
    });
    return finalize(diagnostics);
  }

  const roots: Block[] = opts.workspace?.blocks?.blocks ?? [];
  const manualRoots = roots.filter((r) => r.type === 'manual');
  const whenRoots = roots.filter((r) => r.type === 'when');
  const procDefs = roots.filter((r) =>
    ['procedures_defnoreturn', 'procedures_defreturn'].includes(r.type),
  );

  for (const r of roots) {
    if (!['manual', 'when', 'procedures_defnoreturn', 'procedures_defreturn'].includes(r.type)) {
      push({
        code: 'E_INVALID_ROOT',
        severity: 'error',
        nodeId: r.id,
        message: '存在无效顶层节点',
        suggestion: '移入入口流程或删除',
      });
    }
  }

  if (isScene) {
    if (manualRoots.length < 1 || manualRoots.some((r) => !r.next?.block)) {
      push({
        code: 'E_EMPTY_SCENE',
        severity: 'error',
        nodeId: manualRoots[0]?.id,
        message: '场景缺少执行动作',
        suggestion: '至少添加一个设备动作',
      });
    }
    for (const wr of whenRoots) {
      if (!child(wr, 'IF')) {
        push({
          code: 'E_EMPTY_TRIGGER',
          severity: 'error',
          nodeId: wr.id,
          message: '触发条件为空',
          suggestion: '补全条件或关闭自动触发',
        });
      }
    }
  } else {
    if (whenRoots.length < 1 || manualRoots.length > 0) {
      push({
        code: 'E_EMPTY_AUTOMATION',
        severity: 'error',
        nodeId: manualRoots[0]?.id ?? whenRoots[0]?.id,
        message: '规则须以「当满足条件」开头',
        suggestion: '移除手动入口并保留触发入口',
      });
    } else {
      for (const wr of whenRoots) {
        if (!child(wr, 'IF') || !wr.next?.block) {
          push({
            code: 'E_EMPTY_AUTOMATION',
            severity: 'error',
            nodeId: wr.id,
            message: !child(wr, 'IF') ? '触发条件为空' : '触发后缺少执行动作',
            suggestion: !child(wr, 'IF') ? '补全触发条件' : '至少添加一个动作',
          });
        }
      }
    }
  }

  // Procedure call graph & cycle detection
  const procByName = new Map<string, Block>();
  for (const def of procDefs) {
    const pname = String(def.fields?.NAME ?? '');
    if (pname) procByName.set(pname, def);
  }
  const procEdges = new Map<string, Set<string>>();
  const collectProcCalls = (b: Block | undefined, caller: string, seen = new Set<string>()) => {
    if (!b || seen.has(b.id)) return;
    seen.add(b.id);
    if (['procedures_callnoreturn', 'procedures_callreturn'].includes(b.type)) {
      const target = String(b.extraState?.name ?? '');
      if (!procByName.has(target)) {
        push({
          code: 'E_UNDEFINED_PROC',
          severity: 'error',
          nodeId: b.id,
          message: `未定义的子流程「${target || '未命名'}」`,
          suggestion: '先定义同名步骤或移除调用',
        });
      } else if (caller) {
        if (!procEdges.has(caller)) procEdges.set(caller, new Set());
        procEdges.get(caller)!.add(target);
      }
    }
    for (const inp of Object.values(b.inputs ?? {})) collectProcCalls(inp?.block, caller, seen);
    collectProcCalls(b.next?.block, caller, seen);
  };
  for (const def of procDefs) {
    const pname = String(def.fields?.NAME ?? '');
    collectProcCalls(child(def, 'STACK'), pname);
    collectProcCalls(child(def, 'RETURN'), pname);
  }
  for (const r of [...manualRoots, ...whenRoots]) collectProcCalls(r, '');

  // DFS cycle check for procedures
  const procState = new Map<string, 1 | 2>(); // 1=visiting, 2=done
  const detectProcCycle = (name: string): boolean => {
    const st = procState.get(name);
    if (st === 1) return true;
    if (st === 2) return false;
    procState.set(name, 1);
    for (const next of procEdges.get(name) ?? []) {
      if (detectProcCycle(next)) {
        push({
          code: 'E_CYCLE',
          severity: 'error',
          nodeId: procByName.get(name)?.id,
          message: `子流程循环调用：「${name}」→「${next}」`,
          suggestion: '断开递归调用链',
        });
        return true;
      }
    }
    procState.set(name, 2);
    return false;
  };
  for (const name of procByName.keys()) {
    if (!procState.has(name)) detectProcCycle(name);
  }

  // Scene existence & cycle detection
  const selfSceneId = isScene ? opts.id : '';
  const callsSelfScene = (targetId: string, seen = new Set<string>()): boolean => {
    if (selfSceneId && targetId === selfSceneId) return true;
    const sc = allScenes[targetId];
    if (!sc?.program || seen.has(targetId)) return false;
    seen.add(targetId);
    for (const n of indexWorkspace(sc.program).values()) {
      if (n.type === 'scene' && n.fields?.ID && callsSelfScene(String(n.fields.ID), seen)) return true;
    }
    return false;
  };

  // Pre-scan which physical sensors explicitly check `online` status in this workspace.
  const onlineCheckedSensors = new Set<string>();
  for (const n of nodes.values()) {
    if (n.disabledReasons?.length) continue;
    if (n.type === 'read_device' && n.fields?.ID && n.fields?.CAP === 'online') {
      onlineCheckedSensors.add(String(n.fields.ID));
    }
  }
  const warnedOfflineDevices = new Set<string>();
  const warnIfOffline = (item: Row | undefined, nodeId: string, cap?: string) => {
    if (!item || cap === 'online') return;
    const c = getDeviceContract(home, item);
    if (!c?.fault || warnedOfflineDevices.has(item.id)) return;
    warnedOfflineDevices.add(item.id);
    push({
      code: 'W_TARGET_OFFLINE',
      severity: 'warning',
      nodeId,
      message: `「${item.name}」当前${c.fault === 'timeout' ? '超时' : '离线'}`,
      suggestion: c.readonly ? '运行时将尝试降级' : '运行时将跳过此设备',
    });
  };

  // ── Pass 2 & Pass 3: Device Contract, Logic & Safety ─────────────────────
  for (const n of nodes.values()) {
    if (n.disabledReasons?.length) continue;
    const f = n.fields ?? {};

    // Scene reference validation
    if (n.type === 'scene') {
      const targetId = String(f.ID ?? '');
      if (!targetId || !allScenes[targetId]) {
        push({
          code: 'E_MISSING_SCENE',
          severity: 'error',
          nodeId: n.id,
          message: `场景「${targetId || '未选择'}」不存在`,
          suggestion: '重新选择有效场景',
        });
      } else if (isScene && callsSelfScene(targetId)) {
        push({
          code: 'E_SCENE_CYCLE',
          severity: 'error',
          nodeId: n.id,
          message: '场景循环调用自身',
          suggestion: '移除递归场景步骤',
        });
      }
      continue;
    }

    // Room & member references (`presence` / `member_in_room` also accept virtual scopes 'corridor' and 'any')
    if (['set_room_policy', 'room_state', 'presence', 'room_env', 'member_in_room'].includes(n.type)) {
      const rid = String(f.ROOM ?? '');
      const validVirtual = ['presence', 'member_in_room'].includes(n.type) && ['corridor', 'any'].includes(rid);
      if (!validVirtual && !roomsById.has(rid)) {
        push({
          code: 'E_MISSING_ROOM',
          severity: 'error',
          nodeId: n.id,
          message: '目标房间不存在',
          suggestion: '重选有效房间',
        });
      }
    }
    if (n.type === 'cooldown') {
      const sec = Number(f.SECONDS ?? 0);
      if (!Number.isFinite(sec) || sec < 1 || sec > 86400) {
        push({
          code: 'E_VALUE_OUT_OF_RANGE',
          severity: 'error',
          nodeId: n.id,
          message: '冷却时间需在 1 ~ 86400 秒之间',
        });
      }
    }
    if (['member_state', 'member_pref', 'person_event'].includes(n.type)) {
      if (!membersById.has(String(f.MEMBER ?? ''))) {
        push({
          code: 'W_MISSING_MEMBER',
          severity: 'warning',
          nodeId: n.id,
          message: '目标成员不存在',
          suggestion: '重选成员或移除条件',
        });
      }
    }
    if (n.type === 'geofence_distance') {
      const who = String(f.WHO ?? 'any');
      const op = String(f.OP ?? 'LTE');
      const meters = Number(f.METERS ?? 1500);
      const dir = String(f.DIR ?? 'any');
      if (!['any', 'all'].includes(who) && !membersById.has(who)) {
        push({ code: 'W_MISSING_MEMBER', severity: 'warning', nodeId: n.id, message: '定位目标成员不存在', suggestion: '改选任意成员或有效成员' });
      }
      if (!['LTE', 'GTE'].includes(op) || !['any', 'approaching', 'leaving'].includes(dir)) {
        push({ code: 'E_STRUCTURE', severity: 'error', nodeId: n.id, message: '地理围栏比较参数无效' });
      }
      if (!Number.isFinite(meters) || meters < 0 || meters > 50000) {
        push({ code: 'E_VALUE_OUT_OF_RANGE', severity: 'error', nodeId: n.id, message: '距离需在 0 ~ 50000 米之间' });
      }
      continue;
    }
    if (n.type === 'lock_unlock') {
      const who = String(f.WHO ?? 'any');
      const method = String(f.METHOD ?? 'any');
      if (who !== 'any' && !membersById.has(who)) {
        push({ code: 'W_MISSING_MEMBER', severity: 'warning', nodeId: n.id, message: '开门成员不存在', suggestion: '改选任意成员或有效成员' });
      }
      if (!['any', '指纹', '人脸', 'NFC', '密码', '钥匙', 'App'].includes(method)) {
        push({ code: 'E_STRUCTURE', severity: 'error', nodeId: n.id, message: '开锁方式无效' });
      }
      continue;
    }
    if (n.type === 'button_press') {
      const bid = String(f.ID ?? 'any');
      const action = String(f.ACTION ?? '单击');
      if (!['单击', '双击', '长按', '旋转'].includes(action)) {
        push({ code: 'E_STRUCTURE', severity: 'error', nodeId: n.id, message: '无线开关动作无效' });
      }
      if (bid !== 'any') {
        const btn = itemsById.get(bid);
        if (!btn) {
          push({ code: 'E_MISSING_DEVICE', severity: 'error', nodeId: n.id, message: '引用的无线开关不存在', suggestion: '重选开关或改为任意开关' });
        } else if (btn.type !== 'wireless_button') {
          push({ code: 'E_UNKNOWN_CAP', severity: 'error', nodeId: n.id, message: `「${btn.name}」不是无线情景开关` });
        } else {
          warnIfOffline(btn, n.id);
        }
      }
      continue;
    }
    if (n.type === 'sleep_detect') {
      const who = String(f.WHO ?? 'any');
      const st = String(f.STATE ?? 'asleep');
      if (!['any', 'all'].includes(who) && !membersById.has(who)) {
        push({ code: 'W_MISSING_MEMBER', severity: 'warning', nodeId: n.id, message: '睡眠监测成员不存在', suggestion: '改选任意成员或有效成员' });
      }
      if (!['in_bed', 'asleep', 'deep_sleep', 'out_of_bed'].includes(st)) {
        push({ code: 'E_STRUCTURE', severity: 'error', nodeId: n.id, message: '睡眠状态无效' });
      }
      continue;
    }

    // Energy automation blocks
    if (n.type === 'energy_state') {
      const validKeys = ['over_threshold', 'over_budget', 'has_waste', 'any_low_battery'];
      if (!validKeys.includes(String(f.KEY ?? ''))) {
        push({ code: 'E_STRUCTURE', severity: 'error', nodeId: n.id, message: '无效用电状态项' });
      }
      continue;
    }
    if (n.type === 'energy_shed') {
      const validModes = ['turn_off_waste', 'shed_non_essential', 'eco_hvac'];
      if (!validModes.includes(String(f.MODE ?? ''))) {
        push({ code: 'E_STRUCTURE', severity: 'error', nodeId: n.id, message: '无效节能策略' });
      }
      continue;
    }

    // Layer-1 device contract checks
    if (n.type === 'read_device') {
      const item = itemsById.get(String(f.ID ?? ''));
      const cap = String(f.CAP ?? '');
      const checks = validateDeviceRead(home, item, cap);
      for (const c of checks) push({ code: c.code, severity: c.severity, nodeId: n.id, message: c.message, suggestion: c.suggestion });
      warnIfOffline(item, n.id, cap);
      if (
        item?.type === 'sensor' &&
        ['temperature', 'humidity', 'lux'].includes(cap) &&
        !onlineCheckedSensors.has(item.id)
      ) {
        push({
          code: 'W_UNPROTECTED_SENSOR_READ',
          severity: 'warning',
          nodeId: n.id,
          message: `读取「${item.name} · ${cap}」未检查在线`,
          suggestion: '可前置「在线状态 = 开启」',
        });
      }
    } else if (n.type === 'set_device') {
      const item = itemsById.get(String(f.ID ?? ''));
      const isRel = f.OP === 'inc' || f.OP === 'dec';
      const lit = readLiteral(child(n, 'VALUE'));
      const checks = validateDeviceWrite(
        home,
        item,
        String(f.CAP ?? ''),
        !isRel && lit.ok ? lit.value : undefined,
        !isRel && lit.ok,
      );
      for (const c of checks) push({ code: c.code, severity: c.severity, nodeId: n.id, message: c.message, suggestion: c.suggestion });
      if (isRel && item && checks.every((c) => c.severity !== 'error')) {
        const dc = getDeviceContract(home, item);
        const dom = dc?.caps?.[String(f.CAP ?? '')];
        if (!Array.isArray(dom) || typeof dom[0] !== 'number') {
          push({
            code: 'E_UNKNOWN_CAP',
            severity: 'error',
            nodeId: n.id,
            message: `「${item.name} · ${f.CAP}」不是数值属性，不支持调高/调低`,
            suggestion: '改用「设为」或选择数值型属性',
          });
        } else if (lit.ok && (typeof lit.value !== 'number' || lit.value <= 0)) {
          push({
            code: 'E_VALUE_OUT_OF_RANGE',
            severity: 'error',
            nodeId: n.id,
            message: '相对调节幅度需大于 0',
          });
        }
      }
      warnIfOffline(item, n.id);
      if (item && !isRel && lit.ok && !isScene) {
        const room = room_for_item(m.plan, item);
        if (room?.sleep) {
          if (f.CAP === 'power' && lit.value === true && ['lamp', 'switch'].includes(item.type)) {
            push({
              code: 'W_DND_CONFLICT',
              severity: 'warning',
              nodeId: n.id,
              message: `「${room.name}」免打扰中，开灯会被拦截`,
              suggestion: '加「无人睡眠」或改夜灯',
            });
          } else if (f.CAP === 'position' && Number(lit.value) > Number(item.position ?? 0) && item.type === 'curtain') {
            push({
              code: 'W_DND_CONFLICT',
              severity: 'warning',
              nodeId: n.id,
              message: `「${room.name}」免打扰中，开帘会被拦截`,
              suggestion: '加「无人睡眠」条件',
            });
          }
        }
      }
    } else if (n.type === 'device_multi') {
      const item = itemsById.get(String(f.ID ?? ''));
      warnIfOffline(item, n.id);
      const caps: string[] = Array.isArray(n.extraState?.caps) ? n.extraState.caps : [];
      if (!caps.length) {
        push({
          code: 'W_EMPTY_MULTI',
          severity: 'warning',
          nodeId: n.id,
          message: '多属性控制未选择任何要调整的属性',
          suggestion: '请至少添加一个设备属性',
        });
      }
      const siblingCaps: Record<string, any> = {};
      for (const cap of caps) {
        const lit = readLiteral(child(n, 'VAL_' + cap));
        if (lit.ok) siblingCaps[cap] = lit.value;
      }
      for (const cap of caps) {
        const lit = readLiteral(child(n, 'VAL_' + cap));
        const checks = validateDeviceWrite(
          home,
          item,
          cap,
          lit.ok ? lit.value : undefined,
          lit.ok,
          siblingCaps,
        );
        for (const c of checks) {
          push({ code: c.code, severity: c.severity, nodeId: n.id, message: c.message, suggestion: c.suggestion });
        }
      }
    } else if (n.type === 'toggle_device') {
      const item = itemsById.get(String(f.ID ?? ''));
      warnIfOffline(item, n.id);
      const c = item ? getDeviceContract(home, item) : null;
      if (!item) {
        push({ code: 'E_MISSING_DEVICE', severity: 'error', nodeId: n.id, message: '目标设备已不存在或已被移除' });
      } else if (item.type === 'sensor' || c?.readonly) {
        push({ code: 'E_SENSOR_READONLY', severity: 'error', nodeId: n.id, message: `「${item.name}」是只读物理传感器，不能切换开关` });
      } else if (!c || c.highRisk) {
        push({ code: 'E_HIGH_RISK_TARGET', severity: 'error', nodeId: n.id, message: `「${item.name}」属于高风险安防设备，禁止自动化直接写入` });
      } else if (!Object.hasOwn(c.caps, 'power') && !Object.hasOwn(c.caps, 'position')) {
        push({ code: 'E_UNKNOWN_CAP', severity: 'error', nodeId: n.id, message: `「${item.name}」不支持开关切换` });
      }
    } else if (n.type === 'step_device') {
      const item = itemsById.get(String(f.ID ?? ''));
      warnIfOffline(item, n.id);
      const cap = String(f.CAP ?? '');
      // Deliberately do NOT validate DELTA against [min, max] — runtime clamps relative step deltas.
      const checks = validateDeviceWrite(home, item, cap, undefined, false);
      for (const c of checks) push({ code: c.code, severity: c.severity, nodeId: n.id, message: c.message, suggestion: c.suggestion });
      if (item && checks.every((c) => c.severity !== 'error')) {
        const c = getDeviceContract(home, item);
        const dom = c?.caps?.[cap];
        if (!dom || typeof dom[0] !== 'number') {
          push({
            code: 'E_UNKNOWN_CAP',
            severity: 'error',
            nodeId: n.id,
            message: `「${item.name} · ${cap}」不是数值属性，不支持相对增减`,
            suggestion: '请改选亮度、温度、开合度等数值型属性',
          });
        }
      }
    } else if (n.type === 'ramp_device') {
      const item = itemsById.get(String(f.ID ?? ''));
      warnIfOffline(item, n.id);
      const cap = String(f.CAP ?? '');
      const litVal = readLiteral(child(n, 'VALUE'));
      const checks = validateDeviceWrite(home, item, cap, litVal.ok ? litVal.value : undefined, litVal.ok);
      for (const c of checks) push({ code: c.code, severity: c.severity, nodeId: n.id, message: c.message, suggestion: c.suggestion });
      if (item && checks.every((c) => c.severity !== 'error')) {
        const c = getDeviceContract(home, item);
        const dom = c?.caps?.[cap];
        if (!dom || typeof dom[0] !== 'number') {
          push({
            code: 'E_UNKNOWN_CAP',
            severity: 'error',
            nodeId: n.id,
            message: `「${item.name} · ${cap}」不是数值属性，不支持渐变调节`,
            suggestion: '请改选亮度、温度、开合度等数值型属性',
          });
        }
      }
      const sec = readLiteral(child(n, 'SECONDS'));
      if (sec.ok && (typeof sec.value !== 'number' || sec.value < 1 || sec.value > 3600)) {
        push({
          code: 'E_VALUE_OUT_OF_RANGE',
          severity: 'error',
          nodeId: n.id,
          message: '渐变时长超出允许范围（1 ~ 3600 秒）',
          suggestion: '请填写真实合理的渐变时长',
        });
      }
    } else if (n.type === 'restore_device') {
      const item = itemsById.get(String(f.ID ?? ''));
      warnIfOffline(item, n.id);
      const c = item ? getDeviceContract(home, item) : null;
      if (!item) {
        push({ code: 'E_MISSING_DEVICE', severity: 'error', nodeId: n.id, message: '目标设备已不存在或已被移除' });
      } else if (item.type === 'sensor' || c?.readonly) {
        push({ code: 'E_SENSOR_READONLY', severity: 'error', nodeId: n.id, message: `「${item.name}」是只读物理传感器，无需恢复状态` });
      } else if (!c || c.highRisk) {
        push({ code: 'E_HIGH_RISK_TARGET', severity: 'error', nodeId: n.id, message: `「${item.name}」属于高风险安防设备，禁止自动化直接写入` });
      }
    } else if (n.type === 'toggle_automation') {
      const ruleId = String(f.RULE ?? '');
      const targetRule = home.repo.read_automations(key).find((r) => r.id === ruleId);
      if (!targetRule) {
        push({
          code: 'E_MISSING_RULE',
          severity: 'error',
          nodeId: n.id,
          message: `引用的自动化规则「${ruleId || '未选择'}」不存在`,
          suggestion: '请重新选择一条已存在的自动化规则',
        });
      } else if (!isScene && ruleId === opts.id) {
        push({
          code: 'W_SELF_TOGGLE',
          severity: 'warning',
          nodeId: n.id,
          message: '正在启停当前规则自身，停用后将无法再次自动触发',
          suggestion: '请确认是否需要由其他规则重新启用',
        });
      }
    } else if (n.type === 'toggle_group') {
      const scope = String(f.SCOPE ?? 'whole_home');
      const role = String(f.ROLE ?? 'all');
      const matched = [
        ...expandGroupDevices(home, m, scope, role, 'power'),
        ...expandGroupDevices(home, m, scope, role, 'position'),
      ];
      if (!matched.length) {
        push({
          code: 'W_EMPTY_GROUP',
          severity: 'warning',
          nodeId: n.id,
          message: '当前范围与品类下没有可切换开关的设备',
          suggestion: '请检查房间范围或设备品类',
        });
      }
    } else if (n.type === 'set_group') {
      const cap = String(f.CAP ?? '');
      const isRel = f.OP === 'inc' || f.OP === 'dec';
      if (cap === 'locked') {
        push({
          code: 'E_HIGH_RISK_TARGET',
          severity: 'error',
          nodeId: n.id,
          message: '禁止对门锁执行批量写入',
          suggestion: '出于安全考虑，门锁需人工确认',
        });
      } else {
        const scope = String(f.SCOPE ?? 'whole_home');
        const role = String(f.ROLE ?? 'all');
        const matchingIds = expandGroupDevices(home, m, scope, role, cap);
        if (!matchingIds.length) {
          push({
            code: 'W_EMPTY_GROUP',
            severity: 'warning',
            nodeId: n.id,
            message: '当前范围与品类下没有可控制的设备',
            suggestion: '请检查房间范围、设备品类或属性是否匹配',
          });
        } else {
          const lit = readLiteral(child(n, 'VALUE'));
          if (isRel) {
            const types = get_types(home);
            const anyNumeric = matchingIds.some((did) => {
              const it = itemsById.get(did);
              const dom = it ? types[it.type]?.caps?.[cap] : null;
              return Array.isArray(dom) && typeof dom[0] === 'number';
            });
            if (!anyNumeric) {
              push({
                code: 'E_UNKNOWN_CAP',
                severity: 'error',
                nodeId: n.id,
                message: `「${cap}」不是数值属性，不支持批量调高/调低`,
                suggestion: '请改用「设为」或选择温度/亮度/开合度等数值属性',
              });
            } else if (lit.ok && (typeof lit.value !== 'number' || lit.value <= 0)) {
              push({
                code: 'E_VALUE_OUT_OF_RANGE',
                severity: 'error',
                nodeId: n.id,
                message: '相对调节幅度需大于 0',
              });
            }
          } else if (lit.ok) {
            const types = get_types(home);
            const anyValid = matchingIds.some((did) => {
              const it = itemsById.get(did);
              const dom = it ? types[it.type]?.caps?.[cap] : null;
              return valid_cap_value(dom, lit.value);
            });
            if (!anyValid) {
              push({
                code: 'E_VALUE_OUT_OF_RANGE',
                severity: 'error',
                nodeId: n.id,
                message: `批量设置「${cap} = ${lit.value}」超出所有匹配设备的允许范围`,
                suggestion: '请调整设定值以符合设备取值范围',
              });
            }
          }
        }
      }
    }

    // Pass 3: Static logic & control flow
    if (n.type === 'math_arithmetic' && f.OP === 'DIVIDE') {
      const litB = readLiteral(child(n, 'B'));
      if (litB.ok && Number(litB.value) === 0) {
        push({
          code: 'E_DIVIDE_BY_ZERO',
          severity: 'error',
          nodeId: n.id,
          message: '除数不能为 0',
        });
      }
    } else if (n.type === 'controls_whileUntil') {
      const litBool = readLiteral(child(n, 'BOOL'));
      if (litBool.ok) {
        const infinite =
          (f.MODE === 'WHILE' && litBool.value === true) || (f.MODE === 'UNTIL' && litBool.value === false);
        if (infinite) {
          push({
            code: 'E_INFINITE_LOOP',
            severity: 'error',
            nodeId: n.id,
            message: '循环条件永不结束（死循环）',
            suggestion: '改用动态条件或「重复次数」',
          });
        }
      }
    } else if (n.type === 'between') {
      const lo = readLiteral(child(n, 'MIN'));
      const hi = readLiteral(child(n, 'MAX'));
      if (lo.ok && hi.ok && typeof lo.value === 'number' && typeof hi.value === 'number' && lo.value > hi.value) {
        push({
          code: 'E_INVALID_RANGE',
          severity: 'error',
          nodeId: n.id,
          message: `下界 ${lo.value} 大于上界 ${hi.value}`,
        });
      }
    } else if (n.type === 'wait') {
      const sec = readLiteral(child(n, 'SECONDS'));
      if (sec.ok && (typeof sec.value !== 'number' || sec.value < 0 || sec.value > 86400)) {
        push({
          code: 'E_VALUE_OUT_OF_RANGE',
          severity: 'error',
          nodeId: n.id,
          message: '等待时间需在 0 ~ 86400 秒',
        });
      }
    } else if (n.type === 'controls_if') {
      if (!child(n, 'DO0')) {
        push({
          code: 'W_EMPTY_BRANCH',
          severity: 'warning',
          nodeId: n.id,
          message: '「如果」分支为空',
          suggestion: '添加动作或移除判断',
        });
      }
      const pred = summarizeAndTerms(flattenAnd(child(n, 'IF0')), roomsById);
      if (pred.hasContradiction) {
        push({ ...pred.hasContradiction, severity: 'error', nodeId: n.id });
      }
    } else if (n.type === 'when') {
      const ifNode = child(n, 'IF');
      const litIf = readLiteral(ifNode);
      if (litIf.ok && litIf.value === false) {
        push({
          code: 'W_DEAD_TRIGGER',
          severity: 'warning',
          nodeId: n.id,
          message: '条件恒为假，不会触发',
          suggestion: '替换为动态条件',
        });
      } else if (ifNode) {
        const pred = summarizeAndTerms(flattenAnd(ifNode), roomsById);
        if (pred.hasContradiction) {
          push({ ...pred.hasContradiction, severity: 'error', nodeId: n.id });
        }
      }
    }
  }

  // Policy safety warning
  if (!isScene && opts.workspace?.manual_policy === 'takeover') {
    push({
      code: 'W_TAKEOVER_MANUAL',
      severity: 'warning',
      nodeId: whenRoots[0]?.id,
      message: '已开启「触发瞬间接管」，将覆盖手动操作',
      suggestion: '默认建议「礼让手动」',
    });
  }

  // ── Pass 4: Cross-Rule Conflict, Oscillation & Feedback Cycle Detection ───
  if (!isScene) {
    const mySig = extractRuleSig(home, m, opts.id, opts.name || '当前规则', opts.workspace, roomsById, allScenes);
    const others = home.repo
      .read_automations(key)
      .filter((r) => r.enabled && r.id !== opts.id);

    const ioNodes: RuleIO[] = [
      extractRuleIO(home, m, opts.id, opts.name || '当前规则', opts.workspace, allScenes),
    ];

    const emittedPairs = new Set<string>();
    for (const other of others) {
      let otherWs: Row;
      try {
        otherWs = other.program ?? fromRecord('automations', other);
      } catch {
        continue;
      }
      ioNodes.push(extractRuleIO(home, m, other.id, other.name || other.id, otherWs, allScenes));
      const otherSig = extractRuleSig(home, m, other.id, other.name || other.id, otherWs, roomsById, allScenes);
      for (const b1 of mySig.branches) {
        for (const b2 of otherSig.branches) {
          // Find shared device+cap writing conflicting literal values
          let conflict: { deviceName: string; cap: string; v1: any; v2: any; nodeId?: string } | null = null;
          for (const w1 of b1.writes) {
            if (!w1.isLiteral) continue;
            for (const w2 of b2.writes) {
              if (!w2.isLiteral || w1.cap !== w2.cap || w1.value === w2.value) continue;
              const sharedId = w1.deviceIds.find((did) => w2.deviceIds.includes(did));
              if (sharedId) {
                conflict = {
                  deviceName: itemsById.get(sharedId)?.name ?? sharedId,
                  cap: w1.cap,
                  v1: w1.value,
                  v2: w2.value,
                  nodeId: w1.nodeId,
                };
                break;
              }
            }
            if (conflict) break;
          }
          if (!conflict) continue;

          // Skip if combined guards are mutually exclusive
          if (arePredsMutuallyExclusive(b1.pred, b2.pred)) continue;

          // Case A: Hysteresis Overlap / Oscillation on same climate metric
          if (b1.triggerKind === 'metric' && b2.triggerKind === 'metric' && b1.triggerMetric && b1.triggerMetric === b2.triggerMetric) {
            const metric = b1.triggerMetric;
            const mb1 = b1.pred.metrics.get(metric);
            const mb2 = b2.pred.metrics.get(metric);
            if (mb1 && mb2) {
              const overlapLo = Math.max(mb1.min, mb2.min);
              const overlapHi = Math.min(mb1.max, mb2.max);
              if (overlapLo <= overlapHi) {
                const pairKey = `osc:${other.id}:${metric}:${conflict.cap}`;
                if (!emittedPairs.has(pairKey)) {
                  emittedPairs.add(pairKey);
                  const mLabel = METRIC_LABELS[metric] ?? metric;
                  const ovText = fmtBound({
                    min: overlapLo,
                    max: overlapHi,
                    minStrict: false,
                    maxStrict: false,
                  });
                  push({
                    code: 'W_OSCILLATION',
                    severity: 'warning',
                    nodeId: conflict.nodeId,
                    relatedRuleId: other.id,
                    relatedRuleName: other.name,
                    message: `与「${other.name}」在 ${mLabel} ${ovText} 重叠且写入冲突（${conflict.deviceName}），可能震荡`,
                    suggestion: '拉开阈值避免重叠',
                  });
                }
              }
            }
            continue;
          }

          // Case B: Direct Trigger Conflict on same occupancy / time / sun_event / window / read_device / member_event
          let sameTrigger = false;
          if (b1.triggerKind === 'time' && b2.triggerKind === 'time' && b1.pred.atTime === b2.pred.atTime) {
            sameTrigger = true;
          } else if (
            b1.triggerKind === 'sun_event' &&
            b2.triggerKind === 'sun_event' &&
            b1.pred.sunEvent === b2.pred.sunEvent
          ) {
            sameTrigger = true;
          } else if (
            b1.triggerKind === 'member_event' &&
            b2.triggerKind === 'member_event' &&
            Boolean(b1.pred.memberEvent) &&
            b1.pred.memberEvent === b2.pred.memberEvent
          ) {
            sameTrigger = true;
          } else if (
            b1.triggerKind === 'geofence' &&
            b2.triggerKind === 'geofence' &&
            !arePredsMutuallyExclusive(b1.pred, b2.pred)
          ) {
            sameTrigger = true;
          } else if (b1.triggerKind === 'lock_unlock' && b2.triggerKind === 'lock_unlock') {
            sameTrigger = true;
          } else if (
            b1.triggerKind === 'button_press' &&
            b2.triggerKind === 'button_press' &&
            b1.pred.buttonPress &&
            b2.pred.buttonPress &&
            b1.pred.buttonPress.action === b2.pred.buttonPress.action &&
            (b1.pred.buttonPress.id === b2.pred.buttonPress.id ||
              b1.pred.buttonPress.id === 'any' ||
              b2.pred.buttonPress.id === 'any')
          ) {
            sameTrigger = true;
          } else if (
            b1.triggerKind === 'sleep_detect' &&
            b2.triggerKind === 'sleep_detect' &&
            !arePredsMutuallyExclusive(b1.pred, b2.pred)
          ) {
            sameTrigger = true;
          } else if (b1.triggerKind === 'window' && b2.triggerKind === 'window') {
            sameTrigger = b1.pred.windows.some((w1) => b2.pred.windows.some((w2) => windowsOverlap(w1, w2)));
          } else if (b1.triggerKind === 'read_device' && b2.triggerKind === 'read_device') {
            sameTrigger = b1.pred.deviceReads.some((r1) =>
              b2.pred.deviceReads.some(
                (r2) =>
                  r1.deviceId === r2.deviceId &&
                  r1.cap === r2.cap &&
                  (!r1.hasValue || !r2.hasValue || r1.value === r2.value),
              ),
            );
          } else if (b1.triggerKind === 'occupancy' && b2.triggerKind === 'occupancy') {
            for (const [rid, occ] of b1.pred.presence) {
              if (b2.pred.presence.get(rid) === occ) {
                sameTrigger = true;
                break;
              }
            }
          }
          if (sameTrigger) {
            const pairKey = `conflict:${other.id}:${conflict.cap}`;
            if (!emittedPairs.has(pairKey)) {
              emittedPairs.add(pairKey);
              push({
                code: 'E_RULE_CONFLICT',
                severity: 'error',
                nodeId: conflict.nodeId,
                relatedRuleId: other.id,
                relatedRuleName: other.name,
                message: `与「${other.name}」同条件冲突：均写「${conflict.deviceName}」但取值相反`,
                suggestion: '合并规则或加互斥条件',
              });
            }
          }
        }
      }
    }

    // Cross-rule feedback cycle detection (A writes X -> B reads X & writes Y -> ... -> A reads Y)
    const ioById = new Map<string, RuleIO>(ioNodes.map((io) => [io.id, io]));
    const edges = new Map<string, Array<{ to: string; via: string }>>();
    for (const u of ioNodes) {
      for (const v of ioNodes) {
        if (u.id === v.id) continue;
        for (const wKey of u.writes) {
          if (v.reads.has(wKey)) {
            const list = edges.get(u.id) ?? [];
            list.push({ to: v.id, via: wKey });
            edges.set(u.id, list);
            break;
          }
        }
      }
    }
    const startId = opts.id;
    const foundCycle = (() => {
      const path: string[] = [startId];
      const viaList: string[] = [];
      const visited = new Set<string>();
      const dfs = (cur: string): { path: string[]; vias: string[] } | null => {
        for (const edge of edges.get(cur) ?? []) {
          if (edge.to === startId && path.length >= 2) {
            return { path: [...path, startId], vias: [...viaList, edge.via] };
          }
          if (visited.has(edge.to) || edge.to === startId) continue;
          visited.add(edge.to);
          path.push(edge.to);
          viaList.push(edge.via);
          const hit = dfs(edge.to);
          if (hit) return hit;
          path.pop();
          viaList.pop();
        }
        return null;
      };
      return dfs(startId);
    })();
    if (foundCycle) {
      const selfIo = ioById.get(startId);
      const cycleNames = foundCycle.path.map((rid) => ioById.get(rid)?.name ?? rid).join(' → ');
      const viaText = Array.from(new Set(foundCycle.vias)).map((k) => formatIOKey(k, itemsById)).join('、');
      const nextRuleId = foundCycle.path[1];
      const firstVia = foundCycle.vias[0];
      push({
        code: 'E_CROSS_RULE_CYCLE',
        severity: 'error',
        nodeId: selfIo?.writeNodes.get(firstVia) ?? whenRoots[0]?.id,
        relatedRuleId: nextRuleId,
        relatedRuleName: ioById.get(nextRuleId)?.name,
        message: `跨规则循环触发：${cycleNames}（${viaText}）`,
        suggestion: '断开循环依赖链',
      });
    }
  }

  // ── Pass 5: Dynamic Sandbox Matrix Verification ──────────────────────────
  let sandboxSummary: CompileReport['sandbox'];
  const staticErrors = diagnostics.filter((d) => d.severity === 'error').length;
  if (opts.runDynamic !== false && staticErrors === 0) {
    const matrix = runSandboxMatrix(home, key, s, { workspace: opts.workspace, isScene });
    sandboxSummary = {
      scenariosRun: matrix.scenariosRun,
      triggeredCount: matrix.triggeredCount,
      diffCount: matrix.diffCount,
      blockedCount: matrix.blockedCount,
    };
    const seenRuntime = new Set<string>();
    for (const err of matrix.runtimeErrors) {
      const k = `${err.id ?? ''}:${err.message}`;
      if (seenRuntime.has(k)) continue;
      seenRuntime.add(k);
      push({
        code: 'E_SANDBOX_RUNTIME',
        severity: 'error',
        nodeId: err.id,
        message: `沙盒「${err.scenarioName}」异常：${err.message}`,
        suggestion: '修复标红节点参数',
      });
    }
    const seenOffline = new Set<string>();
    for (const err of matrix.offlineSensorErrors) {
      const k = `${err.id ?? ''}:${err.message}`;
      if (seenOffline.has(k)) continue;
      seenOffline.add(k);
      push({
        code: 'W_SENSOR_OFFLINE_UNHANDLED',
        severity: 'warning',
        nodeId: err.id,
        message: `传感器离线演练：${err.message}`,
        suggestion: '前置「在线状态 = 开启」',
      });
    }
  }

  return finalize(diagnostics, sandboxSummary);
}

function finalize(diagnostics: Diagnostic[], sandbox?: CompileReport['sandbox']): CompileReport {
  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    diagnostics,
    sandbox,
  };
}
