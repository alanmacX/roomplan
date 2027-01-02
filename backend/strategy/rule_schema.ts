import { ruleInput } from '../../shared/contracts.ts';
import {
  type Row,
  type Home,
  Problem,
  token,
  good_id,
  good_name,
  isRow,
  size,
  hasValue,
  contains,
  sequence,
  numeric,
  integer,
} from '../domain.ts';
import { check_edit_permission } from '../control/projection.ts';
import { get_types, supports_actions } from '../control/catalog.ts';
import RULE_SCHEMA from '../../shared/rules.json' with { type: 'json' };
export function operators(metric: any): any {
  return RULE_SCHEMA[metric === 'weather' ? 'weather_ops' : 'numeric_ops'];
}

export function finiteNumber(value: any): any {
  if (typeof value === 'boolean') {
    throw new TypeError();
  }
  const n = numeric(value);
  if (!Number.isFinite(n)) {
    throw new TypeError();
  }
  return n;
}

export function _forget_trigger(home: Home, key: any, rule_id: any = null): any {
  // A replaced rule must not inherit time or presence edges from its predecessor.
  const model = home.repo.read_model(key);
  let changed: any = false;
  for (let name of ['rule_edges', 'rule_fired']) {
    const cache = model[name] ?? {};
    for (let entry of sequence(cache)) {
      if (rule_id == null || entry.split(':')[0] === rule_id) {
        delete cache[entry];
        changed = true;
      }
    }
  }
  if (hasValue(changed)) {
    home.repo.write_model(key, model);
  }
}

export function _validate_target(home: Home, key: any, rule: Row): any {
  const kind = rule.action_type;
  if (
    ['scene_id', 'device_id', 'target_role'].some((k) => rule[k] != null && !(typeof rule[k] === 'string'))
  ) {
    throw new Problem('自动化动作项数量不合法。');
  }
  if (hasValue(rule.else_actions) && !hasValue(rule.conditions)) {
    throw new Problem('自动化 ELSE 动作项数量不合法。');
  }
  if (kind === 'scene') {
    if (hasValue(rule.actions) || hasValue(rule.else_actions)) {
      throw new Problem('自动化 ELSE 动作项数量不合法。');
    }
    if (!contains(home.repo.read_scenes(key), rule.scene_id)) {
      throw new Problem('找不到要删除的场景。');
    }
    return null;
  }

  const catalog = get_types(home);
  const plan = home.repo.read_model(key).plan;

  let specs: any;
  if (kind === 'device') {
    specs = plan.items.filter((it) => it.id === rule.device_id).map((it) => catalog[it.type] ?? {});
  } else {
    const scopes = [...RULE_SCHEMA.scopes, ...plan.rooms.map((room) => 'room:' + room.id)];
    if (!contains(scopes, rule.scope)) {
      throw new Problem(`不支持的批量范围：${rule.scope}`);
    }
    specs = Object.values<any>(catalog).filter((spec) =>
      contains(spec.automation_roles ?? [], rule.target_role),
    );
  }
  for (let actions of [rule.actions, rule.else_actions]) {
    if (
      !Array.isArray(actions) ||
      actions.some((a) => !isRow(a) || !(typeof a.capability === 'string') || !contains(a, 'value'))
    ) {
      throw new Problem('自动化动作项数量不合法。');
    }
    const values: any = Object.fromEntries(actions.map((a) => [a.capability, a.value]));
    if (
      size(values) !== size(actions) ||
      (hasValue(values) && !specs.some((spec) => hasValue(supports_actions(home, spec, values))))
    ) {
      throw new Problem('自动化动作项数量不合法。');
    }
  }
  if (!hasValue(rule.actions)) {
    throw new Problem('自动化动作项数量不合法。');
  }
}

