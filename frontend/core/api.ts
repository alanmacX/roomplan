import type { RuleDraft, SceneGroup } from '../../shared/contracts.ts';
import { showProfileGate, type ProfilesPayload } from './profileGate.ts';
import { showOOBE } from './oobe.ts';
('use strict');

const TAB_TOKEN_KEY = 'home_tab_token';
const SYNC_CHANNEL = 'smart-home-sync';

export function tabAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  try {
    const tok = sessionStorage.getItem(TAB_TOKEN_KEY) || '';
    if (tok) headers['X-Session-Token'] = tok;
  } catch {}
  return headers;
}

export const api = (() => {
  const channel: BroadcastChannel | null =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(SYNC_CHANNEL) : null;
  const syncListeners = new Set<() => void>();
  if (channel) {
    channel.addEventListener('message', (ev) => {
      if (ev.data?.type === 'sync') {
        syncListeners.forEach((fn) => {
          try {
            fn();
          } catch {}
        });
      }
    });
  }

  const broadcastSync = () => {
    try {
      channel?.postMessage({ type: 'sync', ts: Date.now() });
    } catch {}
  };

  const getTabToken = () => {
    try {
      return sessionStorage.getItem(TAB_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  };

  const setTabToken = (tok: string) => {
    try {
      if (tok) sessionStorage.setItem(TAB_TOKEN_KEY, tok);
      else sessionStorage.removeItem(TAB_TOKEN_KEY);
    } catch {}
  };

  const currentPlanKey = () => {
    try {
      const m = new URLSearchParams(location.search).get('plan');
      if (m && ['apartment', 'house', 'apple', 'custom'].includes(m)) return m;
    } catch {}
    return 'house';
  };

  const request = async (
    path: string,
    method = 'GET',
    data?: unknown,
    opts?: { tokenOverride?: string; skipBroadcast?: boolean },
  ) => {
    const tok = opts?.tokenOverride !== undefined ? opts.tokenOverride : getTabToken();
    const headers: Record<string, string> = {};
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    if (tok) headers['X-Session-Token'] = tok;
    else if (opts?.tokenOverride === undefined) headers['X-Session-Token'] = 'none';

    const r = await fetch('/api' + path, {
      method,
      cache: 'no-store',
      headers,
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    });
    const payload = await r.json();
    if (!r.ok) {
      const e = new Error(payload.error || '请求未能完成。');
      Object.assign(e, { status: r.status });
      throw e;
    }
    if (
      method !== 'GET' &&
      !opts?.skipBroadcast &&
      !path.startsWith('/login') &&
      !path.startsWith('/logout')
    ) {
      broadcastSync();
    }
    return payload;
  };

  const fetchProfiles = (plan?: string): Promise<ProfilesPayload> =>
    request(`/profiles?plan=${encodeURIComponent(plan || currentPlanKey())}`, 'GET', undefined, {
      tokenOverride: 'none',
    });

  const bindSession = (res: any) => {
    if (res?.session_token) setTabToken(res.session_token);
    return res;
  };

  const loginMember = async (memberId: string, plan?: string) => {
    const oldTok = getTabToken();
    if (oldTok) {
      try {
        await request('/logout', 'POST', { tab_only: true }, { tokenOverride: oldTok, skipBroadcast: true });
      } catch {}
    }
    const res = await request(
      '/login',
      'POST',
      {
        role: 'admin',
        member_id: memberId || undefined,
        plan: plan || currentPlanKey(),
        tab_only: true,
      },
      { tokenOverride: 'none' },
    );
    return bindSession(res);
  };

  const enterFamily = async () => loginMember('');

  const loginGuestPin = async (pin: string) => {
    const oldTok = getTabToken();
    if (oldTok) {
      try {
        await request('/logout', 'POST', { tab_only: true }, { tokenOverride: oldTok, skipBroadcast: true });
      } catch {}
    }
    const res = await request(
      '/login',
      'POST',
      { pin, plan: currentPlanKey(), tab_only: true },
      { tokenOverride: 'none' },
    );
    if (res?.plan && res.plan !== currentPlanKey()) {
      try {
        const u = new URL(location.href);
        u.searchParams.set('plan', String(res.plan));
        history.replaceState({}, '', u.pathname + u.search + u.hash);
      } catch {}
    }
    return bindSession(res);
  };

  const openProfileGate = (notice?: string, startGuest = false) =>
    showProfileGate({
      fetchProfiles,
      loginMember: (mid) => loginMember(mid),
      loginGuestPin: (pin) => loginGuestPin(pin),
      notice,
      startGuest,
    });

  const openOOBE = () =>
    showOOBE({
      planKey: currentPlanKey(),
      fetchProfiles,
      loginMember: (mid) => loginMember(mid),
      getPlan: () => apiReq(resource(currentPlanKey())),
      replacePlan: (body) => apiReq(resource(currentPlanKey()), 'PUT', body),
      saveMember: (body) => apiReq(resource(currentPlanKey(), '/members'), 'POST', body),
      saveHomeName: (name) => request('/settings/home', 'PUT', { name }),
      addDevice: (body) => apiReq(resource(currentPlanKey(), '/devices'), 'POST', body),
      getLlmConfig: () => request('/llm/config'),
      saveLlmConfig: (body) => request('/llm/config', 'PUT', body),
      listLlmModels: (body) => request('/llm/models', 'POST', body),
      onHomeName: (name) => {
        const elTitle = document.getElementById('homeTitleText');
        if (elTitle && name) elTitle.textContent = name;
      },
    });

  const logoutTab = async (notice?: string, startGuest = false) => {
    const tok = getTabToken();
    if (tok) {
      try {
        await request('/logout', 'POST', { tab_only: true }, { tokenOverride: tok });
      } catch {}
    }
    setTabToken('');
    return openProfileGate(notice, startGuest);
  };

  const stripQueryParam = (name: string) => {
    try {
      const url = new URL(location.href);
      if (url.searchParams.has(name)) {
        url.searchParams.delete(name);
        history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {}
  };

  const ready =
    location.protocol === 'file:'
      ? Promise.resolve(false)
      : (async () => {
          const qs = new URLSearchParams(location.search);
          const guestParam = qs.get('guest')?.trim();
          const asParam = qs.get('as')?.trim();
          const planParam = currentPlanKey();

          // Quick-open URL bindings for multi-tab demos (?guest=PIN or ?as=MEMBER_ID)
          if (guestParam) {
            stripQueryParam('guest');
            try {
              return await loginGuestPin(guestParam);
            } catch (err: any) {
              return openProfileGate(err?.message || '访客口令不正确或已过期', true);
            }
          }
          if (asParam) {
            stripQueryParam('as');
            try {
              return await loginMember(asParam, planParam);
            } catch {
              return openProfileGate();
            }
          }

          // Existing tab-bound session survives reloads permanently until revoked/expired/logged out
          const existingTok = getTabToken();
          if (existingTok) {
            let status: any;
            try {
              status = await request(
                `/status?plan=${encodeURIComponent(planParam)}`,
                'GET',
                undefined,
                { tokenOverride: existingTok },
              );
            } catch {
              return false;
            }
            if (status.service !== 'smart-home-demo') return false;
            if (status.signedIn) return status;
            setTabToken('');
            try {
              const pData = await fetchProfiles(planParam);
              if (!Array.isArray(pData?.members) || pData.members.length === 0) {
                try { localStorage.removeItem('smart_home_oobe_done'); } catch {}
                return openOOBE();
              }
            } catch {}
            return openProfileGate(
              status.reason === 'guest_expired' ? '访客通行证已结束，请重新选择身份' : '会话已过期，请重新选择身份',
            );
          }

          // Fresh tab: launch Apple macOS/iPadOS OOBE on first run, otherwise Profile Picker
          try {
            const st = await request('/status?tab=1', 'GET', undefined, { tokenOverride: 'none' });
            if (st.service !== 'smart-home-demo') return false;
          } catch {
            return false;
          }
          const forceOobe = qs.get('oobe') === '1';
          if (forceOobe) stripQueryParam('oobe');
          const oobeDone = (() => {
            try { return localStorage.getItem('smart_home_oobe_done') === '1'; } catch { return true; }
          })();
          const inIframe = (() => {
            try { return window.self !== window.top; } catch { return true; }
          })();
          if (forceOobe) {
            return openOOBE();
          }
          if (!inIframe) {
            try {
              const pData = await fetchProfiles(planParam);
              if (!Array.isArray(pData?.members) || pData.members.length === 0) {
                try { localStorage.removeItem('smart_home_oobe_done'); } catch {}
                return openOOBE();
              }
              if (!oobeDone) {
                try { localStorage.setItem('smart_home_oobe_done', '1'); } catch {}
              }
            } catch {
              if (!oobeDone) return openOOBE();
            }
          }
          return openProfileGate();
        })();

  // Never replay a failed command under a different household role.
  const apiReq = request;
  const resource = (key: string, suffix = '') => '/plans/' + key + suffix;

  return {
    ready,
    enterFamily,
    loginMember,
    loginGuestPin,
    logoutTab,
    openProfileGate,
    openOOBE,
    onSyncBroadcast: (fn: () => void) => {
      syncListeners.add(fn);
      return () => syncListeners.delete(fn);
    },
    switchRole: () => openProfileGate(undefined, true),
    reauthenticate: (notice?: string) => {
      setTabToken('');
      return openProfileGate(notice || '访客通行证已结束，请重新选择身份');
    },
    types: () => apiReq('/types'),
    registerType: (body: any) => apiReq('/types', 'POST', body),
    deleteType: (code: string) => apiReq('/types/' + encodeURIComponent(code), 'DELETE'),
    getLlmConfig: () => request('/llm/config'),
    saveLlmConfig: (body: any) => request('/llm/config', 'PUT', body),
    listLlmModels: (body = {}) => request('/llm/models', 'POST', body),
    testLlmConfig: () => request('/llm/test', 'POST', {}),
    getEnergyConfig: (key: string) => request(resource(key, '/energy/config')),
    get: (key: string, since?: string | null) =>
      apiReq(resource(key, since ? '?since=' + encodeURIComponent(since) : '')),
    importPreview: (key: string, format: string, content: string, mode = 'merge') =>
      apiReq(resource(key, '/import/preview'), 'POST', { format, content, mode }),
    importBatch: (key: string, format: string, content: string, mode = 'merge') =>
      apiReq(resource(key, '/import'), 'POST', { format, content, mode }),
    exportCsvUrl: (key: string) => `/api/plans/${encodeURIComponent(key)}/export?format=csv`,
    exportJsonUrl: (key: string) => `/api/plans/${encodeURIComponent(key)}/export?format=json&download=1`,
    addDevice: (key: string, body: any) => apiReq(resource(key, '/devices'), 'POST', body),
    updateDevice: (key: string, id: string, body: any) =>
      apiReq(resource(key, '/devices/' + encodeURIComponent(id)), 'PUT', body),
    saveWalls: (key: string, walls: any) => apiReq(resource(key, '/walls'), 'PUT', { walls }),
    scene: (key: string, mode: string, opts: Record<string, any> = {}) =>
      apiReq(resource(key, '/scene'), 'POST', { mode, ...opts }),
    exitScene: (key: string, id: string) =>
      apiReq(resource(key, '/scenes/' + encodeURIComponent(id) + '/exit'), 'POST', {}),
    saveScene: (key: string, body: { id: string; name: string; group_actions?: SceneGroup[] }) =>
      apiReq(resource(key, '/scenes'), 'POST', body),
    deleteScene: (key: string, id: string) =>
      apiReq(resource(key, '/scenes/' + encodeURIComponent(id)), 'DELETE'),
    upsertAutomation: (key: string, payload: RuleDraft) =>
      apiReq(resource(key, '/automations'), 'POST', payload),
    deleteAutomation: (key: string, id: string) =>
      apiReq(resource(key, '/automations/' + encodeURIComponent(id)), 'DELETE'),
    resetAutomations: (key: string) => apiReq(resource(key, '/automations/reset'), 'POST', {}),
    environment: (key: string, data: any) => apiReq(resource(key, '/environment'), 'POST', data),
    syncWeather: (key: string, city = '上海') =>
      apiReq(resource(key, '/weather/sync'), 'POST', { city }),
    command: (key: string, id: string, capability: string, value: any, outcome = 'ok', actorId = null) =>
      apiReq(resource(key, '/devices/' + encodeURIComponent(id) + '/command'), 'POST', {
        capability,
        value,
        outcome,
        ...(actorId ? { actor_id: actorId } : {}),
      }),
    resolveConflict: (key: string, accept: boolean) =>
      apiReq(resource(key, '/conflict/resolve'), 'POST', { accept }),
    history: (key: string, id: string) =>
      apiReq(resource(key, '/devices/' + encodeURIComponent(id) + '/history')),
    logs: (key: string, opts: Record<string, any> = {}) => {
      const q = new URLSearchParams();
      if (opts.limit) q.set('limit', String(opts.limit));
      if (opts.device_id) q.set('device_id', String(opts.device_id));
      if (opts.source) q.set('source', String(opts.source));
      const qs = q.toString();
      return apiReq(resource(key, '/logs' + (qs ? '?' + qs : '')));
    },
    remove: (key: string, id: string, force = false) =>
      apiReq(resource(key, '/devices/' + encodeURIComponent(id) + (force ? '?force=1' : '')), 'DELETE'),
    butlerChat: (key: string, body: any) => apiReq(resource(key, '/butler/chat'), 'POST', body),
    butlerConfirm: (key: string, confirm_token: string) =>
      apiReq(resource(key, '/butler/confirm'), 'POST', { confirm_token }),
    setActiveMember: (key: string, memberId: string) =>
      apiReq(resource(key, '/members/active'), 'POST', { member_id: memberId }),
    saveMember: (key: string, body: any) => apiReq(resource(key, '/members'), 'POST', body),
    deleteMember: (key: string, id: string) =>
      apiReq(resource(key, '/members/' + encodeURIComponent(id)), 'DELETE'),
    memberEvent: (key: string, id: string, event: string) =>
      apiReq(resource(key, '/members/' + encodeURIComponent(id) + '/event'), 'POST', { event }),
    createGuestPass: (key: string, body: any) => apiReq(resource(key, '/guest/pass'), 'POST', body),
    updateGuestPass: (key: string, body: any) => apiReq(resource(key, '/guest/pass'), 'PATCH', body),
    revokeGuestPass: (key: string) => apiReq(resource(key, '/guest/pass'), 'DELETE'),
    requestGuestAction: (key: string, body: any) =>
      apiReq(resource(key, '/guest/requests'), 'POST', body),
    reviewGuestRequest: (key: string, reqId: string, approve: boolean) =>
      apiReq(resource(key, '/guest/requests/' + encodeURIComponent(reqId) + '/review'), 'POST', {
        approve,
      }),
    undoChange: (key: string, undoId: string) =>
      apiReq(resource(key, '/undo/' + encodeURIComponent(undoId)), 'POST', {}),
    runInspection: (key: string) => apiReq(resource(key, '/inspect'), 'POST', {}),
    applyInspection: (key: string) => apiReq(resource(key, '/inspect/apply'), 'POST', {}),
    dismissInspection: (key: string) => apiReq(resource(key, '/inspect/dismiss'), 'POST', {}),
    saveHomeName: (name: string) => request('/settings/home', 'PUT', { name }),
    replacePlan: (key: string, body: any) => apiReq(resource(key), 'PUT', body),
    notifySync: () => broadcastSync(),
    lookupPairing: (code: string, latest = false) =>
      request('/pairing/lookup?' + (latest ? 'latest=1' : 'code=' + encodeURIComponent(code))),
    issuePairingDevice: (body: any) => request('/pairing/devices', 'POST', body),
  };
})();
