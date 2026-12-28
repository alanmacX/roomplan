export function createNotifications({ el, esc, getState, selection, roomOfPlanItem, activeResidentRoom, shortRoomLabel }) {
  let lastNotifSig = '';

  function renderOsNotif(bar, { tone = 'amber', title, body, actionsHTML }) {
    const dock = el('notifDock');
    const sig = `${tone}|${title}|${body}|${actionsHTML || ''}`;
    if (sig === lastNotifSig && dock?.classList.contains('is-open')) return;
    lastNotifSig = sig;
    const iconMap = {
      amber: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
      blue: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2"/></svg>',
      slate: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>'
    };
    bar.innerHTML = `
      <div class="notif-icon ${tone === 'blue' ? 'is-blue' : (tone === 'slate' ? 'is-slate' : '')}" aria-hidden="true">${iconMap[tone] || iconMap.amber}</div>
      <div class="notif-body">
        <div class="notif-head">
          <span class="notif-title">${esc(title)}</span>
          <span class="notif-time">现在</span>
        </div>
        <p class="notif-text">${esc(body)}</p>
        ${actionsHTML ? `<div class="notif-actions">${actionsHTML}</div>` : ''}
      </div>`;
    dock?.classList.add('is-open');
    dock?.closest('.right-rail')?.classList.add('has-notif');
  }

  function hideOsNotif() {
    lastNotifSig = '';
    const dock = el('notifDock');
    dock?.classList.remove('is-open');
    dock?.closest('.right-rail')?.classList.remove('has-notif');
  }

  function renderTakeoverBar() {
    const { snapshot, localPlan, selectedRoom } = getState();
    const bar = el('takeoverBar');
    if (!bar || !snapshot || !localPlan) return;
    const activeItem = localPlan.items.find(x => x.id === selection.active);
    const focusRid = selectedRoom || (activeItem && roomOfPlanItem(activeItem)?.id) || activeResidentRoom();

    // Priority 0: Family Member Review & Grant for Pending Guest Requests
    const pendingGuestReq = (snapshot.role !== 'guest')
      ? (snapshot.guest_requests || []).find(r => r.status === 'pending')
      : null;
    if (pendingGuestReq) {
      renderOsNotif(bar, {
        tone: 'amber',
        title: '访客申请',
        body: pendingGuestReq.summary,
        actionsHTML: `
          <button type="button" class="is-primary" data-grant-req="${esc(pendingGuestReq.req_id)}">允许</button>
          <button type="button" data-deny-req="${esc(pendingGuestReq.req_id)}">婉拒</button>`
      });
      return;
    }

    // Priority 0.5: Multi-User Shared Device Contention Compromise Notice
    const conflictNotice = (snapshot.role !== 'guest') ? snapshot.conflict_notice : null;
    if (conflictNotice) {
      renderOsNotif(bar, {
        tone: 'amber',
        title: '家人设定协商',
        body: conflictNotice.summary,
        actionsHTML: `
          <button type="button" class="is-primary" data-conflict-resolve="1">采纳建议</button>
          <button type="button" data-conflict-resolve="0">保持现状</button>`
      });
      return;
    }

    // Priority 1: Active Temporary Activity Scene
    const activeActs = snapshot.active_activities || {};
    const activeActIds = Object.keys(activeActs);
    if (activeActIds.length) {
      const aid = activeActIds[0];
      const actInfo = activeActs[aid];
      renderOsNotif(bar, {
        tone: 'blue',
        title: '场景进行中',
        body: `正在「${actInfo.name || aid}」`,
        actionsHTML: `<button type="button" class="is-primary" data-exit-act="${esc(aid)}">退出还原</button>`
      });
      return;
    }

    // Priority 2: Periodic Silent Home Inspection Alert
    const insAlert = (snapshot.role !== 'guest') ? snapshot.inspection_alert : null;
    if (insAlert) {
      renderOsNotif(bar, {
        tone: 'amber',
        title: '巡检提醒',
        body: insAlert.summary,
        actionsHTML: `
          <button type="button" class="is-primary" data-ins-apply>一键关闭</button>
          <button type="button" data-ins-dismiss>忽略</button>`
      });
      return;
    }

    hideOsNotif();
  }

  return { renderTakeoverBar, renderOsNotif };
}
