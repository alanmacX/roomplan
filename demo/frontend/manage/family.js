export function createFamilyView({ ctx, state, esc, getRooms, getItems = () => [] }) {
  const ROOM_ZONES = [
    ['public', '公共区'],
    ['rest', '休息区'],
    ['work', '工作区'],
    ['guest', '客房']
  ];
  const ZONE_LABELS = Object.fromEntries(ROOM_ZONES);

  function roomIcon(room) {
    const id = String(room?.id || '');
    const zone = room?.zone || 'public';
    const name = String(room?.name || '');
    if (id.includes('bath') || name.includes('卫') || name.includes('浴')) {
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.7l5.7 5.7a8 8 0 1 1-11.4 0z"/></svg>';
    }
    if (id === 'kitchen' || name.includes('厨')) {
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c2.5 3.2 4 5.8 4 8.5a4 4 0 1 1-8 0c0-1.6.7-3.3 1.7-4.7 0 1.4.8 2.2 1.8 2.2-.3-2.1.1-4.1.5-6z"/></svg>';
    }
    if (id === 'dining' || name.includes('餐')) {
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3v7a2 2 0 0 0 2 2h0a2 2 0 0 0 2-2V3M7 12v9M17 3v18M17 3c2.2 1 3 3.4 3 6s-.8 4-3 4"/></svg>';
    }
    if (id === 'entry' || id === 'hall' || name.includes('玄关') || name.includes('走廊')) {
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 4h4a2 2 0 0 1 2 2v14H5V6a2 2 0 0 1 2-2h6z"/><circle cx="15" cy="12" r="1"/></svg>';
    }
    if (zone === 'work' || name.includes('书房')) {
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>';
    }
    if (zone === 'rest' || zone === 'guest' || id.startsWith('bed') || name.includes('卧') || name.includes('房')) {
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7v11M21 11v7M3 14h18M7 11h4a2 2 0 0 1 2 2v1H5v-1a2 2 0 0 1 2-2z"/></svg>';
    }
    return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11V8a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v3"/><path d="M2 12a2 2 0 0 1 4 0v2h12v-2a2 2 0 1 1 4 0v5H2v-5z"/></svg>';
  }

  function renderRoomsTab() {
    const snap = ctx.getSnapshot();
    const types = ctx.getTypes() || {};
    const rooms = getRooms();
    const items = getItems();
    const occMap = snap?.occupied || {};
    const ovMap = snap?.overrides || {};
    const devOvs = snap?.device_overrides || {};
    const q = (state.roomSearch || '').trim().toLowerCase();
    const zoneFilter = state.roomZoneFilter || '__all__';
    const statusFilter = state.roomStatusFilter || '__all__';
    const activeCount = (zoneFilter !== '__all__' ? 1 : 0) + (statusFilter !== '__all__' ? 1 : 0);

    const isRoomPrivate = r => (typeof r?.private === 'boolean' ? r.private : ['rest', 'work'].includes(r?.zone));
    const enriched = rooms.map(r => {
      const roomItems = items.filter(it => {
        const rm = ctx.roomOfPlanItem(it);
        const spec = types[it.type];
        return (
          rm?.id === r.id &&
          !spec?.non_spatial &&
          (Object.keys(spec?.caps || {}).length > 0 || Boolean(spec?.readonly) || it.type === 'sensor')
        );
      });
      const controllable = roomItems.filter(it => it.type !== 'sensor' && !types[it.type]?.readonly);
      const onDevices = controllable.filter(it => Boolean(it.power ?? (it.position != null ? it.position > 0 : it.running)));
      const hasOffable = controllable.some(it => it.type !== 'lock' && !(types[it.type]?.automation_roles || []).includes('security') && it.power === true && devOvs[it.id]?.kind !== 'pinned');
      const isOcc = Boolean(occMap[r.id]);
      const isPrivate = isRoomPrivate(r);
      const hasOv = Boolean(ovMap[r.id]) || Object.values(devOvs).some(v => v.room_id === r.id);
      return { r, roomItems, controllable, onCount: onDevices.length, hasOffable, isOcc, isPrivate, hasOv };
    });

    const filtered = enriched.filter(({ r, onCount, isOcc, isPrivate }) => {
      if (zoneFilter !== '__all__' && (r.zone || 'public') !== zoneFilter) return false;
      if (statusFilter === 'running' && onCount === 0) return false;
      if (statusFilter === 'dnd' && !r.sleep) return false;
      if (statusFilter === 'private' && !isPrivate) return false;
      if (statusFilter === 'occupied' && !isOcc) return false;
      if (q) {
        const hay = `${r.name} ${ctx.shortRoomLabel(r)} ${ZONE_LABELS[r.zone] || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const activeTags = [];
    if (zoneFilter !== '__all__') {
      activeTags.push(`<button type="button" class="mg-filter-tag" data-rm-zone-filter="__all__">${esc(ZONE_LABELS[zoneFilter] || zoneFilter)}<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg></button>`);
    }
    if (statusFilter !== '__all__') {
      const sLbl = { running: '有设备运行', dnd: '免打扰中', private: '隐私房间', occupied: '有人' }[statusFilter] || statusFilter;
      activeTags.push(`<button type="button" class="mg-filter-tag" data-rm-status-filter="__all__">${esc(sLbl)}<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg></button>`);
    }

    return `
      <div class="mg-head"><h3>房间</h3></div>

      <div class="mg-toolbar">
        <div class="mg-search-box">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>
          <input id="mgRoomSearch" type="search" value="${esc(state.roomSearch || '')}" placeholder="搜索房间">
        </div>
        <div class="mg-filter-wrap">
          <button type="button" class="mg-filter-btn ${state.roomFilterOpen || activeCount > 0 ? 'is-on' : ''}" data-room-filter-toggle aria-expanded="${Boolean(state.roomFilterOpen)}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M7 12h10M10 18h4"/></svg>
            <span>筛选</span>
            ${activeCount > 0 ? `<em class="mg-filter-cnt">${activeCount}</em>` : ''}
          </button>
          ${state.roomFilterOpen ? `
            <div class="glass-popover-menu mg-filter-pop" role="dialog" aria-label="筛选房间">
              <div class="mg-fp-group">
                <span class="mg-fp-lbl">空间分区</span>
                <div class="mg-fp-pills">
                  <button type="button" class="mg-mini-pill ${zoneFilter === '__all__' ? 'is-on' : ''}" data-rm-zone-filter="__all__">全部</button>
                  ${ROOM_ZONES.map(([k, lbl]) =>
                    `<button type="button" class="mg-mini-pill ${zoneFilter === k ? 'is-on' : ''}" data-rm-zone-filter="${k}">${lbl}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="mg-fp-group">
                <span class="mg-fp-lbl">房间状态</span>
                <div class="mg-fp-pills">
                  ${[['__all__', '全部'], ['running', '有设备运行'], ['dnd', '免打扰中'], ['private', '隐私房间'], ['occupied', '有人']].map(([k, lbl]) =>
                    `<button type="button" class="mg-mini-pill ${statusFilter === k ? 'is-on' : ''}" data-rm-status-filter="${k}">${lbl}</button>`
                  ).join('')}
                </div>
              </div>
              ${activeCount > 0 ? `<div class="mg-fp-foot"><button type="button" class="mg-text-btn" data-reset-room-filters>重置筛选</button></div>` : ''}
            </div>` : ''}
        </div>
      </div>

      ${!state.roomFilterOpen && activeTags.length ? `
        <div class="mg-active-filters">
          ${activeTags.join('')}
          <button type="button" class="mg-text-btn" data-reset-room-filters>清除</button>
        </div>` : ''}

      <div class="mg-asset-grid">
        ${filtered.length ? filtered.map(({ r, roomItems, controllable, onCount, hasOffable, isOcc, isPrivate, hasOv }) => {
          const isEditing = state.editingRoomId === r.id;
          const zoneKey = r.zone || 'public';
          const zoneLbl = ZONE_LABELS[zoneKey] || '公共区';
          const subParts = [`${controllable.length} 台设备`];
          if (onCount > 0) subParts.push(`${onCount} 台运行`);
          if (r.sleep) subParts.push('免打扰');
          else if (isOcc) subParts.push('有人');
          if (hasOv) subParts.push('手动接管');

          return `
            <article class="mg-asset-card ${isEditing ? 'is-expanded' : ''}">
              <div class="mg-asset-top">
                <div class="mg-asset-icon ${onCount > 0 ? 'is-on' : ''}">${roomIcon(r)}</div>
                <div class="mg-asset-info">
                  <div class="mg-asset-name-row">
                    <strong>${esc(ctx.shortRoomLabel(r))}</strong>
                    <span class="mg-badge muted">${esc(zoneLbl)}</span>
                    ${isPrivate ? '<span class="mg-badge info">隐私</span>' : ''}
                  </div>
                  <div class="mg-asset-sub">${subParts.map(p => `<span>${esc(p)}</span>`).join('')}</div>
                </div>
              </div>
              <div class="mg-asset-acts">
                <button type="button" class="mg-act-btn" data-locate-room="${esc(r.id)}">定位</button>
                <button type="button" class="mg-act-btn" data-room-all-off="${esc(r.id)}" ${hasOffable ? '' : 'disabled'}>全关</button>
                <button type="button" class="mg-act-btn ${isEditing ? 'is-on' : ''}" data-edit-room="${esc(r.id)}">设置</button>
              </div>
              ${isEditing ? `
                <div class="mg-sub-drawer mg-settings-drawer">
                  <div class="mg-edit-row">
                    <input type="text" class="mg-input" id="mgRoomName-${esc(r.id)}" value="${esc(r.name)}" placeholder="房间名称">
                    <button type="button" class="mg-pill-btn primary" data-save-room-name="${esc(r.id)}">保存名称</button>
                  </div>
                  <div class="mg-setting-row">
                    <span class="mg-setting-lbl">空间分区</span>
                    <div class="mg-inline-pills">
                      ${ROOM_ZONES.map(([zk, zl]) =>
                        `<button type="button" class="mg-mini-pill ${zoneKey === zk ? 'is-on' : ''}" data-set-room-zone="${esc(r.id)}:${zk}">${zl === '休息区' ? '卧室休息区' : zl === '工作区' ? '书房工作区' : zl}</button>`
                      ).join('')}
                    </div>
                  </div>
                  <div class="mg-setting-section">
                    <div class="mg-setting-row">
                      <span class="mg-setting-lbl">访客隐私保护${isPrivate ? ' <em class="mg-setting-ro">(访客不可见且不可控)</em>' : ''}</span>
                      <button type="button" role="switch" class="ui-switch" aria-checked="${isPrivate}" data-set-room-private="${esc(r.id)}:${isPrivate ? 0 : 1}" aria-label="访客隐私保护"></button>
                    </div>
                    <div class="mg-setting-row">
                      <span class="mg-setting-lbl">睡眠免打扰保护${r.sleep ? ' <em class="mg-setting-ro">(屏蔽自动开灯与窗帘联动)</em>' : ''}</span>
                      <button type="button" role="switch" class="ui-switch" aria-checked="${Boolean(r.sleep)}" data-set-dnd="${esc(r.id)}:${r.sleep ? 0 : 1}" aria-label="睡眠免打扰保护"></button>
                    </div>
                    ${hasOv ? `
                    <div class="mg-setting-row">
                      <span class="mg-setting-lbl">手动接管状态</span>
                      <button type="button" class="mg-mini-pill" data-rel-room="${esc(r.id)}">恢复房间自动托管</button>
                    </div>` : ''}
                  </div>
                  <div class="mg-setting-section">
                    <span class="mg-setting-lbl">本房间设备与传感器（${roomItems.length}）</span>
                    ${roomItems.length ? `
                      <div class="mg-room-dev-chips">
                        ${roomItems.map(it => {
                          const spec = types[it.type];
                          const isSensor = it.type === 'sensor' || Boolean(spec?.readonly);
                          const fault = (it.sim_fault || 'ok') !== 'ok';
                          const isOn = isSensor ? !fault : Boolean(it.power ?? (it.position != null ? it.position > 0 : it.running));
                          const roleTag = spec?.category === 'trigger' ? '触发器' : isSensor ? '传感器' : '';
                          return `<button type="button" class="mg-room-dev-chip ${isOn ? 'is-on' : ''} ${fault ? 'is-fault' : ''}" data-locate-dev="${esc(it.id)}">
                            <span class="mg-rdc-dot" aria-hidden="true"></span>
                            <span>${esc(it.name)}</span>
                            ${roleTag ? `<em>${roleTag}</em>` : fault ? '<em>异常</em>' : ''}
                          </button>`;
                        }).join('')}
                      </div>` : '<span class="mg-muted">当前房间暂无设备或传感器</span>'}
                  </div>
                </div>` : ''}
            </article>`;
        }).join('') : '<div class="mg-empty">没有找到对应房间</div>'}
      </div>`;
  }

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
    const base = {
      name: '',
      avatar_color: 'blue',
      avatar_url: 'assets/avatars/extra1.jpg',
      bedroom_id: restId,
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
    const pickPill = (field, value, label) => {
      const on = String(draft[field] ?? '') === String(value);
      return `<button type="button" class="mg-mini-pill ${on ? 'is-on' : ''}" data-mf-pick="${esc(field)}:${esc(value)}" aria-pressed="${on}">${esc(label)}</button>`;
    };
    const sliderField = (name, label, min, max, step = 1) => `
      <label class="field-box mg-range-box">
        <div class="mg-range-head"><span>${label}</span><strong data-mf-val="${name}">${esc(formatRangeVal(name, draft[name]))}</strong></div>
        <input name="${name}" type="range" min="${min}" max="${max}" step="${step}" value="${esc(draft[name] ?? min)}">
      </label>`;

    return `
      <form id="mgMemberForm" class="mg-profile-editor">
        <div class="mg-card-head">
          <h4>${draft.id != null ? `编辑「${esc(draft.name)}」个人偏好` : '新增家庭成员'}</h4>
          <button type="button" class="mg-act-btn" data-member-cancel>收起</button>
        </div>

        <div class="mg-pe-grid">
          <div class="mg-pe-col">
            <div class="mg-pe-group">
              <span class="mg-setting-lbl">头像与称呼</span>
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
                  上传
                  <input type="file" accept="image/*" data-member-photo hidden>
                </label>
              </div>
              <input class="mg-input" name="name" required maxlength="70" placeholder="成员称呼" value="${esc(draft.name)}">
            </div>

            <div class="mg-pe-group">
              <span class="mg-setting-lbl">所属卧室</span>
              <div class="mg-fp-pills">
                ${(rooms.filter(r => ['rest', 'work'].includes(r.zone)).length ? rooms.filter(r => ['rest', 'work'].includes(r.zone)) : rooms).map(r => pickPill('bedroom_id', r.id, ctx.shortRoomLabel(r))).join('')}
              </div>
            </div>
          </div>

          <div class="mg-pe-col">
            <div class="mg-pe-group">
              <span class="mg-setting-lbl">温控与灯光偏好</span>
              <div class="mg-pe-pair">
                <label class="field-box"><span>日常舒适 (°C)</span><input name="pref_temp" type="number" min="18" max="29" step="0.5" required value="${esc(draft.pref_temp)}"></label>
                <label class="field-box"><span>睡眠目标 (°C)</span><input name="sleep_temp" type="number" min="18" max="29" step="0.5" required value="${esc(draft.sleep_temp)}"></label>
              </div>
              <div class="mg-pe-inline">
                <span class="mg-muted">空调风速</span>
                <div class="mg-inline-pills">${(() => {
                  const normFan = draft.ac_fan === '低风' ? '静音' : ['静音', '自动', '强风'].includes(draft.ac_fan) ? draft.ac_fan : '自动';
                  return ['静音', '自动', '强风'].map(v => `<button type="button" class="mg-mini-pill ${normFan === v ? 'is-on' : ''}" data-mf-pick="ac_fan:${esc(v)}" aria-pressed="${normFan === v}">${esc(v)}</button>`).join('');
                })()}</div>
              </div>
              <div class="mg-pe-inline">
                <span class="mg-muted">灯光色温</span>
                <div class="mg-inline-pills">${['暖白', '自然光', '冷白'].map(v => pickPill('light_temp', v, v)).join('')}</div>
              </div>
            </div>

            <div class="mg-pe-group">
              ${sliderField('light_level', '日常亮度', 20, 100, 5)}
              ${sliderField('sleep_nightlight', '睡眠夜灯', 0, 25, 1)}
              ${sliderField('wake_curtain', '起床窗帘', 0, 100, 5)}
            </div>

            <div class="mg-pe-group">
              <span class="mg-setting-lbl">个人作息</span>
              <div class="mg-pe-pair">
                <label class="field-box"><span>入睡时间</span><input name="bedtime" type="time" value="${esc(draft.bedtime || '23:00')}"></label>
                <label class="field-box"><span>起床时间</span><input name="waketime" type="time" value="${esc(draft.waketime || '07:30')}"></label>
              </div>
              <div class="mg-pe-group">
                <label class="ui-switch-row"><span>按作息自动切换睡眠 / 起床</span><input type="checkbox" class="ui-switch" name="auto_schedule" ${draft.auto_schedule !== false ? 'checked' : ''}></label>
                <label class="ui-switch-row"><span>离房自动关闭专属卧室</span><input type="checkbox" class="ui-switch" name="auto_off_on_leave" ${draft.auto_off_on_leave !== false ? 'checked' : ''}></label>
              </div>
            </div>
          </div>
        </div>

        <div class="modal-foot">
          <button type="button" class="mg-pill-btn" data-member-cancel>取消</button>
          <button type="submit" class="mg-pill-btn primary" ${state.memberBusy || !rooms.length ? 'disabled' : ''}>保存偏好</button>
        </div>
      </form>`;
  }

  function renderMembers(rooms, allRooms) {
    const members = getMembers();
    const activeMid = String(ctx.getSnapshot()?.active_member_id ?? members[0]?.id ?? '');
    const current = members.find(m => String(m.id) === activeMid) || members[0];
    const others = members.filter(m => m !== current);
    const temp = (value, fallback) => Number(value ?? fallback).toFixed(1).replace(/\.0$/, '');
    const roomName = rid => allRooms.find(r => r.id === rid)?.name || '默认';
    const statusMeta = mb => {
      const home = mb.presence === 'home';
      const stKey = home ? (mb.sleeping ? 'sleeping' : 'home') : (mb.presence === 'arriving' ? 'arriving' : 'away');
      const status = home ? (mb.sleeping ? '休息中' : '在家') : mb.presence === 'arriving' ? '快到家' : '已出门';
      const tone = home ? (mb.sleeping ? 'is-sleeping' : 'ok') : mb.presence === 'arriving' ? 'info' : 'muted';
      return { stKey, status, tone };
    };
    const renderAvatar = (mb, sizeCls = '') => {
      const avColor = ['blue', 'rose', 'amber', 'mint', 'indigo', 'violet'].includes(mb.avatar_color) ? mb.avatar_color : 'blue';
      const initial = String(mb.name || '?').trim().slice(0, 1);
      const { stKey } = statusMeta(mb);
      return `<span class="mg-member-avatar-wrap ${sizeCls}">
        ${mb.avatar_url
          ? `<img class="mg-member-photo" src="${esc(mb.avatar_url)}" alt="${esc(mb.name)}">`
          : `<span class="tv-av is-card tv-av-${avColor}"><span>${esc(initial)}</span></span>`}
        <span class="tv-dot is-${stKey}" aria-hidden="true"></span>
      </span>`;
    };

    const editingSelf = state.memberDraft && current && String(state.memberDraft.id) === String(current.id);
    const creatingNew = state.memberDraft && state.memberDraft.id == null;

    return `
      ${current ? `
        <section class="mg-card mg-my-profile">
          <div class="mg-card-head">
            <h4>我的档案</h4>
            ${editingSelf ? '' : `<button type="button" class="mg-act-btn primary" data-member-edit="${esc(current.id)}">编辑我的偏好</button>`}
          </div>
          ${editingSelf ? renderMemberForm(rooms) : `
            <div class="mg-my-hero">
              ${renderAvatar(current, 'is-lg')}
              <div class="mg-my-info">
                <div class="mg-asset-title">
                  <strong>${esc(current.name)}</strong>
                </div>
                <p class="mg-my-room"><span>专属卧室</span><strong>${esc(roomName(current.bedroom_id))}</strong></p>
              </div>
            </div>
          `}
        </section>` : ''}

      <section class="mg-card">
        <div class="mg-card-head">
          <h4>家庭成员</h4>
          <button type="button" class="mg-act-btn" data-member-new>+ 添加成员</button>
        </div>
        ${creatingNew ? renderMemberForm(rooms) : ''}
        <div class="mg-peer-grid">
          ${others.length ? others.map(mb => {
            const st = statusMeta(mb);
            return `
              <article class="mg-peer-card">
                ${renderAvatar(mb)}
                <div class="mg-peer-info">
                  <div class="mg-asset-title">
                    <strong>${esc(mb.name)}</strong>
                  </div>
                  <span class="mg-muted">${esc(roomName(mb.bedroom_id))}</span>
                </div>
                <div class="mg-peer-acts">
                  <button type="button" class="mg-icon-btn mg-peer-open" data-member-open-tab="${esc(mb.id)}" title="在新窗口以此身份打开" aria-label="在新窗口以${esc(mb.name)}身份打开"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M10 14L20 4"/><path d="M20 14v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5"/></svg></button>
                  <button type="button" class="mg-icon-btn danger mg-peer-del" data-member-del="${esc(mb.id)}" aria-label="移除${esc(mb.name)}"><svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7"/></svg></button>
                </div>
              </article>`;
          }).join('') : '<p class="mg-muted">暂无其他家庭成员</p>'}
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

    const openRooms = rooms.filter(r => !(typeof r.private === 'boolean' ? r.private : ['rest', 'work'].includes(r.zone)));
    const openIds = new Set(openRooms.map(r => r.id));
    state.gpRooms = state.gpRooms.filter(id => openIds.has(id));
    if (!state.gpRooms.length && openRooms.length) {
      state.gpRooms = openRooms.filter(r => r.zone === 'public').map(r => r.id);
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
              <h4>${esc(gp.label)} <span class="mg-guest-live">生效中</span></h4>
              <p class="mg-muted mg-guest-meta"><span>有效至 <strong>${esc(expStr)}</strong></span><span>Wi-Fi <strong>${esc(gp.wifi_note || '未填写')}</strong></span></p>
            </div>
            <div class="mg-asset-acts">
              <button type="button" class="mg-act-btn primary" data-gp-open-tab="${esc(gp.pin)}">新窗口打开访客端</button>
              <button type="button" class="mg-act-btn" data-gp-try-pin="${esc(gp.pin)}">当前窗口体验</button>
              <button type="button" class="mg-act-btn danger" data-gp-revoke>结束接待</button>
            </div>
          </div>
          <div class="mg-pass-pin-box">
            <span class="mg-muted">临时口令</span>
            <strong class="mg-pass-pin">${esc(String(gp.pin).split('').join(' '))}</strong>
            <button type="button" class="mg-act-btn" data-gp-copy-pin="${esc(gp.pin)}">复制口令</button>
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
              ['party', '聚会卡', '4 小时 公共区'],
              ['stay', '留宿卡', '2 天 公共区与客房'],
              ['service', '家政卡', '2 小时 仅照明窗帘']
            ].map(([k, title, sub]) => `
              <button type="button" class="mg-nearby-card ${state.gpPreset === k ? 'is-selected' : ''}" data-gp-preset="${k}">
                <strong>${title}</strong>
                <span class="mg-muted">${sub}</span>
              </button>
            `).join('')}
          </div>
          <div class="field-box">
            <span>开放房间</span>
            <p class="mg-muted" style="margin:0 0 6px;font-size:0.74rem">隐私房间已自动隔离，可在「房间」中调整</p>
            <div class="mg-chip-row">
              ${openRooms.map(r => `
                <button type="button" class="mg-chip ${state.gpRooms.includes(r.id) ? 'is-on' : ''}" data-gp-room="${esc(r.id)}">${esc(ctx.shortRoomLabel(r))}</button>
              `).join('')}
            </div>
          </div>
          <div class="grid-2">
            <label class="field-box"><span>有效时长（小时）</span><input id="mgGpHours" type="number" min="1" max="168" value="${esc(state.gpHours)}"></label>
            <label class="field-box"><span>Wi-Fi 提示</span><input id="mgGpWifi" value="${esc(state.gpWifi)}" placeholder="如 Home_5G"></label>
          </div>
          <div class="grid-2">
            <div class="field-box">
              <span>空调温度范围</span>
              <div class="mg-spec-range-row">
                <input id="mgGpTempMin" class="mg-input" type="number" min="16" max="30" value="${esc(state.gpTempMin ?? 23)}" aria-label="最低温度">
                <span class="mg-spec-dash">–</span>
                <input id="mgGpTempMax" class="mg-input" type="number" min="16" max="30" value="${esc(state.gpTempMax ?? 27)}" aria-label="最高温度">
                <em class="mg-kv-unit">°C</em>
              </div>
            </div>
            <div class="field-box">
              <span>语音助手</span>
              <label class="ct-toggle-row" style="height:36px">
                <span>允许访客使用语音控制</span>
                <input id="mgGpVoice" type="checkbox" class="mg-switch" ${state.gpAllowVoice !== false ? 'checked' : ''}>
              </label>
            </div>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn-primary" data-gp-create>生成临时口令</button>
          </div>
        </section>`}`;
  }


  return { renderRoomsTab, renderMembersTab, renderGuestTab, defaultMemberDraft, getMembers, formatRangeVal };
}
