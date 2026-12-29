import { createApp } from 'vue';
import Studio from './frontend/studio/Studio.vue';
import { createAssetsView } from './frontend/manage/assets.js';
import { createFamilyView } from './frontend/manage/family.js';
import { createHistoryView } from './frontend/manage/history.js';
import { createAutomationEditor } from './frontend/manage/automation.ts';
'use strict';

export function createHomeManageStudio(ctx) {
  const modal = document.getElementById('manageModal');
  const stage = document.getElementById('manageStage');
  const nav = document.getElementById('manageNav');
  if (!modal || !stage || !nav) return null;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  // Discoverable Matter / HomeKit accessories (auto-registers type if needed during pairing)
  const NEARBY_DEVICES = [
    { setupCode: '3497-0112', code: 'lamp', name: '智能吸顶灯', sub: '亮度 · 色温', builtin: true },
    { setupCode: '8821-4059', code: 'ac', name: '变频空调', sub: '制冷 · 制热 · 除湿', builtin: true },
    { setupCode: '5910-3348', code: 'camera', name: '智能室内摄像头', sub: '实时画面 · 云台 · 隐私遮蔽', builtin: true },
    { setupCode: '9012-4401', code: 'lock', name: '智能门锁', sub: '门锁锁定 · 自动上锁', builtin: true },
    { setupCode: '7120-5508', code: 'outlet', name: '智能插座', sub: '通断控制 · 待机断电', builtin: true },
    { setupCode: '3381-2094', code: 'fan', name: '智能落地扇', sub: '风速 1–4 档 · 摇头', builtin: true },
    { setupCode: '4418-9920', code: 'speaker', name: '智能音箱', sub: '音量 · 静音', builtin: true },
    { setupCode: '6650-7183', code: 'vacuum', name: '扫拖机器人', sub: '自动清扫 · 回充 · 吸力', builtin: true },
    { setupCode: '6219-8340', code: 'dehumidifier', name: '新风除湿机', sub: '目标湿度 35–70%', builtin: true },
    { setupCode: '7731-9042', code: 'purifier', name: '空气净化器', sub: '风速 1–5 档 · 童锁', builtin: true },
    { setupCode: '8840-1265', code: 'floor_heat', name: '智能地暖', sub: '温控 16–32°C', builtin: true },
    { setupCode: '5142-8830', code: 'humidifier', name: '无雾加湿器', sub: '目标湿度 40–75%', builtin: true }
  ];

  const state = {
    tab: 'assets',
    search: '',
    roomFilter: '__all__',
    typeFilter: '__all__',
    statusFilter: '__all__',
    assetFilterOpen: false,
    editingId: null,
    confirmDeleteId: null,
    confirmDeleteMsg: '',
    expandedHistoryId: null,
    historyCache: new Map(),
    // Clean batch import/export drawer inside Assets
    showBatchDrawer: false,
    importFormat: 'csv',
    importMode: 'merge',
    importContent: '',
    importFileName: '',
    importPreview: null,
    importPreviewErr: '',
    // Real Matter / QR pairing flow
    pairStep: 'discover', // 'discover' | 'connecting' | 'configure'
    pairCodeInput: '',
    pairErr: '',
    pairTarget: null,
    pairRoom: null,
    pairName: '',
    // Room tab state
    roomSearch: '',
    roomZoneFilter: '__all__',
    roomStatusFilter: '__all__',
    roomFilterOpen: false,
    editingRoomId: null,
    // Studio / tab busy states
    binding: null,
    ruleBusy: false,
    memberDraft: null,
    memberBusy: false,
    // Guest pass builder
    gpPreset: 'party',
    gpRooms: [],
    gpHours: 4,
    gpWifi: 'Home_5G',
    // Global event log & 1h actor privacy view
    logsList: null,
    logsLoading: false,
    logsErr: '',
    logsFilter: 'all'
  };

  function getRooms() {
    return (ctx.getSnapshot()?.plan?.rooms || []).filter(r => !r.restricted);
  }

  function getItems() {
    return ctx.getSnapshot()?.plan?.items || [];
  }

  function open(initialTab = 'assets') {
    const snap = ctx.getSnapshot();
    if (!snap?.permissions?.canEditLayout) {
      ctx.showToast('访客模式不可编辑', true);
      return;
    }
    state.binding = null;
    previousView = null;
    listOffset = 0;
    state.tab = initialTab;
    const rooms = getRooms();
    if (!state.pairRoom || !rooms.some(r => r.id === state.pairRoom)) state.pairRoom = rooms[0]?.id || '';
    state.memberDraft = null;
    if (state.tab === 'logs') loadLogs();
    render();
    if (!modal.open) modal.showModal();
  }

  function refresh() {
    if (!modal.open || state.binding || state.tab === 'energy'
        || (state.tab === 'members' && state.memberDraft)
        || stage.querySelector('input:focus, select:focus, textarea:focus')) return;
    render();
  }

  const scopeNames = Object.fromEntries([
    ['whole_home', '全屋'], ['public', '所有公共区'], ['public_main', '公共活动区 · 不含走廊'],
    ['rest', '所有卧室'], ['work', '书房/工作区'], ['corridor', '玄关与走廊']
  ]);
  const scopes = () => [
    ...ctx.getSnapshot().rule_schema.scopes.map(key => [key, scopeNames[key]]),
    ...getRooms().map(room => [`room:${room.id}`, room.name])
  ];
  const scopeLabel = scope => Object.fromEntries(scopes())[scope] || '原有房间';

  function renderScenesTab() {
    const snap = ctx.getSnapshot();
    const scenes = snap?.scenes || {};
    const activeActs = snap?.active_activities || {};

    return `
      <div class="mg-head">
        <h3>场景</h3>
        <div class="mg-head-links">
          <button type="button" class="mg-act-btn" data-capture-scene>存当前状态</button>
          <button type="button" class="mg-pill-btn primary" data-edit-scene="__new__">+ 新建场景</button>
        </div>
      </div>

      <section class="mg-card">
        <div class="mg-scene-list">
          ${Object.entries(scenes).map(([sid, sc]) => {
            const isActiveAct = Boolean(activeActs[sid]);
            const grpCnt = (sc.group_actions || []).length;
            const extraCnt = (sc.actions || []).length;
            const subParts = [];
            if (grpCnt > 0) subParts.push(`${grpCnt} 项批量动作`);
            if (extraCnt > 0) subParts.push(`${extraCnt} 项设备动作`);
            const hasAutoTrigger = Boolean(sc.auto_trigger) || Boolean(sc.program?.blocks?.blocks?.some(n => n.type === 'when'));
            const isBuiltinStage = ['arriving', 'home', 'away', 'sleep'].includes(sid);
            const trigBadge = isBuiltinStage
              ? '<span class="mg-badge info">边界自动</span>'
              : (hasAutoTrigger ? '<span class="mg-badge ok">自动触发</span>' : '<span class="mg-badge muted">手动</span>');
            const summaryLine = sc.description || subParts.join(' · ');
            return `
            <div class="mg-scene-row">
              <div>
                <div class="mg-asset-title">
                  <strong>${esc(sc.name || sid)}</strong>
                  ${sc.builtin && !isBuiltinStage ? '<span class="mg-badge muted">默认</span>' : (!sc.builtin && sc.pinned ? '<span class="mg-badge info">已置顶</span>' : '')}
                  ${trigBadge}
                </div>
                ${summaryLine ? `<p class="mg-muted">${esc(summaryLine)}</p>` : ''}
              </div>
              <div class="mg-asset-acts">
                ${isActiveAct ? `<button type="button" class="mg-act-btn is-on" data-exit-scene="${esc(sid)}">退出还原</button>` : `<button type="button" class="mg-act-btn" data-run-scene="${esc(sid)}">运行</button>`}
                <button type="button" class="mg-act-btn" data-edit-scene="${esc(sid)}">编辑</button>
                ${sc.builtin ? '' : `<button type="button" class="mg-act-btn danger" data-del-scene="${esc(sid)}">删除</button>`}
              </div>
            </div>`;
          }).join('')}
        </div>
      </section>`;
  }

  const { renderAssetsTab, renderPairTab } = createAssetsView({ ctx, state, esc, getItems, getRooms, NEARBY_DEVICES });
  const { renderRoomsTab, renderMembersTab, renderGuestTab, defaultMemberDraft, getMembers, formatRangeVal } = createFamilyView({ ctx, state, esc, getRooms, getItems });
  const { loadLogs, renderLogsTab } = createHistoryView({ ctx, state, esc, render });
  const { renderAutomationsTab } = createAutomationEditor({ ctx, state, esc, stage, render, getItems, getRooms, scopeLabel });

  let previousView = null;
  let listOffset = 0;

  let studioApp = null;
  let studioVm = null;
  let studioMountKey = '';

  function unmountStudio() {
    if (studioApp) {
      studioApp.unmount();
      studioApp = null;
      studioVm = null;
      studioMountKey = '';
    }
  }

  function mountNativeStudio(body, isEnergy) {
    const id = isEnergy ? '' : state.binding || '';
    const mountKey = `${ctx.getKey()}:${state.tab}:${id}`;
    const existing = body.querySelector('.studio-mount');
    if (studioApp && studioMountKey === mountKey && existing) return;
    unmountStudio();
    const mountEl = document.createElement('div');
    mountEl.className = 'studio-mount';
    body.replaceChildren(mountEl);
    studioMountKey = mountKey;
    studioApp = createApp(Studio, {
      plan: ctx.getKey(),
      tab: state.tab,
      id: id || undefined,
      inline: true,
      onBack: () => openCanvas(null),
      onTemplate: (tplKey) => {
        studioVm?.applyRows?.(sceneTemplate(tplKey));
      },
      onSaved: async () => {
        const key = ctx.getKey(),
          curId = state.binding;
        try {
          const next = await ctx.api.get(key);
          if (key !== ctx.getKey()) return;
          ctx.applySnapshot(next, false);
          ctx.showToast('已保存');
          if (state.binding === curId) openCanvas(null);
        } catch (error) {
          ctx.showToast(error.message, true);
        }
      },
      onToast: (msg, isErr) => ctx.showToast(msg, Boolean(isErr)),
    });
    studioVm = studioApp.mount(mountEl);
  }

  function render() {
    nav.querySelectorAll('[data-tab]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.tab === state.tab));
    });

    const pages = {
      energy: () => '<div class="mg-head"><h3>用电</h3></div>',
      assets: renderAssetsTab, pair: renderPairTab, scenes: renderScenesTab,
      automations: renderAutomationsTab, rooms: renderRoomsTab,
      members: renderMembersTab, guest: renderGuestTab, logs: renderLogsTab
    };
    modal.dataset.tab = state.tab;
    const isStudioInline = Boolean(state.binding);
    const isEnergy = state.tab === 'energy';
    stage.classList.toggle('is-studio-inline', isStudioInline);

    const body = stage.querySelector('.manage-scroll');
    const editing = Boolean(state.binding);

    if (isStudioInline || isEnergy) {
      if (isEnergy) {
        const hdr = document.createElement('div');
        hdr.className = 'mg-head';
        hdr.innerHTML = '<h3>用电</h3>';
        stage.querySelector('.manage-heading').replaceChildren(hdr);
      } else {
        stage.querySelector('.manage-heading').replaceChildren();
      }
      mountNativeStudio(body, isEnergy);
      previousView = { tab: state.tab, editing };
      return;
    }

    unmountStudio();
    const page = document.createElement('template');
    page.innerHTML = pages[state.tab]();
    const header = page.content.querySelector('.mg-head');
    stage.querySelector('.manage-heading').replaceChildren(...(header ? [header] : []));
    let offset = body.scrollTop;
    if (previousView?.tab !== state.tab) {
      listOffset = 0;
      offset = 0;
    } else if (editing !== previousView.editing) {
      if (editing) listOffset = offset;
      offset = editing ? 0 : listOffset;
    }
    const focus = stage.contains(document.activeElement) ? document.activeElement : null;
    const controls = () => [...body.querySelectorAll('input, select, button')];
    const position = controls().indexOf(focus);
    body.replaceChildren(page.content);
    if (position !== -1 && previousView?.tab === state.tab && previousView.editing === editing) {
      const next = controls()[position];
      if (next?.tagName === focus.tagName && next.name === focus.name) next.focus({ preventScroll: true });
    }
    body.scrollTop = offset;
    previousView = { tab: state.tab, editing };

    wireDropzone();
  }

  function startPairing(target) {
    state.pairTarget = target;
    state.pairErr = '';
    state.pairStep = 'connecting';
    const rooms = getRooms();
    const rObj = rooms.find(r => r.id === state.pairRoom) || rooms[0];
    state.pairRoom = rObj?.id || '';
    state.pairName = rObj ? `${ctx.shortRoomLabel(rObj)}${target.name}` : target.name;
    render();
    setTimeout(() => {
      if (state.pairStep === 'connecting') {
        state.pairStep = 'configure';
        render();
      }
    }, 520);
  }

  async function runImportPreview() {
    const raw = state.importContent.trim();
    if (!raw) { state.importPreview = null; state.importPreviewErr = ''; render(); return; }
    try {
      state.importPreviewErr = '';
      state.importPreview = await ctx.api.importPreview(ctx.getKey(), state.importFormat, raw, state.importMode);
    } catch (err) {
      state.importPreview = null;
      state.importPreviewErr = err.message;
    }
    render();
  }

  function handleImportFile(file) {
    if (!file) return;
    state.importFormat = (file.name.toLowerCase().endsWith('.json') || file.type.includes('json')) ? 'json' : 'csv';
    state.importFileName = file.name;
    const reader = new FileReader();
    reader.onload = () => { state.importContent = String(reader.result || ''); runImportPreview(); };
    reader.readAsText(file);
  }

  let scanStream = null;
  let scanRaf = 0;

  function stopCameraScan() {
    if (scanRaf) { cancelAnimationFrame(scanRaf); scanRaf = 0; }
    if (scanStream) { scanStream.getTracks().forEach(tr => tr.stop()); scanStream = null; }
  }

  modal.addEventListener('close', stopCameraScan);

  async function resolveScannedRaw(rawText) {
    const m = String(rawText || '').match(/(\d{4}-?\d{4})/);
    if (!m) { state.pairErr = '未能从二维码识别到配对码'; render(); return; }
    try {
      const dev = await ctx.api.lookupPairing(m[1], false);
      stopCameraScan();
      startPairing({ setupCode: dev.setup_code, code: dev.code, name: dev.name, category: dev.category, capabilities: dev.capabilities, cap: dev.cap });
    } catch (err) { state.pairErr = err.message; render(); }
  }

  async function startLiveQrCamera() {
    stopCameraScan();
    const vid = document.getElementById('mgScanVideo');
    const hint = document.getElementById('mgScanHint');
    if (!vid || !navigator.mediaDevices?.getUserMedia) {
      state.pairErr = '无法开启摄像头，可传图或输配对码';
      render();
      return;
    }
    try {
      scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      vid.srcObject = scanStream;
      vid.hidden = false;
      if (hint) hint.textContent = '请将二维码对准取景框…';
      if ('BarcodeDetector' in window) {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const tickScan = async () => {
          if (!scanStream || !modal.open) return;
          try {
            const codes = await detector.detect(vid);
            if (codes.length && codes[0].rawValue) {
              await resolveScannedRaw(codes[0].rawValue);
              return;
            }
          } catch {}
          scanRaf = requestAnimationFrame(tickScan);
        };
        scanRaf = requestAnimationFrame(tickScan);
      }
    } catch {
      state.pairErr = '未开摄像头权限，可传图或输配对码';
      render();
    }
  }

  function wireDropzone() {
    const qrInp = document.getElementById('mgQrFileInput');
    if (qrInp) {
      qrInp.onchange = async () => {
        const f = qrInp.files?.[0];
        qrInp.value = '';
        if (!f) return;
        if (!('BarcodeDetector' in window)) { state.pairErr = '暂不支持识图，请直接输 8 位配对码'; render(); return; }
        try {
          const bmp = await createImageBitmap(f);
          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          const res = await detector.detect(bmp);
          if (res.length && res[0].rawValue) await resolveScannedRaw(res[0].rawValue);
          else { state.pairErr = '图片中未识别到二维码'; render(); }
        } catch { state.pairErr = '二维码图片解析失败'; render(); }
      };
    }
    const dz = document.getElementById('mgDropzone');
    const fi = document.getElementById('mgFileInput');
    if (!dz || !fi) return;
    dz.onclick = () => fi.click();
    fi.onchange = () => { handleImportFile(fi.files?.[0]); fi.value = ''; };
    dz.ondragover = e => { e.preventDefault(); dz.classList.add('is-dragover'); };
    dz.ondragleave = () => dz.classList.remove('is-dragover');
    dz.ondrop = e => { e.preventDefault(); dz.classList.remove('is-dragover'); handleImportFile(e.dataTransfer?.files?.[0]); };
  }

  function downloadTemplate(fmt) {
    const rooms = getRooms();
    const r1 = rooms[0]?.name || '客厅';
    const r2 = rooms[1]?.name || '书房';
    const content = `id,name,type,room,power,level\ndesk-lamp-1,${r2}台灯,lamp,${r2},true,80\nliving-curtain-2,${r1}纱帘,curtain,${r1},,\n`;
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `home-devices.${fmt}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  nav.onclick = e => {
    const b = e.target.closest('[data-tab]');
    if (!b || state.ruleBusy) return;
    state.binding = null;
    state.tab = b.dataset.tab;
    if (state.tab === 'pair') { state.pairStep = 'discover'; state.pairErr = ''; }
    if (state.tab === 'logs') loadLogs();
    render();
  };

  stage.addEventListener('input', e => {
    if (state.ruleBusy) return;
    if (state.memberDraft && e.target.form?.id === 'mgMemberForm') {
      state.memberDraft[e.target.name] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      e.target.setCustomValidity?.('');
      if (e.target.type === 'range') {
        const badge = e.target.form.querySelector(`[data-mf-val="${e.target.name}"]`);
        if (badge) badge.textContent = formatRangeVal(e.target.name, e.target.value);
      }
    } else if (e.target.id === 'mgSearchInput') {
      state.search = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const el = document.getElementById('mgSearchInput');
      if (el) { el.focus(); el.setSelectionRange(pos, pos); }
    } else if (e.target.id === 'mgRoomSearch') {
      state.roomSearch = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const el = document.getElementById('mgRoomSearch');
      if (el) { el.focus(); el.setSelectionRange(pos, pos); }
    } else if (e.target.id === 'mgPairCode') {
      state.pairCodeInput = e.target.value;
    } else if (e.target.id === 'mgPairName') {
      state.pairName = e.target.value;
    } else if (e.target.matches('[data-dev-cap-range]')) {
      const out = e.target.nextElementSibling;
      if (out) out.textContent = e.target.value + (e.target.dataset.unit || '');
    } else if (e.target.id === 'mgGpHours') {
      state.gpHours = Number(e.target.value) || 4;
    } else if (e.target.id === 'mgGpWifi') {
      state.gpWifi = e.target.value;
    }
  });

  stage.addEventListener('change', async e => {
    if (state.ruleBusy) return;
    if (e.target.matches('[data-dev-cap-range]')) {
      const did = e.target.dataset.devCapRange;
      const cap = e.target.dataset.cap;
      const val = Number(e.target.value);
      try {
        const res = await ctx.api.command(ctx.getKey(), did, cap, val, 'ok', ctx.getSnapshot()?.active_member_id);
        ctx.applySnapshot(res.snapshot, false);
        render();
      } catch (err) {
        ctx.showToast(err.message, true);
        render();
      }
    } else if (e.target.matches('[data-member-photo]') && state.memberDraft) {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = 256;
          canvas.height = 256;
          const g = canvas.getContext('2d');
          const side = Math.min(img.width, img.height);
          const sx = (img.width - side) / 2;
          const sy = (img.height - side) / 2;
          g.drawImage(img, sx, sy, side, side, 0, 0, 256, 256);
          if (state.memberDraft) {
            state.memberDraft.avatar_url = canvas.toDataURL('image/jpeg', 0.84);
            render();
          }
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    }
  });

  async function updateMembers(request, message, closeDraft = false) {
    if (state.memberBusy || ctx.getSnapshot()?.role === 'guest') return;
    const key = ctx.getKey();
    state.memberBusy = true;
    const submit = stage.querySelector('#mgMemberForm [type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const res = await request(key);
      if (ctx.getKey() !== key || ctx.getSnapshot()?.role === 'guest') return;
      if (closeDraft) state.memberDraft = null;
      ctx.applySnapshot(res.snapshot ?? res, false);
      ctx.showToast(res.explanation || message);
    } catch {
      ctx.showToast('暂时没能更新，请再试一次', true);
    } finally {
      state.memberBusy = false;
      if (modal.open && state.tab === 'members') render();
    }
  }

  function sceneTemplate(k) {
    let title;
    const items = getItems();
    let rows = [];
    const livingLamp = items.find(x => x.type === 'lamp' && ctx.roomOfPlanItem(x)?.id === 'living') || items.find(x => x.type === 'lamp');
    const livingAc = items.find(x => x.type === 'ac' && ctx.roomOfPlanItem(x)?.id === 'living') || items.find(x => x.type === 'ac');
    const curtain = items.find(x => x.type === 'curtain' && ctx.roomOfPlanItem(x)?.id === 'living');
    const studyLamp = items.find(x => x.type === 'lamp' && ['study', 'bed3'].includes(ctx.roomOfPlanItem(x)?.id)) || livingLamp;
    if (k === 'movie') {
      title = '客厅观影';
      rows = [
        ...(livingLamp ? [{ deviceId: livingLamp.id, delay_sec: 0, caps: { power: false } }] : []),
        ...(curtain ? [{ deviceId: curtain.id, delay_sec: 0, caps: { position: 0 } }] : []),
        ...(livingAc ? [{ deviceId: livingAc.id, delay_sec: 0, caps: { power: true, target: 25 } }] : [])
      ];
    } else if (k === 'reading') {
      title = '书房看书';
      rows = [...(studyLamp ? [{ deviceId: studyLamp.id, delay_sec: 0, caps: { power: true, level: 85, color_temp: '自然光' } }] : [])];
    } else if (k === 'hosting') {
      title = '客厅会客';
      rows = [
        ...(livingLamp ? [{ deviceId: livingLamp.id, delay_sec: 0, caps: { power: true, level: 90, color_temp: '自然光' } }] : []),
        ...(curtain ? [{ deviceId: curtain.id, delay_sec: 0, caps: { position: 85 } }] : []),
        ...(livingAc ? [{ deviceId: livingAc.id, delay_sec: 0, caps: { power: true, target: 24 } }] : [])
      ];
    } else if (k === 'nap') {
      title = '午休';
      rows = [
        ...(livingLamp ? [{ deviceId: livingLamp.id, delay_sec: 10, caps: { power: false } }] : []),
        ...(curtain ? [{ deviceId: curtain.id, delay_sec: 0, caps: { position: 0 } }] : [])
      ];
    }
    return { title, rows };
  }

  function openCanvas(id) {
    state.binding = id;
    render();
  }

  stage.addEventListener('click', e => {
    const button = e.target.closest('[data-rule-edit],[data-rule-new],[data-edit-scene],[data-canvas-back]');
    if (!button) return;
    e.stopImmediatePropagation();
    openCanvas(button.hasAttribute('data-canvas-back') ? null : button.dataset.editScene || button.closest('[data-rule-id]')?.dataset.ruleId || '__new__');
  }, true);

  stage.addEventListener('click', async e => {
    const t = e.target;
    if (state.ruleBusy) return;

    const goTab = t.closest('[data-go-tab]');
    if (goTab) { state.tab = goTab.dataset.goTab; state.pairStep = 'discover'; render(); return; }

    if (t.closest('[data-asset-filter-toggle]')) {
      state.assetFilterOpen = !state.assetFilterOpen;
      render();
      return;
    }
    const tf = t.closest('[data-type-filter]');
    if (tf) { state.typeFilter = tf.dataset.typeFilter; render(); return; }
    const sf = t.closest('[data-status-filter]');
    if (sf) { state.statusFilter = sf.dataset.statusFilter; render(); return; }
    if (t.closest('[data-reset-asset-filters]')) {
      state.typeFilter = '__all__';
      state.roomFilter = '__all__';
      state.statusFilter = '__all__';
      render();
      return;
    }
    const rf = t.closest('[data-room-filter]');
    if (rf) { state.roomFilter = rf.dataset.roomFilter; render(); return; }
    if (state.assetFilterOpen && !t.closest('.mg-filter-wrap')) {
      state.assetFilterOpen = false;
      render();
    }
    if (t.closest('[data-room-filter-toggle]')) {
      state.roomFilterOpen = !state.roomFilterOpen;
      render();
      return;
    }
    const rzf = t.closest('[data-rm-zone-filter]');
    if (rzf) { state.roomZoneFilter = rzf.dataset.rmZoneFilter; render(); return; }
    const rsf = t.closest('[data-rm-status-filter]');
    if (rsf) { state.roomStatusFilter = rsf.dataset.rmStatusFilter; render(); return; }
    if (t.closest('[data-reset-room-filters]')) {
      state.roomZoneFilter = '__all__';
      state.roomStatusFilter = '__all__';
      render();
      return;
    }
    if (state.roomFilterOpen && !t.closest('.mg-filter-wrap')) {
      state.roomFilterOpen = false;
      render();
    }

    if (t.closest('[data-toggle-batch]')) { state.showBatchDrawer = !state.showBatchDrawer; render(); return; }
    const dlTpl = t.closest('[data-dl-tpl]');
    if (dlTpl) { downloadTemplate(dlTpl.dataset.dlTpl); return; }
    if (t.closest('[data-clear-import]')) {
      state.importContent = ''; state.importFileName = ''; state.importPreview = null; state.importPreviewErr = '';
      render(); return;
    }
    if (t.closest('[data-commit-import]')) {
      try {
        const res = await ctx.api.importBatch(ctx.getKey(), state.importFormat, state.importContent, state.importMode);
        state.importContent = ''; state.importFileName = ''; state.importPreview = null; state.showBatchDrawer = false;
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast(`已导入 ${res.imported} 项`);
        render();
      } catch (err) { state.importPreviewErr = err.message; render(); }
      return;
    }

    // Asset row actions
    const loc = t.closest('[data-locate-dev]');
    if (loc) { modal.close(); ctx.focusDevice(loc.dataset.locateDev); return; }
    const hist = t.closest('[data-hist-dev]');
    if (hist) {
      const did = hist.dataset.histDev;
      state.expandedHistoryId = state.expandedHistoryId === did ? null : did;
      render();
      if (state.expandedHistoryId === did) {
        try {
          const res = await ctx.api.history(ctx.getKey(), did);
          state.historyCache.set(did, res.events || []);
          render();
        } catch (err) { ctx.showToast(err.message, true); }
      }
      return;
    }
    const editBtn = t.closest('[data-edit-dev]');
    if (editBtn) { state.editingId = state.editingId === editBtn.dataset.editDev ? null : editBtn.dataset.editDev; render(); return; }
    const saveEdit = t.closest('[data-save-edit]');
    if (saveEdit) {
      const did = saveEdit.dataset.saveEdit;
      const inp = document.getElementById(`mgEditName-${did}`);
      if (!inp) return;
      try {
        const res = await ctx.api.updateDevice(ctx.getKey(), did, { name: inp.value.trim() });
        state.editingId = null;
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast('已保存');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const moveRm = t.closest('[data-edit-room-pick]');
    if (moveRm) {
      try {
        const res = await ctx.api.updateDevice(ctx.getKey(), moveRm.dataset.editRoomPick, { room_id: moveRm.dataset.rid });
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast('已移至新房间');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const capSetBtn = t.closest('[data-dev-cap-set]');
    if (capSetBtn && !capSetBtn.disabled) {
      const rawVal = capSetBtn.dataset.val;
      const parsedVal = rawVal === 'true' ? true : rawVal === 'false' ? false : rawVal;
      try {
        const res = await ctx.api.command(
          ctx.getKey(),
          capSetBtn.dataset.devCapSet,
          capSetBtn.dataset.cap,
          parsedVal,
          'ok',
          ctx.getSnapshot()?.active_member_id,
        );
        ctx.applySnapshot(res.snapshot, false);
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const pobBtn = t.closest('[data-edit-pob]');
    if (pobBtn) {
      const pob = pobBtn.dataset.pob;
      const lbl = { off: '保持关闭', restore: '恢复断电前', on: '通电即开' }[pob] || pob;
      try {
        const res = await ctx.api.updateDevice(ctx.getKey(), pobBtn.dataset.editPob, { power_on_behavior: pob });
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast(`通电恢复已设为${lbl}`);
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const faultBtn = t.closest('[data-edit-fault]');
    if (faultBtn) {
      try {
        const res = await ctx.api.updateDevice(ctx.getKey(), faultBtn.dataset.editFault, { sim_fault: faultBtn.dataset.fault });
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast(faultBtn.dataset.fault === 'ok' ? '已恢复正常在线' : faultBtn.dataset.fault === 'offline' ? '已设为模拟离线' : '已设为模拟超时');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const pinBtn = t.closest('[data-edit-pin]');
    if (pinBtn) {
      const pin = pinBtn.dataset.pin === '1';
      try {
        const res = await ctx.api.updateDevice(ctx.getKey(), pinBtn.dataset.editPin, { pin_manual: pin });
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast(pin ? '已开启手动锁定保护' : '已允许自动联动');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const delBtn = t.closest('[data-del-dev]');
    if (delBtn) {
      const did = delBtn.dataset.delDev;
      try {
        const next = await ctx.api.remove(ctx.getKey(), did, false);
        state.confirmDeleteId = null;
        ctx.applySnapshot(next, false);
        ctx.showToast('已移除');
        render();
      } catch (err) {
        if (err.status === 409) { state.confirmDeleteId = did; state.confirmDeleteMsg = err.message; render(); }
        else ctx.showToast(err.message, true);
      }
      return;
    }
    if (t.closest('[data-cancel-del]')) { state.confirmDeleteId = null; render(); return; }
    const forceDel = t.closest('[data-force-del]');
    if (forceDel) {
      try {
        const next = await ctx.api.remove(ctx.getKey(), forceDel.dataset.forceDel, true);
        state.confirmDeleteId = null;
        ctx.applySnapshot(next, false);
        ctx.showToast('已移除');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }

    // Pairing flow (Real Camera QR Scan / 8-Digit Code Lookup)
    if (t.closest('[data-camera-scan]')) {
      startLiveQrCamera();
      return;
    }
    const quickPair = t.closest('[data-pair-quick]');
    if (quickPair) {
      const target = NEARBY_DEVICES.find(d => d.setupCode === quickPair.dataset.pairQuick);
      if (target) startPairing(target);
      return;
    }
    if (t.closest('[data-pair-by-code]')) {
      const cleaned = state.pairCodeInput.replace(/[^0-9]/g, '');
      if (cleaned.length < 4) { state.pairErr = '请输入 8 位配对码'; render(); return; }
      try {
        const dev = await ctx.api.lookupPairing(cleaned, false);
        startPairing({ setupCode: dev.setup_code, code: dev.code, name: dev.name, category: dev.category, capabilities: dev.capabilities, cap: dev.cap });
      } catch (err) { state.pairErr = err.message; render(); }
      return;
    }
    const pairRm = t.closest('[data-pair-room]');
    if (pairRm) {
      state.pairRoom = pairRm.dataset.pairRoom;
      const rObj = getRooms().find(r => r.id === state.pairRoom);
      if (rObj && state.pairTarget) state.pairName = `${ctx.shortRoomLabel(rObj)}${state.pairTarget.name}`;
      render();
      return;
    }
    if (t.closest('[data-pair-reset]')) { state.pairStep = 'discover'; state.pairTarget = null; state.pairErr = ''; render(); return; }
    if (t.closest('[data-pair-place]') || t.closest('[data-pair-finish]')) {
      const target = state.pairTarget;
      if (!target) return;
      const pickInSpace = Boolean(t.closest('[data-pair-place]'));
      try {
        const curTypes = ctx.getTypes() || {};
        if (!curTypes[target.code] && (target.capabilities || target.cap)) {
          const capList = Array.isArray(target.capabilities) && target.capabilities.length
            ? target.capabilities
            : [
                { key: 'power', label: '电源', kind: 'bool', default: false },
                { key: target.cap.key, label: target.cap.label, kind: 'range', min: target.cap.min, max: target.cap.max, unit: target.cap.unit }
              ];
          const tRes = await ctx.api.registerType({
            code: target.code, name: target.name, category: target.category || 'appliance', w: 42, h: 38,
            capabilities: capList
          });
          ctx.setTypes(tRes.types);
        }
        const devName = state.pairName.trim() || target.name;
        const devRoom = state.pairRoom;
        state.pairStep = 'discover';
        state.pairTarget = null;
        state.pairCodeInput = '';
        if (pickInSpace && ctx.startDevicePlacement) {
          modal.close();
          ctx.startDevicePlacement({ type: target.code, name: devName, room_id: devRoom });
          return;
        }
        const res = await ctx.api.addDevice(ctx.getKey(), {
          room_id: devRoom,
          type: target.code,
          name: devName
        });
        state.tab = 'assets';
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast(`已添加「${res.item.name}」`);
        render();
      } catch (err) { state.pairErr = err.message; render(); }
      return;
    }

    // Scene list actions
    if (t.closest('[data-capture-scene]')) {
      try {
        const res = await ctx.api.captureScene(ctx.getKey(), {});
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast(`已保存「${res.scene.name}」`);
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const exitSc = t.closest('[data-exit-scene]');
    if (exitSc) {
      try {
        const res = await ctx.api.exitScene(ctx.getKey(), exitSc.dataset.exitScene);
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast('已退出并恢复之前状态');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const runSc = t.closest('[data-run-scene]');
    if (runSc) {
      try { ctx.applySnapshot(await ctx.api.scene(ctx.getKey(), runSc.dataset.runScene, { actor_id: ctx.getSnapshot().active_member_id }), false); ctx.showToast('已运行'); render(); }
      catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const delSc = t.closest('[data-del-scene]');
    if (delSc) {
      try { ctx.applySnapshot(await ctx.api.deleteScene(ctx.getKey(), delSc.dataset.delScene), false); ctx.showToast('已删除'); render(); }
      catch (err) { ctx.showToast(err.message, true); }
      return;
    }

    // Rooms
    const locRm = t.closest('[data-locate-room]');
    if (locRm) { modal.close(); ctx.focusRoom?.(locRm.dataset.locateRoom); return; }
    const editRm = t.closest('[data-edit-room]');
    if (editRm) {
      state.editingRoomId = state.editingRoomId === editRm.dataset.editRoom ? null : editRm.dataset.editRoom;
      render();
      return;
    }
    const saveRmName = t.closest('[data-save-room-name]');
    if (saveRmName) {
      const rid = saveRmName.dataset.saveRoomName;
      const inp = document.getElementById(`mgRoomName-${rid}`);
      if (!inp) return;
      try {
        const next = await ctx.api.environment(ctx.getKey(), { update_room: { room: rid, name: inp.value.trim() } });
        ctx.applySnapshot(next, false);
        ctx.showToast('房间名称已保存');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const setRmZone = t.closest('[data-set-room-zone]');
    if (setRmZone) {
      const [rid, zone] = setRmZone.dataset.setRoomZone.split(':');
      try {
        const next = await ctx.api.environment(ctx.getKey(), { update_room: { room: rid, zone } });
        ctx.applySnapshot(next, false);
        ctx.showToast('空间分区已更新');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const rmOff = t.closest('[data-room-all-off]');
    if (rmOff && !rmOff.disabled) {
      try {
        const next = await ctx.api.environment(ctx.getKey(), { turn_off_room: rmOff.dataset.roomAllOff });
        ctx.applySnapshot(next, false);
        ctx.showToast(next.last_explanation || '已关闭本房间运行设备');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const setRmPriv = t.closest('[data-set-room-private]');
    if (setRmPriv) {
      const [rid, pStr] = setRmPriv.dataset.setRoomPrivate.split(':');
      const isPriv = pStr === '1';
      try {
        const next = await ctx.api.environment(ctx.getKey(), { update_room: { room: rid, private: isPriv } });
        ctx.applySnapshot(next, false);
        ctx.showToast(isPriv ? '已设为隐私房间，访客不可见' : '已对访客开放');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const setDnd = t.closest('[data-set-dnd]');
    if (setDnd) {
      const [rid, onStr] = setDnd.dataset.setDnd.split(':');
      const cur = Boolean(getRooms().find(r => r.id === rid)?.sleep);
      if (cur !== (onStr === '1')) {
        try { ctx.applySnapshot(await ctx.api.environment(ctx.getKey(), { toggle_sleep_room: rid }), false); render(); }
        catch (err) { ctx.showToast(err.message, true); }
      }
      return;
    }
    const relRm = t.closest('[data-rel-room]');
    if (relRm) {
      try { ctx.applySnapshot(await ctx.api.environment(ctx.getKey(), { release_override: relRm.dataset.relRoom }), false); render(); }
      catch (err) { ctx.showToast(err.message, true); }
      return;
    }

    // Members
    const memberBtn = t.closest('[data-member-new], [data-member-edit], [data-member-del], [data-member-avatar], [data-member-cancel], [data-mf-pick]');
    if (memberBtn) {
      if (state.memberBusy || ctx.getSnapshot()?.role === 'guest') return;
      const { memberEdit, memberDel, memberAvatar, mfPick } = memberBtn.dataset;
      if (mfPick && state.memberDraft) {
        const sep = mfPick.indexOf(':');
        state.memberDraft[mfPick.slice(0, sep)] = mfPick.slice(sep + 1);
        render();
      } else if (memberAvatar !== undefined && state.memberDraft) {
        state.memberDraft.avatar_url = memberAvatar;
        render();
      } else if (memberDel !== undefined) {
        if (getMembers().length <= 1) return;
        await updateMembers(key => ctx.api.deleteMember(key, memberDel), '已移除成员', String(state.memberDraft?.id) === memberDel);
      } else if (memberBtn.hasAttribute('data-member-cancel')) {
        state.memberDraft = null;
        render();
      } else {
        const activeId = String(ctx.getSnapshot()?.active_member_id ?? '');
        const existing = getMembers().find(mb => String(mb.id) === memberEdit);
        if (memberEdit !== undefined && (!existing || String(existing.id) !== activeId)) {
          ctx.showToast('只能编辑当前登录成员的个人偏好', true);
          return;
        }
        state.memberDraft = defaultMemberDraft(getRooms(), existing || null);
        render();
        stage.querySelector('#mgMemberForm [name="name"]')?.focus();
      }
      return;
    }

    // Guest Pass tab
    const gpPre = t.closest('[data-gp-preset]');
    if (gpPre) {
      const k = gpPre.dataset.gpPreset;
      state.gpPreset = k;
      const rms = getRooms();
      if (k === 'stay') { state.gpHours = 48; state.gpRooms = rms.filter(r => r.zone === 'public' || r.zone === 'guest').map(r => r.id); }
      else if (k === 'service') { state.gpHours = 2; state.gpRooms = rms.filter(r => r.zone === 'public').map(r => r.id); }
      else { state.gpHours = 4; state.gpRooms = rms.filter(r => r.zone === 'public').map(r => r.id); }
      render();
      return;
    }
    const gpRm = t.closest('[data-gp-room]');
    if (gpRm) {
      const rid = gpRm.dataset.gpRoom;
      if (state.gpRooms.includes(rid)) state.gpRooms = state.gpRooms.filter(x => x !== rid);
      else state.gpRooms = [...state.gpRooms, rid];
      render();
      return;
    }
    if (t.closest('[data-gp-create]')) {
      try {
        const res = await ctx.api.createGuestPass(ctx.getKey(), {
          preset: state.gpPreset,
          allowed_rooms: state.gpRooms,
          hours: state.gpHours,
          wifi_note: state.gpWifi
        });
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast(`已生成口令 ${res.guest_pass.pin}`);
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    if (t.closest('[data-gp-revoke]')) {
      try {
        ctx.applySnapshot(await ctx.api.revokeGuestPass(ctx.getKey()), false);
        ctx.showToast('已结束访客接待');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const gpCopy = t.closest('[data-gp-copy-pin]');
    if (gpCopy) {
      const pin = gpCopy.dataset.gpCopyPin;
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(pin);
      } catch {}
      ctx.showToast(`已复制口令 ${pin}`);
      return;
    }
    const gpTry = t.closest('[data-gp-try-pin]');
    if (gpTry) {
      const pin = gpTry.dataset.gpTryPin;
      try {
        await ctx.api.loginGuestPin(pin);
        modal.close();
        const snap = await ctx.api.get(ctx.getKey());
        ctx.applySnapshot(snap, false);
        ctx.showToast('已进入访客通行证视角');
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const gpRev = t.closest('[data-gp-review]');
    if (gpRev) {
      const [reqId, okStr] = gpRev.dataset.gpReview.split(':');
      try {
        const res = await ctx.api.reviewGuestRequest(ctx.getKey(), reqId, okStr === '1');
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast(okStr === '1' ? '已单次放行' : '已婉拒');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const logFilter = t.closest('[data-log-filter]');
    if (logFilter) {
      state.logsFilter = logFilter.dataset.logFilter;
      render();
      return;
    }
    const logUndo = t.closest('[data-log-undo]');
    if (logUndo) {
      try {
        const res = await ctx.api.undoChange(ctx.getKey(), logUndo.dataset.logUndo);
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast(res.restored || '已撤回操作');
        loadLogs();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    if (t.closest('[data-switch-role]')) {
      modal.close();
      await ctx.switchRole?.();
    }
  });

  stage.addEventListener('submit', async e => {
    if (e.target.id === 'mgMemberForm') {
      e.preventDefault();
      const draft = state.memberDraft;
      if (!draft || state.memberBusy) return;
      const fields = e.target.elements;
      const name = fields.name.value.trim();
      if (!name) {
        fields.name.setCustomValidity('请输入姓名');
        fields.name.reportValidity();
        return;
      }
      const payload = {
        ...(draft.id != null ? { id: draft.id } : {}),
        name,
        avatar_color: draft.avatar_color || 'blue',
        avatar_url: draft.avatar_url || '',
        bedroom_id: draft.bedroom_id || '',
        pref_temp: fields.pref_temp.valueAsNumber,
        sleep_temp: fields.sleep_temp.valueAsNumber,
        ac_fan: draft.ac_fan || '自动',
        sleep_ac_fan: draft.sleep_ac_fan || '静音',
        light_temp: draft.light_temp || '自然光',
        light_level: Number(fields.light_level.value),
        sleep_nightlight: Number(fields.sleep_nightlight.value),
        sleep_curtain: Number(draft.sleep_curtain ?? 0),
        wake_curtain: Number(fields.wake_curtain.value),
        wake_light_level: Number(draft.wake_light_level ?? 45),
        bedtime: fields.bedtime.value || '23:00',
        waketime: fields.waketime.value || '07:30',
        auto_schedule: Boolean(fields.auto_schedule.checked),
        late_return_level: Number(draft.late_return_level ?? 20),
        auto_off_on_leave: Boolean(fields.auto_off_on_leave.checked),
        favorite_scenes: Array.isArray(draft.favorite_scenes) ? draft.favorite_scenes : []
      };
      await updateMembers(key => ctx.api.saveMember(key, payload), '已保存个人偏好', true);
    }
  });

  async function openWithPairCode(codeStr) {
    open('pair');
    await resolveScannedRaw(codeStr);
  }

  function openMemberEditor(memberId) {
    open('members');
    const activeId = String(ctx.getSnapshot()?.active_member_id ?? '');
    const existing = memberId ? getMembers().find(mb => String(mb.id) === String(memberId)) : null;
    if (memberId === null || (existing && String(existing.id) === activeId)) {
      state.memberDraft = defaultMemberDraft(getRooms(), existing || null);
      render();
      stage.querySelector('#mgMemberForm [name="name"]')?.focus();
    }
  }

  return { open, refresh, openWithPairCode, openMemberEditor };
}
