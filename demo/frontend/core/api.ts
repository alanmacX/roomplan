import type { RuleDraft, SceneGroup } from '../../shared/contracts.ts';
('use strict');
export const api = (() => {
  let dialog: Promise<unknown> | null = null;

  const request = async (path: string, method = 'GET', data?: unknown) => {
    const r = await fetch('/api' + path, {
      method,
      cache: 'no-store',
      ...(data ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
    });
    const payload = await r.json();
    if (!r.ok) {
      const e = new Error(payload.error || '请求未能完成。');
      Object.assign(e, { status: r.status });
      throw e;
    }
    return payload;
  };

  const enterFamily = () => request('/login', 'POST', { role: 'admin' });

  function signIn(allowClose = true) {
    if (dialog) return dialog;
    dialog = new Promise((resolve) => {
      const d = document.createElement('dialog');
      d.className = 'demo-login glass modal-sheet';
      d.innerHTML = `
        <form class="modal-body">
          <div class="modal-head">
            <h2>切换为访客模式</h2>
            ${allowClose ? '<button type="button" class="close-circle" data-cancel aria-label="关闭"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' : ''}
          </div>
          <div class="seg-bar" id="pinRoleBar">
            <button type="button" data-mode="guest" aria-pressed="true">访客模式</button>
            <button type="button" data-mode="admin" aria-pressed="false">家庭成员</button>
          </div>
          <label class="field-box" id="guestPinBox">
            <span>访客临时口令</span>
            <input name="pin" type="text" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="输入 4 位访客口令（默认 0000）">
          </label>
          <p class="err-text" role="status"></p>
          <div class="modal-foot">
            <button type="submit" class="btn-primary" style="width:100%">进入</button>
          </div>
        </form>`;
      document.body.append(d);
      const onClose = () => {
        d.remove();
        dialog = null;
        resolve(false);
      };
      if (!allowClose) d.addEventListener('cancel', (e) => e.preventDefault());
      else d.addEventListener('close', onClose);

      const form = d.querySelector('form')!;
      const pinBox = d.querySelector<HTMLElement>('#guestPinBox')!;
      const pinInput = form.querySelector<HTMLInputElement>('[name=pin]')!;
      let chosenMode = 'guest';
      d.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
        btn.onclick = () => {
          chosenMode = btn.dataset.mode!;
          pinBox.hidden = chosenMode !== 'guest';
          d.querySelector('.err-text')!.textContent = '';
          d.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((x) =>
            x.setAttribute('aria-pressed', String(x === btn)),
          );
          if (chosenMode === 'guest') pinInput.focus();
        };
      });
      const cancelBtn = d.querySelector<HTMLButtonElement>('[data-cancel]');
      if (cancelBtn)
        cancelBtn.onclick = () => {
          d.close();
        };

      form.onsubmit = async (e) => {
        e.preventDefault();
        const submitBtn = form.querySelector<HTMLButtonElement>('[type=submit]')!;
        submitBtn.disabled = true;
        try {
          const payload =
            chosenMode === 'guest' ? { pin: pinInput.value.trim() || '0000' } : { role: 'admin' };
          const res = await request('/login', 'POST', payload);
          d.removeEventListener('close', onClose);
          d.close();
          d.remove();
          dialog = null;
          resolve(res);
        } catch (err) {
          d.querySelector('.err-text')!.textContent = err.message;
          submitBtn.disabled = false;
          pinInput.select();
        }
      };
      d.showModal();
      pinInput.focus();
    });
    return dialog;
  }

  const ready =
    location.protocol === 'file:'
      ? Promise.resolve(false)
      : (async () => {
          let status;
          try {
            status = await request('/status');
          } catch {
            return false;
          }
          if (status.service !== 'smart-home-demo') return false;
          return status.signedIn ? status : enterFamily();
        })();

  // Never replay a failed command under a different household role.
  const api = request;

  const resource = (key, suffix = '') => '/plans/' + key + suffix;

  return {
    ready,
    enterFamily,
    loginGuestPin: (pin) => request('/login', 'POST', { pin }),
    switchRole: () => signIn(true),
    reauthenticate: () => signIn(false),
    status: () => request('/status'),
    types: () => api('/types'),
    registerType: (body) => api('/types', 'POST', body),
    getLlmConfig: () => request('/llm/config'),
    saveLlmConfig: (body) => request('/llm/config', 'PUT', body),
    listLlmModels: (body = {}) => request('/llm/models', 'POST', body),
    testLlmConfig: () => request('/llm/test', 'POST', {}),
    getEnergyConfig: (key) => request(resource(key, '/energy/config')),
    saveEnergyConfig: (key, body) => request(resource(key, '/energy/config'), 'PUT', body),
    getStudio: (key) => request(resource(key, '/studio')),
    get: (key, since) => api(resource(key, since ? '?since=' + encodeURIComponent(since) : '')),
    save: (key, plan, rev, replace = false, force = false) =>
      api(resource(key), 'PUT', { plan, rev, replace, force }),
    importPreview: (key, format, content, mode = 'merge') =>
      api(resource(key, '/import/preview'), 'POST', { format, content, mode }),
    importBatch: (key, format, content, mode = 'merge') =>
      api(resource(key, '/import'), 'POST', { format, content, mode }),
    exportCsvUrl: (key) => `/api/plans/${encodeURIComponent(key)}/export?format=csv`,
    exportJsonUrl: (key) => `/api/plans/${encodeURIComponent(key)}/export?format=json&download=1`,
    addDevice: (key, body) => api(resource(key, '/devices'), 'POST', body),
    updateDevice: (key, id, body) => api(resource(key, '/devices/' + encodeURIComponent(id)), 'PUT', body),
    scene: async (key, mode, opts: Record<string, any> = {}) => {
      if (opts.preview && opts.draft) {
        const result = await api(
          resource(key, '/scenes/' + encodeURIComponent(mode) + '/trigger'),
          'POST',
          opts,
        );
        return result.snapshot ?? result;
      }
      return api(resource(key, '/scene'), 'POST', { mode, ...opts });
    },
    exitScene: (key, id) => api(resource(key, '/scenes/' + encodeURIComponent(id) + '/exit'), 'POST', {}),
    saveScene: (key: string, body: { id: string; name: string; group_actions?: SceneGroup[] }) =>
      api(resource(key, '/scenes'), 'POST', body),
    deleteScene: (key, id) => api(resource(key, '/scenes/' + encodeURIComponent(id)), 'DELETE'),
    listAutomations: (key) => api(resource(key, '/automations')),
    upsertAutomation: (key: string, payload: RuleDraft) =>
      api(resource(key, '/automations'), 'POST', payload),
    deleteAutomation: (key, id) => api(resource(key, '/automations/' + encodeURIComponent(id)), 'DELETE'),
    resetAutomations: (key) => api(resource(key, '/automations/reset'), 'POST', {}),
    environment: (key, data) => api(resource(key, '/environment'), 'POST', data),
    syncWeather: (key, city = '上海') => api(resource(key, '/weather/sync'), 'POST', { city }),
    command: (key, id, capability, value, outcome = 'ok', actorId = null) =>
      api(resource(key, '/devices/' + encodeURIComponent(id) + '/command'), 'POST', {
        capability,
        value,
        outcome,
        ...(actorId ? { actor_id: actorId } : {}),
      }),
    resolveConflict: (key, accept) => api(resource(key, '/conflict/resolve'), 'POST', { accept }),
    history: (key, id) => api(resource(key, '/devices/' + encodeURIComponent(id) + '/history')),
    logs: (key, opts: Record<string, any> = {}) => {
      const q = new URLSearchParams();
      if (opts.limit) q.set('limit', String(opts.limit));
      if (opts.device_id) q.set('device_id', String(opts.device_id));
      if (opts.source) q.set('source', String(opts.source));
      const qs = q.toString();
      return api(resource(key, '/logs' + (qs ? '?' + qs : '')));
    },
    remove: (key, id, force = false) =>
      api(resource(key, '/devices/' + encodeURIComponent(id) + (force ? '?force=1' : '')), 'DELETE'),
    butlerChat: (key, body) => api(resource(key, '/butler/chat'), 'POST', body),
    butlerConfirm: (key, confirm_token) => api(resource(key, '/butler/confirm'), 'POST', { confirm_token }),
    setActiveMember: (key, memberId) =>
      api(resource(key, '/members/active'), 'POST', { member_id: memberId }),
    saveMember: (key, body) => api(resource(key, '/members'), 'POST', body),
    deleteMember: (key, id) => api(resource(key, '/members/' + encodeURIComponent(id)), 'DELETE'),
    memberEvent: (key, id, event) =>
      api(resource(key, '/members/' + encodeURIComponent(id) + '/event'), 'POST', { event }),
    createGuestPass: (key, body) => api(resource(key, '/guest/pass'), 'POST', body),
    revokeGuestPass: (key) => api(resource(key, '/guest/pass'), 'DELETE'),
    requestGuestAction: (key, body) => api(resource(key, '/guest/requests'), 'POST', body),
    reviewGuestRequest: (key, reqId, approve) =>
      api(resource(key, '/guest/requests/' + encodeURIComponent(reqId) + '/review'), 'POST', { approve }),
    undoChange: (key, undoId) => api(resource(key, '/undo/' + encodeURIComponent(undoId)), 'POST', {}),
    runInspection: (key) => api(resource(key, '/inspect'), 'POST', {}),
    applyInspection: (key) => api(resource(key, '/inspect/apply'), 'POST', {}),
    dismissInspection: (key) => api(resource(key, '/inspect/dismiss'), 'POST', {}),
    lookupPairing: (code, latest = false) =>
      request('/pairing/lookup?' + (latest ? 'latest=1' : 'code=' + encodeURIComponent(code))),
  };
})();
