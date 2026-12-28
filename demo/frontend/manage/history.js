export function createHistoryView({ ctx, state, esc, render }) {
  async function loadLogs() {
    if (state.logsLoading) return;
    state.logsLoading = true;
    state.logsErr = '';
    if (state.tab === 'logs') render();
    try {
      const res = await ctx.api.logs(ctx.getKey(), { limit: 80 });
      state.logsList = Array.isArray(res?.events) ? res.events : [];
    } catch (err) {
      state.logsErr = err?.message || '日志加载失败';
      state.logsList = state.logsList || [];
    } finally {
      state.logsLoading = false;
      if (state.tab === 'logs') render();
    }
  }

  function logSourceLabel(src) {
    if (src === 'manual') return '手动';
    if (src === 'physical') return '实体面板';
    if (src === 'strategy') return '自动化';
    if (src === 'scene') return '场景';
    if (src === 'sensor') return '传感器';
    if (src === 'guest' || src === 'guest_grant') return '访客';
    if (src === 'layout' || src === 'import') return '管理';
    if (['slot_engine', 'local_vlm', 'home_harness', 'fallback'].includes(src)) return '语音管家';
    return '系统';
  }

  function matchLogFilter(ev, filter) {
    if (filter === 'all') return true;
    const src = ev.source || 'system';
    if (filter === 'manual') return src === 'manual';
    if (filter === 'physical') return src === 'physical';
    if (filter === 'strategy') return src === 'strategy' || src === 'scene' || src === 'sensor';
    if (filter === 'voice') return ['slot_engine', 'local_vlm', 'home_harness', 'fallback'].includes(src);
    return true;
  }

  function formatLogMessage(ev, legacyPrefix = '') {
    let msg = String(ev.message || '');
    const stripName = ev.actor || legacyPrefix;
    if (stripName) {
      const prefix = `${stripName} · `;
      if (msg.startsWith(prefix)) msg = msg.slice(prefix.length);
    }
    msg = msg
      .replace(/（确定性槽位引擎）/g, '（语音指令）')
      .replace(/（家居智能体多步编排）/g, '（智能语音编排）')
      .replace(/（端侧多模态中枢）/g, '（智能分析）')
      .replace(/\[传感陈旧降级告警\]\s*\(>TTL\)/g, '传感器数据超时已降级')
      .replace(/±1°C 滞回防频繁启停/g, '恒温缓冲保护')
      .replace(/离场预暗缓冲提示/g, '即将自动熄灯');
    return msg.trim();
  }

  const LOG_ICON_SVGS = {
    anon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>',
    physical: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="3"/><rect x="8.5" y="7" width="7" height="10" rx="1.5"/><path d="M9 12h6"/></svg>',
    sensor: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.2 19.1 19.1"/></svg>',
    scene: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 16l.8 1.7 1.7.8-1.7.8L19 21l-.8-1.7-1.7-.8 1.7-.8z"/></svg>',
    auto: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
    voice: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4M8 21h8"/></svg>',
    guest: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="15.5" r="4.5"/><path d="M21 2l-9.6 9.6"/><path d="M15.5 7.5l3 3"/></svg>',
    sys: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-7h6v7"/></svg>'
  };

  function renderLogAvatar(ev, membersByName, srcLabel, isAnon) {
    if (ev.actor) {
      const mb = membersByName.get(ev.actor);
      if (mb?.avatar_url) {
        return `<img class="mg-log-av" src="${esc(mb.avatar_url)}" alt="${esc(ev.actor)}">`;
      }
      const avColor = ['blue', 'rose', 'amber', 'mint', 'indigo', 'violet'].includes(mb?.avatar_color) ? mb.avatar_color : 'blue';
      const initial = String(ev.actor).trim().slice(0, 1);
      return `<span class="mg-log-av-badge tv-av-${avColor}">${esc(initial)}</span>`;
    }
    if (isAnon) {
      return `<span class="mg-log-av-badge is-anon" title="已匿名成员">${LOG_ICON_SVGS.anon}</span>`;
    }
    const src = ev.source || 'system';
    let kind = 'sys';
    if (src === 'physical') kind = 'physical';
    else if (src === 'sensor') kind = 'sensor';
    else if (src === 'scene') kind = 'scene';
    else if (src === 'strategy') kind = 'auto';
    else if (src === 'guest' || src === 'guest_grant') kind = 'guest';
    else if (['slot_engine', 'local_vlm', 'home_harness', 'fallback'].includes(src)) kind = 'voice';
    return `<span class="mg-log-av-badge is-${kind}" title="${esc(srcLabel)}">${LOG_ICON_SVGS[kind] || LOG_ICON_SVGS.sys}</span>`;
  }

  function renderLogsTab() {
    const snap = ctx.getSnapshot();
    const raw = Array.isArray(state.logsList) ? state.logsList : [];
    const list = raw.filter(ev => matchLogFilter(ev, state.logsFilter));
    const members = Array.isArray(snap?.members) ? snap.members : [];
    const membersByName = new Map(members.map(mb => [mb.name, mb]));
    const undoList = Array.isArray(snap?.undo_stack) ? snap.undo_stack : [];
    const undoByKey = new Map();
    undoList.forEach(u => {
      if (u && u.device_id && !undoByKey.has(u.device_id)) undoByKey.set(u.device_id, u);
    });
    const usedUndoIds = new Set();
    const nowSec = Date.now() / 1000;

    const filterBtns = [
      ['all', '全部'],
      ['manual', '手动'],
      ['voice', '语音管家'],
      ['strategy', '自动化/场景'],
      ['physical', '实体面板']
    ];

    return `
      <div class="mg-head">
        <h3>操作日志</h3>
      </div>
      <div class="mg-log-bar">
        <div class="mg-inline-pills">
          ${filterBtns.map(([k, lbl]) => `
            <button type="button" class="mg-mini-pill ${state.logsFilter === k ? 'is-on' : ''}" data-log-filter="${k}">${lbl}</button>
          `).join('')}
        </div>
      </div>
      ${state.logsErr ? `<p class="mg-muted">${esc(state.logsErr)}</p>` : ''}
      ${state.logsLoading && !state.logsList ? '<p class="mg-muted">正在加载操作日志…</p>' : (
        list.length === 0 ? '<p class="mg-muted">当前筛选下暂无操作日志</p>' : `
          <div class="mg-log-list">
            ${list.map(ev => {
              const srcLabel = logSourceLabel(ev.source);
              const msgHead = String(ev.message || '').split(' · ')[0];
              const legacyAnonName = (!ev.actor && !ev.actor_redacted && ev.ts && (nowSec - Number(ev.ts)) > 3600 && membersByName.has(msgHead))
                ? msgHead : '';
              const isAnon = Boolean(ev.actor_redacted || legacyAnonName);
              const avHtml = renderLogAvatar(ev, membersByName, srcLabel, isAnon);
              const u = ev.device ? undoByKey.get(ev.device) : null;
              let canUndo = false;
              if (u && !usedUndoIds.has(u.id) && ev.ts && Math.abs(Number(u.ts) - Number(ev.ts)) < 5) {
                usedUndoIds.add(u.id);
                canUndo = true;
              }
              let headLeft = '';
              if (ev.actor) {
                const remMin = Math.max(1, Math.ceil((Number(ev.actor_remaining_sec) || 60) / 60));
                headLeft = `
                  <strong class="mg-log-actor-name">${esc(ev.actor)}</strong>
                  <span class="mg-badge muted">${esc(srcLabel)}</span>
                  <span class="mg-log-ttl">${remMin} 分钟后匿名</span>`;
              } else if (isAnon) {
                headLeft = `
                  <strong class="mg-log-actor-name is-anon">已匿名成员</strong>
                  <span class="mg-badge muted">${esc(srcLabel)}</span>`;
              } else {
                headLeft = `
                  <strong class="mg-log-actor-name">${esc(srcLabel)}</strong>`;
              }
              return `
                <article class="mg-log-row">
                  ${avHtml}
                  <div class="mg-log-main">
                    <div class="mg-log-meta">${headLeft}</div>
                    <div class="mg-log-msg">${esc(formatLogMessage(ev, legacyAnonName))}</div>
                  </div>
                  <div class="mg-log-side">
                    <span class="mg-log-time">${esc(ev.time || '')}</span>
                    ${canUndo ? `<button type="button" class="mg-mini-pill" data-log-undo="${esc(u.id)}">撤回</button>` : ''}
                  </div>
                </article>`;
            }).join('')}
          </div>`
      )}`;
  }


  return { loadLogs, renderLogsTab };
}
