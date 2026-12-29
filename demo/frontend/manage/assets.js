import { ICONS } from '../spatial/icons.js';

function deviceIcon(type) {
  const map = {
    lamp: ICONS.bulb,
    switch: ICONS.bulb,
    ac: ICONS.ac,
    curtain: ICONS.curtain,
    camera: ICONS.camera,
    lock: ICONS.lock,
    outlet: ICONS.outlet,
    purifier: ICONS.purifier,
    dehumidifier: ICONS.dehumidifier,
    humidifier: ICONS.humidifier,
    floor_heat: ICONS.floor_heat,
    fan: ICONS.fan,
    speaker: ICONS.speaker,
    vacuum: ICONS.vacuum,
    sensor: ICONS.sensor,
    phone_tracker: ICONS.phone_tracker,
    contact_sensor: ICONS.contact_sensor,
    bed_sensor: ICONS.bed_sensor,
    wireless_button: ICONS.wireless_button,
    water_leak: ICONS.water_leak,
    smoke_gas: ICONS.smoke_gas,
    air_sensor: ICONS.air_sensor,
  };
  return map[type] || ICONS.power;
}

export function createAssetsView({ ctx, state, esc, getItems, getRooms, NEARBY_DEVICES }) {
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
        <span class="mg-spark-meta">${minV}${esc(last.unit)} – ${maxV}${esc(last.unit)} · ${esc(last.t)}</span>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Tab 1: 设备
  // ---------------------------------------------------------------------------
  const TYPE_GROUPS = [
    ['__all__', '全部', null],
    ['lighting', '照明', ['lamp', 'switch']],
    ['hvac', '空调温控', ['ac', 'floor_heat', 'fan']],
    ['air', '环境空气', ['purifier', 'dehumidifier', 'humidifier']],
    ['shade', '窗帘遮阳', ['curtain']],
    ['security', '安防监控', ['camera', 'lock']],
    ['power', '家电插座', ['outlet', 'speaker', 'vacuum']],
    ['sensor', '传感器与触发器', ['sensor', 'phone_tracker', 'contact_sensor', 'bed_sensor', 'wireless_button', 'water_leak', 'smoke_gas', 'air_sensor']],
  ];

  function matchesTypeGroup(it, groupKey) {
    if (!groupKey || groupKey === '__all__') return true;
    const hit = TYPE_GROUPS.find(([k]) => k === groupKey);
    if (!hit || !hit[2]) return true;
    if (hit[2].includes(it.type)) return true;
    return false;
  }

  function matchesStatus(it, statusKey, devOvs) {
    if (!statusKey || statusKey === '__all__') return true;
    const fault = it.sim_fault || 'ok';
    const isPinned = devOvs[it.id]?.kind === 'pinned';
    const types = ctx.getTypes() || {};
    const isReadonly = Boolean(types[it.type]?.readonly || it.type === 'sensor');
    const isOn = isReadonly
      ? Boolean(
          it.leak ||
            it.smoke_alarm ||
            it.open ||
            it.in_bed ||
            (it.type === 'phone_tracker' && Number(it.distance_m ?? 20) <= 80),
        )
      : Boolean(it.power ?? (it.position != null ? it.position > 0 : it.running));
    if (statusKey === 'on') return fault === 'ok' && isOn;
    if (statusKey === 'off') return fault === 'ok' && !isOn;
    if (statusKey === 'issue') return fault !== 'ok' || isPinned;
    return true;
  }

  function renderDeviceCapabilities(it, tspec, rm) {
    const snap = ctx.getSnapshot();
    const members = snap?.members || [];
    if (it.type === 'sensor') {
      const clim = snap?.climate || {};
      const occ = rm ? Boolean(snap?.occupied?.[rm.id]) : false;
      return `
        <div class="mg-setting-section">
          <span class="mg-setting-lbl">实时传感遥测</span>
          <div class="mg-sensor-stats">
            <div class="mg-sensor-stat"><span>人体存在</span><strong>${occ ? '有人' : '无人'}</strong></div>
            <div class="mg-sensor-stat"><span>当前温度</span><strong>${clim.indoor != null ? `${Number(clim.indoor).toFixed(1)}°C` : '—'}</strong></div>
            <div class="mg-sensor-stat"><span>当前湿度</span><strong>${clim.humidity != null ? `${Math.round(Number(clim.humidity))}%` : '—'}</strong></div>
            <div class="mg-sensor-stat"><span>环境照度</span><strong>${clim.lux != null ? `${Math.round(Number(clim.lux))} lx` : '—'}</strong></div>
          </div>
        </div>`;
    }

    if (it.type === 'phone_tracker') {
      const dist = Math.round(Number(it.distance_m ?? 20));
      const toward = Boolean(it.moving_toward_home ?? false);
      const zone = dist <= 80 ? '在家' : dist <= 300 ? '近家' : (dist <= 2000 && toward) ? '归途' : '外出';
      return `
        <div class="mg-setting-section">
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">绑定成员</span>
            <div class="mg-inline-pills">
              ${members.map(mb => `<button type="button" class="mg-mini-pill ${it.owner_member === mb.id ? 'is-on' : ''}" data-dev-tele-set="${esc(it.id)}" data-tkey="owner_member" data-tval="${esc(mb.id)}">${esc(mb.name)}</button>`).join('')}
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">快捷位置模拟</span>
            <div class="mg-inline-pills">
              <button type="button" class="mg-mini-pill ${zone === '在家' ? 'is-on' : ''}" data-phone-preset="${esc(it.id)}" data-dist="20" data-toward="0">到家 20m</button>
              <button type="button" class="mg-mini-pill ${zone === '归途' ? 'is-on' : ''}" data-phone-preset="${esc(it.id)}" data-dist="800" data-toward="1">快到家 800m</button>
              <button type="button" class="mg-mini-pill ${zone === '外出' ? 'is-on' : ''}" data-phone-preset="${esc(it.id)}" data-dist="3000" data-toward="0">外出 3000m</button>
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">距家距离（${esc(zone)}）</span>
            <div class="mg-setting-range">
              <input type="range" min="0" max="5000" step="20" value="${esc(dist)}" data-dev-tele-range="${esc(it.id)}" data-tkey="distance_m" data-unit=" m" aria-label="距家距离">
              <output>${esc(dist)} m</output>
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">正在回家途中</span>
            <button type="button" role="switch" class="ui-switch" aria-checked="${toward}" data-dev-tele-bool="${esc(it.id)}" data-tkey="moving_toward_home" data-tval="${toward ? 0 : 1}" aria-label="正在回家途中"></button>
          </div>
        </div>`;
    }

    if (it.type === 'contact_sensor') {
      const open = Boolean(it.open);
      const dur = Math.round(Number(it.open_duration_s ?? 0));
      return `
        <div class="mg-setting-section">
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">门窗状态</span>
            <div class="mg-inline-pills">
              <button type="button" class="mg-mini-pill ${!open ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="open" data-tval="0">已闭合</button>
              <button type="button" class="mg-mini-pill ${open ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="open" data-tval="1">已打开</button>
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">开启时长</span>
            <div class="mg-setting-range">
              <input type="range" min="0" max="1800" step="10" value="${esc(dur)}" data-dev-tele-range="${esc(it.id)}" data-tkey="open_duration_s" data-unit=" 秒" aria-label="开启时长">
              <output>${esc(dur)} 秒</output>
            </div>
          </div>
        </div>`;
    }

    if (it.type === 'bed_sensor') {
      const inBed = Boolean(it.in_bed);
      const stage = it.sleep_stage || '清醒';
      const hr = Math.round(Number(it.heart_rate ?? 68));
      return `
        <div class="mg-setting-section">
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">绑定成员</span>
            <div class="mg-inline-pills">
              ${members.map(mb => `<button type="button" class="mg-mini-pill ${it.owner_member === mb.id ? 'is-on' : ''}" data-dev-tele-set="${esc(it.id)}" data-tkey="owner_member" data-tval="${esc(mb.id)}">${esc(mb.name)}</button>`).join('')}
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">在床状态</span>
            <div class="mg-inline-pills">
              <button type="button" class="mg-mini-pill ${!inBed ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="in_bed" data-tval="0">离床</button>
              <button type="button" class="mg-mini-pill ${inBed ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="in_bed" data-tval="1">在床</button>
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">睡眠阶段</span>
            <div class="mg-inline-pills">
              ${['清醒', '浅睡', '深睡'].map(st => `<button type="button" class="mg-mini-pill ${stage === st ? 'is-on' : ''}" data-dev-tele-set="${esc(it.id)}" data-tkey="sleep_stage" data-tval="${esc(st)}">${esc(st)}</button>`).join('')}
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">心率模拟</span>
            <div class="mg-setting-range">
              <input type="range" min="45" max="120" step="1" value="${esc(hr)}" data-dev-tele-range="${esc(it.id)}" data-tkey="heart_rate" data-unit=" bpm" aria-label="心率">
              <output>${esc(hr)} bpm</output>
            </div>
          </div>
        </div>`;
    }

    if (it.type === 'wireless_button') {
      const bat = Math.round(Number(it.battery ?? 92));
      return `
        <div class="mg-setting-section">
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">模拟按键触发</span>
            <div class="mg-inline-pills">
              ${['单击', '双击', '长按', '旋转'].map(act => `<button type="button" class="mg-mini-pill" data-dev-trigger-btn="${esc(it.id)}" data-action="${esc(act)}">${esc(act)}</button>`).join('')}
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">电池电量</span>
            <div class="mg-setting-range">
              <input type="range" min="0" max="100" step="1" value="${esc(bat)}" data-dev-tele-range="${esc(it.id)}" data-tkey="battery" data-unit="%" aria-label="电池电量">
              <output>${esc(bat)}%</output>
            </div>
          </div>
        </div>`;
    }

    if (it.type === 'water_leak') {
      const leak = Boolean(it.leak);
      const bat = Math.round(Number(it.battery ?? 90));
      return `
        <div class="mg-setting-section">
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">漏水检测模拟</span>
            <div class="mg-inline-pills">
              <button type="button" class="mg-mini-pill ${!leak ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="leak" data-tval="0">干燥正常</button>
              <button type="button" class="mg-mini-pill ${leak ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="leak" data-tval="1">检测到漏水</button>
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">电池电量</span>
            <div class="mg-setting-range">
              <input type="range" min="0" max="100" step="1" value="${esc(bat)}" data-dev-tele-range="${esc(it.id)}" data-tkey="battery" data-unit="%" aria-label="电池电量">
              <output>${esc(bat)}%</output>
            </div>
          </div>
        </div>`;
    }

    if (it.type === 'smoke_gas') {
      const alarm = Boolean(it.smoke_alarm);
      const gas = Math.round(Number(it.gas_ppm ?? 12));
      return `
        <div class="mg-setting-section">
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">烟雾告警模拟</span>
            <div class="mg-inline-pills">
              <button type="button" class="mg-mini-pill ${!alarm ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="smoke_alarm" data-tval="0">正常</button>
              <button type="button" class="mg-mini-pill ${alarm ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="smoke_alarm" data-tval="1">烟雾告警</button>
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">燃气浓度</span>
            <div class="mg-setting-range">
              <input type="range" min="0" max="2000" step="10" value="${esc(gas)}" data-dev-tele-range="${esc(it.id)}" data-tkey="gas_ppm" data-unit=" ppm" aria-label="燃气浓度">
              <output>${esc(gas)} ppm</output>
            </div>
          </div>
        </div>`;
    }

    if (it.type === 'air_sensor') {
      const co2 = Math.round(Number(it.co2_ppm ?? 520));
      const pm25 = Math.round(Number(it.pm25 ?? 22));
      const voc = it.voc || '优';
      return `
        <div class="mg-setting-section">
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">CO₂ 浓度</span>
            <div class="mg-setting-range">
              <input type="range" min="400" max="3000" step="20" value="${esc(co2)}" data-dev-tele-range="${esc(it.id)}" data-tkey="co2_ppm" data-unit=" ppm" aria-label="CO2浓度">
              <output>${esc(co2)} ppm</output>
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">PM2.5</span>
            <div class="mg-setting-range">
              <input type="range" min="0" max="300" step="2" value="${esc(pm25)}" data-dev-tele-range="${esc(it.id)}" data-tkey="pm25" data-unit=" μg/m³" aria-label="PM2.5">
              <output>${esc(pm25)} μg/m³</output>
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">TVOC 等级</span>
            <div class="mg-inline-pills">
              ${['优', '良', '轻污', '重污'].map(v => `<button type="button" class="mg-mini-pill ${voc === v ? 'is-on' : ''}" data-dev-tele-set="${esc(it.id)}" data-tkey="voc" data-tval="${esc(v)}">${esc(v)}</button>`).join('')}
            </div>
          </div>
        </div>`;
    }

    if (it.type === 'lock') {
      const activeMember = snap?.active_member_id || members[0]?.id || '';
      const doorOpen = Boolean(it.door_open);
      const tamper = Boolean(it.tamper);
      const simMember = state.lockSimMember?.[it.id] || activeMember;
      return `
        <div class="mg-setting-section">
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">离门自动上锁</span>
            <div class="mg-inline-pills">
              <button type="button" class="mg-mini-pill ${it.auto_lock !== false ? 'is-on' : ''}" data-dev-cap-set="${esc(it.id)}" data-cap="auto_lock" data-val="true">开启</button>
              <button type="button" class="mg-mini-pill ${it.auto_lock === false ? 'is-on' : ''}" data-dev-cap-set="${esc(it.id)}" data-cap="auto_lock" data-val="false">关闭</button>
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">模拟开门成员</span>
            <div class="mg-inline-pills">
              ${members.map(mb => `<button type="button" class="mg-mini-pill ${simMember === mb.id ? 'is-on' : ''}" data-lock-sim-member="${esc(it.id)}" data-mid="${esc(mb.id)}">${esc(mb.name)}</button>`).join('')}
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">模拟身份开门</span>
            <div class="mg-inline-pills">
              ${['指纹', '人脸', 'NFC', '密码'].map(m => `<button type="button" class="mg-mini-pill" data-lock-sim-unlock="${esc(it.id)}" data-method="${esc(m)}" data-mid="${esc(simMember)}">${esc(m)}</button>`).join('')}
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">门扇状态</span>
            <div class="mg-inline-pills">
              <button type="button" class="mg-mini-pill ${!doorOpen ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="door_open" data-tval="0">已闭合</button>
              <button type="button" class="mg-mini-pill ${doorOpen ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="door_open" data-tval="1">已打开</button>
            </div>
          </div>
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">防撬告警</span>
            <div class="mg-inline-pills">
              <button type="button" class="mg-mini-pill ${!tamper ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="tamper" data-tval="0">正常</button>
              <button type="button" class="mg-mini-pill ${tamper ? 'is-on' : ''}" data-dev-tele-bool="${esc(it.id)}" data-tkey="tamper" data-tval="1">告警</button>
            </div>
          </div>
        </div>`;
    }

    const domains = tspec.caps || {};
    const meta = tspec.cap_meta || {};
    const keys = [...new Set([...Object.keys(meta), ...Object.keys(domains)])]
      .filter(k => k !== 'power' && k !== 'locked');
    if (!keys.length) return '';

    const rows = keys.map(ck => {
      const dom = domains[ck] || [];
      const fallback = typeof dom[0] === 'boolean'
        ? { kind: 'bool' }
        : typeof dom[0] === 'number'
          ? { kind: 'range', min: dom[0], max: dom[1] }
          : { kind: 'enum', options: dom };
      const field = { ...fallback, ...meta[ck] };
      if (!['bool', 'enum', 'range'].includes(field.kind)) return '';

      const curVal = it[ck] ?? field.default ?? (field.kind === 'range' ? field.min : field.kind === 'bool' ? false : field.options?.[0]);
      const guard = Object.entries(field.readonly_when || {}).find(([gk, gv]) => it[gk] === gv);
      const isRo = Boolean(field.readonly || field.writable === false || guard);
      const roNote = guard
        ? (guard[0] === 'mode' && guard[1] === '送风' ? '送风不调温'
          : guard[0] === 'mode' && guard[1] === '隐私遮蔽' ? '隐私遮蔽中'
          : guard[0] === 'mute' && guard[1] === true ? '静音中'
          : '当前模式不可调')
        : '';

      if (field.kind === 'bool') {
        const tLbl = field.true_label || '开启';
        const fLbl = field.false_label || '关闭';
        return `
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">${esc(field.label || ck)}${roNote ? ` <em class="mg-setting-ro">(${esc(roNote)})</em>` : ''}</span>
            <div class="mg-inline-pills">
              <button type="button" class="mg-mini-pill ${curVal === true ? 'is-on' : ''}" data-dev-cap-set="${esc(it.id)}" data-cap="${esc(ck)}" data-val="true" ${isRo ? 'disabled' : ''}>${esc(tLbl)}</button>
              <button type="button" class="mg-mini-pill ${curVal === false ? 'is-on' : ''}" data-dev-cap-set="${esc(it.id)}" data-cap="${esc(ck)}" data-val="false" ${isRo ? 'disabled' : ''}>${esc(fLbl)}</button>
            </div>
          </div>`;
      }

      if (field.kind === 'enum') {
        const opts = Array.isArray(field.options) ? field.options : [];
        return `
          <div class="mg-setting-row">
            <span class="mg-setting-lbl">${esc(field.label || ck)}${roNote ? ` <em class="mg-setting-ro">(${esc(roNote)})</em>` : ''}</span>
            <div class="mg-inline-pills">
              ${opts.map(opt =>
                `<button type="button" class="mg-mini-pill ${String(curVal) === String(opt) ? 'is-on' : ''}" data-dev-cap-set="${esc(it.id)}" data-cap="${esc(ck)}" data-val="${esc(opt)}" ${isRo ? 'disabled' : ''}>${esc(opt)}</button>`
              ).join('')}
            </div>
          </div>`;
      }

      const unit = field.unit || '';
      return `
        <div class="mg-setting-row">
          <span class="mg-setting-lbl">${esc(field.label || ck)}${roNote ? ` <em class="mg-setting-ro">(${esc(roNote)})</em>` : ''}</span>
          <div class="mg-setting-range">
            <input type="range" min="${esc(field.min)}" max="${esc(field.max)}" step="${esc(field.step ?? 1)}" value="${esc(curVal)}"
              data-dev-cap-range="${esc(it.id)}" data-cap="${esc(ck)}" data-unit="${esc(unit)}" ${isRo ? 'disabled' : ''}
              aria-label="${esc((it.name || '') + ' ' + (field.label || ck))}">
            <output>${esc(curVal)}${esc(unit)}</output>
          </div>
        </div>`;
    }).filter(Boolean).join('');

    return rows ? `<div class="mg-setting-section">${rows}</div>` : '';
  }

  function renderAssetsTab() {
    const rooms = getRooms();
    const types = ctx.getTypes() || {};
    const devOvs = ctx.getSnapshot()?.device_overrides || {};
    const smartItems = getItems().filter(
      it => Object.keys(types[it.type]?.caps || {}).length > 0 || Boolean(types[it.type]?.readonly) || it.type === 'sensor',
    );
    const q = state.search.trim().toLowerCase();
    const typeFilter = state.typeFilter || '__all__';
    const statusFilter = state.statusFilter || '__all__';

    const activeCount =
      (typeFilter !== '__all__' ? 1 : 0) +
      (state.roomFilter !== '__all__' ? 1 : 0) +
      (statusFilter !== '__all__' ? 1 : 0);

    const filtered = smartItems.filter(it => {
      const rm = ctx.roomOfPlanItem(it);
      if (state.roomFilter !== '__all__' && rm?.id !== state.roomFilter) return false;
      if (!matchesTypeGroup(it, typeFilter)) return false;
      if (!matchesStatus(it, statusFilter, devOvs)) return false;
      if (q) {
        const hay = `${it.name} ${rm?.name || ''} ${types[it.type]?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const activeTags = [];
    if (typeFilter !== '__all__') {
      const lbl = TYPE_GROUPS.find(([k]) => k === typeFilter)?.[1] || typeFilter;
      activeTags.push(`<button type="button" class="mg-filter-tag" data-type-filter="__all__">${esc(lbl)}<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg></button>`);
    }
    if (state.roomFilter !== '__all__') {
      const rm = rooms.find(r => r.id === state.roomFilter);
      activeTags.push(`<button type="button" class="mg-filter-tag" data-room-filter="__all__">${esc(rm ? ctx.shortRoomLabel(rm) : state.roomFilter)}<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg></button>`);
    }
    if (statusFilter !== '__all__') {
      const sLbl = { on: '运行中', off: '已关闭', issue: '故障 / 锁定' }[statusFilter] || statusFilter;
      activeTags.push(`<button type="button" class="mg-filter-tag" data-status-filter="__all__">${esc(sLbl)}<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg></button>`);
    }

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
        <div class="mg-filter-wrap">
          <button type="button" class="mg-filter-btn ${state.assetFilterOpen || activeCount > 0 ? 'is-on' : ''}" data-asset-filter-toggle aria-expanded="${Boolean(state.assetFilterOpen)}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M7 12h10M10 18h4"/></svg>
            <span>筛选</span>
            ${activeCount > 0 ? `<em class="mg-filter-cnt">${activeCount}</em>` : ''}
          </button>
          ${state.assetFilterOpen ? `
            <div class="glass-popover-menu mg-filter-pop" role="dialog" aria-label="筛选设备">
              <div class="mg-fp-group">
                <span class="mg-fp-lbl">设备类型</span>
                <div class="mg-fp-pills">
                  ${TYPE_GROUPS.map(([k, lbl]) =>
                    `<button type="button" class="mg-mini-pill ${typeFilter === k ? 'is-on' : ''}" data-type-filter="${esc(k)}">${esc(lbl)}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="mg-fp-group">
                <span class="mg-fp-lbl">房间位置</span>
                <div class="mg-fp-pills">
                  <button type="button" class="mg-mini-pill ${state.roomFilter === '__all__' ? 'is-on' : ''}" data-room-filter="__all__">全部</button>
                  ${rooms.map(r =>
                    `<button type="button" class="mg-mini-pill ${state.roomFilter === r.id ? 'is-on' : ''}" data-room-filter="${esc(r.id)}">${esc(ctx.shortRoomLabel(r))}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="mg-fp-group">
                <span class="mg-fp-lbl">运行状态</span>
                <div class="mg-fp-pills">
                  ${[['__all__', '全部'], ['on', '运行中'], ['off', '已关闭'], ['issue', '故障 / 锁定']].map(([k, lbl]) =>
                    `<button type="button" class="mg-mini-pill ${statusFilter === k ? 'is-on' : ''}" data-status-filter="${k}">${lbl}</button>`
                  ).join('')}
                </div>
              </div>
              ${activeCount > 0 ? `<div class="mg-fp-foot"><button type="button" class="mg-text-btn" data-reset-asset-filters>重置筛选</button></div>` : ''}
            </div>` : ''}
        </div>
      </div>

      ${!state.assetFilterOpen && activeTags.length ? `
        <div class="mg-active-filters">
          ${activeTags.join('')}
          <button type="button" class="mg-text-btn" data-reset-asset-filters>清除</button>
        </div>` : ''}

      <div class="mg-asset-grid">
        ${filtered.length ? filtered.map(it => {
          const rm = ctx.roomOfPlanItem(it);
          const tspec = types[it.type] || {};
          const devOvs = ctx.getSnapshot()?.device_overrides || {};
          const ov = devOvs[it.id];
          const isPinned = ov?.kind === 'pinned';
          const fault = it.sim_fault || 'ok';
          const isReadonly = Boolean(tspec.readonly || it.type === 'sensor');
          const isNonSpatial = Boolean(tspec.non_spatial);
          const isOn = isReadonly
            ? Boolean(it.leak || it.smoke_alarm || it.open || it.in_bed || (it.type === 'phone_tracker' && Number(it.distance_m ?? 20) <= 80))
            : Boolean(it.power ?? (it.position != null ? it.position > 0 : it.running));
          const membersList = ctx.getSnapshot()?.members || [];
          const ownerObj = it.owner_member ? membersList.find(mb => mb.id === it.owner_member) : null;
          const placeBadge = isNonSpatial ? (ownerObj ? ownerObj.name : '随身') : (rm ? ctx.shortRoomLabel(rm) : '公共区');
          const isEditing = state.editingId === it.id;
          const isHist = state.expandedHistoryId === it.id;
          const isDelConf = state.confirmDeleteId === it.id;
          const expanded = isEditing || isHist || isDelConf;
          const evs = state.historyCache.get(it.id);
          const statusText = fault === 'offline'
            ? '模拟离线'
            : fault === 'timeout'
              ? '模拟超时'
              : isPinned
                ? '已锁定'
                : (ctx.shortStateText(it) || '在线');

          return `
            <article class="mg-asset-card ${expanded ? 'is-expanded' : ''} ${fault !== 'ok' ? 'is-fault' : ''}">
              <div class="mg-asset-top">
                <div class="mg-asset-icon ${isOn && fault === 'ok' ? 'is-on' : ''} ${fault !== 'ok' ? 'is-fault' : ''}">${deviceIcon(it.type)}</div>
                <div class="mg-asset-info">
                  <div class="mg-asset-name-row">
                    <strong>${esc(it.name)}</strong>
                    <span class="mg-badge muted">${esc(placeBadge)}</span>
                  </div>
                  <div class="mg-asset-sub">${esc(statusText)}</div>
                </div>
              </div>
              <div class="mg-asset-acts">
                ${isNonSpatial ? '' : `<button type="button" class="mg-act-btn" data-locate-dev="${esc(it.id)}">定位</button>`}
                <button type="button" class="mg-act-btn ${isHist ? 'is-on' : ''}" data-hist-dev="${esc(it.id)}">记录</button>
                <button type="button" class="mg-act-btn ${isEditing ? 'is-on' : ''}" data-edit-dev="${esc(it.id)}">设置</button>
                <button type="button" class="mg-act-btn danger" data-del-dev="${esc(it.id)}">移除</button>
              </div>
              ${isEditing ? `
                <div class="mg-sub-drawer mg-settings-drawer">
                  <div class="mg-edit-row">
                    <input type="text" class="mg-input" id="mgEditName-${esc(it.id)}" value="${esc(it.name)}" placeholder="设备名称">
                    <button type="button" class="mg-pill-btn primary" data-save-edit="${esc(it.id)}">保存名称</button>
                  </div>
                  ${isNonSpatial ? '' : `
                  <div class="mg-setting-row">
                    <span class="mg-setting-lbl">所属房间</span>
                    <div class="mg-inline-pills">
                      ${rooms.map(r =>
                        `<button type="button" class="mg-mini-pill ${(rm?.id === r.id) ? 'is-on' : ''}" data-edit-room-pick="${esc(it.id)}" data-rid="${esc(r.id)}">${esc(ctx.shortRoomLabel(r))}</button>`
                      ).join('')}
                    </div>
                  </div>`}
                  ${renderDeviceCapabilities(it, tspec, rm)}
                  <div class="mg-setting-section">
                    ${tspec.caps && 'power' in tspec.caps ? `
                    <div class="mg-setting-row">
                      <span class="mg-setting-lbl">通电恢复行为</span>
                      <div class="mg-inline-pills">
                        ${[['off', '保持关闭'], ['restore', '恢复断电前'], ['on', '通电即开']].map(([pk, pl]) =>
                          `<button type="button" class="mg-mini-pill ${(it.power_on_behavior || 'restore') === pk ? 'is-on' : ''}" data-edit-pob="${esc(it.id)}" data-pob="${pk}">${pl}</button>`
                        ).join('')}
                      </div>
                    </div>` : ''}
                    <div class="mg-setting-row">
                      <span class="mg-setting-lbl">故障模拟</span>
                      <div class="mg-inline-pills">
                        ${[['ok', '正常在线'], ['timeout', '响应超时'], ['offline', '设备离线']].map(([fk, fl]) =>
                          `<button type="button" class="mg-mini-pill ${fault === fk ? 'is-on' : ''}" data-edit-fault="${esc(it.id)}" data-fault="${fk}">${fl}</button>`
                        ).join('')}
                      </div>
                    </div>
                    ${!isReadonly ? `
                    <div class="mg-setting-row">
                      <span class="mg-setting-lbl">手动锁定保护</span>
                      <button type="button" role="switch" class="ui-switch" aria-checked="${isPinned}" data-edit-pin="${esc(it.id)}" data-pin="${isPinned ? 0 : 1}" aria-label="手动锁定保护"></button>
                    </div>` : ''}
                  </div>
                  <div class="mg-setting-foot">
                    <span class="mg-mono">${esc(tspec.matter || it.type)}</span>
                    ${Array.isArray(tspec.clusters) && tspec.clusters.length ? `
                      <div class="mg-cluster-chips">
                        ${tspec.clusters.map(cl => `<span class="mg-cluster-chip">${esc(cl.id)} ${esc(cl.name)}</span>`).join('')}
                      </div>` : ''}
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
            </article>`;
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
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><path d="M14 14h3v3h-3zM19 14h2v2h-2zM14 19h2v2h-2zM18 18h3v3h-3z"/></svg>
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

      <section class="mg-card">
        <div class="mg-card-head">
          <h4>附近可添加设备</h4>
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

  return { renderAssetsTab, renderPairTab };
}
