export function createDevicePanel({ el, esc, getState, selection, reduced, busyDevices, deviceVisuals,
  isScanMode, syncSlidingPills, scheduleCamFeedRefresh, ICONS, camLiveFeedMap, groupDevicesByCategory,
  isItemOn, itemOrb, shortStateText, roomOfPlanItem, shortRoomLabel }) {
  let prevTilesKey = '';
  let prevCtrlSchemaKey = '';
  let prevThermoVal = null;

  function animateAccGridFlip(chipsEl, mutateFn) {
    if (reduced.matches) { mutateFn(); return; }
    const box = el('deviceControls');
    const prevRow = (box && !box.hidden) ? (box.dataset.drawerRow || '') : '';
    if (box) {
      box._bodyAnim?.cancel();
      box._bodyAnim = null;
      box.style.transformOrigin = '';
    }
    const firstTops = new Map();
    chipsEl.querySelectorAll('.acc-tile[data-dev], .acc-tile[data-cat]').forEach(tile => {
      tile._flipAnim?.cancel();
      tile._flipAnim = null;
      firstTops.set(tile.dataset.dev || tile.dataset.cat, tile.getBoundingClientRect().top);
    });

    mutateFn();

    const nextRow = (box && !box.hidden) ? (box.dataset.drawerRow || '') : '';
    const tileMoves = [];
    chipsEl.querySelectorAll('.acc-tile[data-dev], .acc-tile[data-cat]').forEach(tile => {
      const fTop = firstTops.get(tile.dataset.dev || tile.dataset.cat);
      if (fTop === undefined) return;
      const dy = fTop - tile.getBoundingClientRect().top;
      if (Math.abs(dy) > 0.5) tileMoves.push({ tile, dy });
    });

    const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';
    tileMoves.forEach(({ tile, dy }) => {
      const anim = tile.animate(
        [{ transform: `translate3d(0, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
        { duration: 190, easing: ease }
      );
      anim.onfinish = () => { if (tile._flipAnim === anim) tile._flipAnim = null; };
      anim.oncancel = () => { if (tile._flipAnim === anim) tile._flipAnim = null; };
      tile._flipAnim = anim;
    });

    if (box && !box.hidden) {
      let frames;
      let dur = 185;
      if (prevRow && prevRow === nextRow) {
        frames = [{ opacity: 0.45 }, { opacity: 1 }];
        dur = 120;
      } else {
        box.style.transformOrigin = 'top center';
        frames = [
          { opacity: 0, transform: 'translate3d(0, -8px, 0) scaleY(0.96)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scaleY(1)' }
        ];
      }
      const bAnim = box.animate(frames, { duration: dur, easing: ease });
      const cleanBody = () => {
        if (box._bodyAnim === bAnim) {
          box._bodyAnim = null;
          box.style.transformOrigin = '';
        }
      };
      bAnim.onfinish = cleanBody;
      bAnim.oncancel = cleanBody;
      box._bodyAnim = bAnim;
    }
  }

  function renderDeviceControlsInto(targetEl, item, useFlip = false) {
    if (!targetEl || !item) return;
    const { types, closeupBulbId, snapshot, sliderDrag, localPlan } = getState();
    const tspec = types[item.type] || {};
    const caps = tspec.caps || {};
    const capMeta = tspec.cap_meta || {};
    const busy = busyDevices.has(item.id);
    const vis = deviceVisuals.get(item.id);
    const canCloseup = Boolean(vis?.isCeilingBulb);
    const isCloseup = closeupBulbId === item.id;
    const canRemove = Boolean(snapshot?.permissions?.canEditLayout) && (item.mount === 'ceiling' || !isScanMode() || !['lamp', 'ac', 'curtain', 'switch', 'sensor'].includes(item.type));
    const camActive = item.type === 'camera' && Boolean(item.power) && item.mode !== '隐私遮蔽';
    const hasOvRow = Boolean(snapshot?.role !== 'guest' && snapshot?.device_overrides?.[item.id]);
    const vacRoomsSig = item.type === 'vacuum'
      ? (localPlan?.rooms || []).filter(r => !r.restricted).map(r => r.id).join(',')
      : '';
    const schemaKey = item.type === 'camera'
      ? `${item.id}|camera|${camActive ? 1 : 0}|${canRemove ? 1 : 0}|ov${hasOvRow ? 1 : 0}`
      : item.type === 'vacuum'
        ? `${item.id}|vacuum|${vacRoomsSig}|${canRemove ? 1 : 0}|ov${hasOvRow ? 1 : 0}`
        : `${item.id}|${item.type}|${canCloseup ? 1 : 0}|${canRemove ? 1 : 0}|ov${hasOvRow ? 1 : 0}`;
    const prevKey = targetEl.dataset.ctrlSchemaKey || '';

    if (schemaKey === prevKey && targetEl.children.length > 0 && !sliderDrag) {
      if (item.type === 'lamp') {
        const lvl = Number(item.level ?? 65);
        const gradMap = {
          '暖白': 'linear-gradient(90deg, #fef08a 0%, #fbbf24 100%)',
          '自然光': 'linear-gradient(90deg, #fef9c3 0%, #fcd34d 100%)',
          '冷白': 'linear-gradient(90deg, #e0f2fe 0%, #7dd3fc 100%)'
        };
        const track = targetEl.querySelector('[data-drag-cap="level"]');
        if (track) {
          track.style.setProperty('--ratio', `${lvl / 100}`);
          track.style.setProperty('--fill-grad', gradMap[item.color_temp] || gradMap['暖白']);
        }
        const vEl = targetEl.querySelector('#val-level');
        if (vEl) vEl.textContent = `${lvl}%`;
        targetEl.querySelectorAll('[data-enum-cap="color_temp"]').forEach(b => {
          b.setAttribute('aria-pressed', String((item.color_temp || '暖白') === b.dataset.enumVal));
          b.disabled = busy;
        });
        const cuBtn = targetEl.querySelector('[data-closeup]');
        if (cuBtn) {
          cuBtn.setAttribute('aria-pressed', String(isCloseup));
          cuBtn.textContent = isCloseup ? '返回' : '看细节';
        }
        syncSlidingPills(targetEl);
        return;
      }
      if (item.type === 'ac') {
        const { guestDraftTargets } = getState();
        const fanOnly = item.mode === '送风';
        const guestBounds = snapshot?.role === 'guest' && Array.isArray(snapshot?.guest_pass?.temp_bounds)
          ? snapshot.guest_pass.temp_bounds
          : null;
        const rawDraft = snapshot?.role === 'guest' && guestDraftTargets?.[item.id] != null
          ? Number(guestDraftTargets[item.id])
          : null;
        const targetT = rawDraft != null ? rawDraft : Number(item.target ?? 26);
        const minT = guestBounds ? Number(guestBounds[0]) : 16;
        const maxT = guestBounds ? Number(guestBounds[1]) : 30;
        const outOfBounds = Boolean(guestBounds && (targetT < minT || targetT > maxT));
        const tRow = targetEl.querySelector('.thermo-row');
        if (tRow) tRow.classList.toggle('is-locked', fanOnly);
        const numEl = targetEl.querySelector('#val-target');
        if (numEl && numEl.textContent !== `${targetT}°`) {
          const dirCls = prevThermoVal !== null && targetT > prevThermoVal ? 'roll-up' : 'roll-down';
          numEl.textContent = `${targetT}°`;
          numEl.classList.remove('roll-up', 'roll-down');
          void numEl.offsetWidth;
          numEl.classList.add(dirCls);
        }
        prevThermoVal = targetT;
        const minusBtn = targetEl.querySelector('[data-step-delta="-1"]');
        const plusBtn = targetEl.querySelector('[data-step-delta="1"]');
        if (minusBtn) minusBtn.disabled = busy || fanOnly || targetT <= 16;
        if (plusBtn) plusBtn.disabled = busy || fanOnly || targetT >= 30;
        const hintEl = targetEl.querySelector('.thermo-bounds-hint');
        if (hintEl && guestBounds) {
          hintEl.textContent = `限制 ${minT}–${maxT}°C`;
        }
        let reqBtn = targetEl.querySelector('[data-guest-req-ac]');
        if (outOfBounds) {
          if (!reqBtn) {
            reqBtn = document.createElement('button');
            reqBtn.type = 'button';
            reqBtn.className = 'guest-inline-req-btn';
            reqBtn.dataset.guestReqAc = item.id;
            const anchor = hintEl || tRow;
            anchor?.after(reqBtn);
          }
          reqBtn.textContent = `向主人申请调至 ${targetT}°C`;
        } else if (reqBtn) {
          reqBtn.remove();
        }
        targetEl.querySelectorAll('[data-enum-cap="mode"]').forEach(b => {
          b.setAttribute('aria-pressed', String(item.mode === b.dataset.enumVal));
          b.disabled = busy;
        });
        targetEl.querySelectorAll('[data-enum-cap="fan_speed"]').forEach(b => {
          b.setAttribute('aria-pressed', String(item.fan_speed === b.dataset.enumVal));
          b.disabled = busy;
        });
        syncSlidingPills(targetEl);
        return;
      }
      if (item.type === 'curtain') {
        const pos = Number(item.position ?? 50);
        const track = targetEl.querySelector('[data-drag-cap="position"]');
        if (track) track.style.setProperty('--ratio', `${pos / 100}`);
        const vEl = targetEl.querySelector('#val-position');
        if (vEl) vEl.textContent = `${pos}%`;
        const pBtns = targetEl.querySelectorAll('[data-preset-cap="position"]');
        if (pBtns.length === 3) {
          pBtns[0].setAttribute('aria-pressed', String(pos <= 3));
          pBtns[1].setAttribute('aria-pressed', String(pos > 45 && pos < 55));
          pBtns[2].setAttribute('aria-pressed', String(pos >= 97));
        }
        syncSlidingPills(targetEl);
        return;
      }
      if (item.type === 'camera') {
        const masked = !item.power || item.mode === '隐私遮蔽';
        const track = targetEl.querySelector('[data-drag-cap="pan"]');
        if (track) {
          const pVal = Number(item.pan ?? 0);
          const pct = Math.round(((pVal + 60) / 120) * 100);
          track.style.setProperty('--ratio', `${pct / 100}`);
          track.classList.toggle('is-locked', masked);
        }
        const vPan = targetEl.querySelector('#val-pan');
        if (vPan) vPan.textContent = `${Number(item.pan ?? 0)}°`;
        targetEl.querySelectorAll('[data-enum-cap="mode"]').forEach(b => {
          b.setAttribute('aria-pressed', String((item.mode || '实时看护') === b.dataset.enumVal));
          b.disabled = busy;
        });
        targetEl.querySelectorAll('[data-enum-cap="night_vision"]').forEach(b => {
          b.setAttribute('aria-pressed', String((item.night_vision || '自动') === b.dataset.enumVal));
          b.disabled = busy;
        });
        const stTxtEl = targetEl.querySelector('[data-cam-mode-badge]');
        if (stTxtEl) stTxtEl.textContent = item.mode || '实时看护';
        const wakeBtn = targetEl.querySelector('[data-cam-wake]');
        if (wakeBtn) wakeBtn.disabled = busy;
        const rmBtn = targetEl.querySelector('[data-remove]');
        if (rmBtn) rmBtn.disabled = busy;
        const relBtn = targetEl.querySelector('[data-rel-dev]');
        if (relBtn) relBtn.disabled = busy;
        if (camActive) scheduleCamFeedRefresh(item, null, useFlip ? 240 : 0);
        syncSlidingPills(targetEl);
        return;
      }
      if (item.type === 'vacuum') {
        const bat = typeof item.battery === 'number' ? Math.round(item.battery) : 100;
        const visibleRooms = (localPlan?.rooms || []).filter(r => !r.restricted);
        const sleepingIds = new Set(
          visibleRooms
            .filter(r => r.sleep || (snapshot?.members || []).some(mb => mb.presence === 'home' && mb.sleeping && mb.bedroom_id === r.id))
            .map(r => r.id)
        );
        const curTarget = item.target_room || 'all';
        const curRm = curTarget !== 'all' ? visibleRooms.find(r => r.id === curTarget) : null;
        const statusTxt = (item.power && item.mode !== '回充')
          ? (curRm ? `正在清扫${shortRoomLabel(curRm)}` : (item.mode === '沿边' ? '正在沿边清扫' : '正在全屋清扫'))
          : (item.mode === '回充' && bat < 100 ? '充电中' : '已回充待机');
        const stEl = targetEl.querySelector('[data-vac-status]');
        if (stEl) stEl.textContent = statusTxt;
        const batEl = targetEl.querySelector('[data-vac-bat]');
        if (batEl) {
          batEl.classList.toggle('is-low', bat <= 20);
          const batFill = batEl.querySelector('rect[fill]');
          if (batFill) batFill.setAttribute('width', String(Math.max(1.5, Math.round((bat / 100) * 13 * 10) / 10)));
          const batTxt = batEl.querySelector('span');
          if (batTxt) batTxt.textContent = `${bat}%`;
        }
        targetEl.querySelectorAll('[data-enum-cap="mode"]').forEach(b => {
          b.setAttribute('aria-pressed', String((item.mode || '回充') === b.dataset.enumVal));
          b.disabled = busy;
        });
        targetEl.querySelectorAll('[data-enum-cap="suction"]').forEach(b => {
          b.setAttribute('aria-pressed', String((item.suction || '标准') === b.dataset.enumVal));
          b.disabled = busy;
        });
        targetEl.querySelectorAll('[data-enum-cap="target_room"]').forEach(b => {
          const v = b.dataset.enumVal;
          b.setAttribute('aria-pressed', String(curTarget === v));
          b.classList.toggle('is-dnd', v !== 'all' && sleepingIds.has(v));
          b.disabled = busy;
        });
        const rmBtn = targetEl.querySelector('[data-remove]');
        if (rmBtn) rmBtn.disabled = busy;
        const relBtn = targetEl.querySelector('[data-rel-dev]');
        if (relBtn) relBtn.disabled = busy;
        syncSlidingPills(targetEl);
        return;
      }
      targetEl.querySelectorAll('[data-drag-cap]').forEach(track => {
        const ck = track.dataset.dragCap;
        const dom = caps[ck] || [0, 100];
        const meta = capMeta[ck] || {};
        const unit = meta.unit || '';
        const val = Number(item[ck] ?? dom[0]);
        const pct = Math.round(((val - dom[0]) / Math.max(1, dom[1] - dom[0])) * 100);
        track.style.setProperty('--ratio', `${pct / 100}`);
        const ro = meta.readonly_when;
        const locked = ro && Object.entries(ro).some(([gk, gv]) => item[gk] === gv);
        track.classList.toggle('is-locked', Boolean(locked));
        const vEl = targetEl.querySelector(`#val-${ck}`);
        if (vEl) vEl.textContent = `${val}${unit}`;
      });
      targetEl.querySelectorAll('[data-enum-cap]').forEach(b => {
        b.setAttribute('aria-pressed', String(item[b.dataset.enumCap] === b.dataset.enumVal));
        b.disabled = busy;
      });
      targetEl.querySelectorAll('[data-bool-cap]').forEach(b => {
        const cur = Boolean(item[b.dataset.boolCap]);
        const meta = capMeta[b.dataset.boolCap] || {};
        b.setAttribute('aria-pressed', String(b.dataset.boolCap === 'locked' ? !cur : cur));
        b.dataset.boolVal = String(!cur);
        b.disabled = busy;
        const lbl = meta.label || b.dataset.boolCap;
        b.textContent = b.dataset.boolCap === 'locked'
          ? (cur ? (meta.true_label || '已上锁 点击开锁') : (meta.false_label || '已开锁 点击上锁'))
          : `${lbl} ${cur ? '已开' : '已关'}`;
      });
      syncSlidingPills(targetEl);
      return;
    }

    const animateSchemaSwap = !useFlip && prevKey && prevKey !== schemaKey;
    targetEl.dataset.ctrlSchemaKey = schemaKey;
    if (item.type === 'ac') prevThermoVal = Number(item.target ?? 26);

    if (item.type === 'lamp') {
      const lvl = Number(item.level ?? 65);
      const gradMap = {
        '暖白': 'linear-gradient(90deg, #fef08a 0%, #fbbf24 100%)',
        '自然光': 'linear-gradient(90deg, #fef9c3 0%, #fcd34d 100%)',
        '冷白': 'linear-gradient(90deg, #e0f2fe 0%, #7dd3fc 100%)'
      };
      const swatches = [
        { val: '暖白', label: '暖白', hex: '#f59e0b' },
        { val: '自然光', label: '自然', hex: '#fde047' },
        { val: '冷白', label: '冷白', hex: '#7dd3fc' }
      ];
      targetEl.innerHTML = `
        <div class="thick-slider" data-drag-cap="level" data-min="1" data-max="100" data-unit="%" style="--ratio:${lvl / 100};--fill-grad:${gradMap[item.color_temp] || gradMap['暖白']}">
          <div class="thick-slider-fill"></div>
          <div class="thick-slider-overlay">
            <span class="thick-slider-label">${ICONS.sun}<span>亮度</span></span>
            <span class="thick-slider-val" id="val-level">${lvl}%</span>
          </div>
        </div>
        <div class="ctrl-sub-row">
          <div class="swatch-bar">
            ${swatches.map(sw => `
              <button type="button" class="swatch-btn" data-enum-cap="color_temp" data-enum-val="${sw.val}" aria-pressed="${(item.color_temp || '暖白') === sw.val}" ${busy ? 'disabled' : ''}>
                <span class="swatch-dot" style="background:${sw.hex}"></span><span>${sw.label}</span>
              </button>`).join('')}
          </div>
          ${canCloseup ? `<button type="button" class="sub-pill" data-closeup aria-pressed="${isCloseup}">${isCloseup ? '返回' : '看细节'}</button>` : ''}
          ${canRemove && item.mount === 'ceiling' ? `<button type="button" class="sub-pill is-danger" data-remove>移除</button>` : ''}
        </div>`;
    } else if (item.type === 'ac') {
      const { guestDraftTargets } = getState();
      const fanOnly = item.mode === '送风';
      const guestBounds = snapshot?.role === 'guest' && Array.isArray(snapshot?.guest_pass?.temp_bounds)
        ? snapshot.guest_pass.temp_bounds
        : null;
      const rawDraft = snapshot?.role === 'guest' && guestDraftTargets?.[item.id] != null
        ? Number(guestDraftTargets[item.id])
        : null;
      const targetT = rawDraft != null ? rawDraft : Number(item.target ?? 26);
      const minT = guestBounds ? Number(guestBounds[0]) : 16;
      const maxT = guestBounds ? Number(guestBounds[1]) : 30;
      const outOfBounds = Boolean(guestBounds && (targetT < minT || targetT > maxT));
      const modes = caps.mode || ['制冷', '制热', '除湿', '送风'];
      const speeds = caps.fan_speed || ['静音', '自动', '强风'];
      targetEl.innerHTML = `
        <div class="thermo-row ${fanOnly ? 'is-locked' : ''}">
          <button type="button" class="step-btn" data-step-cap="target" data-step-delta="-1" ${(busy || fanOnly || targetT <= 16) ? 'disabled' : ''}>−</button>
          <span class="thermo-num" id="val-target">${targetT}°</span>
          <button type="button" class="step-btn" data-step-cap="target" data-step-delta="1" ${(busy || fanOnly || targetT >= 30) ? 'disabled' : ''}>+</button>
        </div>
        ${guestBounds ? `<div class="thermo-bounds-hint">限制 ${minT}–${maxT}°C</div>` : ''}
        ${outOfBounds ? `<button type="button" class="guest-inline-req-btn" data-guest-req-ac="${esc(item.id)}">向主人申请调至 ${targetT}°C</button>` : ''}
        <div class="seg-bar">
          ${modes.map(m => `<button type="button" data-enum-cap="mode" data-enum-val="${esc(m)}" aria-pressed="${item.mode === m}" ${busy ? 'disabled' : ''}>${esc(m)}</button>`).join('')}
        </div>
        <div class="seg-bar">
          ${speeds.map(s => `<button type="button" data-enum-cap="fan_speed" data-enum-val="${esc(s)}" aria-pressed="${item.fan_speed === s}" ${busy ? 'disabled' : ''}>${esc(s)}</button>`).join('')}
        </div>`;
    } else if (item.type === 'curtain') {
      const pos = Number(item.position ?? 50);
      targetEl.innerHTML = `
        <div class="thick-slider" data-drag-cap="position" data-min="0" data-max="100" data-unit="%" style="--ratio:${pos / 100};--fill-grad:linear-gradient(90deg,#99f6e4,#2dd4bf)">
          <div class="thick-slider-fill"></div>
          <div class="thick-slider-overlay">
            <span class="thick-slider-label">${ICONS.curtain}<span>窗帘开合</span></span>
            <span class="thick-slider-val" id="val-position">${pos}%</span>
          </div>
        </div>
        <div class="seg-bar">
          <button type="button" data-preset-cap="position" data-preset-val="0" aria-pressed="${pos <= 3}">全关</button>
          <button type="button" data-preset-cap="position" data-preset-val="50" aria-pressed="${pos > 45 && pos < 55}">半开</button>
          <button type="button" data-preset-cap="position" data-preset-val="100" aria-pressed="${pos >= 97}">全开</button>
        </div>`;
    } else if (item.type === 'camera') {
      const panVal = Number(item.pan ?? 0);
      const panPct = Math.round(((panVal + 60) / 120) * 100);
      const masked = !item.power || item.mode === '隐私遮蔽';
      const modes = caps.mode || ['实时看护', '移动侦测', '隐私遮蔽'];
      const nvs = caps.night_vision || ['自动', '开启', '关闭'];
      const cachedSrc = camLiveFeedMap.get(item.id) || '';
      const viewportHTML = masked
        ? `<div class="cam-ctrl-shutter">
             <span>${!item.power ? '摄像头已休眠' : '镜头已物理遮蔽'}</span>
             <button type="button" data-cam-wake="${esc(item.id)}" ${busy ? 'disabled' : ''}>恢复实时看护</button>
           </div>`
        : `<img id="camDevFeedImg" src="${esc(cachedSrc)}" alt="${esc(item.name)}实时画面">
           <div class="cam-ctrl-top">
             <span class="cam-ctrl-status"><span class="cam-live-dot" aria-hidden="true"></span><span data-cam-mode-badge>${esc(item.mode || '实时看护')}</span></span>
             <div class="cam-ctrl-acts">
               <button type="button" class="cam-ctrl-pill" data-cam-ask="${esc(item.id)}">问管家</button>
               <button type="button" class="cam-ctrl-pill" data-cam-upload>上传</button>
             </div>
           </div>`;
      targetEl.innerHTML = `
        <div class="cam-ctrl-viewport">${viewportHTML}</div>
        <div class="seg-bar">
          ${modes.map(m => `<button type="button" data-enum-cap="mode" data-enum-val="${esc(m)}" aria-pressed="${(item.mode || '实时看护') === m}" ${busy ? 'disabled' : ''}>${esc(m)}</button>`).join('')}
        </div>
        <div class="thick-slider ${masked ? 'is-locked' : ''}" data-drag-cap="pan" data-min="-60" data-max="60" data-unit="°" style="--ratio:${panPct / 100};--fill-grad:linear-gradient(90deg,#a7f3d0,#10b981)">
          <div class="thick-slider-fill"></div>
          <div class="thick-slider-overlay">
            <span class="thick-slider-label"><span>云台视角</span></span>
            <span class="thick-slider-val" id="val-pan">${panVal}°</span>
          </div>
        </div>
        <div class="ctrl-sub-row">
          <div class="seg-bar" style="flex:1">
            ${nvs.map(v => `<button type="button" data-enum-cap="night_vision" data-enum-val="${esc(v)}" aria-pressed="${(item.night_vision || '自动') === v}" ${busy ? 'disabled' : ''}>夜视 ${esc(v)}</button>`).join('')}
          </div>
          ${canRemove ? `<button type="button" class="sub-pill is-danger" data-remove>移除</button>` : ''}
        </div>`;
      if (camActive) scheduleCamFeedRefresh(item, null, useFlip ? 240 : 0);
    } else if (item.type === 'vacuum') {
      const bat = typeof item.battery === 'number' ? Math.round(item.battery) : 100;
      const visibleRooms = (localPlan?.rooms || []).filter(r => !r.restricted);
      const sleepingIds = new Set(
        visibleRooms
          .filter(r => r.sleep || (snapshot?.members || []).some(mb => mb.presence === 'home' && mb.sleeping && mb.bedroom_id === r.id))
          .map(r => r.id)
      );
      const curTarget = item.target_room || 'all';
      const curRm = curTarget !== 'all' ? visibleRooms.find(r => r.id === curTarget) : null;
      const modes = caps.mode || ['自动清扫', '沿边', '回充'];
      const suctions = caps.suction || ['轻柔', '标准', '强力'];
      const statusTxt = (item.power && item.mode !== '回充')
        ? (curRm ? `正在清扫${shortRoomLabel(curRm)}` : (item.mode === '沿边' ? '正在沿边清扫' : '正在全屋清扫'))
        : (item.mode === '回充' && bat < 100 ? '充电中' : '已回充待机');
      const batSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="7" width="18" height="10" rx="2"/><line x1="22" y1="11" x2="22" y2="13"/><rect x="4.5" y="9.5" width="${Math.max(1.5, Math.round((bat / 100) * 13 * 10) / 10)}" height="5" rx="0.8" fill="currentColor" stroke="none"/></svg>`;
      const moonSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79Z"/></svg>`;
      targetEl.innerHTML = `
        <div class="vac-meta-row">
          <span class="vac-status" data-vac-status>${esc(statusTxt)}</span>
          <span class="vac-bat ${bat <= 20 ? 'is-low' : ''}" data-vac-bat>${batSvg}<span>${bat}%</span></span>
        </div>
        <div class="seg-bar">
          ${modes.map(m => `<button type="button" data-enum-cap="mode" data-enum-val="${esc(m)}" aria-pressed="${(item.mode || '回充') === m}" ${busy ? 'disabled' : ''}>${esc(m)}</button>`).join('')}
        </div>
        <div class="seg-bar">
          ${suctions.map(s => `<button type="button" data-enum-cap="suction" data-enum-val="${esc(s)}" aria-pressed="${(item.suction || '标准') === s}" ${busy ? 'disabled' : ''}>${esc(s)}</button>`).join('')}
        </div>
        <div class="vac-rooms">
          <span class="vac-rooms-label">清扫区域</span>
          <div class="vac-room-grid">
            <button type="button" class="vac-room-btn" data-enum-cap="target_room" data-enum-val="all" aria-pressed="${curTarget === 'all'}" ${busy ? 'disabled' : ''}>全屋</button>
            ${visibleRooms.map(r => {
              const dnd = sleepingIds.has(r.id);
              return `<button type="button" class="vac-room-btn ${dnd ? 'is-dnd' : ''}" data-enum-cap="target_room" data-enum-val="${esc(r.id)}" aria-pressed="${curTarget === r.id}" ${busy ? 'disabled' : ''}>${dnd ? moonSvg : ''}<span>${esc(shortRoomLabel(r))}</span></button>`;
            }).join('')}
          </div>
        </div>
        ${canRemove ? `<div class="ctrl-sub-row"><button type="button" class="sub-pill is-danger" data-remove ${busy ? 'disabled' : ''}>移除</button></div>` : ''}`;
    } else {
      const capKeys = Object.keys(caps).filter(k => k !== 'power');
      const boolKeys = capKeys.filter(k => typeof caps[k][0] === 'boolean');
      const otherKeys = capKeys.filter(k => typeof caps[k][0] !== 'boolean');
      const mainHtml = otherKeys.map(ck => {
        const dom = caps[ck], meta = capMeta[ck] || {};
        const label = meta.label || ck, unit = meta.unit || '', val = item[ck];
        if (typeof dom[0] === 'number') {
          const cur = Number(val ?? dom[0]);
          const pct = Math.round(((cur - dom[0]) / Math.max(1, dom[1] - dom[0])) * 100);
          const ro = meta.readonly_when;
          const locked = ro && Object.entries(ro).some(([gk, gv]) => item[gk] === gv);
          return `
            <div class="thick-slider ${locked ? 'is-locked' : ''}" data-drag-cap="${esc(ck)}" data-min="${dom[0]}" data-max="${dom[1]}" data-unit="${esc(unit)}" style="--ratio:${pct / 100};--fill-grad:linear-gradient(90deg,#a7f3d0,#34d399)">
              <div class="thick-slider-fill"></div>
              <div class="thick-slider-overlay">
                <span class="thick-slider-label">${esc(label)}</span>
                <span class="thick-slider-val" id="val-${esc(ck)}">${esc(cur)}${esc(unit)}</span>
              </div>
            </div>`;
        }
        return `<div class="seg-bar">${dom.map(opt => `<button type="button" data-enum-cap="${esc(ck)}" data-enum-val="${esc(opt)}" aria-pressed="${val === opt}" ${busy ? 'disabled' : ''}>${esc(opt)}</button>`).join('')}</div>`;
      }).join('');
      const boolRowHtml = (boolKeys.length || canRemove) ? `
        <div class="ctrl-sub-row" style="flex-wrap:wrap">
          ${boolKeys.map(ck => {
            const meta = capMeta[ck] || {};
            const cur = Boolean(item[ck]);
            const txt = ck === 'locked'
              ? (cur ? (meta.true_label || '已上锁 点击开锁') : (meta.false_label || '已开锁 点击上锁'))
              : `${meta.label || ck} ${cur ? '已开' : '已关'}`;
            const pressed = ck === 'locked' ? !cur : cur;
            return `<button type="button" class="sub-pill" data-bool-cap="${esc(ck)}" data-bool-val="${String(!cur)}" aria-pressed="${pressed}" ${busy ? 'disabled' : ''}>${esc(txt)}</button>`;
          }).join('')}
          ${canRemove ? `<button type="button" class="sub-pill is-danger" data-remove ${busy ? 'disabled' : ''}>移除</button>` : ''}
        </div>` : '';
      targetEl.innerHTML = mainHtml + boolRowHtml;
    }

    if (snapshot?.role !== 'guest' && snapshot?.device_overrides?.[item.id]) {
      targetEl.insertAdjacentHTML('beforeend', `
        <div class="ctrl-ov-row">
          <span>当前为手动设定</span>
          <button type="button" class="sub-pill" data-rel-dev="${esc(item.id)}" ${busy ? 'disabled' : ''}>恢复自动</button>
        </div>`);
    }

    syncSlidingPills(targetEl);
  }

  function renderDevices(useFlip = false) {
    const { localPlan, types, selectedRoom, currentKey } = getState();
    if (!localPlan) return;
    const smarts = localPlan.items.filter(it => {
      const spec = types[it.type];
      return spec && !spec.hide_in_main && Object.keys(spec.caps || {}).length > 0;
    });
    const isHomeCategoryMode = !selectedRoom;
    const chipsEl = el('deviceChips');
    const box = el('deviceControls');
    const ctrlHomeParent = chipsEl.parentElement;
    const parkCtrlHost = () => {
      if (box && ctrlHomeParent && box.parentElement !== ctrlHomeParent) {
        ctrlHomeParent.appendChild(box);
      }
      if (box) {
        box.hidden = true;
        box.dataset.drawerRow = '';
        box.classList.remove('acc-drawer', 'is-cat-drawer', 'is-on');
      }
    };

    if (isHomeCategoryMode) {
      const categories = groupDevicesByCategory(smarts);
      if (selection.category && !categories.some(c => c.key === selection.category)) {
        selection.category = null;
      }
      const activeCat = selection.category ? categories.find(c => c.key === selection.category) : null;
      if (!activeCat || (selection.device && !activeCat.items.some(x => x.id === selection.device))) {
        selection.device = null;
      }
      const nextTilesKey = `${currentKey}|@cats|` + categories.map(c => c.key).join(',');
      const existingTiles = [...chipsEl.querySelectorAll('.acc-tile[data-cat]')];

      const applyCatMarkupAndSlot = () => {
        if (nextTilesKey === prevTilesKey && existingTiles.length === categories.length) {
          categories.forEach((cat, idx) => {
            const card = existingTiles[idx];
            const on = cat.onCount > 0;
            const exp = cat.key === selection.category;
            card.classList.toggle('is-on', on);
            card.classList.toggle('is-selected', exp);
            card.classList.toggle('is-expanded', exp);
            card.setAttribute('aria-expanded', String(exp));
            const orbBtn = card.querySelector('.acc-orb');
            if (orbBtn && orbBtn.dataset.orbCls !== cat.orbCls) {
              orbBtn.className = `acc-orb ${cat.orbCls}`;
              orbBtn.dataset.orbCls = cat.orbCls;
              orbBtn.innerHTML = cat.icon;
            }
            const nameEl = card.querySelector('.acc-name');
            if (nameEl && nameEl.textContent !== cat.label) nameEl.textContent = cat.label;
            const valEl = card.querySelector('.acc-val');
            const stTxt = on ? `已开 ${cat.onCount}/${cat.items.length} ${cat.unit}` : `共 ${cat.items.length} ${cat.unit} 关闭`;
            if (valEl && valEl.textContent !== stTxt) valEl.textContent = stTxt;
          });
        } else {
          parkCtrlHost();
          prevTilesKey = nextTilesKey;
          chipsEl.innerHTML = categories.map((cat, idx) => {
            const on = cat.onCount > 0;
            const exp = cat.key === selection.category;
            const stTxt = on ? `已开 ${cat.onCount}/${cat.items.length} ${cat.unit}` : `共 ${cat.items.length} ${cat.unit} 关闭`;
            return `
              <div class="acc-tile is-entering ${on ? 'is-on' : ''} ${exp ? 'is-selected is-expanded' : ''}" style="--tile-i:${idx}" data-cat="${esc(cat.key)}" role="button" tabindex="0" aria-expanded="${exp}">
                <div class="acc-tile-head">
                  <button type="button" class="acc-orb ${cat.orbCls}" data-orb-cls="${cat.orbCls}" data-cat-toggle="${esc(cat.key)}" aria-label="批量切换 ${esc(cat.label)}">${cat.icon}</button>
                  <div class="acc-info">
                    <span class="acc-name">${esc(cat.label)}</span>
                    <span class="acc-val">${esc(stTxt)}</span>
                  </div>
                  <svg class="acc-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
                </div>
              </div>`;
          }).join('');
          setTimeout(() => chipsEl.querySelectorAll('.is-entering').forEach(n => n.classList.remove('is-entering')), 340);
        }

        if (activeCat && box) {
          const tileList = [...chipsEl.querySelectorAll('.acc-tile[data-cat]')];
          const expIdx = categories.findIndex(c => c.key === activeCat.key);
          const rowEndIdx = expIdx >= 0 ? Math.min(tileList.length - 1, (expIdx % 2 === 0 ? expIdx + 1 : expIdx)) : -1;
          const rowAnchor = rowEndIdx >= 0 ? tileList[rowEndIdx] : null;
          if (rowAnchor) {
            box.classList.add('acc-drawer', 'is-cat-drawer');
            box.classList.toggle('is-on', activeCat.onCount > 0);
            box.dataset.drawerRow = String(Math.floor(expIdx / 2));
            if (box.parentElement !== chipsEl || rowAnchor.nextElementSibling !== box) {
              rowAnchor.after(box);
            }
            box.hidden = false;
          } else {
            parkCtrlHost();
          }
        } else {
          parkCtrlHost();
        }
      };

      const renderCatBody = () => {
        if (!activeCat || !box) {
          if (box) { box.innerHTML = ''; box.hidden = true; box.dataset.inlineDev = ''; }
          prevCtrlSchemaKey = '';
          return;
        }
        const schemaKey = `cat:${activeCat.key}:${activeCat.items.map(x => x.id).join(',')}`;
        const inlineId = selection.device || '';
        const isNewDrawer = prevCtrlSchemaKey !== schemaKey;
        const inlineChanged = (box.dataset.inlineDev || '') !== inlineId;
        prevCtrlSchemaKey = schemaKey;
        const batchAction = activeCat.onCount > 0 ? 'off' : 'on';
        const batchLabel = activeCat.onCount > 0 ? '全部关闭' : '全部开启';

        if (!isNewDrawer && !inlineChanged && box.querySelector('.cat-dev-list')) {
          const batchBtn = box.querySelector('[data-cat-batch]');
          if (batchBtn) {
            batchBtn.dataset.catBatch = `${activeCat.key}:${batchAction}`;
            batchBtn.textContent = batchLabel;
          }
          activeCat.items.forEach(it => {
            const row = box.querySelector(`.cat-dev-row[data-cat-dev="${CSS.escape(it.id)}"]`);
            if (!row) return;
            const on = isItemOn(it);
            row.classList.toggle('is-on', on);
            const orb = row.querySelector('[data-cat-dev-toggle]');
            if (orb) {
              const io = itemOrb(it);
              if (!orb.classList.contains(io.cls)) {
                orb.className = `cat-dev-orb ${io.cls}`;
                orb.innerHTML = io.svg;
              }
            }
            const stEl = row.querySelector('.cat-dev-state');
            if (stEl) stEl.textContent = shortStateText(it);
          });
          const inlineHost = box.querySelector('.cat-inline-ctrl');
          const inlineItem = inlineId ? activeCat.items.find(x => x.id === inlineId) : null;
          if (inlineHost && inlineItem) {
            inlineHost.classList.toggle('is-on', isItemOn(inlineItem));
            renderDeviceControlsInto(inlineHost, inlineItem, false);
          }
          return;
        }

        box.dataset.inlineDev = inlineId;
        box.innerHTML = `
          <div class="cat-drawer-head">
            <span class="cat-drawer-title">${esc(activeCat.label)}（${activeCat.items.length} ${activeCat.unit}）</span>
            <button type="button" class="cat-batch-btn" data-cat-batch="${esc(activeCat.key)}:${batchAction}">${batchLabel}</button>
          </div>
          <div class="cat-dev-list">
            ${activeCat.items.map((it, idx) => {
              const on = isItemOn(it);
              const exp = it.id === inlineId;
              const rm = roomOfPlanItem(it);
              const rLbl = rm ? shortRoomLabel(rm) : '';
              const io = itemOrb(it);
              return `
                <div class="cat-dev-row ${isNewDrawer ? 'is-entering ' : ''}${on ? 'is-on ' : ''}${exp ? 'is-expanded' : ''}" style="--row-i:${idx}" data-cat-dev="${esc(it.id)}">
                  <button type="button" class="cat-dev-orb ${io.cls}" data-cat-dev-toggle="${esc(it.id)}" aria-label="开关 ${esc(it.name)}">${io.svg}</button>
                  <div class="cat-dev-meta">
                    <div class="cat-dev-top">
                      <span class="cat-dev-name">${esc(it.name)}</span>
                      ${rLbl ? `<span class="cat-room-tag">${esc(rLbl)}</span>` : ''}
                    </div>
                    <span class="cat-dev-state">${esc(shortStateText(it))}</span>
                  </div>
                  <svg class="cat-dev-chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
                </div>
                ${exp ? `<div class="cat-inline-ctrl ${on ? 'is-on' : ''}" data-inline-dev="${esc(it.id)}"></div>` : ''}`;
            }).join('')}
          </div>`;
        const inlineHost = box.querySelector('.cat-inline-ctrl');
        const inlineItem = inlineId ? activeCat.items.find(x => x.id === inlineId) : null;
        if (inlineHost && inlineItem) {
          renderDeviceControlsInto(inlineHost, inlineItem, false);
        }
      };

      const runCatUpdate = () => {
        applyCatMarkupAndSlot();
        renderCatBody();
      };
      if (useFlip) animateAccGridFlip(chipsEl, runCatUpdate);
      else runCatUpdate();
      return;
    }

    selection.category = null;
    const inRoom = smarts.filter(it => roomOfPlanItem(it)?.id === selectedRoom || (selectedRoom === 'living' && it.mount === 'ceiling'));
    const tiles = inRoom;

    if (!selection.active || !tiles.some(x => x.id === selection.active)) {
      selection.active = tiles[0]?.id || null;
    }
    if (selection.device && !tiles.some(x => x.id === selection.device)) {
      selection.device = null;
    }

    const nextTilesKey = `${currentKey}|${selectedRoom}|` + tiles.map(x => x.id).join(',');
    const existingTiles = [...chipsEl.querySelectorAll('.acc-tile[data-dev]')];

    const applyTileMarkupAndSlot = () => {
      if (nextTilesKey === prevTilesKey && existingTiles.length === tiles.length) {
        tiles.forEach((it, idx) => {
          const card = existingTiles[idx];
          const on = isItemOn(it);
          const exp = it.id === selection.device;
          const sel = exp || it.id === selection.active;
          const orb = itemOrb(it);
          card.classList.toggle('is-on', on);
          card.classList.toggle('is-selected', sel);
          card.classList.toggle('is-expanded', exp);
          card.setAttribute('aria-expanded', String(exp));
          const orbBtn = card.querySelector('.acc-orb');
          if (orbBtn && orbBtn.dataset.orbCls !== orb.cls) {
            orbBtn.className = `acc-orb ${orb.cls}`;
            orbBtn.dataset.orbCls = orb.cls;
            orbBtn.innerHTML = orb.svg;
          }
          const nameEl = card.querySelector('.acc-name');
          if (nameEl && nameEl.textContent !== it.name) nameEl.textContent = it.name;
          const valEl = card.querySelector('.acc-val');
          const stTxt = shortStateText(it);
          if (valEl && valEl.textContent !== stTxt) valEl.textContent = stTxt;
        });
      } else {
        parkCtrlHost();
        prevTilesKey = nextTilesKey;
        chipsEl.innerHTML = tiles.map((it, idx) => {
          const on = isItemOn(it);
          const exp = it.id === selection.device;
          const sel = exp || it.id === selection.active;
          const orb = itemOrb(it);
          return `
            <div class="acc-tile is-entering ${on ? 'is-on' : ''} ${sel ? 'is-selected' : ''} ${exp ? 'is-expanded' : ''}" style="--tile-i:${idx}" data-dev="${esc(it.id)}" role="button" tabindex="0" aria-expanded="${exp}">
              <div class="acc-tile-head">
                <button type="button" class="acc-orb ${orb.cls}" data-orb-cls="${orb.cls}" data-tile-toggle="${esc(it.id)}" aria-label="开关 ${esc(it.name)}">${orb.svg}</button>
                <div class="acc-info">
                  <span class="acc-name">${esc(it.name)}</span>
                  <span class="acc-val">${esc(shortStateText(it))}</span>
                </div>
                <svg class="acc-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
              </div>
            </div>`;
        }).join('');
        setTimeout(() => chipsEl.querySelectorAll('.is-entering').forEach(n => n.classList.remove('is-entering')), 340);
      }

      if (selection.device) {
        const tileList = [...chipsEl.querySelectorAll('.acc-tile[data-dev]')];
        const expIdx = tiles.findIndex(x => x.id === selection.device);
        const rowEndIdx = expIdx >= 0 ? Math.min(tileList.length - 1, (expIdx % 2 === 0 ? expIdx + 1 : expIdx)) : -1;
        const rowAnchor = rowEndIdx >= 0 ? tileList[rowEndIdx] : null;
        if (rowAnchor && box) {
          box.classList.add('acc-drawer');
          box.classList.toggle('is-on', isItemOn(tiles[expIdx]));
          box.dataset.drawerRow = String(Math.floor(expIdx / 2));
          if (box.parentElement !== chipsEl || rowAnchor.nextElementSibling !== box) {
            rowAnchor.after(box);
          }
          box.hidden = false;
        } else {
          parkCtrlHost();
        }
      } else {
        parkCtrlHost();
      }
    };

    const renderControlBody = () => {
      const item = selection.device ? localPlan.items.find(x => x.id === selection.device) : null;
      if (!item) {
        if (box) { box.innerHTML = ''; box.hidden = true; box.dataset.ctrlSchemaKey = ''; }
        prevCtrlSchemaKey = '';
        return;
      }
      selection.active = item.id;
      renderDeviceControlsInto(box, item, useFlip);
      prevCtrlSchemaKey = box.dataset.ctrlSchemaKey || '';
    };

    const runExpandUpdate = () => {
      applyTileMarkupAndSlot();
      renderControlBody();
      if (selection.device && box && !box.hidden) syncSlidingPills(box);
    };
    if (useFlip) animateAccGridFlip(chipsEl, runExpandUpdate);
    else runExpandUpdate();
  }

  return { renderDevices };
}
