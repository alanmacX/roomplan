export function createAssistantCards({ el, esc, getState, selection, roomOfPlanItem, updateSelectionRing,
  renderDevices, repaint, itemOrb, api, applySnapshot, showToast, submitUtterance }) {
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
      updateSelectionRing();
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
      <div class="siri-thinking">
        <span class="siri-pulse-dot" aria-hidden="true"></span>
        <span>正在感知空间…</span>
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

  function renderSiriWidgets(widgets) {
    if (!Array.isArray(widgets) || !widgets.length) return '';
    return widgets.map(w => {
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
            <span id="siriTraceLabel">正在协同 (1/${trace.length})</span>
          </span>
          <svg class="siri-trace-chevron" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
        </button>
        <div class="siri-trace-collapse">
          <div class="siri-trace-list">
            ${trace.map((st, idx) => `
              <div class="siri-step" data-step-idx="${idx}" title="${esc(st.detail || '')}">
                <span class="siri-step-dot is-${esc(st.kind || 'probe')}"></span>
                <span class="siri-step-title">${esc(st.title)}</span>
                <span class="siri-step-detail">${esc(shortStepDetail(st.detail))}</span>
              </div>
            `).join('')}
          </div>
        </div>
      </div>` : '';

    const cardsHTML = (res.cards || []).map(c => {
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
    const routeDotTitle = isLlmRoute ? `LLM 推理 · ${totalMs}`.trim() : `本地规则 · ${totalMs}`.trim();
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
          if (tLbl) tLbl.textContent = idx + 1 < trace.length ? `正在协同 (${idx + 1}/${trace.length})` : `已完成 ${trace.length} 步协同`;
          focusSpatialStep(st);
        }, idx * 210);
        traceTimers.push(tid);
      });
      traceTimers.push(setTimeout(() => {
        stepEls.forEach(r => r.classList.remove('is-current'));
        box.classList.remove('is-harness-running');
      }, trace.length * 210 + 260));
    }

    box.querySelector('.siri-close').onclick = () => { clearTraceTimers(); box.hidden = true; };
    box.querySelectorAll('[data-siri-dev]').forEach(pl => {
      pl.onclick = () => {
        selection.active = pl.dataset.siriDev;
        updateSelectionRing();
        renderDevices();
        repaint();
      };
    });
    box.querySelectorAll('[data-siri-opt]').forEach(btn => {
      btn.onclick = () => submitUtterance(btn.dataset.siriOpt);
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
