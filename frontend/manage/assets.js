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

export function createAssetsView({ ctx, state, esc, getItems, getRooms, NEARBY_DEVICES, renderCustomTypesBody, renderTemplateTrigger }) {
  const PRESET_CATS = [
    ['all', '全部'],
    ['lighting', '照明'],
    ['climate', '气候'],
    ['security', '安防'],
    ['appliance', '家电'],
    ['sensor', '传感'],
    ['custom', '自定义'],
  ];
  function presetCategory(code) {
    if (code === 'lamp') return 'lighting';
    if (['ac', 'dehumidifier', 'purifier', 'floor_heat', 'humidifier', 'fan'].includes(code)) return 'climate';
    if (['camera', 'lock'].includes(code)) return 'security';
    if (['outlet', 'speaker', 'vacuum'].includes(code)) return 'appliance';
    return 'sensor';
  }
  function renderSparkline(events, item = null) {
    const numKeys = [
      ['level', '%', '亮度'],
      ['target', '°C', '目标温度'],
      ['position', '%', '开合度'],
      ['heat_temp', '°C', '地暖温度'],
      ['target_rh', '%', '目标湿度'],
      ['volume', '%', '音量'],
      ['fan_level', '档', '风速'],
      ['fan_speed', '档', '风速'],
      ['temperature', '°C', '温度'],
      ['humidity', '%', '湿度'],
      ['co2_ppm', 'ppm', 'CO₂'],
      ['pm25', 'μg/m³', 'PM2.5'],
      ['lux', 'lx', '照度'],
      ['distance_m', 'm', '距家距离'],
    ];
    const boolKeys = [
      ['power', '电源'],
      ['occupied', '有人'],
      ['open', '开闭'],
      ['locked', '门锁'],
    ];
    const chronological = [...(events || [])].reverse();
    const lastEv = (events || [])[0];
    const lastTime = lastEv?.time || '';

    let seriesLabel = '';
    let unit = '';
    let isBool = false;
    let pts = [];

    for (const [k, u, lbl] of numKeys) {
      const found = [];
      for (const ev of chronological) {
        if (ev.state && typeof ev.state[k] === 'number' && Number.isFinite(ev.state[k])) {
          found.push({ v: ev.state[k], t: ev.time || '' });
        }
      }
      if (found.length) {
        pts = found;
        unit = u;
        seriesLabel = lbl;
        break;
      }
    }
    if (!pts.length) {
      for (const [k, lbl] of boolKeys) {
        const found = [];
        for (const ev of chronological) {
          if (ev.state && typeof ev.state[k] === 'boolean') {
            found.push({ v: ev.state[k] ? 1 : 0, t: ev.time || '' });
          }
        }
        if (found.length) {
          pts = found;
          seriesLabel = lbl;
          isBool = true;
          break;
        }
      }
    }
    // Synthesize baseline if only 1 state sample exists so the history curve still renders cleanly.
    if (pts.length === 1) {
      pts = [{ v: pts[0].v, t: pts[0].t }, { v: pts[0].v, t: pts[0].t }];
    }

    if (!pts.length && !lastTime) return '';
    if (!pts.length) {
      return `
        <div class="mg-spark-wrap is-meta-only">
          <span class="mg-spark-meta">最近更新 ${esc(lastTime)}</span>
        </div>`;
    }

    const STEP = 44, H = 64, padX = 12, padY = 10;
    const W = Math.max(132, padX * 2 + (pts.length - 1) * STEP);
    const vals = pts.map(p => p.v);
    const minV = isBool ? 0 : Math.min(...vals);
    const maxV = isBool ? 1 : Math.max(...vals);
    const span = maxV === minV ? 1 : (maxV - minV);
    const coords = pts.map((p, i) => {
      const x = padX + i * STEP;
      const y = H - padY - ((p.v - minV) / span) * (H - padY * 2);
      return [x, y];
    });

    let lineD = '';
    if (isBool) {
      coords.forEach(([x, y], i) => {
        if (i === 0) lineD = `M${x.toFixed(1)},${y.toFixed(1)}`;
        else lineD += ` H${x.toFixed(1)} V${y.toFixed(1)}`;
      });
    } else {
      lineD = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    }
    const lastPt = coords[coords.length - 1];
    const firstPt = coords[0];
    const areaD = `${lineD} L${lastPt[0].toFixed(1)},${(H - padY).toFixed(1)} L${firstPt[0].toFixed(1)},${(H - padY).toFixed(1)} Z`;
    const fmt = (v) => (isBool ? (v ? '开' : '关') : `${Math.round(v * 10) / 10}${unit}`);
    const rangeText = isBool
      ? `${seriesLabel}状态阶跃`
      : `<strong>${esc(seriesLabel)}</strong> <em>${esc(fmt(Math.min(...vals)))} – ${esc(fmt(Math.max(...vals)))}</em>`;
    const circles = pts.map((p, i) => {
      const [x, y] = coords[i];
      const isLast = i === pts.length - 1;
      const tip = `${p.t ? p.t + ' ' : ''}${fmt(p.v)}`;
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${isLast ? 4 : 3}" class="mg-spark-circ${isLast ? ' is-last' : ''}"><title>${esc(tip)}</title></circle>`;
    }).join('');

    return `
      <div class="mg-spark-wrap">
        <div class="mg-spark-head">
          <span class="mg-spark-label">${rangeText}</span>
          <span class="mg-spark-meta">最近更新 ${esc(lastTime || pts[pts.length - 1].t)}</span>
        </div>
        <div class="mg-spark-stage">
          <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="mg-spark" aria-hidden="true">
            <line x1="0" y1="${padY}" x2="${W}" y2="${padY}" class="mg-spark-grid"/>
            <line x1="0" y1="${H - padY}" x2="${W}" y2="${H - padY}" class="mg-spark-grid"/>
            <path d="${areaD}" class="mg-spark-area"/>
            <path d="${lineD}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            ${circles}
          </svg>
        </div>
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
    const spec = (ctx.getTypes() || {})[it.type];
    if (!spec) return false;
    const cat = spec.category || '';
    const roles = Array.isArray(spec.automation_roles) ? spec.automation_roles : [];
    if (groupKey === 'sensor') return Boolean(spec.readonly || cat === 'sensor');
    if (groupKey === 'lighting') return cat === 'lighting' || roles.includes('lighting');
    if (groupKey === 'hvac') return cat === 'hvac' || roles.includes('hvac') || roles.includes('floor_heat');
    if (groupKey === 'air') return cat === 'air' || roles.some(r => ['air_purifier', 'dehumidifier', 'humidifier'].includes(r));
    if (groupKey === 'shade') return cat === 'shade' || roles.includes('shade');
    if (groupKey === 'security') return cat === 'security' || roles.includes('security_lock');
    if (groupKey === 'power') return ['power', 'appliance', 'media'].includes(cat) || roles.some(r => ['power_outlet', 'media', 'cleaning'].includes(r));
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
        </div>
      </div>

      ${state.showBatchDrawer ? `
        <section class="mg-card">
          <div class="mg-card-head">
            <h4>清单导入与导出</h4>
            <div class="mg-head-links">
              <button type="button" class="mg-text-btn" data-dl-tpl="csv">下载模板</button>
              <button type="button" class="mg-link-btn" data-export-fmt="csv">导出表格</button>
              <button type="button" class="mg-link-btn" data-export-fmt="json">导出完整清单</button>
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
                      ${renderSparkline(evs, it)}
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
  // Tab 2: 添加设备（预设出厂规格 / 自定义类型）
  // ---------------------------------------------------------------------------
  function renderPairTab() {
    const rooms = getRooms();
    const mode = state.pairMode === 'custom' ? 'custom' : 'presets';
    const cat = state.pairCat || 'all';
    const allTypes = ctx.getTypes ? (ctx.getTypes() || {}) : {};
    const customEntries = Object.entries(allTypes)
      .filter(([, spec]) => spec && spec.custom)
      .map(([code, spec]) => ({
        code,
        name: spec.name || code,
        cat: 'custom',
        isCustom: true,
        color: spec.color || null,
      }));
    const presetEntries = NEARBY_DEVICES.map(d => ({
      ...d,
      cat: presetCategory(d.code),
      isCustom: false,
    }));
    const merged = [...presetEntries, ...customEntries].filter(d => cat === 'all' || d.cat === cat);

    const CURVE_LABELS = [
      ['constant', '恒定'],
      ['linear', '线性'],
      ['delta_temp', '温差'],
      ['duty_cycle', '间歇'],
    ];

    const renderExpandedFactoryDrawer = (d) => {
      const spec = allTypes[d.code] || {};
      const ps = state.presetSpec || {};
      const ep = ps.energy_profile || { supply: 'mains', rated_w: 10, idle_w: 0.3, battery_wh: 20, curve_mode: 'constant', low_power_mode: { enabled: false, factor: 0.5 } };
      const isSensor = Boolean(spec.readonly || spec.device_kind === 'sensor');
      const isNonSpatial = Boolean(spec.non_spatial);
      const isLight = spec.category === 'lighting' || d.code === 'lamp';
      const activeRoom = state.presetDraftRoom || rooms[0]?.id || '';
      const ecoPct = Math.round(Number(ep.low_power_mode?.factor ?? 0.5) * 100);

      const rangeCaps = Object.entries(ps.ranges || {});
      const enumCaps = Object.entries(ps.enums || {});
      const readCaps = Object.entries(spec.read_caps || {}).filter(([rk]) => rk !== 'online');

      const roSummary = readCaps.map(([k, dom]) => {
        const rm = spec.read_meta?.[k] || {};
        const txt = Array.isArray(dom)
          ? (typeof dom[0] === 'number' ? `${dom[0]}–${dom[1]}${rm.unit || ''}` : typeof dom[0] === 'boolean' ? '是/否' : dom.join('/'))
          : '';
        return txt ? `${rm.label || k} ${txt}` : '';
      }).filter(Boolean);

      return `
        <div class="mg-sub-drawer mg-spec-drawer">
          <div class="mg-spec-band">
            <div class="mg-kv-row">
              <span class="mg-kv-lbl">名称</span>
              <div class="mg-kv-val">
                <input id="mgPresetName" class="mg-input mg-kv-input" value="${esc(state.presetDraftName || d.name)}" placeholder="设备名称">
              </div>
            </div>
            ${!isNonSpatial ? `
              <div class="mg-kv-row">
                <span class="mg-kv-lbl">所属房间</span>
                <div class="mg-kv-val mg-chip-row">
                  ${rooms.map(r => `<button type="button" class="mg-mini-pill ${activeRoom === r.id ? 'is-on' : ''}" data-preset-room="${esc(r.id)}">${esc(ctx.shortRoomLabel(r))}</button>`).join('')}
                </div>
              </div>` : ''}
            <div class="mg-kv-row">
              <span class="mg-kv-lbl">断电恢复</span>
              <div class="mg-kv-val mg-chip-row">
                ${[['off', '保持关'], ['restore', '恢复原状'], ['on', '通电开']].map(([k, lbl]) =>
                  `<button type="button" class="mg-mini-pill ${ps.power_on_behavior === k ? 'is-on' : ''}" data-ps-pob="${k}">${lbl}</button>`
                ).join('')}
              </div>
            </div>
          </div>

          <div class="mg-spec-band">
            <div class="mg-spec-band-title">硬件与能耗</div>
            <div class="mg-kv-row">
              <span class="mg-kv-lbl">供电方式</span>
              <div class="mg-kv-val mg-kv-inline">
                <div class="mg-chip-row">
                  <button type="button" class="mg-mini-pill ${ep.supply === 'mains' ? 'is-on' : ''}" data-ps-supply="mains">插电</button>
                  <button type="button" class="mg-mini-pill ${ep.supply === 'battery' ? 'is-on' : ''}" data-ps-supply="battery">电池</button>
                </div>
                ${ep.supply === 'battery' ? `
                  <label class="mg-num-inline">
                    <span>电池容量</span>
                    <input class="mg-input" type="number" min="0.5" max="2000" step="0.5" data-ps-ep="battery_wh" value="${esc(ep.battery_wh ?? 20)}">
                    <em>Wh</em>
                  </label>` : ''}
              </div>
            </div>
            <div class="mg-kv-row">
              <span class="mg-kv-lbl">功率规格</span>
              <div class="mg-kv-val mg-kv-inline">
                <label class="mg-num-inline">
                  <span>额定</span>
                  <input class="mg-input" type="number" min="0" max="10000" step="0.5" data-ps-ep="rated_w" value="${esc(ep.rated_w)}">
                  <em>W</em>
                </label>
                <label class="mg-num-inline">
                  <span>待机</span>
                  <input class="mg-input" type="number" min="0" max="500" step="0.1" data-ps-ep="idle_w" value="${esc(ep.idle_w)}">
                  <em>W</em>
                </label>
              </div>
            </div>
            <div class="mg-kv-row">
              <span class="mg-kv-lbl">功耗曲线</span>
              <div class="mg-kv-val mg-chip-row">
                ${CURVE_LABELS.map(([k, lbl]) =>
                  `<button type="button" class="mg-mini-pill ${ep.curve_mode === k ? 'is-on' : ''}" data-ps-curve="${k}">${lbl}</button>`
                ).join('')}
              </div>
            </div>
            ${isLight && ep.supply !== 'battery' ? `
              <div class="mg-kv-row">
                <span class="mg-kv-lbl">照度增益</span>
                <div class="mg-kv-val mg-kv-inline">
                  <label class="mg-num-inline">
                    <input class="mg-input" type="number" min="0" max="800" step="10" data-ps-lumens value="${esc(ps.lumens_gain ?? 220)}">
                    <em>lx</em>
                  </label>
                </div>
              </div>` : ''}
            ${!isSensor ? `
              <div class="mg-kv-row">
                <span class="mg-kv-lbl">低能耗模式</span>
                <div class="mg-kv-val mg-kv-eco">
                  <input type="checkbox" class="mg-switch" data-ps-lpm-en ${ep.low_power_mode?.enabled ? 'checked' : ''} aria-label="支持低能耗模式">
                  ${ep.low_power_mode?.enabled ? `
                    <div class="ct-lpm-row mg-kv-lpm">
                      <span>节能倍率</span>
                      <input type="range" min="10" max="90" step="5" data-ps-lpm-factor value="${ecoPct}">
                      <strong class="ct-mono">${ecoPct}%</strong>
                    </div>` : ''}
                </div>
              </div>` : ''}
          </div>

          ${(rangeCaps.length || enumCaps.length || roSummary.length) ? `
            <div class="mg-spec-band">
              <div class="mg-spec-band-title">出厂支持规格</div>
              ${rangeCaps.map(([k, cfg]) => `
                <div class="mg-kv-row">
                  <span class="mg-kv-lbl">${esc(cfg.label)}范围</span>
                  <div class="mg-kv-val mg-spec-range-row">
                    <input class="mg-input" type="number" step="${esc(cfg.step || 1)}" data-ps-rmin="${esc(k)}" value="${esc(cfg.min)}" aria-label="最小值">
                    <span class="mg-spec-dash">–</span>
                    <input class="mg-input" type="number" step="${esc(cfg.step || 1)}" data-ps-rmax="${esc(k)}" value="${esc(cfg.max)}" aria-label="最大值">
                    ${cfg.unit ? `<em class="mg-kv-unit">${esc(cfg.unit)}</em>` : ''}
                  </div>
                </div>`).join('')}
              ${enumCaps.map(([k, cfg]) => `
                <div class="mg-kv-row">
                  <span class="mg-kv-lbl">支持${esc(cfg.label)}</span>
                  <div class="mg-kv-val mg-chip-row">
                    ${cfg.all.map(opt =>
                      `<button type="button" class="mg-mini-pill ${cfg.selected.includes(opt) ? 'is-on' : ''}" data-ps-enum="${esc(k)}" data-ps-opt="${esc(opt)}">${esc(opt)}</button>`
                    ).join('')}
                  </div>
                </div>`).join('')}
              ${roSummary.length ? `
                <div class="mg-kv-row">
                  <span class="mg-kv-lbl">传感量程</span>
                  <div class="mg-kv-val mg-spec-ro">${roSummary.map(s => `<span>${esc(s)}</span>`).join('')}</div>
                </div>` : ''}
            </div>` : ''}

          <div class="mg-preset-acts">
            <div class="mg-preset-acts-left">
              <button type="button" class="mg-pill-btn primary" data-preset-add="${esc(d.code)}">直接添加</button>
              ${!isNonSpatial ? `<button type="button" class="mg-act-btn" data-preset-place="${esc(d.code)}">空间中选位</button>` : ''}
            </div>
            <button type="button" class="mg-act-btn" data-preset-customize="${esc(d.code)}">另存为自定义类型</button>
          </div>
        </div>`;
    };

    return `
      <div class="mg-head">
        <div class="mg-pair-head-left">
          <h3>添加设备</h3>
          <div class="mg-pair-seg" role="tablist" aria-label="添加方式">
            <button type="button" role="tab" aria-selected="${mode === 'presets'}" data-pair-mode="presets">预设</button>
            <button type="button" role="tab" aria-selected="${mode === 'custom'}" data-pair-mode="custom">自定义类型</button>
          </div>
        </div>
        <div class="mg-head-links">
          ${mode === 'custom' ? `${renderTemplateTrigger ? renderTemplateTrigger() : ''}<button type="button" class="mg-pill-btn primary" data-ct-save>保存类型</button>` : ''}
        </div>
      </div>

      ${mode === 'custom' && renderCustomTypesBody ? renderCustomTypesBody() : `
        <div class="mg-pair-cats" role="tablist" aria-label="设备分类">
          ${PRESET_CATS.map(([k, lbl]) => {
            if (k === 'custom' && !customEntries.length) return '';
            return `<button type="button" class="mg-mini-pill ${cat === k ? 'is-on' : ''}" data-pair-cat="${k}">${lbl}</button>`;
          }).join('')}
        </div>

        <div class="mg-preset-grid">
          ${merged.length ? merged.map(d => {
            const isExp = state.expandedPresetCode === d.code;
            if (!isExp) {
              return `
                <button type="button" class="mg-preset-tile" data-preset-toggle="${esc(d.code)}">
                  <span class="mg-asset-icon" ${d.color ? `style="color:${esc(d.color)}"` : ''}>${deviceIcon(d.code)}</span>
                  <strong class="mg-preset-name">${esc(d.name)}</strong>
                </button>`;
            }
            return `
              <article class="mg-preset-tile is-expanded">
                <div class="mg-preset-exp-head">
                  <div class="mg-preset-exp-title">
                    <span class="mg-asset-icon" ${d.color ? `style="color:${esc(d.color)}"` : ''}>${deviceIcon(d.code)}</span>
                    <strong>${esc(d.name)}</strong>
                  </div>
                  <button type="button" class="mg-act-btn" data-preset-toggle="${esc(d.code)}">收起</button>
                </div>
                ${renderExpandedFactoryDrawer(d)}
              </article>`;
          }).join('') : '<div class="mg-empty">暂无设备</div>'}
        </div>
      `}`;
  }

  return { renderAssetsTab, renderPairTab };
}
