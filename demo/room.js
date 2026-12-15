'use strict';
(() => {
  const el = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const clone = v => JSON.parse(JSON.stringify(v));
  const viewport = el('viewport');
  const api = window.homeAPI;

  const SHORT_ROOM = {
    living: '客厅', dining: '餐厅', kitchen: '厨房', hall: '走廊', entry: '玄关',
    bed: '主卧', bed2: '次卧', bed3: '书房', bed4: '客房', bath: '主卫', bath2: '次卫',
    master: '主卧', elder: '次卧', study: '书房'
  };
  const categories = {
    sofa: '#5a8096', table: '#c88e58', storage: '#788f73', television: '#4e596a',
    oven: '#675a86', fireplace: '#a85d51', bed: '#8b789d', chair: '#a37958',
    sink: '#69958e', bathtub: '#719d9b', toilet: '#8da5ae', dishwasher: '#676d76'
  };

  const ICONS = {
    bulb: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a6.5 6.5 0 0 0-4.2 11.45c.75.64 1.2 1.54 1.2 2.55h6c0-1.01.45-1.91 1.2-2.55A6.5 6.5 0 0 0 12 2zm-2.5 16h5v1.3a2.5 2.5 0 0 1-5 0V18z"/></svg>`,
    snow: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v20M4.93 7l14.14 10M4.93 17L19.07 7M9.5 4.2L12 6.6l2.5-2.4M9.5 19.8L12 17.4l2.5 2.4M3.8 10.2l3.1-.5-1.1-2.9M18.2 17.2l-1.1-2.9 3.1-.5M3.8 13.8l3.1.5-1.1 2.9M18.2 6.8l-1.1 2.9 3.1.5"/></svg>`,
    flame: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12.4 2.3c.5 3.2-1.8 4.9-2.8 7.1-.7 1.5-.2 3.2 1.2 3.9-.3-1.4.5-2.6 1.7-3.4 2.1 2.1 3.5 4.6 3.5 7.1a5 5 0 0 1-10 0c0-3.3 2-6.1 4.1-8.4.9-1 1.8-3.2 2.3-6.3z"/></svg>`,
    droplet: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.7l5.66 5.66a8 8 0 1 1-11.32 0z"/></svg>`,
    wind: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.6 4.6A2 2 0 1 1 11 8H2m10.6 11.4A2 2 0 1 0 14 16H2m15.7-8.3A2.5 2.5 0 1 1 19.5 12H2"/></svg>`,
    curtain: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h18M5 4v16M10 4c0 6-2 10-5 12M19 4v16M14 4c0 6 2 10 5 12"/></svg>`,
    camera: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`,
    power: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 2v10M18.4 6.6a9 9 0 1 1-12.8 0"/></svg>`,
    sun: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`,
    lock: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`,
    fan: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="2.2"/><path d="M12 10c0-4 3.5-6 5-3s-1 5-5 3zm2 2c4 0 6 3.5 3 5s-5-1-3-5zm-2 2c0 4-3.5 6-5 3s1-5 5-3zm-2-2c-4 0-6-3.5-3-5s5 1 3 5z"/></svg>`,
    outlet: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 9v4M15 9v4M12 15.5v1.5"/></svg>`,
    speaker: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="6" y="3" width="12" height="18" rx="3"/><circle cx="12" cy="14" r="3"/><circle cx="12" cy="7.5" r="1"/></svg>`,
    check: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>`
  };

  // Custom Floating Glass Popover Menu
  let activePopover = null;
  let activeTrigger = null;
  let memberDockOpen = false;
  let lastHeroSig = '';

  function setMemberDockOpen(open) {
    memberDockOpen = Boolean(open);
    const dock = el('userHeroDock');
    const btn = el('activeUserBtn');
    if (dock) dock.classList.toggle('is-open', memberDockOpen);
    if (btn) btn.setAttribute('aria-expanded', String(memberDockOpen));
  }

  function closeMenu() {
    if (activePopover) { activePopover.remove(); activePopover = null; }
    if (activeTrigger) { activeTrigger.setAttribute('aria-expanded', 'false'); activeTrigger = null; }
  }

  function openMenu(triggerEl, items) {
    if (activeTrigger === triggerEl) { closeMenu(); return; }
    closeMenu();
    const host = triggerEl.closest('dialog') || document.body;
    const menu = document.createElement('div');
    menu.className = 'glass-popover-menu';
    menu.setAttribute('role', 'listbox');

    for (const opt of items) {
      if (opt.sep) {
        const s = document.createElement('div');
        s.className = 'popover-sep';
        menu.append(s);
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'popover-item' + (opt.checked ? ' is-active' : '');
      const avHtml = opt.avatar
        ? `<img class="popover-avatar" src="${esc(opt.avatar)}" alt="" loading="lazy">`
        : '';
      b.innerHTML = `<span class="popover-check" aria-hidden="true">${ICONS.check}</span>${avHtml}<span>${esc(opt.label)}</span>`;
      b.onclick = e => {
        e.stopPropagation();
        closeMenu();
        opt.onPick?.();
      };
      menu.append(b);
    }

    host.append(menu);
    activePopover = menu;
    activeTrigger = triggerEl;
    triggerEl.setAttribute('aria-expanded', 'true');

    const r = triggerEl.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    let left = optAlignRight(triggerEl) ? r.right - m.width : r.left;
    left = Math.max(12, Math.min(left, window.innerWidth - m.width - 12));
    let top = r.bottom + 6;
    if (top + m.height > window.innerHeight - 12 && r.top - m.height - 6 > 12) top = r.top - m.height - 6;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function optAlignRight(btn) { return btn.id === 'moreMenuBtn'; }

  document.addEventListener('pointerdown', e => {
    if (activePopover && !activePopover.contains(e.target) && !activeTrigger?.contains(e.target)) closeMenu();
    const dock = el('userHeroDock');
    if (memberDockOpen && dock && !dock.contains(e.target)) setMemberDockOpen(false);
  });
  window.addEventListener('resize', closeMenu);

  let toastTimer = 0;
  function showToast(msg, bad = false) {
    const node = el('stageToast');
    if (!node || !msg) return;
    node.textContent = msg;
    node.classList.toggle('is-bad', Boolean(bad));
    if (!node.hidden) {
      node.style.animation = 'none';
      void node.offsetWidth;
      node.style.animation = '';
    }
    node.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.hidden = true; }, 2400);
  }

  function syncSlidingPills(scope = document) {
    const bars = [...scope.querySelectorAll('.view-switch, .scene-bar, .seg-bar, .swatch-bar')];
    const items = bars.map(bar => {
      const active = bar.querySelector('button[aria-pressed="true"]');
      let thumb = bar.querySelector(':scope > .seg-pill-thumb');
      const firstMount = Boolean(active && !thumb);
      if (firstMount) {
        thumb = document.createElement('span');
        thumb.className = 'seg-pill-thumb';
        thumb.setAttribute('aria-hidden', 'true');
        thumb.style.transition = 'none';
        bar.prepend(thumb);
      }
      return { bar, active, thumb, firstMount };
    });
    const rects = items.map(({ active }) => (
      active && active.offsetWidth
        ? { w: active.offsetWidth, h: active.offsetHeight, x: active.offsetLeft, y: active.offsetTop }
        : null
    ));
    const newlyMounted = [];
    items.forEach(({ bar, thumb, firstMount }, i) => {
      const r = rects[i];
      if (!r) {
        if (thumb) thumb.style.opacity = '0';
        return;
      }
      bar.classList.add('has-pill-thumb');
      thumb.style.opacity = '1';
      thumb.style.height = `${r.h}px`;
      thumb.style.width = `${r.w}px`;
      thumb.style.transform = `translate3d(${r.x}px, ${r.y}px, 0)`;
      if (firstMount) newlyMounted.push(thumb);
    });
    if (newlyMounted.length) {
      requestAnimationFrame(() => newlyMounted.forEach(t => { if (t) t.style.transition = ''; }));
    }
  }

  try {
    const { THREE: T, SCAN_HOME: source, LED_BULB_ASSET: bulbAsset } = window;
    const renderer = new T.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance'
    });
    const baseDPR = Math.min(window.devicePixelRatio || 1, 1.5);
    let currentDPR = baseDPR;
    renderer.setPixelRatio(baseDPR);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.toneMapping = T.ACESFilmicToneMapping;

    const canvas = renderer.domElement;
    canvas.tabIndex = 0;

    const scene = new T.Scene();
    const scanHome = new T.Group(), thresholds = new T.Group(), scanObjects = new T.Group();
    scanHome.add(thresholds, scanObjects);
    const customHome = new T.Group();
    customHome.visible = false;
    const deviceNodesGroup = new T.Group();
    scene.add(scanHome, customHome, deviceNodesGroup);

    // Studio PMREM & PBR LED Bulb
    const decode = (s, K) => new K(Uint8Array.from(atob(s), ch => ch.charCodeAt(0)).buffer);
    const bPos = new T.BufferAttribute(decode(bulbAsset.position, Float32Array), 3);
    const bNorm = new T.BufferAttribute(decode(bulbAsset.normal, Float32Array), 3);
    const bUv = new T.BufferAttribute(decode(bulbAsset.uv, Float32Array), 2);
    const bTris = decode(bulbAsset.index, Uint16Array), bGroups = [[], []];
    for (let i = 0; i < bTris.length; i += 3) {
      const y = (bPos.getY(bTris[i]) + bPos.getY(bTris[i + 1]) + bPos.getY(bTris[i + 2])) / 3;
      bGroups[y > 0.047 ? 1 : 0].push(bTris[i], bTris[i + 1], bTris[i + 2]);
    }
    const bulbParts = bGroups.map(idx => new T.BufferGeometry()
      .setAttribute('position', bPos).setAttribute('normal', bNorm).setAttribute('uv', bUv).setIndex(idx));
    const bulbTextures = bulbAsset.textures.map((uri, i) => {
      const tex = new T.TextureLoader().load(uri, () => repaint());
      tex.flipY = false;
      tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
      if (i === 1) tex.colorSpace = T.SRGBColorSpace;
      return tex;
    });

    const studio = new T.Scene();
    studio.background = new T.Color('#353c46');
    const addLightPanel = (w, h, x, y, z, intensity, tint) => {
      const m = new T.Mesh(
        new T.PlaneGeometry(w, h),
        new T.MeshBasicMaterial({ color: new T.Color(tint).multiplyScalar(intensity), side: T.DoubleSide, toneMapped: false })
      );
      m.position.set(x, y, z); m.lookAt(0, 0, 0); studio.add(m);
    };
    addLightPanel(4, 2, -3, 2, 2, 3.1, '#f2f3ff');
    addLightPanel(1, 4, 3, 1, -2, 4.0, '#fff1de');
    addLightPanel(2, 2, 0, -3, -2, 1.4, '#eff5ff');
    const pmrem = new T.PMREMGenerator(renderer);
    const reflections = pmrem.fromScene(studio, 0.06, 0.1, 30);
    pmrem.dispose();
    studio.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });

    const makeBulbMetalMat = () => new T.MeshStandardMaterial({
      map: bulbTextures[1], normalMap: bulbTextures[0], roughnessMap: bulbTextures[2], metalnessMap: bulbTextures[2],
      roughness: 1, metalness: 1, envMap: reflections.texture, envMapIntensity: 0.92, side: T.DoubleSide
    });
    const sharedBulbMetal = makeBulbMetalMat();

    const badgeCache = new Map();
    function resolveBadgeStyle(it) {
      const type = it?.type || '';
      const mode = it?.mode || '';
      const isCam = type === 'camera' || type === 'cam';
      const isOn = isCam ? Boolean(it?.power && mode !== '隐私遮蔽') : Boolean(it?.power);
      let iconKey = 'power';
      let accent = '#38bdf8';
      if (type === 'lamp' || type === 'switch') {
        iconKey = 'bulb'; accent = '#f59e0b';
      } else if (type === 'ac') {
        if (mode === '制热') { iconKey = 'flame'; accent = '#f97316'; }
        else if (mode === '除湿') { iconKey = 'droplet'; accent = '#14b8a6'; }
        else if (mode === '送风') { iconKey = 'wind'; accent = '#10b981'; }
        else { iconKey = 'snow'; accent = '#0ea5e9'; }
      } else if (type === 'curtain') {
        iconKey = 'curtain'; accent = '#14b8a6';
      } else if (isCam) {
        iconKey = 'camera'; accent = '#10b981';
      } else if (type === 'speaker') {
        iconKey = 'speaker'; accent = '#8b5cf6';
      } else if (type === 'purifier') {
        iconKey = 'wind'; accent = '#3b82f6';
      } else if (type === 'fan') {
        iconKey = 'fan'; accent = '#3b82f6';
      } else if (type === 'humidifier' || type === 'dehumidifier') {
        iconKey = 'droplet'; accent = '#06b6d4';
      } else if (type === 'lock') {
        iconKey = 'lock'; accent = '#6366f1';
      } else if (type === 'outlet') {
        iconKey = 'outlet'; accent = '#f59e0b';
      }
      return { iconKey, isOn, accent };
    }

    function getBadgeTexture(it) {
      const { iconKey, isOn, accent } = resolveBadgeStyle(it);
      const cacheKey = `${iconKey}|${isOn ? accent : 'off'}`;
      if (badgeCache.has(cacheKey)) return badgeCache.get(cacheKey);

      const c = document.createElement('canvas');
      c.width = c.height = 192;
      const ctx = c.getContext('2d');

      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.34)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 4;
      ctx.beginPath();
      ctx.arc(96, 96, 74, 0, Math.PI * 2);
      ctx.fillStyle = isOn ? accent : 'rgba(44, 54, 68, 0.86)';
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(96, 96, 74, 0, Math.PI * 2);
      ctx.strokeStyle = isOn ? '#ffffff' : 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 7;
      ctx.stroke();

      const tex = new T.CanvasTexture(c);
      tex.colorSpace = T.SRGBColorSpace;
      badgeCache.set(cacheKey, tex);

      const rawSvg = ICONS[iconKey] || ICONS.power;
      const iconColor = isOn ? '#ffffff' : '#e2e8f0';
      const sizedSvg = rawSvg
        .replace(/^<svg\s+width="\d+"\s+height="\d+"/, '<svg xmlns="http://www.w3.org/2000/svg" width="84" height="84"')
        .replace(/currentColor/g, iconColor);
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 54, 54, 84, 84);
        tex.needsUpdate = true;
        repaint();
      };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sizedSvg);
      return tex;
    }

    const acLedColorHex = it => {
      if (!it.power) return '#94a3b8';
      if (it.mode === '制热') return '#fb923c';
      if (it.mode === '除湿') return '#2dd4bf';
      if (it.mode === '送风') return '#34d399';
      return '#38bdf8';
    };

    // Apple 11-Room Scan Geometry
    const mat = (color, rough = 0.86, opacity = 1) => new T.MeshStandardMaterial({
      color, roughness: rough, side: T.DoubleSide, flatShading: true,
      transparent: opacity < 1, opacity
    });
    const structure = {
      floor: mat('#b8b9a4'), wall: mat('#e4e0d4'), door: mat('#b49f85'),
      window: mat('#97b1b6'), opening: mat('#e4e0d4')
    };
    const thresholdMat = mat('#b8b9a4');
    const vec = (p, y = 0) => new T.Vector3(p[0], y, p[1]);

    function makeRoomLabelTex(text) {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 80;
      const ctx = c.getContext('2d');
      ctx.font = '700 40px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
      const textW = ctx.measureText(text).width;
      const w = Math.min(240, Math.max(116, textW + 48));
      const h = 60;
      const r = 30;
      const x = (256 - w) / 2;
      const y = (80 - h) / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.12)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = '700 40px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 128, 41);

      const tex = new T.CanvasTexture(c);
      tex.colorSpace = T.SRGBColorSpace;
      return tex;
    }
    const roomLabelsGroup = new T.Group();
    scene.add(roomLabelsGroup);
    const roomLabelSprites = [];

    function pointInXZPoly(x, z, poly) {
      if (!poly || poly.length < 3) return true;
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, zi] = poly[i], [xj, zj] = poly[j];
        if (((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / (zj - zi) + xi)) {
          inside = !inside;
        }
      }
      return inside;
    }

    function layoutRoomLabels() {
      const markerPts = [];
      for (const vis of deviceVisuals.values()) {
        if (!vis.marker) continue;
        markerPts.push([vis.worldPos.x, vis.worldPos.z]);
      }
      const steps = [0.18, 0.34, 0.5, 0.66, 0.82];
      for (const entry of roomLabelSprites) {
        const { sprite, floorBounds, outline } = entry;
        const center = floorBounds.getCenter(new T.Vector3());
        const minX = floorBounds.min.x, maxX = floorBounds.max.x;
        const minZ = floorBounds.min.z, maxZ = floorBounds.max.z;
        const w = maxX - minX, d = maxZ - minZ;
        let bestX = center.x, bestZ = center.z;
        if (markerPts.length && w > 0.05 && d > 0.05) {
          let bestScore = -Infinity;
          for (const u of steps) {
            for (const v of steps) {
              const cx = minX + w * u;
              const cz = minZ + d * v;
              if (!pointInXZPoly(cx, cz, outline)) continue;
              let minDist = Infinity;
              for (const [mx, mz] of markerPts) {
                const dist = Math.hypot(cx - mx, cz - mz);
                if (dist < minDist) minDist = dist;
              }
              const clampedDist = Math.min(1.8, minDist);
              const distToCenter = Math.hypot(cx - center.x, cz - center.z);
              const score = clampedDist - 0.15 * distToCenter;
              if (score > bestScore) {
                bestScore = score;
                bestX = cx;
                bestZ = cz;
              }
            }
          }
        }
        sprite.position.set(bestX, 0.12, bestZ);
      }
    }

    const scanRooms = new Map();
    const scanFurnMats = new Map();
    for (const entry of source.rooms) {
      const rBounds = new T.Box3();
      for (const part of entry.meshes) {
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(part.p, 3));
        g.setIndex(part.i);
        g.computeVertexNormals();
        g.computeBoundingBox();
        const original = new T.Color().setRGB(...part.color, T.SRGBColorSpace);
        const tint = part.furniture && categories[part.kind];
        let mMat;
        if (part.furniture) {
          const mKey = `${part.kind}|${original.getHexString()}`;
          mMat = scanFurnMats.get(mKey);
          if (!mMat) {
            mMat = mat(tint || original);
            scanFurnMats.set(mKey, mMat);
          }
        } else {
          mMat = structure[part.kind] || mat(original);
        }
        const mesh = new T.Mesh(g, mMat);
        mesh.castShadow = part.kind !== 'floor';
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mesh.userData = { original, tint };
        (part.furniture ? scanObjects : scanHome).add(mesh);
        if (!part.furniture) rBounds.union(g.boundingBox);
      }
      const floorBounds = new T.Box3().setFromPoints(entry.outline.map(p => vec(p)));
      scanRooms.set(entry.id, { ...entry, bounds: rBounds, floorBounds, neighbors: new Map() });
      const labelText = SHORT_ROOM[entry.id] || entry.name || entry.id;
      const lblCenter = floorBounds.getCenter(new T.Vector3());
      const lblSprite = new T.Sprite(new T.SpriteMaterial({
        map: makeRoomLabelTex(labelText),
        transparent: true, depthTest: false, depthWrite: false, toneMapped: false
      }));
      lblSprite.position.set(lblCenter.x, 0.12, lblCenter.z);
      lblSprite.renderOrder = 7;
      roomLabelsGroup.add(lblSprite);
      roomLabelSprites.push({ roomId: entry.id, sprite: lblSprite, floorBounds, outline: entry.outline });
    }

    const passage = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshBasicMaterial({ color: '#367d69', side: T.DoubleSide, transparent: true, opacity: 0.83, depthWrite: false })
    );
    passage.visible = false;
    thresholds.add(passage);

    for (const door of source.portals) {
      scanRooms.get(door.a).neighbors.set(door.b, door);
      scanRooms.get(door.b).neighbors.set(door.a, door);
      const tangent = vec(door.t);
      const a = vec(door.p, 0.013), b = vec(door.q, 0.013);
      const n = new T.Vector3(-tangent.z, 0, tangent.x);
      if (n.dot(b.clone().sub(a)) < 0) n.negate();
      a.addScaledVector(n, -0.075);
      b.addScaledVector(n, 0.075);
      const edge = door.w * 0.49;
      const corners = [
        a.clone().addScaledVector(tangent, -edge), a.clone().addScaledVector(tangent, edge),
        b.clone().addScaledVector(tangent, edge), b.clone().addScaledVector(tangent, -edge)
      ];
      const g = new T.BufferGeometry().setFromPoints(corners);
      g.setIndex([0, 1, 2, 0, 2, 3]);
      g.computeVertexNormals();
      const th = new T.Mesh(g, thresholdMat);
      th.receiveShadow = true;
      th.matrixAutoUpdate = false;
      th.updateMatrix();
      thresholds.add(th);
      door.mid = a.clone().lerp(b, 0.5);
      door.depth = a.distanceTo(b);
    }

    const scanTotalBounds = new T.Box3();
    for (const r of scanRooms.values()) scanTotalBounds.union(r.bounds);

    const base = new T.Mesh(new T.PlaneGeometry(180, 180), new T.ShadowMaterial({ color: '#2b3947', opacity: 0.34 }));
    base.rotation.x = -Math.PI / 2;
    base.position.y = -0.177;
    base.receiveShadow = true;
    const sky = new T.HemisphereLight('#f5f6ff', '#d5d0c5', 1.5);
    const sun = new T.DirectionalLight('#fff5e5', 2.0);
    sun.position.set(-6, 21, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 0.25, far: 50 });
    sun.shadow.normalBias = 0.022;
    sun.shadow.bias = -0.00012;
    sun.shadow.autoUpdate = false;
    sun.shadow.needsUpdate = true;
    function markShadowDirty() {
      sun.shadow.needsUpdate = true;
      renderer.shadowMap.needsUpdate = true;
    }
    const fillLight = new T.DirectionalLight('#dce8f8', 0.55);
    fillLight.position.set(11, 13, -9);
    const ambientFloor = new T.AmbientLight('#e8edf5', 0.28);
    scene.add(base, sky, sun, fillLight, ambientFloor);

    const livingScan = scanRooms.get('living');
    const scanCeilingY = livingScan ? livingScan.bounds.max.y - 0.025 : 2.52;
    const cursorGroup = new T.Group();
    const ringMat = new T.MeshBasicMaterial({ color: '#287869', side: T.DoubleSide, transparent: true, opacity: 0.88, depthTest: false });
    const makeRing = (rIn, rOut, m) => {
      const o = new T.Mesh(new T.RingGeometry(rIn, rOut, 38), m);
      o.rotation.x = -Math.PI / 2; o.renderOrder = 4; return o;
    };
    const floorRing = makeRing(0.13, 0.15, ringMat);
    const topRing = makeRing(0.09, 0.105, ringMat);
    topRing.position.y = scanCeilingY;
    const riserGeo = new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3(0, scanCeilingY, 0)]);
    const riser = new T.Line(riserGeo, new T.LineDashedMaterial({ color: '#436c61', dashSize: 0.065, gapSize: 0.045, depthTest: false, transparent: true, opacity: 0.75 }));
    riser.renderOrder = 4; riser.computeLineDistances();
    cursorGroup.add(floorRing, topRing, riser);
    cursorGroup.visible = false;
    scene.add(cursorGroup);

    const selRing = makeRing(0.11, 0.135, new T.MeshBasicMaterial({ color: '#273946', side: T.DoubleSide, transparent: true, opacity: 0.8, depthTest: false }));
    selRing.visible = false;
    scene.add(selRing);

    // Dedicated Indoor Wall-Mounted Perspective Camera + Ceiling Enclosure for Room Camera Feeds
    const indoorCam = new T.PerspectiveCamera(68, 16 / 10, 0.08, 24);
    const indoorCeiling = new T.Mesh(
      new T.PlaneGeometry(45, 45),
      new T.MeshStandardMaterial({ color: '#eae6dd', roughness: 0.92, side: T.DoubleSide })
    );
    indoorCeiling.rotation.x = Math.PI / 2;
    indoorCeiling.visible = false;
    const indoorBounceLight = new T.PointLight('#ffd8a6', 0, 9.5, 1.5);
    indoorBounceLight.visible = false;
    scene.add(indoorCeiling, indoorBounceLight);
    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = 560;
    snapCanvas.height = 350;
    const snapCtx = snapCanvas.getContext('2d');

    // ==========================================================================
    // Continuous Spring Camera & App State
    // ==========================================================================
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.06, 125);
    const ANGLE = (33 * Math.PI) / 180, YAW = 0.48;
    const urlParams = new URLSearchParams(location.search);
    let currentKey = ['house', 'apartment', 'custom', 'apple'].includes(urlParams.get('plan')) ? urlParams.get('plan') : 'house';
    if (currentKey === 'apple') currentKey = 'house';
    let plan2D = urlParams.get('view') === '2d';
    let selectedRoom = null;
    let yaw3 = YAW, tilt3 = ANGLE, zoom = 1;
    let focusPoint = null, closeupBulbId = null;
    let installingBulb = false;
    let walker = null, walkFollowActive = false;
    const residentActors = new Map();
    const keysDown = new Set();
    let wasdFrame = 0, wasdLast = null, wasdBlend = 0;

    let showScanObjects = true;
    let colorScanByCategory = true;

    let types = {};
    let snapshot = null;
    let localPlan = null;
    let activeDeviceId = null;
    let expandedDeviceId = null;
    let expandedCategoryKey = null;
    const HOME_CATEGORIES = [
      { key: 'lighting', label: '灯光', unit: '盏', types: ['lamp', 'switch'], orbCls: 'is-lamp', icon: ICONS.bulb },
      { key: 'climate', label: '空调', unit: '台', types: ['ac'], orbCls: 'is-ac-cool', icon: ICONS.snow },
      { key: 'curtain', label: '窗帘', unit: '扇', types: ['curtain'], orbCls: 'is-curtain', icon: ICONS.curtain },
      { key: 'air', label: '环境净化', unit: '台', types: ['purifier', 'humidifier', 'dehumidifier', 'fan'], orbCls: 'is-fan', icon: ICONS.wind },
      { key: 'security', label: '安防监控', unit: '台', types: ['camera', 'lock'], orbCls: 'is-camera', icon: ICONS.camera },
      { key: 'media', label: '影音家电', unit: '台', types: ['speaker', 'vacuum', 'outlet'], orbCls: 'is-media', icon: ICONS.speaker }
    ];
    function groupDevicesByCategory(smarts) {
      const buckets = new Map(HOME_CATEGORIES.map(c => [c.key, []]));
      for (const it of smarts) {
        const match = HOME_CATEGORIES.find(c => c.types.includes(it.type)) || HOME_CATEGORIES[HOME_CATEGORIES.length - 1];
        buckets.get(match.key).push(it);
      }
      return HOME_CATEGORIES
        .map(cat => {
          const items = buckets.get(cat.key) || [];
          const onCount = items.filter(isItemOn).length;
          return { ...cat, items, onCount };
        })
        .filter(c => c.items.length > 0);
    }
    let busyDevices = new Set();
    let camAttachment = null;
    const camLiveFeedMap = new Map();
    const camLiveSigMap = new Map();
    let camFeedFrame = 0;
    let camFeedTimer = 0;
    let lastAtmosKey = '';
    let lastAtmosTextKey = '';

    let customTotalBounds = new T.Box3(new T.Vector3(-6, 0, -4), new T.Vector3(6, 2.55, 4));
    const customRoomBounds = new Map();
    let customCenter = [590, 360];
    const deviceVisuals = new Map();

    const isScanMode = () => currentKey === 'house';
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const liveRay = new T.Raycaster();
    const floorPlane = new T.Plane(new T.Vector3(0, 1, 0), 0);
    function rightReservePx() {
      if (window.innerWidth <= 780) return 0;
      const rail = document.querySelector('.right-rail');
      if (!rail) return 0;
      const r = rail.getBoundingClientRect();
      return Math.max(0, Math.min(viewport.clientWidth * 0.46, viewport.clientWidth - r.left + 12));
    }

    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    const aspect = () => viewport.clientWidth / Math.max(1, viewport.clientHeight) || 1;
    const usableAspect = () => Math.max(0.42, (viewport.clientWidth - rightReservePx()) / Math.max(1, viewport.clientHeight));
    const logHeight = (w, h) => Math.log(Math.max(0.5, Math.max(h, w / usableAspect()) / zoom));

    function activeLayoutBounds() {
      if (isScanMode()) return (selectedRoom && scanRooms.get(selectedRoom)?.floorBounds) || scanTotalBounds;
      return (selectedRoom && customRoomBounds.get(selectedRoom)) || customTotalBounds;
    }

    function desired() {
      if (focusPoint) {
        return { x: focusPoint.x, y: focusPoint.y, z: focusPoint.z, polar: 1.31, yaw: yaw3, scale: logHeight(0.35, 0.34), detail: 1 };
      }
      if (walkFollowActive && isScanMode()) {
        const activeRes = getActiveResident();
        if (activeRes?.actor?.avatar?.visible) {
          const p = activeRes.actor.avatar.position;
          return {
            x: p.x,
            y: plan2D ? 0 : 0.72,
            z: p.z,
            polar: plan2D ? 0 : Math.max(0.72, Math.min(1.02, tilt3)),
            yaw: plan2D ? 0 : yaw3,
            scale: logHeight(4.6, 4.6),
            detail: 0
          };
        }
      }
      const box = activeLayoutBounds();
      const center = box.getCenter(new T.Vector3());
      const size = box.getSize(new T.Vector3());
      const out = {
        x: center.x, y: plan2D ? 0 : 0.31, z: center.z,
        polar: plan2D ? 0 : tilt3, yaw: plan2D ? 0 : yaw3, detail: 0
      };
      const pad = selectedRoom ? 1.95 : 2.25;
      const c = Math.abs(Math.cos(yaw3)), s = Math.abs(Math.sin(yaw3));
      const maxH = isScanMode() ? scanTotalBounds.max.y : 2.55;
      out.scale = plan2D
        ? logHeight(size.x + pad, size.z + pad)
        : logHeight(size.x * c + size.z * s + pad, (size.x * s + size.z * c) * Math.cos(tilt3) + (selectedRoom ? 2.5 : maxH) * Math.sin(tilt3) + pad);
      return out;
    }

    let state = desired();
    const dampKeys = Object.keys(state);
    const velocity = Object.fromEntries(dampKeys.map(k => [k, 0]));
    let goal = { ...state }, motion = null, lastTime = null, stiffness = 11.5, drawFrame = 0;
    let slowFrames = 0;
    const camTarget = new T.Vector3();
    let canvasRect = { left: 0, top: 0, width: 1, height: 1 };

    function setAdaptiveDPR(nextDpr) {
      if (Math.abs(nextDpr - currentDPR) < 0.04) return;
      currentDPR = nextDpr;
      renderer.setPixelRatio(currentDPR);
      if (viewport.clientWidth && viewport.clientHeight) {
        renderer.setSize(viewport.clientWidth, viewport.clientHeight, false);
      }
    }

    // Smooth 3D State & Selection Halo Tween Engine (0% CPU when idle!)
    const ringAnim = { x: 0, z: 0, tx: 0, tz: 0, pulse: 0, initialized: false };
    let fxFrame = 0, fxLast = null;

    function startFxLoop() {
      if (reduced.matches) return;
      if (!fxFrame) { fxLast = null; fxFrame = requestAnimationFrame(stepFx); }
    }

    function stepFx(now) {
      const dt = fxLast === null ? 1 / 60 : Math.min(0.06, (now - fxLast) / 1000);
      fxLast = now;
      let active = false;
      const kPos = 1 - Math.exp(-18 * dt);
      const kLight = 1 - Math.exp(-11.5 * dt);

      if (selRing.visible && ringAnim.initialized) {
        const dx = ringAnim.tx - ringAnim.x, dz = ringAnim.tz - ringAnim.z;
        if (Math.hypot(dx, dz) > 0.0015 || ringAnim.pulse > 0.004) {
          ringAnim.x += dx * kPos;
          ringAnim.z += dz * kPos;
          ringAnim.pulse *= Math.exp(-10 * dt);
          selRing.position.set(ringAnim.x, 0.018, ringAnim.z);
          active = true;
        } else {
          ringAnim.x = ringAnim.tx; ringAnim.z = ringAnim.tz; ringAnim.pulse = 0;
          selRing.position.set(ringAnim.x, 0.018, ringAnim.z);
        }
      }

      for (const vis of deviceVisuals.values()) {
        if (vis.light && vis.tgtIntensity !== undefined) {
          const di = vis.tgtIntensity - vis.light.intensity;
          const de = vis.tgtEmissive - vis.diffuser.emissiveIntensity;
          const dc = Math.abs(vis.tgtColor.r - vis.light.color.r) + Math.abs(vis.tgtColor.g - vis.light.color.g) + Math.abs(vis.tgtColor.b - vis.light.color.b);
          if (Math.abs(di) > 0.08 || Math.abs(de) > 0.006 || dc > 0.006) {
            vis.light.intensity += di * kLight;
            vis.diffuser.emissiveIntensity += de * kLight;
            vis.light.color.lerp(vis.tgtColor, kLight);
            vis.diffuser.emissive.lerp(vis.tgtColor, kLight);
            active = true;
          } else {
            vis.light.intensity = vis.tgtIntensity;
            vis.diffuser.emissiveIntensity = vis.tgtEmissive;
            vis.light.color.copy(vis.tgtColor);
            vis.diffuser.emissive.copy(vis.tgtColor);
          }
        }
        if (vis.acLouver && vis.tgtAcLouver !== undefined) {
          const dl = vis.tgtAcLouver - vis.acLouver.rotation.x;
          if (Math.abs(dl) > 0.005) {
            vis.acLouver.rotation.x += dl * kLight;
            active = true;
          } else {
            vis.acLouver.rotation.x = vis.tgtAcLouver;
          }
        }
        if (vis.boxMesh && vis.tgtScaleX !== undefined) {
          const ds = vis.tgtScaleX - vis.boxMesh.scale.x;
          const dc = vis.tgtBodyColor
            ? Math.abs(vis.tgtBodyColor.r - vis.boxMesh.material.color.r) + Math.abs(vis.tgtBodyColor.g - vis.boxMesh.material.color.g) + Math.abs(vis.tgtBodyColor.b - vis.boxMesh.material.color.b)
            : 0;
          if (Math.abs(ds) > 0.003 || dc > 0.006) {
            vis.boxMesh.scale.x += ds * kLight;
            if (vis.tgtBodyColor) vis.boxMesh.material.color.lerp(vis.tgtBodyColor, kLight);
            active = true;
          } else {
            vis.boxMesh.scale.x = vis.tgtScaleX;
            if (vis.tgtBodyColor) vis.boxMesh.material.color.copy(vis.tgtBodyColor);
          }
        }
      }

      repaint();
      if (active) fxFrame = requestAnimationFrame(stepFx);
      else { fxFrame = 0; fxLast = null; }
    }

    function updateDeviceMarkers(metersPerPixel, polar, detail) {
      const overheadFactor = (1 - T.MathUtils.smoothstep(polar, 0.12, 0.44)) * (1 - T.MathUtils.smoothstep(detail, 0.04, 0.35));
      const lblW = metersPerPixel * 96;
      for (const { sprite } of roomLabelSprites) {
        sprite.visible = overheadFactor > 0.05;
        sprite.material.opacity = overheadFactor * 0.96;
        sprite.scale.set(lblW, lblW * (80 / 256), 1);
      }
      const mScale = metersPerPixel * 34;
      for (const [id, vis] of deviceVisuals) {
        if (!vis.marker) continue;
        vis.marker.visible = overheadFactor > 0.015;
        vis.marker.material.opacity = overheadFactor;
        vis.marker.scale.setScalar(id === activeDeviceId ? mScale * 1.22 : mScale);
      }
      const ringAdj = T.MathUtils.clamp(metersPerPixel * 70, 0.85, 2.0);
      floorRing.scale.setScalar(ringAdj);
      topRing.scale.setScalar(ringAdj);
      if (selRing.visible) {
        selRing.scale.setScalar(ringAdj * (1 + ringAnim.pulse * 0.28));
        selRing.material.opacity = 0.78 + ringAnim.pulse * 0.2;
      }
    }

    function render() {
      if (drawFrame) { cancelAnimationFrame(drawFrame); drawFrame = 0; }
      if (!viewport.clientWidth || !viewport.clientHeight) return;
      const ratio = aspect(), half = Math.exp(state.scale) * 0.5;
      const { yaw, polar } = state;
      const dist = 38 * Math.exp(state.detail * Math.log(2 / 38));
      const sin = Math.sin(polar), cos = Math.cos(polar);
      const relief = Math.min(1, Math.max(0, sin / Math.sin(ANGLE)));
      const shift = half * 0.14 * relief * (1 - state.detail);

      const reservePx = rightReservePx();
      const shiftX = (reservePx / Math.max(1, viewport.clientHeight)) * half;
      camera.top = half + shift;
      camera.bottom = -half + shift;
      camera.left = -half * ratio + shiftX;
      camera.right = half * ratio + shiftX;
      camera.updateProjectionMatrix();

      camTarget.set(state.x, state.y, state.z);
      camera.position.set(Math.sin(yaw) * sin, cos, Math.cos(yaw) * sin).multiplyScalar(dist).add(camTarget);
      camera.up.set(-Math.sin(yaw) * cos, sin, -Math.cos(yaw) * cos);
      camera.lookAt(camTarget);

      const atm = currentAtmosphere;
      base.material.opacity = (0.07 + 0.16 * relief) * atm.shadowMul;
      sun.intensity = (0.58 + 1.42 * relief) * atm.sunMul;
      sky.intensity = (2.15 - 0.72 * relief) * atm.skyMul;
      fillLight.intensity = (0.42 + 0.28 * relief) * atm.fillMul;
      ambientFloor.intensity = atm.ambMul;
      renderer.toneMappingExposure = atm.exposure;

      const showHome = state.detail < 0.92;
      const targetScanVis = isScanMode() && showHome;
      const targetCustVis = !isScanMode() && showHome;
      if (scanHome.visible !== targetScanVis || customHome.visible !== targetCustVis) markShadowDirty();
      scanHome.visible = targetScanVis;
      customHome.visible = targetCustVis;
      base.visible = showHome;
      base.position.y = isScanMode() ? -0.177 : -0.05;
      for (const [id, vis] of deviceVisuals) vis.node.visible = showHome || id === closeupBulbId;

      updateDeviceMarkers((half * 2) / viewport.clientHeight, polar, state.detail);
      renderer.render(scene, camera);
    }

    function repaint() { if (!drawFrame) drawFrame = requestAnimationFrame(render); }

    function stopSpring(keepVelocity = false) {
      if (motion) { cancelAnimationFrame(motion); motion = null; }
      lastTime = null;
      slowFrames = 0;
      if (!keepVelocity) for (const k of dampKeys) velocity[k] = 0;
    }

    function tick(now) {
      const rawDt = lastTime === null ? 1 / 60 : (now - lastTime) / 1000;
      const dt = Math.min(0.08, rawDt);
      lastTime = now;
      let remaining = false;
      const decay = Math.exp(-stiffness * dt);
      for (const k of dampKeys) {
        const offset = state[k] - goal[k], rate = velocity[k], step = (rate + stiffness * offset) * dt;
        state[k] = goal[k] + (offset + step) * decay;
        velocity[k] = (rate - stiffness * step) * decay;
        if (Math.abs(state[k] - goal[k]) > 0.00045 || Math.abs(velocity[k]) > 0.003) remaining = true;
      }
      if (remaining) motion = requestAnimationFrame(tick);
      else { state = { ...goal }; stopSpring(); }
      render();
    }

    function move({ speed = 11.5, scaleOnly = false } = {}) {
      const end = desired();
      if (scaleOnly) {
        const src = motion ? goal : state;
        for (const k of dampKeys) if (k !== 'scale') end[k] = src[k];
      }
      end.yaw = state.yaw + wrap(end.yaw - state.yaw);
      goal = end;
      stiffness = speed;
      if (reduced.matches) { stopSpring(); state = { ...goal }; render(); return; }
      if (!motion) motion = requestAnimationFrame(tick);
    }

    function resize() {
      if (!viewport.clientWidth || !viewport.clientHeight) return;
      renderer.setSize(viewport.clientWidth, viewport.clientHeight, false);
      canvasRect = canvas.getBoundingClientRect();
      syncSlidingPills();
      if (!motion) { state.scale = desired().scale; render(); }
      else goal.scale = desired().scale;
    }

    function updateURL() {
      const next = new URL(location.href);
      next.searchParams.set('plan', currentKey);
      if (plan2D) next.searchParams.set('view', '2d'); else next.searchParams.delete('view');
      try { history.replaceState(null, '', next); } catch {}
    }

    // ==========================================================================
    // 3D Builders & Live Preview
    // ==========================================================================
    function planToWorld(px, py) {
      if (isScanMode()) return [(px - 816.2013) / 100, (py - 825.0033) / 100];
      return [(px - customCenter[0]) / 100, (py - customCenter[1]) / 100];
    }

    function worldToPlan(wx, wz) {
      if (isScanMode()) return [wx * 100 + 816.2013, wz * 100 + 825.0033];
      return [wx * 100 + customCenter[0], wz * 100 + customCenter[1]];
    }

    let placingDevice = null;

    function cancelDevicePlacement() {
      if (!placingDevice) return;
      placingDevice = null;
      canvas.classList.remove('is-installing');
      cursorGroup.visible = false;
      el('bulbNotice').textContent = '';
      repaint();
    }

    function devicePlacementError(hit) {
      if (!localPlan?.outline) return '户型未加载';
      const [px, py] = worldToPlan(hit.x, hit.z);
      if (!pointInPoly2D(px, py, localPlan.outline)) return '请点击户型房间内的位置';
      return null;
    }

    function startDevicePlacement(spec) {
      cancelInstall();
      unfocusBulb();
      walkFollowActive = false;
      placingDevice = spec;
      canvas.classList.add('is-installing');
      el('bulbNotice').textContent = `点击房间地面摆放「${spec.name}」（按 Esc 取消）`;
      if (spec.room_id) lookAtRoom(spec.room_id);
      showToast(`点击地面摆放「${spec.name}」`);
    }

    function pointInPoly2D(x, y, poly) {
      let hit = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [a, b] = poly[i], [c, d] = poly[j];
        if ((b > y) !== (d > y) && x < ((c - a) * (y - b)) / (d - b) + a) hit = !hit;
      }
      return hit;
    }

    function roomOfPlanItem(it) {
      if (!localPlan?.rooms) return null;
      return localPlan.rooms.find(r => pointInPoly2D(it.x, it.y, r.p)) || null;
    }

    const sharedSocketGeo = new T.CylinderGeometry(0.029, 0.024, 0.03, 18);
    const sharedSocketMat = new T.MeshStandardMaterial({
      color: '#b5b2a9', roughness: 0.56, envMap: reflections.texture, envMapIntensity: 0.5
    });
    const sharedHitGeo = new T.SphereGeometry(0.16, 8, 6);
    const sharedHitMat = new T.MeshBasicMaterial({ visible: false });
    const sharedUnitBoxGeo = new T.BoxGeometry(1, 1, 1);
    const sharedGeos = new Set([bulbParts[0], bulbParts[1], sharedSocketGeo, sharedHitGeo, sharedUnitBoxGeo]);
    const sharedMats = new Set([sharedBulbMetal, sharedSocketMat, sharedHitMat]);

    function applyBulbShaderHook(shader) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float bulbLocalY;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nbulbLocalY = position.y;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float bulbLocalY;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= smoothstep(0.047, 0.061, bulbLocalY);');
    }

    function disposeGroup(grp) {
      while (grp.children.length) {
        const ch = grp.children.pop();
        disposeGroup(ch);
        if (ch.geometry && !sharedGeos.has(ch.geometry)) ch.geometry.dispose?.();
        if (Array.isArray(ch.material)) ch.material.forEach(m => { if (!sharedMats.has(m)) m.dispose?.(); });
        else if (ch.material && !sharedMats.has(ch.material)) ch.material.dispose?.();
      }
    }

    const LAMP_TINT_MAP = { '暖白': '#ffd19b', '自然光': '#fff1dc', '冷白': '#dceeff' };
    const SOLAR_STOPS = [
      { h: 0.0,  sky: '#96b4dc', gnd: '#6b7b92', sun: '#b8d2f5', fill: '#9bb8e0', amb: '#7d98bf', bgA: '#283649', bgB: '#182230', skyMul: 0.74, sunMul: 0.52, fillMul: 0.92, ambMul: 0.44, shadowMul: 0.52, lampBoost: 2.60, exposure: 1.09 },
      { h: 4.8,  sky: '#9eb8dd', gnd: '#728096', sun: '#c8c4dc', fill: '#a4b9db', amb: '#849bc0', bgA: '#314159', bgB: '#1e2a3b', skyMul: 0.78, sunMul: 0.56, fillMul: 0.90, ambMul: 0.42, shadowMul: 0.56, lampBoost: 2.30, exposure: 1.07 },
      { h: 6.3,  sky: '#d9d8ea', gnd: '#b5a8a0', sun: '#ffcca3', fill: '#cdd8ee', amb: '#d4c9c2', bgA: '#cfdbe8', bgB: '#a8b7ca', skyMul: 0.94, sunMul: 0.86, fillMul: 0.82, ambMul: 0.30, shadowMul: 0.78, lampBoost: 1.40, exposure: 1.04 },
      { h: 8.5,  sky: '#e8f2fc', gnd: '#d4cdc0', sun: '#ffeed6', fill: '#dce8f6', amb: '#eae7e0', bgA: '#eef3f7', bgB: '#d6e0e8', skyMul: 1.06, sunMul: 1.02, fillMul: 0.72, ambMul: 0.24, shadowMul: 0.92, lampBoost: 0.88, exposure: 1.02 },
      { h: 12.5, sky: '#f7fbff', gnd: '#dad5ca', sun: '#fffdf7', fill: '#e6effa', amb: '#f2f0ea', bgA: '#f5f7f9', bgB: '#dce4eb', skyMul: 1.14, sunMul: 1.12, fillMul: 0.68, ambMul: 0.22, shadowMul: 1.00, lampBoost: 0.68, exposure: 1.00 },
      { h: 16.5, sky: '#f4ecd8', gnd: '#cfc5b6', sun: '#ffdcad', fill: '#d9e3f2', amb: '#ebe2d5', bgA: '#f3eee7', bgB: '#d6dce4', skyMul: 1.02, sunMul: 1.05, fillMul: 0.76, ambMul: 0.25, shadowMul: 0.92, lampBoost: 1.05, exposure: 1.02 },
      { h: 18.2, sky: '#e5c6b8', gnd: '#a3979c', sun: '#ff9d5c', fill: '#b8c6e0', amb: '#cdb8b5', bgA: '#e4d4cb', bgB: '#a8b3c4', skyMul: 0.92, sunMul: 0.94, fillMul: 0.88, ambMul: 0.32, shadowMul: 0.80, lampBoost: 1.65, exposure: 1.06 },
      { h: 19.6, sky: '#9fb4d8', gnd: '#727f94', sun: '#d8b4a8', fill: '#9fb7db', amb: '#869cc0', bgA: '#3e506a', bgB: '#253245', skyMul: 0.80, sunMul: 0.62, fillMul: 0.92, ambMul: 0.40, shadowMul: 0.58, lampBoost: 2.25, exposure: 1.08 },
      { h: 21.2, sky: '#96b4dc', gnd: '#6b7b92', sun: '#b8d2f5', fill: '#9bb8e0', amb: '#7d98bf', bgA: '#283649', bgB: '#182230', skyMul: 0.74, sunMul: 0.52, fillMul: 0.92, ambMul: 0.44, shadowMul: 0.52, lampBoost: 2.60, exposure: 1.09 },
      { h: 24.0, sky: '#96b4dc', gnd: '#6b7b92', sun: '#b8d2f5', fill: '#9bb8e0', amb: '#7d98bf', bgA: '#283649', bgB: '#182230', skyMul: 0.74, sunMul: 0.52, fillMul: 0.92, ambMul: 0.44, shadowMul: 0.52, lampBoost: 2.60, exposure: 1.09 }
    ];
    let currentAtmosphere = { skyMul: 1.02, sunMul: 1.05, fillMul: 0.76, ambMul: 0.25, shadowMul: 0.92, lampBoost: 1.05, exposure: 1.02 };
    let localScrubHour = null;

    function fmtHourClock(h) {
      const wrapH = ((h % 24) + 24) % 24;
      const hh = Math.floor(wrapH);
      const mm = Math.floor((wrapH - hh) * 60);
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }

    function getEffectiveHour() {
      if (localScrubHour !== null) return localScrubHour;
      const sh = snapshot?.climate?.sim_hour;
      if (typeof sh === 'number' && Number.isFinite(sh)) return sh;
      const d = new Date();
      return d.getHours() + d.getMinutes() / 60;
    }

    function syncTimeOfDayAtmosphere(sync3D = true) {
      const h = getEffectiveHour();
      const clim = snapshot?.climate || {};
      const weather = clim.weather || '多云';
      const isSimPinned = localScrubHour !== null || (typeof snapshot?.climate?.sim_hour === 'number' && Number.isFinite(snapshot.climate.sim_hour));
      const atmosKey = `${Math.round(h * 60)}|${weather}|${clim.pm25 ?? 36}`;
      const textKey = `${atmosKey}|${clim.outdoor ?? ''}|${clim.indoor ?? ''}|${clim.humidity ?? ''}|${clim.ambient_lux ?? clim.lux ?? ''}|${isSimPinned}`;

      if (atmosKey !== lastAtmosKey) {
        lastAtmosKey = atmosKey;
        const isRain = weather.includes('雨');
        const rainDim = isRain ? 0.88 : (weather === '阴' || weather === '雾' ? 0.93 : 1.0);

        let a = SOLAR_STOPS[0], b = SOLAR_STOPS[SOLAR_STOPS.length - 1];
        for (let i = 0; i < SOLAR_STOPS.length - 1; i++) {
          if (h >= SOLAR_STOPS[i].h && h <= SOLAR_STOPS[i + 1].h) {
            a = SOLAR_STOPS[i]; b = SOLAR_STOPS[i + 1]; break;
          }
        }
        const f = b.h === a.h ? 0 : (h - a.h) / (b.h - a.h);
        const e = 0.5 - 0.5 * Math.cos(f * Math.PI);
        const lerp = (x, y) => x + (y - x) * e;
        const cSky = new T.Color(a.sky).lerp(new T.Color(b.sky), e);
        const cGnd = new T.Color(a.gnd).lerp(new T.Color(b.gnd), e);
        const cSun = new T.Color(a.sun).lerp(new T.Color(b.sun), e);
        const cFill = new T.Color(a.fill).lerp(new T.Color(b.fill), e);
        const cAmb = new T.Color(a.amb).lerp(new T.Color(b.amb), e);
        const cBgA = new T.Color(a.bgA).lerp(new T.Color(b.bgA), e);
        const cBgB = new T.Color(a.bgB).lerp(new T.Color(b.bgB), e);

        if (isRain) {
          const mist = new T.Color('#8da2b8');
          cSky.lerp(mist, 0.16);
          cBgA.lerp(mist, 0.14);
          cBgB.lerp(new T.Color('#64768a'), 0.12);
        }

        currentAtmosphere = {
          skyMul: lerp(a.skyMul, b.skyMul) * rainDim,
          sunMul: lerp(a.sunMul, b.sunMul) * rainDim,
          fillMul: lerp(a.fillMul, b.fillMul),
          ambMul: lerp(a.ambMul, b.ambMul),
          shadowMul: lerp(a.shadowMul, b.shadowMul) * rainDim,
          lampBoost: lerp(a.lampBoost, b.lampBoost) / Math.max(0.84, rainDim),
          exposure: lerp(a.exposure, b.exposure)
        };

        sky.color.copy(cSky);
        sky.groundColor.copy(cGnd);
        sun.color.copy(cSun);
        fillLight.color.copy(cFill);
        ambientFloor.color.copy(cAmb);

        // Smooth solar-to-lunar key position transition without sudden night snapping
        const smoothstep = (e0, e1, x) => {
          const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
          return t * t * (3 - 2 * t);
        };
        const dayBlend = smoothstep(5.0, 6.5, h) * (1 - smoothstep(18.6, 20.2, h));
        const sunAngle = ((Math.max(5.5, Math.min(19.5, h)) - 6) / 12) * Math.PI;
        const dayX = Math.cos(sunAngle) * 13;
        const dayY = 5.5 + Math.sin(Math.max(0, Math.min(Math.PI, sunAngle))) * 13.5;
        const dayZ = 6 + Math.sin(sunAngle) * 3.5;
        const moonX = -5.5, moonY = 16.5, moonZ = 9.5;
        sun.position.set(
          moonX + (dayX - moonX) * dayBlend,
          moonY + (dayY - moonY) * dayBlend,
          moonZ + (dayZ - moonZ) * dayBlend
        );
        markShadowDirty();
        if (sync3D && localPlan) sync3DStatesFromPlan();

        const isOvercast = weather === '阴';
        const isCloudy = weather.includes('多云');
        const isHaze = weather.includes('雾') || Number(clim.pm25 || 0) >= 75;
        const isClear = !isRain && !isOvercast && !isCloudy && !isHaze;

        if (isRain) {
          cBgA.lerp(new T.Color('#5a7088'), 0.48);
          cBgB.lerp(new T.Color('#273649'), 0.52);
        } else if (isOvercast) {
          cBgA.lerp(new T.Color('#97a7b8'), 0.42);
          cBgB.lerp(new T.Color('#5c6c7d'), 0.36);
        } else if (isHaze) {
          cBgA.lerp(new T.Color('#aba393'), 0.46);
          cBgB.lerp(new T.Color('#6f7479'), 0.42);
        } else if (isCloudy) {
          cBgA.lerp(new T.Color('#bccad8'), 0.24);
          cBgB.lerp(new T.Color('#7f94ab'), 0.18);
        } else if (isClear && dayBlend > 0.35) {
          cBgA.lerp(new T.Color('#dff0ff'), 0.28);
          cBgB.lerp(new T.Color('#9fc4e8'), 0.24);
        }

        const skyBd = el('skyBackdrop');
        if (skyBd) {
          const sunFrac = Math.max(0, Math.min(1, (h - 5.5) / 14.0));
          const celX = dayBlend > 0.18 ? (14 + sunFrac * 68) : 24;
          const celY = dayBlend > 0.18 ? (62 - Math.sin(sunFrac * Math.PI) * 44) : 18;
          const celColor = dayBlend > 0.18
            ? (dayBlend < 0.75 ? 'rgba(255, 198, 130, 0.85)' : 'rgba(255, 249, 224, 0.80)')
            : 'rgba(205, 226, 255, 0.72)';
          const weatherVis = isRain ? 0.14 : isOvercast ? 0.24 : isHaze ? 0.32 : isCloudy ? 0.64 : 0.95;
          const celOp = (dayBlend > 0.18 ? dayBlend : (1 - dayBlend) * 0.76) * weatherVis;
          const starsOp = Math.max(0, 1 - dayBlend) * (isRain || isOvercast ? 0.06 : isHaze ? 0.18 : isCloudy ? 0.44 : 0.90);
          const cloudsOp = isRain ? 0.82 : isOvercast ? 0.86 : isCloudy ? 0.64 : isHaze ? 0.44 : 0.16;
          const rainOp = isRain ? (weather.includes('暴') ? 0.68 : 0.46) : 0;
          const hazeOp = isHaze ? 0.62 : isOvercast ? 0.26 : isRain ? 0.20 : 0;

          skyBd.style.setProperty('--cel-x', `${celX.toFixed(1)}%`);
          skyBd.style.setProperty('--cel-y', `${celY.toFixed(1)}%`);
          skyBd.style.setProperty('--cel-color', celColor);
          skyBd.style.setProperty('--cel-op', celOp.toFixed(2));
          skyBd.style.setProperty('--stars-op', starsOp.toFixed(2));
          skyBd.style.setProperty('--clouds-op', cloudsOp.toFixed(2));
          skyBd.style.setProperty('--rain-op', rainOp.toFixed(2));
          skyBd.style.setProperty('--haze-op', hazeOp.toFixed(2));
          skyBd.classList.toggle('is-raining', isRain);
        }

        document.body.style.background = `radial-gradient(circle at 22% 16%, #${cBgA.getHexString()} 0%, #${cBgB.getHexString()} 100%)`;

        const bgLum = (
          (cBgA.r * 0.299 + cBgA.g * 0.587 + cBgA.b * 0.114) +
          (cBgB.r * 0.299 + cBgB.g * 0.587 + cBgB.b * 0.114)
        ) * 0.5;
        const themeMode = (dayBlend >= 0.38 && bgLum >= 0.44) ? 'day' : 'night';
        if (document.documentElement.dataset.theme !== themeMode) {
          document.documentElement.dataset.theme = themeMode;
        }
      }

      if (textKey !== lastAtmosTextKey) {
        lastAtmosTextKey = textKey;
        const clk = fmtHourClock(h);
        if (el('clockText')) el('clockText').textContent = isSimPinned ? `模拟 ${clk}` : clk;
        if (el('twClockBig')) el('twClockBig').textContent = clk;
        const outT = clim.outdoor !== undefined ? `${Math.round(Number(clim.outdoor))}°` : '24°';
        if (el('weatherText')) el('weatherText').textContent = `${weather} ${outT}`;
        const inNum = Number(clim.indoor ?? 25);
        const inT = inNum.toFixed(1);
        const rh = Math.max(0, Math.min(100, Math.round(Number(clim.humidity ?? 55))));
        if (el('twMeta')) el('twMeta').textContent = `室内 ${inT}° · 湿度 ${rh}% · PM2.5 ${clim.pm25 ?? 36}`;
        if (el('indoorTempVal')) el('indoorTempVal').textContent = `${Math.round(inNum)}°`;
        const dotEl = el('indoorTempDot');
        if (dotEl) {
          const frac = Math.max(0, Math.min(1, (inNum - 10) / 25));
          const ang = (140 + frac * 260) * Math.PI / 180;
          dotEl.setAttribute('cx', (20 + 16 * Math.cos(ang)).toFixed(2));
          dotEl.setAttribute('cy', (20 + 16 * Math.sin(ang)).toFixed(2));
        }
        if (el('indoorHumVal')) el('indoorHumVal').textContent = `${rh}%`;
        const humArc = el('indoorHumArc');
        if (humArc) humArc.setAttribute('stroke-dashoffset', (72.61 * (1 - rh / 100)).toFixed(2));
        const rng = el('twHourRange');
        if (rng && localScrubHour === null && document.activeElement !== rng) rng.value = String(h.toFixed(1));
        el('twWeatherBtns')?.querySelectorAll('[data-w]').forEach(btn => {
          const wKey = btn.dataset.w;
          const match = wKey === '雾霾' ? (Number(clim.pm25 || 0) >= 75) : (weather.includes(wKey) && Number(clim.pm25 || 0) < 75);
          btn.setAttribute('aria-pressed', String(match));
        });
        syncButlerPlaceholder();
      }
    }

    function syncButlerPlaceholder(activeMember = null) {
      const butlerInp = el('butlerInput');
      if (!butlerInp) return;
      const isGuest = snapshot?.role === 'guest';
      let member = activeMember;
      if (!member && !isGuest && Array.isArray(snapshot?.members)) {
        const ms = snapshot.members;
        member = ms.find(m => m.id === snapshot?.active_member_id) || ms[0] || null;
      }
      const h = getEffectiveHour();
      const greet = (h >= 5 && h < 11) ? '早上好'
        : (h >= 11 && h < 14) ? '中午好'
        : (h >= 14 && h < 18) ? '下午好'
        : '晚上好';
      butlerInp.placeholder = (!isGuest && member?.name)
        ? `${member.name}，${greet}！`
        : `${greet}！`;
    }
    let lastTopologySig = '';

    const privacyVeilGroup = new T.Group();
    scene.add(privacyVeilGroup);
    const veilMat = new T.MeshPhysicalMaterial({
      color: '#e9eff4',
      roughness: 0.42,
      metalness: 0,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: T.DoubleSide
    });

    function rebuildPrivacyVeils() {
      while (privacyVeilGroup.children.length) {
        const ch = privacyVeilGroup.children.pop();
        ch.geometry?.dispose?.();
      }
      if (!localPlan?.rooms) return;
      for (const r of localPlan.rooms) {
        if (!r.restricted || !r.p || r.p.length < 3) continue;
        const pts = r.p.map(([px, py]) => planToWorld(px, py));
        const shape = new T.Shape(pts.map(([wx, wz]) => new T.Vector2(wx, -wz)));
        const geo = new T.ExtrudeGeometry(shape, { depth: 2.15, bevelEnabled: false });
        geo.rotateX(-Math.PI / 2);
        const mesh = new T.Mesh(geo, veilMat);
        mesh.position.y = 0.04;
        privacyVeilGroup.add(mesh);
      }
    }

    function planTopologySig(plan) {
      if (!plan) return '';
      const rSig = (plan.rooms || []).map(r => `${r.id}:${r.restricted ? 1 : 0}`).join(',');
      const wSig = `${plan.walls?.length || 0}:${plan.doors?.length || 0}:${plan.windows?.length || 0}`;
      const iSig = (plan.items || [])
        .map(it => `${it.id}:${it.type}:${it.x}:${it.y}:${it.w || 0}:${it.h || 0}:${it.angle || 0}:${it.mount || ''}`)
        .join('|');
      return `${currentKey}#${rSig}#${wSig}#${iSig}`;
    }

    function makePbrCeilingBulb(worldX, ceilY, worldZ, item) {
      const node = new T.Group();
      node.position.set(worldX, ceilY, worldZ);
      const shape = new T.Group();
      shape.rotation.z = Math.PI;
      shape.position.y = -0.02;
      shape.matrixAutoUpdate = false;
      shape.updateMatrix();
      node.add(shape);

      const diffuser = makeBulbMetalMat();
      diffuser.customProgramCacheKey = () => 'led-bulb-diffuser-v1';
      diffuser.onBeforeCompile = applyBulbShaderHook;

      const isMounted = item.mount === 'ceiling';
      const housing = new T.Mesh(bulbParts[0], sharedBulbMetal);
      const globe = new T.Mesh(bulbParts[1], diffuser);
      housing.castShadow = isMounted; globe.castShadow = isMounted;
      housing.matrixAutoUpdate = false; housing.updateMatrix();
      globe.matrixAutoUpdate = false; globe.updateMatrix();
      shape.add(housing, globe);

      const socket = new T.Mesh(sharedSocketGeo, sharedSocketMat);
      socket.position.y = -0.014;
      socket.matrixAutoUpdate = false;
      socket.updateMatrix();
      node.add(socket);

      const on = Boolean(item.power);
      const lvl = on ? (Number(item.level ?? 65) / 100) : 0;
      const lightColor = LAMP_TINT_MAP[item.color_temp] || '#ffd19b';
      const maxIntensity = isMounted ? 185 : 13.5;

      let light;
      if (isMounted) {
        light = new T.SpotLight(lightColor, lvl * maxIntensity, 9, 1.17, 0.52, 2);
        light.position.y = -0.125;
        light.target.position.y = -3;
        light.castShadow = true;
        light.shadow.mapSize.set(512, 512);
        light.shadow.camera.near = 0.16; light.shadow.camera.far = 9;
        light.shadow.autoUpdate = false;
        light.shadow.needsUpdate = true;
        node.add(light, light.target);
      } else {
        light = new T.PointLight(lightColor, lvl * maxIntensity, 9.2, 1.45);
        light.position.y = -0.16;
        node.add(light);
      }

      diffuser.emissive.set(lightColor);
      diffuser.emissiveIntensity = lvl * 1.35;

      const hit = new T.Mesh(sharedHitGeo, sharedHitMat);
      hit.position.y = -0.06;
      hit.matrixAutoUpdate = false;
      hit.updateMatrix();
      hit.userData.deviceId = item.id;
      node.add(hit);

      const marker = new T.Sprite(new T.SpriteMaterial({
        map: getBadgeTexture(item),
        transparent: true, depthTest: false, depthWrite: false, toneMapped: false
      }));
      marker.position.y = 0.02;
      marker.renderOrder = 6;
      marker.userData.deviceId = item.id;
      node.add(marker);

      deviceNodesGroup.add(node);
      deviceVisuals.set(item.id, {
        node, marker, hit, light, diffuser, maxIntensity,
        tgtIntensity: lvl * maxIntensity,
        tgtEmissive: lvl * 1.35,
        tgtColor: new T.Color(lightColor),
        worldPos: new T.Vector3(worldX, ceilY, worldZ),
        isCeilingBulb: true
      });
    }

    function rebuild3DFromPlan() {
      disposeGroup(deviceNodesGroup);
      deviceVisuals.clear();
      if (!localPlan) return;

      if (!isScanMode()) {
        disposeGroup(customHome);
        customRoomBounds.clear();
        const pts = localPlan.outline?.length ? localPlan.outline : [[0, 0], [800, 0], [800, 520], [0, 520]];
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        customCenter = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
        const wSpan = Math.max(2, (Math.max(...xs) - Math.min(...xs)) / 100);
        const dSpan = Math.max(2, (Math.max(...ys) - Math.min(...ys)) / 100);
        customTotalBounds = new T.Box3(new T.Vector3(-wSpan / 2, 0, -dSpan / 2), new T.Vector3(wSpan / 2, 2.55, dSpan / 2));

        const slab = new T.Mesh(new T.BoxGeometry(wSpan + 0.14, 0.06, dSpan + 0.14), mat('#d5dad6', 0.9));
        slab.position.y = -0.03; slab.receiveShadow = true;
        slab.matrixAutoUpdate = false; slab.updateMatrix();
        customHome.add(slab);

        const zoneTint = { public: '#c8cac0', rest: '#c5c2cb', work: '#bec8ce', guest: '#cbc7bd' };
        for (const r of (localPlan.rooms || [])) {
          if (r.restricted) continue;
          const rxs = r.p.map(p => p[0]), rys = r.p.map(p => p[1]);
          const [x0, z0] = planToWorld(Math.min(...rxs), Math.min(...rys));
          const [x1, z1] = planToWorld(Math.max(...rxs), Math.max(...rys));
          customRoomBounds.set(r.id, new T.Box3(new T.Vector3(x0, 0, z0), new T.Vector3(x1, 2.55, z1)));

          const sh = new T.Shape();
          r.p.forEach(([px, py], i) => {
            const [wx, wz] = planToWorld(px, py);
            if (i === 0) sh.moveTo(wx, -wz); else sh.lineTo(wx, -wz);
          });
          sh.closePath();
          const fg = new T.ShapeGeometry(sh);
          fg.rotateX(-Math.PI / 2);
          const fm = new T.Mesh(fg, mat(zoneTint[r.zone] || '#c6c9bf', 0.88));
          fm.position.y = 0.005; fm.receiveShadow = true;
          fm.matrixAutoUpdate = false; fm.updateMatrix();
          customHome.add(fm);
        }

        const WALL_H = 2.52, WALL_T = 0.11;
        for (const w of (localPlan.walls || [])) {
          const [ax, az] = planToWorld(w.a[0], w.a[1]);
          const [bx, bz] = planToWorld(w.b[0], w.b[1]);
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 0.04) continue;
          const wm = new T.Mesh(new T.BoxGeometry(len + WALL_T * 0.4, WALL_H, WALL_T), structure.wall);
          wm.position.set((ax + bx) / 2, WALL_H / 2, (az + bz) / 2);
          wm.rotation.y = -Math.atan2(bz - az, bx - ax);
          wm.castShadow = true; wm.receiveShadow = true;
          wm.matrixAutoUpdate = false; wm.updateMatrix();
          customHome.add(wm);
        }
        for (const d of (localPlan.doors || [])) {
          const [ax, az] = planToWorld(d.a[0], d.a[1]);
          const [bx, bz] = planToWorld(d.b[0], d.b[1]);
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 0.04) continue;
          const sill = new T.Mesh(new T.BoxGeometry(len, 0.015, 0.16), structure.door);
          sill.position.set((ax + bx) / 2, 0.008, (az + bz) / 2);
          sill.rotation.y = -Math.atan2(bz - az, bx - ax);
          sill.matrixAutoUpdate = false; sill.updateMatrix();
          customHome.add(sill);
        }
        for (const win of (localPlan.windows || [])) {
          const [ax, az] = planToWorld(win.a[0], win.a[1]);
          const [bx, bz] = planToWorld(win.b[0], win.b[1]);
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 0.04) continue;
          const pane = new T.Mesh(new T.BoxGeometry(len, 1.2, 0.05), mat('#97b5be', 0.3, 0.55));
          pane.position.set((ax + bx) / 2, 1.4, (az + bz) / 2);
          pane.rotation.y = -Math.atan2(bz - az, bx - ax);
          pane.matrixAutoUpdate = false; pane.updateMatrix();
          customHome.add(pane);
        }
      }

      for (const it of (localPlan.items || [])) {
        if (isScanMode() && it.type === 'scanned') continue;
        if (isScanMode() && !Object.keys(types[it.type]?.caps || {}).length && !it.id.startsWith('user-')) continue;

        const [wx, wz] = planToWorld(it.x, it.y);
        let ceilY = isScanMode() ? scanCeilingY : 2.48;
        if (isScanMode()) {
          const rm = roomOfPlanItem(it);
          const sr = rm && scanRooms.get(rm.id);
          if (sr) ceilY = sr.bounds.max.y - 0.032;
        }

        if (it.type === 'lamp' || it.type === 'switch') {
          makePbrCeilingBulb(wx, ceilY, wz, it);
        } else if (it.type === 'camera') {
          const rm = roomOfPlanItem(it);
          const rmCenter = rm?.tag ? planToWorld(rm.tag[0], rm.tag[1]) : [0, 0];
          const dx = rmCenter[0] - wx, dz = rmCenter[1] - wz;
          const aimYaw = (Math.hypot(dx, dz) > 0.08) ? Math.atan2(dx, dz) : -((it.angle || 0) * Math.PI) / 180;
          const posY = 1.92;
          const masked = !it.power || it.mode === '隐私遮蔽';
          const node = new T.Group();
          node.position.set(wx, posY, wz);
          node.rotation.y = aimYaw;

          const bodyMat = mat('#f1f5f9', 0.42);
          const darkMat = mat('#1e293b', 0.32);
          const baseMount = new T.Mesh(new T.CylinderGeometry(0.068, 0.085, 0.028, 18), bodyMat);
          baseMount.position.y = -0.08;
          baseMount.castShadow = true;
          const neck = new T.Mesh(new T.CylinderGeometry(0.02, 0.026, 0.08, 12), darkMat);
          neck.position.y = -0.035;
          node.add(baseMount, neck);

          const headGroup = new T.Group();
          const housing = new T.Mesh(new T.BoxGeometry(0.15, 0.125, 0.2), bodyMat);
          housing.castShadow = true; housing.receiveShadow = true;
          const lensRing = new T.Mesh(new T.CylinderGeometry(0.044, 0.048, 0.055, 18), darkMat);
          lensRing.rotation.x = Math.PI / 2;
          lensRing.position.z = 0.092;
          const ledMat = new T.MeshBasicMaterial({ color: !it.power ? '#64748b' : masked ? '#f59e0b' : '#22c55e' });
          const lensLed = new T.Mesh(new T.SphereGeometry(0.015, 10, 10), ledMat);
          lensLed.position.set(0.046, 0.038, 0.098);

          // Translucent 3D camera FOV cone projecting toward room interior
          const coneGeo = new T.ConeGeometry(0.56, 1.45, 4, 1, true);
          coneGeo.rotateY(Math.PI / 4);
          coneGeo.rotateX(-Math.PI / 2);
          coneGeo.translate(0, 0, 0.725);
          const coneMat = new T.MeshBasicMaterial({
            color: '#10b981', transparent: true,
            opacity: it.id === activeDeviceId ? 0.22 : 0.11,
            depthWrite: false, side: T.DoubleSide
          });
          const coneMesh = new T.Mesh(coneGeo, coneMat);
          coneMesh.position.z = 0.11;
          coneMesh.visible = !masked;

          headGroup.add(housing, lensRing, lensLed, coneMesh);
          headGroup.rotation.order = 'YXZ';
          headGroup.rotation.y = -(Number(it.pan ?? 0) * Math.PI) / 180;
          headGroup.rotation.x = masked ? -0.78 : 0.24;
          node.add(headGroup);

          const camHit = new T.Mesh(sharedHitGeo, sharedHitMat);
          camHit.userData.deviceId = it.id;
          housing.userData.deviceId = it.id;
          lensRing.userData.deviceId = it.id;
          node.add(camHit);

          const marker = new T.Sprite(new T.SpriteMaterial({
            map: getBadgeTexture(it),
            transparent: true, depthTest: false, depthWrite: false, toneMapped: false
          }));
          marker.position.y = 0.22;
          marker.renderOrder = 6;
          marker.userData.deviceId = it.id;
          node.add(marker);

          deviceNodesGroup.add(node);
          deviceVisuals.set(it.id, {
            node, marker, hit: camHit, headGroup, lensLed, coneMesh,
            baseYaw: aimYaw,
            worldPos: new T.Vector3(wx, posY, wz),
            isCamera: true,
            isCeilingBulb: false
          });
        } else if (it.type === 'ac') {
          const iw = Math.max(0.58, (it.w || 68) / 100);
          const idp = Math.max(0.18, (it.h || 24) / 100);
          const h3d = 0.22;
          const posY = 2.12;
          const node = new T.Group();
          node.position.set(wx, posY, wz);
          node.rotation.y = -((it.angle || 0) * Math.PI) / 180;

          const bodyMat = new T.MeshStandardMaterial({ color: '#f3f6fa', roughness: 0.45, metalness: 0.05 });
          const boxMesh = new T.Mesh(sharedUnitBoxGeo, bodyMat);
          boxMesh.scale.set(iw, h3d, idp);
          boxMesh.castShadow = true; boxMesh.receiveShadow = true;
          boxMesh.userData.deviceId = it.id;
          node.add(boxMesh);

          const groove = new T.Mesh(sharedUnitBoxGeo, mat('#dbe3ec', 0.6));
          groove.scale.set(iw * 0.96, 0.012, 0.01);
          groove.position.set(0, 0.045, idp * 0.5 + 0.003);
          groove.userData.deviceId = it.id;
          node.add(groove);

          const vent = new T.Mesh(sharedUnitBoxGeo, mat('#24303d', 0.85));
          vent.scale.set(iw * 0.88, 0.036, 0.018);
          vent.position.set(0, -h3d * 0.36, idp * 0.5 + 0.002);
          vent.userData.deviceId = it.id;
          node.add(vent);

          const acLouver = new T.Group();
          acLouver.position.set(0, -h3d * 0.42, idp * 0.5 + 0.008);
          const louverBlade = new T.Mesh(sharedUnitBoxGeo, mat('#e7edf4', 0.48));
          louverBlade.scale.set(iw * 0.88, 0.038, 0.010);
          louverBlade.position.set(0, 0.015, 0);
          louverBlade.userData.deviceId = it.id;
          acLouver.add(louverBlade);
          acLouver.rotation.x = it.power ? 0.82 : 0;
          node.add(acLouver);

          const ledHex = acLedColorHex(it);
          const acLedMat = new T.MeshBasicMaterial({ color: ledHex });
          const acLed = new T.Mesh(sharedUnitBoxGeo, acLedMat);
          acLed.scale.set(0.032, 0.012, 0.012);
          acLed.position.set(iw * 0.36, -0.02, idp * 0.5 + 0.006);
          node.add(acLed);

          const marker = new T.Sprite(new T.SpriteMaterial({
            map: getBadgeTexture(it), transparent: true, depthTest: false, depthWrite: false, toneMapped: false
          }));
          marker.position.y = h3d / 2 + 0.14;
          marker.renderOrder = 6;
          marker.userData.deviceId = it.id;
          node.add(marker);

          deviceNodesGroup.add(node);
          deviceVisuals.set(it.id, {
            node, marker, hit: boxMesh, acLouver, acLed,
            tgtAcLouver: it.power ? 0.82 : 0,
            worldPos: new T.Vector3(wx, posY, wz),
            isCeilingBulb: false
          });
        } else {
          const tspec = types[it.type] || {};
          const hasCaps = Object.keys(tspec.caps || {}).length > 0;
          const iw = Math.max(0.22, (it.w || tspec.w || 45) / 100);
          const idp = Math.max(0.22, (it.h || tspec.h || 40) / 100);
          const h3d = it.type === 'ac' ? 0.26 : it.type === 'curtain' ? 2.05 : Math.max(0.18, (tspec.height3d || 62) / 100);
          const posY = it.type === 'ac' ? 2.05 : it.type === 'curtain' ? 1.12 : h3d / 2;

          let bodyHex = tspec.color || '#cbd5e1';
          if (it.type === 'ac') bodyHex = it.power ? (it.mode === '制热' ? '#f6cfa7' : '#b8dfee') : '#dce3e6';
          if (it.type === 'curtain') bodyHex = '#9bbab7';

          const widthFactor = it.type === 'curtain' ? Math.max(0.18, 1 - (Number(it.position ?? 50) / 100) * 0.8) : 1;
          const node = new T.Group();
          node.position.set(wx, posY, wz);
          node.rotation.y = -((it.angle || 0) * Math.PI) / 180;

          const boxMesh = new T.Mesh(sharedUnitBoxGeo, mat(bodyHex, 0.72));
          boxMesh.scale.set(iw * widthFactor, h3d, idp);
          boxMesh.castShadow = true; boxMesh.receiveShadow = true;
          boxMesh.userData.deviceId = it.id;
          node.add(boxMesh);

          let marker = null;
          if (hasCaps) {
            marker = new T.Sprite(new T.SpriteMaterial({
              map: getBadgeTexture(it), transparent: true, depthTest: false, depthWrite: false, toneMapped: false
            }));
            marker.position.y = h3d / 2 + 0.15;
            marker.renderOrder = 6;
            marker.userData.deviceId = it.id;
            node.add(marker);
          }

          deviceNodesGroup.add(node);
          deviceVisuals.set(it.id, {
            node, marker, hit: boxMesh, boxMesh, baseW: iw,
            tgtScaleX: iw * widthFactor,
            tgtBodyColor: new T.Color(bodyHex),
            worldPos: new T.Vector3(wx, posY, wz),
            isCeilingBulb: false
          });
        }
      }

      rebuildPrivacyVeils();
      layoutRoomLabels();
      lastTopologySig = planTopologySig(localPlan);
      updateSelectionRing(true);
      markShadowDirty();
      repaint();
    }

    function sync3DStatesFromPlan() {
      if (!localPlan) return;
      for (const it of (localPlan.items || [])) {
        const vis = deviceVisuals.get(it.id);
        if (!vis) continue;
        if (vis.marker) vis.marker.material.map = getBadgeTexture(it);
        if (it.type === 'lamp' || it.type === 'switch') {
          const on = Boolean(it.power);
          const lvl = on ? (Number(it.level ?? 65) / 100) : 0;
          const hex = LAMP_TINT_MAP[it.color_temp] || '#ffd19b';
          const todBoost = currentAtmosphere.lampBoost;
          vis.tgtIntensity = lvl * (vis.maxIntensity || 7.8) * todBoost;
          vis.tgtEmissive = lvl * (todBoost > 1.8 ? 1.85 : 1.35);
          vis.tgtColor.set(hex);
          if (reduced.matches) {
            vis.light.intensity = vis.tgtIntensity;
            vis.diffuser.emissiveIntensity = vis.tgtEmissive;
            vis.light.color.copy(vis.tgtColor);
            vis.diffuser.emissive.copy(vis.tgtColor);
          }
        } else if (vis.isCamera && vis.headGroup) {
          const masked = !it.power || it.mode === '隐私遮蔽';
          vis.headGroup.rotation.y = -(Number(it.pan ?? 0) * Math.PI) / 180;
          vis.headGroup.rotation.x = masked ? -0.78 : 0.24;
          if (vis.coneMesh) {
            vis.coneMesh.visible = !masked;
            vis.coneMesh.material.opacity = (it.id === activeDeviceId) ? 0.22 : 0.11;
          }
          if (vis.lensLed) vis.lensLed.material.color.set(!it.power ? '#64748b' : masked ? '#f59e0b' : '#22c55e');
        } else if (vis.acLouver) {
          vis.tgtAcLouver = it.power ? 0.82 : 0;
          if (vis.acLed) vis.acLed.material.color.set(acLedColorHex(it));
          if (reduced.matches) vis.acLouver.rotation.x = vis.tgtAcLouver;
        } else if (vis.boxMesh) {
          const tspec = types[it.type] || {};
          let bodyHex = tspec.color || '#cbd5e1';
          if (it.type === 'ac') bodyHex = it.power ? (it.mode === '制热' ? '#f6cfa7' : '#b8dfee') : '#dce3e6';
          if (it.type === 'curtain') bodyHex = '#9bbab7';
          const wf = it.type === 'curtain' ? Math.max(0.18, 1 - (Number(it.position ?? 50) / 100) * 0.8) : 1;
          vis.tgtScaleX = (vis.baseW || 0.45) * wf;
          vis.tgtBodyColor.set(bodyHex);
          if (reduced.matches) {
            vis.boxMesh.scale.x = vis.tgtScaleX;
            vis.boxMesh.material.color.copy(vis.tgtBodyColor);
          }
        }
      }
      markShadowDirty();
      updateSelectionRing();
      if (reduced.matches) repaint();
      else startFxLoop();
    }

    function updateSelectionRing(instant = false) {
      const vis = activeDeviceId && deviceVisuals.get(activeDeviceId);
      if (vis && !closeupBulbId) {
        const wasHidden = !selRing.visible;
        selRing.visible = true;
        ringAnim.tx = vis.worldPos.x;
        ringAnim.tz = vis.worldPos.z;
        if (instant || wasHidden || !ringAnim.initialized || reduced.matches) {
          ringAnim.x = ringAnim.tx;
          ringAnim.z = ringAnim.tz;
          ringAnim.initialized = true;
          ringAnim.pulse = (instant || reduced.matches) ? 0 : 0.75;
          selRing.position.set(ringAnim.x, 0.018, ringAnim.z);
          if (!instant && !reduced.matches) startFxLoop();
        } else if (Math.hypot(ringAnim.tx - ringAnim.x, ringAnim.tz - ringAnim.z) > 0.01) {
          ringAnim.pulse = 1;
          startFxLoop();
        }
      } else {
        selRing.visible = false;
      }
    }

    function preview3DDeviceValue(item, capKey, numVal) {
      const vis = deviceVisuals.get(item.id);
      if (!vis) return;
      if (capKey === 'level' && vis.light && vis.diffuser) {
        const lvl = Math.max(0, Math.min(1, numVal / 100));
        const ti = lvl * (vis.maxIntensity || 7.8);
        vis.light.intensity = ti;
        vis.tgtIntensity = ti;
        vis.diffuser.emissiveIntensity = lvl * 1.35;
        vis.tgtEmissive = lvl * 1.35;
        repaint();
      } else if (capKey === 'position' && vis.boxMesh) {
        const sx = (vis.baseW || 0.45) * Math.max(0.18, 1 - (Math.max(0, Math.min(100, numVal)) / 100) * 0.8);
        vis.boxMesh.scale.x = sx;
        vis.tgtScaleX = sx;
        repaint();
      } else if (capKey === 'pan' && vis.isCamera && vis.headGroup) {
        vis.headGroup.rotation.y = -(Number(numVal) * Math.PI) / 180;
        repaint();
        scheduleCamFeedRefresh(item, numVal);
      }
    }

    function syncScanFinishes() {
      scanObjects.visible = showScanObjects;
      markShadowDirty();
      for (const m of scanObjects.children) {
        const { original, tint } = m.userData;
        if (colorScanByCategory && tint) m.material.color.set(tint);
        else m.material.color.copy(original);
      }
      repaint();
    }

    function bulbPlacementError(worldPt) {
      if (!worldPt || !livingScan) return '请点选客厅内部地面';
      const poly = livingScan.outline;
      let inside = false, clearance = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const [x, y] = poly[i], [a, b] = poly[(i + 1) % poly.length];
        if ((y > worldPt.z) !== (b > worldPt.z) && worldPt.x < ((a - x) * (worldPt.z - y)) / (b - y) + x) inside = !inside;
        const d = (a - x) ** 2 + (b - y) ** 2;
        const t = d ? Math.max(0, Math.min(1, ((worldPt.x - x) * (a - x) + (worldPt.z - y) * (b - y)) / d)) : 0;
        clearance = Math.min(clearance, Math.hypot(worldPt.x - x - t * (a - x), worldPt.z - y - t * (b - y)));
      }
      if (!inside || clearance < 0.16) return '请离墙面至少 16 厘米';
      const mounted = (localPlan?.items || []).filter(o => o.mount === 'ceiling');
      if (mounted.length >= 4) return '客厅最多安装 4 盏吸顶灯';
      for (const m of mounted) {
        const [mx, mz] = planToWorld(m.x, m.y);
        if (Math.hypot(mx - worldPt.x, mz - worldPt.z) < 0.28) return `离「${m.name}」过近`;
      }
      return '';
    }

    // ==========================================================================
    // Avatar Walking (`walk.js`)
    // ==========================================================================
    const MEMBER_COAT_HEX = {
      blue: '#2d6bc4',
      rose: '#c74a7a',
      amber: '#c97b2b',
      mint: '#248a6b',
      indigo: '#5558c8',
      violet: '#7f4ec4'
    };

    function ensureWalker() {
      if (!isScanMode() || !window.createRoomWalker) return null;
      if (!walker) walker = window.createRoomWalker(T, source, scanHome);
      return walker;
    }

    function getActiveResident() {
      const aid = snapshot?.active_member_id;
      if (aid !== undefined && aid !== null && residentActors.has(String(aid))) {
        return residentActors.get(String(aid));
      }
      return residentActors.values().next().value || null;
    }

    function activeResidentRoom() {
      const r = getActiveResident();
      return r?.actor?.avatar?.visible ? (r.roomId || null) : null;
    }

    function clearWasdWalk() {
      if (wasdFrame) { cancelAnimationFrame(wasdFrame); wasdFrame = 0; }
      wasdLast = null;
      wasdBlend = 0;
      keysDown.clear();
      for (const entry of residentActors.values()) {
        entry.actor.stride(entry.strideDist, 0);
      }
    }

    function pickInitialMemberRoom(mb, idx, usedCounts) {
      if (mb.presence === 'sleeping' && mb.bedroom) return mb.bedroom;
      const candidates = [
        ...(Array.isArray(mb.preferred_rooms) ? mb.preferred_rooms : []),
        mb.bedroom,
        ['living', 'study', 'second_bed', 'dining', 'kitchen', 'entry'][idx % 6]
      ].filter(Boolean);
      const validIds = new Set((localPlan?.rooms || []).filter(r => !r.restricted).map(r => r.id));
      for (const rid of candidates) {
        if (validIds.has(rid) && !usedCounts.get(rid)) return rid;
      }
      for (const rid of candidates) {
        if (validIds.has(rid)) return rid;
      }
      return 'living';
    }

    function syncResidentActors() {
      if (!isScanMode() || !snapshot || !Array.isArray(snapshot.members) || snapshot.role === 'guest') {
        clearWasdWalk();
        for (const entry of residentActors.values()) {
          entry.actor.avatar.visible = false;
        }
        return;
      }
      const w = ensureWalker();
      if (!w) return;
      const members = snapshot.members;
      const activeId = String(snapshot.active_member_id ?? members[0]?.id ?? '');
      const nextIds = new Set(members.map(m => String(m.id)));

      for (const [id, entry] of residentActors) {
        if (!nextIds.has(id)) {
          entry.actor.dispose();
          residentActors.delete(id);
        }
      }

      const roomSlotCounts = new Map();
      for (const entry of residentActors.values()) {
        if (entry.actor.avatar.visible && entry.roomId) {
          roomSlotCounts.set(entry.roomId, (roomSlotCounts.get(entry.roomId) || 0) + 1);
        }
      }

      members.forEach((mb, idx) => {
        const id = String(mb.id);
        const colorHex = MEMBER_COAT_HEX[mb.avatar_color] || '#2d6bc4';
        let entry = residentActors.get(id);
        if (!entry) {
          const rid = pickInitialMemberRoom(mb, idx, roomSlotCounts);
          const slotIdx = roomSlotCounts.get(rid) || 0;
          roomSlotCounts.set(rid, slotIdx + 1);
          const actor = w.createResident({ id, name: mb.name, colorHex, roleTag: mb.role_tag || 'adult' });
          const spot = w.roomSpot(rid, slotIdx);
          actor.avatar.position.copy(spot);
          actor.avatar.rotation.y = ((idx * 1.4) % (Math.PI * 2)) - Math.PI;
          entry = { id, actor, roomId: rid, strideDist: 0 };
          residentActors.set(id, entry);
        } else {
          entry.actor.setIdentity(mb.name, colorHex);
        }
        const atHome = mb.presence !== 'away';
        entry.actor.avatar.visible = atHome;
        entry.actor.setActive(id === activeId);
      });
    }

    function stepWasdWalk(now) {
      if (!isScanMode() || snapshot?.role === 'guest') {
        clearWasdWalk();
        return;
      }
      const activeEntry = getActiveResident();
      if (!activeEntry || !activeEntry.actor.avatar.visible) {
        clearWasdWalk();
        return;
      }
      const dt = wasdLast === null ? 1 / 60 : Math.min(0.05, Math.max(0.004, (now - wasdLast) / 1000));
      wasdLast = now;

      const fwd = (keysDown.has('KeyW') || keysDown.has('ArrowUp') ? 1 : 0)
        - (keysDown.has('KeyS') || keysDown.has('ArrowDown') ? 1 : 0);
      const right = (keysDown.has('KeyD') || keysDown.has('ArrowRight') ? 1 : 0)
        - (keysDown.has('KeyA') || keysDown.has('ArrowLeft') ? 1 : 0);

      if (fwd !== 0 || right !== 0) {
        if (!walkFollowActive) {
          walkFollowActive = true;
          zoom = 1;
          selectedRoom = null;
          expandedDeviceId = null;
          focusPoint = null;
          closeupBulbId = null;
          passage.visible = false;
        }
        const w = ensureWalker();
        const camYaw = plan2D ? 0 : state.yaw;
        const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);
        const rx = Math.cos(camYaw), rz = -Math.sin(camYaw);
        let vx = fx * fwd + rx * right;
        let vz = fz * fwd + rz * right;
        const norm = Math.hypot(vx, vz) || 1;
        vx /= norm;
        vz /= norm;

        wasdBlend = Math.min(1, wasdBlend + dt * 7.5);
        const stepLen = 2.05 * wasdBlend * dt;
        const pos = activeEntry.actor.avatar.position;
        const oldX = pos.x, oldZ = pos.z;
        const moved = w ? w.moveWithSlide(pos, vx * stepLen, vz * stepLen) : false;
        const distMoved = moved ? Math.hypot(pos.x - oldX, pos.z - oldZ) : 0;

        const targetYaw = Math.atan2(vx, vz);
        activeEntry.actor.avatar.rotation.y += wrap(targetYaw - activeEntry.actor.avatar.rotation.y) * (1 - Math.exp(-dt * 14));
        activeEntry.strideDist += distMoved;
        activeEntry.actor.stride(activeEntry.strideDist, moved ? wasdBlend : wasdBlend * 0.35);

        if (w) {
          const prevRoom = activeEntry.roomId;
          const nextRoom = w.room(pos, prevRoom);
          if (nextRoom && nextRoom !== prevRoom) {
            activeEntry.roomId = nextRoom;
            const stillInPrev = [...residentActors.values()].some(
              e => e !== activeEntry && e.actor.avatar.visible && e.roomId === prevRoom
            );
            api.environment(currentKey, { room: nextRoom, occupied: true })
              .then(s => applySnapshot(s, false)).catch(() => {});
            if (prevRoom && !stillInPrev) {
              api.environment(currentKey, { room: prevRoom, occupied: false })
                .then(s => applySnapshot(s, false)).catch(() => {});
            }
          }
        }

        move({ speed: 9.5 });
        repaint();
        wasdFrame = requestAnimationFrame(stepWasdWalk);
        return;
      }

      wasdBlend = Math.max(0, wasdBlend - dt * 10);
      activeEntry.actor.stride(activeEntry.strideDist, wasdBlend);
      repaint();
      if (wasdBlend > 0.01) {
        wasdFrame = requestAnimationFrame(stepWasdWalk);
      } else {
        wasdFrame = 0;
        wasdLast = null;
        activeEntry.actor.stride(activeEntry.strideDist, 0);
        repaint();
      }
    }

    // ==========================================================================
    // Camera & UI State Sync
    // ==========================================================================
    function unfocusBulb() {
      if (!focusPoint && !closeupBulbId) return;
      focusPoint = null; closeupBulbId = null;
      updateSelectionRing();
      renderDevices();
      move({ speed: 11 });
    }

    function cancelInstall() {
      installingBulb = false;
      cursorGroup.visible = false;
      canvas.classList.remove('is-installing');
      el('bulbNotice').textContent = '';
      repaint();
    }

    function startInstallBulb() {
      if (!isScanMode()) { showToast('仅客厅吊顶支持安装吸顶灯', true); return; }
      walkFollowActive = false;
      cancelDevicePlacement();
      unfocusBulb();
      installingBulb = true;
      canvas.classList.add('is-installing');
      el('bulbNotice').textContent = '点击客厅地面安装吸顶灯（按 Esc 取消）';
      selectedRoom = 'living'; zoom = 1; passage.visible = false;
      syncUI();
      move({ speed: 12 });
      showToast('点击客厅位置安装吸顶灯');
    }

    function lookAtRoom(id, door = null) {
      cancelInstall();
      unfocusBulb();
      walkFollowActive = false;
      selectedRoom = id;
      expandedDeviceId = null;
      zoom = 1;
      if (!id) { yaw3 = YAW; tilt3 = ANGLE; }
      passage.visible = Boolean(door && isScanMode());
      if (door && isScanMode()) {
        passage.rotation.set(-Math.PI / 2, 0, Math.atan2(-door.t[1], door.t[0]));
        passage.position.copy(door.mid); passage.position.y = 0.018;
        passage.scale.set(door.w * 0.94, door.depth + 0.17, 1);
      }
      if (id && localPlan) {
        const rmDev = localPlan.items.find(it => {
          if (!Object.keys(types[it.type]?.caps || {}).length) return false;
          return roomOfPlanItem(it)?.id === id || (id === 'living' && it.mount === 'ceiling');
        });
        if (rmDev) activeDeviceId = rmDev.id;
      }
      updateSelectionRing();
      syncUI();
      updateURL();
      move({ speed: door ? 8.4 : 10.4 });
    }

    function setView2D(to2D) {
      if (plan2D === to2D && !focusPoint) return;
      unfocusBulb();
      plan2D = to2D;
      syncUI();
      updateURL();
      move({ speed: 11.5 });
    }

    function shortRoomLabel(r) {
      if (SHORT_ROOM[r.id]) return SHORT_ROOM[r.id];
      return r.name.length > 3 ? r.name.slice(0, 2) : r.name;
    }

    function shortStateText(it) {
      const dOv = snapshot?.device_overrides?.[it.id];
      const rm = roomOfPlanItem(it);
      const inGrace = rm && snapshot?.grace_rooms?.[rm.id] !== undefined && it.type === 'lamp' && it.power;
      let base = '';
      if (it.type === 'lamp') base = it.power ? `${it.level ?? 65}%` : '关闭';
      else if (it.type === 'ac') base = it.power ? (it.mode === '送风' ? '送风' : `${it.target ?? 26}°`) : '关闭';
      else if (it.type === 'curtain') {
        const p = Number(it.position ?? 0);
        base = p <= 3 ? '已关' : p >= 97 ? '全开' : `${p}%`;
      } else if (it.type === 'camera') {
        base = !it.power ? '已休眠' : (it.mode || '实时看护');
      } else if (it.type === 'lock' || ('locked' in it && !('power' in it))) {
        base = it.locked ? '已上锁' : '已开锁';
      } else if ('power' in it) {
        if (!it.power) base = '关闭';
        else if (it.type === 'floor_heat' && it.heat_temp != null) base = `${it.heat_temp}°`;
        else if ((it.type === 'dehumidifier' || it.type === 'humidifier') && it.target_rh != null) base = `${it.target_rh}%`;
        else if (it.type === 'purifier' && it.fan_level != null) base = `${it.fan_level}档`;
        else if (it.type === 'fan' && it.fan_speed != null) base = `${it.fan_speed}档`;
        else if (it.type === 'speaker') base = it.mute ? '静音' : `音量 ${it.volume ?? 45}%`;
        else if (it.type === 'vacuum') base = it.mode || '清扫中';
        else base = '开启';
      }

      if (inGrace) return `${base} · 即将关`;
      if (dOv) return `${base} · 手动`;
      return base;
    }

    function isItemOn(it) {
      if ('power' in it) return Boolean(it.power);
      if ('locked' in it) return !Boolean(it.locked);
      if ('position' in it) return Number(it.position ?? 0) > 5;
      return false;
    }

    function itemOrb(it) {
      if (it.type === 'lamp') return { cls: 'is-lamp', svg: ICONS.bulb };
      if (it.type === 'ac') {
        if (it.mode === '制热') return { cls: 'is-ac-heat', svg: ICONS.flame };
        if (it.mode === '除湿') return { cls: 'is-ac-dry', svg: ICONS.droplet };
        if (it.mode === '送风') return { cls: 'is-ac-fan', svg: ICONS.wind };
        return { cls: 'is-ac-cool', svg: ICONS.snow };
      }
      if (it.type === 'curtain') return { cls: 'is-curtain', svg: ICONS.curtain };
      if (it.type === 'camera') return { cls: 'is-camera', svg: ICONS.camera };
      if (it.type === 'lock') return { cls: 'is-lock', svg: ICONS.lock };
      if (it.type === 'fan' || it.type === 'purifier') return { cls: 'is-fan', svg: ICONS.fan };
      if (it.type === 'outlet') return { cls: 'is-outlet', svg: ICONS.outlet };
      if (it.type === 'speaker') return { cls: 'is-media', svg: ICONS.speaker };
      return { cls: 'is-generic', svg: ICONS.power };
    }

    let prevTilesKey = '';
    let prevCtrlSchemaKey = '';
    let prevThermoVal = null;

    let memberStripMarkup = '';

    function syncUI() {
      el('orbitView').setAttribute('aria-pressed', String(!plan2D));
      el('topView').setAttribute('aria-pressed', String(plan2D));
      syncResidentActors();

      const titles = { house: '我的家', apartment: '三居室', custom: '空白户型' };
      el('homeTitleText').textContent = titles[currentKey] || '我的家';

      const isGuest = snapshot?.role === 'guest';
      const gBanner = el('guestBanner');
      if (gBanner) {
        if (isGuest) {
          const gp = snapshot?.guest_pass;
          const expTxt = gp?.expires_at
            ? `有效至 ${new Date(gp.expires_at * 1000).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
            : '访客模式';
          const wifiTxt = gp?.wifi_note ? ` · Wi-Fi ${gp.wifi_note}` : '';
          gBanner.innerHTML = `
            <span class="guest-banner-txt">欢迎来做客${esc(wifiTxt)} · ${esc(expTxt)}</span>
            <div class="ctrl-sub-row" style="gap:5px">
              <button type="button" class="guest-req-btn" id="guestQuickReqBtn">临时申请</button>
              <button type="button" class="guest-req-btn" id="guestExitBtn">退出访客</button>
            </div>`;
          gBanner.hidden = false;
          const exitBtn = el('guestExitBtn');
          if (exitBtn) {
            exitBtn.onclick = async () => {
              const ok = await api.enterFamily();
              if (ok) {
                const rb = el('replyBubble');
                if (rb) { rb.hidden = true; rb.innerHTML = ''; }
                applySnapshot(await api.get(currentKey), false);
              }
            };
          }
          const rqBtn = el('guestQuickReqBtn');
          if (rqBtn) {
            rqBtn.onclick = async () => {
              const livingAc = localPlan?.items.find(x => x.type === 'ac');
              const reqBody = livingAc
                ? { summary: `将${livingAc.name}临时调至 21°C`, actions: [{ deviceId: livingAc.id, capability: 'power', value: true }, { deviceId: livingAc.id, capability: 'target', value: 21 }] }
                : { summary: '临时开启公共区全亮照明', actions: localPlan.items.filter(x => x.type === 'lamp').slice(0, 1).map(x => ({ deviceId: x.id, capability: 'power', value: true })) };
              try {
                const res = await api.requestGuestAction(currentKey, reqBody);
                applySnapshot(res.snapshot, false);
                showToast('已发送申请，等待主人确认');
              } catch (err) { showToast(err.message, true); }
            };
          }
        } else {
          gBanner.hidden = true;
        }
      }
      el('sceneStrip').hidden = isGuest;

      // Scenes: 4 High-Frequency Anchors + Any Pinned Custom Scenes (Avatar Icon + Name)
      const scenes = snapshot?.scenes || {};
      const pinnedCustom = Object.keys(scenes).filter(k => !scenes[k]?.builtin && scenes[k]?.pinned).slice(0, 2);
      const sOrder = ['normal', 'arriving', 'away', 'sleep', ...pinnedCustom];
      const sNames = { normal: '日常', arriving: '快到家', home: '回家', away: '离家', sleep: '睡眠' };
      const sceneAvatarHTML = sid => {
        if (sid === 'normal') {
          return '<span class="scene-av is-normal" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></span>';
        }
        if (sid === 'arriving' || sid === 'home') {
          return '<span class="scene-av is-arriving" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-6h6v6"/></svg></span>';
        }
        if (sid === 'away') {
          return '<span class="scene-av is-away" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></span>';
        }
        if (sid === 'sleep') {
          return '<span class="scene-av is-sleep" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg></span>';
        }
        return '<span class="scene-av is-custom" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.4L18.2 9l-4.4 1.8L12 15.2l-1.8-4.4L5.8 9l4.4-1.6z"/></svg></span>';
      };
      const members = (snapshot?.role !== 'guest' && Array.isArray(snapshot?.members)) ? snapshot.members : [];
      const activeMember = members.find(m => m.id === snapshot?.active_member_id) || members[0] || null;
      let effectiveSceneMode = snapshot?.mode || 'normal';
      if (members.length > 1 && activeMember) {
        if (activeMember.presence === 'away') effectiveSceneMode = 'away';
        else if (activeMember.presence === 'arriving') effectiveSceneMode = 'arriving';
        else if (activeMember.sleeping) effectiveSceneMode = 'sleep';
      }
      const sceneStrip = el('sceneStrip');
      const curSceneBtns = [...sceneStrip.querySelectorAll('button[data-scene]')];
      if (curSceneBtns.length === sOrder.length && curSceneBtns.every((b, i) => b.dataset.scene === sOrder[i])) {
        curSceneBtns.forEach(b => {
          const sid = b.dataset.scene;
          const label = sNames[sid] || scenes[sid]?.name || sid;
          const lblEl = b.querySelector('.scene-lbl');
          if (lblEl) lblEl.textContent = label;
          else b.innerHTML = `${sceneAvatarHTML(sid)}<span class="scene-lbl">${esc(label)}</span>`;
          b.setAttribute('aria-pressed', String(effectiveSceneMode === sid));
        });
      } else {
        sceneStrip.classList.remove('has-pill-thumb');
        sceneStrip.innerHTML = sOrder.map(sid => {
          const label = sNames[sid] || scenes[sid]?.name || sid;
          return `<button type="button" data-scene="${esc(sid)}" aria-pressed="${effectiveSceneMode === sid}">${sceneAvatarHTML(sid)}<span class="scene-lbl">${esc(label)}</span></button>`;
        }).join('');
      }
      const heroDock = el('userHeroDock');
      const heroBtn = el('activeUserBtn');
      const heroPeers = el('userHeroPeers');
      const butlerInp = el('butlerInput');
      const avatarMarkup = mb => mb.avatar_url
        ? `<img class="user-hero-img" src="${esc(mb.avatar_url)}" alt="${esc(mb.name)}" decoding="async">`
        : `<span class="tv-av is-hero tv-av-${esc(mb.avatar_color || 'blue')}"><span>${esc(memberInitial(mb))}</span></span>`;
      if (heroDock && heroBtn) {
        if (activeMember) {
          const others = members.filter(m => String(m.id) !== String(activeMember.id));
          const heroSig = [activeMember, ...others].map(m => `${m.id}:${m.name}:${m.avatar_url || ''}:${m.avatar_color || ''}`).join('|');
          if (heroSig !== lastHeroSig) {
            lastHeroSig = heroSig;
            heroBtn.innerHTML = `
              <span class="user-hero-ring">${avatarMarkup(activeMember)}</span>
              <span class="user-av-tag">${esc(activeMember.name)}</span>`;
            heroBtn.setAttribute('aria-label', `当前成员 ${activeMember.name}，点击展开切换成员`);
            if (heroPeers) {
              heroPeers.innerHTML = others.map(mb => `
                <button type="button" class="user-peer-btn" data-pick-member="${esc(mb.id)}" role="option" aria-selected="false" aria-label="切换为 ${esc(mb.name)}" title="${esc(mb.name)}">
                  <span class="user-hero-ring">${avatarMarkup(mb)}</span>
                  <span class="user-av-tag">${esc(mb.name)}</span>
                </button>`).join('');
            }
          }
          heroDock.hidden = false;
        } else {
          lastHeroSig = '';
          setMemberDockOpen(false);
          heroDock.hidden = true;
          heroBtn.innerHTML = '';
          if (heroPeers) heroPeers.innerHTML = '';
        }
      }
      syncButlerPlaceholder(activeMember);

      // Rooms (For guests, quietly omit restricted rooms so there are zero awkward locked buttons!)
      if (localPlan) {
        const roomList = el('roomList');
        const visRooms = isGuest ? localPlan.rooms.filter(r => !r.restricted) : localPlan.rooms;
        const expectedRooms = ['__all__', ...visRooms.map(r => r.id)];
        const curRoomBtns = [...roomList.querySelectorAll('button[data-room]')];
        if (curRoomBtns.length === expectedRooms.length && curRoomBtns.every((b, i) => b.dataset.room === expectedRooms[i])) {
          curRoomBtns.forEach((b, i) => {
            if (i === 0) b.setAttribute('aria-pressed', String(!selectedRoom));
            else {
              const r = visRooms[i - 1];
              b.setAttribute('aria-pressed', String(selectedRoom === r.id));
              b.disabled = Boolean(r.restricted);
            }
          });
        } else {
          const whole = `<button type="button" data-room="__all__" aria-pressed="${!selectedRoom}">全屋</button>`;
          const rms = visRooms.map(r =>
            `<button type="button" data-room="${esc(r.id)}" aria-pressed="${selectedRoom === r.id}" ${r.restricted ? 'disabled' : ''}>${esc(shortRoomLabel(r))}</button>`
          ).join('');
          roomList.innerHTML = whole + rms;
        }

        const neighbors = isScanMode() && selectedRoom ? scanRooms.get(selectedRoom)?.neighbors : null;
        el('adjacent').hidden = !neighbors?.size;
        if (neighbors?.size) {
          el('roomLinks').innerHTML = [...neighbors].map(([nid]) => {
            const rObj = localPlan.rooms.find(x => x.id === nid);
            if (rObj?.restricted) return '';
            return `<button type="button" data-portal-to="${esc(nid)}">${esc(SHORT_ROOM[nid] || nid)}</button>`;
          }).join('');
        }
      }

      renderDevices();
      renderTakeoverBar();
      const mgBtn = el('manageBtn');
      if (mgBtn) mgBtn.hidden = !snapshot?.permissions?.canEditLayout;
      const mrBtn = el('moreMenuBtn');
      if (mrBtn) mrBtn.hidden = !isScanMode() && !snapshot?.permissions?.canEditLayout;
      manageStudio?.refresh();
      syncSlidingPills();
    }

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
      const bar = el('takeoverBar');
      if (!bar || !snapshot || !localPlan) return;
      const graceRooms = snapshot.grace_rooms || {};
      const activeItem = localPlan.items.find(x => x.id === activeDeviceId);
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

      // Priority 1: Soft Pre-Dim Grace Warning (Only When Lights Are About to Auto-Off)
      const graceRid = (focusRid && graceRooms[focusRid] !== undefined) ? focusRid : Object.keys(graceRooms)[0];
      if (graceRid) {
        const rObj = localPlan.rooms.find(r => r.id === graceRid);
        if (rObj && !rObj.restricted) {
          renderOsNotif(bar, {
            tone: 'blue',
            title: '灯光提示',
            body: `${shortRoomLabel(rObj)}即将关灯`,
            actionsHTML: `<button type="button" class="is-primary" data-hold-room="${esc(graceRid)}">暂不关灯</button>`
          });
          return;
        }
      }

      // Priority 1.5: Active Temporary Activity Scene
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
      const schemaKey = item.type === 'camera'
        ? `${item.id}|camera|${camActive ? 1 : 0}|${canRemove ? 1 : 0}|ov${hasOvRow ? 1 : 0}`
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
            track.style.setProperty('--pct', `${lvl}%`);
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
          const fanOnly = item.mode === '送风';
          const targetT = Number(item.target ?? 26);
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
          if (track) track.style.setProperty('--pct', `${pos}%`);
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
            track.style.setProperty('--pct', `${pct}%`);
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
        targetEl.querySelectorAll('[data-drag-cap]').forEach(track => {
          const ck = track.dataset.dragCap;
          const dom = caps[ck] || [0, 100];
          const meta = capMeta[ck] || {};
          const unit = meta.unit || '';
          const val = Number(item[ck] ?? dom[0]);
          const pct = Math.round(((val - dom[0]) / Math.max(1, dom[1] - dom[0])) * 100);
          track.style.setProperty('--pct', `${pct}%`);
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
            ? (cur ? (meta.true_label || '已上锁 · 点击开锁') : (meta.false_label || '已开锁 · 点击上锁'))
            : `${lbl} · ${cur ? '已开' : '已关'}`;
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
          <div class="thick-slider" data-drag-cap="level" data-min="1" data-max="100" data-unit="%" style="--pct:${lvl}%;--fill-grad:${gradMap[item.color_temp] || gradMap['暖白']}">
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
        const fanOnly = item.mode === '送风';
        const targetT = Number(item.target ?? 26);
        const modes = caps.mode || ['制冷', '制热', '除湿', '送风'];
        const speeds = caps.fan_speed || ['静音', '自动', '强风'];
        targetEl.innerHTML = `
          <div class="thermo-row ${fanOnly ? 'is-locked' : ''}">
            <button type="button" class="step-btn" data-step-cap="target" data-step-delta="-1" ${(busy || fanOnly || targetT <= 16) ? 'disabled' : ''}>−</button>
            <span class="thermo-num" id="val-target">${targetT}°</span>
            <button type="button" class="step-btn" data-step-cap="target" data-step-delta="1" ${(busy || fanOnly || targetT >= 30) ? 'disabled' : ''}>+</button>
          </div>
          <div class="seg-bar">
            ${modes.map(m => `<button type="button" data-enum-cap="mode" data-enum-val="${esc(m)}" aria-pressed="${item.mode === m}" ${busy ? 'disabled' : ''}>${esc(m)}</button>`).join('')}
          </div>
          <div class="seg-bar">
            ${speeds.map(s => `<button type="button" data-enum-cap="fan_speed" data-enum-val="${esc(s)}" aria-pressed="${item.fan_speed === s}" ${busy ? 'disabled' : ''}>${esc(s)}</button>`).join('')}
          </div>`;
      } else if (item.type === 'curtain') {
        const pos = Number(item.position ?? 50);
        targetEl.innerHTML = `
          <div class="thick-slider" data-drag-cap="position" data-min="0" data-max="100" data-unit="%" style="--pct:${pos}%;--fill-grad:linear-gradient(90deg,#99f6e4,#2dd4bf)">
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
          <div class="thick-slider ${masked ? 'is-locked' : ''}" data-drag-cap="pan" data-min="-60" data-max="60" data-unit="°" style="--pct:${panPct}%;--fill-grad:linear-gradient(90deg,#a7f3d0,#10b981)">
            <div class="thick-slider-fill"></div>
            <div class="thick-slider-overlay">
              <span class="thick-slider-label"><span>云台视角</span></span>
              <span class="thick-slider-val" id="val-pan">${panVal}°</span>
            </div>
          </div>
          <div class="ctrl-sub-row">
            <div class="seg-bar" style="flex:1">
              ${nvs.map(v => `<button type="button" data-enum-cap="night_vision" data-enum-val="${esc(v)}" aria-pressed="${(item.night_vision || '自动') === v}" ${busy ? 'disabled' : ''}>夜视·${esc(v)}</button>`).join('')}
            </div>
            ${canRemove ? `<button type="button" class="sub-pill is-danger" data-remove>移除</button>` : ''}
          </div>`;
        if (camActive) scheduleCamFeedRefresh(item, null, useFlip ? 240 : 0);
      } else {
        const capKeys = Object.keys(caps).filter(k => k !== 'power');
        const boolKeys = capKeys.filter(k => typeof caps[k][0] === 'boolean');
        const otherKeys = capKeys.filter(k => typeof caps[k][0] !== 'boolean');
        const mainHtml = otherKeys.map(ck => {
          const dom = caps[ck], meta = capMeta[ck] || {};
          const label = meta.label || ck, unit = meta.unit || '', val = item[ck];
          if (typeof dom[0] === 'number') {
            const pct = Math.round(((Number(val) - dom[0]) / Math.max(1, dom[1] - dom[0])) * 100);
            const ro = meta.readonly_when;
            const locked = ro && Object.entries(ro).some(([gk, gv]) => item[gk] === gv);
            return `
              <div class="thick-slider ${locked ? 'is-locked' : ''}" data-drag-cap="${esc(ck)}" data-min="${dom[0]}" data-max="${dom[1]}" data-unit="${esc(unit)}" style="--pct:${pct}%;--fill-grad:linear-gradient(90deg,#a7f3d0,#34d399)">
                <div class="thick-slider-fill"></div>
                <div class="thick-slider-overlay">
                  <span class="thick-slider-label">${esc(label)}</span>
                  <span class="thick-slider-val" id="val-${esc(ck)}">${esc(val)}${esc(unit)}</span>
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
                ? (cur ? (meta.true_label || '已上锁 · 点击开锁') : (meta.false_label || '已开锁 · 点击上锁'))
                : `${meta.label || ck} · ${cur ? '已开' : '已关'}`;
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
      if (animateSchemaSwap) {
        targetEl.classList.remove('is-switching');
        targetEl.classList.add('is-switching');
      }
    }

    function renderDevices(useFlip = false) {
      if (!localPlan) return;
      const smarts = localPlan.items.filter(it => Object.keys(types[it.type]?.caps || {}).length > 0);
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
        if (expandedCategoryKey && !categories.some(c => c.key === expandedCategoryKey)) {
          expandedCategoryKey = null;
        }
        const activeCat = expandedCategoryKey ? categories.find(c => c.key === expandedCategoryKey) : null;
        if (!activeCat || (expandedDeviceId && !activeCat.items.some(x => x.id === expandedDeviceId))) {
          expandedDeviceId = null;
        }
        const nextTilesKey = `${currentKey}|@cats|` + categories.map(c => c.key).join(',');
        const existingTiles = [...chipsEl.querySelectorAll('.acc-tile[data-cat]')];

        const applyCatMarkupAndSlot = () => {
          if (nextTilesKey === prevTilesKey && existingTiles.length === categories.length) {
            categories.forEach((cat, idx) => {
              const card = existingTiles[idx];
              const on = cat.onCount > 0;
              const exp = cat.key === expandedCategoryKey;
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
              const stTxt = on ? `已开 ${cat.onCount}/${cat.items.length} ${cat.unit}` : `共 ${cat.items.length} ${cat.unit} · 关闭`;
              if (valEl && valEl.textContent !== stTxt) valEl.textContent = stTxt;
            });
          } else {
            parkCtrlHost();
            prevTilesKey = nextTilesKey;
            chipsEl.innerHTML = categories.map((cat, idx) => {
              const on = cat.onCount > 0;
              const exp = cat.key === expandedCategoryKey;
              const stTxt = on ? `已开 ${cat.onCount}/${cat.items.length} ${cat.unit}` : `共 ${cat.items.length} ${cat.unit} · 关闭`;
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
          const inlineId = expandedDeviceId || '';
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
              const row = box.querySelector(`.cat-dev-row[data-cat-dev="${it.id}"]`);
              if (!row) return;
              const on = isItemOn(it);
              row.classList.toggle('is-on', on);
              const orb = row.querySelector('[data-cat-dev-toggle]');
              if (orb) {
                const io = itemOrb(it);
                orb.className = `cat-dev-orb ${io.cls}`;
                orb.innerHTML = io.svg;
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
                    <button type="button" class="cat-dev-open" data-cat-dev-open="${esc(it.id)}">${exp ? '收起 ⌃' : '调节 ⌄'}</button>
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

      expandedCategoryKey = null;
      const inRoom = smarts.filter(it => roomOfPlanItem(it)?.id === selectedRoom || (selectedRoom === 'living' && it.mount === 'ceiling'));
      const tiles = inRoom;

      if (!activeDeviceId || !tiles.some(x => x.id === activeDeviceId)) {
        activeDeviceId = tiles[0]?.id || null;
      }
      if (expandedDeviceId && !tiles.some(x => x.id === expandedDeviceId)) {
        expandedDeviceId = null;
      }

      const nextTilesKey = `${currentKey}|${selectedRoom}|` + tiles.map(x => x.id).join(',');
      const existingTiles = [...chipsEl.querySelectorAll('.acc-tile[data-dev]')];

      const applyTileMarkupAndSlot = () => {
        if (nextTilesKey === prevTilesKey && existingTiles.length === tiles.length) {
          tiles.forEach((it, idx) => {
            const card = existingTiles[idx];
            const on = isItemOn(it);
            const exp = it.id === expandedDeviceId;
            const sel = exp || it.id === activeDeviceId;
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
            const exp = it.id === expandedDeviceId;
            const sel = exp || it.id === activeDeviceId;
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

        if (expandedDeviceId) {
          const tileList = [...chipsEl.querySelectorAll('.acc-tile[data-dev]')];
          const expIdx = tiles.findIndex(x => x.id === expandedDeviceId);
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
        const item = expandedDeviceId ? localPlan.items.find(x => x.id === expandedDeviceId) : null;
        if (!item) {
          if (box) { box.innerHTML = ''; box.hidden = true; box.dataset.ctrlSchemaKey = ''; }
          prevCtrlSchemaKey = '';
          return;
        }
        activeDeviceId = item.id;
        renderDeviceControlsInto(box, item, useFlip);
        prevCtrlSchemaKey = box.dataset.ctrlSchemaKey || '';
      };

      const runExpandUpdate = () => {
        applyTileMarkupAndSlot();
        renderControlBody();
        if (expandedDeviceId && box && !box.hidden) syncSlidingPills(box);
      };
      if (useFlip) animateAccGridFlip(chipsEl, runExpandUpdate);
      else runExpandUpdate();
    }

    let sceneStaging = null;
    let stagingCommands = 0;
    const stageBar = el('sceneStageBar');
    const stageStatus = document.createElement('span');
    stageStatus.setAttribute('aria-live', 'polite');
    const stageButtons = document.createElement('div');
    const stageSync = document.createElement('button');
    const stageCancel = document.createElement('button');
    for (const [button, label] of [[stageSync, '同步改动回场景'], [stageCancel, '取消']]) {
      button.type = 'button';
      button.textContent = label;
      stageButtons.append(button);
    }
    stageBar.append(stageStatus, stageButtons);

    function renderSceneStage() {
      stageBar.hidden = !sceneStaging;
      if (!sceneStaging) return;
      stageStatus.textContent = `正在调配「${sceneStaging.sceneName}」· 已改 ${sceneStaging.touched.size} 台`;
      stageSync.disabled = stagingCommands > 0;
    }

    function startSceneStaging({ sceneName, onFinish, onCancel }) {
      sceneStaging = { sceneName, touched: new Map(), onFinish, onCancel };
      stagingCommands = 0;
      renderSceneStage();
    }

    stageSync.onclick = () => {
      if (!sceneStaging || stagingCommands) return;
      const { touched, onFinish } = sceneStaging;
      const captured = (localPlan?.items || []).flatMap(item => {
        const keys = touched.get(item.id);
        if (!keys) return [];
        const fields = types[item.type]?.caps || {};
        let caps;
        if ('power' in fields && item.power === false) caps = { power: false };
        else if (!('power' in fields) && 'position' in fields) caps = { position: item.position };
        else {
          caps = Object.fromEntries([...keys].filter(key => item[key] !== undefined).map(key => [key, item[key]]));
          if ('power' in fields && item.power === true) caps.power = true;
        }
        return [{ deviceId: item.id, caps }];
      });
      sceneStaging = null;
      renderSceneStage();
      onFinish(captured);
    };

    stageCancel.onclick = () => {
      if (!sceneStaging) return;
      const { onCancel } = sceneStaging;
      sceneStaging = null;
      renderSceneStage();
      showToast('已返回编辑');
      onCancel();
    };

    const manageStudio = window.createHomeManageStudio?.({
      api,
      getKey: () => currentKey,
      getSnapshot: () => snapshot,
      getTypes: () => types,
      setTypes: t => { types = t; renderDevices(); },
      applySnapshot: (snap, resetCam) => applySnapshot(snap, resetCam),
      shortRoomLabel,
      roomOfPlanItem,
      shortStateText,
      focusDevice: did => {
        activeDeviceId = did;
        const it = localPlan?.items.find(x => x.id === did);
        const rm = it ? roomOfPlanItem(it) : null;
        if (rm && !rm.restricted) lookAtRoom(rm.id);
        updateSelectionRing();
        renderDevices();
        repaint();
      },
      startSceneStaging,
      isSceneStaging: () => Boolean(sceneStaging),
      startDevicePlacement,
      startInstallBulb,
      isScanMode,
      switchRole: async () => {
        const ok = await api.switchRole();
        if (ok) {
          const rb = el('replyBubble');
          if (rb) { rb.hidden = true; rb.innerHTML = ''; }
          applySnapshot(await api.get(currentKey), false);
        }
      },
      showToast
    });

    // ==========================================================================
    // Snapshot & Commands
    // ==========================================================================
    function applySnapshot(next, resetView = false) {
      snapshot = next;
      localPlan = clone(next.plan);
      syncTimeOfDayAtmosphere(false);
      if (resetView || planTopologySig(localPlan) !== lastTopologySig) {
        rebuild3DFromPlan();
      } else {
        sync3DStatesFromPlan();
      }
      syncUI();
      if (resetView) {
        selectedRoom = null; zoom = 1; focusPoint = null; closeupBulbId = null;
        move({ speed: 11.5 });
      }
      const curCam = expandedDeviceId
        ? localPlan?.items.find(x => x.id === expandedDeviceId && x.type === 'camera' && x.power && x.mode !== '隐私遮蔽')
        : null;
      if (curCam) {
        const camSig = `${curCam.power}|${curCam.mode}|${curCam.pan ?? 0}`;
        if (!camLiveFeedMap.has(curCam.id) || camLiveSigMap.get(curCam.id) !== camSig) {
          scheduleCamFeedRefresh(curCam);
        }
      }
    }

    async function sendCmd(deviceId, capability, value) {
      if (busyDevices.has(deviceId)) return;
      busyDevices.add(deviceId);
      const staging = sceneStaging;
      if (staging) { stagingCommands++; renderSceneStage(); }

      // Optimistic 0-latency 3D + UI transition on user click!
      const optItem = localPlan?.items?.find(x => x.id === deviceId);
      if (optItem && !(optItem.type === 'ac' && optItem.mode === '送风' && capability === 'target')) {
        optItem[capability] = value;
        sync3DStatesFromPlan();
        renderDevices();
      }

      try {
        const actorId = snapshot?.role !== 'guest' ? (snapshot?.active_member_id || null) : null;
        const res = await api.command(currentKey, deviceId, capability, value, 'ok', actorId);
        busyDevices.delete(deviceId);
        const next = res.snapshot;
        if (staging && sceneStaging === staging && res.result === 'ok') {
          if (!staging.touched.has(deviceId)) staging.touched.set(deviceId, new Set());
          staging.touched.get(deviceId).add(capability);
          renderSceneStage();
        }
        applySnapshot(next, false);
      } catch (err) {
        busyDevices.delete(deviceId);
        if (snapshot) {
          localPlan = clone(snapshot.plan);
          sync3DStatesFromPlan();
        }
        showToast(err.message, true);
        renderDevices();
      } finally {
        if (staging && sceneStaging === staging) { stagingCommands--; renderSceneStage(); }
      }
    }

    async function switchHomePlan(nextKey) {
      if (nextKey === currentKey || sceneStaging) return;
      walkFollowActive = false;
      clearWasdWalk();
      cancelInstall();
      unfocusBulb();
      currentKey = nextKey;
      selectedRoom = null;
      const snap = await api.get(currentKey);
      applySnapshot(snap, true);
      updateURL();
    }

    // ==========================================================================
    // Canvas Pointer & Tactile Slider Drag
    // ==========================================================================
    let pointer = null;
    const ndcTmp = new T.Vector2();

    function raycastFloor(e) {
      const rect = canvasRect.width > 2 ? canvasRect : (canvasRect = canvas.getBoundingClientRect());
      ndcTmp.set(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2);
      liveRay.setFromCamera(ndcTmp, camera);
      return liveRay.ray.intersectPlane(floorPlane, new T.Vector3());
    }

    function dragCamera(dx, dy, dtSec) {
      const wasMoving = Boolean(motion);
      stopSpring();
      const invDt = 1 / Math.max(0.008, Math.min(0.08, dtSec || 0.016));
      if (plan2D && !focusPoint) {
        const perPixel = Math.exp(state.scale) / viewport.clientHeight;
        const stepX = -dx * perPixel, stepZ = -dy * perPixel;
        state.x += stepX; state.z += stepZ;
        if (pointer) {
          pointer.vx = pointer.vx * 0.55 + (stepX * invDt) * 0.45;
          pointer.vz = pointer.vz * 0.55 + (stepZ * invDt) * 0.45;
        }
        if (wasMoving && (Math.abs(state.yaw) > 0.002 || state.polar > 0.002)) {
          const center = { x: state.x, y: state.y, z: state.z, scale: state.scale };
          goal = { ...desired(), ...center }; stiffness = 18; motion = requestAnimationFrame(tick);
        }
      } else {
        const dYaw = -dx * 0.0078;
        const dPol = -dy * 0.0078;
        yaw3 = state.yaw + dYaw;
        state.yaw = yaw3;
        if (!focusPoint) { tilt3 = Math.max(0.04, Math.min(1.42, state.polar + dPol)); state.polar = tilt3; }
        if (pointer) {
          pointer.vYaw = pointer.vYaw * 0.55 + (dYaw * invDt) * 0.45;
          pointer.vPol = pointer.vPol * 0.55 + (dPol * invDt) * 0.45;
        }
      }
      repaint();
    }

    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary) return;
      canvasRect = canvas.getBoundingClientRect();
      pointer = {
        x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY,
        t: performance.now(), id: e.pointerId, dragged: false,
        vx: 0, vz: 0, vYaw: 0, vPol: 0
      };
      canvas.setPointerCapture(e.pointerId);
      if (installingBulb || placingDevice) {
        const hitFloor = raycastFloor(e);
        if (hitFloor) {
          cursorGroup.visible = true;
          cursorGroup.position.set(hitFloor.x, 0.012, hitFloor.z);
          const err = installingBulb ? bulbPlacementError(hitFloor) : devicePlacementError(hitFloor);
          ringMat.color.set(err ? '#b44738' : '#287869');
          repaint();
        }
      }
    });

    canvas.addEventListener('pointermove', e => {
      // Fast bailout: zero raycasting & zero layout reads on idle mouse hover!
      if (!installingBulb && !placingDevice && pointer?.id !== e.pointerId) return;

      if ((installingBulb || placingDevice) && (!pointer || !pointer.dragged)) {
        const hitFloor = raycastFloor(e);
        if (hitFloor) {
          cursorGroup.visible = true;
          cursorGroup.position.set(hitFloor.x, 0.012, hitFloor.z);
          const err = installingBulb ? bulbPlacementError(hitFloor) : devicePlacementError(hitFloor);
          ringMat.color.set(err ? '#b44738' : '#287869');
          el('bulbNotice').textContent = err || (installingBulb ? '点击客厅位置安装灯泡' : `点击房间地面摆放「${placingDevice.name}」（按 Esc 取消）`);
          repaint();
        }
      }
      if (pointer?.id !== e.pointerId) return;
      if (!pointer.dragged && Math.hypot(e.clientX - pointer.startX, e.clientY - pointer.startY) < 4) return;
      pointer.dragged = true;
      cursorGroup.visible = false;
      const now = performance.now();
      const dtSec = (now - pointer.t) / 1000;
      dragCamera(e.clientX - pointer.x, e.clientY - pointer.y, dtSec);
      pointer.x = e.clientX; pointer.y = e.clientY; pointer.t = now;
    });

    canvas.addEventListener('pointerup', async e => {
      if (pointer?.id !== e.pointerId) return;
      const pEnd = pointer;
      pointer = null;
      if (pEnd.dragged) {
        // Gentle inertial coasting when user flicks/releaseswithin last 65ms!
        if (!reduced.matches && performance.now() - pEnd.t < 65) {
          if (plan2D && !focusPoint && Math.hypot(pEnd.vx, pEnd.vz) > 0.12) {
            goal = { ...state, x: state.x + pEnd.vx * 0.11, z: state.z + pEnd.vz * 0.11 };
            velocity.x = pEnd.vx * 0.45;
            velocity.z = pEnd.vz * 0.45;
            stiffness = 11.5;
            if (!motion) motion = requestAnimationFrame(tick);
          } else if (!plan2D && Math.hypot(pEnd.vYaw, pEnd.vPol) > 0.15) {
            const throwYaw = T.MathUtils.clamp(pEnd.vYaw * 0.11, -0.55, 0.55);
            const throwPol = focusPoint ? 0 : T.MathUtils.clamp(pEnd.vPol * 0.09, -0.25, 0.25);
            yaw3 = state.yaw + throwYaw;
            if (!focusPoint) tilt3 = T.MathUtils.clamp(state.polar + throwPol, 0.04, 1.42);
            goal = { ...state, yaw: yaw3, polar: focusPoint ? state.polar : tilt3 };
            velocity.yaw = pEnd.vYaw * 0.42;
            if (!focusPoint) velocity.polar = pEnd.vPol * 0.35;
            stiffness = 11;
            if (!motion) motion = requestAnimationFrame(tick);
          }
        }
        return;
      }

      const hitFloor = raycastFloor(e);
      if (placingDevice && hitFloor) {
        const err = devicePlacementError(hitFloor);
        if (err) { showToast(err, true); return; }
        const [px, py] = worldToPlan(hitFloor.x, hitFloor.z);
        const spec = placingDevice;
        try {
          const res = await api.addDevice(currentKey, { ...spec, x: px, y: py });
          cancelDevicePlacement();
          activeDeviceId = res.item.id;
          applySnapshot(res.snapshot, false);
          showToast(`已摆放「${res.item.name}」`);
        } catch (ex) { showToast(ex.message, true); }
        return;
      }
      if (installingBulb && hitFloor) {
        const err = bulbPlacementError(hitFloor);
        if (err) { showToast(err, true); return; }
        try {
          const res = await api.mount(currentKey, hitFloor.x, hitFloor.z);
          cancelInstall();
          activeDeviceId = res.item.id;
          applySnapshot(res.snapshot, false);
          showToast(`已安装 ${res.item.name}`);
        } catch (ex) { showToast(ex.message, true); }
        return;
      }

      const residentHits = [...residentActors.values()]
        .filter(entry => entry.actor.avatar.visible)
        .map(entry => entry.actor.hitMesh);
      const pickTargets = [
        ...residentHits,
        ...[...deviceVisuals.values()].flatMap(v => v.marker?.visible ? [v.marker, v.hit] : [v.hit])
      ];
      const picked = liveRay.intersectObjects(pickTargets, false)[0];
      if (picked?.object?.userData?.memberId !== undefined) {
        const mid = picked.object.userData.memberId;
        try {
          if (String(mid) !== String(snapshot?.active_member_id)) {
            const res = await api.setActiveMember(currentKey, mid);
            const rb = el('replyBubble');
            if (rb) { rb.hidden = true; rb.innerHTML = ''; }
            applySnapshot(res.snapshot, false);
          }
          walkFollowActive = true;
          zoom = 1;
          selectedRoom = null;
          move({ speed: 9.5 });
          repaint();
        } catch (ex) { showToast(ex.message || '切换失败', true); }
        return;
      }
      if (picked?.object?.userData?.deviceId) {
        const did = picked.object.userData.deviceId;
        activeDeviceId = did;
        expandedDeviceId = did;
        updateSelectionRing();
        renderDevices(true);
        repaint();
      }
    });

    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      zoom = Math.max(0.52, Math.min(4.2, zoom * Math.exp(-e.deltaY * 0.0012)));
      move({ speed: 18, scaleOnly: true });
    }, { passive: false });

    const WALK_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
    function isTypingTarget(t) {
      if (!t) return false;
      const tag = t.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(t.isContentEditable);
    }

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        closeMenu();
        setMemberDockOpen(false);
        cancelInstall();
        cancelDevicePlacement();
        unfocusBulb();
        walkFollowActive = false;
        clearWasdWalk();
        selectedRoom = null;
        zoom = 1;
        yaw3 = YAW;
        tilt3 = ANGLE;
        syncUI();
        move({ speed: 11 });
        return;
      }
      if (!WALK_KEYS.has(e.code)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || !isScanMode()) return;
      if (isTypingTarget(document.activeElement) || document.querySelector('dialog[open]')) return;
      if (snapshot?.role === 'guest') return;
      e.preventDefault();
      keysDown.add(e.code);
      if (!wasdFrame) {
        wasdLast = null;
        wasdFrame = requestAnimationFrame(stepWasdWalk);
      }
    });

    document.addEventListener('keyup', e => {
      if (!WALK_KEYS.has(e.code)) return;
      keysDown.delete(e.code);
    });

    window.addEventListener('blur', () => {
      clearWasdWalk();
    });

    // Tactile Slider Drag
    let sliderDrag = null;
    const ctrlHost = el('deviceControls');

    ctrlHost.addEventListener('pointerdown', e => {
      const track = e.target.closest('[data-drag-cap]');
      if (!track) return;
      const item = localPlan?.items.find(x => x.id === activeDeviceId);
      if (!item || busyDevices.has(item.id)) return;
      const cap = track.dataset.dragCap;
      const min = Number(track.dataset.min ?? 0), max = Number(track.dataset.max ?? 100);
      const unit = track.dataset.unit || '';
      track.setPointerCapture(e.pointerId);
      track.classList.add('is-dragging');

      const scrub = cx => {
        const r = track.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (cx - r.left) / Math.max(1, r.width)));
        const val = Math.round(min + ratio * (max - min));
        track.style.setProperty('--pct', `${Math.round(ratio * 100)}%`);
        const vEl = el('val-' + cap);
        if (vEl) vEl.textContent = `${val}${unit}`;
        preview3DDeviceValue(item, cap, val);
        return val;
      };
      sliderDrag = { pointerId: e.pointerId, track, itemId: item.id, cap, value: scrub(e.clientX) };
    });

    ctrlHost.addEventListener('pointermove', e => {
      if (!sliderDrag || sliderDrag.pointerId !== e.pointerId) return;
      const { track, cap, itemId } = sliderDrag;
      const item = localPlan?.items.find(x => x.id === itemId);
      if (!item) return;
      const min = Number(track.dataset.min ?? 0), max = Number(track.dataset.max ?? 100);
      const unit = track.dataset.unit || '';
      const r = track.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
      const val = Math.round(min + ratio * (max - min));
      sliderDrag.value = val;
      track.style.setProperty('--pct', `${Math.round(ratio * 100)}%`);
      const vEl = el('val-' + cap);
      if (vEl) vEl.textContent = `${val}${unit}`;
      preview3DDeviceValue(item, cap, val);
    });

    const endSliderDrag = async e => {
      if (!sliderDrag || sliderDrag.pointerId !== e.pointerId) return;
      const { track, itemId, cap, value } = sliderDrag;
      track.classList.remove('is-dragging');
      sliderDrag = null;
      const item = localPlan?.items.find(x => x.id === itemId);
      if (!item) return;
      if (cap === 'level' && !item.power && value > 3) await sendCmd(itemId, 'power', true);
      await sendCmd(itemId, cap, value);
    };
    ctrlHost.addEventListener('pointerup', endSliderDrag);
    ctrlHost.addEventListener('pointercancel', endSliderDrag);

    // ==========================================================================
    // Panel Event Wiring
    // ==========================================================================
    viewport.prepend(canvas);

    el('orbitView').onclick = () => setView2D(false);
    el('topView').onclick = () => setView2D(true);

    if (el('weatherPillBtn')) {
      const toggleWeatherPop = e => {
        e.stopPropagation();
        const pop = el('timeWeatherPop');
        const opening = pop.hidden;
        pop.hidden = !opening;
        el('weatherPillBtn').setAttribute('aria-expanded', String(opening));
      };
      el('weatherPillBtn').onclick = toggleWeatherPop;
      if (el('indoorTempComp')) el('indoorTempComp').onclick = toggleWeatherPop;
      if (el('indoorHumComp')) el('indoorHumComp').onclick = toggleWeatherPop;
      document.addEventListener('pointerdown', e => {
        const pop = el('timeWeatherPop');
        if (pop && !pop.hidden && !e.target.closest('.time-weather-wrap') && !e.target.closest('.watch-comp')) {
          pop.hidden = true;
          el('weatherPillBtn').setAttribute('aria-expanded', 'false');
        }
      });
    }
    if (el('twHourRange')) {
      let hourCommitTimer = null;
      el('twHourRange').oninput = e => {
        localScrubHour = Number(e.target.value);
        syncTimeOfDayAtmosphere();
        sync3DStatesFromPlan();
        repaint();
        clearTimeout(hourCommitTimer);
        hourCommitTimer = setTimeout(async () => {
          const val = localScrubHour;
          localScrubHour = null;
          try { applySnapshot(await api.environment(currentKey, { climate: { sim_hour: val } }), false); } catch {}
        }, 180);
      };
    }
    if (el('twWeatherBtns')) {
      el('twWeatherBtns').onclick = async e => {
        const b = e.target.closest('[data-w]');
        if (!b) return;
        const w = b.dataset.w;
        const climBody = w === '雾霾' ? { weather: '阴', pm25: 125 } : { weather: w, pm25: 32 };
        try { applySnapshot(await api.environment(currentKey, { climate: climBody }), false); }
        catch (err) { showToast(err.message, true); }
      };
    }
    if (el('twLiveBtn')) {
      el('twLiveBtn').onclick = async () => {
        localScrubHour = null;
        try { applySnapshot(await api.environment(currentKey, { climate: { sim_hour: null } }), false); showToast('已同步实时时间'); }
        catch (err) { showToast(err.message, true); }
      };
    }
    if (el('twSyncWeatherBtn')) {
      el('twSyncWeatherBtn').onclick = async () => {
        try {
          const res = await api.syncWeather(currentKey);
          applySnapshot(res.snapshot, false);
          showToast(`天气已更新：${res.weather.weather} ${res.weather.outdoor}°C`);
        } catch (err) { showToast(err.message, true); }
      };
    }

    // Home Picker Menu
    el('homeMenuBtn').onclick = () => {
      openMenu(el('homeMenuBtn'), [
        { label: '我的家', checked: currentKey === 'house', onPick: () => switchHomePlan('house') },
        { label: '三居室', checked: currentKey === 'apartment', onPick: () => switchHomePlan('apartment') },
        { label: '空白户型', checked: currentKey === 'custom', onPick: () => switchHomePlan('custom') }
      ]);
    };

    // Unified Home Management Entry
    if (el('manageBtn')) {
      el('manageBtn').onclick = () => manageStudio?.open('assets');
    }

    // More `⋯` Menu (Viewport Display & Quick Scan Actions Only)
    el('moreMenuBtn').onclick = () => {
      const items = [];
      if (isScanMode()) {
        items.push(
          { label: '显示家具', checked: showScanObjects, onPick: () => { showScanObjects = !showScanObjects; syncScanFinishes(); } },
          { label: '类别着色', checked: colorScanByCategory, onPick: () => { colorScanByCategory = !colorScanByCategory; syncScanFinishes(); } }
        );
      }
      if (snapshot?.permissions?.canEditLayout) {
        if (items.length) items.push({ sep: true });
        items.push({
          label: '巡检全屋状态',
          onPick: async () => {
            try {
              const res = await api.runInspection(currentKey);
              applySnapshot(res.snapshot, false);
              showToast(res.alert ? `巡检发现：${res.alert.summary}` : '全屋运行正常，没有忘关设备');
            } catch (err) { showToast(err.message, true); }
          }
        });
      }
      if (items.length) openMenu(el('moreMenuBtn'), items);
    };

    el('sceneStrip').onclick = async e => {
      const b = e.target.closest('[data-scene]');
      if (!b) return;
      const sid = b.dataset.scene;
      const prevMode = snapshot?.mode || 'normal';
      const strip = el('sceneStrip');
      strip.querySelectorAll('button[data-scene]').forEach(btn => {
        btn.setAttribute('aria-pressed', String(btn.dataset.scene === sid));
      });
      syncSlidingPills(strip);
      try {
        const res = await api.scene(currentKey, sid, {
          active_room: selectedRoom || activeResidentRoom() || null,
          actor_id: snapshot?.role !== 'guest' ? (snapshot?.active_member_id || null) : null
        });
        if (res.needs_room && res.options?.length) {
          strip.querySelectorAll('button[data-scene]').forEach(btn => {
            btn.setAttribute('aria-pressed', String(btn.dataset.scene === prevMode));
          });
          syncSlidingPills(strip);
          renderOsNotif(el('takeoverBar'), {
            tone: 'blue',
            title: `开启「${res.scene_name}」`,
            body: '请选择要在哪个房间开启',
            actionsHTML: res.options.slice(0, 4).map(o => `<button type="button" data-scene-pick="${esc(res.scene)}:${esc(o.id)}">${esc(o.name)}</button>`).join('')
          });
          return;
        }
        applySnapshot(res, false);
      } catch (err) {
        strip.querySelectorAll('button[data-scene]').forEach(btn => {
          btn.setAttribute('aria-pressed', String(btn.dataset.scene === prevMode));
        });
        syncSlidingPills(strip);
        showToast(err.message, true);
      }
    };

    function memberInitial(mb) {
      return String(mb?.name || '?').trim().slice(0, 1);
    }

    if (el('activeUserBtn')) {
      el('activeUserBtn').onclick = () => {
        if (snapshot?.role === 'guest') return;
        const members = snapshot?.members || [];
        if (members.length <= 1) return;
        setMemberDockOpen(!memberDockOpen);
      };
    }

    if (el('userHeroPeers')) {
      el('userHeroPeers').onclick = async e => {
        const pick = e.target.closest('[data-pick-member]');
        if (!pick) return;
        const nextId = pick.dataset.pickMember;
        setMemberDockOpen(false);
        const activeId = snapshot?.active_member_id;
        if (String(nextId) === String(activeId)) return;
        const key = currentKey;
        try {
          const res = await api.setActiveMember(key, nextId);
          if (currentKey === key) {
            const rb = el('replyBubble');
            if (rb) { rb.hidden = true; rb.innerHTML = ''; }
            applySnapshot(res.snapshot, false);
            if (walkFollowActive) move({ speed: 9.5 });
          }
        } catch (err) { showToast(err.message || '切换失败', true); }
      };
    }

    el('roomList').onclick = e => {
      const b = e.target.closest('[data-room]');
      if (!b) return;
      const rid = b.dataset.room;
      if (rid === '__all__') { lookAtRoom(null); return; }
      lookAtRoom(rid);
    };

    el('takeoverBar').onclick = async e => {
      const cfBtn = e.target.closest('[data-conflict-resolve]');
      if (cfBtn) {
        const accept = cfBtn.dataset.conflictResolve === '1';
        try {
          const res = await api.resolveConflict(currentKey, accept);
          applySnapshot(res.snapshot, false);
          showToast(res.explanation || (accept ? '已采纳折中建议' : '已保持现状'));
        } catch (err) { showToast(err.message, true); }
        return;
      }
      const grantReq = e.target.closest('[data-grant-req]');
      if (grantReq) {
        try {
          const res = await api.reviewGuestRequest(currentKey, grantReq.dataset.grantReq, true);
          applySnapshot(res.snapshot, false);
          showToast('已单次放行访客申请');
        } catch (err) { showToast(err.message, true); }
        return;
      }
      const denyReq = e.target.closest('[data-deny-req]');
      if (denyReq) {
        try {
          const res = await api.reviewGuestRequest(currentKey, denyReq.dataset.denyReq, false);
          applySnapshot(res.snapshot, false);
          showToast('已婉拒申请');
        } catch (err) { showToast(err.message, true); }
        return;
      }
      const insApply = e.target.closest('[data-ins-apply]');
      if (insApply) {
        try {
          const res = await api.applyInspection(currentKey);
          applySnapshot(res.snapshot, false);
          showToast('已关闭空转设备');
        } catch (err) { showToast(err.message, true); }
        return;
      }
      const insDismiss = e.target.closest('[data-ins-dismiss]');
      if (insDismiss) {
        try { applySnapshot(await api.dismissInspection(currentKey), false); }
        catch (err) { showToast(err.message, true); }
        return;
      }
      const exitAct = e.target.closest('[data-exit-act]');
      if (exitAct) {
        try {
          const res = await api.exitScene(currentKey, exitAct.dataset.exitAct);
          applySnapshot(res.snapshot, false);
          showToast(res.explanation || '已恢复之前状态');
        } catch (err) { showToast(err.message, true); }
        return;
      }
      const scPick = e.target.closest('[data-scene-pick]');
      if (scPick) {
        const [sid, rid] = scPick.dataset.scenePick.split(':');
        try {
          const res = await api.scene(currentKey, sid, { active_room: rid });
          applySnapshot(res, false);
        } catch (err) { showToast(err.message, true); }
        return;
      }
      const holdBtn = e.target.closest('[data-hold-room]');
      if (holdBtn) {
        try { applySnapshot(await api.environment(currentKey, { hold_override: holdBtn.dataset.holdRoom }), false); }
        catch (err) { showToast(err.message, true); }
        return;
      }
      const relBtn = e.target.closest('[data-rel-room]');
      if (relBtn) {
        try { applySnapshot(await api.environment(currentKey, { release_override: relBtn.dataset.relRoom }), false); }
        catch (err) { showToast(err.message, true); }
      }
    };

    el('roomLinks').onclick = e => {
      const b = e.target.closest('[data-portal-to]');
      if (!b) return;
      const targetId = b.dataset.portalTo;
      const door = scanRooms.get(selectedRoom)?.neighbors.get(targetId);
      lookAtRoom(targetId, door);
    };

    let expandRepaintTimer = 0;
    el('deviceChips').onclick = e => {
      if (e.target.closest('#deviceControls')) return;
      const toggleBtn = e.target.closest('[data-tile-toggle]');
      if (toggleBtn) {
        e.stopPropagation();
        const did = toggleBtn.dataset.tileToggle;
        activeDeviceId = did;
        updateSelectionRing();
        const it = localPlan?.items.find(x => x.id === did);
        if (it) {
          if ('power' in (types[it.type]?.caps || {})) sendCmd(did, 'power', !it.power);
          else if ('locked' in (types[it.type]?.caps || {})) sendCmd(did, 'locked', !it.locked);
          else if ('position' in (types[it.type]?.caps || {})) sendCmd(did, 'position', Number(it.position ?? 0) > 5 ? 0 : 100);
        }
        return;
      }
      const catToggleBtn = e.target.closest('[data-cat-toggle]');
      if (catToggleBtn) {
        e.stopPropagation();
        const key = catToggleBtn.dataset.catToggle;
        const smarts = (localPlan?.items || []).filter(it => Object.keys(types[it.type]?.caps || {}).length > 0);
        const cat = groupDevicesByCategory(smarts).find(c => c.key === key);
        if (cat) {
          const turnOn = cat.onCount === 0;
          for (const it of cat.items) {
            const caps = types[it.type]?.caps || {};
            if ('power' in caps && Boolean(it.power) !== turnOn) sendCmd(it.id, 'power', turnOn);
            else if ('locked' in caps && Boolean(it.locked) === turnOn) sendCmd(it.id, 'locked', !turnOn);
            else if ('position' in caps) {
              const curOpen = Number(it.position ?? 0) > 5;
              if (curOpen !== turnOn) sendCmd(it.id, 'position', turnOn ? 100 : 0);
            }
          }
        }
        return;
      }
      const catTile = e.target.closest('[data-cat]');
      if (catTile) {
        const key = catTile.dataset.cat;
        expandedCategoryKey = (expandedCategoryKey === key) ? null : key;
        renderDevices(true);
        clearTimeout(expandRepaintTimer);
        expandRepaintTimer = setTimeout(repaint, reduced.matches ? 0 : 270);
        return;
      }
      const tile = e.target.closest('[data-dev]');
      if (!tile) return;
      const did = tile.dataset.dev;
      expandedDeviceId = (expandedDeviceId === did) ? null : did;
      activeDeviceId = expandedDeviceId || did;
      if (closeupBulbId) {
        const vis = deviceVisuals.get(activeDeviceId);
        if (vis?.isCeilingBulb) {
          closeupBulbId = activeDeviceId;
          focusPoint = vis.worldPos.clone().add(new T.Vector3(0, -0.053, 0));
          move({ speed: 11 });
        } else unfocusBulb();
      }
      updateSelectionRing(true);
      renderDevices(true);
      clearTimeout(expandRepaintTimer);
      expandRepaintTimer = setTimeout(repaint, reduced.matches ? 0 : 270);
    };

    ctrlHost.onclick = async e => {
      const catBatchBtn = e.target.closest('[data-cat-batch]');
      if (catBatchBtn) {
        const [key, dir] = catBatchBtn.dataset.catBatch.split(':');
        const smarts = (localPlan?.items || []).filter(it => Object.keys(types[it.type]?.caps || {}).length > 0);
        const cat = groupDevicesByCategory(smarts).find(c => c.key === key);
        if (cat) {
          const turnOn = dir === 'on';
          for (const it of cat.items) {
            const caps = types[it.type]?.caps || {};
            if ('power' in caps && Boolean(it.power) !== turnOn) sendCmd(it.id, 'power', turnOn);
            else if ('locked' in caps && Boolean(it.locked) === turnOn) sendCmd(it.id, 'locked', !turnOn);
            else if ('position' in caps) {
              const curOpen = Number(it.position ?? 0) > 5;
              if (curOpen !== turnOn) sendCmd(it.id, 'position', turnOn ? 100 : 0);
            }
          }
        }
        return;
      }

      const catDevToggle = e.target.closest('[data-cat-dev-toggle]');
      if (catDevToggle) {
        e.stopPropagation();
        const did = catDevToggle.dataset.catDevToggle;
        const it = localPlan?.items.find(x => x.id === did);
        if (it) {
          const caps = types[it.type]?.caps || {};
          if ('power' in caps) sendCmd(did, 'power', !it.power);
          else if ('locked' in caps) sendCmd(did, 'locked', !it.locked);
          else if ('position' in caps) sendCmd(did, 'position', Number(it.position ?? 0) > 5 ? 0 : 100);
        }
        return;
      }

      const catDevRow = e.target.closest('[data-cat-dev-open]') || e.target.closest('.cat-dev-row[data-cat-dev]');
      if (catDevRow) {
        const did = catDevRow.dataset.catDevOpen || catDevRow.dataset.catDev;
        const it = localPlan?.items.find(x => x.id === did);
        if (it) {
          expandedDeviceId = (expandedDeviceId === did) ? null : did;
          activeDeviceId = did;
          if (expandedDeviceId) {
            const vis = deviceVisuals.get(did);
            if (vis) {
              focusPoint = vis.worldPos.clone();
              zoom = Math.max(zoom, 1.35);
              move({ speed: 10.5 });
            }
          }
          updateSelectionRing(true);
          renderDevices(false);
          const inlineEl = ctrlHost.querySelector('.cat-inline-ctrl');
          if (inlineEl && !reduced.matches) {
            inlineEl.style.transformOrigin = 'top center';
            inlineEl.animate(
              [
                { opacity: 0, transform: 'translate3d(0, -6px, 0) scaleY(0.95)' },
                { opacity: 1, transform: 'translate3d(0, 0, 0) scaleY(1)' }
              ],
              { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
            );
            inlineEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          }
        }
        return;
      }

      const item = localPlan?.items.find(x => x.id === activeDeviceId);
      if (!item) return;

      const stepBtn = e.target.closest('[data-step-cap]');
      if (stepBtn) {
        const ck = stepBtn.dataset.stepCap;
        const nextVal = Math.max(16, Math.min(30, Number(item[ck] ?? 26) + Number(stepBtn.dataset.stepDelta)));
        if (!item.power) await sendCmd(item.id, 'power', true);
        return sendCmd(item.id, ck, nextVal);
      }

      const presetBtn = e.target.closest('[data-preset-cap]');
      if (presetBtn) return sendCmd(item.id, presetBtn.dataset.presetCap, Number(presetBtn.dataset.presetVal));

      const enumBtn = e.target.closest('[data-enum-cap]');
      if (enumBtn) return sendCmd(item.id, enumBtn.dataset.enumCap, enumBtn.dataset.enumVal);

      const boolBtn = e.target.closest('[data-bool-cap]');
      if (boolBtn) return sendCmd(item.id, boolBtn.dataset.boolCap, boolBtn.dataset.boolVal === 'true');

      const wakeCam = e.target.closest('[data-cam-wake]');
      if (wakeCam) {
        if (!item.power) await sendCmd(item.id, 'power', true);
        if (item.mode === '隐私遮蔽') await sendCmd(item.id, 'mode', '实时看护');
        return;
      }

      const askCam = e.target.closest('[data-cam-ask]');
      if (askCam) {
        camAttachment = captureCameraDeviceFeed(item);
        const inp = el('butlerInput');
        if (inp) {
          inp.placeholder = `向「${item.name}」提问画面情况…`;
          inp.focus();
        }
        showToast(`已接入${item.name}画面，可直接提问`);
        return;
      }

      if (e.target.closest('[data-cam-upload]')) {
        el('camUploadInput')?.click();
        return;
      }

      const relDevBtn = e.target.closest('[data-rel-dev]');
      if (relDevBtn) {
        try { applySnapshot(await api.environment(currentKey, { release_device: relDevBtn.dataset.relDev }), false); }
        catch (err) { showToast(err.message, true); }
        return;
      }

      if (e.target.closest('[data-closeup]')) {
        if (closeupBulbId === item.id) { unfocusBulb(); return; }
        const vis = deviceVisuals.get(item.id);
        if (!vis) return;
        walkFollowActive = false;
        closeupBulbId = item.id;
        focusPoint = vis.worldPos.clone().add(new T.Vector3(0, -0.053, 0));
        updateSelectionRing();
        renderDevices();
        move({ speed: 11 });
      }
      if (e.target.closest('[data-remove]')) {
        try {
          unfocusBulb();
          const next = await api.remove(currentKey, item.id, false);
          activeDeviceId = null;
          applySnapshot(next, false);
        } catch (err) {
          if (err.status === 409 && confirm(`${err.message}\n\n确认移除吗？`)) {
            const next = await api.remove(currentKey, item.id, true);
            activeDeviceId = null;
            applySnapshot(next, false);
          } else showToast(err.message, true);
        }
      }
    };

    // ==========================================================================
    // Genuine Indoor Wall-Mounted Room Camera + Classic Siri-Style Assistant
    // ==========================================================================
    function polyEdgeClearance(wx, wz, poly) {
      let minD = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const [x1, z1] = poly[i], [x2, z2] = poly[(i + 1) % poly.length];
        const dx = x2 - x1, dz = z2 - z1, l2 = dx * dx + dz * dz;
        const t = l2 ? Math.max(0, Math.min(1, ((wx - x1) * dx + (wz - z1) * dz) / l2)) : 0;
        minD = Math.min(minD, Math.hypot(wx - (x1 + t * dx), wz - (z1 + t * dz)));
      }
      return minD;
    }

    function solveIndoorCameraPose(rid) {
      let poly = null;
      let ceilY = 2.48;
      if (isScanMode()) {
        const sr = scanRooms.get(rid) || scanRooms.get('living');
        if (sr) {
          poly = sr.outline;
          ceilY = sr.bounds.max.y;
        }
      } else if (localPlan?.rooms) {
        const rObj = localPlan.rooms.find(r => r.id === rid && !r.restricted) || localPlan.rooms.find(r => !r.restricted);
        if (rObj?.p?.length) poly = rObj.p.map(([px, py]) => planToWorld(px, py));
      }
      if (!poly || poly.length < 3) {
        return { eye: new T.Vector3(-1.4, 2.1, -1.4), target: new T.Vector3(0, 0.72, 0), ceilY: 2.48, cx: 0, cz: 0 };
      }

      const xs = poly.map(p => p[0]), zs = poly.map(p => p[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minZ = Math.min(...zs), maxZ = Math.max(...zs);
      const pts = [];
      const N = 12;
      for (let i = 1; i < N; i++) {
        for (let j = 1; j < N; j++) {
          const gx = minX + ((maxX - minX) * i) / N;
          const gz = minZ + ((maxZ - minZ) * j) / N;
          if (!pointInPoly2D(gx, gz, poly)) continue;
          const clr = polyEdgeClearance(gx, gz, poly);
          if (clr >= 0.18) pts.push({ x: gx, z: gz, clr });
        }
      }

      if (!pts.length) {
        const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
        return { eye: new T.Vector3(minX + 0.3, ceilY - 0.3, minZ + 0.3), target: new T.Vector3(cx, 0.72, cz), ceilY, cx, cz };
      }

      // Open center of the room (pole of inaccessibility)
      pts.sort((a, b) => b.clr - a.clr);
      const centerPt = pts[0];

      // Deepest interior corner looking across longest diagonal into the room
      let bestCorner = pts[0], bestDist = -1;
      for (const p of pts) {
        if (p.clr < 0.22) continue;
        const d = Math.hypot(p.x - centerPt.x, p.z - centerPt.z);
        if (d > bestDist) { bestDist = d; bestCorner = p; }
      }
      const eyeY = Math.min(ceilY - 0.28, 2.16);
      return {
        eye: new T.Vector3(bestCorner.x, eyeY, bestCorner.z),
        target: new T.Vector3(centerPt.x, 0.72, centerPt.z),
        ceilY,
        cx: centerPt.x,
        cz: centerPt.z
      };
    }

    function scheduleCamFeedRefresh(camItem, panOverride = null, delayMs = 0) {
      if (camFeedTimer) { clearTimeout(camFeedTimer); camFeedTimer = 0; }
      if (camFeedFrame) { cancelAnimationFrame(camFeedFrame); camFeedFrame = 0; }
      const enqueueRaf = () => {
        camFeedFrame = requestAnimationFrame(() => {
          camFeedFrame = 0;
          const fresh = localPlan?.items.find(x => x.id === camItem.id) || camItem;
          captureCameraDeviceFeed(fresh, panOverride);
        });
      };
      if (delayMs > 0 && !reduced.matches) {
        camFeedTimer = setTimeout(() => { camFeedTimer = 0; enqueueRaf(); }, delayMs);
      } else {
        enqueueRaf();
      }
    }

    function captureCameraDeviceFeed(itemOrRoomId, panOverride = null) {
      if (!localPlan) return null;
      const validRooms = localPlan.rooms.filter(r => !r.restricted);
      let camItem = (itemOrRoomId && typeof itemOrRoomId === 'object') ? itemOrRoomId : null;
      let rid = camItem
        ? (roomOfPlanItem(camItem)?.id || 'living')
        : (itemOrRoomId || selectedRoom || activeResidentRoom() || 'living');
      if (!validRooms.some(r => r.id === rid)) rid = validRooms[0]?.id || 'living';
      if (!camItem) {
        camItem = localPlan.items.find(it => it.type === 'camera' && roomOfPlanItem(it)?.id === rid && it.power && it.mode !== '隐私遮蔽')
          || localPlan.items.find(it => it.type === 'camera' && it.power && it.mode !== '隐私遮蔽');
      }
      const rObj = validRooms.find(r => r.id === rid);
      const rLabel = rObj ? shortRoomLabel(rObj) : '客厅';

      const pose = solveIndoorCameraPose(rid);
      let eye = pose.eye.clone();
      let target = pose.target.clone();
      if (camItem) {
        const [wx, wz] = planToWorld(camItem.x, camItem.y);
        const dirX = pose.cx - wx, dirZ = pose.cz - wz;
        const len = Math.hypot(dirX, dirZ) || 1;
        // Step 0.16m inward from wall/corner so wall backs never clip the lens
        eye.set(wx + (dirX / len) * 0.16, Math.min(pose.ceilY - 0.28, 2.02), wz + (dirZ / len) * 0.16);
        const panDeg = Number(panOverride ?? camItem.pan ?? 0);
        const panRad = -(panDeg * Math.PI) / 180;
        const vx = pose.cx - eye.x, vz = pose.cz - eye.z;
        const rx = vx * Math.cos(panRad) - vz * Math.sin(panRad);
        const rz = vx * Math.sin(panRad) + vz * Math.cos(panRad);
        target.set(eye.x + rx, 0.72, eye.z + rz);
      }
      indoorCam.position.copy(eye);
      indoorCam.up.set(0, 1, 0);
      indoorCam.lookAt(target);
      indoorCam.updateMatrixWorld();

      // Save main stage state
      const prevSize = renderer.getSize(new T.Vector2());
      const prevPR = renderer.getPixelRatio();
      const prevScanVis = scanHome.visible;
      const prevCustVis = customHome.visible;
      const prevBaseVis = base.visible;
      const prevSelVis = selRing.visible;
      const prevCurVis = cursorGroup.visible;
      const prevPassVis = passage.visible;
      const prevSky = sky.intensity;
      const prevSun = sun.intensity;
      const prevDevVis = new Map();
      const prevMarkerVis = new Map();
      for (const [did, v] of deviceVisuals) {
        prevDevVis.set(did, v.node.visible);
        // Hide the shooting camera's own housing + FOV cone so it never occludes its own feed
        v.node.visible = camItem ? (did !== camItem.id) : true;
        if (v.coneMesh) v.coneMesh.visible = false;
        if (v.marker) {
          prevMarkerVis.set(did, v.marker.visible);
          v.marker.visible = false;
        }
      }

      // Configure authentic enclosed indoor room lighting
      scanHome.visible = isScanMode();
      customHome.visible = !isScanMode();
      base.visible = true;
      selRing.visible = false;
      cursorGroup.visible = false;
      passage.visible = false;
      indoorCeiling.position.set(pose.cx, pose.ceilY - 0.01, pose.cz);
      indoorCeiling.visible = true;

      const roomLamps = (localPlan.items || []).filter(it =>
        (it.type === 'lamp' || it.type === 'switch') &&
        (roomOfPlanItem(it)?.id === rid || (rid === 'living' && it.mount === 'ceiling'))
      );
      const activeLamp = roomLamps.find(it => it.power);
      const lampLvl = activeLamp ? (Number(activeLamp.level ?? 70) / 100) : 0;
      const envLux = Number(snapshot?.climate?.lux ?? 95);
      const daylight = activeLamp ? 0.42 : Math.max(0.06, Math.min(0.48, (envLux - 40) / 360));
      const nvMode = camItem?.night_vision || '自动';
      const irBoost = nvMode === '开启' ? 0.42 : (nvMode === '自动' && !activeLamp && daylight < 0.2 ? 0.25 : 0);

      sky.intensity = 0.18 + daylight * 0.65 + lampLvl * 0.95 + irBoost;
      sun.intensity = 0.08 + daylight * 0.45 + irBoost * 0.5;

      if (activeLamp) {
        const tintMap = { '暖白': '#ffd6a1', '自然光': '#fff4e0', '冷白': '#e0f0ff' };
        indoorBounceLight.color.set(tintMap[activeLamp.color_temp] || '#ffd6a1');
        indoorBounceLight.position.set(pose.cx, pose.ceilY - 0.26, pose.cz);
        indoorBounceLight.intensity = 0.8 + lampLvl * 3.1;
        indoorBounceLight.visible = true;
      } else {
        indoorBounceLight.visible = false;
        indoorBounceLight.intensity = 0;
      }

      // Render synchronous 560x350 indoor camera frame & immediately restore main viewport
      renderer.setPixelRatio(1);
      renderer.setSize(560, 350, false);
      renderer.render(scene, indoorCam);
      snapCtx.drawImage(canvas, 0, 0, 560, 350);

      indoorCeiling.visible = false;
      indoorBounceLight.visible = false;
      sky.intensity = prevSky;
      sun.intensity = prevSun;
      scanHome.visible = prevScanVis;
      customHome.visible = prevCustVis;
      base.visible = prevBaseVis;
      selRing.visible = prevSelVis;
      cursorGroup.visible = prevCurVis;
      passage.visible = prevPassVis;
      for (const [did, v] of deviceVisuals) {
        v.node.visible = prevDevVis.get(did);
        if (v.coneMesh) {
          const dObj = localPlan.items.find(x => x.id === did);
          v.coneMesh.visible = Boolean(dObj && dObj.power && dObj.mode !== '隐私遮蔽');
        }
        if (v.marker) v.marker.visible = prevMarkerVis.get(did);
      }
      renderer.setPixelRatio(prevPR);
      renderer.setSize(prevSize.x, prevSize.y, false);
      renderer.render(scene, camera);

      const dataUrl = snapCanvas.toDataURL('image/jpeg', 0.86);
      const out = { dataUrl, room: rid, label: camItem?.name || `${rLabel}镜头`, deviceId: camItem?.id || null, isUpload: false };
      if (camItem) {
        camLiveFeedMap.set(camItem.id, dataUrl);
        camLiveSigMap.set(camItem.id, `${camItem.power}|${camItem.mode}|${panOverride ?? camItem.pan ?? 0}`);
        const imgEl = el('camDevFeedImg');
        if (imgEl && activeDeviceId === camItem.id) imgEl.src = dataUrl;
      }
      return out;
    }

    function inferRoomFromUtterance(text) {
      if (!localPlan?.rooms) return null;
      for (const r of localPlan.rooms) {
        if (!r.restricted && (text.includes(r.name) || text.includes(shortRoomLabel(r)))) return r.id;
      }
      const pairs = [
        [['客厅', '起居'], ['living']], [['餐厅'], ['dining']], [['厨房'], ['kitchen']],
        [['主卧'], ['bed', 'master']], [['次卧', '长辈', '老人'], ['bed2', 'elder']],
        [['书房', '工作', '看书'], ['bed3', 'study']], [['客房'], ['bed4']],
        [['玄关', '门口'], ['entry']], [['走廊', '过道'], ['hall']]
      ];
      for (const [words, rids] of pairs) {
        if (words.some(w => text.includes(w))) {
          const hit = localPlan.rooms.find(r => !r.restricted && rids.includes(r.id));
          if (hit) return hit.id;
        }
      }
      return null;
    }

    let traceTimers = [];
    function clearTraceTimers() {
      while (traceTimers.length) clearTimeout(traceTimers.pop());
    }

    function shortStepDetail(detail) {
      const s = String(detail || '').trim();
      if (s.includes('→') && s.length > 17) return s.split('→').pop().trim();
      return s;
    }

    function focusSpatialStep(step) {
      if (!step || !localPlan) return;
      let did = step.device_id;
      if (!did && step.room_id) {
        const rmItem = localPlan.items.find(it =>
          ['lamp', 'ac', 'curtain', 'switch'].includes(it.type) && roomOfPlanItem(it)?.id === step.room_id
        );
        if (rmItem) did = rmItem.id;
      }
      if (did && localPlan.items.some(x => x.id === did)) {
        activeDeviceId = did;
        updateSelectionRing();
        renderDevices();
        repaint();
      }
    }

    function renderSiriThinking(quoteText) {
      clearTraceTimers();
      const box = el('replyBubble');
      box.classList.remove('is-harness-running');
      box.classList.add('is-thinking');
      box.innerHTML = `
        <button type="button" class="siri-close" aria-label="关闭">✕</button>
        ${quoteText ? `<div class="siri-quote">“${esc(quoteText)}”</div>` : ''}
        <div class="siri-thinking">
          <span class="siri-pulse-dot" aria-hidden="true"></span>
          <span>正在感知空间…</span>
        </div>
      `;
      box.hidden = false;
      box.querySelector('.siri-close').onclick = () => { clearTraceTimers(); box.hidden = true; };
    }

    function renderMiniMarkdown(raw) {
      const inline = s => esc(s)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');
      const lines = String(raw || '').trim().split(/\r?\n/);
      const out = [];
      let inList = false;
      for (const ln of lines) {
        const t = ln.trim();
        const bullet = t.match(/^(?:[-*•]|\d+\.)\s+(.+)$/);
        if (bullet) {
          if (!inList) { out.push('<ul class="siri-md-list">'); inList = true; }
          out.push(`<li>${inline(bullet[1])}</li>`);
          continue;
        }
        if (inList) { out.push('</ul>'); inList = false; }
        if (!t) continue;
        const head = t.match(/^#{1,4}\s+(.+)$/);
        if (head) out.push(`<div class="siri-md-h">${inline(head[1])}</div>`);
        else out.push(`<div class="siri-md-p">${inline(t)}</div>`);
      }
      if (inList) out.push('</ul>');
      return out.join('');
    }

    function renderSiriWidgets(widgets) {
      if (!Array.isArray(widgets) || !widgets.length) return '';
      return widgets.map(w => {
        const items = Array.isArray(w.items) ? w.items : [];
        if (!items.length) return '';
        if (w.kind === 'timeline') {
          return `
            <div class="siri-w-box">
              ${w.title ? `<div class="siri-w-head">${esc(w.title)}</div>` : ''}
              <div class="siri-w-timeline">
                ${items.map(it => `
                  <div class="siri-w-row">
                    ${it.time ? `<span class="siri-w-time">${esc(it.time)}</span>` : ''}
                    <span class="siri-w-title">${esc(it.title)}</span>
                    ${it.tag ? `<span class="siri-w-tag">${esc(it.tag)}</span>` : ''}
                  </div>`).join('')}
              </div>
            </div>`;
        }
        if (w.kind === 'metrics') {
          return `
            <div class="siri-w-box">
              ${w.title ? `<div class="siri-w-head">${esc(w.title)}</div>` : ''}
              <div class="siri-w-metrics">
                ${items.map(it => `
                  <div class="siri-w-metric">
                    <span class="siri-w-mlabel">${esc(it.label)}</span>
                    <strong class="siri-w-mval">${esc(it.value)}</strong>
                    ${it.sub ? `<span class="siri-w-msub">${esc(it.sub)}</span>` : ''}
                  </div>`).join('')}
              </div>
            </div>`;
        }
        if (w.kind === 'actions') {
          return `
            <div class="siri-options">
              ${items.map(it => `<button type="button" class="siri-opt-pill" data-siri-opt="${esc(it.prompt || it.label)}">${esc(it.label)}</button>`).join('')}
            </div>`;
        }
        return '';
      }).join('');
    }

    function renderSiriCard(quoteText, res) {
      clearTraceTimers();
      const box = el('replyBubble');
      box.classList.remove('is-thinking', 'is-harness-running');

      const trace = Array.isArray(res.trace) ? res.trace : [];
      const traceHTML = trace.length ? `
        <div class="siri-trace" id="siriTraceBox">
          <button type="button" class="siri-trace-head" id="siriTraceToggle" aria-expanded="true">
            <span class="siri-trace-head-left">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z"/></svg>
              <span id="siriTraceLabel">正在协同 (1/${trace.length})</span>
            </span>
            <svg class="siri-trace-chevron" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
          </button>
          <div class="siri-trace-collapse">
            <div class="siri-trace-list">
              ${trace.map((st, idx) => `
                <div class="siri-step" data-step-idx="${idx}" title="${esc(st.detail || '')}">
                  <span class="siri-step-dot is-${esc(st.kind || 'probe')}"></span>
                  <span class="siri-step-title">${esc(st.title)}</span>
                  <span class="siri-step-detail">${esc(shortStepDetail(st.detail))}</span>
                </div>
              `).join('')}
            </div>
          </div>
        </div>` : '';

      const cardsHTML = (res.cards || []).map(c => {
        const orb = itemOrb({ type: c.type, mode: c.state?.includes('制热') ? '制热' : '制冷' });
        return `
          <div class="siri-platter ${c.on ? 'is-on' : ''}" data-siri-dev="${esc(c.id)}">
            <span class="siri-platter-orb ${orb.cls}">${orb.svg}</span>
            <span class="siri-platter-name">${esc(c.name)}</span>
            <span class="siri-platter-state">${esc(c.state)}</span>
          </div>`;
      }).join('');

      let actionsHTML = '';
      if (res.requires_confirm) {
        const itemsById = new Map((localPlan?.items || []).map(x => [x.id, x]));
        const riskItems = (res.proposed_actions || []).map(a => {
          const it = itemsById.get(a.deviceId);
          const nm = it ? it.name : a.deviceId;
          const desc = a.capability === 'locked' ? (a.value ? '上锁' : '开锁') : `${a.capability} → ${a.value}`;
          return `<li>• <strong>${esc(nm)}</strong>：${esc(desc)}</li>`;
        });
        if (!riskItems.length && Array.isArray(res.trace)) {
          res.trace.filter(s => s.kind === 'guard').forEach(s => {
            riskItems.push(`<li>• <strong>${esc(s.title)}</strong>：${esc(s.detail)}</li>`);
          });
        }
        actionsHTML = `
          <div class="siri-risk-box" id="siriRiskBox">
            <div class="siri-risk-head">
              <span class="siri-risk-badge">安全二次确认</span>
              <span>${esc(res.risk_summary || '确认执行以下高风险操作？')}</span>
            </div>
            ${riskItems.length ? `<ul class="siri-risk-list">${riskItems.join('')}</ul>` : ''}
            <div class="siri-risk-acts">
              <button type="button" class="btn-secondary" data-cf-no style="height:27px;padding:0 11px;font-size:.74rem">暂不执行</button>
              <button type="button" class="btn-primary siri-risk-confirm" data-cf="${esc(res.confirm_token)}" style="height:27px;padding:0 12px;font-size:.74rem">确认执行</button>
            </div>
          </div>`;
      } else if (res.options?.length) {
        actionsHTML = `
          <div class="siri-options">
            ${res.options.map(o => `<button type="button" class="siri-opt-pill" data-siri-opt="${esc(o.text)}">${esc(o.label)}</button>`).join('')}
          </div>`;
      }

      const suggestHTML = (res.suggest_scene && snapshot?.permissions?.canEditLayout) ? `
        <div class="siri-suggest-scene" id="siriSuggestScene">
          <span>顺手存成场景「${esc(res.suggest_scene.name)}」？</span>
          <span class="siri-suggest-acts">
            <button type="button" class="siri-opt-pill is-primary" data-save-suggest>保存</button>
            <button type="button" class="siri-opt-pill" data-skip-suggest>不用</button>
          </span>
        </div>` : '';

      const undoHTML = (res.undo_entry && snapshot?.permissions?.canEditLayout) ? `
        <div class="siri-suggest-scene" id="siriUndoBox">
          <span>${esc(res.undo_entry.summary)}</span>
          <span class="siri-suggest-acts">
            <button type="button" class="siri-opt-pill is-primary" data-undo-id="${esc(res.undo_entry.id)}">撤回恢复</button>
          </span>
        </div>` : '';

      const insHTML = (res.inspection_alert && snapshot?.permissions?.canEditLayout) ? `
        <div class="siri-suggest-scene" id="siriInsBox">
          <span>需要一键处理吗？</span>
          <span class="siri-suggest-acts">
            <button type="button" class="siri-opt-pill is-primary" data-siri-ins-apply>一键关闭</button>
            <button type="button" class="siri-opt-pill" data-siri-ins-skip>忽略</button>
          </span>
        </div>` : '';

      const widgetsHTML = renderSiriWidgets(res.ui_widgets);
      const jr = res.jev_routing;
      const isLlmRoute = jr
        ? jr.route !== 'local_rules'
        : (res.tier_used === 'home_harness' || res.tier_used === 'local_vlm');
      const totalMs = res.latency_ms != null ? `${res.latency_ms}ms` : (jr?.latency_ms != null ? `${jr.latency_ms}ms` : '');
      const routeDotTitle = isLlmRoute ? `LLM 推理 · ${totalMs}`.trim() : `本地规则 · ${totalMs}`.trim();
      const routeDotHTML = (jr || res.tier_used)
        ? `<span class="siri-route-dot ${isLlmRoute ? 'is-llm' : 'is-local'}" title="${esc(routeDotTitle)}" aria-label="${isLlmRoute ? 'LLM 路由' : '本地路由'}"></span>`
        : '';

      box.innerHTML = `
        <button type="button" class="siri-close" aria-label="关闭">✕</button>
        ${(routeDotHTML || quoteText) ? `
          <div class="siri-head">
            ${routeDotHTML}
            ${quoteText ? `<div class="siri-quote">“${esc(quoteText)}”</div>` : ''}
          </div>` : ''}
        ${traceHTML}
        <div class="siri-reply">${renderMiniMarkdown(res.reply || res.explanation)}</div>
        ${cardsHTML ? `<div class="siri-platter-list">${cardsHTML}</div>` : ''}
        ${widgetsHTML}
        ${actionsHTML}
        ${suggestHTML}
        ${undoHTML}
        ${insHTML}
      `;
      box.hidden = false;

      const undoBtn = box.querySelector('[data-undo-id]');
      if (undoBtn) {
        undoBtn.onclick = async () => {
          try {
            const uRes = await api.undoChange(currentKey, undoBtn.dataset.undoId);
            applySnapshot(uRes.snapshot, false);
            box.querySelector('#siriUndoBox')?.remove();
            showToast(uRes.restored || '已撤回恢复');
          } catch (err) { showToast(err.message, true); }
        };
      }
      const siriInsApply = box.querySelector('[data-siri-ins-apply]');
      if (siriInsApply) {
        siriInsApply.onclick = async () => {
          try {
            const iRes = await api.applyInspection(currentKey);
            applySnapshot(iRes.snapshot, false);
            box.querySelector('#siriInsBox')?.remove();
            showToast('已一键关闭');
          } catch (err) { showToast(err.message, true); }
        };
      }
      const siriInsSkip = box.querySelector('[data-siri-ins-skip]');
      if (siriInsSkip) {
        siriInsSkip.onclick = async () => {
          try { applySnapshot(await api.dismissInspection(currentKey), false); } catch {}
          box.querySelector('#siriInsBox')?.remove();
        };
      }

      const saveSug = box.querySelector('[data-save-suggest]');
      if (saveSug && res.suggest_scene) {
        saveSug.onclick = async () => {
          try {
            const sg = res.suggest_scene;
            const sid = `scene_${Date.now().toString(36)}`;
            const saved = await api.saveScene(currentKey, {
              id: sid, name: sg.name, kind: sg.kind || 'activity', scope: sg.scope || 'rooms',
              enable_climate: false, actions: sg.actions
            });
            applySnapshot(saved.snapshot, false);
            box.querySelector('#siriSuggestScene')?.remove();
            showToast(`已存为场景「${sg.name}」`);
          } catch (err) { showToast(err.message, true); }
        };
      }
      const skipSug = box.querySelector('[data-skip-suggest]');
      if (skipSug) skipSug.onclick = () => box.querySelector('#siriSuggestScene')?.remove();

      if (trace.length) {
        box.classList.add('is-harness-running');
        const tBox = box.querySelector('#siriTraceBox');
        const tBtn = box.querySelector('#siriTraceToggle');
        const tLbl = box.querySelector('#siriTraceLabel');
        const stepEls = [...box.querySelectorAll('.siri-step')];
        tBtn.onclick = () => {
          const collapsed = tBox.classList.toggle('is-collapsed');
          tBtn.setAttribute('aria-expanded', String(!collapsed));
        };
        stepEls.forEach((row, idx) => {
          row.onclick = () => focusSpatialStep(trace[idx]);
        });
        trace.forEach((st, idx) => {
          const tid = setTimeout(() => {
            stepEls.forEach((r, j) => r.classList.toggle('is-current', j === idx));
            stepEls[idx]?.classList.add('is-visible');
            if (tLbl) tLbl.textContent = idx + 1 < trace.length ? `正在协同 (${idx + 1}/${trace.length})` : `已完成 ${trace.length} 步协同`;
            focusSpatialStep(st);
          }, idx * 210);
          traceTimers.push(tid);
        });
        traceTimers.push(setTimeout(() => {
          stepEls.forEach(r => r.classList.remove('is-current'));
          box.classList.remove('is-harness-running');
        }, trace.length * 210 + 260));
      }

      box.querySelector('.siri-close').onclick = () => { clearTraceTimers(); box.hidden = true; };
      box.querySelectorAll('[data-siri-dev]').forEach(pl => {
        pl.onclick = () => {
          activeDeviceId = pl.dataset.siriDev;
          updateSelectionRing();
          renderDevices();
          repaint();
        };
      });
      box.querySelectorAll('[data-siri-opt]').forEach(btn => {
        btn.onclick = () => submitUtterance(btn.dataset.siriOpt);
      });
      const cfBtn = box.querySelector('[data-cf]');
      if (cfBtn) {
        cfBtn.onclick = async ev => {
          const btn = ev.currentTarget;
          btn.disabled = true;
          try {
            const cRes = await api.butlerConfirm(currentKey, btn.dataset.cf);
            applySnapshot(cRes.snapshot, false);
            showToast('已确认并执行');
            renderSiriCard(quoteText, { reply: cRes.reply || cRes.explanation || '好的，已全部执行。', cards: [] });
          } catch (err) {
            btn.disabled = false;
            showToast(err.message, true);
          }
        };
      }
      const cfNo = box.querySelector('[data-cf-no]');
      if (cfNo) cfNo.onclick = () => { clearTraceTimers(); box.hidden = true; };
    }

    async function submitUtterance(rawText) {
      const text = (rawText || '').trim();
      if (!text && !camAttachment) return;

      // Auto-capture indoor room camera when user asks to visually inspect a room!
      const wantsVisual = ['看看', '看一眼', '你看', '画面', '镜头', '摄像头', '监控', '光线怎么样'].some(w => text.includes(w))
        && !['哪个房间', '哪间房', '哪盏灯', '最冷', '最热', '最亮', '最暗'].some(w => text.includes(w));
      let snapCam = camAttachment;
      if (!snapCam && wantsVisual) {
        const mentionedRoom = inferRoomFromUtterance(text);
        const curCam = localPlan?.items.find(x => x.id === activeDeviceId && x.type === 'camera' && x.power && x.mode !== '隐私遮蔽');
        if (curCam && !mentionedRoom) {
          snapCam = captureCameraDeviceFeed(curCam);
        } else {
          snapCam = captureCameraDeviceFeed(mentionedRoom || selectedRoom || activeResidentRoom() || 'living');
        }
      }
      camAttachment = null;

      const displayQuote = text || `${snapCam?.label || '室内摄像头'}画面分析`;
      el('butlerInput').value = '';
      renderSiriThinking(displayQuote);
      try {
        const res = await api.butlerChat(currentKey, {
          text: text || '看看这个房间光线怎么样',
          camera_frame: snapCam?.dataUrl || null,
          camera_room: snapCam?.room || selectedRoom || null,
          active_room: selectedRoom || activeResidentRoom() || null,
          active_member_id: snapshot?.active_member_id || null,
          router_mode: 'auto'
        });
        applySnapshot(res.snapshot, false);
        renderSiriCard(displayQuote, res);
      } catch (err) {
        renderSiriCard(displayQuote, { reply: err.message, cards: [] });
      }
    }

    if (el('camUploadInput')) {
      el('camUploadInput').onchange = e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const rid = selectedRoom || activeResidentRoom() || 'living';
          camAttachment = { dataUrl: String(reader.result), room: rid, label: '实景照片', isUpload: true };
          const imgEl = el('camDevFeedImg');
          if (imgEl) imgEl.src = camAttachment.dataUrl;
          el('butlerInput')?.focus();
          showToast('已加载实景照片，可直接向管家提问');
        };
        reader.readAsDataURL(file);
      };
    }

    el('butlerForm').onsubmit = e => {
      e.preventDefault();
      submitUtterance(el('butlerInput').value);
    };

    // Modals Wiring
    document.querySelectorAll('[data-close]').forEach(b => {
      b.onclick = () => { closeMenu(); el(b.dataset.close)?.close(); };
    });

    new ResizeObserver(resize).observe(viewport);
    resize();

    api.ready.then(async ok => {
      if (!ok) return;
      types = await api.types();
      const initial = await api.get(currentKey);
      applySnapshot(initial, true);
      api.syncWeather(currentKey).then(r => { if (r?.snapshot) applySnapshot(r.snapshot, false); }).catch(() => {});
      setInterval(() => {
        if (!document.hidden && snapshot?.climate?.sim_hour == null && localScrubHour === null) {
          syncTimeOfDayAtmosphere();
          sync3DStatesFromPlan();
          repaint();
        }
      }, 30000);
      const pairParam = new URLSearchParams(location.search).get('pair');
      if (pairParam && initial?.permissions?.canEditLayout) {
        manageStudio?.openWithPairCode?.(pairParam);
      }

      // Pre-warm navmesh walker & residents during browser idle time
      const idleInit = window.requestIdleCallback || (fn => setTimeout(fn, 250));
      idleInit(() => {
        if (!walker && isScanMode()) { syncResidentActors(); repaint(); }
      });

      setInterval(async () => {
        if (document.hidden || busyDevices.size || installingBulb || sliderDrag) return;
        const ae = document.activeElement;
        if (ae && ae.tagName === 'INPUT') return;
        try {
          const v = await api.get(currentKey);
          if (v.seq > (snapshot?.seq ?? 0)) {
            applySnapshot(v, false);
          } else if (
            snapshot &&
            (Object.keys(snapshot.overrides || {}).length ||
             Object.keys(v.overrides || {}).length ||
             Object.keys(snapshot.due || {}).length ||
             Object.keys(v.due || {}).length ||
             Object.keys(snapshot.grace_rooms || {}).length ||
             Object.keys(v.grace_rooms || {}).length)
          ) {
            snapshot.overrides = v.overrides;
            snapshot.device_overrides = v.device_overrides;
            snapshot.due = v.due;
            snapshot.grace_rooms = v.grace_rooms;
            renderDevices();
            renderTakeoverBar();
            manageStudio?.refresh();
          }
        } catch {}
      }, 2500);
    }).catch(err => showToast(err.message, true));

  } catch (error) {
    console.warn('Spatial preview error:', error);
    el('fallback').hidden = false;
    el('renderError').hidden = false;
  }
})();
