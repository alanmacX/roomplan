'use strict';
window.homeAPI = (() => {
  let dialog = null;

  const request = async (path, method = 'GET', data) => {
    const r = await fetch('/api' + path, {
      method,
      cache: 'no-store',
      ...(data ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {})
    });
    const payload = await r.json();
    if (!r.ok) {
      const e = new Error(payload.error || '请求未能完成。');
      e.status = r.status;
      throw e;
    }
    return payload;
  };

  function signIn(allowClose = false) {
    if (dialog) return dialog;
    dialog = new Promise(resolve => {
      const d = document.createElement('dialog');
      d.className = 'demo-login glass modal-sheet';
      d.innerHTML = `
        <form class="modal-body">
          <div class="modal-head">
            <h2>选择成员身份</h2>
            ${allowClose ? '<button type="button" class="close-circle" data-cancel aria-label="关闭">✕</button>' : ''}
          </div>
          <div class="seg-bar" id="pinRoleBar">
            <button type="button" data-pin="2468" aria-pressed="true">家庭成员</button>
            <button type="button" data-pin="0000" aria-pressed="false">访客模式</button>
          </div>
          <label class="field-box">
            <span>口令</span>
            <input name="pin" type="password" value="2468" required autocomplete="current-password" placeholder="输入口令">
          </label>
          <p class="err-text" role="status"></p>
          <div class="modal-foot">
            <button type="submit" class="btn-primary" style="width:100%">进入</button>
          </div>
        </form>`;
      document.body.append(d);
      if (!allowClose) d.addEventListener('cancel', e => e.preventDefault());
      else d.addEventListener('close', () => { d.remove(); dialog = null; resolve(false); });

      const form = d.querySelector('form');
      const pinInput = form.elements.pin;
      d.querySelectorAll('[data-pin]').forEach(btn => {
        btn.onclick = () => {
          pinInput.value = btn.dataset.pin;
          d.querySelectorAll('[data-pin]').forEach(x => x.setAttribute('aria-pressed', String(x === btn)));
        };
      });
      const cancelBtn = d.querySelector('[data-cancel]');
      if (cancelBtn) cancelBtn.onclick = () => { d.close(); };

      form.onsubmit = async e => {
        e.preventDefault();
        const submitBtn = form.querySelector('[type=submit]');
        submitBtn.disabled = true;
        try {
          const res = await request('/login', 'POST', { pin: pinInput.value.trim() });
          d.close();
          d.remove();
          dialog = null;
          resolve(res);
        } catch (err) {
          d.querySelector('.err-text').textContent = err.message;
          submitBtn.disabled = false;
          pinInput.select();
        }
      };
      d.showModal();
    });
    return dialog;
  }

  const ready = location.protocol === 'file:' ? Promise.resolve(false) : (async () => {
    let status;
    try { status = await request('/status'); } catch { return false; }
    if (status.service !== 'smart-home-demo') return false;
    return status.signedIn ? status : signIn(false);
  })();

  async function api(path, method = 'GET', data) {
    try {
      return await request(path, method, data);
    } catch (err) {
      if (err.status !== 401) throw err;
      await signIn(false);
      return request(path, method, data);
    }
  }

  const resource = (key, suffix = '') => '/plans/' + key + suffix;

  return {
    ready,
    switchRole: () => signIn(true),
    status: () => request('/status'),
    types: () => api('/types'),
    registerType: body => api('/types', 'POST', body),
    get: key => api(resource(key)),
    save: (key, plan, rev, replace = false, force = false) => api(resource(key), 'PUT', { plan, rev, replace, force }),
    importPreview: (key, format, content, mode = 'merge') => api(resource(key, '/import/preview'), 'POST', { format, content, mode }),
    importBatch: (key, format, content, mode = 'merge') => api(resource(key, '/import'), 'POST', { format, content, mode }),
    exportCsvUrl: key => `/api/plans/${encodeURIComponent(key)}/export?format=csv`,
    exportJsonUrl: key => `/api/plans/${encodeURIComponent(key)}/export?format=json&download=1`,
    addDevice: (key, body) => api(resource(key, '/devices'), 'POST', body),
    updateDevice: (key, id, body) => api(resource(key, '/devices/' + encodeURIComponent(id)), 'PUT', body),
    scene: async (key, mode, opts = {}) => {
      if (opts.preview && opts.draft) {
        const result = await api(resource(key, '/scenes/' + encodeURIComponent(mode) + '/trigger'), 'POST', opts);
        return result.snapshot ?? result;
      }
      return api(resource(key, '/scene'), 'POST', { mode, ...opts });
    },
    captureScene: (key, body) => api(resource(key, '/scenes/capture'), 'POST', body),
    exitScene: (key, id) => api(resource(key, '/scenes/' + encodeURIComponent(id) + '/exit'), 'POST', {}),
    saveScene: (key, body) => api(resource(key, '/scenes'), 'POST', body),
    deleteScene: (key, id) => api(resource(key, '/scenes/' + encodeURIComponent(id)), 'DELETE'),
    resetScene: (key, id) => api(resource(key, '/scenes/' + encodeURIComponent(id) + '/reset'), 'POST', {}),
    listAutomations: key => api(resource(key, '/automations')),
    upsertAutomation: (key, payload) => api(resource(key, '/automations'), 'POST', payload),
    deleteAutomation: (key, id) => api(resource(key, '/automations/' + encodeURIComponent(id)), 'DELETE'),
    resetAutomations: key => api(resource(key, '/automations/reset'), 'POST', {}),
    environment: (key, data) => api(resource(key, '/environment'), 'POST', data),
    syncWeather: (key, city = '上海') => api(resource(key, '/weather/sync'), 'POST', { city }),
    command: (key, id, capability, value, outcome = 'ok', actorId = null) =>
      api(resource(key, '/devices/' + encodeURIComponent(id) + '/command'), 'POST', {
        capability, value, outcome, ...(actorId ? { actor_id: actorId } : {})
      }),
    resolveConflict: (key, accept) => api(resource(key, '/conflict/resolve'), 'POST', { accept }),
    history: (key, id) => api(resource(key, '/devices/' + encodeURIComponent(id) + '/history')),
    mount: (key, u, v) => api(resource(key, '/mount'), 'POST', { u, v }),
    remove: (key, id, force = false) =>
      api(resource(key, '/devices/' + encodeURIComponent(id) + (force ? '?force=1' : '')), 'DELETE'),
    butlerChat: (key, body) => api(resource(key, '/butler/chat'), 'POST', body),
    butlerConfirm: (key, confirm_token) => api(resource(key, '/butler/confirm'), 'POST', { confirm_token }),
    setMemberPreset: (key, preset) => api(resource(key, '/members/preset'), 'POST', { preset }),
    setActiveMember: (key, memberId) => api(resource(key, '/members/active'), 'POST', { member_id: memberId }),
    saveMember: (key, body) => api(resource(key, '/members'), 'POST', body),
    deleteMember: (key, id) => api(resource(key, '/members/' + encodeURIComponent(id)), 'DELETE'),
    memberEvent: (key, id, event) => api(resource(key, '/members/' + encodeURIComponent(id) + '/event'), 'POST', { event }),
    applyMemberComfort: (key, id, roomId = null) =>
      api(resource(key, '/members/' + encodeURIComponent(id) + '/apply'), 'POST', roomId ? { room_id: roomId } : {}),
    createGuestPass: (key, body) => api(resource(key, '/guest/pass'), 'POST', body),
    revokeGuestPass: key => api(resource(key, '/guest/pass'), 'DELETE'),
    requestGuestAction: (key, body) => api(resource(key, '/guest/requests'), 'POST', body),
    reviewGuestRequest: (key, reqId, approve) => api(resource(key, '/guest/requests/' + encodeURIComponent(reqId) + '/review'), 'POST', { approve }),
    undoChange: (key, undoId) => api(resource(key, '/undo/' + encodeURIComponent(undoId)), 'POST', {}),
    runInspection: key => api(resource(key, '/inspect'), 'POST', {}),
    applyInspection: key => api(resource(key, '/inspect/apply'), 'POST', {}),
    dismissInspection: key => api(resource(key, '/inspect/dismiss'), 'POST', {}),
    lookupPairing: (code, latest = false) => request('/pairing/lookup?' + (latest ? 'latest=1' : 'code=' + encodeURIComponent(code))),
  };
})();
