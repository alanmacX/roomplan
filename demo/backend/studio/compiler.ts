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

interface MetricBound {
  min: number;
  max: number;
  minStrict: boolean;
  maxStrict: boolean;
}

interface PredSummary {
  family: Set<string>;
  presence: Map<string, boolean>; // roomId -> occupied?
  metrics: Map<string, MetricBound>;
  atTime: number | null;
  memberEvent: string | null;
  hasContradiction?: { code: string; message: string; suggestion: string };
}

function emptyPred(): PredSummary {
  return {
    family: new Set(),
    presence: new Map(),
    metrics: new Map(),
    atTime: null,
    memberEvent: null,
  };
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
          code: 'W_CONTRADICTORY_CONDITION',
          message: `条件中同时要求「${rn}有人」且「${rn}无人」，永远无法同时成立`,
          suggestion: '请移除其中一条矛盾的存在条件，或改用「或」逻辑',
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
            code: 'W_CONTRADICTORY_CONDITION',
            message: `条件中同时要求「${rn}有人」且「${rn}无人」，永远无法同时成立`,
            suggestion: '请移除其中一条矛盾的存在条件，或改用「或」逻辑',
          };
        }
        out.presence.set(rid, false);
      }
    } else if (t.type === 'at_time' && Number.isFinite(Number(t.fields?.HOUR))) {
      out.atTime = Number(t.fields!.HOUR);
    } else if (t.type === 'member_event' && t.fields?.EVENT) {
      out.memberEvent = String(t.fields.EVENT);
    } else if (t.type === 'logic_compare') {
      const a = child(t, 'A');
      const b = child(t, 'B');
      const op = String(t.fields?.OP ?? '');
      if (a?.type === 'climate' && a.fields?.KEY && b) {
        const lit = readLiteral(b);
        if (lit.ok && typeof lit.value === 'number' && ['GT', 'GTE', 'LT', 'LTE', 'EQ'].includes(op)) {
          mergeMetric(out.metrics, String(a.fields.KEY), op, lit.value);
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
          code: 'W_CONTRADICTORY_CONDITION',
          message: `条件中同时包含互斥状态「${FAMILY_LABELS[k1] ?? k1}」与「${FAMILY_LABELS[k2] ?? k2}」，永远无法触发`,
          suggestion: '请保留其中一个状态，或改为「或」连接',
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
          code: 'W_CONTRADICTORY_CONDITION',
          message: `条件中「${label}」的上下界相互矛盾（下界 ${bound.min} 与上界 ${bound.max} 无交集）`,
          suggestion: '请调整比较运算符或阈值，确保区间有效',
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
  out.memberEvent = a.memberEvent ?? b.memberEvent;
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
  return false;
}

interface RuleWrite {
  deviceIds: string[];
  cap: string;
  value: any;
  nodeId?: string;
}

interface RuleBranchSig {
  triggerKind: 'metric' | 'occupancy' | 'time' | 'member_event' | 'always';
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

function collectWrites(home: Home, m: Row, start?: Block, out: RuleWrite[] = []): RuleWrite[] {
  for (let b = start; b; b = b.next?.block) {
    if (b.disabledReasons?.length) continue;
    const f = b.fields ?? {};
    if (b.type === 'set_device' && f.ID && f.CAP) {
      const lit = readLiteral(child(b, 'VALUE'));
      if (lit.ok) out.push({ deviceIds: [String(f.ID)], cap: String(f.CAP), value: lit.value, nodeId: b.id });
    } else if (b.type === 'device_multi' && f.ID && Array.isArray(b.extraState?.caps)) {
      for (const cap of b.extraState.caps) {
        const lit = readLiteral(child(b, 'VAL_' + cap));
        if (lit.ok) out.push({ deviceIds: [String(f.ID)], cap: String(cap), value: lit.value, nodeId: b.id });
      }
    } else if (b.type === 'set_group' && f.CAP) {
      const lit = readLiteral(child(b, 'VALUE'));
      if (lit.ok) {
        const ids = expandGroupDevices(home, m, String(f.SCOPE ?? 'whole_home'), String(f.ROLE ?? 'all'), String(f.CAP));
        if (ids.length) out.push({ deviceIds: ids, cap: String(f.CAP), value: lit.value, nodeId: b.id });
      }
    }
  }
  return out;
}

function extractRuleSig(
  home: Home,
  m: Row,
  id: string,
  name: string,
  workspace: Row,
  roomsById: Map<string, Row>,
): RuleSig {
  const branches: RuleBranchSig[] = [];
  const roots: Block[] = workspace?.blocks?.blocks ?? [];
  for (const root of roots) {
    if (root.type !== 'when' || root.disabledReasons?.length) continue;
    const ifNode = child(root, 'IF');
    const trigTerms = flattenAnd(ifNode);
    const trigPred = summarizeAndTerms(trigTerms, roomsById);
    let triggerKind: RuleBranchSig['triggerKind'] = 'always';
    let triggerMetric: string | undefined;
    if (trigPred.atTime != null) triggerKind = 'time';
    else if (trigPred.memberEvent) triggerKind = 'member_event';
    else if (trigPred.presence.size > 0) triggerKind = 'occupancy';
    else if (trigPred.metrics.size > 0) {
      triggerKind = 'metric';
      triggerMetric = trigPred.metrics.keys().next().value;
    }

    const first = root.next?.block;
    if (first?.type === 'controls_if' && !first.disabledReasons?.length) {
      const guardPred = summarizeAndTerms(flattenAnd(child(first, 'IF0')), roomsById);
      const yesWrites = collectWrites(home, m, child(first, 'DO0'));
      if (yesWrites.length) {
        branches.push({ triggerKind, triggerMetric, pred: mergePred(trigPred, guardPred), writes: yesWrites });
      }
      const elseWrites = collectWrites(home, m, child(first, 'ELSE'));
      if (elseWrites.length) {
        branches.push({ triggerKind, triggerMetric, pred: trigPred, writes: elseWrites });
      }
    } else {
      const writes = collectWrites(home, m, first);
      if (writes.length) branches.push({ triggerKind, triggerMetric, pred: trigPred, writes });
    }
  }
  return { id, name, branches };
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
      message: parsed?.message ?? e.message ?? '流程结构不合法',
      suggestion: '请检查是否有未填空的条件或动作插槽',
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
        message: '流程包含不支持的顶层节点',
        suggestion: '请移除该顶层节点或将其拖入入口流程内',
      });
    }
  }

  if (isScene) {
    if (manualRoots.length < 1 || manualRoots.some((r) => !r.next?.block)) {
      push({
        code: 'E_EMPTY_SCENE',
        severity: 'error',
        nodeId: manualRoots[0]?.id,
        message: '场景至少需要一个执行动作',
        suggestion: '请在场景入口下方添加至少一个设备或群组动作',
      });
    }
    for (const wr of whenRoots) {
      if (!child(wr, 'IF')) {
        push({
          code: 'E_EMPTY_TRIGGER',
          severity: 'error',
          nodeId: wr.id,
          message: '场景的自动触发条件不能为空',
          suggestion: '请补全触发条件，或切换回「仅手动点击 / 语音」',
        });
      }
    }
  } else {
    if (whenRoots.length < 1 || manualRoots.length > 0) {
      push({
        code: 'E_EMPTY_AUTOMATION',
        severity: 'error',
        nodeId: manualRoots[0]?.id ?? whenRoots[0]?.id,
        message: '自动化规则必须以「当满足条件」作为入口',
        suggestion: '请添加触发入口并移除手动场景入口',
      });
    } else {
      for (const wr of whenRoots) {
        if (!child(wr, 'IF') || !wr.next?.block) {
          push({
            code: 'E_EMPTY_AUTOMATION',
            severity: 'error',
            nodeId: wr.id,
            message: '每条触发流程都需要填写条件和至少一个动作',
            suggestion: !child(wr, 'IF') ? '请为「当」补全触发条件' : '请在触发入口下方添加至少一个动作',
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
          message: `调用了未定义的子流程或函数「${target || '未命名'}」`,
          suggestion: '请先定义同名子流程/函数，或移除该调用节点',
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
          message: `子流程/函数存在循环递归调用：「${name}」→「${next}」`,
          suggestion: '请打破子流程之间的循环调用，避免运行时栈溢出',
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
          message: `引用的场景「${targetId || '未选择'}」不存在`,
          suggestion: '请重新选择一个已创建的场景',
        });
      } else if (isScene && callsSelfScene(targetId)) {
        push({
          code: 'E_SCENE_CYCLE',
          severity: 'error',
          nodeId: n.id,
          message: '场景不能循环调用自身',
          suggestion: '请移除导致递归的场景调用步骤',
        });
      }
      continue;
    }

    // Room & member references (`presence` also accepts virtual scopes 'corridor' and 'any')
    if (['set_room_policy', 'room_state', 'presence'].includes(n.type)) {
      const rid = String(f.ROOM ?? '');
      const validVirtual = n.type === 'presence' && ['corridor', 'any'].includes(rid);
      if (!validVirtual && !roomsById.has(rid)) {
        push({
          code: 'E_MISSING_ROOM',
          severity: 'error',
          nodeId: n.id,
          message: '引用的房间已不存在',
          suggestion: '请重新选择一个有效房间',
        });
      }
    }
    if (['member_state', 'member_pref', 'person_event'].includes(n.type)) {
      if (!membersById.has(String(f.MEMBER ?? ''))) {
        push({
          code: 'W_MISSING_MEMBER',
          severity: 'warning',
          nodeId: n.id,
          message: '引用的家庭成员已不存在',
          suggestion: '请重新选择家庭成员，以免条件永远为假',
        });
      }
    }

    // Layer-1 device contract checks
    if (n.type === 'read_device') {
      const checks = validateDeviceRead(home, itemsById.get(String(f.ID ?? '')), String(f.CAP ?? ''));
      for (const c of checks) push({ code: c.code, severity: c.severity, nodeId: n.id, message: c.message, suggestion: c.suggestion });
    } else if (n.type === 'set_device') {
      const item = itemsById.get(String(f.ID ?? ''));
      const lit = readLiteral(child(n, 'VALUE'));
      const checks = validateDeviceWrite(home, item, String(f.CAP ?? ''), lit.ok ? lit.value : undefined, lit.ok);
      for (const c of checks) push({ code: c.code, severity: c.severity, nodeId: n.id, message: c.message, suggestion: c.suggestion });
      if (item && lit.ok && !isScene) {
        const room = room_for_item(m.plan, item);
        if (room?.sleep) {
          if (f.CAP === 'power' && lit.value === true && ['lamp', 'switch'].includes(item.type)) {
            push({
              code: 'W_DND_CONFLICT',
              severity: 'warning',
              nodeId: n.id,
              message: `「${room.name}」当前处于睡眠免打扰，开灯动作将被运行时守卫拦截`,
              suggestion: '若希望睡眠时仍可点亮，请改用低亮度夜灯策略或先退出免打扰',
            });
          } else if (f.CAP === 'position' && Number(lit.value) > Number(item.position ?? 0) && item.type === 'curtain') {
            push({
              code: 'W_DND_CONFLICT',
              severity: 'warning',
              nodeId: n.id,
              message: `「${room.name}」当前处于睡眠免打扰，拉窗帘动作将被运行时守卫拦截`,
              suggestion: '请确认是否需要配合「夜间」或「无人睡眠」条件使用',
            });
          }
        }
      }
    } else if (n.type === 'device_multi') {
      const item = itemsById.get(String(f.ID ?? ''));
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
    } else if (n.type === 'set_group') {
      const cap = String(f.CAP ?? '');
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
          if (lit.ok) {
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
          message: '除法运算的除数为 0，运行时将会崩溃',
          suggestion: '请将除数修改为非零值',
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
            message: '条件循环的终止条件恒不满足，将导致死循环',
            suggestion: '请改用会随状态变化的变量/传感条件，或改用「重复执行」',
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
          message: `区间下界（${lo.value}）大于上界（${hi.value}）`,
          suggestion: '请确保最小值不大于最大值',
        });
      }
    } else if (n.type === 'wait') {
      const sec = readLiteral(child(n, 'SECONDS'));
      if (sec.ok && (typeof sec.value !== 'number' || sec.value < 0 || sec.value > 86400)) {
        push({
          code: 'E_VALUE_OUT_OF_RANGE',
          severity: 'error',
          nodeId: n.id,
          message: '等待时间超出允许范围（0 ~ 86400 秒）',
          suggestion: '请填写真实合理的等待秒数',
        });
      }
    } else if (n.type === 'controls_if') {
      if (!child(n, 'DO0')) {
        push({
          code: 'W_EMPTY_BRANCH',
          severity: 'warning',
          nodeId: n.id,
          message: '「如果」分支内容为空，命中条件时不会执行任何操作',
          suggestion: '请在该分支内添加动作，或移除此判断节点',
        });
      }
      const pred = summarizeAndTerms(flattenAnd(child(n, 'IF0')), roomsById);
      if (pred.hasContradiction) {
        push({ ...pred.hasContradiction, severity: 'warning', nodeId: n.id });
      }
    } else if (n.type === 'when') {
      const ifNode = child(n, 'IF');
      const litIf = readLiteral(ifNode);
      if (litIf.ok && litIf.value === false) {
        push({
          code: 'W_DEAD_TRIGGER',
          severity: 'warning',
          nodeId: n.id,
          message: '触发条件恒为假，此规则永远不会被自动触发',
          suggestion: '请替换为真实的传感、时间或状态条件',
        });
      } else if (ifNode) {
        const pred = summarizeAndTerms(flattenAnd(ifNode), roomsById);
        if (pred.hasContradiction) {
          push({ ...pred.hasContradiction, severity: 'warning', nodeId: n.id });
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
      message: '已启用「触发瞬间接管」，将覆盖成员的手动调节',
      suggestion: '除非确有强制需求，建议默认保持「礼让手动」',
    });
  }

  // ── Pass 4: Cross-Rule Conflict & Oscillation Detection ──────────────────
  if (!isScene) {
    const mySig = extractRuleSig(home, m, opts.id, opts.name || '当前规则', opts.workspace, roomsById);
    const others = home.repo
      .read_automations(key)
      .filter((r) => r.enabled && r.id !== opts.id);

    const emittedPairs = new Set<string>();
    for (const other of others) {
      let otherWs: Row;
      try {
        otherWs = other.program ?? fromRecord('automations', other);
      } catch {
        continue;
      }
      const otherSig = extractRuleSig(home, m, other.id, other.name || other.id, otherWs, roomsById);
      for (const b1 of mySig.branches) {
        for (const b2 of otherSig.branches) {
          // Find shared device+cap writing conflicting literal values
          let conflict: { deviceName: string; cap: string; v1: any; v2: any; nodeId?: string } | null = null;
          for (const w1 of b1.writes) {
            for (const w2 of b2.writes) {
              if (w1.cap !== w2.cap || w1.value === w2.value) continue;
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
                    message: `与已启用规则「${other.name}」在 ${mLabel} ${ovText} 区间重叠，同时对「${conflict.deviceName}」写入冲突状态，可能导致设备反复启停震荡`,
                    suggestion: `建议拉开迟滞区间（例如保持两规则阈值不重叠），或停用其中一条规则`,
                  });
                }
              }
            }
            continue;
          }

          // Case B: Direct Trigger Conflict on same occupancy / time / member_event
          let sameTrigger = false;
          if (b1.triggerKind === 'time' && b2.triggerKind === 'time' && b1.pred.atTime === b2.pred.atTime) {
            sameTrigger = true;
          } else if (
            b1.triggerKind === 'member_event' &&
            b2.triggerKind === 'member_event' &&
            b1.pred.memberEvent === b2.pred.memberEvent
          ) {
            sameTrigger = true;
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
                code: 'W_RULE_CONFLICT',
                severity: 'warning',
                nodeId: conflict.nodeId,
                relatedRuleId: other.id,
                relatedRuleName: other.name,
                message: `与已启用规则「${other.name}」触发条件相同，但对「${conflict.deviceName}」写入相反值，将发生执行竞争`,
                suggestion: '建议合并到同一条规则中，或补充互斥的限定条件（如白天/夜间）',
              });
            }
          }
        }
      }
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
        message: `沙盒场景「${err.scenarioName}」运行崩溃：${err.message}`,
        suggestion: '请修复标红节点的输入表达式或参数后重试',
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
        message: `传感器离线故障演练未捕获异常：${err.message}`,
        suggestion: '建议先判断传感器「在线状态 = 开启」再读取其数值',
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