export function upsert_automation(home: Home, key: string, body: Row, role: string): Row {
  check_edit_permission(home, role);
  if (body.trigger?.kind === 'program') {
    const rule = home.repo.read_automations(key).find((r) => r.id === body.id && r.program);
    if (!rule) throw new Problem('找不到流程');
    rule.enabled = body.enabled === true;
    home.repo.save_automation(key, rule.id, rule);
    if (rule.enabled) {
      const updated = home.repo.db
        .prepare("UPDATE studio SET state=json_set(state,'$.active',json('true')) WHERE plan=?")
        .run(key);
      if (!updated.changes) {
        home.repo.db
          .prepare('INSERT OR IGNORE INTO studio(plan, state) VALUES (?, ?)')
          .run(
            key,
            JSON.stringify({
              devices: {},
              threshold: 2500,
              daily_budget: 15,
              hours: 4,
              workspace: {},
              version: 0,
              vars: {},
              sharedVars: {},
              edges: {},
              jobs: [],
              trace: [],
              serial: 0,
              active: true,
            }),
          );
      }
    }
    return rule;
  }
  if (!ruleInput.safeParse(body).success) throw new Problem('自动化动作项数量不合法。');
  const rid = String(body.id || `auto_${token(6)}`).trim();
  const name = String(body.name || '').trim();
  if (!good_id(rid) || !good_name(name)) {
    throw new Problem('请输入合法的自动化规则名称。');
  }
  const existing = home.repo.read_automations(key).find((r) => r.id === rid) ?? {};
  const trig = isRow(body.trigger) ? body.trigger : (existing.trigger ?? {});
  const t_kind = String(trig.kind ?? 'metric');
  if (!contains(RULE_SCHEMA.triggers, t_kind)) {
    throw new Problem(`不支持的触发类型：${t_kind}`);
  }
  const rooms = new Set<any>(home.repo.read_model(key).plan.rooms.map((room) => room.id));
  const occupancy_rooms = new Set<any>([...rooms, ...new Set<any>(['any', 'corridor'])]);
  const clean_trig: Row = { kind: t_kind };
  if (t_kind === 'metric') {
    const metric = String(trig.metric ?? 'pm25');
    if (!contains(RULE_SCHEMA.metrics, metric)) {
      throw new Problem(`不支持的触发指标：${metric}`);
    }
    const op = String(trig.op ?? (metric !== 'weather' ? '>=' : 'contains'));
    if (!contains(operators(metric), op)) {
      throw new Problem(`不支持的比较方式：${op}`);
    }
    let val: any = trig.value ?? (metric === 'pm25' ? 75 : '雨');
    if (metric !== 'weather') {
      try {
        val = finiteNumber(val);
        if (Number.isInteger(val)) {
          val = integer(val);
        }
      } catch (error) {
        throw new Problem('触发阈值必须为数字。');
      }
    } else {
      val = String(val).trim() || '雨';
    }
    Object.assign(clean_trig, { metric: metric, op: op, value: val });
  } else if (t_kind === 'time') {
    let hr: any;
    try {
      hr = finiteNumber(trig.hour ?? 18.5);
    } catch (error) {
      throw new Problem('定时触发时间无效。');
    }
    if (!(0.0 <= hr && hr < 24.0)) {
      throw new Problem('定时触发小时需在 0–24 之间。');
    }
    clean_trig.hour = hr;
  } else if (t_kind === 'member_event') {
    const ev = String(trig.event ?? 'arrive');
    if (!contains(RULE_SCHEMA.events, ev)) {
      throw new Problem(`不支持的成员事件：${ev}`);
    }
    clean_trig.event = ev;
  } else {
    const t_room = String(trig.room ?? 'corridor');
    const t_state = String(trig.state ?? 'occupied');
    if (!contains(occupancy_rooms, t_room) || !contains(RULE_SCHEMA.presence, t_state)) {
      throw new Problem(`不支持的人体状态：${t_state}`);
    }
    Object.assign(clean_trig, { room: t_room, state: t_state });
  }
  const raw_conds = body.conditions ?? existing.conditions ?? [];
  if (!Array.isArray(raw_conds) || size(raw_conds) > RULE_SCHEMA.max_conditions) {
    throw new Problem('前提条件最多 5 项。');
  }
  const conds: any[] = [];
  for (let c of raw_conds) {
    if (!isRow(c)) {
      throw new Problem('前提条件最多 5 项。');
    }
    const ck = String(c.kind ?? '');
    if (!contains(RULE_SCHEMA.conditions, ck)) {
      throw new Problem(`不支持的前提条件：${ck}`);
    }
    if (ck === 'metric') {
      const cm = String(c.metric ?? 'indoor');
      if (!contains(RULE_SCHEMA.metrics, cm)) {
        throw new Problem(`不支持的前提条件指标：${cm}`);
      }
      const cop = String(c.op ?? (cm !== 'weather' ? '>=' : 'contains'));
      if (!contains(operators(cm), cop)) {
        throw new Problem(`不支持的前提条件比较符：${cop}`);
      }
      let cval: any = c.value ?? (cm !== 'weather' ? 28 : '雨');
      if (cm !== 'weather') {
        try {
          cval = finiteNumber(cval);
          if (Number.isInteger(cval)) {
            cval = integer(cval);
          }
        } catch (error) {
          throw new Problem('前提条件阈值必须为数字。');
        }
      } else {
        cval = String(cval).trim() || '雨';
      }
      conds.push({ kind: 'metric', metric: cm, op: cop, value: cval });
    } else if (ck === 'room_occupancy') {
      const crm = String(c.room ?? 'corridor');
      const cst = String(c.state ?? 'occupied');
      if (!contains(occupancy_rooms, crm) || !contains(RULE_SCHEMA.presence, cst)) {
        throw new Problem(`不支持的房间状态条件：${cst}`);
      }
      conds.push({ kind: 'room_occupancy', room: crm, state: cst });
    } else {
      if (ck === 'time_window' && !contains(RULE_SCHEMA.windows, c.value)) {
        throw new Problem(`不支持的前提条件：${ck}`);
      }
      if (['mode', 'mode_not'].includes(ck) && !contains(RULE_SCHEMA.modes, c.value)) {
        throw new Problem(`不支持的前提条件：${ck}`);
      }
      conds.push({ kind: ck, value: c.value });
    }
  }
  const cond_logic = String(body.condition_logic ?? existing.condition_logic ?? 'all');
  if (!contains(RULE_SCHEMA.logic, cond_logic)) {
    throw new Problem(`不支持的条件组合逻辑：${cond_logic}`);
  }
  const action_type = String(body.action_type ?? existing.action_type ?? 'cluster_role');
  if (!contains(RULE_SCHEMA.targets, action_type)) {
    throw new Problem(`不支持的动作类型：${action_type}`);
  }
  const scope = String(body.scope || existing.scope || 'whole_home');
  const actions = body.actions ?? existing.actions ?? [];
  if (!Array.isArray(actions) || size(actions) > RULE_SCHEMA.max_actions) {
    throw new Problem('自动化动作项数量不合法。');
  }
  let else_actions: any = body.else_actions ?? existing.else_actions ?? [];
  if (else_actions == null) {
    else_actions = [];
  }
  if (!Array.isArray(else_actions) || size(else_actions) > RULE_SCHEMA.max_actions) {
    throw new Problem('自动化 ELSE 动作项数量不合法。');
  }
  const spec: Row = {
    id: rid,
    name: name,
    builtin: hasValue(existing.builtin ?? false),
    enabled: hasValue(body.enabled ?? existing.enabled ?? true),
    trigger: clean_trig,
    condition_logic: cond_logic,
    conditions: conds,
    action_type: action_type,
    target_role: Object.hasOwn(body, 'target_role') ? body.target_role : (existing.target_role ?? null),
    scope: scope,
    device_id: Object.hasOwn(body, 'device_id') ? body.device_id : (existing.device_id ?? null),
    scene_id: Object.hasOwn(body, 'scene_id') ? body.scene_id : (existing.scene_id ?? null),
    actions: actions,
    else_actions: else_actions,
  };
  const manual_policy =
    body.manual_policy === 'takeover'
      ? 'takeover'
      : body.manual_policy === 'yield'
        ? 'yield'
        : existing.manual_policy;
  if (manual_policy === 'takeover' || Object.hasOwn(existing, 'manual_policy')) {
    spec.manual_policy = manual_policy ?? 'yield';
  }
  _validate_target(home, key, spec);
  if (
    existing.id &&
    (JSON.stringify(existing.trigger) !== JSON.stringify(clean_trig) || existing.enabled !== spec.enabled)
  ) {
    _forget_trigger(home, key, rid);
  }
  home.repo.save_automation(key, rid, spec);
  home.repo.record_event(key, null, 'ok', `已保存自动化规则「${spec.name}」`, undefined, 'strategy');
  return spec;
}

export function delete_automation(home: Home, key: string, rule_id: string, role: string): void {
  check_edit_permission(home, role);
  const existing = home.repo.read_automations(key).find((r) => r.id === rule_id) ?? null;
  if (!existing) {
    throw new Problem('找不到要删除的自动化规则。', 404);
  }
  _forget_trigger(home, key, rule_id);
  home.repo.delete_automation(key, rule_id);
  home.repo.record_event(key, null, 'ok', `已删除规则「${existing.name}」`, undefined, 'strategy');
}

export function reset_automations(home: Home, key: string, role: string): Array<Row> {
  check_edit_permission(home, role);
  _forget_trigger(home, key);
  const rules = home.repo.reset_automations(key);
  home.repo.record_event(key, null, 'ok', '自动化规则已恢复默认', undefined, 'strategy');
  return rules;
}
