export function createAssistantCards({ el, esc, getState, selection, roomOfPlanItem,
  renderDevices, repaint, itemOrb, api, applySnapshot, showToast, submitUtterance, openManage }) {
  let traceTimers = [];
  function clearTraceTimers() {
    while (traceTimers.length) clearTimeout(traceTimers.pop());
  }

  function shortStepDetail(detail) {
    const s = String(detail || '').trim();
    if (s.includes('→') && s.length > 17) return s.split('→').pop().trim();
    return s;
  }

  function focusSpatialStep(step) {
    const { localPlan } = getState();
    if (!step || !localPlan) return;
    let did = step.device_id;
    if (!did && step.room_id) {
      const rmItem = localPlan.items.find(it =>
        ['lamp', 'ac', 'curtain', 'switch'].includes(it.type) && roomOfPlanItem(it)?.id === step.room_id
      );
      if (rmItem) did = rmItem.id;
    }
    if (did && localPlan.items.some(x => x.id === did)) {
      selection.active = did;
      renderDevices();
      repaint();
    }
  }

  function renderSiriThinking(quoteText) {
    clearTraceTimers();
    const box = el('replyBubble');
    box.classList.remove('is-harness-running');
    box.classList.add('is-thinking');
    box.innerHTML = `
      <button type="button" class="siri-close" aria-label="关闭">✕</button>
      ${quoteText ? `<div class="siri-quote">“${esc(quoteText)}”</div>` : ''}
      <div class="siri-thinking" aria-label="处理中">
        <span class="siri-wave" aria-hidden="true"><i></i><i></i><i></i></span>
      </div>
    `;
    box.hidden = false;
    box.querySelector('.siri-close').onclick = () => { clearTraceTimers(); box.hidden = true; };
  }

  function renderMiniMarkdown(raw) {
    const inline = s => esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
    const lines = String(raw || '').trim().split(/\r?\n/);
    const out = [];
    let inList = false;
    for (const ln of lines) {
      const t = ln.trim();
      const bullet = t.match(/^(?:[-*•]|\d+\.)\s+(.+)$/);
      if (bullet) {
        if (!inList) { out.push('<ul class="siri-md-list">'); inList = true; }
        out.push(`<li>${inline(bullet[1])}</li>`);
        continue;
      }
      if (inList) { out.push('</ul>'); inList = false; }
      if (!t) continue;
      const head = t.match(/^#{1,4}\s+(.+)$/);
      if (head) out.push(`<div class="siri-md-h">${inline(head[1])}</div>`);
      else out.push(`<div class="siri-md-p">${inline(t)}</div>`);
    }
    if (inList) out.push('</ul>');
    return out.join('');
  }

  const ARC_PATH = 'M 7.74 30.28 A 16 16 0 1 1 32.26 30.28';
  const ARC_LEN = 72.61;
  let dialSeq = 0;

  function arcDotPos(pct) {
    const f = Math.max(0, Math.min(1, Number(pct || 0)));
    const rad = ((140 + f * 260) * Math.PI) / 180;
    return {
      cx: (20 + 16 * Math.cos(rad)).toFixed(1),
      cy: (20 + 16 * Math.sin(rad)).toFixed(1),
    };
  }

  function renderWatchDialSvg({ pct, valueText, label, gradStops = null, stroke = '#38bdf8', active = true, showDot = false }) {
    const f = Math.max(0, Math.min(1, Number(pct || 0)));
    const dashOffset = (ARC_LEN * (1 - f)).toFixed(2);
    const gid = gradStops ? `siriDialG_${++dialSeq}` : '';
    const dot = showDot ? arcDotPos(f) : null;
    const strokeAttr = !active ? 'rgba(148,163,184,0.38)' : (gradStops ? `url(#${gid})` : stroke);
    return `
      <svg viewBox="0 0 40 40" aria-hidden="true">
        ${gradStops ? `<defs><linearGradient id="${gid}" x1="0%" y1="100%" x2="100%" y2="100%">${gradStops.map(([off, col]) => `<stop offset="${off}" stop-color="${col}"/>`).join('')}</linearGradient></defs>` : ''}
        <path class="watch-track" d="${ARC_PATH}"/>
        <path d="${ARC_PATH}" stroke="${strokeAttr}" ${showDot ? '' : `stroke-dasharray="${ARC_LEN}" stroke-dashoffset="${active ? dashOffset : ARC_LEN}"`}/>
        ${dot && active ? `<circle class="watch-dot" cx="${dot.cx}" cy="${dot.cy}" r="2.4"/>` : ''}
      </svg>
      <span class="watch-comp-val">${esc(valueText)}</span>
      <span class="watch-comp-lbl">${esc(label)}</span>`;
  }

  function getDialSpec(item, card) {
    const t = card?.type || item?.type;
    const stateStr = String(card?.state || '');
    const on = typeof card?.on === 'boolean'
      ? card.on
      : (item ? (t === 'curtain' ? Number(item.position || 0) > 3 : Boolean(item.power)) : false);
    const stateDeg = stateStr.match(/(\d+(?:\.\d+)?)\s*°/);
    const statePct = stateStr.match(/(\d+(?:\.\d+)?)\s*%/);
    if (t === 'ac') {
      const m = stateStr.includes('制热') ? '制热' : (stateStr.includes('送风') ? '送风' : (stateStr.includes('制冷') ? '制冷' : (item?.mode || '制冷')));
      const v = Number(stateDeg?.[1] ?? item?.target ?? 24);
      return {
        cap: 'target', value: v, min: 16, max: 30, step: 1, unit: '°', on,
        label: m === '送风' ? '送风' : m,
        gradStops: [['0%', '#38bdf8'], ['50%', '#34d399'], ['100%', '#f97316']],
        showDot: true,
        toggleCap: 'power',
      };
    }
    if (t === 'floor_heat') {
      const v = Number(stateDeg?.[1] ?? item?.heat_temp ?? 22);
      return {
        cap: 'heat_temp', value: v, min: 18, max: 32, step: 1, unit: '°', on,
        label: '地暖',
        gradStops: [['0%', '#fbbf24'], ['100%', '#f97316']],
        showDot: true,
        toggleCap: 'power',
      };
    }
    if (t === 'lamp') {
      const v = Number(statePct?.[1] ?? item?.level ?? 70);
      return {
        cap: 'level', value: v, min: 5, max: 100, step: 10, unit: '%', on,
        label: '亮度', stroke: '#f59e0b', showDot: false, toggleCap: 'power',
      };
    }
    if (t === 'curtain') {
      const v = Number(statePct?.[1] ?? item?.position ?? (on ? 80 : 0));
      return {
        cap: 'position', value: v, min: 0, max: 100, step: 10, unit: '%', on,
        label: '开合', stroke: '#14b8a6', showDot: false, toggleCap: 'position',
      };
    }
    if (t === 'humidifier' || t === 'dehumidifier') {
      const v = Number(statePct?.[1] ?? item?.target_rh ?? 50);
      return {
        cap: 'target_rh', value: v, min: 30, max: 75, step: 5, unit: '%', on,
        label: '湿度', stroke: '#38bdf8', showDot: false, toggleCap: 'power',
      };
    }
    return null;
  }

  function statusGlyphSvg(tone) {
    if (tone === 'ok') {
      return '<svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 7.2l3 3 6-6.2"/></svg>';
    }
    if (tone === 'warn' || tone === 'err') {
      return '<svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="7" r="5.2"/><path d="M7 4.4v3.2M7 9.6h.01"/></svg>';
    }
    return '';
  }

  function renderStatusMeta(tone, text, extras = []) {
    const icon = statusGlyphSvg(tone);
    const parts = [`<span class="siri-nc-status is-${esc(tone)}">${icon}${esc(text)}</span>`];
    extras.filter(Boolean).forEach(x => parts.push(`<span class="siri-nc-extra">${esc(x)}</span>`));
    return `<div class="siri-nc-meta">${parts.join('')}</div>`;
  }

  function renderSiriWidgets(widgets) {
    if (!Array.isArray(widgets) || !widgets.length) return '';
    return widgets.map(w => {
      if (w.kind === 'rule_card') {
        const deleted = w.status_label === '已删除';
        const conds = Array.isArray(w.conditions) ? w.conditions : [];
        const steps = Array.isArray(w.steps) && w.steps.length
          ? w.steps
          : (Array.isArray(w.actions) ? w.actions.map(t => ({ kind: 'act', text: t })) : []);
        const statusTone = deleted ? 'off' : (w.warnings > 0 ? 'warn' : (w.enabled ? 'ok' : 'off'));
        const statusText = w.status_label || (w.enabled ? '已启用' : '已停用');
        const extras = [];
        if (w.warnings > 0) extras.push(`${w.warnings} 警告`);
        if (w.on_exit === 'restore') extras.push('结束恢复');
        const renderStepItem = st => {
          if (st && st.kind === 'branch') {
            const thenList = Array.isArray(st.then) ? st.then : [];
            const elseIfs = Array.isArray(st.else_if) ? st.else_if : [];
            const elseList = Array.isArray(st.else) ? st.else : [];
            return `
              <div class="siri-nc-branch">
                <div class="siri-nc-branch-cond"><span class="siri-nc-branch-kw">如果</span><span>${esc(st.cond || '满足条件')}</span></div>
                ${thenList.length ? `<div class="siri-nc-branch-body">${thenList.map(t => `<div class="siri-nc-branch-line">${esc(t)}</div>`).join('')}</div>` : ''}
                ${elseIfs.map(ei => `
                  <div class="siri-nc-branch-cond is-alt"><span class="siri-nc-branch-kw">否则若</span><span>${esc(ei.cond || '')}</span></div>
                  ${Array.isArray(ei.then) && ei.then.length ? `<div class="siri-nc-branch-body">${ei.then.map(t => `<div class="siri-nc-branch-line">${esc(t)}</div>`).join('')}</div>` : ''}
                `).join('')}
                ${elseList.length ? `
                  <div class="siri-nc-branch-cond is-alt"><span class="siri-nc-branch-kw">否则</span></div>
                  <div class="siri-nc-branch-body">${elseList.map(t => `<div class="siri-nc-branch-line">${esc(t)}</div>`).join('')}</div>` : ''}
              </div>`;
          }
          if (st && st.kind === 'parallel') {
            const aList = Array.isArray(st.a) ? st.a : [];
            const bList = Array.isArray(st.b) ? st.b : [];
            return `
              <div class="siri-nc-branch is-par">
                <div class="siri-nc-branch-cond"><span class="siri-nc-branch-kw">并行</span></div>
                <div class="siri-nc-branch-body">
                  ${aList.map(t => `<div class="siri-nc-branch-line">${esc(t)}</div>`).join('')}
                  ${bList.map(t => `<div class="siri-nc-branch-line">${esc(t)}</div>`).join('')}
                </div>
              </div>`;
          }
          const txt = typeof st === 'string' ? st : (st?.text || '');
          return txt ? `<div class="siri-nc-step"><span class="siri-nc-step-dot" aria-hidden="true"></span><span>${esc(txt)}</span></div>` : '';
        };
        return `
          <div class="siri-nc is-rule">
            <div class="siri-nc-head">
              <strong class="siri-nc-title">${esc(w.name || '自动化规则')}</strong>
              ${renderStatusMeta(statusTone, statusText, extras)}
            </div>
            ${conds.length ? `
              <div class="siri-nc-cond-row">
                <span class="siri-nc-when-lbl">当</span>
                <div class="siri-nc-cond-text">${conds.map(c => esc(c)).join('<span class="siri-nc-cond-and">且</span>')}</div>
              </div>` : ''}
            ${steps.length ? `<div class="siri-nc-steps">${steps.map(renderStepItem).join('')}</div>` : ''}
            ${!deleted && w.rule_id ? `
              <div class="siri-nc-acts">
                <button type="button" class="siri-nc-btn is-primary" data-siri-open-manage="automations" data-siri-target-id="${esc(w.rule_id)}">编辑规则</button>
                <button type="button" class="siri-nc-btn" data-siri-toggle-rule="${esc(w.rule_id)}" data-siri-rule-en="${w.enabled ? '0' : '1'}">${w.enabled ? '停用' : '启用'}</button>
              </div>` : ''}
          </div>`;
      }
      if (w.kind === 'scene_card') {
        const deleted = w.status_label === '已删除';
        return `
          <div class="siri-nc is-scene">
            <div class="siri-nc-head">
              <strong class="siri-nc-title">${esc(w.name || '场景')}</strong>
              ${renderStatusMeta(deleted ? 'off' : 'ok', w.status_label || '场景', [w.action_count ? `${w.action_count} 项动作` : ''])}
            </div>
            ${w.description ? `<div class="siri-nc-sub">${esc(w.description)}</div>` : ''}
            ${!deleted && w.scene_id ? `
              <div class="siri-nc-acts">
                <button type="button" class="siri-nc-btn is-primary" data-siri-run-scene="${esc(w.scene_id)}">立即运行</button>
                <button type="button" class="siri-nc-btn" data-siri-open-manage="scenes" data-siri-target-id="${esc(w.scene_id)}">编辑场景</button>
              </div>` : ''}
          </div>`;
      }
      if (w.kind === 'energy_card') {
        const wVal = Number(w.watts || 0);
        const wMax = Math.max(1, Number(w.threshold || 2500));
        const wPct = Math.min(1, wVal / wMax);
        const kVal = Number(w.kwh || 0);
        const kMax = Math.max(0.1, Number(w.daily_budget || 15));
        const kPct = Math.min(1, kVal / kMax);
        const overAny = Boolean(w.over_threshold || w.over_budget);
        const topDevs = Array.isArray(w.top_devices) ? w.top_devices : [];
        return `
          <div class="siri-nc is-energy">
            <div class="siri-nc-head">
              <strong class="siri-nc-title">全屋用电</strong>
              ${renderStatusMeta(overAny ? 'err' : 'ok', overAny ? '超出上限' : '正常')}
            </div>
            <div class="siri-energy-rings">
              <div class="siri-energy-ring-item">
                <div class="siri-energy-ring-wrap">
                  ${renderWatchDialSvg({
                    pct: wPct,
                    valueText: `${Math.round(wPct * 100)}%`,
                    label: '功率',
                    stroke: w.over_threshold ? '#ef4444' : (wPct >= 0.8 ? '#f59e0b' : '#38bdf8'),
                  })}
                </div>
                <div class="siri-energy-ring-meta">
                  <span>实时功率</span>
                  <strong>${esc(w.watts)} / ${esc(w.threshold)} W</strong>
                </div>
              </div>
              <div class="siri-energy-ring-item">
                <div class="siri-energy-ring-wrap">
                  ${renderWatchDialSvg({
                    pct: kPct,
                    valueText: `${Math.round(kPct * 100)}%`,
                    label: '电量',
                    stroke: w.over_budget ? '#ef4444' : (kPct >= 0.8 ? '#f59e0b' : '#10b981'),
                  })}
                </div>
                <div class="siri-energy-ring-meta">
                  <span>今日用电</span>
                  <strong>${esc(w.kwh)} / ${esc(w.daily_budget)} kWh</strong>
                </div>
              </div>
            </div>
            ${topDevs.length ? `
              <div class="siri-energy-devs">
                ${topDevs.map(d => `<span class="${d.waste ? 'is-waste' : ''}">${esc(d.name)} ${esc(d.watts)}W</span>`).join('')}
              </div>` : ''}
            <div class="siri-nc-acts">
              <button type="button" class="siri-nc-btn is-primary" data-siri-open-manage="energy">打开用电</button>
            </div>
          </div>`;
      }
      if (w.kind === 'diagnose_card') {
        const list = Array.isArray(w.items) ? w.items : [];
        const dTone = w.errors > 0 ? 'err' : (w.warnings > 0 ? 'warn' : 'ok');
        const dText = w.errors > 0 ? `${w.errors} 错误` : (w.warnings > 0 ? `${w.warnings} 提示` : '通过');
        return `
          <div class="siri-nc is-diag">
            <div class="siri-nc-head">
              <strong class="siri-nc-title">${esc(w.title || '诊断结果')}</strong>
              ${renderStatusMeta(dTone, dText)}
            </div>
            ${list.length ? `
              <div class="siri-diag-list">
                ${list.map(it => `<div class="siri-diag-row is-${esc(it.severity || 'warning')}">${esc(it.message)}</div>`).join('')}
              </div>` : ''}
            ${w.target_id ? `
              <div class="siri-nc-acts">
                <button type="button" class="siri-nc-btn is-primary" data-siri-open-manage="${esc(w.target_kind || 'automations')}" data-siri-target-id="${esc(w.target_id)}">前往编辑</button>
              </div>` : ''}
          </div>`;
      }
      if (w.kind === 'setting_card') {
        return `
          <div class="siri-nc is-setting">
            <div class="siri-nc-head">
              <strong class="siri-nc-title">${esc(w.title || '设置已更新')}</strong>
              ${renderStatusMeta('ok', w.status || '已生效', [w.badge || ''])}
            </div>
          </div>`;
      }
      const items = Array.isArray(w.items) ? w.items : [];
      if (!items.length) return '';
      if (w.kind === 'timeline') {
        return `
          <div class="siri-w-box">
            ${w.title ? `<div class="siri-w-head">${esc(w.title)}</div>` : ''}
            <div class="siri-w-timeline">
              ${items.map(it => `
                <div class="siri-w-row">
                  ${it.time ? `<span class="siri-w-time">${esc(it.time)}</span>` : ''}
                  <span class="siri-w-title">${esc(it.title)}</span>
                  ${it.tag ? `<span class="siri-w-tag">${esc(it.tag)}</span>` : ''}
                </div>`).join('')}
            </div>
          </div>`;
      }
      if (w.kind === 'metrics') {
        return `
          <div class="siri-w-box">
            ${w.title ? `<div class="siri-w-head">${esc(w.title)}</div>` : ''}
            <div class="siri-w-metrics">
              ${items.map(it => `
                <div class="siri-w-metric">
                  <span class="siri-w-mlabel">${esc(it.label)}</span>
                  <strong class="siri-w-mval">${esc(it.value)}</strong>
                  ${it.sub ? `<span class="siri-w-msub">${esc(it.sub)}</span>` : ''}
                </div>`).join('')}
            </div>
          </div>`;
      }
      if (w.kind === 'actions') {
        return `
          <div class="siri-options">
            ${items.map(it => `<button type="button" class="siri-opt-pill" data-siri-opt="${esc(it.prompt || it.label)}">${esc(it.label)}</button>`).join('')}
          </div>`;
      }
      return '';
    }).join('');
  }

  function renderSiriCard(quoteText, res) {
    const { localPlan, snapshot, currentKey } = getState();
    clearTraceTimers();
    const box = el('replyBubble');
    box.classList.remove('is-thinking', 'is-harness-running');

    const trace = Array.isArray(res.trace) ? res.trace : [];
    const traceHTML = trace.length ? `
      <div class="siri-trace" id="siriTraceBox">
        <button type="button" class="siri-trace-head" id="siriTraceToggle" aria-expanded="true">
          <span class="siri-trace-head-left">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z"/></svg>
            <span id="siriTraceLabel">处理中 (1/${trace.length})</span>
          </span>
          <svg class="siri-trace-chevron" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
        </button>
        <div class="siri-trace-collapse">
          <div class="siri-trace-list">
            ${trace.map((st, idx) => `
              <div class="siri-step" data-step-idx="${idx}">
                <span class="siri-step-dot is-${esc(st.kind || 'probe')}"></span>
                <span class="siri-step-title">${esc(st.title)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      </div>` : '';

    const itemsMap = new Map((localPlan?.items || []).map(x => [x.id, x]));
    const cardsHTML = (res.cards || []).map(c => {
      const item = itemsMap.get(c.id);
      const spec = getDialSpec(item, c);
      if (spec) {
        const pct = (spec.value - spec.min) / Math.max(1, spec.max - spec.min);
        const valText = spec.on ? `${Math.round(spec.value)}${spec.unit}` : '关';
        const subText = spec.on ? (c.state || `${spec.label} ${Math.round(spec.value)}${spec.unit}`) : '已关闭';
        return `
          <div class="siri-dial-card ${spec.on ? 'is-on' : 'is-off'}" data-siri-dial-id="${esc(c.id)}" data-dial-cap="${esc(spec.cap)}" data-dial-toggle="${esc(spec.toggleCap)}" data-dial-val="${esc(spec.value)}" data-dial-min="${spec.min}" data-dial-max="${spec.max}" data-dial-step="${spec.step}" data-dial-unit="${esc(spec.unit)}" data-dial-on="${spec.on ? '1' : '0'}" data-dial-label="${esc(spec.label)}" data-dial-stroke="${esc(spec.stroke || '')}" data-dial-dot="${spec.showDot ? '1' : '0'}" data-dial-grad="${esc(spec.gradStops ? JSON.stringify(spec.gradStops) : '')}">
            <button type="button" class="siri-dial-btn" data-siri-dial-power aria-label="切换${esc(c.name)}开关">
              ${renderWatchDialSvg({ pct, valueText: valText, label: spec.label, gradStops: spec.gradStops, stroke: spec.stroke, active: spec.on, showDot: spec.showDot })}
            </button>
            <div class="siri-dial-info" data-siri-dev="${esc(c.id)}">
              <span class="siri-dial-name">${esc(c.name)}</span>
              <span class="siri-dial-sub">${esc(subText)}</span>
            </div>
            <div class="siri-dial-stepper">
              <button type="button" class="siri-dial-step" data-siri-dial-delta="-1" aria-label="调低">−</button>
              <button type="button" class="siri-dial-step" data-siri-dial-delta="1" aria-label="调高">+</button>
            </div>
          </div>`;
      }
      const orb = itemOrb({ type: c.type, mode: c.state?.includes('制热') ? '制热' : '制冷' });
      return `
        <div class="siri-platter ${c.on ? 'is-on' : ''}" data-siri-dev="${esc(c.id)}">
          <span class="siri-platter-orb ${orb.cls}">${orb.svg}</span>
          <span class="siri-platter-name">${esc(c.name)}</span>
          <span class="siri-platter-state">${esc(c.state)}</span>
        </div>`;
    }).join('');

    let actionsHTML = '';
    if (res.requires_confirm) {
      const itemsById = new Map((localPlan?.items || []).map(x => [x.id, x]));
      const riskItems = (res.proposed_actions || []).map(a => {
        const it = itemsById.get(a.deviceId);
        const nm = it ? it.name : a.deviceId;
        const desc = a.capability === 'locked' ? (a.value ? '上锁' : '开锁') : `${a.capability} → ${a.value}`;
        return `<li>• <strong>${esc(nm)}</strong>：${esc(desc)}</li>`;
      });
      if (!riskItems.length && Array.isArray(res.trace)) {
        res.trace.filter(s => s.kind === 'guard').forEach(s => {
          riskItems.push(`<li>• <strong>${esc(s.title)}</strong>：${esc(s.detail)}</li>`);
        });
      }
      actionsHTML = `
        <div class="siri-risk-box" id="siriRiskBox">
          <div class="siri-risk-head">
            <span class="siri-risk-badge">安全二次确认</span>
            <span>${esc(res.risk_summary || '确认执行以下高风险操作？')}</span>
          </div>
          ${riskItems.length ? `<ul class="siri-risk-list">${riskItems.join('')}</ul>` : ''}
          <div class="siri-risk-acts">
            <button type="button" class="btn-secondary" data-cf-no style="height:27px;padding:0 11px;font-size:.74rem">暂不执行</button>
            <button type="button" class="btn-primary siri-risk-confirm" data-cf="${esc(res.confirm_token)}" style="height:27px;padding:0 12px;font-size:.74rem">确认执行</button>
          </div>
        </div>`;
    } else if (res.options?.length) {
      actionsHTML = `
        <div class="siri-options">
          ${res.options.map(o => `<button type="button" class="siri-opt-pill" data-siri-opt="${esc(o.text)}">${esc(o.label)}</button>`).join('')}
        </div>`;
    }

    const suggestHTML = (res.suggest_scene && snapshot?.permissions?.canEditLayout) ? `
      <div class="siri-suggest-scene" id="siriSuggestScene">
        <span>顺手存成场景「${esc(res.suggest_scene.name)}」？</span>
        <span class="siri-suggest-acts">
          <button type="button" class="siri-opt-pill is-primary" data-save-suggest>保存</button>
          <button type="button" class="siri-opt-pill" data-skip-suggest>不用</button>
        </span>
      </div>` : '';

    const undoHTML = (res.undo_entry && snapshot?.permissions?.canEditLayout) ? `
      <div class="siri-suggest-scene" id="siriUndoBox">
        <span>${esc(res.undo_entry.summary)}</span>
        <span class="siri-suggest-acts">
          <button type="button" class="siri-opt-pill is-primary" data-undo-id="${esc(res.undo_entry.id)}">撤回恢复</button>
        </span>
      </div>` : '';

    const insHTML = (res.inspection_alert && snapshot?.permissions?.canEditLayout) ? `
      <div class="siri-suggest-scene" id="siriInsBox">
        <span>需要一键处理吗？</span>
        <span class="siri-suggest-acts">
          <button type="button" class="siri-opt-pill is-primary" data-siri-ins-apply>一键关闭</button>
          <button type="button" class="siri-opt-pill" data-siri-ins-skip>忽略</button>
        </span>
      </div>` : '';

    const widgetsHTML = renderSiriWidgets(res.ui_widgets);
    const jr = res.jev_routing;
    const isLlmRoute = jr
      ? jr.route !== 'local_rules'
      : (res.tier_used === 'home_harness' || res.tier_used === 'local_vlm');
    const totalMs = res.latency_ms != null ? `${res.latency_ms}ms` : (jr?.latency_ms != null ? `${jr.latency_ms}ms` : '');
    const routeDotTitle = isLlmRoute ? `LLM 推理 ${totalMs}`.trim() : `本地规则 ${totalMs}`.trim();
    const routeDotHTML = (jr || res.tier_used)
      ? `<span class="siri-route-dot ${isLlmRoute ? 'is-llm' : 'is-local'}" title="${esc(routeDotTitle)}" aria-label="${isLlmRoute ? 'LLM 路由' : '本地路由'}"></span>`
      : '';

    box.innerHTML = `
      <button type="button" class="siri-close" aria-label="关闭">✕</button>
      ${(routeDotHTML || quoteText) ? `
        <div class="siri-head">
          ${routeDotHTML}
          ${quoteText ? `<div class="siri-quote">“${esc(quoteText)}”</div>` : ''}
        </div>` : ''}
      ${traceHTML}
      <div class="siri-reply">${renderMiniMarkdown(res.reply || res.explanation)}</div>
      ${cardsHTML ? `<div class="siri-platter-list">${cardsHTML}</div>` : ''}
      ${widgetsHTML}
      ${actionsHTML}
      ${suggestHTML}
      ${undoHTML}
      ${insHTML}
    `;
    box.hidden = false;

    const undoBtn = box.querySelector('[data-undo-id]');
    if (undoBtn) {
      undoBtn.onclick = async () => {
        try {
          const uRes = await api.undoChange(currentKey, undoBtn.dataset.undoId);
          applySnapshot(uRes.snapshot, false);
          box.querySelector('#siriUndoBox')?.remove();
          showToast(uRes.restored || '已撤回恢复');
        } catch (err) { showToast(err.message, true); }
      };
    }
    const siriInsApply = box.querySelector('[data-siri-ins-apply]');
    if (siriInsApply) {
      siriInsApply.onclick = async () => {
        try {
          const iRes = await api.applyInspection(currentKey);
          applySnapshot(iRes.snapshot, false);
          box.querySelector('#siriInsBox')?.remove();
          showToast('已一键关闭');
        } catch (err) { showToast(err.message, true); }
      };
    }
    const siriInsSkip = box.querySelector('[data-siri-ins-skip]');
    if (siriInsSkip) {
      siriInsSkip.onclick = async () => {
        try { applySnapshot(await api.dismissInspection(currentKey), false); } catch {}
        box.querySelector('#siriInsBox')?.remove();
      };
    }

    const saveSug = box.querySelector('[data-save-suggest]');
    if (saveSug && res.suggest_scene) {
      saveSug.onclick = async () => {
        try {
          const sg = res.suggest_scene;
          const sid = `scene_${Date.now().toString(36)}`;
          const saved = await api.saveScene(currentKey, {
            id: sid, name: sg.name, kind: sg.kind || 'activity', scope: sg.scope || 'rooms',
            actions: sg.actions
          });
          applySnapshot(saved.snapshot, false);
          box.querySelector('#siriSuggestScene')?.remove();
          showToast(`已存为场景「${sg.name}」`);
        } catch (err) { showToast(err.message, true); }
      };
    }
    const skipSug = box.querySelector('[data-skip-suggest]');
    if (skipSug) skipSug.onclick = () => box.querySelector('#siriSuggestScene')?.remove();

    if (trace.length) {
      box.classList.add('is-harness-running');
      const tBox = box.querySelector('#siriTraceBox');
      const tBtn = box.querySelector('#siriTraceToggle');
      const tLbl = box.querySelector('#siriTraceLabel');
      const stepEls = [...box.querySelectorAll('.siri-step')];
      tBtn.onclick = () => {
        const collapsed = tBox.classList.toggle('is-collapsed');
        tBtn.setAttribute('aria-expanded', String(!collapsed));
      };
      stepEls.forEach((row, idx) => {
        row.onclick = () => focusSpatialStep(trace[idx]);
      });
      trace.forEach((st, idx) => {
        const tid = setTimeout(() => {
          stepEls.forEach((r, j) => r.classList.toggle('is-current', j === idx));
          stepEls[idx]?.classList.add('is-visible');
          if (tLbl) tLbl.textContent = idx + 1 < trace.length ? `处理中 (${idx + 1}/${trace.length})` : `已完成 ${trace.length} 步`;
          focusSpatialStep(st);
        }, idx * 210);
        traceTimers.push(tid);
      });
      traceTimers.push(setTimeout(() => {
        stepEls.forEach(r => r.classList.remove('is-current'));
        box.classList.remove('is-harness-running');
        if (tBox && tBtn) {
          tBox.classList.add('is-collapsed');
          tBtn.setAttribute('aria-expanded', 'false');
        }
      }, trace.length * 210 + 260));
    }

    box.querySelector('.siri-close').onclick = () => { clearTraceTimers(); box.hidden = true; };
    box.querySelectorAll('[data-siri-dev]').forEach(pl => {
      pl.onclick = () => {
        selection.active = pl.dataset.siriDev;
        renderDevices();
        repaint();
      };
    });
    const refreshDialCard = (cardEl, nextVal, nextOn) => {
      const min = Number(cardEl.dataset.dialMin);
      const max = Number(cardEl.dataset.dialMax);
      const unit = cardEl.dataset.dialUnit || '';
      const label = cardEl.dataset.dialLabel || '';
      const pct = Math.max(0, Math.min(1, (nextVal - min) / Math.max(1, max - min)));
      const gradRaw = cardEl.dataset.dialGrad;
      let gradStops = null;
      if (gradRaw) {
        try { gradStops = JSON.parse(gradRaw); } catch {}
      }
      const stroke = cardEl.dataset.dialStroke || '#38bdf8';
      const showDot = cardEl.dataset.dialDot === '1';
      cardEl.dataset.dialVal = String(nextVal);
      cardEl.dataset.dialOn = nextOn ? '1' : '0';
      cardEl.classList.toggle('is-on', nextOn);
      cardEl.classList.toggle('is-off', !nextOn);
      const subEl = cardEl.querySelector('.siri-dial-sub');
      if (subEl) subEl.textContent = nextOn ? `${label} ${Math.round(nextVal)}${unit}` : '已关闭';
      const btnEl = cardEl.querySelector('.siri-dial-btn');
      if (btnEl) {
        btnEl.innerHTML = renderWatchDialSvg({
          pct,
          valueText: nextOn ? `${Math.round(nextVal)}${unit}` : '关',
          label,
          gradStops,
          stroke,
          active: nextOn,
          showDot,
        });
      }
    };
    box.querySelectorAll('[data-siri-dial-step], [data-siri-dial-delta]').forEach(btn => {
      btn.onclick = async () => {
        const cardEl = btn.closest('[data-siri-dial-id]');
        if (!cardEl) return;
        const devId = cardEl.dataset.siriDialId;
        const cap = cardEl.dataset.dialCap;
        const min = Number(cardEl.dataset.dialMin);
        const max = Number(cardEl.dataset.dialMax);
        const step = Number(cardEl.dataset.dialStep);
        const cur = Number(cardEl.dataset.dialVal);
        const wasOn = cardEl.dataset.dialOn === '1';
        const delta = Number(btn.dataset.siriDialDelta || 0);
        const nextVal = Math.max(min, Math.min(max, Math.round(cur + delta * step)));
        const nextOn = cap === 'position' ? nextVal > 3 : true;
        refreshDialCard(cardEl, nextVal, nextOn);
        btn.disabled = true;
        try {
          if (!wasOn && cap !== 'position' && api.command) {
            await api.command(currentKey, devId, 'power', true);
          }
          const cmdRes = api.command ? await api.command(currentKey, devId, cap, nextVal) : null;
          if (cmdRes?.snapshot) applySnapshot(cmdRes.snapshot, false);
        } catch (err) {
          refreshDialCard(cardEl, cur, wasOn);
          showToast(err.message, true);
        } finally {
          btn.disabled = false;
        }
      };
    });
    box.querySelectorAll('[data-siri-dial-power]').forEach(btn => {
      btn.onclick = async () => {
        const cardEl = btn.closest('[data-siri-dial-id]');
        if (!cardEl) return;
        const devId = cardEl.dataset.siriDialId;
        const toggleCap = cardEl.dataset.dialToggle || 'power';
        const cur = Number(cardEl.dataset.dialVal);
        const wasOn = cardEl.dataset.dialOn === '1';
        const nextOn = !wasOn;
        const nextVal = toggleCap === 'position' ? (nextOn ? (cur > 3 ? cur : 80) : 0) : cur;
        refreshDialCard(cardEl, nextVal, nextOn);
        btn.disabled = true;
        try {
          const cmdRes = api.command ? await api.command(currentKey, devId, toggleCap, toggleCap === 'position' ? nextVal : nextOn) : null;
          if (cmdRes?.snapshot) applySnapshot(cmdRes.snapshot, false);
        } catch (err) {
          refreshDialCard(cardEl, cur, wasOn);
          showToast(err.message, true);
        } finally {
          btn.disabled = false;
        }
      };
    });
    box.querySelectorAll('[data-siri-opt]').forEach(btn => {
      btn.onclick = () => submitUtterance(btn.dataset.siriOpt);
    });
    box.querySelectorAll('[data-siri-open-manage]').forEach(btn => {
      btn.onclick = () => {
        const tab = btn.dataset.siriOpenManage;
        const tid = btn.dataset.siriTargetId || null;
        if (openManage) openManage(tab, tid);
      };
    });
    box.querySelectorAll('[data-siri-run-scene]').forEach(btn => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const sRes = await api.scene(currentKey, btn.dataset.siriRunScene);
          applySnapshot(sRes, false);
          showToast(sRes.explanation || '场景已执行');
        } catch (err) { showToast(err.message, true); }
        finally { btn.disabled = false; }
      };
    });
    box.querySelectorAll('[data-siri-toggle-rule]').forEach(btn => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const ruleId = btn.dataset.siriToggleRule;
          const nextEn = btn.dataset.siriRuleEn === '1';
          const list = getState().snapshot?.automations || [];
          const rule = list.find(r => r.id === ruleId);
          if (!rule) throw new Error('未找到该规则');
          const res = await api.upsertAutomation(currentKey, { ...rule, enabled: nextEn });
          if (res.snapshot) applySnapshot(res.snapshot, false);
          btn.dataset.siriRuleEn = nextEn ? '0' : '1';
          btn.textContent = nextEn ? '停用' : '启用';
          const statusEl = btn.closest('.siri-nc')?.querySelector('.siri-nc-status');
          if (statusEl) {
            const tone = nextEn ? 'ok' : 'off';
            statusEl.className = `siri-nc-status is-${tone}`;
            statusEl.innerHTML = `${statusGlyphSvg(tone)}${nextEn ? '已启用' : '已停用'}`;
          }
          showToast(nextEn ? '已启用规则' : '已停用规则');
        } catch (err) { showToast(err.message, true); }
        finally { btn.disabled = false; }
      };
    });
    const cfBtn = box.querySelector('[data-cf]');
    if (cfBtn) {
      cfBtn.onclick = async ev => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          const cRes = await api.butlerConfirm(currentKey, btn.dataset.cf);
          applySnapshot(cRes.snapshot, false);
          showToast('已确认并执行');
          renderSiriCard(quoteText, { reply: cRes.reply || cRes.explanation || '好的，已全部执行。', cards: [] });
        } catch (err) {
          btn.disabled = false;
          showToast(err.message, true);
        }
      };
    }
    const cfNo = box.querySelector('[data-cf-no]');
    if (cfNo) cfNo.onclick = () => { clearTraceTimers(); box.hidden = true; };
  }

  return { renderSiriThinking, renderSiriCard };
}
