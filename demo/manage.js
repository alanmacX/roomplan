'use strict';

window.createHomeManageStudio = function createHomeManageStudio(ctx) {
  const modal = document.getElementById('manageModal');
  const stage = document.getElementById('manageStage');
  const nav = document.getElementById('manageNav');
  if (!modal || !stage || !nav) return null;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  // Discoverable Matter / HomeKit accessories (auto-registers type if needed during pairing)
  const NEARBY_DEVICES = [
    { setupCode: '3497-0112', code: 'lamp', name: '智能吸顶灯', sub: '亮度 · 色温', builtin: true },
    { setupCode: '8821-4059', code: 'ac', name: '变频空调', sub: '制冷 · 制热 · 除湿', builtin: true },
    { setupCode: '5104-7730', code: 'curtain', name: '电动窗帘', sub: '开合比例', builtin: true },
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
    showCustomType: false,
    customTypeErr: '',
    // Scene Editor State (Works for ALL 4 built-in scenes AND custom scenes!)
    editingSceneId: null, // null = list view, '__new__' = creating, or scene id
    edBuiltin: false,
    edName: '',
    edKind: 'activity',
    edPinned: false,
    edClimate: true,
    edSecurity: 'none', // 'none' | 'disarmed' | 'armed' | 'night'
    edGroupActions: [],
    edGroupDraft: null,
    edRoom: null,
    edRoomPicker: false,
    edActions: [],
    edFilter: 'all',
    ruleDraft: null,
    ruleRow: null,
    ruleBusy: false,
    sceneErr: '',
    sceneBusy: false,
    memberDraft: null,
    memberBusy: false,
    // Guest pass builder
    gpPreset: 'party',
    gpRooms: [],
    gpHours: 4,
    gpWifi: 'Home_5G',
    // Room env simulator (collapsed by default)
    simOpen: false,
    envSeason: '夏',
    envIndoor: 26,
    envHumidity: 55,
    envLux: 120,
    // Global event log & 1h actor privacy view
    logsList: null,
    logsLoading: false,
    logsErr: '',
    logsFilter: 'all'
  };

  let previewTimer = null;

  function getRooms() {
    return (ctx.getSnapshot()?.plan?.rooms || []).filter(r => !r.restricted);
  }

  function getItems() {
    return ctx.getSnapshot()?.plan?.items || [];
  }

  function open(initialTab = 'assets') {
    if (ctx.isSceneStaging?.()) return;
    const snap = ctx.getSnapshot();
    if (!snap?.permissions?.canEditLayout) {
      ctx.showToast('访客模式不可编辑', true);
      return;
    }
    state.tab = initialTab;
    const rooms = getRooms();
    if (!state.pairRoom || !rooms.some(r => r.id === state.pairRoom)) state.pairRoom = rooms[0]?.id || '';
    const clim = snap.climate || {};
    state.envSeason = clim.season || '夏';
    state.envIndoor = Number(clim.indoor ?? 26);
    state.envHumidity = Number(clim.humidity ?? 55);
    state.envLux = Number(clim.lux ?? 120);
    state.editingSceneId = null;
    state.ruleDraft = null;
    state.ruleRow = null;
    state.memberDraft = null;
    if (state.tab === 'logs') loadLogs();
    render();
    if (!modal.open) modal.showModal();
  }

  function refresh() {
    if (!modal.open) return;
    render();
  }

  function openSceneEditor(sid) {
    const scenes = ctx.getSnapshot()?.scenes || {};
    state.sceneErr = '';
    state.edFilter = 'all';
    state.edRoom = null;
    state.edRoomPicker = false;
    state.edGroupDraft = null;
    if (sid === '__new__') {
      state.editingSceneId = '__new__';
      state.edBuiltin = false;
      state.edName = '';
      state.edKind = 'activity';
      state.edPinned = false;
      state.edClimate = false;
      state.edSecurity = 'none';
      state.edGroupActions = [];
      state.edActions = controllable().map(dev => makeDeviceRow(dev));
      return;
    }
    const sc = scenes[sid];
    if (!sc) return;
    state.editingSceneId = sid;
    state.edBuiltin = Boolean(sc.builtin);
    state.edName = sc.name || sid;
    state.edKind = sc.kind || (sc.builtin ? 'stage' : 'activity');
    state.edPinned = Boolean(sc.pinned);
    state.edClimate = Boolean(sc.enable_climate);
    const gSec = (sc.global_actions || []).find(g => g.security)?.security;
    state.edSecurity = gSec || (sid === 'away' ? 'armed' : sid === 'sleep' ? 'night' : (sid === 'arriving' || sid === 'home') ? 'disarmed' : 'none');
    state.edGroupActions = (sc.group_actions || []).map(group => ({ ...group, caps: { ...group.caps } }));
    const saved = actionRows(sc.actions);
    state.edActions = controllable().map(dev => makeDeviceRow(dev, saved.get(dev.id)));
    if (state.edGroupActions.length || state.edActions.some(row => row.mode !== 'none')) state.edFilter = 'active';
  }

  const typeOf = dev => ctx.getTypes()?.[dev.type] || {};

  function capFields(tspec) {
    const domains = tspec.caps || {};
    const meta = tspec.cap_meta || {};
    return [...new Set([...Object.keys(domains), ...Object.keys(meta)])].map(key => {
      const dom = domains[key] || [];
      const fallback = typeof dom[0] === 'boolean' ? { kind: 'bool' }
        : typeof dom[0] === 'number' ? { kind: 'range', min: dom[0], max: dom[1] }
        : { kind: 'enum', options: dom };
      return [key, { ...fallback, ...meta[key] }];
    }).filter(([, field]) => ['range', 'enum', 'bool'].includes(field.kind));
  }

  const writable = field => !(field.readonly || field.writable === false);
  const controllable = () => getItems().filter(dev => capFields(typeOf(dev)).some(([, field]) => writable(field)));

  function participation(tspec) {
    const keys = new Set(capFields(tspec).map(([key]) => key));
    return tspec.participation || (keys.has('power') ? { cap: 'power', on: true, off: false }
      : keys.has('position') ? { cap: 'position', on: 80, off: 0 } : null);
  }

  function makeDeviceRow(dev, saved = {}, capture = false) {
    const tspec = typeOf(dev);
    const part = participation(tspec);
    const caps = Object.fromEntries(capFields(tspec).map(([key, field]) => [
      key, saved.caps?.[key] ?? (key === part?.cap && !capture ? part.on : dev[key]) ?? field.default
        ?? (field.kind === 'range' ? field.min : field.kind === 'bool' ? false : field.options?.[0])
    ]));
    const mode = capture || Object.keys(saved.caps || {}).length
      ? (part && (capture ? dev[part.cap] : saved.caps?.[part.cap]) === part.off ? 'off' : 'on') : 'none';
    if (mode === 'off' && part) caps[part.cap] = part.on;
    const keepCaps = new Set(!capture && mode === 'on' ? capFields(tspec)
      .filter(([key, field]) => key !== 'power' && writable(field) && !Object.hasOwn(saved.caps || {}, key))
      .map(([key]) => key) : []);
    return { deviceId: dev.id, mode, delay_sec: saved.delay_sec ?? 0, caps, keepCaps };
  }

  function actionRows(actions) {
    const rows = new Map();
    for (const { deviceId, capability, value, delay_sec } of actions || []) {
      if (!rows.has(deviceId)) rows.set(deviceId, { caps: Object.create(null), delay_sec });
      rows.get(deviceId).caps[capability] = value;
    }
    return rows;
  }

  function readOnlyReason(field, caps) {
    if (!writable(field)) return '当前不可调';
    const guard = Object.entries(field.readonly_when || {}).find(([key, value]) => caps[key] === value);
    return guard ? (guard[0] === 'mode' && guard[1] === '送风' ? '送风不调温' : '当前模式不可调') : '';
  }

  function compileDeviceActions(row, tspec) {
    if (!row || row.mode === 'none') return [];
    const part = participation(tspec);
    const action = (capability, value) => ({ deviceId: row.deviceId, capability, value, delay_sec: row.delay_sec });
    if (row.mode === 'off') return part ? [action(part.cap, part.off)] : [];
    const out = part && !row.keepCaps.has(part.cap) ? [action(part.cap, part.cap === 'power' ? part.on : row.caps[part.cap] ?? part.on)] : [];
    const fields = capFields(tspec);
    const guards = new Set(fields.flatMap(([, field]) => Object.keys(field.readonly_when || {})));
    fields.sort(([a], [b]) => Number(guards.has(b)) - Number(guards.has(a)));
    for (const [key, field] of fields) {
      if (key !== part?.cap && !row.keepCaps.has(key) && row.caps[key] !== undefined && !readOnlyReason(field, row.caps)) out.push(action(key, row.caps[key]));
    }
    return out;
  }

  function compileEditorActions() {
    const devices = new Map(controllable().map(dev => [dev.id, dev]));
    return state.edActions.flatMap(row => devices.has(row.deviceId) ? compileDeviceActions(row, typeOf(devices.get(row.deviceId))) : []);
  }

  function renderMatterCapControls(dev, tspec, row) {
    const fields = capFields(tspec).filter(([key]) => key !== 'power');
    if (!fields.length) return '';
    return `<div class="mg-cap-grid">${fields.map(([key, field]) => {
      const value = row.caps[key];
      const reason = readOnlyReason(field, row.caps);
      const kept = row.keepCaps.has(key);
      const disabled = reason || kept || row.mode !== 'on' ? 'disabled' : '';
      const fieldClass = `mg-cap-field${kept ? ' is-kept' : ''}`;
      const label = field.label || ({ level: '亮度', position: '开合比例', target: '目标温度', mode: '运行模式', color_temp: '色温', fan_speed: '风速' })[key] || '设备设置';
      const unit = field.unit ?? ({ level: '%', position: '%', target: '°C' })[key] ?? '';
      const heading = `<div class="mg-cap-heading"><span>${esc(label)}</span>
        ${row.mode === 'on' && writable(field) ? pill(kept ? '保持不变' : '已设定',
          `class="mg-keep-pill" data-cap-keep="${esc(key)}" aria-label="${esc(label)}：${kept ? '保持不变' : '已设定'}"`, !kept) : ''}</div>`;
      if (field.kind === 'range') return `<div class="${fieldClass}">
        ${heading}<div class="mg-cap-range"><input type="range" aria-label="${esc(dev.name + ' ' + label)}"
          min="${esc(field.min)}" max="${esc(field.max)}" step="${esc(field.step ?? 1)}" value="${esc(value)}"
          data-cap-range="${esc(key)}" data-unit="${esc(unit)}" ${disabled}><output>${esc(value)}${esc(unit)}</output></div>
        ${reason && !kept ? `<small>${reason}</small>` : ''}</div>`;
      const options = field.kind === 'bool' ? [true, false] : field.options || [];
      return `<div class="${fieldClass}">${heading}<div class="mg-part-seg" role="group" aria-label="${esc(label)}">
        ${options.map(option => pill(field.kind === 'bool' ? (option ? '开启' : '关闭') : option,
          `data-cap-key="${esc(key)}" data-cap-value="${esc(JSON.stringify(option))}" ${disabled}`, value === option)).join('')}
        </div>${reason && !kept ? `<small>${reason}</small>` : ''}</div>`;
    }).join('')}</div>`;
  }

  const pill = (label, attrs, active) => `<button type="button" ${attrs} aria-pressed="${Boolean(active)}">${esc(label)}</button>`;

  function renderDeviceCard(dev, row, automation = false) {
    const spec = typeOf(dev);
    const grouped = !automation && state.edGroupActions.some(group => groupMatchesDevice(group, dev));
    return `<article class="mg-dev-card" data-control-device="${esc(dev.id)}">
      <div class="mg-dev-head"><strong>${esc(dev.name || spec.name)}</strong>
        <div class="mg-head-links"><div class="mg-part-seg" role="group" aria-label="设备状态">
          ${[['none', '不参与'], ['on', '开启'], ['off', '关闭']].filter(([mode]) => !automation || mode !== 'none').map(([mode, label]) =>
            pill(label, `data-device-mode="${mode}" ${mode === 'off' && !participation(spec) ? 'disabled' : ''}`, row.mode === mode)).join('')}
        </div>${!automation && row.mode !== 'none' ? `<button type="button" class="mg-mini-pill" data-device-delay aria-label="执行时间：${row.delay_sec ? row.delay_sec + '秒后' : '立刻'}">${row.delay_sec ? row.delay_sec + '秒后' : '立刻'}</button>` : ''}</div>
      </div>${grouped ? `<span class="mg-group-badge">${row.mode === 'none' ? '跟随批量' : '单独覆盖'}</span>` : ''}
      ${renderMatterCapControls(dev, spec, row)}</article>`;
  }

  const corridorRooms = new Set(['entry', 'hall']);
  const scopes = () => [
    ['whole_home', '全屋'], ['public', '所有公共区'], ['public_main', '公共活动区 · 不含走廊'],
    ['rest', '所有卧室'], ['work', '书房/工作区'], ['corridor', '玄关与走廊'],
    ...getRooms().map(room => [`room:${room.id}`, room.name])
  ];
  const scopeLabel = scope => Object.fromEntries(scopes())[scope] || '原有房间';
  const delays = [0, 10, 30];
  const delayLabel = delay => delay ? `${delay}秒后` : '立刻';
  const nextDelay = delay => delays[(delays.indexOf(delay) + 1) % delays.length];

  function matchesScope(scope, room) {
    if (!scope || scope === 'whole_home') return true;
    if (scope === 'corridor') return corridorRooms.has(room?.id);
    if (scope.startsWith('room:')) return scope.slice(5) === room?.id;
    if (scope === 'public_main') return !room || (room.zone === 'public' && !corridorRooms.has(room.id));
    if (scope === 'public') return !room || room.zone === 'public';
    return room?.zone === scope;
  }

  function groupMatchesDevice(group, dev) {
    const spec = typeOf(dev);
    return matchesScope(group.scope, ctx.roomOfPlanItem(dev))
      && (group.role === 'all' || spec.automation_roles?.includes(group.role))
      && capFields(spec).some(([key, field]) => writable(field) && Object.hasOwn(group.caps, key));
  }

  const whenPresets = [
    ['', '无条件'],
    ['outdoor:<=:14', '室外 ≤ 14°C'],
    ['outdoor:>=:28', '室外 ≥ 28°C'],
    ['indoor:<=:18', '室内 ≤ 18°C'],
    ['indoor:>=:27', '室内 ≥ 27°C'],
    ['humidity:>=:75', '湿度 ≥ 75%'],
    ['pm25:>=:75', 'PM2.5 ≥ 75'],
    ['weather:contains:雨', '下雨天'],
    ['time_window:==:night', '夜间 22–06点'],
    ['anyone_sleeping:==:true', '有人在睡']
  ];
  const encodeWhen = w => (w && w.metric ? `${w.metric}:${w.op || '=='}:${w.value ?? ''}` : '');
  const decodeWhen = s => {
    if (!s) return null;
    const [metric, op, raw] = String(s).split(':');
    const value = raw === 'true' ? true : raw === 'false' ? false : (/^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw);
    return { metric, op, value };
  };
  const whenLabel = w => {
    if (!w || !w.metric) return '';
    const found = whenPresets.find(([k]) => k === encodeWhen(w));
    if (found) return `如果 ${found[1]}`;
    const [lbl, unit] = metrics[w.metric] || [w.metric, ''];
    return `如果 ${lbl} ${operators[w.op] || w.op} ${w.value}${unit}`;
  };
  const hvacModes = ['制冷', '制热', '除湿', '送风'];

  function renderGroupActionEditor() {
    const draft = state.edGroupDraft;
    return `<section class="mg-card mg-group-box">
      <div class="mg-card-head"><h4>批量组动作</h4>
        <button type="button" class="mg-act-btn" data-group-open aria-expanded="${Boolean(draft)}"
          ${!draft && state.edGroupActions.length >= 20 ? 'disabled' : ''}>${draft ? '收起' : '+ 添加批量动作'}</button>
      </div>
      ${state.edGroupActions.map((group, index) => {
        const wBadge = whenLabel(group.when);
        const hvacBadge = group.role === 'hvac' && group.caps.power !== false
          ? `<span class="mg-mini-pill is-on">${esc(group.caps.mode || '自动')} ${group.caps.mode !== '送风' && group.caps.target != null ? `${esc(group.caps.target)}°` : ''}</span>`
          : '';
        return `<div class="mg-group-row" data-group-index="${index}">
        <span>${wBadge ? `<em class="mg-if-badge">${esc(wBadge)}</em> ` : ''}${esc(scopeLabel(group.scope))} · ${esc(roleNames[group.role])}</span>
        ${hvacBadge}
        ${group.role === 'shade'
          ? `<label class="mg-group-position">开合度 <input type="range" min="0" max="100" value="${esc(group.caps.position ?? 80)}" data-group-position><output>${esc(group.caps.position ?? 80)}%</output></label>`
          : `<button type="button" class="mg-mini-pill" data-group-power>${group.caps.power === false ? '关闭' : '开启'}</button>`}
        <button type="button" class="mg-mini-pill" data-group-delay>${delayLabel(group.delay_sec)}</button>
        <button type="button" class="mg-act-btn" data-group-delete aria-label="删除这条批量动作">✕</button>
      </div>`;
      }).join('') || '<p class="mg-muted">支持按品类 + 条件（如室外过冷/过热）组合动作。</p>'}
      ${draft ? `<div class="mg-group-row mg-group-compose">
        <label class="field-box"><span>如果（条件）</span><select data-group-field="when">${whenPresets.map(([key, label]) => option(key, label, encodeWhen(draft.when))).join('')}</select></label>
        <label class="field-box"><span>范围</span><select data-group-field="scope">${scopes().map(([key, label]) => option(key, label, draft.scope)).join('')}</select></label>
        <label class="field-box"><span>品类</span><select data-group-field="role">${Object.entries(roleNames).map(([key, label]) => option(key, label, draft.role)).join('')}</select></label>
        ${draft.role === 'shade'
          ? `<label class="field-box"><span>开合度</span><div class="mg-cap-range"><input type="range" min="0" max="100" value="${draft.caps.position}" data-group-position><output>${draft.caps.position}%</output></div></label>`
          : `<label class="field-box"><span>动作</span><select data-group-field="power">${option('true', '开启', String(draft.caps.power !== false))}${option('false', '关闭', String(draft.caps.power !== false))}</select></label>`}
        ${draft.role === 'hvac' && draft.caps.power !== false ? `
          <label class="field-box"><span>模式</span><select data-group-field="hvac_mode">${hvacModes.map(m => option(m, m, draft.caps.mode || '制热')).join('')}</select></label>
          ${(draft.caps.mode || '制热') !== '送风' ? `<label class="field-box"><span>目标温</span><select data-group-field="hvac_target">${[18, 20, 22, 24, 25, 26, 27].map(t => option(String(t), `${t}°C`, String(draft.caps.target ?? 22))).join('')}</select></label>` : ''}
        ` : ''}
        <label class="field-box"><span>执行时间</span><select data-group-field="delay_sec">${delays.map(delay => option(delay, delayLabel(delay), draft.delay_sec)).join('')}</select></label>
        <button type="button" class="mg-pill-btn primary" data-group-add>添加</button>
      </div>` : ''}
    </section>`;
  }

  function renderSceneDevices() {
    const groups = new Map();
    const rows = new Map(state.edActions.map(row => [row.deviceId, row]));
    for (const dev of controllable()) {
      const row = rows.get(dev.id) || makeDeviceRow(dev);
      if (!rows.has(dev.id)) state.edActions.push(row);
      const room = ctx.roomOfPlanItem(dev);
      const id = room?.id ?? '__unassigned__';
      if (!groups.has(id)) groups.set(id, { label: room ? room.name : '未分区', active: 0, total: 0, cards: [] });
      const group = groups.get(id);
      group.total++;
      if (row.mode !== 'none') group.active++;
      if (state.edRoom ? state.edRoom === id : state.edFilter === 'all' || row.mode !== 'none') {
        group.cards.push(renderDeviceCard(dev, row));
      }
    }
    const roomPicker = `<div class="mg-room-chips">
      <button type="button" class="mg-mini-pill" data-ed-room-picker aria-expanded="${state.edRoomPicker}">+ 按房间挑选</button>
      ${state.edRoomPicker ? [...groups].map(([id, group]) => pill(`${group.label} ${group.active}/${group.total}`,
        `class="mg-mini-pill" data-ed-room="${esc(id)}"`, state.edRoom === id)).join('') : ''}
    </div>`;
    return roomPicker + ([...groups.values()].filter(group => group.cards.length).map(({ label, cards }) =>
      `<section class="mg-room-group"><h5>${esc(label)}</h5>${cards.join('')}</section>`).join('')
      || `<div class="mg-empty">${state.edFilter === 'active' ? '暂无单独设置的设备' : '暂无可控制设备'}</div>`);
  }

  function mergeStagedDevices(captured) {
    const live = new Map(controllable().map(dev => [dev.id, dev]));
    const rows = new Map(state.edActions.map(row => [row.deviceId, row]));
    for (const { deviceId, caps } of captured) {
      const dev = live.get(deviceId);
      if (!dev) continue;
      const previous = rows.get(deviceId);
      const previousCaps = Object.fromEntries(compileDeviceActions(previous, typeOf(dev)).map(a => [a.capability, a.value]));
      const row = makeDeviceRow(dev, { caps: { ...previousCaps, ...caps }, delay_sec: previous?.delay_sec });
      rows.set(deviceId, row);
    }
    state.edActions = [...rows.values()];
    state.edFilter = 'active';
    state.edRoom = null;
  }

  function sceneDraft() {
    return {
      name: state.edName.trim(),
      actions: compileEditorActions(),
      group_actions: state.edGroupActions.map(group => ({ ...group, caps: { ...group.caps } })),
      global_actions: state.edSecurity === 'none' ? [] : [{ security: state.edSecurity }],
      enable_climate: state.edClimate
    };
  }

  function renderSparkline(events) {
    const pts = [];
    for (const ev of [...events].reverse()) {
      const st = ev.state;
      if (!st) continue;
      if (typeof st.level === 'number') pts.push({ v: st.level, unit: '%', t: ev.time });
      else if (typeof st.target === 'number') pts.push({ v: st.target, unit: '°C', t: ev.time });
      else if (typeof st.position === 'number') pts.push({ v: st.position, unit: '%', t: ev.time });
      else if (typeof st.power === 'boolean') pts.push({ v: st.power ? 100 : 0, unit: '', t: ev.time });
    }
    if (pts.length < 2) return '';
    const W = 200, H = 36, pad = 5;
    const vals = pts.map(p => p.v);
    const minV = Math.min(...vals), maxV = Math.max(...vals);
    const span = maxV === minV ? 1 : (maxV - minV);
    const coords = pts.map((p, i) => {
      const x = pad + (i / (pts.length - 1)) * (W - pad * 2);
      const y = H - pad - ((p.v - minV) / span) * (H - pad * 2);
      return [x.toFixed(1), y.toFixed(1)];
    });
    const pathD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c[0]},${c[1]}`).join(' ');
    const last = pts[pts.length - 1];
    return `
      <div class="mg-spark-wrap">
        <svg viewBox="0 0 ${W} ${H}" class="mg-spark" aria-hidden="true">
          <path d="${pathD}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          ${coords.map(c => `<circle cx="${c[0]}" cy="${c[1]}" r="2.2" fill="currentColor"/>`).join('')}
        </svg>
        <span class="mg-spark-meta">${minV}${last.unit} – ${maxV}${last.unit} · ${last.t}</span>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Tab 1: 设备
  // ---------------------------------------------------------------------------
  function renderAssetsTab() {
    const rooms = getRooms();
    const types = ctx.getTypes() || {};
    const smartItems = getItems().filter(it => Object.keys(types[it.type]?.caps || {}).length > 0 || it.type === 'sensor');
    const q = state.search.trim().toLowerCase();

    const filtered = smartItems.filter(it => {
      const rm = ctx.roomOfPlanItem(it);
      if (state.roomFilter !== '__all__' && rm?.id !== state.roomFilter) return false;
      if (q) {
        const hay = `${it.name} ${rm?.name || ''} ${types[it.type]?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const pv = state.importPreview;

    return `
      <div class="mg-head">
        <h3>设备</h3>
        <div class="mg-head-links">
          <button type="button" class="mg-act-btn" data-toggle-batch>${state.showBatchDrawer ? '收起导入导出' : '导入 / 导出'}</button>
          <button type="button" class="mg-pill-btn primary" data-go-tab="pair">+ 添加配件</button>
        </div>
      </div>

      ${state.showBatchDrawer ? `
        <section class="mg-card">
          <div class="mg-card-head">
            <h4>清单导入与导出</h4>
            <div class="mg-head-links">
              <button type="button" class="mg-text-btn" data-dl-tpl="csv">下载模板</button>
              <a class="mg-link-btn" href="${ctx.api.exportCsvUrl(ctx.getKey())}" download>导出表格</a>
              <a class="mg-link-btn" href="${ctx.api.exportJsonUrl(ctx.getKey())}" download>导出完整清单</a>
            </div>
          </div>
          <div id="mgDropzone" class="mg-dropzone">
            <input id="mgFileInput" type="file" accept=".csv,.json,text/csv,application/json" hidden>
            <div class="mg-drop-title">${state.importFileName ? esc(state.importFileName) : '拖入清单文件，或点击选择'}</div>
          </div>
          ${state.importPreviewErr ? `<p class="err-text">${esc(state.importPreviewErr)}</p>` : ''}
          ${pv ? `
            <div class="mg-preview-box">
              <div class="mg-preview-summary">
                <span>共 ${pv.total} 项</span>
                <span class="mg-badge ok">+${pv.new_count} 新增</span>
                <span class="mg-badge info">${pv.update_count} 更新</span>
                ${pv.invalid > 0 ? `<span class="mg-badge err">${pv.invalid} 项有误</span>` : ''}
              </div>
              <div class="mg-preview-table">
                ${pv.rows.slice(0, 20).map(r => `
                  <div class="mg-pv-row ${r.ok ? '' : 'is-err'}">
                    <span class="mg-badge ${r.action === 'new' ? 'ok' : (r.action === 'update' ? 'info' : 'err')}">
                      ${r.action === 'new' ? '新增' : (r.action === 'update' ? '更新' : '有误')}
                    </span>
                    <span class="mg-pv-name">${esc(r.name)}</span>
                    <span class="mg-muted">${esc(r.type_label || r.type)}</span>
                    <span class="mg-badge">${esc(r.room)}</span>
                    ${r.error ? `<span class="mg-pv-err">${esc(r.error)}</span>` : ''}
                  </div>
                `).join('')}
              </div>
              <div class="mg-preview-foot">
                <button type="button" class="mg-act-btn" data-clear-import>取消</button>
                <button type="button" class="mg-pill-btn primary" data-commit-import ${pv.invalid > 0 || pv.valid === 0 ? 'disabled' : ''}>导入 ${pv.valid} 项</button>
              </div>
            </div>` : ''}
        </section>` : ''}

      <div class="mg-toolbar">
        <div class="mg-search-box">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>
          <input id="mgSearchInput" type="search" value="${esc(state.search)}" placeholder="搜索设备或房间">
        </div>
      </div>

      <div class="mg-chip-row">
        <button type="button" class="mg-chip ${state.roomFilter === '__all__' ? 'is-on' : ''}" data-room-filter="__all__">全部</button>
        ${rooms.map(r =>
          `<button type="button" class="mg-chip ${state.roomFilter === r.id ? 'is-on' : ''}" data-room-filter="${esc(r.id)}">${esc(ctx.shortRoomLabel(r))}</button>`
        ).join('')}
      </div>

      <div class="mg-asset-list">
        ${filtered.length ? filtered.map(it => {
          const rm = ctx.roomOfPlanItem(it);
          const isEditing = state.editingId === it.id;
          const isHist = state.expandedHistoryId === it.id;
          const isDelConf = state.confirmDeleteId === it.id;
          const evs = state.historyCache.get(it.id);

          return `
            <div class="mg-asset-row">
              <div class="mg-asset-main">
                <div class="mg-asset-title">
                  <strong>${esc(it.name)}</strong>
                  <span class="mg-badge muted">${esc(rm ? ctx.shortRoomLabel(rm) : '公共区')}</span>
                </div>
                <div class="mg-asset-sub">${esc(ctx.shortStateText(it) || '在线')}</div>
              </div>
              <div class="mg-asset-acts">
                <button type="button" class="mg-act-btn" data-locate-dev="${esc(it.id)}">定位</button>
                <button type="button" class="mg-act-btn ${isHist ? 'is-on' : ''}" data-hist-dev="${esc(it.id)}">记录</button>
                <button type="button" class="mg-act-btn ${isEditing ? 'is-on' : ''}" data-edit-dev="${esc(it.id)}">编辑</button>
                <button type="button" class="mg-act-btn danger" data-del-dev="${esc(it.id)}">移除</button>
              </div>
              ${isEditing ? `
                <div class="mg-sub-drawer">
                  <div class="mg-edit-row">
                    <input type="text" class="mg-input" id="mgEditName-${esc(it.id)}" value="${esc(it.name)}" placeholder="设备名称">
                    <div class="mg-inline-pills">
                      ${rooms.map(r =>
                        `<button type="button" class="mg-mini-pill ${(rm?.id === r.id) ? 'is-on' : ''}" data-edit-room-pick="${esc(it.id)}" data-rid="${esc(r.id)}">${esc(ctx.shortRoomLabel(r))}</button>`
                      ).join('')}
                    </div>
                    <button type="button" class="mg-pill-btn primary" data-save-edit="${esc(it.id)}">保存</button>
                  </div>
                </div>` : ''}
              ${isDelConf ? `
                <div class="mg-sub-drawer mg-warn-drawer">
                  <span>该设备正被场景使用，确认移除吗？</span>
                  <div class="mg-warn-acts">
                    <button type="button" class="mg-act-btn" data-cancel-del>取消</button>
                    <button type="button" class="mg-act-btn danger-solid" data-force-del="${esc(it.id)}">仍要移除</button>
                  </div>
                </div>` : ''}
              ${isHist ? `
                <div class="mg-sub-drawer">
                  ${evs === undefined ? '<p class="mg-muted">加载中…</p>' : (
                    evs.length === 0 ? '<p class="mg-muted">暂无记录</p>' : `
                      ${renderSparkline(evs)}
                      <div class="mg-hist-list">
                        ${evs.slice(0, 6).map(e => `
                          <div class="mg-hist-item">
                            <span class="mg-mono">${esc(e.time)}</span>
                            <span class="mg-hist-msg">${esc(e.message)}</span>
                          </div>
                        `).join('')}
                      </div>`
                  )}
                </div>` : ''}
            </div>`;
        }).join('') : '<div class="mg-empty">没有找到对应设备</div>'}
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Tab 2: 添加配件（扫码 / 配对码 / 附近发现）
  // ---------------------------------------------------------------------------
  function renderPairTab() {
    const rooms = getRooms();

    if (state.pairStep === 'connecting' && state.pairTarget) {
      return `
        <div class="mg-head"><h3>添加配件</h3></div>
        <div class="mg-pair-stage">
          <div class="mg-pair-ring"></div>
          <h4>正在连接 ${esc(state.pairTarget.name)}…</h4>
          <p class="mg-muted">配对码 ${esc(state.pairTarget.setupCode)}</p>
        </div>`;
    }

    if (state.pairStep === 'configure' && state.pairTarget) {
      return `
        <div class="mg-head">
          <h3>已连接 · ${esc(state.pairTarget.name)}</h3>
          <button type="button" class="mg-act-btn" data-pair-reset>重新选择</button>
        </div>
        <section class="mg-card">
          <label class="field-box">
            <span>名称</span>
            <input id="mgPairName" value="${esc(state.pairName)}" placeholder="如 客厅主灯">
          </label>
          <div class="field-box">
            <span>放到哪个房间</span>
            <div class="mg-chip-row">
              ${rooms.map(r =>
                `<button type="button" class="mg-chip ${state.pairRoom === r.id ? 'is-on' : ''}" data-pair-room="${esc(r.id)}">${esc(ctx.shortRoomLabel(r))}</button>`
              ).join('')}
            </div>
          </div>
          ${state.pairErr ? `<p class="err-text">${esc(state.pairErr)}</p>` : ''}
          <div class="modal-foot">
            <button type="button" class="btn-secondary" data-pair-reset>取消</button>
            <button type="button" class="btn-secondary" data-pair-place>在空间中选位置</button>
            <button type="button" class="btn-primary" data-pair-finish>直接添加</button>
          </div>
        </section>`;
    }

    return `
      <div class="mg-head">
        <h3>添加配件</h3>
        <a class="mg-link-btn" href="device-pair.html" target="_blank" rel="noopener">设备配对码 ↗</a>
      </div>

      <section class="mg-scan-hero">
        <div class="mg-scan-frame" data-camera-scan title="开启摄像头扫码">
          <video id="mgScanVideo" class="mg-scan-video" autoplay playsinline muted hidden></video>
          <div class="mg-scan-corners"></div>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><path d="M14 14h3v3h-3zM19 14h2v2h-2zM14 19h2v2h-2zM18 18h3v3h-3z"/></svg>
          <span id="mgScanHint">点击开启摄像头扫码</span>
        </div>
        <div class="mg-scan-code-col">
          <h4>输入 8 位配对码</h4>
          <div class="mg-code-input-row">
            <input id="mgPairCode" class="mg-input mg-code-input" value="${esc(state.pairCodeInput)}" placeholder="如 6219-8340" maxlength="11">
            <button type="button" class="mg-pill-btn primary" data-pair-by-code>配对</button>
          </div>
          <input id="mgQrFileInput" type="file" accept="image/*" hidden>
          ${state.pairErr ? `<p class="err-text">${esc(state.pairErr)}</p>` : ''}
        </div>
      </section>

      ${ctx.isScanMode?.() ? `
        <section class="mg-card">
          <div class="mg-scene-row" style="background:transparent;padding:0">
            <div>
              <strong>客厅天花板吸顶灯</strong>
              <p class="mg-muted">在三维空间中点选吊顶位置安装吸顶灯</p>
            </div>
            <button type="button" class="mg-pill-btn primary" data-install-ceiling-bulb>去空间安装</button>
          </div>
        </section>` : ''}

      <section class="mg-card">
        <div class="mg-card-head">
          <h4>附近可添加设备</h4>
          <span class="mg-muted">点击即可配对并摆放到房间</span>
        </div>
        <div class="mg-nearby-grid">
          ${NEARBY_DEVICES.map(d => `
            <button type="button" class="mg-nearby-card" data-pair-quick="${esc(d.setupCode)}">
              <div class="mg-nearby-top">
                <strong>${esc(d.name)}</strong>
                <span class="mg-mono">${esc(d.setupCode)}</span>
              </div>
              <span class="mg-muted">${esc(d.sub)}</span>
            </button>
          `).join('')}
        </div>
      </section>`;
  }

  // ---------------------------------------------------------------------------
  // Tab 3: 场景（支持编辑 4 个默认场景 + 完整可视化场景编辑器）
  // ---------------------------------------------------------------------------
  function renderScenesTab() {
    const snap = ctx.getSnapshot();
    const scenes = snap?.scenes || {};
    const activeActs = snap?.active_activities || {};

    // Editor View
    if (state.editingSceneId) {
      const isNew = state.editingSceneId === '__new__';
      const sid = state.editingSceneId;
      const showCorridor = sid === 'sleep';

      return `
        <div class="mg-head">
          <div class="mg-head-links">
            <button type="button" class="mg-act-btn" data-ed-back>← 返回</button>
            <h3>${isNew ? '新建场景' : `编辑「${esc(state.edName)}」`}</h3>
          </div>
          <div class="mg-head-links">
            ${state.edBuiltin ? `<button type="button" class="mg-act-btn" data-ed-reset>恢复默认</button>` : ''}
            <button type="button" class="mg-act-btn" data-ed-stage>去空间调画面</button>
            <button type="button" class="mg-act-btn" data-ed-preview>预览效果</button>
            <button type="button" class="mg-pill-btn primary" data-ed-save>保存</button>
          </div>
        </div>

        ${isNew ? `
          <div class="mg-chip-row">
            ${[['movie', '观影模板'], ['reading', '看书模板'], ['hosting', '会客模板'], ['nap', '午休模板']].map(([tk, lbl]) =>
              `<button type="button" class="mg-chip" data-scene-tpl="${tk}">${lbl}</button>`
            ).join('')}
          </div>` : ''}

        <section class="mg-card">
          <div class="grid-2">
            <label class="field-box">
              <span>场景名称</span>
              <input id="mgEdName" value="${esc(state.edName)}" placeholder="如 观影、看书、会客">
            </label>
            <div class="field-box">
              <span>安防状态</span>
              <div class="mg-inline-pills" style="padding-top:4px">
                ${[['none', '不变'], ['disarmed', '撤防'], ['armed', '离家警戒'], ['night', '夜间']].map(([k, lbl]) =>
                  `<button type="button" class="mg-mini-pill ${state.edSecurity === k ? 'is-on' : ''}" data-ed-sec="${k}">${lbl}</button>`
                ).join('')}
              </div>
            </div>
          </div>

          <div class="mg-ed-switches">
            <label class="mg-check">
              <input type="checkbox" id="mgEdClimate" ${state.edClimate ? 'checked' : ''}>
              <span>同时自动调温</span>
            </label>
            ${!state.edBuiltin ? `
              <label class="mg-check">
                <input type="checkbox" id="mgEdRestore" ${state.edKind === 'activity' ? 'checked' : ''}>
                <span>退出后恢复原状</span>
              </label>
              <label class="mg-check">
                <input type="checkbox" id="mgEdPinned" ${state.edPinned ? 'checked' : ''}>
                <span>置顶到主面板</span>
              </label>` : ''}
          </div>

          ${showCorridor ? `<button type="button" class="mg-text-btn mg-sleep-link" data-go-sleep-auto>起夜夜灯 → 去「自动化」调整</button>` : ''}
        </section>

        ${renderGroupActionEditor()}

        <section class="mg-card">
          <div class="mg-card-head">
            <h4>设备（${state.edActions.filter(row => row.mode !== 'none').length} 台参与）</h4>
            <button type="button" class="mg-text-btn" data-ed-grab>抓取当前状态</button>
          </div>
          <div class="mg-part-seg" role="group" aria-label="筛选设备">
            ${pill('仅已参与', 'data-ed-filter="active"', !state.edRoom && state.edFilter === 'active')}
            ${pill('全部设备', 'data-ed-filter="all"', !state.edRoom && state.edFilter === 'all')}
          </div>
          ${renderSceneDevices()}

          ${state.sceneErr ? `<p class="err-text">${esc(state.sceneErr)}</p>` : ''}
        </section>`;
    }

    // Scene List View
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
            if (sc.enable_climate) subParts.push('自动调温');
            if (grpCnt > 0) subParts.push(`${grpCnt} 项批量动作`);
            if (extraCnt > 0) subParts.push(`${extraCnt} 项设备动作`);
            return `
            <div class="mg-scene-row">
              <div>
                <div class="mg-asset-title">
                  <strong>${esc(sc.name || sid)}</strong>
                  ${sc.builtin ? '<span class="mg-badge muted">默认</span>' : (sc.pinned ? '<span class="mg-badge info">已置顶</span>' : '')}
                </div>
                ${subParts.length ? `<p class="mg-muted">${esc(subParts.join(' · '))}</p>` : ''}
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

  // ---------------------------------------------------------------------------
  // Tab 4: 房间
  // ---------------------------------------------------------------------------
  const metrics = {
    pm25: ['室外 PM2.5', ''], humidity: ['室内湿度', '%'], indoor: ['室内温度', '°C'],
    outdoor: ['室外温度', '°C'], lux: ['环境照度', ' lx'], weather: ['天气', '']
  };
  const roleNames = {
    all: '所有可开关设备', lighting: '灯光', hvac: '空调', shade: '窗帘',
    air_purifier: '空气净化器', dehumidifier: '除湿机', humidifier: '加湿器', floor_heat: '地暖'
  };
  const operators = { '>=': '≥', '<=': '≤', contains: '包含' };
  const actionTypes = { scene: '执行场景', device: '控制单台设备', cluster_role: '按品类联动' };
  const rules = () => ctx.getSnapshot()?.automations || [];
  const sceneList = () => ctx.getSnapshot()?.scenes || {};
  const option = (value, label, selected) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`;

  function selectRuleField(field, label, choices, current, placeholder) {
    return `<label class="field-box"><span>${label}</span><select data-rule-field="${field}">
      ${placeholder ? option('', placeholder, current) : ''}
      ${choices.map(([key, name]) => option(key, name, current)).join('')}
    </select></label>`;
  }

  const occupancyRooms = () => [
    ['corridor', '玄关与走廊'], ['any', '任意房间'],
    ...getRooms().filter(room => !['corridor', 'any'].includes(room.id)).map(room => [room.id, room.name])
  ];
  const modeNames = { sleep: '睡眠', home: '回家', normal: '回家', away: '离家' };
  const timeWindows = { night: '夜间 22:00–06:00', day: '白天 07:00–19:00' };

  function formatRuleHour(hour) {
    if (hour == null || !Number.isFinite(Number(hour))) return '';
    const minutes = Math.min(1439, Math.max(0, Math.round(Number(hour) * 60)));
    return [Math.floor(minutes / 60), minutes % 60].map(part => String(part).padStart(2, '0')).join(':');
  }

  const memberEventNames = {
    arriving: '快到家时', arrive: '回到家时', leave: '出门离家时', sleep: '准备入睡时', wake: '早上起床时'
  };

  function defaultTrigger(kind) {
    if (kind === 'time') return { kind, hour: 18.5 };
    if (kind === 'occupancy') return { kind, room: 'corridor', state: 'occupied' };
    if (kind === 'member_event') return { kind, event: 'arrive' };
    return { kind: 'metric', metric: 'pm25', op: '>=', value: 75 };
  }

  function describeRule(rule) {
    const { kind = 'metric', metric, op, value, room, state: presence, hour, event: memberEv } = rule.trigger || {};
    const [label, unit] = metrics[metric] || ['环境变化', ''];
    const roomName = Object.fromEntries(occupancyRooms())[room] || '原有房间';
    const trigger = kind === 'time' ? `每天 ${formatRuleHour(hour)}`
      : kind === 'occupancy' ? `当 ${roomName} ${presence === 'vacant' ? '无人' : '有人'}`
      : kind === 'member_event' ? `当成员${memberEventNames[memberEv] || memberEv || '触发状态'}`
      : `当 ${label} ${operators[op] || ''} ${value ?? ''}${unit}`;
    const conditions = (rule.conditions || []).flatMap(cond => {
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
    const lead = [trigger, ...conditions].join('，');
    if (rule.action_type === 'scene') return `${lead}，执行「${sceneList()[rule.scene_id]?.name || '未找到的场景'}」`;
    const target = rule.action_type === 'cluster_role'
      ? (rule.scope === 'corridor' && rule.target_role === 'lighting' ? '走廊照明'
        : `${scopeLabel(rule.scope || 'whole_home')}的${roleNames[rule.target_role] || '设备'}`)
      : getItems().find(dev => dev.id === rule.device_id)?.name;
    const caps = Object.fromEntries((rule.actions || []).map(a => [a.capability, a.value]));
    const verb = caps.power === true ? '开启' : caps.power === false ? '关闭' : '调整';
    const details = [caps.level != null ? `亮度 ${caps.level}%` : '', caps.color_temp, caps.mode,
      caps.target != null ? `${caps.target}°C` : '',
      caps.position != null ? `开合度 ${caps.position}%` : ''].filter(Boolean);
    return `${lead}，${verb}${target || '设备'}${details.length ? `（${details.join('、')}）` : ''}`;
  }

  function openRuleEditor(rule) {
    state.ruleDraft = rule ? {
      ...rule, scope: rule.scope || 'whole_home',
      trigger: { kind: 'metric', ...rule.trigger },
      conditions: (rule.conditions || []).map(condition => ({ ...condition })),
      actions: (rule.actions || []).map(action => ({ ...action }))
    } : {
      id: `rule_${Date.now().toString(36)}`, name: '', builtin: false, enabled: true,
      trigger: defaultTrigger('metric'), conditions: [], action_type: 'scene', scope: 'whole_home',
      target_role: null, device_id: null, scene_id: null, actions: []
    };
    const dev = controllable().find(dev => dev.id === rule?.device_id);
    const actions = state.ruleDraft.actions;
    state.ruleRow = dev ? makeDeviceRow(dev, actionRows(actions.map(a => ({ ...a, deviceId: dev.id }))).get(dev.id), !actions.length) : null;
  }

  function ruleGroupFields(rule) {
    const templates = {
      power: { label: '电源', kind: 'bool' },
      level: { label: '亮度', kind: 'range', min: 1, max: 100, unit: '%', default: 65 },
      target: { label: '目标温度', kind: 'range', min: 16, max: 30, unit: '°C', default: 25 },
      position: { label: '开合度', kind: 'range', min: 0, max: 100, unit: '%', default: 20 },
      color_temp: { label: '色温', kind: 'enum', options: ['暖白', '自然光', '冷白'] },
      mode: { label: '运行方式', kind: 'enum', options: [] }
    };
    const known = new Map();
    for (const spec of Object.values(ctx.getTypes() || {})) {
      if (!spec.automation_roles?.includes(rule.target_role)) continue;
      for (const [key, field] of capFields(spec)) {
        if (!Object.hasOwn(templates, key) || !writable(field)) continue;
        const prior = known.get(key);
        known.set(key, prior?.kind === 'enum' ? { ...prior, options: [...new Set([...(prior.options || []), ...(field.options || [])])] } : field);
      }
    }
    const caps = Object.fromEntries(rule.actions.map(a => [a.capability, a.value]));
    const defaults = rule.target_role === 'shade' ? ['position']
      : rule.target_role === 'lighting' ? ['power', 'level', 'color_temp']
      : rule.target_role === 'hvac' ? ['power', 'mode', 'target'] : ['power'];
    return Object.entries(templates).filter(([key]) => defaults.includes(key) || known.has(key) || Object.hasOwn(caps, key))
      .map(([key, template]) => {
        const field = { ...template, ...known.get(key), label: template.label };
        if (field.kind === 'enum') field.options = [...new Set([...(field.options || []), ...(caps[key] == null ? [] : [caps[key]])])];
        return [key, field];
      }).filter(([, field]) => field.kind !== 'enum' || field.options.length);
  }

  function renderRuleGroupControls(rule) {
    if (!rule.target_role) return '';
    const caps = Object.fromEntries(rule.actions.map(a => [a.capability, a.value]));
    return `<div class="mg-rule-fields mg-rule-group-fields">${ruleGroupFields(rule).map(([key, field]) => {
      const value = caps[key];
      if (field.kind === 'range') return `<div class="mg-cap-field ${value == null ? 'is-kept' : ''}">
        <div class="mg-cap-heading"><span>${field.label}</span>
          ${pill(value == null ? '保持不变' : '已设定', `class="mg-keep-pill" data-rule-range-toggle="${key}"`, value != null)}</div>
        <div class="mg-cap-range"><input type="range" min="${esc(field.min)}" max="${esc(field.max)}" step="${esc(field.step ?? 1)}"
          value="${esc(value ?? field.default ?? field.min)}" aria-label="${field.label}" data-rule-range="${key}" data-unit="${esc(field.unit || '%')}" ${value == null ? 'disabled' : ''}>
          <output>${esc(value ?? field.default ?? field.min)}${esc(field.unit || '%')}</output></div></div>`;
      const values = field.kind === 'bool' ? [[true, '开启'], [false, '关闭']] : field.options.map(value => [value, value]);
      return `<label class="field-box"><span>${field.label}</span><select data-rule-cap="${key}">
        ${option('', '保持不变', value == null ? '' : null)}
        ${values.map(([val, label]) => option(JSON.stringify(val), label, JSON.stringify(value))).join('')}
      </select></label>`;
    }).join('')}</div>`;
  }

  function setRuleCap(draft, key, value) {
    const existing = draft.actions.find(action => action.capability === key);
    if (value === undefined) draft.actions = draft.actions.filter(action => action.capability !== key);
    else if (existing) existing.value = value;
    else draft.actions.push({ capability: key, value });
  }

  function renderAutomationsTab() {
    const rule = state.ruleDraft;
    const busy = state.ruleBusy ? 'disabled' : '';
    if (!rule) return `
      <div class="mg-head"><h3>自动化</h3><div class="mg-head-links">
        <button type="button" class="mg-act-btn" data-rule-reset ${busy}>恢复默认</button>
        <button type="button" class="mg-pill-btn primary" data-rule-new ${busy}>+ 新建规则</button>
      </div></div>
      <div class="mg-rule-list">${rules().map(rule => `
        <article class="mg-rule-card" data-rule-id="${esc(rule.id)}">
          <div><h4>${esc(rule.name)} ${rule.builtin ? '<span class="mg-badge">默认</span>' : ''}</h4>
          <p>${esc(describeRule(rule))}</p></div>
          <div class="mg-head-links"><div class="mg-part-seg">${pill(rule.enabled ? '已开启' : '已关闭', `data-rule-toggle ${busy}`, rule.enabled)}</div>
            <button type="button" class="mg-act-btn" data-rule-edit ${busy}>编辑</button>
            ${rule.builtin ? '' : `<button type="button" class="mg-act-btn danger" data-rule-delete ${busy}>删除</button>`}
          </div>
        </article>`).join('') || '<p class="mg-empty">还没有自动化规则</p>'}</div>`;

    const { kind, metric, op, value, hour, room, state: presence, event: memberEv } = rule.trigger;
    const weather = metric === 'weather';
    const devices = controllable();
    const dev = devices.find(dev => dev.id === rule.device_id);
    const mode = rule.conditions.find(condition => ['mode', 'mode_not'].includes(condition.kind));
    const modeValue = mode ? `${mode.kind}:${mode.value === 'normal' ? 'home' : mode.value}` : '';
    const modeChoices = [['', '不限'], ['mode:sleep', '仅在睡眠模式'], ['mode:home', '仅在回家模式'], ['mode_not:away', '非离家模式']];
    if (mode && !modeChoices.some(([key]) => key === modeValue)) modeChoices.push([modeValue, '保留原有模式要求']);
    const familyCond = rule.conditions.find(c => ['someone_home', 'all_away', 'anyone_sleeping', 'nobody_sleeping'].includes(c.kind));
    const familyCondVal = familyCond ? familyCond.kind : '';
    const familyChoices = [
      ['', '不限'],
      ['someone_home', '家里有人时'],
      ['all_away', '全员都离家时'],
      ['anyone_sleeping', '有人正在休息时'],
      ['nobody_sleeping', '全员都清醒时']
    ];
    const isNewRule = !rules().some(saved => saved.id === rule.id);
    return `<div class="mg-head"><div class="mg-head-links">
      <button type="button" class="mg-act-btn" data-rule-back ${busy}>← 返回</button>
      <h3>${isNewRule ? '新建规则' : '编辑规则'}</h3></div></div>
      ${isNewRule ? `<div class="mg-sc-tpl-row">
        <button type="button" class="mg-sc-tpl-btn" data-rule-tpl="cool_hot" ${busy}>室内过热自动制冷</button>
        <button type="button" class="mg-sc-tpl-btn" data-rule-tpl="heat_cold" ${busy}>室内过冷自动制热</button>
        <button type="button" class="mg-sc-tpl-btn" data-rule-tpl="purify_pm" ${busy}>空气偏重自动净化</button>
        <button type="button" class="mg-sc-tpl-btn" data-rule-tpl="corridor_night" ${busy}>深夜走廊有人亮夜灯</button>
      </div>` : ''}
      <form id="mgRuleForm" class="mg-card">
        <div class="mg-sc-summary"><strong>规则预览</strong><span id="mgRulePreview">${esc(describeRule(rule))}</span></div>
        <label class="field-box"><span>规则名称</span><input name="ruleName" value="${esc(rule.name)}" required></label>
        <div class="mg-sc-flow">
          <section class="mg-sc-block is-when">
            <div class="mg-sc-head"><span class="mg-sc-tag">当</span><strong>触发条件</strong></div>
            <div class="mg-rule-fields">
              ${selectRuleField('trigger_kind', '什么时候', [['metric', '环境变化时'], ['time', '每天定时'], ['occupancy', '房间有人或无人时'], ['member_event', '成员在离家/作息时']], kind)}
              ${kind === 'time' ? `<label class="field-box"><span>每天几点</span><input name="ruleTime" type="time" required value="${formatRuleHour(hour)}"></label>`
                : kind === 'occupancy' ? selectRuleField('trigger_room', '哪个房间', occupancyRooms(), room)
                  + selectRuleField('trigger_state', '房间状态', [['occupied', '有人'], ['vacant', '无人']], presence)
                : kind === 'member_event' ? selectRuleField('trigger_event', '成员动作', Object.entries(memberEventNames), memberEv || 'arrive')
                : `${selectRuleField('metric', '关注什么', Object.entries(metrics).map(([key, [label]]) => [key, label]), metric)}
                  ${selectRuleField('op', '满足条件', Object.entries(operators).filter(([key]) => (key === 'contains') === weather), op)}
                  <label class="field-box"><span>${weather ? '天气关键词' : `数值${metrics[metric]?.[1] ? '（' + metrics[metric][1].trim() + '）' : ''}`}</span>
                    <input name="ruleValue" type="${weather ? 'text' : 'number'}" step="any" required value="${esc(value)}"></label>`}
            </div>
          </section>
          <section class="mg-sc-block is-if">
            <div class="mg-sc-head"><span class="mg-sc-tag">如果</span><strong>前提条件</strong><small>可选</small></div>
            <div class="mg-rule-fields">
              ${selectRuleField('condition_mode', '居家模式', modeChoices, modeValue)}
              ${selectRuleField('condition_window', '时段限制', [['', '全天'], ...Object.entries(timeWindows)],
                rule.conditions.find(condition => condition.kind === 'time_window')?.value || '')}
              ${selectRuleField('condition_family', '家庭状态', familyChoices, familyCondVal)}
            </div>
          </section>
          <section class="mg-sc-block is-do">
            <div class="mg-sc-head"><span class="mg-sc-tag">执行</span><strong>执行动作</strong></div>
            <div class="mg-rule-fields">
              ${selectRuleField('action_type', '怎么做', Object.entries(actionTypes), rule.action_type)}
              ${rule.action_type === 'scene' ? selectRuleField('scene_id', '选择场景', Object.entries(sceneList()).map(([id, scene]) => [id, scene.name]), rule.scene_id || '', '请选择场景')
                : rule.action_type === 'device' ? selectRuleField('device_id', '选择设备', devices.map(dev => {
                  const room = ctx.roomOfPlanItem(dev);
                  return [dev.id, `${room ? ctx.shortRoomLabel(room) : '未分区'} · ${dev.name || typeOf(dev).name}`];
                }), rule.device_id || '', '请选择设备')
                : selectRuleField('scope', '范围', scopes(), rule.scope)
                  + selectRuleField('target_role', '设备品类', Object.entries(roleNames).filter(([key]) => key !== 'all'), rule.target_role || '', '请选择品类')}
            </div>
            ${rule.action_type === 'device' && dev && state.ruleRow ? renderDeviceCard(dev, state.ruleRow, true) : ''}
            ${rule.action_type === 'cluster_role' ? renderRuleGroupControls(rule) : ''}
          </section>
        </div>
        <div class="mg-head-links"><button type="submit" class="mg-pill-btn primary" ${busy}>保存</button></div>
      </form>`;
  }

  function controlRow(element) {
    const id = element.closest('[data-control-device]')?.dataset.controlDevice;
    if (state.tab === 'automations') return state.ruleRow?.deviceId === id ? state.ruleRow : null;
    return state.edActions.find(row => row.deviceId === id);
  }

  async function updateRules(request, message, closeEditor = false) {
    if (state.ruleBusy) return;
    state.ruleBusy = true;
    render();
    try {
      const result = await request();
      const snapshot = result?.snapshot || (result?.plan ? result : await ctx.api.get(ctx.getKey()));
      if (closeEditor) { state.ruleDraft = null; state.ruleRow = null; }
      ctx.applySnapshot(snapshot, false);
      ctx.showToast(message);
    } catch (err) {
      ctx.showToast(err.message, true);
    } finally {
      state.ruleBusy = false;
      render();
    }
  }

  function saveRule() {
    const draft = state.ruleDraft;
    if (!draft) return;
    const name = draft.name.trim();
    const { kind, metric, op, value: input, hour, room, state: presence, event: memberEv } = draft.trigger;
    let trigger;
    if (kind === 'time' && Number.isFinite(hour) && hour >= 0 && hour < 24) trigger = { kind, hour };
    else if (kind === 'occupancy' && room && ['occupied', 'vacant'].includes(presence)) trigger = { kind, room, state: presence };
    else if (kind === 'member_event' && memberEv) trigger = { kind, event: memberEv };
    else if (kind === 'metric') {
      const raw = String(input ?? '').trim();
      const value = metric === 'weather' ? raw : Number(raw);
      if (raw && (typeof value === 'string' || Number.isFinite(value))) trigger = { kind, metric, op, value };
    }
    if (!name || !trigger) {
      ctx.showToast('请填好名称和条件', true);
      return;
    }
    const { id, builtin, enabled, action_type } = draft;
    const rule = {
      id, name, builtin, enabled, trigger, conditions: draft.conditions, action_type,
      scene_id: action_type === 'scene' ? draft.scene_id : null,
      device_id: action_type === 'device' ? draft.device_id : null,
      target_role: action_type === 'cluster_role' ? draft.target_role : null,
      scope: action_type === 'cluster_role' ? draft.scope : 'whole_home',
      actions: draft.actions
    };
    if (rule.action_type === 'device') {
      const dev = controllable().find(dev => dev.id === rule.device_id);
      if (!dev) { ctx.showToast('请选择设备', true); return; }
      rule.actions = compileDeviceActions(state.ruleRow, typeOf(dev)).map(({ capability, value }) => ({ capability, value }));
    } else if (rule.action_type === 'scene') {
      if (!sceneList()[rule.scene_id]) { ctx.showToast('请选择场景', true); return; }
      rule.actions = [];
    } else if (!rule.target_role) {
      ctx.showToast('请选择设备品类', true);
      return;
    }
    if (rule.action_type !== 'scene' && !rule.actions.length) {
      ctx.showToast('请至少设置一项动作', true);
      return;
    }
    return updateRules(() => ctx.api.upsertAutomation(ctx.getKey(), rule), '规则已保存', true);
  }

  function renderRoomsTab() {
    const snap = ctx.getSnapshot();
    const rooms = getRooms();
    const occMap = snap?.occupied || {};
    const ovMap = snap?.overrides || {};
    const devOvs = snap?.device_overrides || {};
    const autLabels = [
      ['occupancy', '全自动'],
      ['vacancy', '仅离场关'],
      ['manual', '纯手动']
    ];

    return `
      <div class="mg-head"><h3>房间</h3></div>

      <section class="mg-card">
        <div class="mg-room-policy-list">
          ${rooms.map(r => {
            const aut = r.autonomy || 'occupancy';
            const hasOv = Boolean(ovMap[r.id]) || Object.values(devOvs).some(v => v.room_id === r.id);
            return `
              <div class="mg-policy-row">
                <div class="mg-policy-name">
                  <strong>${esc(ctx.shortRoomLabel(r))}</strong>
                  ${hasOv ? `<button type="button" class="mg-badge info" data-rel-room="${esc(r.id)}">恢复自动</button>` : ''}
                </div>
                <div class="mg-inline-pills">
                  ${autLabels.map(([k, lbl]) =>
                    `<button type="button" class="mg-mini-pill ${aut === k ? 'is-on' : ''}" data-set-aut="${esc(r.id)}:${k}">${lbl}</button>`
                  ).join('')}
                </div>
                <button type="button" class="mg-act-btn ${r.sleep ? 'is-on' : ''}" data-toggle-dnd="${esc(r.id)}">
                  ${r.sleep ? '免打扰' : '常规'}
                </button>
              </div>`;
          }).join('')}
        </div>
      </section>

      <details class="mg-sim-details" ${state.simOpen ? 'open' : ''}>
        <summary data-toggle-sim>环境与传感</summary>
        <form id="mgEnvForm" class="mg-card mg-sim-inner">
          <div class="seg-bar" id="mgSeasonBar">
            ${['春', '夏', '秋', '冬'].map(s =>
              `<button type="button" data-mg-season="${s}" aria-pressed="${state.envSeason === s}">${s}</button>`
            ).join('')}
          </div>
          <div class="grid-3">
            <label class="field-box"><span>室温 °C</span><input type="number" name="indoor" step="0.5" value="${esc(state.envIndoor)}"></label>
            <label class="field-box"><span>湿度 %</span><input type="number" name="humidity" value="${esc(state.envHumidity)}"></label>
            <label class="field-box"><span>照度 lx</span><input type="number" name="lux" value="${esc(state.envLux)}"></label>
          </div>
          <div class="mg-occ-grid">
            ${rooms.map(r => `
              <button type="button" class="mg-occ-pill ${occMap[r.id] ? 'is-on' : ''}" data-sim-occ="${esc(r.id)}">
                <span>${esc(ctx.shortRoomLabel(r))}</span>
                <em>${occMap[r.id] ? '有人' : '无人'}</em>
              </button>
            `).join('')}
          </div>
          <div class="modal-foot">
            <button type="submit" class="btn-primary">应用</button>
          </div>
        </form>
      </details>`;
  }

  // ---------------------------------------------------------------------------
  // Tab 5: 访客（通行证 + 一次性审批）
  // ---------------------------------------------------------------------------
  const memberRoles = { adult: '成年人', elder: '长辈', child: '孩子' };
  const getMembers = () => {
    const snap = ctx.getSnapshot();
    return snap?.role !== 'guest' && Array.isArray(snap?.members) ? snap.members : [];
  };

  const AVATAR_PRESETS = [
    ['assets/avatars/dad.jpg', '爸爸'],
    ['assets/avatars/mom.jpg', '妈妈'],
    ['assets/avatars/grandma.jpg', '奶奶'],
    ['assets/avatars/son.jpg', '儿子'],
    ['assets/avatars/me.jpg', '青年'],
    ['assets/avatars/extra1.jpg', '女士']
  ];

  function defaultMemberDraft(rooms, existing = null) {
    const restId = rooms.find(r => r.zone === 'rest')?.id || rooms[0]?.id || '';
    const pubId = rooms.find(r => r.id === 'living')?.id || rooms.find(r => r.zone === 'public')?.id || restId;
    const base = {
      name: '',
      role_tag: 'adult',
      avatar_color: 'blue',
      avatar_url: 'assets/avatars/extra1.jpg',
      bedroom_id: restId,
      focus_room_id: pubId,
      pref_temp: 25,
      sleep_temp: 26,
      ac_fan: '自动',
      sleep_ac_fan: '静音',
      light_temp: '自然光',
      light_level: 75,
      sleep_nightlight: 0,
      sleep_curtain: 0,
      wake_curtain: 75,
      wake_light_level: 45,
      bedtime: '23:00',
      waketime: '07:30',
      auto_schedule: true,
      late_return_level: 20,
      auto_off_on_leave: true,
      favorite_scenes: ['home', 'sleep']
    };
    if (!existing) return base;
    return {
      ...base,
      ...existing,
      favorite_scenes: Array.isArray(existing.favorite_scenes) ? [...existing.favorite_scenes] : [...base.favorite_scenes]
    };
  }

  function formatRangeVal(name, val) {
    const n = Number(val ?? 0);
    if (name === 'sleep_nightlight') return n <= 0 ? '全关' : `${n}%`;
    if (name === 'wake_light_level') return n <= 0 ? '不开灯' : `${n}%`;
    return `${n}%`;
  }

  function renderMemberForm(rooms) {
    const draft = state.memberDraft;
    if (!draft) return '';
    const roomOptions = (selectedId, emptyLabel) => [
      `<option value="" ${rooms.some(r => r.id === selectedId) ? '' : 'selected'} disabled>${rooms.length ? emptyLabel : '暂无可选房间'}</option>`,
      ...rooms.map(r => `<option value="${esc(r.id)}" ${r.id === selectedId ? 'selected' : ''}>${esc(r.name)}</option>`)
    ].join('');
    const roleOptions = Object.entries(memberRoles).map(([role, label]) =>
      `<option value="${role}" ${role === draft.role_tag ? 'selected' : ''}>${label}</option>`).join('');
    const optList = (opts, cur) => opts.map(v => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
    const scenesMap = ctx.getSnapshot()?.scenes || {};
    const sceneLabel = { normal: '日常', home: '回家', arriving: '快到家', sleep: '睡眠', away: '离家' };
    const sceneIds = ['home', 'sleep', 'arriving', 'away', ...Object.keys(scenesMap).filter(k => !scenesMap[k]?.builtin)].slice(0, 8);
    const favs = Array.isArray(draft.favorite_scenes) ? draft.favorite_scenes : [];
    const sliderField = (name, label, min, max, step = 1) => `
      <label class="field-box mg-range-box">
        <div class="mg-range-head"><span>${label}</span><strong data-mf-val="${name}">${esc(formatRangeVal(name, draft[name]))}</strong></div>
        <input name="${name}" type="range" min="${min}" max="${max}" step="${step}" value="${esc(draft[name] ?? min)}">
      </label>`;

    return `
      <form id="mgMemberForm" class="mg-member-card mg-member-editor">
        <div class="mg-card-head">
          <strong>${draft.id != null ? `编辑「${esc(draft.name)}」个人档案` : '新建家庭成员档案'}</strong>
          <button type="button" class="mg-act-btn" data-member-cancel>收起</button>
        </div>

        <div class="mg-member-sections">
          <div class="mg-member-sec">
            <h5>基本与常用空间</h5>
            <div class="mg-member-fields">
              <label class="field-box"><span>姓名</span><input name="name" required maxlength="70" value="${esc(draft.name)}"></label>
              <label class="field-box"><span>身份</span><select name="role_tag">${roleOptions}</select></label>
              <label class="field-box"><span>所属卧室</span><select name="bedroom_id" required>${roomOptions(draft.bedroom_id, '请选择卧室')}</select></label>
              <label class="field-box"><span>常用活动区</span><select name="focus_room_id">${roomOptions(draft.focus_room_id, '默认客厅')}</select></label>
            </div>
            <div class="mg-avatar-row">
              <span class="mg-muted">真实头像</span>
              <div class="mg-avatar-picker" role="group" aria-label="选择头像">
                ${AVATAR_PRESETS.map(([url, lbl]) => `
                  <button type="button" class="mg-avatar-opt${draft.avatar_url === url ? ' is-on' : ''}" data-member-avatar="${esc(url)}" title="${esc(lbl)}" aria-pressed="${draft.avatar_url === url}">
                    <img src="${esc(url)}" alt="${esc(lbl)}">
                  </button>`).join('')}
                ${draft.avatar_url && !AVATAR_PRESETS.some(([u]) => u === draft.avatar_url) ? `
                  <button type="button" class="mg-avatar-opt is-on" data-member-avatar="${esc(draft.avatar_url)}" title="当前自定义照片" aria-pressed="true">
                    <img src="${esc(draft.avatar_url)}" alt="当前头像">
                  </button>` : ''}
                <label class="mg-act-btn mg-avatar-upload">
                  上传照片
                  <input type="file" accept="image/*" data-member-photo hidden>
                </label>
              </div>
            </div>
          </div>

          <div class="mg-member-sec">
            <h5>温控与风感偏好</h5>
            <div class="mg-member-fields">
              <label class="field-box"><span>日常舒适温度 (°C)</span><input name="pref_temp" type="number" min="18" max="29" step="0.5" required value="${esc(draft.pref_temp)}"></label>
              <label class="field-box"><span>睡眠目标温度 (°C)</span><input name="sleep_temp" type="number" min="18" max="29" step="0.5" required value="${esc(draft.sleep_temp)}"></label>
              <label class="field-box"><span>日间空调风速</span><select name="ac_fan">${optList(['静音', '低风', '自动'], draft.ac_fan)}</select></label>
              <label class="field-box"><span>睡眠空调风速</span><select name="sleep_ac_fan">${optList(['静音', '低风', '自动'], draft.sleep_ac_fan)}</select></label>
            </div>
          </div>

          <div class="mg-member-sec">
            <h5>照明与独立睡眠习惯</h5>
            <div class="mg-member-fields">
              <label class="field-box"><span>日常偏好色温</span><select name="light_temp">${optList(['暖白', '自然光', '冷白'], draft.light_temp)}</select></label>
              ${sliderField('light_level', '日常照明亮度', 20, 100, 5)}
              ${sliderField('sleep_nightlight', '入睡睡眠夜灯', 0, 25, 1)}
              ${sliderField('sleep_curtain', '入睡窗帘开度', 0, 30, 5)}
              ${sliderField('wake_curtain', '起床窗帘开度', 0, 100, 5)}
              ${sliderField('wake_light_level', '起床唤醒灯光', 0, 100, 5)}
            </div>
          </div>

          <div class="mg-member-sec">
            <h5>作息规则与快捷场景</h5>
            <div class="mg-member-fields">
              <label class="field-box"><span>入睡时间</span><input name="bedtime" type="time" value="${esc(draft.bedtime || '23:00')}"></label>
              <label class="field-box"><span>起床时间</span><input name="waketime" type="time" value="${esc(draft.waketime || '07:30')}"></label>
              ${sliderField('late_return_level', '晚归迎宾亮度', 10, 40, 5)}
            </div>
            <div class="mg-member-toggles">
              <label class="mg-check-pill"><input type="checkbox" name="auto_schedule" ${draft.auto_schedule !== false ? 'checked' : ''}><span>按作息时间自动切换睡眠 / 起床</span></label>
              <label class="mg-check-pill"><input type="checkbox" name="auto_off_on_leave" ${draft.auto_off_on_leave !== false ? 'checked' : ''}><span>最后一人离房后随手关停专属卧室设备</span></label>
            </div>
            <div class="mg-scene-pick-wrap">
              <span class="mg-muted">绑定快捷场景（最多 3 项，在成员浮窗中一键触发）</span>
              <div class="mg-chip-row">
                ${sceneIds.map(sid => {
                  const lbl = sceneLabel[sid] || scenesMap[sid]?.name || sid;
                  const on = favs.includes(sid);
                  return `<button type="button" class="mg-room-chip ${on ? 'is-on' : ''}" data-member-scene="${esc(sid)}">${esc(lbl)}</button>`;
                }).join('')}
              </div>
            </div>
          </div>
        </div>

        <div class="modal-foot">
          <button type="button" class="mg-act-btn" data-member-cancel>取消</button>
          <button type="submit" class="btn-primary" ${state.memberBusy || !rooms.length ? 'disabled' : ''}>保存档案</button>
        </div>
      </form>`;
  }

  function renderMembers(rooms, allRooms) {
    const members = getMembers();
    const activeMid = ctx.getSnapshot()?.active_member_id || members[0]?.id;
    const temp = (value, fallback) => Number(value ?? fallback).toFixed(1).replace(/\.0$/, '');
    const roomName = rid => allRooms.find(r => r.id === rid)?.name || '默认';
    return `
      <section class="mg-card">
        <div class="mg-card-head">
          <h4>家庭成员档案</h4>
          <div class="mg-member-tools">
            <button type="button" class="mg-act-btn" data-member-new>+ 添加成员</button>
          </div>
        </div>
        ${renderMemberForm(rooms)}
        <div class="mg-member-list">
          ${members.map(mb => {
            const id = esc(mb.id);
            const isCur = String(mb.id) === String(activeMid);
            const bedRoom = allRooms.find(r => r.id === mb.bedroom_id);
            const focusName = roomName(mb.focus_room_id);
            const home = mb.presence === 'home';
            const stKey = home ? (mb.sleeping ? 'sleeping' : 'home') : (mb.presence === 'arriving' ? 'arriving' : 'away');
            const curState = home ? (mb.sleeping ? 'sleep' : 'home') : (mb.presence || 'away');
            const status = home ? (mb.sleeping ? '休息中' : '在家') : mb.presence === 'arriving' ? '快到家' : '已出门';
            const tone = home ? (mb.sleeping ? 'is-sleeping' : 'ok') : mb.presence === 'arriving' ? 'info' : 'muted';
            const avColor = ['blue', 'rose', 'amber', 'mint', 'indigo', 'violet'].includes(mb.avatar_color) ? mb.avatar_color : 'blue';
            const initial = String(mb.name || '?').trim().slice(0, 1);
            const nightTxt = Number(mb.sleep_nightlight || 0) > 0 ? `夜灯 ${mb.sleep_nightlight}%` : '睡全关灯';
            return `
              <article class="mg-member-card${isCur ? ' is-active-user' : ''}">
                <div class="mg-member-head">
                  <span class="mg-member-avatar-wrap">
                    ${mb.avatar_url
                      ? `<img class="mg-member-photo" src="${esc(mb.avatar_url)}" alt="${esc(mb.name)}">`
                      : `<span class="tv-av is-card tv-av-${avColor}"><span>${esc(initial)}</span></span>`}
                    <span class="tv-dot is-${stKey}" aria-hidden="true"></span>
                  </span>
                  <strong>${esc(mb.name)}</strong>
                  ${isCur ? '<span class="mg-badge info">当前使用</span>' : ''}
                  <span class="mg-badge ${tone}">${status}</span>
                  <span class="mg-badge muted">${esc(memberRoles[mb.role_tag] || memberRoles.adult)}</span>
                </div>
                <p class="mg-muted">${esc(bedRoom?.name || '未分配卧室')} · 常用 ${esc(focusName)}</p>
                <div class="mg-member-tags">
                  <span class="mg-tag">日 ${temp(mb.pref_temp, 25)}°C / 睡 ${temp(mb.sleep_temp, 26)}°C</span>
                  <span class="mg-tag">${esc(mb.light_temp || '自然光')} ${mb.light_level ?? 75}% · ${nightTxt}</span>
                  <span class="mg-tag">窗帘 睡${mb.sleep_curtain ?? 0}%/醒${mb.wake_curtain ?? 75}%</span>
                  <span class="mg-tag">${esc(mb.bedtime || '23:00')}–${esc(mb.waketime || '07:30')}${mb.auto_schedule ? ' 自动' : ''}</span>
                </div>
                <div class="mg-scale-seg mg-member-seg" role="group" aria-label="${esc(mb.name)}状态">
                  ${[['home', '在家'], ['sleep', '休息'], ['arriving', '快到家'], ['away', '出门']].map(([k, lbl]) =>
                    `<button type="button" data-member-state="${id}:${k}" aria-pressed="${curState === k}">${lbl}</button>`
                  ).join('')}
                </div>
                <div class="mg-member-tools">
                  <button type="button" class="mg-act-btn primary" data-member-apply="${id}">套用到${esc(focusName)}</button>
                  <button type="button" class="mg-act-btn" data-member-edit="${id}">编辑档案</button>
                  <button type="button" class="mg-act-btn danger" data-member-del="${id}" aria-label="移除${esc(mb.name)}" ${members.length <= 1 ? 'hidden' : ''}>✕</button>
                </div>
              </article>`;
          }).join('')}
        </div>
      </section>`;
  }

  function renderMembersTab() {
    const snap = ctx.getSnapshot();
    const rooms = getRooms();
    return `
      <div class="mg-head"><h3>家庭成员</h3></div>
      ${renderMembers(rooms, snap?.plan?.rooms || [])}`;
  }

  function renderGuestTab() {
    const snap = ctx.getSnapshot();
    const gp = snap?.guest_pass;
    const reqs = snap?.guest_requests || [];
    const rooms = getRooms();
    const pendingReqs = reqs.filter(r => r.status === 'pending');

    if (!state.gpRooms.length && rooms.length) {
      state.gpRooms = rooms.filter(r => r.zone === 'public').map(r => r.id);
    }

    const expStr = gp?.expires_at
      ? new Date(gp.expires_at * 1000).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
      : '';

    return `
      <div class="mg-head">
        <h3>访客管理</h3>
        <button type="button" class="mg-act-btn" data-switch-role>切换为访客视角…</button>
      </div>

      ${pendingReqs.length ? `
        <section class="mg-card">
          <div class="mg-card-head"><h4>临时申请</h4></div>
          <div class="mg-scene-list">
            ${pendingReqs.map(rq => `
              <div class="mg-scene-row">
                <div><strong>${esc(rq.summary)}</strong></div>
                <div class="mg-asset-acts">
                  <button type="button" class="mg-act-btn primary" data-gp-review="${esc(rq.req_id)}:1">允许</button>
                  <button type="button" class="mg-act-btn" data-gp-review="${esc(rq.req_id)}:0">婉拒</button>
                </div>
              </div>
            `).join('')}
          </div>
        </section>` : ''}

      ${gp ? `
        <section class="mg-card mg-pass-active">
          <div class="mg-card-head">
            <div>
              <h4>${esc(gp.label)} · 生效中</h4>
              <p class="mg-muted">有效至 ${esc(expStr)} · Wi-Fi ${esc(gp.wifi_note || '未填写')}</p>
            </div>
            <button type="button" class="mg-act-btn danger" data-gp-revoke>结束接待</button>
          </div>
          <div class="mg-pass-pin-box">
            <span class="mg-muted">临时口令</span>
            <strong class="mg-pass-pin">${esc(String(gp.pin).split('').join(' '))}</strong>
          </div>
          <div class="mg-chip-row">
            ${(gp.allowed_rooms || []).map(rid => {
              const r = rooms.find(x => x.id === rid);
              return r ? `<span class="mg-badge">${esc(ctx.shortRoomLabel(r))}</span>` : '';
            }).join('')}
            ${gp.temp_bounds ? `<span class="mg-badge muted">空调 ${gp.temp_bounds[0]}–${gp.temp_bounds[1]}°C</span>` : ''}
          </div>
        </section>` : `
        <section class="mg-card">
          <div class="mg-card-head"><h4>发放临时通行证</h4></div>
          <div class="mg-nearby-grid">
            ${[
              ['party', '聚会卡', '4 小时 · 公共区'],
              ['stay', '留宿卡', '2 天 · 公共区与客房'],
              ['service', '家政卡', '2 小时 · 仅照明窗帘']
            ].map(([k, title, sub]) => `
              <button type="button" class="mg-nearby-card ${state.gpPreset === k ? 'is-selected' : ''}" data-gp-preset="${k}">
                <strong>${title}</strong>
                <span class="mg-muted">${sub}</span>
              </button>
            `).join('')}
          </div>
          <div class="field-box">
            <span>开放房间</span>
            <div class="mg-chip-row">
              ${rooms.map(r => `
                <button type="button" class="mg-chip ${state.gpRooms.includes(r.id) ? 'is-on' : ''}" data-gp-room="${esc(r.id)}">${esc(ctx.shortRoomLabel(r))}</button>
              `).join('')}
            </div>
          </div>
          <div class="grid-2">
            <label class="field-box"><span>有效时长（小时）</span><input id="mgGpHours" type="number" min="1" max="168" value="${esc(state.gpHours)}"></label>
            <label class="field-box"><span>Wi-Fi 提示</span><input id="mgGpWifi" value="${esc(state.gpWifi)}" placeholder="如 Home_5G"></label>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn-primary" data-gp-create>生成临时口令</button>
          </div>
        </section>`}`;
  }

  function render() {
    nav.querySelectorAll('[data-tab]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.tab === state.tab));
    });

    if (state.tab === 'assets') stage.innerHTML = renderAssetsTab();
    else if (state.tab === 'pair') stage.innerHTML = renderPairTab();
    else if (state.tab === 'scenes') stage.innerHTML = renderScenesTab();
    else if (state.tab === 'automations') stage.innerHTML = renderAutomationsTab();
    else if (state.tab === 'rooms') stage.innerHTML = renderRoomsTab();
    else if (state.tab === 'members') stage.innerHTML = renderMembersTab();
    else if (state.tab === 'guest') stage.innerHTML = renderGuestTab();
    else if (state.tab === 'logs') stage.innerHTML = renderLogsTab();

    wireDropzone();
  }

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
    if (!b || state.sceneBusy || state.ruleBusy) return;
    state.tab = b.dataset.tab;
    if (state.tab === 'pair') { state.pairStep = 'discover'; state.pairErr = ''; }
    if (state.tab === 'logs') loadLogs();
    render();
  };

  stage.addEventListener('input', e => {
    if (state.sceneBusy || state.ruleBusy) return;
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
    } else if (e.target.id === 'mgPairCode') {
      state.pairCodeInput = e.target.value;
    } else if (e.target.id === 'mgPairName') {
      state.pairName = e.target.value;
    } else if (state.ruleDraft && e.target.name === 'ruleName') {
      state.ruleDraft.name = e.target.value;
    } else if (state.ruleDraft && e.target.name === 'ruleValue') {
      state.ruleDraft.trigger.value = e.target.value;
      const pv = document.getElementById('mgRulePreview'); if (pv) pv.textContent = describeRule(state.ruleDraft);
    } else if (e.target.id === 'mgEdName') {
      state.edName = e.target.value;
    } else if (state.ruleDraft && e.target.name === 'ruleTime') {
      const value = e.target.value;
      const [hours, minutes] = value.split(':').map(Number);
      state.ruleDraft.trigger.hour = value ? hours + minutes / 60 : null;
      const pv = document.getElementById('mgRulePreview'); if (pv) pv.textContent = describeRule(state.ruleDraft);
    } else if (state.ruleDraft && e.target.matches('[data-rule-range]')) {
      setRuleCap(state.ruleDraft, e.target.dataset.ruleRange, Number(e.target.value));
      e.target.nextElementSibling.textContent = e.target.value + (e.target.dataset.unit || '%');
      const pv = document.getElementById('mgRulePreview'); if (pv) pv.textContent = describeRule(state.ruleDraft);
    } else if (e.target.matches('[data-group-position]')) {
      const group = groupForControl(e.target);
      if (group) {
        group.caps.position = Number(e.target.value);
        e.target.nextElementSibling.textContent = e.target.value + '%';
      }
    } else if (e.target.matches('[data-cap-range]')) {
      const row = controlRow(e.target);
      if (row) {
        row.caps[e.target.dataset.capRange] = Number(e.target.value);
        e.target.nextElementSibling.textContent = e.target.value + e.target.dataset.unit;
      }
    } else if (e.target.id === 'mgGpHours') {
      state.gpHours = Number(e.target.value) || 4;
    } else if (e.target.id === 'mgGpWifi') {
      state.gpWifi = e.target.value;
    }
  });

  stage.addEventListener('change', e => {
    if (state.sceneBusy || state.ruleBusy) return;
    const { ruleField: field, groupField, ruleCap } = e.target.dataset;
    const draft = state.ruleDraft;
    const { value } = e.target;
    if (groupField && state.edGroupDraft) {
      const group = state.edGroupDraft;
      if (groupField === 'when') {
        group.when = decodeWhen(value);
      } else if (groupField === 'role') {
        group.role = value;
        group.caps = value === 'shade' ? { position: 80 }
          : value === 'hvac' ? { power: true, mode: '制热', target: 22 }
          : { power: true };
      } else if (groupField === 'power') {
        const on = value === 'true';
        if (group.role === 'hvac') {
          group.caps = on ? { power: true, mode: group.caps.mode || '制热', target: group.caps.target ?? 22 } : { power: false };
        } else {
          group.caps.power = on;
        }
      } else if (groupField === 'hvac_mode') {
        group.caps.power = true;
        group.caps.mode = value;
        if (value === '送风') delete group.caps.target;
        else if (group.caps.target == null) group.caps.target = value === '制热' ? 22 : 26;
      } else if (groupField === 'hvac_target') {
        group.caps.power = true;
        group.caps.target = Number(value);
      } else {
        group[groupField] = groupField === 'delay_sec' ? Number(value) : value;
      }
      render();
    } else if (ruleCap && draft) {
      setRuleCap(draft, ruleCap, value ? JSON.parse(value) : undefined);
    } else if (field && draft) {
      if (field === 'trigger_kind') draft.trigger = defaultTrigger(value);
      else if (field === 'trigger_room') draft.trigger.room = value;
      else if (field === 'trigger_state') draft.trigger.state = value;
      else if (field === 'trigger_event') draft.trigger.event = value;
      else if (field === 'metric') {
        if ((draft.trigger.metric === 'weather') !== (value === 'weather')) {
          draft.trigger.op = value === 'weather' ? 'contains' : '>=';
          draft.trigger.value = '';
        }
        draft.trigger.metric = value;
      } else if (field === 'op') {
        draft.trigger.op = value;
      } else if (field === 'condition_mode') {
        draft.conditions = draft.conditions.filter(condition => !['mode', 'mode_not'].includes(condition.kind));
        if (value) {
          const [kind, mode] = value.split(':');
          draft.conditions.push({ kind, value: mode });
        }
      } else if (field === 'condition_window') {
        draft.conditions = draft.conditions.filter(condition => condition.kind !== 'time_window');
        if (value) draft.conditions.push({ kind: 'time_window', value });
      } else if (field === 'condition_family') {
        draft.conditions = draft.conditions.filter(c => !['someone_home', 'all_away', 'anyone_sleeping', 'nobody_sleeping'].includes(c.kind));
        if (value) draft.conditions.push({ kind: value, value: true });
      } else if (field === 'condition_home') {
        draft.conditions = draft.conditions.filter(condition => condition.kind !== 'someone_home');
        if (e.target.checked) draft.conditions.push({ kind: 'someone_home', value: true });
      } else {
        if ((field === 'target_role' && value !== draft.target_role)
          || (field === 'action_type' && value === 'cluster_role' && !draft.target_role)) {
          draft.actions = field === 'target_role' && value
            ? [value === 'shade' ? { capability: 'position', value: 20 } : { capability: 'power', value: true }]
            : [];
        }
        draft[field] = value;
        if (field === 'device_id') {
          const dev = controllable().find(dev => dev.id === value);
          state.ruleRow = dev ? { ...makeDeviceRow(dev), mode: 'on' } : null;
        }
      }
      render();
    } else if (e.target.matches('[data-cap-range], [data-group-position], [data-rule-range]')) render();
    else if (e.target.id === 'mgEdClimate') state.edClimate = e.target.checked;
    else if (e.target.id === 'mgEdRestore') state.edKind = e.target.checked ? 'activity' : 'stage';
    else if (e.target.id === 'mgEdPinned') state.edPinned = e.target.checked;
    else if (e.target.matches('[data-member-photo]') && state.memberDraft) {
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

  function groupForControl(control) {
    const row = control.closest('[data-group-index]');
    return row ? state.edGroupActions[Number(row.dataset.groupIndex)] : state.edGroupDraft;
  }

  async function saveSceneEditor(goToAutomation = false) {
    if (state.sceneBusy) return;
    if (!state.edName.trim()) { state.sceneErr = '请输入场景名称'; render(); return; }
    const id = state.editingSceneId === '__new__' ? `scene_${Date.now().toString(36)}` : state.editingSceneId;
    const payload = { ...sceneDraft(), id, kind: state.edKind, pinned: state.edPinned };
    state.sceneBusy = true;
    render();
    try {
      const res = await ctx.api.saveScene(ctx.getKey(), payload);
      state.editingSceneId = null;
      state.sceneErr = '';
      ctx.applySnapshot(res.snapshot, false);
      if (goToAutomation) {
        state.tab = 'automations';
        const nightLight = rules().find(rule => rule.id === 'auto_sleep_corridor');
        if (nightLight) openRuleEditor(nightLight);
      }
      ctx.showToast(`已保存「${res.scene.name}」`);
    } catch (err) {
      state.sceneErr = err.message;
    } finally {
      state.sceneBusy = false;
      render();
    }
  }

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
      if (modal.open && state.tab === 'guest') render();
    }
  }

  stage.addEventListener('click', async e => {
    const t = e.target;
    if (state.sceneBusy || state.ruleBusy) return;
    const capButton = t.closest('[data-cap-key], [data-cap-keep], [data-device-mode], [data-device-delay]');
    if (capButton) {
      const row = controlRow(capButton);
      if (!row || capButton.disabled) return;
      if (capButton.hasAttribute('data-device-delay')) {
        row.delay_sec = nextDelay(row.delay_sec);
      } else if (capButton.hasAttribute('data-cap-keep')) {
        const key = capButton.dataset.capKeep;
        if (!row.keepCaps.delete(key)) row.keepCaps.add(key);
      } else if (capButton.dataset.deviceMode) row.mode = capButton.dataset.deviceMode;
      else row.caps[capButton.dataset.capKey] = JSON.parse(capButton.dataset.capValue);
      render();
      return;
    }

    if (state.tab === 'automations' && !state.ruleBusy) {
      const rangeToggle = t.closest('[data-rule-range-toggle]');
      if (rangeToggle && state.ruleDraft) {
        const key = rangeToggle.dataset.ruleRangeToggle;
        const field = Object.fromEntries(ruleGroupFields(state.ruleDraft))[key];
        const enabled = state.ruleDraft.actions.some(action => action.capability === key);
        if (field) setRuleCap(state.ruleDraft, key, enabled ? undefined : field.default ?? field.min);
        render();
        return;
      }
      const rule = rules().find(rule => rule.id === t.closest('[data-rule-id]')?.dataset.ruleId);
      if (t.closest('[data-rule-back]')) { state.ruleDraft = null; state.ruleRow = null; render(); return; }
      if (t.closest('[data-rule-new]')) { openRuleEditor(); render(); return; }
      const ruleTplBtn = t.closest('[data-rule-tpl]');
      if (ruleTplBtn && state.ruleDraft) {
        const key = ruleTplBtn.dataset.ruleTpl;
        const baseId = state.ruleDraft.id;
        const RULE_PRESETS = {
          cool_hot: {
            name: '室内过热自动制冷',
            trigger: { kind: 'metric', metric: 'indoor', op: '>=', value: 28 },
            conditions: [],
            action_type: 'cluster_role',
            scope: 'whole_home',
            target_role: 'hvac',
            actions: [{ capability: 'power', value: true }, { capability: 'mode', value: '制冷' }]
          },
          heat_cold: {
            name: '室内过冷自动制热',
            trigger: { kind: 'metric', metric: 'indoor', op: '<=', value: 16 },
            conditions: [],
            action_type: 'cluster_role',
            scope: 'whole_home',
            target_role: 'hvac',
            actions: [{ capability: 'power', value: true }, { capability: 'mode', value: '制热' }]
          },
          purify_pm: {
            name: '空气偏重自动净化',
            trigger: { kind: 'metric', metric: 'pm25', op: '>=', value: 75 },
            conditions: [],
            action_type: 'cluster_role',
            scope: 'whole_home',
            target_role: 'air_purifier',
            actions: [{ capability: 'power', value: true }, { capability: 'mode', value: '强力' }]
          },
          corridor_night: {
            name: '深夜走廊有人亮夜灯',
            trigger: { kind: 'occupancy', room: 'corridor', state: 'occupied' },
            conditions: [{ kind: 'time_window', value: 'night' }],
            action_type: 'cluster_role',
            scope: 'corridor',
            target_role: 'lighting',
            actions: [{ capability: 'power', value: true }, { capability: 'level', value: 20 }]
          }
        };
        const preset = RULE_PRESETS[key];
        if (preset) {
          openRuleEditor({
            id: baseId, builtin: false, enabled: true, device_id: null, scene_id: null,
            ...preset
          });
          render();
          return;
        }
      }
      if (t.closest('[data-rule-edit]') && rule) { openRuleEditor(rule); render(); return; }
      if (t.closest('[data-rule-toggle]') && rule) {
        return updateRules(() => ctx.api.upsertAutomation(ctx.getKey(), { ...rule, enabled: !rule.enabled }), rule.enabled ? '规则已关闭' : '规则已开启');
      }
      if (t.closest('[data-rule-delete]') && rule && !rule.builtin) {
        return updateRules(() => ctx.api.deleteAutomation(ctx.getKey(), rule.id), '规则已删除');
      }
      if (t.closest('[data-rule-reset]')) {
        return updateRules(() => ctx.api.resetAutomations(ctx.getKey()), '已恢复默认规则');
      }
    }

    const goTab = t.closest('[data-go-tab]');
    if (goTab) { state.tab = goTab.dataset.goTab; state.pairStep = 'discover'; render(); return; }

    const rf = t.closest('[data-room-filter]');
    if (rf) { state.roomFilter = rf.dataset.roomFilter; render(); return; }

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

    // Pairing flow (Real Camera QR Scan / QR Image Upload / 8-Digit Code Lookup + Ceiling Bulb Install)
    if (t.closest('[data-install-ceiling-bulb]')) {
      stopCameraScan();
      modal.close();
      ctx.startInstallBulb?.();
      return;
    }
    if (t.closest('[data-camera-scan]')) {
      startLiveQrCamera();
      return;
    }
    if (t.closest('[data-upload-qr]')) {
      document.getElementById('mgQrFileInput')?.click();
      return;
    }
    if (t.closest('[data-sim-scan]')) {
      try {
        const dev = await ctx.api.lookupPairing('', true);
        startPairing({ setupCode: dev.setup_code, code: dev.code, name: dev.name, category: dev.category, capabilities: dev.capabilities, cap: dev.cap });
      } catch (err) { state.pairErr = err.message; render(); }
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

    // Scenes & Visual Scene Editor
    if (t.closest('[data-ed-back]')) { state.editingSceneId = null; render(); return; }
    if (t.closest('[data-ed-reset]')) {
      const sid = state.editingSceneId;
      if (!sid || !state.edBuiltin) return;
      try {
        const res = await ctx.api.resetScene(ctx.getKey(), sid);
        ctx.applySnapshot(res.snapshot, false);
        openSceneEditor(sid);
        ctx.showToast('已恢复默认');
        render();
      } catch (err) { state.sceneErr = err.message; render(); }
      return;
    }
    const editSc = t.closest('[data-edit-scene]');
    if (editSc) { openSceneEditor(editSc.dataset.editScene); render(); return; }
    const edSec = t.closest('[data-ed-sec]');
    if (edSec) { state.edSecurity = edSec.dataset.edSec; render(); return; }
    const filter = t.closest('[data-ed-filter]');
    if (filter) { state.edFilter = filter.dataset.edFilter; state.edRoom = null; render(); return; }
    if (t.closest('[data-ed-room-picker]')) {
      state.edRoomPicker = !state.edRoomPicker;
      if (!state.edRoomPicker) state.edRoom = null;
      render();
      return;
    }
    const roomChip = t.closest('[data-ed-room]');
    if (roomChip) {
      const id = roomChip.dataset.edRoom;
      state.edRoom = state.edRoom === id ? null : id;
      render();
      return;
    }
    if (t.closest('[data-group-open]')) {
      state.edGroupDraft = state.edGroupDraft ? null : { scope: 'whole_home', role: 'all', caps: { power: false }, delay_sec: 0, when: null };
      render();
      return;
    }
    if (t.closest('[data-group-add]') && state.edGroupDraft && state.edGroupActions.length < 20) {
      let id = `group_${Date.now().toString(36)}`;
      while (state.edGroupActions.some(group => group.id === id)) id += '_';
      state.edGroupActions.push({ ...state.edGroupDraft, id });
      state.edGroupDraft = null;
      render();
      return;
    }
    const groupEdit = t.closest('[data-group-delete], [data-group-delay], [data-group-power]');
    if (groupEdit) {
      const group = groupForControl(groupEdit);
      if (!group) return;
      if (groupEdit.hasAttribute('data-group-delete')) state.edGroupActions = state.edGroupActions.filter(item => item !== group);
      else if (groupEdit.hasAttribute('data-group-delay')) group.delay_sec = nextDelay(group.delay_sec);
      else group.caps.power = group.caps.power === false;
      render();
      return;
    }
    if (t.closest('[data-go-sleep-auto]')) return saveSceneEditor(true);
    if (t.closest('[data-ed-stage]') && ctx.startSceneStaging) {
      const reopen = () => { if (!modal.open) modal.showModal(); render(); };
      modal.close();
      ctx.startSceneStaging({
        sceneName: state.edName.trim() || '当前场景',
        onFinish: captured => { mergeStagedDevices(captured); reopen(); },
        onCancel: reopen
      });
      return;
    }
    if (t.closest('[data-ed-grab]')) {
      state.edActions = controllable().map(dev => makeDeviceRow(dev, {}, true));
      render();
      return;
    }
    if (t.closest('[data-ed-preview]')) {
      try {
        const res = await ctx.api.scene(ctx.getKey(), state.editingSceneId, { preview: true, draft: sceneDraft() });
        ctx.applySnapshot(res, false);
        ctx.showToast('已在家中视图预览');
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    if (t.closest('[data-ed-save]')) return saveSceneEditor();

    if (t.closest('[data-capture-scene]')) {
      try {
        const res = await ctx.api.captureScene(ctx.getKey(), {});
        ctx.applySnapshot(res.snapshot, false);
        ctx.showToast(`已保存「${res.scene.name}」`);
        render();
      } catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const scTpl = t.closest('[data-scene-tpl]');
    if (scTpl) {
      const k = scTpl.dataset.sceneTpl;
      const items = getItems();
      let rows = [];
      const livingLamp = items.find(x => x.type === 'lamp' && ctx.roomOfPlanItem(x)?.id === 'living') || items.find(x => x.type === 'lamp');
      const livingAc = items.find(x => x.type === 'ac' && ctx.roomOfPlanItem(x)?.id === 'living') || items.find(x => x.type === 'ac');
      const curtain = items.find(x => x.type === 'curtain');
      const studyLamp = items.find(x => x.type === 'lamp' && ['study', 'bed3'].includes(ctx.roomOfPlanItem(x)?.id)) || livingLamp;
      if (k === 'movie') {
        state.edName = '客厅观影';
        rows = [
          ...(livingLamp ? [{ deviceId: livingLamp.id, delay_sec: 0, caps: { power: false } }] : []),
          ...(curtain ? [{ deviceId: curtain.id, delay_sec: 0, caps: { position: 0 } }] : []),
          ...(livingAc ? [{ deviceId: livingAc.id, delay_sec: 0, caps: { power: true, target: 25 } }] : [])
        ];
      } else if (k === 'reading') {
        state.edName = '书房看书';
        rows = [...(studyLamp ? [{ deviceId: studyLamp.id, delay_sec: 0, caps: { power: true, level: 85, color_temp: '自然光' } }] : [])];
      } else if (k === 'hosting') {
        state.edName = '客厅会客';
        rows = [
          ...(livingLamp ? [{ deviceId: livingLamp.id, delay_sec: 0, caps: { power: true, level: 90, color_temp: '自然光' } }] : []),
          ...(curtain ? [{ deviceId: curtain.id, delay_sec: 0, caps: { position: 85 } }] : []),
          ...(livingAc ? [{ deviceId: livingAc.id, delay_sec: 0, caps: { power: true, target: 24 } }] : [])
        ];
      } else if (k === 'nap') {
        state.edName = '午休';
        rows = [
          ...(livingLamp ? [{ deviceId: livingLamp.id, delay_sec: 10, caps: { power: false } }] : []),
          ...(curtain ? [{ deviceId: curtain.id, delay_sec: 0, caps: { position: 0 } }] : [])
        ];
      }
      const byId = new Map(rows.map(row => [row.deviceId, row]));
      state.edActions = controllable().map(dev => makeDeviceRow(dev, byId.get(dev.id)));
      render();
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
      try { ctx.applySnapshot(await ctx.api.scene(ctx.getKey(), runSc.dataset.runScene), false); ctx.showToast('已运行'); render(); }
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
    const setAut = t.closest('[data-set-aut]');
    if (setAut) {
      const [rid, aut] = setAut.dataset.setAut.split(':');
      try { ctx.applySnapshot(await ctx.api.environment(ctx.getKey(), { set_room_autonomy: { room: rid, autonomy: aut } }), false); render(); }
      catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const togDnd = t.closest('[data-toggle-dnd]');
    if (togDnd) {
      try { ctx.applySnapshot(await ctx.api.environment(ctx.getKey(), { toggle_sleep_room: togDnd.dataset.toggleDnd }), false); render(); }
      catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    const relRm = t.closest('[data-rel-room]');
    if (relRm) {
      try { ctx.applySnapshot(await ctx.api.environment(ctx.getKey(), { release_override: relRm.dataset.relRoom }), false); render(); }
      catch (err) { ctx.showToast(err.message, true); }
      return;
    }
    if (t.closest('[data-toggle-sim]')) { state.simOpen = !state.simOpen; return; }
    const mgSeason = t.closest('[data-mg-season]');
    if (mgSeason) { state.envSeason = mgSeason.dataset.mgSeason; render(); return; }
    const simOcc = t.closest('[data-sim-occ]');
    if (simOcc) {
      const rid = simOcc.dataset.simOcc;
      try { ctx.applySnapshot(await ctx.api.environment(ctx.getKey(), { room: rid, occupied: !ctx.getSnapshot()?.occupied?.[rid] }), false); render(); }
      catch (err) { ctx.showToast(err.message, true); }
      return;
    }

    const memberBtn = t.closest('[data-member-preset], [data-member-new], [data-member-edit], [data-member-del], [data-member-ev], [data-member-state], [data-member-apply], [data-member-scene], [data-member-avatar], [data-member-cancel]');
    if (memberBtn) {
      if (state.memberBusy || ctx.getSnapshot()?.role === 'guest') return;
      const { memberPreset, memberEdit, memberDel, memberEv, memberState, memberApply, memberScene, memberAvatar } = memberBtn.dataset;
      if (memberPreset) {
        await updateMembers(key => ctx.api.setMemberPreset(key, memberPreset), '已更新家庭成员', true);
      } else if (memberAvatar !== undefined && state.memberDraft) {
        state.memberDraft.avatar_url = memberAvatar;
        render();
      } else if (memberEv) {
        const split = memberEv.lastIndexOf(':');
        await updateMembers(key => ctx.api.memberEvent(key, memberEv.slice(0, split), memberEv.slice(split + 1)), '已更新');
      } else if (memberState) {
        const split = memberState.lastIndexOf(':');
        const mid = memberState.slice(0, split);
        const st = memberState.slice(split + 1);
        const mb = getMembers().find(m => String(m.id) === mid);
        if (!mb) return;
        let ev = null;
        if (st === 'home') ev = mb.presence === 'home' ? (mb.sleeping ? 'wake' : null) : 'arrive';
        else if (st === 'sleep') ev = (mb.presence === 'home' && mb.sleeping) ? null : 'sleep';
        else if (st === 'arriving') ev = mb.presence === 'arriving' ? null : 'arriving';
        else if (st === 'away') ev = mb.presence === 'away' ? null : 'leave';
        if (ev) await updateMembers(key => ctx.api.memberEvent(key, mid, ev), '已更新状态');
      } else if (memberApply !== undefined) {
        await updateMembers(key => ctx.api.applyMemberComfort(key, memberApply), '已套用成员舒适偏好');
      } else if (memberScene !== undefined && state.memberDraft) {
        const curFavs = Array.isArray(state.memberDraft.favorite_scenes) ? state.memberDraft.favorite_scenes : [];
        if (curFavs.includes(memberScene)) {
          state.memberDraft.favorite_scenes = curFavs.filter(x => x !== memberScene);
        } else if (curFavs.length < 3) {
          state.memberDraft.favorite_scenes = [...curFavs, memberScene];
        } else {
          ctx.showToast('最多绑定 3 个快捷场景', true);
          return;
        }
        render();
      } else if (memberDel !== undefined) {
        if (getMembers().length <= 1) return;
        await updateMembers(key => ctx.api.deleteMember(key, memberDel), '已移除成员', String(state.memberDraft?.id) === memberDel);
      } else if (memberBtn.hasAttribute('data-member-cancel')) {
        state.memberDraft = null;
        render();
      } else {
        const existing = getMembers().find(mb => String(mb.id) === memberEdit);
        if (memberEdit !== undefined && !existing) return;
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
        role_tag: fields.role_tag.value,
        avatar_color: draft.avatar_color || 'blue',
        avatar_url: draft.avatar_url || '',
        bedroom_id: fields.bedroom_id.value,
        focus_room_id: fields.focus_room_id.value,
        pref_temp: fields.pref_temp.valueAsNumber,
        sleep_temp: fields.sleep_temp.valueAsNumber,
        ac_fan: fields.ac_fan.value,
        sleep_ac_fan: fields.sleep_ac_fan.value,
        light_temp: fields.light_temp.value,
        light_level: Number(fields.light_level.value),
        sleep_nightlight: Number(fields.sleep_nightlight.value),
        sleep_curtain: Number(fields.sleep_curtain.value),
        wake_curtain: Number(fields.wake_curtain.value),
        wake_light_level: Number(fields.wake_light_level.value),
        bedtime: fields.bedtime.value || '23:00',
        waketime: fields.waketime.value || '07:30',
        auto_schedule: Boolean(fields.auto_schedule.checked),
        late_return_level: Number(fields.late_return_level.value),
        auto_off_on_leave: Boolean(fields.auto_off_on_leave.checked),
        favorite_scenes: Array.isArray(draft.favorite_scenes) ? draft.favorite_scenes : []
      };
      await updateMembers(key => ctx.api.saveMember(key, payload), '已保存成员档案', true);
    } else if (e.target.id === 'mgRuleForm') {
      e.preventDefault();
      await saveRule();
    } else if (e.target.id === 'mgCustomTypeForm') {
      e.preventDefault();
      const f = e.target.elements;
      const code = `dev_${Date.now().toString(36).slice(-4)}`;
      const capKey = `val_${Date.now().toString(36).slice(-3)}`;
      const target = {
        setupCode: '9001-2026',
        code,
        name: f.name.value.trim(),
        cap: { key: capKey, label: f.capLabel.value.trim(), min: Number(f.capMin.value), max: Number(f.capMax.value), unit: f.capUnit.value.trim() }
      };
      state.showCustomType = false;
      startPairing(target);
    } else if (e.target.id === 'mgEnvForm') {
      e.preventDefault();
      const f = e.target.elements;
      state.envIndoor = Number(f.indoor.value);
      state.envHumidity = Number(f.humidity.value);
      state.envLux = Number(f.lux.value);
      try {
        const next = await ctx.api.environment(ctx.getKey(), {
          climate: { season: state.envSeason, indoor: state.envIndoor, outdoor: state.envIndoor + 2, humidity: state.envHumidity, lux: state.envLux, stale_sim: false }
        });
        ctx.applySnapshot(next, false);
        ctx.showToast('已更新');
        render();
      } catch (err) { ctx.showToast(err.message, true); }
    }
  });

  async function openWithPairCode(codeStr) {
    if (ctx.isSceneStaging?.()) return;
    open('pair');
    await resolveScannedRaw(codeStr);
  }

  function openMemberEditor(memberId) {
    if (ctx.isSceneStaging?.()) return;
    open('guest');
    const existing = memberId ? getMembers().find(mb => String(mb.id) === String(memberId)) : null;
    if (memberId === null || existing) {
      state.memberDraft = defaultMemberDraft(getRooms(), existing || null);
      render();
      stage.querySelector('#mgMemberForm [name="name"]')?.focus();
    }
  }

  return { open, refresh, openWithPairCode, openMemberEditor };
};
