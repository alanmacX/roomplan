import { labels as flowLabels } from '../studio/flow.ts';

export function createAutomationEditor({ ctx, state, esc, stage, render, getItems, getRooms, scopeLabel }) {
  const metrics = {
    pm25: ['室外 PM2.5', ''],
    humidity: ['室内湿度', '%'],
    indoor: ['室内温度', '°C'],
    outdoor: ['室外温度', '°C'],
    lux: ['环境照度', ' lx'],
    weather: ['天气', ''],
  };
  const roleNames = {
    all: '所有可开关设备',
    lighting: '灯光',
    hvac: '空调',
    shade: '窗帘',
    air_purifier: '空气净化器',
    dehumidifier: '除湿机',
    humidifier: '加湿器',
    floor_heat: '地暖',
  };
  const operators = { '>=': '≥', '<=': '≤', contains: '包含' };
  const rules = () => ctx.getSnapshot()?.automations || [];
  const sceneList = () => ctx.getSnapshot()?.scenes || {};

  const occupancyRooms = () => [
    ['corridor', '玄关与走廊'],
    ['any', '任意房间'],
    ...getRooms()
      .filter((room) => !['corridor', 'any'].includes(room.id))
      .map((room) => [room.id, room.name]),
  ];
  const modeNames = { sleep: '睡眠', home: '回家', normal: '日常', arriving: '快到家', away: '离家' };
  const timeWindows = { night: '夜间 22:00–06:00', day: '白天 07:00–19:00' };

  function formatRuleHour(hour) {
    if (hour == null || !Number.isFinite(Number(hour))) return '';
    const minutes = Math.min(1439, Math.max(0, Math.round(Number(hour) * 60)));
    return [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, '0')).join(':');
  }

  const memberEventNames = {
    arriving: '快到家时',
    arrive: '回到家时',
    leave: '出门离家时',
    sleep: '准备入睡时',
    wake: '早上起床时',
  };

  function summarizeExpr(node: any): string {
    if (!node) return '';
    const f = node.fields ?? {};
    const c = (k: string) => node.inputs?.[k]?.block ?? node.inputs?.[k]?.shadow;
    const devName = (id: string) => getItems().find((d) => d.id === id)?.name || id;
    const rmName = (id: string) => Object.fromEntries(occupancyRooms())[id] || id;
    const opMap = { EQ: '=', NEQ: '≠', LT: '<', LTE: '≤', GT: '>', GTE: '≥', AND: '且', OR: '或' };
    switch (node.type) {
      case 'climate':
        return metrics[f.KEY]?.[0] || f.KEY;
      case 'room_env': {
        const kMap: Record<string, string> = { temp: '温度', humidity: '湿度', lux: '照度', co2: 'CO₂' };
        return `${rmName(f.ROOM)}${kMap[f.KEY] || f.KEY}`;
      }
      case 'count_devices':
        return `${scopeLabel(f.SCOPE)}${roleNames[f.ROLE] || ''}开启数`;
      case 'member_in_room':
        return `${!f.WHO || f.WHO === 'any' ? '任意成员' : f.WHO}在${rmName(f.ROOM)}`;
      case 'presence':
        return `${rmName(f.ROOM)}有人`;
      case 'family_state':
        return (
          {
            someone_home: '有人在家',
            all_away: '全员离家',
            anyone_sleeping: '有人睡眠',
            nobody_sleeping: '无人睡眠',
            day: '白天',
            night: '夜间',
          }[f.KEY] || f.KEY
        );
      case 'sun_event':
        return `${f.EVENT === 'sunrise' ? '日出' : '日落'}${f.OFFSET ? (f.OFFSET > 0 ? '+' : '') + f.OFFSET + '分' : ''}`;
      case 'weekday':
        return (
          {
            weekdays: '工作日',
            weekend: '周末',
            mon: '周一',
            tue: '周二',
            wed: '周三',
            thu: '周四',
            fri: '周五',
            sat: '周六',
            sun: '周日',
          }[f.DAY] || f.DAY
        );
      case 'window':
        return `${f.FROM}–${f.TO}`;
      case 'at_time':
        return `${formatRuleHour(f.HOUR)}`;
      case 'held':
        return `${summarizeExpr(c('IF'))} 持续 ${f.SECONDS}s`;
      case 'room_state':
        return `${rmName(f.ROOM)}${{ occupied: '有人', sleep: '免打扰', private: '隐私', manual_override: '手动接管' }[f.KEY] || f.KEY}`;
      case 'read_device': {
        const capLabels: Record<string, string> = {
          power: '开关', level: '亮度', target: '温度', mode: '模式', position: '开合',
          occupied: '有人', temperature: '温度', humidity: '湿度', lux: '照度', online: '在线',
          distance_m: '距家距离', moving_toward_home: '回家途中', zone: '分区',
          open: '开闭', in_bed: '在床', sleep_stage: '睡眠阶段', last_action: '按键',
          leak: '漏水', smoke_alarm: '烟雾告警', gas_ppm: '燃气', co2_ppm: 'CO₂', pm25: 'PM2.5', voc: 'TVOC',
          last_unlock_method: '开锁方式', door_open: '门扇', tamper: '防撬',
        };
        return `${devName(f.ID)} ${capLabels[f.CAP] || f.CAP}`;
      }
      case 'geofence_distance': {
        const who = f.WHO === 'all' ? '全员' : f.WHO === 'any' ? '任意成员' : f.WHO;
        const dir = f.DIR === 'approaching' ? '回家途中' : f.DIR === 'leaving' ? '离家途中' : '';
        return `${who}距家 ${f.OP === 'GTE' ? '≥' : '≤'} ${f.METERS}m${dir ? ' ' + dir : ''}`;
      }
      case 'lock_unlock': {
        const who = !f.WHO || f.WHO === 'any' ? '任意成员' : f.WHO;
        const method = !f.METHOD || f.METHOD === 'any' ? '任意方式' : f.METHOD;
        return `${who}通过${method}开门`;
      }
      case 'button_press': {
        const btn = !f.ID || f.ID === 'any' ? '任意无线开关' : devName(f.ID);
        return `${btn}${f.ACTION || '单击'}`;
      }
      case 'sleep_detect': {
        const who = f.WHO === 'all' ? '全员' : f.WHO === 'any' ? '任意成员' : f.WHO;
        const stMap = { in_bed: '在床', asleep: '已入睡', deep_sleep: '深睡', out_of_bed: '离床清醒' };
        return `${who}${stMap[f.STATE] || f.STATE}`;
      }
      case 'member_event':
        return `任意成员${memberEventNames[f.EVENT] || f.EVENT}`;
      case 'person_event':
        return `${f.MEMBER || '成员'}${memberEventNames[f.EVENT] || f.EVENT}`;
      case 'member_state':
        return `${f.MEMBER || '成员'}${{ home: '在家', away: '离家', sleep: '睡眠', awake: '清醒' }[f.STATE] || f.STATE}`;
      case 'meter': {
        const kMap = { watts: '功率', kwh: '今日电量', budget_pct: '预算占用', battery: '电量' };
        return `${f.ID === '*' ? '全屋' : devName(f.ID)}${kMap[f.KEY] || f.KEY}`;
      }
      case 'energy_state':
        return (
          {
            over_threshold: '功率超上限',
            over_budget: '用电超预算',
            has_waste: '有闲置设备',
            any_low_battery: '有设备低电量',
          }[f.KEY] || f.KEY
        );
      case 'changed':
        return `${summarizeExpr(c('VALUE'))}变化`;
      case 'changed_to':
        return `${summarizeExpr(c('A'))}变为${summarizeExpr(c('B'))}`;
      case 'logic_negate':
        return `非(${summarizeExpr(c('BOOL'))})`;
      case 'logic_operation':
      case 'logic_compare':
        return `${summarizeExpr(c('A'))} ${opMap[f.OP] || f.OP} ${summarizeExpr(c('B'))}`;
      case 'between':
        return `${summarizeExpr(c('VALUE'))}∈[${summarizeExpr(c('MIN'))},${summarizeExpr(c('MAX'))}]`;
      case 'contains':
        return `${summarizeExpr(c('A'))}包含${summarizeExpr(c('B'))}`;
      case 'math_number':
        return String(f.NUM);
      case 'logic_boolean':
        return f.BOOL === 'TRUE' || f.BOOL === true ? '开' : '关';
      case 'text':
        return String(f.TEXT);
      default:
        return flowLabels[node.type] || node.type;
    }
  }

  function summarizeSteps(head: any): string[] {
    const out: string[] = [];
    const devName = (id: string) => getItems().find((d) => d.id === id)?.name || id;
    for (let cur = head; cur && out.length < 3; cur = cur.next?.block) {
      if (cur.disabledReasons?.length) continue;
      const f = cur.fields ?? {};
      if (cur.type === 'device_multi') out.push(`控制${devName(f.ID)}`);
      else if (cur.type === 'set_device') {
        const verb = f.OP === 'inc' ? '调高' : f.OP === 'dec' ? '调低' : '设置';
        out.push(`${verb}${devName(f.ID)}`);
      } else if (cur.type === 'toggle_device') out.push(`切换${devName(f.ID)}`);
      else if (cur.type === 'step_device') out.push(`调整${devName(f.ID)}`);
      else if (cur.type === 'set_group') {
        const verb = f.OP === 'inc' ? '调高' : f.OP === 'dec' ? '调低' : '';
        out.push(`${verb}${scopeLabel(f.SCOPE)}${roleNames[f.ROLE] || ''}`);
      } else if (cur.type === 'toggle_group') out.push(`切换${scopeLabel(f.SCOPE)}${roleNames[f.ROLE] || ''}`);
      else if (cur.type === 'cooldown') out.push(`冷却${f.SECONDS || 0}s`);
      else if (cur.type === 'scene') out.push(`执行「${sceneList()[f.ID]?.name || f.ID}」`);
      else if (cur.type === 'set_security')
        out.push(`安防→${{ disarmed: '撤防', armed: '离家', night: '夜间' }[f.STATE] || f.STATE}`);
      else if (cur.type === 'set_room_policy') out.push('调整房间策略');
      else if (cur.type === 'wait') out.push('延时等待');
      else if (cur.type === 'controls_if') out.push('条件分支');
      else if (cur.type === 'notify') out.push('发送提醒');
      else out.push(flowLabels[cur.type] || cur.type);
    }
    if (out.length === 3) out.push('…');
    return out;
  }

  function roles() {
    const names = new Map();
    for (const spec of Object.values<{
      name: string;
      automation_roles?: string[];
      caps?: Record<string, any>;
    }>(ctx.getTypes())) {
      if (!Object.keys(spec.caps || {}).length) continue;
      for (const role of spec.automation_roles || [])
        if (!names.has(role)) names.set(role, roleNames[role] || spec.name);
    }
    return [...names];
  }

  function describeRule(rule) {
    if (rule.program) {
      const whens = (rule.program.blocks?.blocks ?? []).filter((n) => n.type === 'when');
      if (!whens.length) return '自定义自动化流程';
      const first = whens[0];
      const cond = summarizeExpr(first.inputs?.IF?.block);
      const steps = summarizeSteps(first.next?.block);
      const multi = whens.length > 1 ? `（共 ${whens.length} 条触发流）` : '';
      return `当 ${cond || '条件满足'} → ${steps.join('、') || '执行动作'}${multi}`;
    }
    const {
      kind = 'metric',
      metric,
      op,
      value,
      room,
      state: presence,
      hour,
      event: memberEv,
    } = rule.trigger || {};
    const [label, unit] = metrics[metric] || ['环境变化', ''];
    const roomName = Object.fromEntries(occupancyRooms())[room] || '原有房间';
    const trigger =
      kind === 'time'
        ? `每天 ${formatRuleHour(hour)}`
        : kind === 'occupancy'
          ? `当 ${roomName} ${presence === 'vacant' ? '无人' : '有人'}`
          : kind === 'member_event'
            ? `当成员${memberEventNames[memberEv] || memberEv || '触发状态'}`
            : `当 ${label} ${operators[op] || ''} ${value ?? ''}${unit}`;
    const conditions = (rule.conditions || []).flatMap((cond) => {
      const { kind: ck, value: cv } = cond;
      if ((ck === 'mode' || ck === 'mode_not') && modeNames[cv]) {
        return [`仅${ck === 'mode' ? '在' : '非'}「${modeNames[cv]}」模式`];
      }
      if (ck === 'time_window' && timeWindows[cv]) return [`仅${timeWindows[cv]}`];
      if (ck === 'someone_home') return ['仅在家中有人时'];
      if (ck === 'all_away') return ['仅在全员都离家时'];
      if (ck === 'anyone_sleeping') return ['仅在有人休息时'];
      if (ck === 'nobody_sleeping') return ['仅在全员清醒时'];
      if (ck === 'metric') {
        const [ml, mu] = metrics[cond.metric] || [cond.metric, ''];
        return [`且 ${ml} ${operators[cond.op] || ''} ${cond.value ?? ''}${mu}`];
      }
      if (ck === 'room_occupancy') {
        const cr = Object.fromEntries(occupancyRooms())[cond.room] || cond.room;
        return [`且 ${cr}${cond.state === 'vacant' ? '无人' : '有人'}`];
      }
      return [];
    });
    const join = rule.condition_logic === 'any' ? ' ∨ ' : ' ∧ ';
    const lead = conditions.length
      ? trigger + '，' + conditions.map((c) => c.replace(/^且 /, '')).join(join)
      : trigger;
    if (rule.action_type === 'scene' && !rule.scene_id) return lead + '，请选择场景';
    if (rule.action_type === 'scene')
      return `${lead}，执行「${sceneList()[rule.scene_id]?.name || '未找到的场景'}」`;
    const target =
      rule.action_type === 'cluster_role'
        ? rule.scope === 'corridor' && rule.target_role === 'lighting'
          ? '走廊照明'
          : `${scopeLabel(rule.scope || 'whole_home')}的${new Map(roles()).get(rule.target_role) || '设备'}`
        : getItems().find((dev) => dev.id === rule.device_id)?.name;
    const caps = Object.fromEntries((rule.actions || []).map((a) => [a.capability, a.value]));
    const verb = caps.power === true ? '开启' : caps.power === false ? '关闭' : '调整';
    const details = [
      caps.level != null ? `亮度 ${caps.level}%` : '',
      caps.color_temp,
      caps.mode,
      caps.target != null ? `${caps.target}°C` : '',
      caps.position != null ? `开合度 ${caps.position}%` : '',
    ].filter(Boolean);
    for (const [key, value] of Object.entries(caps)) {
      if (['power', 'level', 'mode', 'color_temp', 'target', 'position'].includes(key)) continue;
      details.push(`${key} ${typeof value === 'boolean' ? (value ? '开启' : '关闭') : value}`);
    }
    const yes = `${verb}${target || '设备'}${details.length ? `（${details.join('、')}）` : ''}`;
    if (!rule.else_actions?.length) return `${lead}，${yes}`;
    const no = describeRule({ ...rule, else_actions: [], actions: rule.else_actions });
    return `${lead}，✓ ${yes} / ✕ ${no.slice(lead.length + 1)}`;
  }

  function renderAutomationsTab() {
    const busy = state.ruleBusy ? 'disabled' : '';
    return `
      <div class="mg-head"><h3>自动化</h3><div class="mg-head-links">
        <button type="button" class="mg-act-btn" data-rule-reset ${busy}>恢复默认</button>
        <button type="button" class="mg-pill-btn primary" data-rule-new ${busy}>+ 新建规则</button>
      </div></div>
      <div class="mg-rule-list">${
        rules()
          .map(
            (rule) => `
        <article class="mg-rule-card" data-rule-id="${esc(rule.id)}">
          <div><h4>${esc(rule.name)}</h4>
          <p>${esc(describeRule(rule))}</p></div>
          <div class="mg-head-links"><button type="button" role="switch" class="ui-switch" aria-checked="${Boolean(rule.enabled)}" data-rule-toggle ${busy} aria-label="${rule.enabled ? '停用' : '启用'}规则"></button>
            <button type="button" class="mg-act-btn" data-rule-edit ${busy}>编辑</button>
            <button type="button" class="mg-act-btn danger" data-rule-delete ${busy}>删除</button>
          </div>
        </article>`,
          )
          .join('') || '<p class="mg-empty">还没有自动化规则</p>'
      }</div>`;
  }

  async function updateRules(request, message) {
    if (state.ruleBusy) return;
    state.ruleBusy = true;
    render();
    try {
      const result = await request();
      const snapshot = result?.snapshot || (result?.plan ? result : await ctx.api.get(ctx.getKey()));
      ctx.applySnapshot(snapshot, false);
      ctx.showToast(message);
    } catch (err) {
      ctx.showToast(err.message, true);
    } finally {
      state.ruleBusy = false;
      render();
    }
  }

  stage.addEventListener('click', (e) => {
    if (state.tab !== 'automations' || state.ruleBusy) return;
    const t = e.target;
    const rule = rules().find((r) => r.id === t.closest('[data-rule-id]')?.dataset.ruleId);
    if (t.closest('[data-rule-toggle]') && rule) {
      return updateRules(
        () => ctx.api.upsertAutomation(ctx.getKey(), { ...rule, enabled: !rule.enabled }),
        rule.enabled ? '规则已关闭' : '规则已开启',
      );
    }
    if (t.closest('[data-rule-delete]') && rule) {
      return updateRules(() => ctx.api.deleteAutomation(ctx.getKey(), rule.id), '规则已删除');
    }
    if (t.closest('[data-rule-reset]')) {
      return updateRules(() => ctx.api.resetAutomations(ctx.getKey()), '已恢复默认规则');
    }
  });

  return { renderAutomationsTab };
}
