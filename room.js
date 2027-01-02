import { createAssistantCards } from './frontend/assistant/cards.js';
import { createDevicePanel } from './frontend/spatial/devices.js';
import { createNotifications } from './frontend/spatial/notifications.js';
import { observeHome } from './frontend/core/sync.ts';
import { api } from './frontend/core/api.ts';
import { createHomeManageStudio } from './manage.js';
import { SHORT_ROOM, categories, ICONS } from './frontend/spatial/icons.js';
'use strict';
(() => {
  const el = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const clone = v => JSON.parse(JSON.stringify(v));
  const viewport = el('viewport');



  // Custom Floating Glass Popover Menu
  let activePopover = null;
  let activeTrigger = null;
  let memberDockOpen = false;
  const GUEST_ACTOR_ID = '__guest__';
  const GUEST_AV_SVG = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>';
  const LOCK_MINI_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

  let guestReqPickerOpen = false;
  let guestReqTab = 'room';
  let guestReqRoomId = null;
  let guestReqRoomMin = 30;
  let guestReqExtHours = 2;
  let guestReqNote = '';
  let lastGuestBannerSig = '';
  let prevGuestReqOpen = false;
  let guestPrivFoldOpen = false;
  let guestPrivSelectedId = null;
  let guestPrivDraft = {};
  let guestDraftTargets = {};
  let lastGuestPrivSig = '';
  let lastHeroSig = '';

  function setMemberDockOpen(open) {
    memberDockOpen = Boolean(open);
    const dock = el('userHeroDock');
    const btn = el('activeUserBtn');
    if (dock) dock.classList.toggle('is-open', memberDockOpen);
    if (btn) btn.setAttribute('aria-expanded', String(memberDockOpen));
  }

  function closeMenu() {
    if (activePopover) {
      const stale = activePopover;
      activePopover = null;
      stale.classList.add('is-leaving');
      stale.style.pointerEvents = 'none';
      setTimeout(() => stale.remove(), 140);
    }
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

  const toastHome = el('stageToast')?.parentNode;
  const manageDialogEl = el('manageModal');
  if (manageDialogEl) {
    manageDialogEl.addEventListener('close', () => {
      const node = el('stageToast');
      if (node && toastHome && node.parentNode !== toastHome) toastHome.append(node);
    });
  }
  let toastTimer = 0;
  function showToast(msg, bad = false) {
    const node = el('stageToast');
    if (!node || !msg) return;
    const host = (manageDialogEl?.open ? manageDialogEl : null) || toastHome;
    if (host && host !== node.parentNode) host.append(node);
    node.textContent = msg;
    node.classList.toggle('is-bad', Boolean(bad));
    node.hidden = false;
    // Trigger CSS enter transition cleanly even when updating an already-visible toast
    node.classList.remove('is-visible');
    void node.offsetWidth;
    node.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.classList.remove('is-visible'); }, 2400);
  }

  function syncSlidingPills(scope = document) {
    const bars = [...scope.querySelectorAll('.view-switch, .seg-bar, .swatch-bar')];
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
    const customWallsGroup = new T.Group();
    const deviceNodesGroup = new T.Group();
    scene.add(scanHome, customHome, customWallsGroup, deviceNodesGroup);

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
      } else if (type === 'floor_heat') {
        iconKey = 'floor_heat'; accent = '#f97316';
      } else if (type === 'vacuum') {
        iconKey = 'vacuum'; accent = '#8b5cf6';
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
      if (['ac', 'humidifier', 'dehumidifier', 'purifier'].includes(type)) iconKey = type;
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
      if (isOn) {
        ctx.shadowColor = accent;
        ctx.shadowBlur = 18;
        ctx.shadowOffsetY = 3;
      } else {
        ctx.shadowColor = 'rgba(15, 23, 42, 0.24)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
      }
      ctx.beginPath();
      ctx.arc(96, 96, 72, 0, Math.PI * 2);
      ctx.fillStyle = isOn ? accent : 'rgba(38, 49, 64, 0.72)';
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(96, 96, 72, 0, Math.PI * 2);
      ctx.strokeStyle = isOn ? '#ffffff' : 'rgba(255, 255, 255, 0.68)';
      ctx.lineWidth = isOn ? 6.5 : 5;
      ctx.stroke();

      const tex = new T.CanvasTexture(c);
      tex.colorSpace = T.SRGBColorSpace;
      badgeCache.set(cacheKey, tex);

      const rawSvg = ICONS[iconKey] || ICONS.power;
      const iconColor = isOn ? '#ffffff' : '#cbd5e1';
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
    const mat = (color, rough = 0.88, opacity = 1) => new T.MeshStandardMaterial({
      color, roughness: rough, side: T.DoubleSide, flatShading: true,
      transparent: opacity < 1, opacity
    });
    const structure = {
      floor: mat('#cbc8bc', 0.90), wall: mat('#ebe7de', 0.92), door: mat('#bba488', 0.84),
      window: mat('#9bb8c4', 0.36), opening: mat('#ebe7de', 0.92)
    };
    const thresholdMat = mat('#cbc8bc', 0.90);
    const wallEdgeMat = new T.LineBasicMaterial({ color: '#7c8794', transparent: true, opacity: 0.20 });
    const roomHighlightGroup = new T.Group();
    const roomOverlays = new Map();
    scene.add(roomHighlightGroup);
    let hoveredRoomId = null;
    let dragTargetRoomId = null;
    const warmStone = new T.Color('#dcd8cf');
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
            const calmTint = new T.Color(tint || original).lerp(warmStone, 0.2);
            mMat = mat(calmTint, 0.84);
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
        if (!part.furniture && part.kind === 'wall') {
          const edges = new T.LineSegments(new T.EdgesGeometry(g, 38), wallEdgeMat);
          edges.matrixAutoUpdate = false;
          edges.updateMatrix();
          scanHome.add(edges);
        }
        if (!part.furniture) rBounds.union(g.boundingBox);
      }
      const floorBounds = new T.Box3().setFromPoints(entry.outline.map(p => vec(p)));
      scanRooms.set(entry.id, { ...entry, bounds: rBounds, floorBounds, neighbors: new Map() });
      if (Array.isArray(entry.outline) && entry.outline.length >= 3) {
        const shape = new T.Shape();
        entry.outline.forEach(([px, pz], idx) => {
          if (idx === 0) shape.moveTo(px, -pz);
          else shape.lineTo(px, -pz);
        });
        shape.closePath();
        const overlay = new T.Mesh(
          new T.ShapeGeometry(shape),
          new T.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0, depthWrite: false })
        );
        overlay.rotation.x = -Math.PI / 2;
        overlay.position.y = 0.016;
        overlay.visible = false;
        overlay.renderOrder = 2;
        roomHighlightGroup.add(overlay);
        roomOverlays.set(entry.id, overlay);
      }
      const labelText = entry.name || SHORT_ROOM[entry.id] || entry.id;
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
    sun.shadow.mapSize.set(2048, 2048);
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
    let walker = null;
    const residentActors = new Map();
    const keysDown = new Set();
    let wasdFrame = 0, wasdLast = null, wasdBlend = 0;

    let showScanObjects = true;
    let colorScanByCategory = true;

    let types = {};
    let snapshot = null;
    let localPlan = null;
    const selection = { active: null, device: null, category: null };
    let hoverDevice = null, hoverCategory = null;
    const changedDevices = new Set();
    let feedbackTimer;
    const HOME_CATEGORIES = [
      { key: 'lighting', label: '灯光', unit: '盏', types: ['lamp', 'switch'], orbCls: 'is-lamp', icon: ICONS.bulb },
      { key: 'climate', label: '空调', unit: '台', types: ['ac'], orbCls: 'is-ac-cool', icon: ICONS.ac },
      { key: 'curtain', label: '窗帘', unit: '扇', types: ['curtain'], orbCls: 'is-curtain', icon: ICONS.curtain },
      { key: 'air', label: '环境净化', unit: '台', types: ['purifier', 'humidifier', 'dehumidifier', 'fan'], orbCls: 'is-fan', icon: ICONS.wind },
      { key: 'security', label: '安防监控', unit: '台', types: ['camera', 'lock'], orbCls: 'is-camera', icon: ICONS.camera },
      { key: 'media', label: '影音家电', unit: '台', types: ['speaker', 'vacuum', 'outlet'], orbCls: 'is-media', icon: ICONS.speaker }
    ];
    function deviceCategory(it) {
      return HOME_CATEGORIES.find(c => c.types.includes(it.type)) || HOME_CATEGORIES[HOME_CATEGORIES.length - 1];
    }
    function groupDevicesByCategory(smarts) {
      const buckets = new Map(HOME_CATEGORIES.map(c => [c.key, []]));
      for (const it of smarts) {
        const match = deviceCategory(it);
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

    const isScanMode = () => currentKey === 'house' && !localPlan?.custom_built;
    const hasActiveMap = () => isScanMode() || Boolean(localPlan?.custom_built);
    const customRoomOverlays = new Map();
    const customRoomLabelSprites = [];
    const customMatCache = new Map();
    let customWalker = null;
    let customWalkerSig = '';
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

    function desired() {
      if (focusPoint) {
        return { x: focusPoint.x, y: focusPoint.y, z: focusPoint.z, polar: 1.31, yaw: yaw3, scale: logHeight(0.35, 0.34), detail: 1 };
      }
      const box = isScanMode() ? scanTotalBounds : customTotalBounds;
      const center = box.getCenter(new T.Vector3());
      const size = box.getSize(new T.Vector3());
      const out = {
        x: center.x, y: plan2D ? 0 : 0.31, z: center.z,
        polar: plan2D ? 0 : tilt3, yaw: plan2D ? 0 : yaw3, detail: 0
      };
      const pad = 2.25;
      const c = Math.abs(Math.cos(yaw3)), s = Math.abs(Math.sin(yaw3));
      const maxH = isScanMode() ? scanTotalBounds.max.y : 2.55;
      out.scale = plan2D
        ? logHeight(size.x + pad, size.z + pad)
        : logHeight(size.x * c + size.z * s + pad, (size.x * s + size.z * c) * Math.cos(tilt3) + maxH * Math.sin(tilt3) + pad);
      return out;
    }

    let state = desired();
    const dampKeys = Object.keys(state);
    const velocity = Object.fromEntries(dampKeys.map(k => [k, 0]));
    let goal = { ...state }, motion = null, lastTime = null, stiffness = 11.5, drawFrame = 0;
    const camTarget = new T.Vector3();
    let canvasRect = { left: 0, top: 0, width: 1, height: 1 };

    // Smooth 3D Device Light/Louver/Curtain Tween Engine (0% CPU when idle)
    let fxFrame = 0, fxLast = null;

    function startFxLoop() {
      if (reduced.matches) return;
      if (!fxFrame) { fxLast = null; fxFrame = requestAnimationFrame(stepFx); }
    }

    function stepFx(now) {
      const dt = fxLast === null ? 1 / 60 : Math.min(0.06, (now - fxLast) / 1000);
      fxLast = now;
      let active = false;
      const kLight = 1 - Math.exp(-11.5 * dt);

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

    // Room controls live in screen space so their hit areas never shrink with the mesh.
    const bubbleLayer = document.createElement('div');
    bubbleLayer.className = 'plan-bubbles';
    bubbleLayer.hidden = true;
    viewport.append(bubbleLayer);
    const bubbles = [];
    const bubbleDevices = new Map();

    function rebuildBubbles() {
      bubbles.length = 0;
      bubbleDevices.clear();
      bubbleLayer.replaceChildren();
      for (const room of localPlan.rooms) {
        if (room.restricted) continue;
        const bounds = isScanMode() ? scanRooms.get(room.id)?.floorBounds : customRoomBounds.get(room.id);
        if (!bounds) continue;
        const items = localPlan.items.filter(it => deviceVisuals.get(it.id)?.marker &&
          (roomOfPlanItem(it)?.id || (it.mount === 'ceiling' && 'living')) === room.id);
        const node = document.createElement('div');
        node.className = 'plan-bubble';
        node.dataset.roomBubble = room.id;
        node.innerHTML = `<div class="bubble-head"><button type="button" class="bubble-name" data-place="${esc(room.id)}">${esc(shortRoomLabel(room))}</button><span class="bubble-members" data-room-members="${esc(room.id)}"></span></div>`;
        for (const it of items) {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.mapDevice = it.id;
          node.append(button);
          bubbleDevices.set(it.id, button);
        }
        const columns = Math.min(4, Math.max(1, items.length));
        node.style.setProperty('--cols', columns);
        bubbleLayer.append(node);
        const center = bounds.getCenter(new T.Vector3());
        center.y = 0;
        bubbles.push({ id: room.id, node, center, columns, rows: Math.ceil(items.length / 4), membersSig: '' });
      }
      syncBubbles();
      syncBubbleMembers();
    }

    function memberStatusText(mb) {
      if (mb.presence === 'away') return '已离家';
      if (mb.presence === 'arriving') return '快到家';
      if (mb.sleeping) return '睡眠中';
      return '在家';
    }

    function isGuestRoomAllowed(rid) {
      if (snapshot?.role !== 'guest') return true;
      if (!rid) return false;
      const rm = (localPlan?.rooms || []).find(r => r.id === rid);
      return Boolean(rm && !rm.restricted);
    }

    function getGuestActorDesc() {
      return { id: GUEST_ACTOR_ID, name: snapshot?.guest_pass?.label || '访客', isGuest: true };
    }

    function syncBubbleMembers() {
      const isGuest = snapshot?.role === 'guest';
      const members = isGuest
        ? [getGuestActorDesc()]
        : (Array.isArray(snapshot?.members) ? snapshot.members : []);
      const activeId = isGuest ? GUEST_ACTOR_ID : String(snapshot?.active_member_id ?? members[0]?.id ?? '');
      for (const bubble of bubbles) {
        const slot = bubble.node.querySelector('[data-room-members]');
        if (!slot) continue;
        const here = [];
        for (const mb of members) {
          const entry = residentActors.get(String(mb.id));
          if (entry?.visible && entry.roomId === bubble.id) here.push(mb);
        }
        // Keep active member last so it sits on top in the overlapped cluster
        here.sort((a, b) => (String(a.id) === activeId ? 1 : 0) - (String(b.id) === activeId ? 1 : 0));
        const sig = here.map(m => `${m.id}:${m.name}:${m.avatar_url}:${m.avatar_color}:${Boolean(m.sleeping)}:${String(m.id) === activeId}:${activeWalks.has(String(m.id))}`).join('|');
        if (bubble.membersSig === sig) continue;
        bubble.membersSig = sig;
        slot.innerHTML = here.map(mb => {
          const id = String(mb.id);
          const lbl = `${mb.name} ${memberStatusText(mb)}`;
          const awayCls = activeWalks.has(id) ? ' is-walking-away' : '';
          return `<button type="button" class="bubble-member-btn${awayCls}" data-map-member="${esc(id)}" data-sleeping="${Boolean(mb.sleeping)}" aria-pressed="${id === activeId}" title="${esc(lbl)}" aria-label="${esc(lbl)}">${avatarMarkup(mb)}</button>`;
        }).join('');
        const nextCols = Math.max(bubble.columns, Math.min(4, here.length ? Math.max(bubble.columns, 2) : bubble.columns));
        bubble.node.style.setProperty('--cols', nextCols);
        bubble.pose = null;
      }
    }

    function syncBubbles() {
      for (const it of localPlan.items) {
        const button = bubbleDevices.get(it.id);
        if (!button) continue;
        const { iconKey, accent, isOn } = resolveBadgeStyle(it);
        if (button.dataset.icon !== iconKey) {
          button.className = 'bubble-device';
          button.dataset.icon = iconKey;
          button.innerHTML = ICONS[iconKey] || ICONS.power;
          button.style.setProperty('--tint', accent);
        }
        button.classList.toggle('on', it.type === 'camera' ? isOn : isItemOn(it));
        const label = it.name + ' ' + shortStateText(it);
        if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
      }
    }

    function layoutBubbles(width, height, reserve, metersPerPixel, portraitBoxes) {
      const visible = plan2D && state.polar < 0.22 && !focusPoint && !placingDevice && !spatialEditMode;
      if (bubbleLayer.hidden === visible) {
        previewDevice();
        bubbleLayer.hidden = !visible;
      }
      if (!visible) return;
      const right = width - reserve;
      const compact = metersPerPixel > (bubbleLayer.classList.contains('compact') ? .032 : .035);
      if (compact !== bubbleLayer.classList.contains('compact')) {
        bubbleLayer.classList.toggle('compact', compact);

      }
      const scale = compact ? 1 : T.MathUtils.clamp(.024 / metersPerPixel, .8, 1);
      const point = new T.Vector3();
      const project = pos => {
        point.copy(pos).project(camera);
        return { x: (1 + point.x) * width / 2, y: (1 - point.y) * height / 2 };
      };
      const occupied = portraitBoxes;
      const people = occupied.slice();
      // Keep anchors stable while walking. Only solve collisions for a new camera pose.
      const pose = [right, height, state.x, state.z, state.scale, state.polar, state.yaw, compact, compact ? selectedRoom : null].join(':');
      for (const bubble of bubbles) {
        const { node, center, columns, rows } = bubble;
        const { x, y } = project(center);
        const collapsed = compact && bubble.id !== selectedRoom;
        if (bubble.collapsed !== collapsed) {
          bubble.collapsed = collapsed;
          node.classList.toggle('collapsed', collapsed);
          for (const button of node.querySelectorAll('.bubble-device')) button.inert = collapsed;
        }
        const w = collapsed ? 58 : Math.max(84, columns * 30 + 18) * scale;
        const h = collapsed ? 40 : (34 + rows * 31) * scale;
        const outside = x < 0 || x > right || y < 0 || y > height;
        if (node.hidden !== outside) node.hidden = outside;
        if (node.hidden) continue;
        if (bubble.pose === pose) {
          occupied.push(bubble.box);
          continue;
        }
        let best, cost = Infinity;
        for (let i = 0; i <= 10; i++) {
          for (let j = 0; j < (i ? 12 : 1); j++) {
            const angle = j * Math.PI / 6;
            const cx = T.MathUtils.clamp(x + 16*i*Math.cos(angle), w/2+5, right-w/2-5);
            const cy = T.MathUtils.clamp(y + 16*i*Math.sin(angle), h/2+80, height-h/2-78);
            let score = Math.hypot(cx-x, cy-y);
            if (bubble.box) score += .45 * Math.hypot(cx-bubble.box.x, cy-bubble.box.y);
            for (const rect of occupied) {
              const dx = (rect.w+w)/2 + 6 - Math.abs(cx-rect.x);
              const dy = (rect.h+h)/2 + 6 - Math.abs(cy-rect.y);
              if (dx > 0 && dy > 0) score += 1000 + dx*dy;
            }
            if (score < cost) {
              cost = score;
              best = { x: cx, y: cy, w, h };
            }
          }
          if (cost <= 16*(i+1)) break;
        }
        bubble.pose = pose;
        bubble.box = best;
        occupied.push(best);
        node.style.transform = `translate3d(${(best.x-w/2).toFixed(2)}px,${(best.y-h/2).toFixed(2)}px,0) scale(${scale})`;
      }
      syncBubbleHighlights();
    }

    function syncBubbleHighlights() {
      for (const [id, button] of bubbleDevices) {
        button.classList.toggle('linked', hoverDevice === id || !!hoverCategory && deviceVisuals.get(id)?.category === hoverCategory);
        button.classList.toggle('selected', selection.device === id);
        button.classList.toggle('updated', changedDevices.has(id));
      }
    }
    bubbleLayer.addEventListener('pointerover', e => {
      if (e.pointerType !== 'touch') previewDevice(e.target.closest('[data-map-device]')?.dataset.mapDevice);
    });
    bubbleLayer.addEventListener('pointerleave', () => previewDevice());
    bubbleLayer.addEventListener('click', e => {
      if (e.target.closest('[data-map-member]')) return;
      const button = e.target.closest('button');
      if (button?.dataset.mapDevice) openMapDevice(button.dataset.mapDevice);
      if (!button?.dataset.mapDevice) {
        const room = e.target.closest('.plan-bubble')?.querySelector('.bubble-name');
        if (room) lookAtRoom(room.dataset.place);
      }
    });

    function openMapDevice(did) {
      unfocusBulb();
      const item = localPlan.items.find(it => it.id === did);
      if (!item || !Object.keys(types[item.type]?.caps || {}).length) return;
      const room = roomOfPlanItem(item);
      if (room?.restricted) return;
      if (selectedRoom && !(selectedRoom === 'living' && item.mount === 'ceiling')) {
        selectedRoom = room?.id || null;
      }
      selection.category = selectedRoom ? null : deviceCategory(item).key;
      selection.active = selection.device = did;
      syncUI();
      updateURL();
      const controls = el('deviceControls');
      const target = controls.querySelector('.cat-inline-ctrl') || controls;
      target.scrollIntoView({ block: 'nearest', behavior: reduced.matches ? 'instant' : 'smooth' });
      repaint();
    }

    function updateDeviceMarkers(metersPerPixel, polar, detail) {
      const overheadFactor = (1 - T.MathUtils.smoothstep(polar, 0.12, 0.44)) * (1 - T.MathUtils.smoothstep(detail, 0.04, 0.35));
      const lblW = metersPerPixel * 96;
      const activeLabels = isScanMode() ? roomLabelSprites : customRoomLabelSprites;
      for (const { sprite } of roomLabelSprites) {
        sprite.visible = isScanMode() && bubbleLayer.hidden && overheadFactor > 0.05;
        sprite.material.opacity = overheadFactor * 0.96;
        sprite.scale.set(lblW, lblW * (80 / 256), 1);
      }
      for (const { sprite } of customRoomLabelSprites) {
        sprite.visible = !isScanMode() && bubbleLayer.hidden && overheadFactor > 0.05;
        sprite.material.opacity = overheadFactor * 0.96;
        sprite.scale.set(lblW, lblW * (80 / 256), 1);
      }
      void activeLabels;
      const mScale = metersPerPixel * T.MathUtils.clamp(0.72 / metersPerPixel, 26, 38);
      for (const [id, vis] of deviceVisuals) {
        if (!vis.marker) continue;
        const item = localPlan?.items?.find(x => x.id === id);
        const on = item ? isItemOn(item) : false;
        const highlighted = changedDevices.has(id);
        const emphasis = highlighted && detail < 0.35;
        vis.marker.visible = (bubbleLayer.hidden || !bubbleDevices.has(id)) && (emphasis || overheadFactor > 0.015);
        vis.marker.material.opacity = emphasis ? 1 : (on ? overheadFactor : overheadFactor * 0.76);
        vis.marker.renderOrder = emphasis ? 8 : (on ? 7 : 6);
        const baseScale = on ? mScale * 1.05 : mScale * 0.90;
        vis.marker.scale.setScalar(emphasis ? metersPerPixel * 42 : id === selection.active ? baseScale * 1.18 : baseScale);
      }
      syncRoomHighlights();
      const ringAdj = T.MathUtils.clamp(metersPerPixel * 70, 0.85, 2.0);
      floorRing.scale.setScalar(ringAdj);
      topRing.scale.setScalar(ringAdj);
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
      customWallsGroup.visible = showHome;
      base.visible = showHome;
      base.position.y = isScanMode() ? -0.177 : -0.05;
      for (const [id, vis] of deviceVisuals) vis.node.visible = showHome || id === closeupBulbId;

      camera.updateMatrixWorld();
      // Keep matrixWorldInverse in sync BEFORE projecting DOM pins, bubbles, and SVG trails (fixes 1-frame zoom/orbit twitch).
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      const vpW = viewport.clientWidth, vpH = viewport.clientHeight;
      const mpp = (half * 2) / vpH;
      const portraitBoxes = positionPortraits(vpW, vpH);
      updateTrails(vpW, vpH);
      if (spatialEditMode) renderEditOverlay();
      layoutBubbles(vpW, vpH, reservePx, mpp, portraitBoxes);
      updateDeviceMarkers(mpp, polar, state.detail);
      renderer.render(scene, camera);
      positionPreview();
    }

    function repaint() { if (!drawFrame) drawFrame = requestAnimationFrame(render); }

    function stopSpring(keepVelocity = false) {
      if (motion) { cancelAnimationFrame(motion); motion = null; }
      lastTime = null;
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
      unfocusBulb();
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
    const sharedCustomEdgesGeo = new T.EdgesGeometry(sharedUnitBoxGeo, 32);
    const customEdgeMat = new T.LineBasicMaterial({ color: '#7c8794', transparent: true, opacity: 0.22 });
    const sharedGeos = new Set([bulbParts[0], bulbParts[1], sharedSocketGeo, sharedHitGeo, sharedUnitBoxGeo, sharedCustomEdgesGeo]);
    const sharedMats = new Set([sharedBulbMetal, sharedSocketMat, sharedHitMat, customEdgeMat]);
    function cMat(color, rough = 0.88, opacity = 1) {
      const k = `${color}|${rough}|${opacity}`;
      let m = customMatCache.get(k);
      if (!m) {
        m = opacity < 1
          ? new T.MeshStandardMaterial({ color, roughness: rough, metalness: 0.16, transparent: true, opacity })
          : mat(color, rough);
        customMatCache.set(k, m);
        sharedMats.add(m);
      }
      return m;
    }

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
        if (el('clockText')) el('clockText').textContent = clk;
        if (el('timePillBtn')) el('timePillBtn').classList.toggle('is-sim', isSimPinned);
        if (el('twClockBig')) el('twClockBig').textContent = clk;
        const outNum = clim.outdoor !== undefined ? Number(clim.outdoor) : 24;
        const shortWeather = Number(clim.pm25 || 0) >= 75 ? '雾霾' : String(weather).slice(0, 2);
        if (el('outdoorTempVal')) el('outdoorTempVal').textContent = `${Math.round(outNum)}°`;
        if (el('outdoorWeatherLbl')) el('outdoorWeatherLbl').textContent = shortWeather;
        if (el('weatherPopTemp')) el('weatherPopTemp').textContent = `${shortWeather} ${Math.round(outNum)}°`;
        const outDotEl = el('outdoorTempDot');
        if (outDotEl) {
          const outFrac = Math.max(0, Math.min(1, (outNum + 5) / 45));
          const outAng = (140 + outFrac * 260) * Math.PI / 180;
          outDotEl.setAttribute('cx', (20 + 16 * Math.cos(outAng)).toFixed(2));
          outDotEl.setAttribute('cy', (20 + 16 * Math.sin(outAng)).toFixed(2));
        }
        const inNum = Number(clim.indoor ?? 25);
        const inT = inNum.toFixed(1);
        const rh = Math.max(0, Math.min(100, Math.round(Number(clim.humidity ?? 55))));
        const pmVal = Math.round(Number(clim.pm25 ?? 36));
        const luxVal = Math.round(Number(clim.lux ?? 110));
        if (el('inPopTemp')) el('inPopTemp').textContent = `${inT}°`;
        if (el('inPopHum')) el('inPopHum').textContent = `${rh}%`;
        if (el('inPopPm25')) el('inPopPm25').textContent = `${pmVal}`;
        if (el('inPopLux')) el('inPopLux').textContent = `${luxVal} lx`;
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
      if (butlerInp) butlerInp.placeholder = defaultAskPlaceholder(activeMember);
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
      const rSig = (plan.rooms || []).map(r => `${r.id}:${r.name}:${r.restricted ? 1 : 0}:${(r.p || []).length}`).join(',');
      const wSig = `${plan.custom_built ? 1 : 0}:${plan.walls?.length || 0}:${plan.doors?.length || 0}:${plan.windows?.length || 0}:${plan.openings?.length || 0}:${plan.furniture?.length || 0}`;
      const oSig = (plan.openings || []).map(o => `${o.kind}:${Math.round(o.x)},${Math.round(o.y)},${Math.round(o.width || 0)}`).join(',');
      const fSig = (plan.furniture || []).map(f => `${f.kind}:${Math.round(f.x)},${Math.round(f.y)},${Math.round(f.angle || 0)}`).join(',');
      const iSig = (plan.items || [])
        .map(it => `${it.id}:${it.type}:${it.x}:${it.y}:${it.w || 0}:${it.h || 0}:${it.angle || 0}:${it.mount || ''}`)
        .join('|');
      return `${currentKey}#${rSig}#${wSig}#${iSig}#${oSig}#${fSig}`;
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

    function rebuildCustomWalls3D() {
      disposeGroup(customWallsGroup);
      if (!localPlan || !isScanMode()) return;
      const WALL_H = 2.52, WALL_T = 0.11;
      for (const w of (localPlan.walls || [])) {
        if (!w.custom || !w.a || !w.b) continue;
        const [ax, az] = planToWorld(w.a[0], w.a[1]);
        const [bx, bz] = planToWorld(w.b[0], w.b[1]);
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.04) continue;
        const geo = new T.BoxGeometry(len + WALL_T * 0.4, WALL_H, WALL_T);
        const wm = new T.Mesh(geo, structure.wall);
        wm.position.set((ax + bx) / 2, WALL_H / 2, (az + bz) / 2);
        wm.rotation.y = -Math.atan2(bz - az, bx - ax);
        wm.castShadow = true;
        wm.receiveShadow = true;
        wm.matrixAutoUpdate = false;
        wm.updateMatrix();
        const edges = new T.LineSegments(new T.EdgesGeometry(geo, 38), wallEdgeMat);
        wm.add(edges);
        customWallsGroup.add(wm);
      }
      markShadowDirty();
    }

    function rebuild3DFromPlan() {
      disposeGroup(deviceNodesGroup);
      deviceVisuals.clear();
      if (!localPlan) return;
      rebuildCustomWalls3D();

      if (!isScanMode()) {
        disposeGroup(customHome);
        customRoomBounds.clear();
        const pts = localPlan.outline?.length ? localPlan.outline : [[0, 0], [800, 0], [800, 520], [0, 520]];
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        customCenter = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
        const wSpan = Math.max(2, (Math.max(...xs) - Math.min(...xs)) / 100);
        const dSpan = Math.max(2, (Math.max(...ys) - Math.min(...ys)) / 100);
        customTotalBounds = new T.Box3(new T.Vector3(-wSpan / 2, 0, -dSpan / 2), new T.Vector3(wSpan / 2, 2.55, dSpan / 2));

        const slabMat = cMat('#d5dad6', 0.90);
        const zoneTint = { public: '#d9d6cc', rest: '#d0d5df', work: '#ccd9d2', guest: '#dcd5c9', bath: '#c8d7dc' };
        const plasterWallMat = cMat('#ebe7de', 0.88);
        const woodDoorMat = cMat('#8d6e52', 0.72);
        const sillMatC = cMat('#d6d3cb', 0.78);
        const glassPaneMat = cMat('#a5c4d4', 0.14, 0.42);
        const SLAB_H = 0.08, WALL_H = 2.48, WALL_T = 0.12;

        // Clean up previous custom overlays & labels
        for (const ov of customRoomOverlays.values()) {
          roomHighlightGroup.remove(ov);
          ov.geometry?.dispose?.();
          ov.material?.dispose?.();
        }
        customRoomOverlays.clear();
        while (customRoomLabelSprites.length) {
          const item = customRoomLabelSprites.pop();
          roomLabelsGroup.remove(item.sprite);
          item.sprite.material?.map?.dispose?.();
          item.sprite.material?.dispose?.();
        }

        const addCBox = (parent, w, h, d, x, y, z, m, edges = false, yaw = 0) => {
          const mesh = new T.Mesh(sharedUnitBoxGeo, m);
          mesh.scale.set(w, h, d);
          mesh.position.set(x, y, z);
          if (yaw) mesh.rotation.y = yaw;
          mesh.castShadow = m !== glassPaneMat; mesh.receiveShadow = true;
          if (edges) mesh.add(new T.LineSegments(sharedCustomEdgesGeo, customEdgeMat));
          mesh.matrixAutoUpdate = false; mesh.updateMatrix();
          parent.add(mesh);
          return mesh;
        };
        const addCCyl = (parent, rt, rb, h, x, y, z, m, seg = 14) => {
          const mesh = new T.Mesh(new T.CylinderGeometry(rt, rb, h, seg), m);
          mesh.position.set(x, y, z);
          mesh.castShadow = true; mesh.receiveShadow = true;
          mesh.matrixAutoUpdate = false; mesh.updateMatrix();
          parent.add(mesh);
          return mesh;
        };

        const hasOpenings = Array.isArray(localPlan.openings) && localPlan.openings.length > 0;
        if (!hasOpenings) {
          const slab = new T.Mesh(new T.BoxGeometry(wSpan + 0.14, 0.06, dSpan + 0.14), slabMat);
          slab.position.y = -0.03; slab.receiveShadow = true;
          slab.matrixAutoUpdate = false; slab.updateMatrix();
          customHome.add(slab);
        }

        for (const r of (localPlan.rooms || [])) {
          const rxs = r.p.map(p => p[0]), rys = r.p.map(p => p[1]);
          const [x0, z0] = planToWorld(Math.min(...rxs), Math.min(...rys));
          const [x1, z1] = planToWorld(Math.max(...rxs), Math.max(...rys));
          customRoomBounds.set(r.id, new T.Box3(new T.Vector3(x0, 0, z0), new T.Vector3(x1, 2.55, z1)));
          if (r.restricted) continue;

          const sh = new T.Shape();
          r.p.forEach(([px, py], i) => {
            const [wx, wz] = planToWorld(px, py);
            if (i === 0) sh.moveTo(wx, -wz); else sh.lineTo(wx, -wz);
          });
          sh.closePath();

          if (hasOpenings) {
            const sg = new T.ExtrudeGeometry(sh, { depth: SLAB_H, bevelEnabled: false });
            sg.rotateX(-Math.PI / 2);
            const sm = new T.Mesh(sg, slabMat);
            sm.position.y = -SLAB_H; sm.receiveShadow = true; sm.castShadow = true;
            sm.matrixAutoUpdate = false; sm.updateMatrix();
            customHome.add(sm);
          }
          const fg = new T.ShapeGeometry(sh);
          fg.rotateX(-Math.PI / 2);
          const zKey = /卫|浴|bath/i.test(r.name || r.id) ? 'bath' : (r.zone || 'public');
          const fm = new T.Mesh(fg, cMat(zoneTint[zKey] || '#d5d6ce', 0.90));
          fm.position.y = 0.008; fm.receiveShadow = true;
          fm.matrixAutoUpdate = false; fm.updateMatrix();
          customHome.add(fm);

          // Highlight overlay & 3D room label for custom-built room parity
          const ov = new T.Mesh(
            new T.ShapeGeometry(sh),
            new T.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0, depthWrite: false })
          );
          ov.rotation.x = -Math.PI / 2;
          ov.position.y = 0.018;
          ov.visible = false;
          ov.renderOrder = 2;
          roomHighlightGroup.add(ov);
          customRoomOverlays.set(r.id, ov);

          const [lcx, lcz] = r.tag ? planToWorld(r.tag[0], r.tag[1]) : [(x0 + x1) / 2, (z0 + z1) / 2];
          const lblSprite = new T.Sprite(new T.SpriteMaterial({
            map: makeRoomLabelTex(r.name || r.id),
            transparent: true, depthTest: false, depthWrite: false, toneMapped: false
          }));
          lblSprite.position.set(lcx, 0.14, lcz);
          lblSprite.renderOrder = 7;
          roomLabelsGroup.add(lblSprite);
          customRoomLabelSprites.push({ roomId: r.id, sprite: lblSprite });
        }

        if (hasOpenings) {
          const distSeg = (px, pz, ax, az, bx, bz) => {
            const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-6;
            const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
            return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
          };
          const opsW = localPlan.openings.map(op => {
            const [ox, oz] = planToWorld(op.x, op.y);
            return { ...op, ox, oz, w: Number(op.width || 90) / 100, sill: Math.max(0.04, Math.min(1.4, Number(op.sill ?? 88) / 100)) };
          });
          for (const w of (localPlan.walls || [])) {
            const [ax, az] = planToWorld(w.a[0], w.a[1]);
            const [bx, bz] = planToWorld(w.b[0], w.b[1]);
            const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
            if (len < 0.05) continue;
            const ux = dx / len, uz = dz / len, yaw = -Math.atan2(dz, dx);
            const hits = [];
            for (const op of opsW) {
              if (distSeg(op.ox, op.oz, ax, az, bx, bz) > 0.16) continue;
              if (Math.abs((op.ux ?? 1) * ux + (op.uz ?? 0) * uz) < 0.85) continue;
              const cd = (op.ox - ax) * ux + (op.oz - az) * uz, half = op.w * 0.5;
              const s0 = Math.max(0.05, cd - half), s1 = Math.min(len - 0.05, cd + half);
              if (s1 - s0 > 0.18) hits.push({ s0, s1, op });
            }
            hits.sort((a, b) => a.s0 - b.s0);
            let cursor = 0;
            const run = (aD, bD, y0, y1) => {
              const sL = bD - aD, sH = y1 - y0;
              if (sL < 0.02 || sH < 0.02) return;
              const mid = (aD + bD) * 0.5;
              addCBox(customHome, sL, sH, WALL_T, ax + ux * mid, (y0 + y1) * 0.5, az + uz * mid, plasterWallMat, true, yaw);
            };
            for (const { s0, s1, op } of hits) {
              run(cursor, s0, 0, WALL_H);
              const mid = (s0 + s1) * 0.5, ow = s1 - s0;
              const ox = ax + ux * mid, oz = az + uz * mid;
              if (op.kind === 'door') {
                run(s0, s1, 2.08, WALL_H);
                addCBox(customHome, ow + 0.04, 0.026, WALL_T + 0.04, ox, 0.013, oz, woodDoorMat, false, yaw);
                addCBox(customHome, 0.042, 2.08, WALL_T + 0.03, ax + ux * s0, 1.04, az + uz * s0, woodDoorMat, false, yaw);
                addCBox(customHome, 0.042, 2.08, WALL_T + 0.03, ax + ux * s1, 1.04, az + uz * s1, woodDoorMat, false, yaw);
              } else {
                const topY = 2.12;
                run(s0, s1, 0, op.sill);
                run(s0, s1, topY, WALL_H);
                addCBox(customHome, ow, topY - op.sill, 0.024, ox, (op.sill + topY) * 0.5, oz, glassPaneMat, false, yaw);
                addCBox(customHome, ow + 0.04, 0.04, WALL_T + 0.06, ox, op.sill + 0.01, oz, sillMatC, false, yaw);
                if (ow > 1.0) addCBox(customHome, 0.035, topY - op.sill, 0.05, ox, (op.sill + topY) * 0.5, oz, sillMatC, false, yaw);
              }
              cursor = s1;
            }
            run(cursor, len, 0, WALL_H);
          }
        } else {
          for (const w of (localPlan.walls || [])) {
            const [ax, az] = planToWorld(w.a[0], w.a[1]);
            const [bx, bz] = planToWorld(w.b[0], w.b[1]);
            const len = Math.hypot(bx - ax, bz - az);
            if (len < 0.04) continue;
            addCBox(customHome, len + WALL_T * 0.4, WALL_H, WALL_T, (ax + bx) / 2, WALL_H / 2, (az + bz) / 2, plasterWallMat, true, -Math.atan2(bz - az, bx - ax));
          }
          for (const d of (localPlan.doors || [])) {
            const [ax, az] = planToWorld(d.a[0], d.a[1]);
            const [bx, bz] = planToWorld(d.b[0], d.b[1]);
            const len = Math.hypot(bx - ax, bz - az);
            if (len < 0.04) continue;
            addCBox(customHome, len, 0.015, 0.16, (ax + bx) / 2, 0.008, (az + bz) / 2, woodDoorMat, false, -Math.atan2(bz - az, bx - ax));
          }
          for (const win of (localPlan.windows || [])) {
            const [ax, az] = planToWorld(win.a[0], win.a[1]);
            const [bx, bz] = planToWorld(win.b[0], win.b[1]);
            const len = Math.hypot(bx - ax, bz - az);
            if (len < 0.04) continue;
            addCBox(customHome, len, 1.2, 0.05, (ax + bx) / 2, 1.4, (az + bz) / 2, glassPaneMat, false, -Math.atan2(bz - az, bx - ax));
          }
        }

        // Procedural 3D Furniture from RoomPlan Studio (pooled materials & unit box)
        if (Array.isArray(localPlan.furniture)) {
          const woodDark = cMat('#5c4632', 0.76), woodWarm = cMat('#b08962', 0.78), legMat = cMat('#334155', 0.65);
          const ceramic = cMat('#f1f5f9', 0.34), screenMat = cMat('#111827', 0.25), sofaBlue = cMat('#557387', 0.88);
          for (const it of localPlan.furniture) {
            const g = new T.Group();
            const [fx, fz] = planToWorld(it.x, it.y);
            const w = Math.max(0.2, Number(it.w || 80) / 100);
            const d = Math.max(0.2, Number(it.d || 80) / 100);
            g.position.set(fx, 0, fz);
            g.rotation.y = -((Number(it.angle || 0)) * Math.PI) / 180;
            switch (it.kind) {
              case 'sofa3':
              case 'sofaL': {
                addCBox(g, w, 0.14, d, 0, 0.16, 0, cMat('#445e70', 0.88), true);
                addCBox(g, w, 0.44, 0.18, 0, 0.54, -d * 0.40, sofaBlue, true);
                addCBox(g, 0.15, 0.34, d, -w * 0.46, 0.39, 0, sofaBlue, false);
                addCBox(g, 0.15, 0.34, d,  w * 0.46, 0.39, 0, sofaBlue, false);
                addCBox(g, w - 0.32, 0.16, d - 0.24, 0, 0.31, 0.08, sofaBlue, false);
                break;
              }
              case 'armchair':
              case 'chair': {
                addCBox(g, w, 0.16, d, 0, 0.28, 0, cMat('#8b7866', 0.88), false);
                addCBox(g, w, 0.40, 0.14, 0, 0.54, -d * 0.38, cMat('#8b7866', 0.88), false);
                break;
              }
              case 'coffeeTable':
                addCBox(g, w, 0.045, d, 0, 0.40, 0, woodWarm, true);
                addCBox(g, w * 0.82, 0.03, d * 0.78, 0, 0.16, 0, woodDark, false);
                break;
              case 'tvUnit':
                addCBox(g, w, 0.38, d, 0, 0.22, 0, woodDark, true);
                addCBox(g, Math.min(1.5, w * 0.76), 0.84, 0.045, 0, 0.94, -0.02, screenMat, false);
                break;
              case 'bedDouble':
              case 'bedSingle':
                addCBox(g, w, 0.24, d, 0, 0.18, 0, woodWarm, true);
                addCBox(g, w - 0.08, 0.20, d - 0.10, 0, 0.38, 0.03, ceramic, false);
                addCBox(g, w - 0.04, 0.16, d * 0.56, 0, 0.45, d * 0.18, cMat('#7c8fa3', 0.92), false);
                addCBox(g, w, 0.88, 0.10, 0, 0.52, -d * 0.48, woodDark, false);
                break;
              case 'nightstand':
                addCBox(g, w, 0.48, d, 0, 0.24, 0, woodWarm, false);
                break;
              case 'wardrobe':
              case 'fridge':
                addCBox(g, w, it.kind === 'wardrobe' ? 2.0 : 1.78, d, 0, it.kind === 'wardrobe' ? 1.0 : 0.89, 0, it.kind === 'wardrobe' ? cMat('#d8d2c7', 0.85) : cMat('#cbd5e1', 0.42), true);
                break;
              case 'bathtub':
                addCBox(g, w, 0.54, d, 0, 0.27, 0, ceramic, true);
                addCBox(g, w - 0.18, 0.06, d - 0.18, 0, 0.48, 0, cMat('#b8d4e0', 0.22), false);
                break;
              case 'toilet':
                addCBox(g, w, 0.72, d * 0.32, 0, 0.38, -d * 0.32, ceramic, false);
                addCCyl(g, w * 0.44, w * 0.36, 0.38, 0, 0.19, d * 0.10, ceramic, 12);
                break;
              case 'vanity':
              case 'desk':
              case 'diningTable':
              case 'kitchenCounter':
              case 'island':
                addCBox(g, w, it.kind === 'diningTable' || it.kind === 'desk' ? 0.05 : 0.82, d, 0, it.kind === 'diningTable' || it.kind === 'desk' ? 0.74 : 0.41, 0, it.kind === 'vanity' ? ceramic : woodWarm, true);
                break;
              case 'plant':
                addCCyl(g, 0.18, 0.13, 0.36, 0, 0.18, 0, ceramic, 10);
                addCCyl(g, 0.22, 0.14, 0.62, 0, 0.82, 0, cMat('#5c7c60', 0.92), 10);
                break;
              case 'rug':
                addCBox(g, w, 0.015, d, 0, 0.015, 0, cMat('#c9c0b2', 0.95), false);
                break;
              default:
                addCBox(g, w, 0.58, d, 0, 0.29, 0, legMat, false);
            }
            customHome.add(g);
          }
        }
      }

      for (const it of (localPlan.items || [])) {
        if (types[it.type]?.hide_in_main) continue;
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
          const aimYaw = (it.angle != null && Number(it.angle) !== 0)
            ? -((Number(it.angle)) * Math.PI) / 180
            : ((Math.hypot(dx, dz) > 0.08) ? Math.atan2(dx, dz) : 0);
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
            opacity: it.id === selection.active ? 0.22 : 0.11,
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
        } else if (it.type === 'vacuum') {
          const yaw0 = -((it.angle || 0) * Math.PI) / 180;
          // Static floor charging dock pad at the robot's home coordinate
          const dockGroup = new T.Group();
          dockGroup.position.set(wx, 0, wz);
          dockGroup.rotation.y = yaw0;
          const dockPad = new T.Mesh(new T.BoxGeometry(0.32, 0.012, 0.26), mat('#334155', 0.6, 0.12));
          dockPad.position.set(0, 0.006, 0);
          dockPad.receiveShadow = true;
          const dockTower = new T.Mesh(new T.BoxGeometry(0.24, 0.13, 0.048), mat('#1e293b', 0.48, 0.2));
          dockTower.position.set(0, 0.068, -0.105);
          dockTower.castShadow = true;
          const dockStrip = new T.Mesh(new T.BoxGeometry(0.06, 0.008, 0.006), new T.MeshBasicMaterial({ color: '#34d399' }));
          dockStrip.position.set(0, 0.11, -0.079);
          dockGroup.add(dockPad, dockTower, dockStrip);
          deviceNodesGroup.add(dockGroup);

          const node = new T.Group();
          node.position.set(wx, 0.048, wz);
          node.rotation.y = yaw0;
          const chassis = new T.Mesh(new T.CylinderGeometry(0.20, 0.21, 0.088, 28), mat('#2c3440', 0.42, 0.18));
          chassis.castShadow = true; chassis.receiveShadow = true;
          chassis.userData.deviceId = it.id;
          const topRing = new T.Mesh(new T.CylinderGeometry(0.18, 0.18, 0.012, 28), mat('#475569', 0.35, 0.35));
          topRing.position.y = 0.046;
          const lidar = new T.Mesh(new T.CylinderGeometry(0.056, 0.06, 0.036, 20), mat('#0f172a', 0.28, 0.4));
          lidar.position.set(0, 0.064, -0.045);
          lidar.userData.deviceId = it.id;
          const bumper = new T.Mesh(new T.BoxGeometry(0.22, 0.05, 0.05), mat('#e2e8f0', 0.35));
          bumper.position.set(0, 0, 0.185);
          const led = new T.Mesh(new T.BoxGeometry(0.048, 0.014, 0.016), new T.MeshBasicMaterial({ color: it.power ? '#38bdf8' : '#64748b' }));
          led.position.set(0, 0.052, 0.115);
          node.add(chassis, topRing, lidar, bumper, led);
          const marker = new T.Sprite(new T.SpriteMaterial({
            map: getBadgeTexture(it), transparent: true, depthTest: false, depthWrite: false, toneMapped: false
          }));
          marker.position.y = 0.24;
          marker.renderOrder = 6;
          marker.userData.deviceId = it.id;
          node.add(marker);
          deviceNodesGroup.add(node);
          deviceVisuals.set(it.id, {
            node, marker, hit: chassis,
            isVacuum: true, vacuumLed: led, dockStrip,
            dockPos: new T.Vector3(wx, 0, wz),
            dockAngle: yaw0,
            worldPos: new T.Vector3(wx, 0.08, wz),
            isCeilingBulb: false
          });
        } else if (['purifier', 'humidifier', 'dehumidifier'].includes(it.type)) {
          const h3d = it.type === 'purifier' ? 0.66 : 0.52;
          const node = new T.Group();
          node.position.set(wx, h3d / 2, wz);
          node.rotation.y = -((it.angle || 0) * Math.PI) / 180;
          const bodyColor = it.type === 'dehumidifier' ? '#e5edf4' : '#f1f5f9';
          const tower = new T.Mesh(new T.BoxGeometry(0.29, h3d, 0.29), mat(bodyColor, 0.42, 0.06));
          tower.castShadow = true; tower.receiveShadow = true;
          tower.userData.deviceId = it.id;
          const grille = new T.Mesh(new T.BoxGeometry(0.22, 0.018, 0.22), mat('#1e293b', 0.65));
          grille.position.y = h3d / 2 + 0.005;
          const frontSlit = new T.Mesh(new T.BoxGeometry(0.18, h3d * 0.52, 0.014), mat('#334155', 0.72));
          frontSlit.position.set(0, -h3d * 0.06, 0.146);
          const led = new T.Mesh(new T.CylinderGeometry(0.014, 0.014, 0.014, 12), new T.MeshBasicMaterial({ color: it.power ? '#10b981' : '#64748b' }));
          led.rotation.x = Math.PI / 2;
          led.position.set(0, h3d * 0.34, 0.148);
          node.add(tower, grille, frontSlit, led);
          const marker = new T.Sprite(new T.SpriteMaterial({
            map: getBadgeTexture(it), transparent: true, depthTest: false, depthWrite: false, toneMapped: false
          }));
          marker.position.y = h3d / 2 + 0.16;
          marker.renderOrder = 6;
          marker.userData.deviceId = it.id;
          node.add(marker);
          deviceNodesGroup.add(node);
          deviceVisuals.set(it.id, {
            node, marker, hit: tower, worldPos: new T.Vector3(wx, h3d / 2, wz), isCeilingBulb: false
          });
        } else if (it.type === 'speaker') {
          const node = new T.Group();
          node.position.set(wx, 0.13, wz);
          node.rotation.y = -((it.angle || 0) * Math.PI) / 180;
          const body = new T.Mesh(new T.CylinderGeometry(0.105, 0.115, 0.26, 24), mat('#2b303a', 0.68, 0.12));
          body.castShadow = true; body.receiveShadow = true;
          body.userData.deviceId = it.id;
          const topCap = new T.Mesh(new T.CylinderGeometry(0.092, 0.096, 0.016, 24), mat('#475569', 0.35, 0.35));
          topCap.position.y = 0.132;
          const led = new T.Mesh(new T.SphereGeometry(0.012, 10, 10), new T.MeshBasicMaterial({ color: it.power ? '#8b5cf6' : '#64748b' }));
          led.position.set(0, 0.08, 0.106);
          node.add(body, topCap, led);
          const marker = new T.Sprite(new T.SpriteMaterial({
            map: getBadgeTexture(it), transparent: true, depthTest: false, depthWrite: false, toneMapped: false
          }));
          marker.position.y = 0.26;
          marker.renderOrder = 6;
          marker.userData.deviceId = it.id;
          node.add(marker);
          deviceNodesGroup.add(node);
          deviceVisuals.set(it.id, {
            node, marker, hit: body, worldPos: new T.Vector3(wx, 0.16, wz), isCeilingBulb: false
          });
        } else {
          const tspec = types[it.type] || {};
          const hasCaps = Object.keys(tspec.caps || {}).length > 0;
          const iw = Math.max(0.22, (it.w || tspec.w || 45) / 100);
          const idp = Math.max(0.22, (it.h || tspec.h || 40) / 100);
          const h3d = it.type === 'curtain' ? 2.05 : Math.max(0.18, (tspec.height3d || 62) / 100);
          const posY = it.type === 'curtain' ? 1.12 : h3d / 2;

          let bodyHex = tspec.color || '#cbd5e1';
          if (it.type === 'curtain') bodyHex = '#9bbab7';

          const widthFactor = it.type === 'curtain' ? Math.max(0.18, 1 - (Number(it.position ?? 50) / 100) * 0.8) : 1;
          const node = new T.Group();
          node.position.set(wx, posY, wz);
          node.rotation.y = -((it.angle || 0) * Math.PI) / 180;

          if (it.type === 'curtain') {
            const rail = new T.Mesh(new T.BoxGeometry(iw + 0.12, 0.04, 0.055), mat('#64748b', 0.35, 0.55));
            rail.position.y = h3d / 2 + 0.02;
            rail.castShadow = true;
            node.add(rail);
          }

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
      for (const item of localPlan.items) {
        const vis = deviceVisuals.get(item.id);
        if (vis) vis.category = deviceCategory(item).key;
      }
      rebuildBubbles();
      syncVacuumActors();
      lastTopologySig = planTopologySig(localPlan);
      markShadowDirty();
      repaint();
    }

    function sync3DStatesFromPlan() {
      if (!localPlan) return;
      syncBubbles();
      let anyChanged = false;
      for (const it of (localPlan.items || [])) {
        const vis = deviceVisuals.get(it.id);
        if (!vis) continue;
        if (vis.marker) vis.marker.material.map = getBadgeTexture(it);
        if (it.type === 'lamp' || it.type === 'switch') {
          const on = Boolean(it.power);
          const lvl = on ? (Number(it.level ?? 65) / 100) : 0;
          const hex = LAMP_TINT_MAP[it.color_temp] || '#ffd19b';
          const todBoost = currentAtmosphere.lampBoost;
          const nextInt = lvl * (vis.maxIntensity || 7.8) * todBoost;
          const nextEm = lvl * (todBoost > 1.8 ? 1.85 : 1.35);
          const nextCol = new T.Color(hex);
          if (
            vis.tgtIntensity === undefined ||
            Math.abs(nextInt - vis.tgtIntensity) > 0.02 ||
            Math.abs(nextEm - vis.tgtEmissive) > 0.004 ||
            Math.abs(nextCol.r - vis.tgtColor.r) + Math.abs(nextCol.g - vis.tgtColor.g) + Math.abs(nextCol.b - vis.tgtColor.b) > 0.004
          ) anyChanged = true;
          vis.tgtIntensity = nextInt;
          vis.tgtEmissive = nextEm;
          vis.tgtColor.copy(nextCol);
          if (reduced.matches) {
            vis.light.intensity = vis.tgtIntensity;
            vis.diffuser.emissiveIntensity = vis.tgtEmissive;
            vis.light.color.copy(vis.tgtColor);
            vis.diffuser.emissive.copy(vis.tgtColor);
          }
        } else if (vis.isCamera && vis.headGroup) {
          const masked = !it.power || it.mode === '隐私遮蔽';
          const ry = -(Number(it.pan ?? 0) * Math.PI) / 180;
          const rx = masked ? -0.78 : 0.24;
          if (Math.abs(vis.headGroup.rotation.y - ry) > 0.002 || Math.abs(vis.headGroup.rotation.x - rx) > 0.002) anyChanged = true;
          vis.headGroup.rotation.y = ry;
          vis.headGroup.rotation.x = rx;
          if (vis.coneMesh) {
            vis.coneMesh.visible = !masked;
            vis.coneMesh.material.opacity = (it.id === selection.active) ? 0.22 : 0.11;
          }
          if (vis.lensLed) vis.lensLed.material.color.set(!it.power ? '#64748b' : masked ? '#f59e0b' : '#22c55e');
        } else if (vis.acLouver) {
          const nextLouver = it.power ? 0.82 : 0;
          if (vis.tgtAcLouver === undefined || Math.abs(nextLouver - vis.tgtAcLouver) > 0.005) anyChanged = true;
          vis.tgtAcLouver = nextLouver;
          if (vis.acLed) vis.acLed.material.color.set(acLedColorHex(it));
          if (reduced.matches) vis.acLouver.rotation.x = vis.tgtAcLouver;
        } else if (vis.boxMesh) {
          const tspec = types[it.type] || {};
          let bodyHex = tspec.color || '#cbd5e1';
          if (it.type === 'curtain') bodyHex = '#9bbab7';
          const wf = it.type === 'curtain' ? Math.max(0.18, 1 - (Number(it.position ?? 50) / 100) * 0.8) : 1;
          const nextScale = (vis.baseW || 0.45) * wf;
          const nextCol = new T.Color(bodyHex);
          if (
            vis.tgtScaleX === undefined ||
            Math.abs(nextScale - vis.tgtScaleX) > 0.004 ||
            Math.abs(nextCol.r - vis.tgtBodyColor.r) + Math.abs(nextCol.g - vis.tgtBodyColor.g) + Math.abs(nextCol.b - vis.tgtBodyColor.b) > 0.004
          ) anyChanged = true;
          vis.tgtScaleX = nextScale;
          vis.tgtBodyColor.copy(nextCol);
          if (reduced.matches) {
            vis.boxMesh.scale.x = vis.tgtScaleX;
            vis.boxMesh.material.color.copy(vis.tgtBodyColor);
          }
        }
      }
      syncVacuumActors();
      if (!anyChanged) return;
      markShadowDirty();
      if (reduced.matches) repaint();
      else startFxLoop();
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

    // ==========================================================================
    // Avatar Walking (`walk.js`)
    // ==========================================================================
    const SLEEP_MOON_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79Z"/></svg>';
    const avatarMarkup = mb => mb?.isGuest
        ? `<span class="av-fallback is-guest-av" aria-hidden="true">${GUEST_AV_SVG}</span>`
        : (mb.avatar_url
          ? `<img class="user-hero-img" src="${esc(mb.avatar_url)}" alt="${esc(mb.name)}" decoding="async">`
          : `<span class="tv-av is-hero tv-av-${esc(mb.avatar_color || 'blue')}"><span>${esc(memberInitial(mb))}</span></span>`);
    const trailsSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    trailsSvg.setAttribute('class', 'map-trails');
    trailsSvg.setAttribute('aria-hidden', 'true');
    trailsSvg.style.display = 'none';
    viewport.append(trailsSvg);

    const portraits = document.createElement('div');
    portraits.className = 'map-portraits';
    viewport.append(portraits);

    const activeWalks = new Map();
    const vacuumActors = new Map();
    let vacuumAnimFrame = 0, vacuumAnimLast = null;
    const fadingTrails = [];
    let wasdTrail = [];
    let dragPreviewPath = null;
    let walkAnimFrame = 0, walkAnimLast = null;
    let trailFadeFrame = 0;
    let activeMemberCard = null;

    function isRoomSleepDndClient(rm) {
      if (!rm) return false;
      if (rm.sleep) return true;
      return (snapshot?.members || []).some(
        mb => mb.presence === 'home' && mb.sleeping && mb.bedroom_id === rm.id
      );
    }

    function shortestAngleDelta(from, to) {
      let d = (to - from) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      return d;
    }

    function buildVacuumCleaningRoute(item, actor, w) {
      const startWalk = w.nearestWalkable?.(actor.pos) || w.nearestWalkable?.(actor.dockPos) || actor.pos;
      const rooms = (localPlan?.rooms || []).filter(r => !r.restricted);
      let ordered = [];
      if (item.target_room && item.target_room !== 'all') {
        const rm = rooms.find(r => r.id === item.target_room);
        if (!rm || isRoomSleepDndClient(rm)) return null;
        ordered = [rm];
      } else {
        const candidates = [];
        for (const r of rooms) {
          if (isRoomSleepDndClient(r)) continue;
          const testSweep = w.roomSweepPath?.(r.id, { mode: item.mode === '沿边' ? 'edge' : 'zigzag' });
          if (testSweep && testSweep.length >= 2) {
            const spot = w.roomSpot(r.id, 0);
            candidates.push({ room: r, spot, sweep: testSweep });
          }
        }
        let cur = startWalk;
        while (candidates.length) {
          let bestIdx = 0;
          let bestDist = Infinity;
          for (let i = 0; i < candidates.length; i++) {
            const d = cur.distanceTo(candidates[i].spot);
            if (d < bestDist) { bestDist = d; bestIdx = i; }
          }
          const picked = candidates.splice(bestIdx, 1)[0];
          ordered.push(picked);
          cur = picked.sweep[picked.sweep.length - 1];
        }
      }
      if (!ordered.length) return null;
      const waypoints = [];
      const pushWp = (vec, sweeping, roomId) => {
        if (!vec) return;
        const prev = waypoints[waypoints.length - 1];
        if (prev && Math.hypot(vec.x - prev.x, vec.z - prev.z) < 0.05) {
          if (sweeping) prev.sweeping = true;
          return;
        }
        waypoints.push({ x: vec.x, z: vec.z, sweeping: Boolean(sweeping), roomId: roomId || null });
      };
      let cursor = startWalk;
      for (const entry of ordered) {
        const rm = entry.room || entry;
        const sweep = entry.sweep || w.roomSweepPath?.(rm.id, { mode: item.mode === '沿边' ? 'edge' : 'zigzag' });
        if (!sweep || sweep.length < 2) continue;
        const transit = w.pointPath(cursor, sweep[0]) || w.roomPath(cursor, rm.id);
        if (transit && transit.length) {
          for (const tp of transit) pushWp(tp, false, rm.id);
        }
        for (const sp of sweep) pushWp(sp, true, rm.id);
        cursor = sweep[sweep.length - 1];
      }
      if (waypoints.length < 2) return null;
      const returnStartIndex = waypoints.length;
      const dockWalk = w.nearestWalkable?.(actor.dockPos) || actor.dockPos;
      const backPath = w.pointPath(cursor, dockWalk);
      if (backPath && backPath.length) {
        for (const bp of backPath) pushWp(bp, false, null);
      }
      pushWp(actor.dockPos, false, null);
      return { waypoints, returnStartIndex };
    }

    function ensureVacuumLoop() {
      if (reduced.matches || vacuumAnimFrame) return;
      vacuumAnimLast = null;
      vacuumAnimFrame = requestAnimationFrame(stepVacuumActors);
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden || reduced.matches) return;
      for (const actor of vacuumActors.values()) {
        if (actor.state === 'cleaning' || actor.state === 'returning') {
          ensureVacuumLoop();
          break;
        }
      }
    });

    function applyVacuumPose(actor, vis) {
      if (!vis?.node) return;
      vis.node.position.set(actor.pos.x, 0.048, actor.pos.z);
      vis.node.rotation.y = actor.yaw;
      vis.worldPos.set(actor.pos.x, 0.08, actor.pos.z);
    }

    function flushVacuumTrail(actor) {
      if (actor.trail.length > 1) {
        fadingTrails.push({
          points: actor.trail.slice(),
          born: performance.now(),
          duration: 3200,
          kind: 'vacuum'
        });
        actor.trail = [];
        startTrailFade();
      }
    }

    function syncVacuumActors() {
      if (!localPlan?.items) return;
      const liveIds = new Set();
      let needLoop = false;
      const w = hasActiveMap() ? ensureWalker() : null;

      for (const it of localPlan.items) {
        if (it.type !== 'vacuum') continue;
        liveIds.add(it.id);
        const vis = deviceVisuals.get(it.id);
        if (!vis?.isVacuum) continue;

        let actor = vacuumActors.get(it.id);
        if (!actor) {
          actor = {
            id: it.id,
            dockPos: vis.dockPos.clone(),
            dockAngle: vis.dockAngle,
            pos: vis.dockPos.clone(),
            yaw: vis.dockAngle,
            state: 'docked',
            sig: '',
            waypoints: [],
            seg: 0,
            returnStartIndex: 0,
            trail: [],
            currentRoomId: null,
            autoDockedSent: false,
            pulsePhase: 0
          };
          vacuumActors.set(it.id, actor);
        } else {
          actor.dockPos.copy(vis.dockPos);
          actor.dockAngle = vis.dockAngle;
        }

        const active = Boolean(it.power) && it.mode !== '回充';
        const bat = typeof it.battery === 'number' ? it.battery : 100;
        const nextSig = `${active ? 1 : 0}|${it.mode || ''}|${it.target_room || 'all'}|${w ? 1 : 0}`;

        if (vis.vacuumLed) {
          const ledHex = active
            ? '#38bdf8'
            : (actor.state === 'returning' ? '#f59e0b' : (bat < 100 ? '#34d399' : '#64748b'));
          vis.vacuumLed.material.color.set(ledHex);
        }
        if (vis.dockStrip) {
          vis.dockStrip.material.color.set(actor.state === 'docked' && bat < 100 ? '#34d399' : '#10b981');
        }

        if (nextSig !== actor.sig) {
          actor.sig = nextSig;
          if (active && w && !reduced.matches) {
            const route = buildVacuumCleaningRoute(it, actor, w);
            if (route) {
              actor.state = 'cleaning';
              actor.waypoints = route.waypoints;
              actor.seg = 0;
              actor.returnStartIndex = route.returnStartIndex;
              actor.trail = [actor.pos.clone()];
              actor.autoDockedSent = false;
              needLoop = true;
            }
          } else if (!active) {
            flushVacuumTrail(actor);
            if (actor.pos.distanceTo(actor.dockPos) > 0.12 && w && !reduced.matches) {
              const dockWalk = w.nearestWalkable?.(actor.dockPos) || actor.dockPos;
              const back = w.pointPath(actor.pos, dockWalk) || [];
              const wps = back.map(p => ({ x: p.x, z: p.z, sweeping: false, roomId: null }));
              wps.push({ x: actor.dockPos.x, z: actor.dockPos.z, sweeping: false, roomId: null });
              actor.state = 'returning';
              actor.waypoints = wps;
              actor.seg = 0;
              actor.returnStartIndex = 0;
              needLoop = true;
            } else {
              actor.pos.copy(actor.dockPos);
              actor.yaw = actor.dockAngle;
              actor.state = 'docked';
              actor.waypoints = [];
              actor.seg = 0;
            }
          }
        }
        if (actor.state === 'cleaning' || actor.state === 'returning') needLoop = true;
        applyVacuumPose(actor, vis);
      }

      for (const id of [...vacuumActors.keys()]) {
        if (!liveIds.has(id)) vacuumActors.delete(id);
      }
      if (needLoop) ensureVacuumLoop();
    }

    function stepVacuumActors(now) {
      if (document.hidden || reduced.matches) {
        vacuumAnimFrame = 0;
        vacuumAnimLast = null;
        return;
      }
      const dt = vacuumAnimLast === null ? 1 / 60 : Math.min(0.06, (now - vacuumAnimLast) / 1000);
      vacuumAnimLast = now;
      const w = hasActiveMap() ? ensureWalker() : null;
      let movingCount = 0;

      for (const actor of vacuumActors.values()) {
        if (actor.state !== 'cleaning' && actor.state !== 'returning') continue;
        const it = (localPlan?.items || []).find(x => x.id === actor.id);
        const vis = deviceVisuals.get(actor.id);
        if (!it || !vis?.isVacuum) {
          actor.state = 'docked';
          continue;
        }
        movingCount++;
        const speed = actor.state === 'returning'
          ? 0.92
          : (it.suction === '轻柔' ? 0.62 : it.suction === '强力' ? 1.05 : 0.85);
        let budget = speed * dt;

        while (budget > 0 && actor.seg < actor.waypoints.length) {
          const wp = actor.waypoints[actor.seg];
          const dx = wp.x - actor.pos.x;
          const dz = wp.z - actor.pos.z;
          const dist = Math.hypot(dx, dz);
          if (dist < 0.02) {
            actor.pos.x = wp.x;
            actor.pos.z = wp.z;
            actor.currentRoomId = wp.roomId || w?.room(actor.pos, actor.currentRoomId) || actor.currentRoomId;
            actor.seg++;
            if (actor.state === 'cleaning' && actor.seg >= actor.returnStartIndex && actor.returnStartIndex > 0) {
              actor.state = 'returning';
              flushVacuumTrail(actor);
              if (vis.vacuumLed) vis.vacuumLed.material.color.set('#f59e0b');
            }
            continue;
          }
          const targetYaw = Math.atan2(dx, dz);
          const turnK = 1 - Math.exp(-10 * dt);
          actor.yaw += shortestAngleDelta(actor.yaw, targetYaw) * turnK;
          if (dist <= budget) {
            actor.pos.x = wp.x;
            actor.pos.z = wp.z;
            budget -= dist;
            actor.currentRoomId = wp.roomId || w?.room(actor.pos, actor.currentRoomId) || actor.currentRoomId;
            actor.seg++;
            if (actor.state === 'cleaning' && actor.seg >= actor.returnStartIndex && actor.returnStartIndex > 0) {
              actor.state = 'returning';
              flushVacuumTrail(actor);
              if (vis.vacuumLed) vis.vacuumLed.material.color.set('#f59e0b');
            }
          } else {
            actor.pos.x += (dx / dist) * budget;
            actor.pos.z += (dz / dist) * budget;
            budget = 0;
          }
          if (wp.sweeping) {
            const last = actor.trail[actor.trail.length - 1];
            if (!last || Math.hypot(actor.pos.x - last.x, actor.pos.z - last.z) >= 0.14) {
              actor.trail.push(actor.pos.clone());
              if (actor.trail.length > 260) actor.trail.shift();
            }
          }
        }

        if (actor.state === 'cleaning' && vis.vacuumLed) {
          actor.pulsePhase += dt * 4.5;
          const pulse = 0.65 + 0.35 * Math.sin(actor.pulsePhase);
          vis.vacuumLed.material.color.setRGB(0.22 * pulse, 0.74 * pulse, 0.97 * pulse);
        }

        applyVacuumPose(actor, vis);

        if (actor.seg >= actor.waypoints.length) {
          actor.pos.copy(actor.dockPos);
          actor.yaw = actor.dockAngle;
          actor.state = 'docked';
          actor.waypoints = [];
          actor.seg = 0;
          flushVacuumTrail(actor);
          applyVacuumPose(actor, vis);
          if (vis.vacuumLed) {
            const bat = typeof it.battery === 'number' ? it.battery : 100;
            vis.vacuumLed.material.color.set(bat < 100 ? '#34d399' : '#64748b');
          }
          if (it.power && it.mode !== '回充' && !actor.autoDockedSent) {
            actor.autoDockedSent = true;
            Promise.resolve(sendCmd(it.id, 'mode', '回充')).catch(() => {});
          }
        }
      }

      repaint();
      if (movingCount > 0) vacuumAnimFrame = requestAnimationFrame(stepVacuumActors);
      else { vacuumAnimFrame = 0; vacuumAnimLast = null; }
    }

    function startTrailFade() {
      if (reduced.matches || trailFadeFrame) return;
      const tickFade = () => {
        if (!fadingTrails.length) { trailFadeFrame = 0; return; }
        repaint();
        trailFadeFrame = requestAnimationFrame(tickFade);
      };
      trailFadeFrame = requestAnimationFrame(tickFade);
    }

    function updateTrails(width, height) {
      if (focusPoint || placingDevice) {
        if (trailsSvg.style.display !== 'none') trailsSvg.style.display = 'none';
        return;
      }
      const now = performance.now();
      for (let i = fadingTrails.length - 1; i >= 0; i--) {
        if (now - fadingTrails[i].born >= fadingTrails[i].duration) fadingTrails.splice(i, 1);
      }
      let hasVacVisual = false;
      for (const va of vacuumActors.values()) {
        if (va.trail.length > 1 || va.state !== 'docked') { hasVacVisual = true; break; }
      }
      const hasContent = hasVacVisual || Boolean(dragPreviewPath?.points?.length) || activeWalks.size > 0 || wasdTrail.length > 1 || fadingTrails.length > 0;
      if (!hasContent) {
        if (trailsSvg.style.display !== 'none') {
          trailsSvg.innerHTML = '';
          trailsSvg.style.display = 'none';
        }
        return;
      }
      trailsSvg.style.display = 'block';
      const pTmp = new T.Vector3();
      const proj = v => {
        pTmp.set(v.x, 0.04, v.z).project(camera);
        return [(1 + pTmp.x) * width / 2, (1 - pTmp.y) * height / 2];
      };
      const toD = pts => {
        if (!pts || pts.length < 2) return '';
        let d = '';
        for (let i = 0; i < pts.length; i++) {
          const [sx, sy] = proj(pts[i]);
          d += (i === 0 ? 'M' : 'L') + sx.toFixed(1) + ' ' + sy.toFixed(1) + ' ';
        }
        return d.trim();
      };
      let markup = '';
      // Fading completed trails
      for (const ft of fadingTrails) {
        const d = toD(ft.points);
        if (!d) continue;
        const alpha = Math.max(0, 1 - (now - ft.born) / ft.duration) * (ft.kind === 'vacuum' ? 0.9 : 0.72);
        const cls = ft.kind === 'vacuum' ? 'trail-vacuum' : 'trail-done';
        markup += `<path class="${cls}" d="${d}" style="opacity:${alpha.toFixed(2)}"/>`;
      }
      // Robot vacuum active sweep trails & 2D puck
      const in2DVac = plan2D && state.polar < 0.22;
      for (const va of vacuumActors.values()) {
        if (va.trail.length > 1) {
          const d = toD(va.trail);
          if (d) markup += `<path class="trail-vacuum" d="${d}"/>`;
        }
        if (in2DVac && va.state !== 'docked') {
          const [vx, vy] = proj(va.pos);
          const fwd = new T.Vector3(va.pos.x + Math.sin(va.yaw) * 0.22, 0, va.pos.z + Math.cos(va.yaw) * 0.22);
          const [fx, fy] = proj(fwd);
          const ang = Math.atan2(fy - vy, fx - vx);
          const dx = Math.cos(ang) * 4.2;
          const dy = Math.sin(ang) * 4.2;
          markup += `<g class="trail-vac-puck-g"><circle class="trail-vac-puck" cx="${vx.toFixed(1)}" cy="${vy.toFixed(1)}" r="7.5"/><circle class="trail-vac-eye" cx="${(vx + dx).toFixed(1)}" cy="${(vy + dy).toFixed(1)}" r="1.9"/></g>`;
        }
      }
      // Active WASD trail
      if (wasdTrail.length > 1) {
        const d = toD(wasdTrail);
        if (d) markup += `<path class="trail-done" d="${d}"/>`;
      }
      // Active auto-walk trajectories (walked tail + remaining dashed guide + destination ring)
      for (const [id, walk] of activeWalks) {
        const entry = residentActors.get(id);
        if (!entry) continue;
        const walkedPts = walk.walked.length ? [...walk.walked, entry.position] : [entry.position];
        const doneD = toD(walkedPts);
        if (doneD) markup += `<path class="trail-done" d="${doneD}"/>`;
        const aheadPts = [entry.position, ...walk.path.slice(walk.seg)];
        const aheadD = toD(aheadPts);
        if (aheadD) markup += `<path class="trail-ahead" d="${aheadD}"/>`;
        const goalPt = walk.path[walk.path.length - 1];
        if (goalPt) {
          const [gx, gy] = proj(goalPt);
          markup += `<circle class="trail-goal" cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" r="5.5"/>`;
        }
      }
      // Drag preview trajectory (emerald dashed line + target ring)
      if (dragPreviewPath?.points?.length >= 2) {
        const prevD = toD(dragPreviewPath.points);
        if (prevD) markup += `<path class="trail-preview" d="${prevD}"/>`;
        const tgt = dragPreviewPath.targetPoint || dragPreviewPath.points[dragPreviewPath.points.length - 1];
        if (tgt) {
          const [gx, gy] = proj(tgt);
          markup += `<circle class="trail-goal-preview" cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" r="6"/>`;
        }
      }
      trailsSvg.innerHTML = markup;
    }

    function syncRoomHighlights() {
      const show = hasActiveMap() && state.detail < 0.65;
      const map = isScanMode() ? roomOverlays : customRoomOverlays;
      const other = isScanMode() ? customRoomOverlays : roomOverlays;
      for (const mesh of other.values()) mesh.visible = false;
      for (const [rid, mesh] of map) {
        if (!show) { mesh.visible = false; continue; }
        if (rid === dragTargetRoomId) {
          mesh.material.color.set('#10b981');
          mesh.material.opacity = 0.24;
          mesh.visible = true;
        } else if (rid === hoveredRoomId) {
          mesh.material.color.set('#38bdf8');
          mesh.material.opacity = 0.13;
          mesh.visible = true;
        } else if (rid === selectedRoom) {
          mesh.material.color.set('#38bdf8');
          mesh.material.opacity = 0.09;
          mesh.visible = true;
        } else {
          mesh.visible = false;
        }
      }
    }

    function roomIdAtWorld(hitFloor) {
      if (!hitFloor || !localPlan?.rooms) return null;
      const [px, py] = worldToPlan(hitFloor.x, hitFloor.z);
      const rm = roomOfPlanItem({ x: px, y: py });
      return rm && !rm.restricted ? rm.id : null;
    }

    function labelForRoomId(rid) {
      const rm = (localPlan?.rooms || []).find(r => r.id === rid);
      return rm ? shortRoomLabel(rm) : (SHORT_ROOM[rid] || rid);
    }

    function positionPortraits(width, height) {
      const occupied = [];
      const point = new T.Vector3();
      const in2DBubbles = plan2D && state.polar < 0.22 && !focusPoint && !placingDevice;
      // Only hide entire layer on close-up or placement; keep walking pins visible even in 2D!
      portraits.hidden = !!focusPoint || !!placingDevice;
      if (portraits.hidden) return occupied;
      const activeId = snapshot?.role === 'guest' ? GUEST_ACTOR_ID : String(snapshot?.active_member_id ?? '');
      const activeResident = getActiveResident();
      const items = [];
      for (const entry of residentActors.values()) {
        const isMoving = activeWalks.has(entry.id) || (Boolean(wasdFrame) && entry === activeResident);
        entry.node.classList.toggle('is-walking', isMoving);
        if (!entry.visible || (in2DBubbles && !isMoving)) {
          entry.node.hidden = true;
          continue;
        }
        point.copy(entry.position).project(camera);
        entry.node.hidden = Math.abs(point.x) > 1.15 || Math.abs(point.y) > 1.15;
        if (entry.node.hidden) continue;
        const x = (1 + point.x) * width / 2;
        const y = (1 - point.y) * height / 2 - 18;
        items.push({ entry, x, y, isMoving });
      }
      // Deterministic, continuous separation only for very close stationary pins (zero hover loop, zero pop).
      const minDist = 26;
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i], b = items[j];
          if (a.isMoving || b.isMoving) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          if (dist < minDist) {
            const ang = (a.entry.id < b.entry.id ? 0 : Math.PI) + 0.15;
            const nx = dist < 0.5 ? Math.cos(ang) : dx / dist;
            const ny = dist < 0.5 ? Math.sin(ang) : dy / dist;
            const push = (minDist - dist) * 0.5;
            a.x -= nx * push; a.y -= ny * push;
            b.x += nx * push; b.y += ny * push;
          }
        }
      }
      for (const { entry, x, y, isMoving } of items) {
        entry.node.style.zIndex = String(isMoving ? 18 : (entry.id === activeId ? 10 : 3));
        entry.node.style.transform = `translate3d(${(x - 17).toFixed(2)}px,${(y - 17).toFixed(2)}px,0)`;
      }
      return occupied;
    }

    function buildCustomWalkerSource() {
      if (!localPlan || !Array.isArray(localPlan.rooms) || !localPlan.rooms.length) return null;
      const rooms = localPlan.rooms.map(r => {
        const outline = (r.p || []).map(([px, py]) => planToWorld(px, py));
        const center = r.tag ? planToWorld(r.tag[0], r.tag[1]) : (outline[0] || [0, 0]);
        return { id: r.id, name: r.name, zone: r.zone || 'public', outline, center, meshes: [] };
      });
      const doorOps = (Array.isArray(localPlan.openings) && localPlan.openings.length)
        ? localPlan.openings.filter(o => o.kind === 'door').map(o => {
            const [ox, oz] = planToWorld(o.x, o.y);
            return { ox, oz, ux: Number(o.ux ?? 1), uz: Number(o.uz ?? 0), w: Number(o.width || 90) / 100 };
          })
        : (localPlan.doors || []).map(d => {
            const [ax, az] = planToWorld(d.a[0], d.a[1]);
            const [bx, bz] = planToWorld(d.b[0], d.b[1]);
            const len = Math.hypot(bx - ax, bz - az) || 0.9;
            return { ox: (ax + bx) * 0.5, oz: (az + bz) * 0.5, ux: (bx - ax) / len, uz: (bz - az) / len, w: len };
          });
      const portals = doorOps.map(d => {
        const len = Math.hypot(d.ux, d.uz) || 1;
        const tx = d.ux / len, tz = d.uz / len;
        const nx = -tz, nz = tx;
        return {
          t: [tx, tz], w: d.w,
          approach: [d.ox - nx * 0.34, d.oz - nz * 0.34],
          exit: [d.ox + nx * 0.34, d.oz + nz * 0.34],
        };
      });
      const obstacles = [];
      // Wall strips split around door gaps so doors remain walkable
      const distSeg = (px, pz, ax, az, bx, bz) => {
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-6;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
        return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
      };
      for (const w of (localPlan.walls || [])) {
        const [ax, az] = planToWorld(w.a[0], w.a[1]);
        const [bx, bz] = planToWorld(w.b[0], w.b[1]);
        const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
        if (len < 0.08) continue;
        const ux = dx / len, uz = dz / len, nx = -uz * 0.055, nz = ux * 0.055;
        const cuts = doorOps
          .filter(d => distSeg(d.ox, d.oz, ax, az, bx, bz) < 0.16 && Math.abs(d.ux * ux + d.uz * uz) > 0.85)
          .map(d => {
            const c = (d.ox - ax) * ux + (d.oz - az) * uz;
            return [Math.max(0, c - d.w * 0.48), Math.min(len, c + d.w * 0.48)];
          })
          .sort((a, b) => a[0] - b[0]);
        let cur = 0;
        const pushStrip = (s0, s1) => {
          if (s1 - s0 < 0.06) return;
          const x0 = ax + ux * s0, z0 = az + uz * s0, x1 = ax + ux * s1, z1 = az + uz * s1;
          obstacles.push([[x0 - nx, z0 - nz], [x1 - nx, z1 - nz], [x1 + nx, z1 + nz], [x0 + nx, z0 + nz]]);
        };
        for (const [c0, c1] of cuts) { pushStrip(cur, c0); cur = Math.max(cur, c1); }
        pushStrip(cur, len);
      }
      // Solid furniture footprints (skip flat rugs)
      for (const f of (localPlan.furniture || [])) {
        if (!f || f.kind === 'rug') continue;
        const [fx, fz] = planToWorld(f.x, f.y);
        const hw = Math.max(0.12, Number(f.w || 60) / 200);
        const hd = Math.max(0.12, Number(f.d || 60) / 200);
        const ang = -((Number(f.angle || 0)) * Math.PI) / 180;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const rot = (lx, lz) => [fx + lx * ca + lz * sa, fz - lx * sa + lz * ca];
        obstacles.push([rot(-hw, -hd), rot(hw, -hd), rot(hw, hd), rot(-hw, hd)]);
      }
      const pubRm = rooms.find(r => r.zone === 'public') || rooms[0];
      return { rooms, portals, obstacles, spawnHint: pubRm?.center || [0, 0] };
    }

    function ensureWalker() {
      if (!window.createRoomWalker) return null;
      if (isScanMode()) {
        if (!walker) walker = window.createRoomWalker(T, source);
        return walker;
      }
      if (!localPlan?.custom_built) return null;
      const sig = planTopologySig(localPlan);
      if (!customWalker || customWalkerSig !== sig) {
        try {
          const src = buildCustomWalkerSource();
          customWalker = src ? window.createRoomWalker(T, src) : null;
          customWalkerSig = sig;
        } catch (err) {
          console.warn('customWalker build failed:', err);
          customWalker = null;
        }
      }
      return customWalker;
    }

    function getActiveResident() {
      if (snapshot?.role === 'guest') {
        return residentActors.get(GUEST_ACTOR_ID) || null;
      }
      const aid = snapshot?.active_member_id;
      if (aid !== undefined && aid !== null && residentActors.has(String(aid))) {
        return residentActors.get(String(aid));
      }
      return residentActors.values().next().value || null;
    }

    function activeResidentRoom() {
      const r = getActiveResident();
      return r?.visible ? (r.roomId || null) : null;
    }

    function clearWasdWalk() {
      if (wasdFrame) { cancelAnimationFrame(wasdFrame); wasdFrame = 0; }
      if (walkAnimFrame) { cancelAnimationFrame(walkAnimFrame); walkAnimFrame = 0; }
      if (wasdTrail.length > 1) {
        fadingTrails.push({ points: wasdTrail, born: performance.now(), duration: 1800 });
        startTrailFade();
      }
      wasdTrail = [];
      walkAnimLast = null;
      activeWalks.clear();
      dragPreviewPath = null;
      wasdLast = null;
      wasdBlend = 0;
      keysDown.clear();
    }

    function syncRoomOccupancyChange(entry, prevRoom, nextRoom) {
      if (!nextRoom || nextRoom === prevRoom) return;
      entry.roomId = nextRoom;
      entry.node.dataset.room = nextRoom;
      syncBubbleMembers();
      if (snapshot?.role === 'guest') return;
      const stillInPrev = [...residentActors.values()].some(
        e => e !== entry && e.visible && e.roomId === prevRoom
      );
      api.environment(currentKey, { room: nextRoom, occupied: true })
        .then(s => applySnapshot(s, false)).catch(() => {});
      if (prevRoom && !stillInPrev) {
        api.environment(currentKey, { room: prevRoom, occupied: false })
          .then(s => applySnapshot(s, false)).catch(() => {});
      }
    }

    function stepAutoWalks(now) {
      const dt = walkAnimLast === null ? 1 / 60 : Math.min(0.05, Math.max(0.004, (now - walkAnimLast) / 1000));
      walkAnimLast = now;
      const w = ensureWalker();
      let remaining = 0;
      for (const [id, walk] of [...activeWalks]) {
        const entry = residentActors.get(id);
        if (!entry || !entry.visible || !w) { activeWalks.delete(id); continue; }
        let distLeft = 2.35 * dt;
        while (distLeft > 0 && walk.seg < walk.path.length) {
          const tgt = walk.path[walk.seg];
          const dx = tgt.x - entry.position.x;
          const dz = tgt.z - entry.position.z;
          const d = Math.hypot(dx, dz);
          if (d <= distLeft) {
            entry.position.x = tgt.x;
            entry.position.z = tgt.z;
            distLeft -= d;
            walk.seg++;
          } else {
            entry.position.x += (dx / d) * distLeft;
            entry.position.z += (dz / d) * distLeft;
            distLeft = 0;
          }
        }
        const prevWalked = walk.walked[walk.walked.length - 1];
        if (!prevWalked || Math.hypot(entry.position.x - prevWalked.x, entry.position.z - prevWalked.z) >= 0.14) {
          walk.walked.push(entry.position.clone());
        }
        const nextRoom = w.room(entry.position, entry.roomId);
        if (nextRoom && nextRoom !== entry.roomId) {
          if (walk.silentOcc) {
            entry.roomId = nextRoom;
            entry.node.dataset.room = nextRoom;
            syncBubbleMembers();
          } else {
            syncRoomOccupancyChange(entry, entry.roomId, nextRoom);
          }
        }
        if (walk.seg >= walk.path.length) {
          if (walk.targetRoomId && entry.roomId !== walk.targetRoomId) {
            if (walk.silentOcc) {
              entry.roomId = walk.targetRoomId;
              entry.node.dataset.room = walk.targetRoomId;
            } else {
              syncRoomOccupancyChange(entry, entry.roomId, walk.targetRoomId);
            }
          }
          walk.walked.push(entry.position.clone());
          if (walk.walked.length > 1) {
            fadingTrails.push({ points: walk.walked, born: performance.now(), duration: 1800 });
            startTrailFade();
          }
          activeWalks.delete(id);
          syncBubbleMembers();
        } else {
          remaining++;
        }
      }
      repaint();
      if (remaining > 0) walkAnimFrame = requestAnimationFrame(stepAutoWalks);
      else { walkAnimFrame = 0; walkAnimLast = null; }
    }

    function walkMemberToTarget(memberId, targetRoomId, hitPoint = null, opts = {}) {
      const id = String(memberId);
      const entry = residentActors.get(id);
      const w = ensureWalker();
      if (!entry || !w || !targetRoomId) return;
      const slotIdx = [...residentActors.values()].filter(e => e !== entry && e.visible && e.roomId === targetRoomId).length;
      const spot = (hitPoint && w.isWalkable(hitPoint.x, hitPoint.z)) ? hitPoint : w.roomSpot(targetRoomId, slotIdx);
      const rawPath = (spot && w.pointPath(entry.position, spot)) || w.roomPath(entry.position, targetRoomId);
      if (reduced.matches || !rawPath || rawPath.length < 2) {
        entry.position.x = spot.x;
        entry.position.z = spot.z;
        const prev = entry.roomId;
        if (opts.silentOcc) {
          entry.roomId = targetRoomId;
          entry.node.dataset.room = targetRoomId;
          syncBubbleMembers();
        } else {
          syncRoomOccupancyChange(entry, prev, targetRoomId);
        }
        repaint();
        return;
      }
      activeWalks.set(id, {
        path: rawPath,
        seg: 1,
        targetRoomId,
        silentOcc: Boolean(opts.silentOcc),
        walked: [entry.position.clone()],
      });
      syncBubbleMembers();
      repaint();
      if (!walkAnimFrame) {
        walkAnimLast = null;
        walkAnimFrame = requestAnimationFrame(stepAutoWalks);
      }
    }

    function pickInitialMemberRoom(mb, idx, usedCounts) {
      // Read real member schema fields: sleeping + bedroom_id (legacy bedroom/presence==='sleeping' fixed).
      if (mb.sleeping && mb.bedroom_id) return mb.bedroom_id;
      const validIds = new Set((localPlan?.rooms || []).filter(r => !r.restricted).map(r => r.id));
      const candidates = [
        ['living', 'dining', 'study', 'entry'][idx % 4],
        mb.bedroom_id,
        'living', 'dining', 'study', 'entry'
      ].filter(Boolean);
      for (const rid of candidates) {
        if (validIds.has(rid) && !usedCounts.get(rid)) return rid;
      }
      for (const rid of candidates) {
        if (validIds.has(rid)) return rid;
      }
      return localPlan?.rooms?.[0]?.id || 'living';
    }

    function syncResidentActors() {
      if (!hasActiveMap() || !snapshot) {
        clearWasdWalk();
        for (const entry of residentActors.values()) {
          entry.visible = false; entry.node.hidden = true;
        }
        return;
      }
      if (snapshot.role === 'guest') {
        const w = ensureWalker();
        if (!w) return;
        for (const [id, entry] of residentActors) {
          if (id !== GUEST_ACTOR_ID) {
            entry.node.remove();
            residentActors.delete(id);
          }
        }
        const openRoom = (localPlan?.rooms || []).find(r => !r.restricted) || localPlan?.rooms?.[0];
        if (!openRoom) {
          const g = residentActors.get(GUEST_ACTOR_ID);
          if (g) { g.visible = false; g.node.hidden = true; }
          syncBubbleMembers();
          return;
        }
        const gDesc = getGuestActorDesc();
        let entry = residentActors.get(GUEST_ACTOR_ID);
        if (!entry) {
          const node = document.createElement('button');
          node.type = 'button';
          node.className = 'map-pin is-guest-pin';
          node.dataset.pickMember = GUEST_ACTOR_ID;
          node.dataset.room = openRoom.id;
          portraits.append(node);
          entry = { id: GUEST_ACTOR_ID, node, position: w.roomSpot(openRoom.id, 0), roomId: openRoom.id, sleeping: false };
          residentActors.set(GUEST_ACTOR_ID, entry);
        }
        const sig = `guest|${gDesc.name}`;
        if (entry.signature !== sig) {
          entry.node.innerHTML = `<span class="map-pin-body"><span class="map-pin-ring">${avatarMarkup(gDesc)}</span></span><span class="pin-tip">${esc(gDesc.name)}</span>`;
          entry.signature = sig;
        }
        if (!isGuestRoomAllowed(entry.roomId)) {
          entry.position.copy(w.roomSpot(openRoom.id, 0));
          entry.roomId = openRoom.id;
        }
        entry.node.dataset.room = entry.roomId || '';
        entry.node.setAttribute('aria-pressed', 'true');
        entry.visible = true;
        syncBubbleMembers();
        repaint();
        return;
      }
      if (!Array.isArray(snapshot.members)) {
        clearWasdWalk();
        for (const entry of residentActors.values()) {
          entry.visible = false; entry.node.hidden = true;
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
          entry.node.remove();
          residentActors.delete(id);
        }
      }

      const roomSlotCounts = new Map();
      for (const entry of residentActors.values()) {
        if (entry.visible && entry.roomId) {
          roomSlotCounts.set(entry.roomId, (roomSlotCounts.get(entry.roomId) || 0) + 1);
        }
      }

      members.forEach((mb, idx) => {
        const id = String(mb.id);
        let entry = residentActors.get(id);
        if (!entry) {
          const rid = pickInitialMemberRoom(mb, idx, roomSlotCounts);
          const slotIdx = roomSlotCounts.get(rid) || 0;
          roomSlotCounts.set(rid, slotIdx + 1);
          const node = document.createElement('button');
          node.type = 'button';
          node.className = 'map-pin';
          node.dataset.pickMember = id;
          node.dataset.room = rid;
          portraits.append(node);
          entry = { id, node, position: w.roomSpot(rid, slotIdx), roomId: rid, sleeping: Boolean(mb.sleeping) };
          residentActors.set(id, entry);
        }
        const sleeping = Boolean(mb.sleeping);
        const signature = [mb.name, mb.avatar_url, mb.avatar_color, sleeping].join('|');
        if (entry.signature !== signature) {
          entry.node.innerHTML = `<span class="map-pin-body"><span class="map-pin-ring">${avatarMarkup(mb)}</span>${sleeping ? `<span class="pin-sleep-badge" aria-hidden="true">${SLEEP_MOON_SVG}</span>` : ''}</span><span class="pin-tip">${esc(mb.name)}</span>`;
          entry.signature = signature;
        }
        // Walk member back to bedroom when entering sleep mode
        if (w && entry.sleeping === false && sleeping === true && mb.bedroom_id && entry.roomId !== mb.bedroom_id) {
          walkMemberToTarget(id, mb.bedroom_id, null, { silentOcc: true });
        }
        entry.sleeping = sleeping;
        entry.node.dataset.sleeping = String(sleeping);
        entry.node.dataset.room = entry.roomId || '';
        // Restore the entrance only on arrival, never on a routine snapshot refresh.
        if (w && mb.presence === 'home' && (entry.presence === 'away' || entry.presence === 'arriving')) {
          entry.position.copy(w.spawn);
          entry.roomId = w.room(entry.position, 'entry');
        }
        if (entry.presence !== mb.presence) {
          entry.presence = mb.presence;
          for (const bubble of bubbles) bubble.pose = null;
          repaint();
        }
        entry.visible = mb.presence !== 'away';
        entry.node.setAttribute('aria-pressed', String(id === activeId));
      });
      syncBubbleMembers();
    }

    function stepWasdWalk(now) {
      if (!hasActiveMap()) {
        clearWasdWalk();
        return;
      }
      const isGuest = snapshot?.role === 'guest';
      const activeEntry = getActiveResident();
      if (!activeEntry || !activeEntry.visible) {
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
        const pos = activeEntry.position;
        const prevX = pos.x, prevZ = pos.z;
        const prevRoom = activeEntry.roomId;
        if (w) w.moveWithSlide(pos, vx * stepLen, vz * stepLen);
        if (w) {
          const nextRoom = w.room(pos, prevRoom);
          if (isGuest && nextRoom && !isGuestRoomAllowed(nextRoom)) {
            pos.x = prevX;
            pos.z = prevZ;
          } else {
            const lastWt = wasdTrail[wasdTrail.length - 1];
            if (!lastWt || Math.hypot(pos.x - lastWt.x, pos.z - lastWt.z) >= 0.12) {
              wasdTrail.push(pos.clone());
              if (wasdTrail.length > 36) wasdTrail.shift();
            }
            if (nextRoom && nextRoom !== prevRoom) {
              activeEntry.roomId = nextRoom;
              activeEntry.node.dataset.room = nextRoom;
              if (!isGuest) {
                const stillInPrev = [...residentActors.values()].some(
                  e => e !== activeEntry && e.visible && e.roomId === prevRoom
                );
                api.environment(currentKey, { room: nextRoom, occupied: true })
                  .then(s => applySnapshot(s, false)).catch(() => {});
                if (prevRoom && !stillInPrev) {
                  api.environment(currentKey, { room: prevRoom, occupied: false })
                    .then(s => applySnapshot(s, false)).catch(() => {});
                }
              }
            }
          }
        }

        repaint();
        wasdFrame = requestAnimationFrame(stepWasdWalk);
        return;
      }

      wasdBlend = Math.max(0, wasdBlend - dt * 10);
      repaint();
      if (wasdBlend > 0.01) {
        wasdFrame = requestAnimationFrame(stepWasdWalk);
      } else {
        if (wasdTrail.length > 1) {
          fadingTrails.push({ points: wasdTrail, born: performance.now(), duration: 1800 });
          wasdTrail = [];
          startTrailFade();
        }
        wasdFrame = 0;
        wasdLast = null;
        syncBubbleMembers();
        repaint();
      }
    }

    // ==========================================================================
    // Camera & UI State Sync
    // ==========================================================================
    let overviewPose = null;
    function snapDetail() {
      stopSpring();
      if (focusPoint) overviewPose = { ...state };
      state = !focusPoint && overviewPose ? overviewPose : desired();
      if (!focusPoint) overviewPose = null;
      goal = { ...state };
      repaint();
    }

    function unfocusBulb() {
      if (!focusPoint && !closeupBulbId) return;
      focusPoint = null; closeupBulbId = null;
      renderDevices();
      snapDetail();
    }

    function lookAtRoom(id, door = null) {
      unfocusBulb();
      selectedRoom = id;
      selection.device = null;
      if (!id) { zoom = 1; yaw3 = YAW; tilt3 = ANGLE; }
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
        if (rmDev) selection.active = rmDev.id;
      }
      syncRoomHighlights();
      syncUI();
      updateURL();
      if (!id) move({ speed: 10.4 });
      else repaint();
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
      const name = String(r?.name || '').trim();
      if (name) return name;
      return SHORT_ROOM[r?.id] || r?.id || '';
    }

    function shortStateText(it) {
      const dOv = snapshot?.device_overrides?.[it.id];
      let base = '';
      if (it.type === 'lamp') base = it.power ? `${it.level ?? 65}%` : '关闭';
      else if (it.type === 'ac') base = it.power ? (it.mode === '送风' ? '送风' : `${it.target ?? 26}°`) : '关闭';
      else if (it.type === 'curtain') {
        const p = Number(it.position ?? 0);
        base = p <= 3 ? '已关' : p >= 97 ? '全开' : `${p}%`;
      } else if (it.type === 'camera') {
        base = !it.power ? '已休眠' : (it.mode || '实时看护');
      } else if (it.type === 'lock' || ('locked' in it && !('power' in it))) {
        base = it.locked ? '已上锁' : (it.last_unlock_method && it.last_unlock_method !== '无' ? `已开锁 ${it.last_unlock_method}` : '已开锁');
      } else if (it.type === 'phone_tracker') {
        const d = Math.round(Number(it.distance_m ?? 20));
        const z = d <= 80 ? '在家' : d <= 300 ? '近家' : (d <= 2000 && it.moving_toward_home) ? '归途' : '外出';
        base = `${z} ${d}m`;
      } else if (it.type === 'contact_sensor') {
        base = it.open ? '已打开' : '已闭合';
      } else if (it.type === 'bed_sensor') {
        base = it.in_bed ? (it.sleep_stage || '在床') : '离床';
      } else if (it.type === 'wireless_button') {
        base = it.last_action && it.last_action !== '无' ? `最近${it.last_action}` : '待命';
      } else if (it.type === 'water_leak') {
        base = it.leak ? '检测到漏水' : '干燥正常';
      } else if (it.type === 'smoke_gas') {
        base = it.smoke_alarm ? '烟雾告警' : `燃气 ${Math.round(Number(it.gas_ppm ?? 0))} ppm`;
      } else if (it.type === 'air_sensor') {
        base = `CO₂ ${Math.round(Number(it.co2_ppm ?? 520))} ${it.voc || '优'}`;
      } else if (it.type === 'sensor') {
        base = '环境监测中';
      } else if (it.type === 'vacuum') {
        const bat = typeof it.battery === 'number' ? Math.round(it.battery) : null;
        if (!it.power) {
          if (it.mode === '回充' && bat !== null && bat < 100) base = `充电 ${bat}%`;
          else base = it.mode === '回充' ? '待机' : '已暂停';
        } else {
          const tgtRm = it.target_room && it.target_room !== 'all'
            ? (localPlan?.rooms || []).find(r => r.id === it.target_room)
            : null;
          const tgtLbl = tgtRm ? `清扫${shortRoomLabel(tgtRm)}` : (it.mode || '清扫中');
          base = (bat !== null && bat <= 20) ? `${tgtLbl} ${bat}%` : tgtLbl;
        }
      } else if ('power' in it) {
        if (!it.power) base = '关闭';
        else if (it.type === 'floor_heat' && it.heat_temp != null) base = `${it.heat_temp}°`;
        else if ((it.type === 'dehumidifier' || it.type === 'humidifier') && it.target_rh != null) base = `${it.target_rh}%`;
        else if (it.type === 'purifier' && it.fan_level != null) base = `${it.fan_level}档`;
        else if (it.type === 'fan' && it.fan_speed != null) base = `${it.fan_speed}档`;
        else if (it.type === 'speaker') base = it.mute ? '静音' : `音量 ${it.volume ?? 45}%`;
        else base = '开启';
      }

      if (dOv) return `${base} 手动`;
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
        const mode = { '制热': 'heat', '除湿': 'dry', '送风': 'fan' }[it.mode] || 'cool';
        return { cls: 'is-ac-' + mode, svg: ICONS.ac };
      }
      if (it.type === 'floor_heat') return { cls: 'is-ac-heat', svg: ICONS.floor_heat };
      if (['purifier', 'humidifier', 'dehumidifier', 'vacuum'].includes(it.type)) {
        return { cls: it.type === 'vacuum' ? 'is-media' : 'is-fan', svg: ICONS[it.type] };
      }
      if (it.type === 'curtain') return { cls: 'is-curtain', svg: ICONS.curtain };
      if (it.type === 'camera') return { cls: 'is-camera', svg: ICONS.camera };
      if (it.type === 'lock') return { cls: 'is-lock', svg: ICONS.lock };
      if (it.type === 'fan') return { cls: 'is-fan', svg: ICONS.fan };
      if (it.type === 'outlet') return { cls: 'is-outlet', svg: ICONS.outlet };
      if (it.type === 'speaker') return { cls: 'is-media', svg: ICONS.speaker };
      return { cls: 'is-generic', svg: ICONS.power };
    }

    function syncUI() {
      el('orbitView').setAttribute('aria-pressed', String(!plan2D));
      el('topView').setAttribute('aria-pressed', String(plan2D));
      syncResidentActors();

      const savedHome = (() => {
        try { return snapshot?.home_title || localStorage.getItem('smart_home_name') || ''; } catch { return snapshot?.home_title || ''; }
      })();
      if (snapshot?.home_title) {
        try { localStorage.setItem('smart_home_name', snapshot.home_title); } catch {}
      }
      const isGuest = snapshot?.role === 'guest';
      const gp = snapshot?.guest_pass;
      const titles = { house: savedHome || '我的家', apartment: '三居室', custom: '空白户型' };
      const htEl = el('homeTitleText');
      if (htEl) htEl.textContent = isGuest ? (gp?.label || '访客模式') : (titles[currentKey] || '我的家');

      const gBanner = el('guestBanner');
      if (el('manageBtn')) el('manageBtn').hidden = isGuest;
      if (el('guestExitTopBtn')) el('guestExitTopBtn').hidden = !isGuest;
      const homeMenuBtn = el('homeMenuBtn');
      if (homeMenuBtn) {
        homeMenuBtn.disabled = isGuest;
        homeMenuBtn.classList.toggle('is-guest-locked', isGuest);
      }
      const timePillBtn = el('timePillBtn');
      if (timePillBtn) {
        timePillBtn.disabled = isGuest;
        timePillBtn.classList.toggle('is-readonly', isGuest);
        if (isGuest) {
          el('timeDock')?.classList.remove('is-open');
          el('timeDock')?.setAttribute('aria-hidden', 'true');
          timePillBtn.setAttribute('aria-expanded', 'false');
        }
      }
      if (el('twWeatherBtns')) el('twWeatherBtns').hidden = isGuest;
      if (el('twSyncWeatherBtn')) el('twSyncWeatherBtn').hidden = isGuest;
      const voiceBlocked = isGuest && gp && gp.allow_voice === false;
      if (el('assistantIsland')) el('assistantIsland').hidden = Boolean(voiceBlocked);
      if (el('butlerForm')) el('butlerForm').hidden = Boolean(voiceBlocked);
      if (voiceBlocked) {
        if (el('replyBubble')) { el('replyBubble').hidden = true; el('replyBubble').innerHTML = ''; }
        if (el('slashMenu')) el('slashMenu').hidden = true;
        if (el('butlerInput')) el('butlerInput').value = '';
      }
      if (!isGuest) guestReqPickerOpen = false;

      if (gBanner) {
        if (isGuest) {
          const expTxt = gp?.expires_at
            ? `至 ${new Date(gp.expires_at * 1000).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
            : '临时通行';
          const wifiBtnHTML = gp?.wifi_note
            ? `<button type="button" class="guest-wifi-link" data-copy-wifi="${esc(gp.wifi_note)}" title="点击复制 Wi-Fi"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1" fill="currentColor"/></svg><span>${esc(gp.wifi_note)}</span></button>`
            : '';
          const subItems = [];
          if (Array.isArray(gp?.temp_bounds) && gp.temp_bounds.length === 2) {
            subItems.push(`<span>空调 ${gp.temp_bounds[0]}–${gp.temp_bounds[1]}°C</span>`);
          }
          if (gp?.preset === 'service') {
            subItems.push('<span>仅照明窗帘</span>');
          }
          const latestReq = (snapshot?.guest_requests || [])[0] || null;
          const activeTempRooms = gp?.temp_rooms && typeof gp.temp_rooms === 'object'
            ? Object.entries(gp.temp_rooms).filter(([, exp]) => Number(exp) > Date.now() / 1000)
            : [];
          for (const [trid] of activeTempRooms.slice(0, 2)) {
            const trm = (localPlan?.rooms || []).find(r => r.id === trid);
            if (trm && !(latestReq?.status === 'granted' && String(latestReq.summary || '').includes(trm.name))) {
              subItems.push(`<span class="is-granted-txt">已开放 ${esc(trm.name)}</span>`);
            }
          }

          const reqStatusLabel = latestReq
            ? ({ pending: '等待确认', granted: '已放行', denied: '已婉拒' }[latestReq.status] || latestReq.status)
            : '';
          const reqStatusIcon = latestReq?.status === 'granted'
            ? '<svg class="guest-req-ico is-granted" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/></svg>'
            : latestReq?.status === 'denied'
              ? '<svg class="guest-req-ico is-denied" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/></svg>'
              : '<svg class="guest-req-ico is-pending" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

          const restrictedRooms = (localPlan?.rooms || []).filter(r => r.restricted);

          const availTabs = [];
          if (gp?.active && restrictedRooms.length) availTabs.push(['room', '房间通行']);
          if (gp?.active) availTabs.push(['extend', '延长时间']);
          if (availTabs.length && !availTabs.some(([k]) => k === guestReqTab)) {
            guestReqTab = availTabs[0][0];
          }

          if (restrictedRooms.length && !restrictedRooms.some(r => r.id === guestReqRoomId)) {
            guestReqRoomId = restrictedRooms[0].id;
          }

          let drawerBodyHTML = '';
          if (guestReqPickerOpen && availTabs.length) {
            if (guestReqTab === 'room' && restrictedRooms.length) {
              drawerBodyHTML = `
                <div class="guest-req-section">
                  <div class="guest-req-chips">
                    ${restrictedRooms.map(r => `<button type="button" class="guest-req-chip ${r.id === guestReqRoomId ? 'is-on' : ''}" data-gr-room="${esc(r.id)}">${esc(r.name)}</button>`).join('')}
                  </div>
                  <div class="guest-req-chips">
                    ${[[15, '15 分钟'], [30, '30 分钟'], [60, '1 小时']].map(([mVal, lbl]) => `<button type="button" class="guest-req-chip ${guestReqRoomMin === mVal ? 'is-on' : ''}" data-gr-rmin="${mVal}">${lbl}</button>`).join('')}
                  </div>
                  <input type="text" class="guest-req-input" id="guestReqNoteInp" maxlength="36" value="${esc(guestReqNote)}" placeholder="补充说明（选填）">
                </div>`;
            } else if (guestReqTab === 'extend') {
              drawerBodyHTML = `
                <div class="guest-req-section">
                  <div class="guest-req-chips">
                    ${[[1, '+1 小时'], [2, '+2 小时'], [4, '+4 小时']].map(([hVal, lbl]) => `<button type="button" class="guest-req-chip ${guestReqExtHours === hVal ? 'is-on' : ''}" data-gr-ehour="${hVal}">${lbl}</button>`).join('')}
                  </div>
                  <input type="text" class="guest-req-input" id="guestReqNoteInp" maxlength="36" value="${esc(guestReqNote)}" placeholder="补充说明（选填）">
                </div>`;
            }
          }

          const nextGuestSig = JSON.stringify([
            expTxt, wifiBtnHTML, subItems, latestReq?.status, latestReq?.summary,
            guestReqPickerOpen, guestReqTab,
            guestReqRoomId, guestReqRoomMin, guestReqExtHours,
            availTabs.map(t => t[0]), restrictedRooms.map(r => r.id),
          ]);
          if (nextGuestSig !== lastGuestBannerSig) {
            const drawerEntering = guestReqPickerOpen && !prevGuestReqOpen;
            lastGuestBannerSig = nextGuestSig;
            prevGuestReqOpen = guestReqPickerOpen;
            gBanner.innerHTML = `
              <div class="guest-dock-bar">
                <div class="guest-info-stack">
                  <div class="guest-info-primary">
                    <span class="guest-info-exp">${esc(expTxt)}</span>
                    ${wifiBtnHTML}
                  </div>
                  ${subItems.length ? `<div class="guest-info-sub">${subItems.join('')}</div>` : ''}
                </div>
                ${availTabs.length ? `<button type="button" class="guest-req-btn ${guestReqPickerOpen ? 'is-on' : ''}" id="guestQuickReqBtn">${guestReqPickerOpen ? '收起' : '临时申请'}</button>` : ''}
              </div>
              ${latestReq ? `<div class="guest-req-status is-${esc(latestReq.status)}">${reqStatusIcon}<span class="guest-req-status-txt"><strong>${esc(reqStatusLabel)}</strong> ${esc(latestReq.summary)}</span></div>` : ''}
              ${guestReqPickerOpen && availTabs.length ? `
                <div class="guest-req-drawer${drawerEntering ? ' is-entering' : ''}">
                  ${availTabs.length > 1 ? `<div class="guest-req-seg" role="tablist">
                    ${availTabs.map(([k, lbl]) => `<button type="button" role="tab" aria-selected="${guestReqTab === k}" class="${guestReqTab === k ? 'is-active' : ''}" data-gr-tab="${k}">${lbl}</button>`).join('')}
                  </div>` : ''}
                  ${drawerBodyHTML}
                  <div class="guest-req-foot">
                    <button type="button" class="guest-req-cancel" id="guestReqCancelBtn">取消</button>
                    <button type="button" class="guest-req-submit" id="guestReqSubmitBtn">发送申请</button>
                  </div>
                </div>` : ''}`;
            gBanner.hidden = false;

            const wifiBtn = gBanner.querySelector('[data-copy-wifi]');
            if (wifiBtn) {
              wifiBtn.onclick = async () => {
                const txt = wifiBtn.dataset.copyWifi || '';
                try {
                  if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(txt);
                } catch {}
                showToast(`已复制 Wi-Fi：${txt}`);
              };
            }
            const rqBtn = el('guestQuickReqBtn');
            if (rqBtn) {
              rqBtn.onclick = () => {
                guestReqPickerOpen = !guestReqPickerOpen;
                syncUI();
              };
            }
            const cancelBtn = el('guestReqCancelBtn');
            if (cancelBtn) {
              cancelBtn.onclick = () => {
                guestReqPickerOpen = false;
                guestReqNote = '';
                syncUI();
              };
            }
            const noteInp = el('guestReqNoteInp');
            if (noteInp) {
              noteInp.oninput = () => { guestReqNote = noteInp.value; };
            }
            gBanner.querySelectorAll('[data-gr-tab]').forEach(btn => {
              btn.onclick = () => { guestReqTab = btn.dataset.grTab; syncUI(); };
            });
            gBanner.querySelectorAll('[data-gr-room]').forEach(btn => {
              btn.onclick = () => { guestReqRoomId = btn.dataset.grRoom; syncUI(); };
            });
            gBanner.querySelectorAll('[data-gr-rmin]').forEach(btn => {
              btn.onclick = () => { guestReqRoomMin = Number(btn.dataset.grRmin); syncUI(); };
            });
            gBanner.querySelectorAll('[data-gr-ehour]').forEach(btn => {
              btn.onclick = () => { guestReqExtHours = Number(btn.dataset.grEhour); syncUI(); };
            });
            const submitBtn = el('guestReqSubmitBtn');
            if (submitBtn) {
              submitBtn.onclick = async () => {
                let body = null;
                if (guestReqTab === 'room' && guestReqRoomId) {
                  body = { kind: 'room_access', room_id: guestReqRoomId, duration_min: guestReqRoomMin, note: guestReqNote.trim() };
                } else if (guestReqTab === 'extend') {
                  body = { kind: 'extend_pass', hours: guestReqExtHours, note: guestReqNote.trim() };
                }
                if (!body) return;
                submitBtn.disabled = true;
                try {
                  const res = await api.requestGuestAction(currentKey, body);
                  guestReqPickerOpen = false;
                  guestReqNote = '';
                  applySnapshot(res.snapshot, false);
                  api.notifySync?.();
                  showToast('已发送申请，等待主人确认');
                } catch (err) {
                  showToast(err.message, true);
                } finally {
                  submitBtn.disabled = false;
                }
              };
            }
          }
        } else {
          lastGuestBannerSig = '';
          prevGuestReqOpen = false;
          gBanner.hidden = true;
        }
      }
      el('sceneStrip').hidden = isGuest;

      // Scenes: 4 High-Frequency Anchors + Any Pinned Custom Scenes (Avatar Icon + Name)
      const scenes = snapshot?.scenes || {};
      const activeMember = snapshot?.members?.find(m => m.id === snapshot.active_member_id) || snapshot?.members?.[0];
      const pinnedCustom = [...new Set([...(activeMember?.favorite_scenes || []), ...Object.keys(scenes).filter(k => scenes[k]?.pinned)])]
        .filter(k => scenes[k] && !scenes[k].builtin).slice(0, 2);
      const sOrder = ['normal', 'arriving', 'away', 'sleep', ...pinnedCustom];
      const sNames = { normal: '日常', arriving: '快到家', home: '回家', away: '离家', sleep: '睡眠' };
      const sceneAvatarHTML = sid => {
        if (sid === 'normal') {
          return '<span class="scene-av is-normal" aria-hidden="true"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></span>';
        }
        if (sid === 'arriving' || sid === 'home') {
          return '<span class="scene-av is-arriving" aria-hidden="true"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-6h6v6"/></svg></span>';
        }
        if (sid === 'away') {
          return '<span class="scene-av is-away" aria-hidden="true"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></span>';
        }
        if (sid === 'sleep') {
          return '<span class="scene-av is-sleep" aria-hidden="true"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg></span>';
        }
        return '<span class="scene-av is-custom" aria-hidden="true"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.4L18.2 9l-4.4 1.8L12 15.2l-1.8-4.4L5.8 9l4.4-1.6z"/></svg></span>';
      };
      const members = (snapshot?.role !== 'guest' && Array.isArray(snapshot?.members)) ? snapshot.members : [];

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
            return `<button type="button" data-portal-to="${esc(nid)}">${esc(rObj ? shortRoomLabel(rObj) : (SHORT_ROOM[nid] || nid))}</button>`;
          }).join('');
        }
      }

      renderDevices();
      renderGuestRestrictedSection();
      renderTakeoverBar();
      const mgBtn = el('manageBtn');
      if (mgBtn) mgBtn.hidden = !snapshot?.permissions?.canEditLayout;
      const mrBtn = el('moreMenuBtn');
      if (mrBtn) mrBtn.hidden = !isScanMode() && !snapshot?.permissions?.canEditLayout;
      manageStudio?.refresh();
      syncSlidingPills();
    }

    const { renderTakeoverBar, renderOsNotif } = createNotifications({
      el, esc,
      getState: () => ({ snapshot, localPlan, selectedRoom })
    });

    function ensureGuestPrivDraft(it) {
      if (!guestPrivDraft[it.id]) {
        if (it.type === 'lamp') guestPrivDraft[it.id] = { power: true, level: 80, color_temp: '暖白' };
        else if (it.type === 'ac') guestPrivDraft[it.id] = { power: true, target: 24, mode: '制冷' };
        else if (it.type === 'curtain') guestPrivDraft[it.id] = { position: 100 };
        else guestPrivDraft[it.id] = { power: true };
      }
      return guestPrivDraft[it.id];
    }

    function renderGuestRestrictedSection() {
      const sec = el('guestRestrictedSection');
      if (!sec) return;
      const isGuest = snapshot?.role === 'guest';
      const all = isGuest && Array.isArray(snapshot?.guest_requestable_items) ? snapshot.guest_requestable_items : [];
      const list = selectedRoom
        ? [...all.filter(it => it.room_id === selectedRoom), ...all.filter(it => it.room_id !== selectedRoom)]
        : all;
      if (!isGuest || !list.length) {
        sec.hidden = true;
        sec.innerHTML = '';
        lastGuestPrivSig = '';
        return;
      }
      if (guestPrivSelectedId && !list.some(it => it.id === guestPrivSelectedId)) {
        guestPrivSelectedId = null;
      }
      const selIt = guestPrivSelectedId ? list.find(it => it.id === guestPrivSelectedId) : null;
      const selDraft = selIt ? ensureGuestPrivDraft(selIt) : null;
      const sig = JSON.stringify([guestPrivFoldOpen, guestPrivSelectedId, selectedRoom, list.map(x => `${x.id}:${x.is_private}`), selDraft]);
      if (sig === lastGuestPrivSig) return;
      lastGuestPrivSig = sig;
      sec.hidden = false;

      const buildDrawerHTML = it => {
        const d = ensureGuestPrivDraft(it);
        const gradMap = {
          '暖白': 'linear-gradient(90deg, #fef08a 0%, #fbbf24 100%)',
          '自然光': 'linear-gradient(90deg, #fef9c3 0%, #fcd34d 100%)',
          '冷白': 'linear-gradient(90deg, #e0f2fe 0%, #7dd3fc 100%)'
        };
        let body = '';
        if (it.type === 'lamp') {
          const swatches = [
            { val: '暖白', label: '暖白', hex: '#f59e0b' },
            { val: '自然光', label: '自然', hex: '#fde047' },
            { val: '冷白', label: '冷白', hex: '#7dd3fc' },
          ];
          body = `
            <div class="seg-bar">
              <button type="button" data-gpriv-set="power" data-gpriv-val="1" aria-pressed="${Boolean(d.power)}">开启</button>
              <button type="button" data-gpriv-set="power" data-gpriv-val="0" aria-pressed="${!d.power}">关闭</button>
            </div>
            ${d.power ? `
              <div class="thick-slider" data-gpriv-slider="level" style="--ratio:${Number(d.level ?? 80) / 100};--fill-grad:${gradMap[d.color_temp] || gradMap['暖白']}">
                <div class="thick-slider-fill"></div>
                <div class="thick-slider-overlay">
                  <span class="thick-slider-label">${ICONS.sun}<span>亮度</span></span>
                  <span class="thick-slider-val">${Number(d.level ?? 80)}%</span>
                </div>
              </div>
              <div class="ctrl-sub-row">
                <div class="swatch-bar">
                  ${swatches.map(sw => `<button type="button" class="swatch-btn" data-gpriv-set="color_temp" data-gpriv-val="${sw.val}" aria-pressed="${(d.color_temp || '暖白') === sw.val}"><span class="swatch-dot" style="background:${sw.hex}"></span><span>${sw.label}</span></button>`).join('')}
                </div>
              </div>` : ''}`;
        } else if (it.type === 'ac') {
          const tgt = Number(d.target ?? 24);
          body = `
            <div class="thermo-row">
              <button type="button" class="step-btn" data-gpriv-temp="-1" ${tgt <= 16 ? 'disabled' : ''}>−</button>
              <span class="thermo-num">${tgt}°</span>
              <button type="button" class="step-btn" data-gpriv-temp="1" ${tgt >= 30 ? 'disabled' : ''}>+</button>
            </div>
            <div class="seg-bar">
              ${['制冷', '制热', '除湿', '送风'].map(md => `<button type="button" data-gpriv-set="mode" data-gpriv-val="${md}" aria-pressed="${(d.mode || '制冷') === md}">${md}</button>`).join('')}
            </div>`;
        } else if (it.type === 'curtain') {
          const pos = Number(d.position ?? 100);
          body = `
            <div class="seg-bar">
              <button type="button" data-gpriv-set="position" data-gpriv-val="0" aria-pressed="${pos <= 5}">合上</button>
              <button type="button" data-gpriv-set="position" data-gpriv-val="50" aria-pressed="${pos > 40 && pos < 60}">半开</button>
              <button type="button" data-gpriv-set="position" data-gpriv-val="100" aria-pressed="${pos >= 95}">拉开</button>
            </div>`;
        } else {
          body = `
            <div class="seg-bar">
              <button type="button" data-gpriv-set="power" data-gpriv-val="1" aria-pressed="${Boolean(d.power)}">开启</button>
              <button type="button" data-gpriv-set="power" data-gpriv-val="0" aria-pressed="${!d.power}">关闭</button>
            </div>`;
        }
        return `
          <div class="ctrl-area acc-drawer guest-priv-drawer">
            ${body}
            <button type="button" class="guest-inline-req-btn guest-priv-submit" data-gpriv-submit="${esc(it.id)}">${it.is_private ? '申请临时权限' : '向主人申请'}</button>
          </div>`;
      };

      let gridHTML = '';
      if (guestPrivFoldOpen) {
        const tilesOut = [];
        for (let i = 0; i < list.length; i++) {
          const it = list[i];
          const exp = it.id === guestPrivSelectedId;
          const orb = itemOrb({ ...it, power: false });
          const subTxt = it.room_name || '';
          tilesOut.push(`
            <div class="acc-tile is-restricted-req ${exp ? 'is-expanded is-selected' : ''}" data-gpriv-tile="${esc(it.id)}" role="button" tabindex="0" aria-expanded="${exp}">
              <div class="acc-tile-head">
                <span class="acc-orb ${orb.cls}">${orb.svg}</span>
                <div class="acc-info">
                  <span class="acc-name">${esc(it.name)}</span>
                  <span class="acc-val">${esc(subTxt)}</span>
                </div>
                <svg class="acc-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
              </div>
            </div>`);
          const isRowEnd = (i % 2 === 1) || (i === list.length - 1);
          if (isRowEnd) {
            const rowSlice = list.slice(i - (i % 2), i + 1);
            const activeInRow = rowSlice.find(x => x.id === guestPrivSelectedId);
            if (activeInRow) tilesOut.push(buildDrawerHTML(activeInRow));
          }
        }
        gridHTML = `<div class="acc-grid guest-priv-grid">${tilesOut.join('')}</div>`;
      }

      sec.innerHTML = `
        <button type="button" class="guest-priv-toggle ${guestPrivFoldOpen ? 'is-open' : ''}" id="guestPrivToggleBtn" aria-expanded="${guestPrivFoldOpen}">
          <span class="guest-priv-toggle-l">${LOCK_MINI_SVG}<span>受限与隐私设备</span><em class="guest-priv-cnt">${list.length}</em></span>
          <svg class="guest-priv-chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
        </button>
        ${gridHTML}`;

      el('guestPrivToggleBtn').onclick = () => {
        guestPrivFoldOpen = !guestPrivFoldOpen;
        if (!guestPrivFoldOpen) guestPrivSelectedId = null;
        renderGuestRestrictedSection();
      };
      sec.querySelectorAll('[data-gpriv-tile]').forEach(tile => {
        tile.onclick = () => {
          const id = tile.dataset.gprivTile;
          guestPrivSelectedId = guestPrivSelectedId === id ? null : id;
          renderGuestRestrictedSection();
        };
      });
      sec.querySelectorAll('[data-gpriv-temp]').forEach(btn => {
        btn.onclick = () => {
          if (!selIt) return;
          const d = ensureGuestPrivDraft(selIt);
          d.target = Math.max(16, Math.min(30, Number(d.target ?? 24) + Number(btn.dataset.gprivTemp)));
          renderGuestRestrictedSection();
        };
      });
      sec.querySelectorAll('[data-gpriv-set]').forEach(btn => {
        btn.onclick = () => {
          if (!selIt) return;
          const d = ensureGuestPrivDraft(selIt);
          const k = btn.dataset.gprivSet;
          const v = btn.dataset.gprivVal;
          if (k === 'power') d.power = v === '1';
          else if (k === 'position') d.position = Number(v);
          else d[k] = v;
          renderGuestRestrictedSection();
        };
      });
      const sliderEl = sec.querySelector('[data-gpriv-slider="level"]');
      if (sliderEl && selIt) {
        const updateLvl = clientX => {
          const rect = sliderEl.getBoundingClientRect();
          const ratio = Math.max(0.01, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
          const lvl = Math.round(ratio * 100);
          ensureGuestPrivDraft(selIt).level = lvl;
          sliderEl.style.setProperty('--ratio', String(lvl / 100));
          const vEl = sliderEl.querySelector('.thick-slider-val');
          if (vEl) vEl.textContent = `${lvl}%`;
        };
        sliderEl.onpointerdown = ev => {
          ev.preventDefault();
          sliderEl.setPointerCapture(ev.pointerId);
          updateLvl(ev.clientX);
          const onMv = m => updateLvl(m.clientX);
          const onUp = () => {
            sliderEl.removeEventListener('pointermove', onMv);
            sliderEl.removeEventListener('pointerup', onUp);
          };
          sliderEl.addEventListener('pointermove', onMv);
          sliderEl.addEventListener('pointerup', onUp);
        };
      }
      const subBtn = sec.querySelector('[data-gpriv-submit]');
      if (subBtn && selIt) {
        subBtn.onclick = async () => {
          const d = ensureGuestPrivDraft(selIt);
          let summary = '';
          let actions = [];
          if (selIt.type === 'lamp') {
            summary = d.power ? `${selIt.name}调至 ${d.level ?? 80}% ${d.color_temp || '暖白'}` : `关闭${selIt.name}`;
            actions = d.power
              ? [
                  { deviceId: selIt.id, capability: 'power', value: true },
                  { deviceId: selIt.id, capability: 'level', value: Number(d.level ?? 80) },
                ]
              : [{ deviceId: selIt.id, capability: 'power', value: false }];
          } else if (selIt.type === 'ac') {
            summary = `${selIt.name}调至 ${d.mode || '制冷'} ${d.target ?? 24}°C`;
            actions = [
              { deviceId: selIt.id, capability: 'power', value: true },
              { deviceId: selIt.id, capability: 'mode', value: d.mode || '制冷' },
              { deviceId: selIt.id, capability: 'target', value: Number(d.target ?? 24) },
            ];
          } else if (selIt.type === 'curtain') {
            const p = Number(d.position ?? 100);
            summary = `${p === 100 ? '拉开' : (p === 0 ? '合上' : `窗帘调至 ${p}%`)} ${selIt.name}`;
            actions = [{ deviceId: selIt.id, capability: 'position', value: p }];
          } else {
            summary = `${d.power ? '开启' : '关闭'}${selIt.name}`;
            actions = [{ deviceId: selIt.id, capability: 'power', value: Boolean(d.power) }];
          }
          const payload = selIt.is_private
            ? { kind: 'room_access', room_id: selIt.room_id, duration_min: 30, note: summary.slice(0, 36) }
            : { summary, actions };
          subBtn.disabled = true;
          try {
            const res = await api.requestGuestAction(currentKey, payload);
            guestPrivSelectedId = null;
            applySnapshot(res.snapshot, false);
            api.notifySync?.();
            showToast('已发送申请，等待主人确认');
          } catch (err) {
            showToast(err.message, true);
          } finally {
            subBtn.disabled = false;
          }
        };
      }
    }

    const { renderDevices } = createDevicePanel({
      el, esc, selection, reduced, busyDevices, deviceVisuals, isScanMode, syncSlidingPills,
      scheduleCamFeedRefresh, ICONS, camLiveFeedMap, groupDevicesByCategory, isItemOn, itemOrb,
      shortStateText, roomOfPlanItem, shortRoomLabel,
      getState: () => ({ types, closeupBulbId, snapshot, sliderDrag, localPlan, selectedRoom, currentKey, guestDraftTargets })
    });

    const manageStudio = createHomeManageStudio({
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
        const it = localPlan?.items.find(x => x.id === did);
        const rm = it ? roomOfPlanItem(it) : null;
        if (rm && !rm.restricted) lookAtRoom(rm.id);
        selection.active = did;
        selection.device = did;
        renderDevices();
        repaint();
      },
      focusRoom: rid => {
        lookAtRoom(rid);
      },
      startDevicePlacement,
      isScanMode,
      switchRole: async () => {
        const ok = await api.switchRole();
        if (ok) location.reload();
      },
      showToast
    });

    // ==========================================================================
    // Snapshot & Commands
    // ==========================================================================
    function applySnapshot(next, resetView = false) {
      if (next.plan.key !== currentKey) return;
      if (!resetView && snapshot?.role === next.role && next.seq < snapshot.seq) return;
      const previous = new Map(resetView ? [] : snapshot?.plan?.items.map(it => [it.id, it]));
      const notices=(next.automationNotices??[]).filter(x=>Date.now()-x.at<30000&&!(snapshot?.automationNotices??[]).some(y=>x.at===y.at&&x.message===y.message));
      if(notices.length)showToast(notices.map(x=>x.message).join('  '))
      snapshot = next;
      localPlan = clone(next.plan);
      syncTimeOfDayAtmosphere(false);
      if (resetView || planTopologySig(localPlan) !== lastTopologySig) {
        rebuild3DFromPlan();
      } else {
        sync3DStatesFromPlan();
      }
      syncUI();
      const changes = localPlan.items.filter(it => {
        const prev = previous.get(it.id);
        return prev && Object.keys(types[it.type]?.caps || {}).some(key => prev[key] !== it[key]);
      });
      if (changes.length || resetView) {
        clearTimeout(feedbackTimer);
        changedDevices.clear();
        changes.forEach(it => changedDevices.add(it.id));
        markPanelDevices(changedDevices, 'is-updated');
        feedbackTimer = setTimeout(() => {
          changedDevices.clear();
          markPanelDevices(changedDevices, 'is-updated');
          repaint();
        }, 1400);
        repaint();
      }
      if (resetView) {
        selectedRoom = null; zoom = 1; focusPoint = null; closeupBulbId = null;
        move({ speed: 11.5 });
      }
      const curCam = selection.device
        ? localPlan?.items.find(x => x.id === selection.device && x.type === 'camera' && x.power && x.mode !== '隐私遮蔽')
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
        if (res.result !== 'ok') showToast(next.events?.[0]?.message, true);
        applySnapshot(next, false);
      } catch (err) {
        busyDevices.delete(deviceId);
        if (snapshot) {
          localPlan = clone(snapshot.plan);
          sync3DStatesFromPlan();
        }
        showToast(err.message, true);
        renderDevices();
      }
    }

    async function switchHomePlan(nextKey) {
      if (nextKey === currentKey) return;
      clearWasdWalk();
      closeMemberCard();
      unfocusBulb();
      const rb = el('replyBubble');
      if (rb) { rb.hidden = true; rb.innerHTML = ''; }
      currentKey = nextKey;
      selectedRoom = null;
      const snap = await api.get(currentKey);
      if (nextKey !== currentKey) return;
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

    // ==========================================================================
    // Spatial Edit Mode (Apple RoomPlan Refinement · F3)
    // ==========================================================================
    let spatialEditMode = false;
    let editTool = 'select'; // 'select' | 'wall' | 'place'
    let editSelectedId = null;
    let selectedWallIdx = -1;
    let editWallStart = null;
    let editWallCur = null;
    let editSnapInfo = null;
    let editDragDev = null;
    const editOverlayEl = el('editOverlay');
    const homePanelEl = el('homeControlPanel');
    const editPanelEl = el('spatialEditPanel');
    const editToolsEl = el('spatialEditTools');
    const editLibEl = el('spatialLibPop');
    const editSelEmptyEl = el('editSelEmpty');
    const editSelCardEl = el('editSelCard');
    const editSelNameEl = el('editSelName');
    const editSelMetaEl = el('editSelMeta');
    const editSelActionsEl = el('spatialSelActions');
    const editSelectBodyEl = el('editSelectBody');
    const editWallBodyEl = el('editWallBody');
    const editPlaceBodyEl = el('editPlaceBody');
    const editWallListEl = el('editWallList');
    const editDeleteWallBtn = el('editDeleteWall');
    const SVG_NS = 'http://www.w3.org/2000/svg';
    function svgEl(tag, attrs = {}, text = '') {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      if (text) node.textContent = text;
      return node;
    }

    function worldToScreenPx(wx, wz, y = 0.05) {
      const v = new T.Vector3(wx, y, wz).project(camera);
      const vpW = viewport.clientWidth || 1, vpH = viewport.clientHeight || 1;
      return [(v.x * 0.5 + 0.5) * vpW, (-v.y * 0.5 + 0.5) * vpH];
    }

    function snapPlanPoint(px, py) {
      let best = null, bestDist = 22;
      if (localPlan) {
        for (const w of (localPlan.walls || [])) {
          for (const pt of [w.a, w.b]) {
            if (!pt) continue;
            const d = Math.hypot(pt[0] - px, pt[1] - py);
            if (d < bestDist) {
              bestDist = d;
              best = { x: pt[0], y: pt[1], snapped: 'endpoint' };
            }
          }
        }
        for (const r of (localPlan.rooms || [])) {
          for (const pt of (r.p || [])) {
            const d = Math.hypot(pt[0] - px, pt[1] - py);
            if (d < bestDist) {
              bestDist = d;
              best = { x: pt[0], y: pt[1], snapped: 'endpoint' };
            }
          }
        }
      }
      if (best) return best;
      const g = 25; // 0.25m grid snap
      return { x: Math.round(px / g) * g, y: Math.round(py / g) * g, snapped: 'grid' };
    }

    function pickCustomWallIndex(px, py) {
      if (!localPlan?.walls?.length) return -1;
      let hitIdx = -1, bestD = 18;
      localPlan.walls.forEach((w, idx) => {
        if (!w.custom || !w.a || !w.b) return;
        const [x1, y1] = w.a, [x2, y2] = w.b;
        const dx = x2 - x1, dy = y2 - y1;
        const lenSq = dx * dx + dy * dy;
        const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq)) : 0;
        const d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
        if (d < bestD) { bestD = d; hitIdx = idx; }
      });
      return hitIdx;
    }

    function renderEditWallList() {
      if (!editWallListEl || !localPlan) return;
      const customWalls = (localPlan.walls || [])
        .map((w, idx) => ({ w, idx }))
        .filter(({ w }) => w.custom && w.a && w.b);
      if (!customWalls.length) {
        editWallListEl.innerHTML = '<div class="edit-empty-hint">暂无新增墙体</div>';
        return;
      }
      editWallListEl.innerHTML = customWalls.map(({ w, idx }, n) => {
        const len = (Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) / 100).toFixed(2);
        return `<div class="edit-wall-row${idx === selectedWallIdx ? ' is-selected' : ''}" data-wall-idx="${idx}">` +
          `<span>隔断墙 ${n + 1} <small>${len} m</small></span>` +
          `<button type="button" class="edit-wall-del" data-wall-del="${idx}" aria-label="删除">×</button>` +
          `</div>`;
      }).join('');
      editWallListEl.querySelectorAll('[data-wall-idx]').forEach(row => {
        row.onclick = () => {
          selectedWallIdx = Number(row.dataset.wallIdx);
          syncEditToolbar();
          renderEditOverlay();
        };
      });
      editWallListEl.querySelectorAll('[data-wall-del]').forEach(btn => {
        btn.onclick = async (e) => {
          e.stopPropagation();
          const delIdx = Number(btn.dataset.wallDel);
          const nextWalls = (localPlan.walls || []).filter((_, i) => i !== delIdx);
          try {
            const res = await api.saveWalls(currentKey, nextWalls);
            if (selectedWallIdx === delIdx) selectedWallIdx = -1;
            applySnapshot(res.snapshot, false);
            syncEditToolbar();
            renderEditOverlay();
            showToast('已删除墙体');
          } catch (err) { showToast(err.message, true); }
        };
      });
    }

    function syncEditToolbar() {
      if (homePanelEl) homePanelEl.hidden = spatialEditMode;
      if (editPanelEl) editPanelEl.hidden = !spatialEditMode;
      if (editOverlayEl) editOverlayEl.toggleAttribute('hidden', !spatialEditMode);
      viewport.classList.toggle('is-edit-wall', spatialEditMode && editTool === 'wall');
      viewport.classList.toggle('is-edit-select', spatialEditMode && editTool === 'select');
      if (editToolsEl) {
        editToolsEl.querySelectorAll('[data-edit-tool]').forEach(btn => {
          btn.setAttribute('aria-pressed', String(btn.dataset.editTool === editTool));
        });
      }
      if (editSelectBodyEl) editSelectBodyEl.hidden = editTool !== 'select';
      if (editWallBodyEl) editWallBodyEl.hidden = editTool !== 'wall';
      if (editPlaceBodyEl) editPlaceBodyEl.hidden = editTool !== 'place';

      const selItem = spatialEditMode && editSelectedId ? localPlan?.items?.find(i => i.id === editSelectedId) : null;
      if (editSelEmptyEl) editSelEmptyEl.hidden = Boolean(selItem);
      if (editSelCardEl) editSelCardEl.hidden = !selItem;
      if (selItem) {
        if (editSelNameEl) editSelNameEl.textContent = selItem.name || selItem.id;
        const rm = roomOfPlanItem(selItem);
        const ang = Math.round(Number(selItem.angle || 0));
        if (editSelMetaEl) editSelMetaEl.textContent = `${rm?.name ? rm.name + ' ' : ''}${ang}°`;
      }
      if (editTool === 'wall') renderEditWallList();
      if (editDeleteWallBtn) editDeleteWallBtn.hidden = !(spatialEditMode && selectedWallIdx >= 0 && localPlan?.walls?.[selectedWallIdx]?.custom);
    }

    function renderEditLibrary() {
      if (!editLibEl || !types) return;
      const entries = Object.entries(types).filter(([, spec]) => !spec.hide_in_main && spec.type !== 'scanned');
      editLibEl.innerHTML = entries.map(([tKey, spec]) =>
        `<button type="button" class="edit-lib-item${placingDevice?.type === tKey ? ' is-active' : ''}" data-lib-type="${esc(tKey)}">${esc(spec.name || tKey)}</button>`
      ).join('');
      editLibEl.querySelectorAll('[data-lib-type]').forEach(btn => {
        btn.onclick = () => {
          const tKey = btn.dataset.libType;
          const spec = types[tKey];
          if (!spec) return;
          placingDevice = {
            type: tKey,
            name: spec.name || tKey,
            w: spec.default_size?.[0] ?? 48,
            h: spec.default_size?.[1] ?? 48,
          };
          renderEditLibrary();
          showToast(`点击平面图摆放「${placingDevice.name}」`);
        };
      });
    }

    function renderEditOverlay() {
      if (!editOverlayEl || !spatialEditMode || !localPlan) return;
      const vpW = viewport.clientWidth || 1, vpH = viewport.clientHeight || 1;
      editOverlayEl.setAttribute('viewBox', `0 0 ${vpW} ${vpH}`);
      const frag = document.createDocumentFragment();
      // Draw custom walls overlay for crisp selection/deletion
      (localPlan.walls || []).forEach((w, idx) => {
        if (!w.custom || !w.a || !w.b) return;
        const [wx1, wz1] = planToWorld(w.a[0], w.a[1]);
        const [wx2, wz2] = planToWorld(w.b[0], w.b[1]);
        const [sx1, sy1] = worldToScreenPx(wx1, wz1, 1.0);
        const [sx2, sy2] = worldToScreenPx(wx2, wz2, 1.0);
        frag.append(svgEl('line', {
          class: `edit-wall-line${idx === selectedWallIdx ? ' is-selected' : ''}`,
          x1: sx1.toFixed(1), y1: sy1.toFixed(1), x2: sx2.toFixed(1), y2: sy2.toFixed(1),
        }));
      });
      // Active wall preview + thick translucent wall band + length label (Safari-safe createElementNS)
      if (editWallStart && editWallCur) {
        const [wx1, wz1] = planToWorld(editWallStart.x, editWallStart.y);
        const [wx2, wz2] = planToWorld(editWallCur.x, editWallCur.y);
        const [sx1, sy1] = worldToScreenPx(wx1, wz1, 1.0);
        const [sx2, sy2] = worldToScreenPx(wx2, wz2, 1.0);
        const meters = (Math.hypot(editWallCur.x - editWallStart.x, editWallCur.y - editWallStart.y) / 100).toFixed(2);
        frag.append(svgEl('line', {
          class: 'edit-wall-preview-band',
          x1: sx1.toFixed(1), y1: sy1.toFixed(1), x2: sx2.toFixed(1), y2: sy2.toFixed(1),
        }));
        frag.append(svgEl('line', {
          class: 'edit-wall-preview',
          x1: sx1.toFixed(1), y1: sy1.toFixed(1), x2: sx2.toFixed(1), y2: sy2.toFixed(1),
        }));
        frag.append(svgEl('circle', {
          class: `edit-snap-dot${editWallStart.snapped === 'endpoint' ? ' is-endpoint' : ''}`,
          cx: sx1.toFixed(1), cy: sy1.toFixed(1), r: 5,
        }));
        frag.append(svgEl('text', {
          class: 'edit-dim-label',
          x: ((sx1 + sx2) / 2).toFixed(1),
          y: (((sy1 + sy2) / 2) - 12).toFixed(1),
        }, `${meters} m`));
      }
      // Active cursor snap dot
      if (editTool === 'wall' && editSnapInfo) {
        const [wx, wz] = planToWorld(editSnapInfo.x, editSnapInfo.y);
        const [sx, sy] = worldToScreenPx(wx, wz, 1.0);
        frag.append(svgEl('circle', {
          class: `edit-snap-dot${editSnapInfo.snapped === 'endpoint' ? ' is-endpoint' : ''}`,
          cx: sx.toFixed(1), cy: sy.toFixed(1), r: 5.5,
        }));
      }
      // Selected device ring + facing arrow
      if (editSelectedId) {
        const it = (localPlan.items || []).find(i => i.id === editSelectedId);
        if (it) {
          const [wx, wz] = planToWorld(editDragDev?.id === it.id ? editDragDev.x : it.x, editDragDev?.id === it.id ? editDragDev.y : it.y);
          const [sx, sy] = worldToScreenPx(wx, wz, 0.4);
          const rad = -((Number(it.angle || 0)) * Math.PI) / 180;
          const ax = sx + Math.cos(rad) * 26, ay = sy + Math.sin(rad) * 26;
          frag.append(svgEl('circle', { class: 'edit-sel-ring', cx: sx.toFixed(1), cy: sy.toFixed(1), r: 19 }));
          frag.append(svgEl('line', { class: 'edit-facing-arrow', x1: sx.toFixed(1), y1: sy.toFixed(1), x2: ax.toFixed(1), y2: ay.toFixed(1) }));
          frag.append(svgEl('circle', { class: 'edit-snap-dot', cx: ax.toFixed(1), cy: ay.toFixed(1), r: 3.5 }));
        }
      }
      editOverlayEl.replaceChildren(frag);
    }

    function setEditTool(tool) {
      editTool = tool;
      editWallStart = null;
      editWallCur = null;
      editDragDev = null;
      if (tool !== 'place') cancelDevicePlacement();
      else renderEditLibrary();
      if (tool !== 'select') editSelectedId = null;
      if (tool !== 'wall') selectedWallIdx = -1;
      syncEditToolbar();
      renderEditOverlay();
    }

    function enterSpatialEdit() {
      if (!snapshot?.permissions?.canEditLayout) { showToast('仅家庭成员可编辑户型', true); return; }
      spatialEditMode = true;
      editSelectedId = null;
      selectedWallIdx = -1;
      editWallStart = null;
      editWallCur = null;
      setView2D(true);
      setEditTool('select');
    }

    function exitSpatialEdit() {
      if (!spatialEditMode) return;
      spatialEditMode = false;
      editWallStart = null;
      editWallCur = null;
      editDragDev = null;
      editSelectedId = null;
      selectedWallIdx = -1;
      cancelDevicePlacement();
      syncEditToolbar();
      if (editOverlayEl) editOverlayEl.replaceChildren();
      repaint();
    }

    if (editToolsEl) {
      editToolsEl.querySelectorAll('[data-edit-tool]').forEach(btn => {
        btn.onclick = () => setEditTool(btn.dataset.editTool);
      });
    }
    if (el('editDoneBtn')) el('editDoneBtn').onclick = exitSpatialEdit;
    const rotateSelectedDevice = async (delta) => {
      if (!editSelectedId) return;
      const it = localPlan?.items?.find(i => i.id === editSelectedId);
      if (!it) return;
      const nextAngle = (((Number(it.angle || 0) + delta) % 360) + 360) % 360;
      it.angle = nextAngle;
      const vis = deviceVisuals.get(it.id);
      if (vis) vis.node.rotation.y = -(nextAngle * Math.PI) / 180;
      syncEditToolbar();
      renderEditOverlay();
      repaint();
      try {
        const res = await api.updateDevice(currentKey, it.id, { angle: nextAngle });
        applySnapshot(res.snapshot, false);
        syncEditToolbar();
        renderEditOverlay();
      } catch (err) { showToast(err.message, true); }
    };
    if (el('editRotLeft')) el('editRotLeft').onclick = () => rotateSelectedDevice(-45);
    if (el('editRotRight')) el('editRotRight').onclick = () => rotateSelectedDevice(45);
    if (el('editDeleteItem')) el('editDeleteItem').onclick = async () => {
      if (!editSelectedId) return;
      const targetId = editSelectedId;
      try {
        const res = await api.remove(currentKey, targetId);
        editSelectedId = null;
        applySnapshot(res.snapshot || res, false);
        syncEditToolbar();
        renderEditOverlay();
        showToast('已移除设备');
      } catch (err) { showToast(err.message, true); }
    };
    if (editDeleteWallBtn) editDeleteWallBtn.onclick = async () => {
      if (selectedWallIdx < 0 || !localPlan?.walls?.[selectedWallIdx]?.custom) return;
      const nextWalls = localPlan.walls.filter((_, idx) => idx !== selectedWallIdx);
      try {
        const res = await api.saveWalls(currentKey, nextWalls);
        selectedWallIdx = -1;
        applySnapshot(res.snapshot, false);
        syncEditToolbar();
        renderEditOverlay();
        showToast('已删除自定义墙体');
      } catch (err) { showToast(err.message, true); }
    };

    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary) return;
      canvasRect = canvas.getBoundingClientRect();
      if (spatialEditMode) {
        const hitFloor = raycastFloor(e);
        if (editTool === 'wall' && hitFloor) {
          const [px, py] = worldToPlan(hitFloor.x, hitFloor.z);
          const wIdx = pickCustomWallIndex(px, py);
          if (wIdx >= 0 && !editWallStart) {
            selectedWallIdx = wIdx;
            syncEditToolbar();
            renderEditOverlay();
            return;
          }
          selectedWallIdx = -1;
          const sp = snapPlanPoint(px, py);
          editWallStart = sp;
          editWallCur = sp;
          editSnapInfo = sp;
          canvas.setPointerCapture(e.pointerId);
          syncEditToolbar();
          renderEditOverlay();
          return;
        }
        if (editTool === 'select' && hitFloor) {
          const picked = pickInteractive();
          if (picked?.object?.userData?.deviceId) {
            const devId = picked.object.userData.deviceId;
            editSelectedId = devId;
            const it = localPlan?.items?.find(i => i.id === devId);
            if (it) {
              editDragDev = { id: devId, x: it.x, y: it.y, startX: e.clientX, startY: e.clientY, moved: false };
              canvas.setPointerCapture(e.pointerId);
            }
            syncEditToolbar();
            renderEditOverlay();
            return;
          }
          editSelectedId = null;
          syncEditToolbar();
          renderEditOverlay();
        }
      }
      pointer = {
        x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY,
        t: performance.now(), id: e.pointerId, dragged: false,
        vx: 0, vz: 0, vYaw: 0, vPol: 0
      };
      canvas.setPointerCapture(e.pointerId);
      if (placingDevice) {
        const hitFloor = raycastFloor(e);
        if (hitFloor) {
          cursorGroup.visible = true;
          cursorGroup.position.set(hitFloor.x, 0.012, hitFloor.z);
          const err = devicePlacementError(hitFloor);
          ringMat.color.set(err ? '#b44738' : '#287869');
          repaint();
        }
      }
    });

    function pickInteractive() {
      const targets = [];
      for (const { node, marker, hit } of deviceVisuals.values()) {
        if (!node.visible || !marker || (!bubbleLayer.hidden && bubbleDevices.has(marker.userData.deviceId))) continue;
        if (marker.visible && plan2D) targets.push(marker);
        targets.push(hit);
      }
      const hit = liveRay.intersectObjects(targets, false)[0];
      if (hit || focusPoint) return hit;
      // Keep small devices selectable at whole-home zoom, without scaling the model.
      const point = new T.Vector3();
      let nearest, radius = 15;
      for (const { node, marker, worldPos } of deviceVisuals.values()) {
        if (!node.visible || !marker || (!bubbleLayer.hidden && bubbleDevices.has(marker.userData.deviceId))) continue;
        point.copy(worldPos).project(camera);
        if (Math.abs(point.z) > 1) continue;
        const distance = Math.hypot((point.x - ndcTmp.x) * canvasRect.width,
          (point.y - ndcTmp.y) * canvasRect.height) / 2;
        if (distance < radius) {
          nearest = { object: marker };
          radius = distance;
        }
      }
      return nearest;
    }

    const chips = el('deviceChips');
    function markPanelDevices(ids, cls) {
      const categories = new Set([...ids].map(id => deviceVisuals.get(id)?.category));
      chips.querySelectorAll('[data-dev], [data-cat-dev], [data-cat]').forEach(card => {
        const { dev, catDev, cat } = card.dataset;
        card.classList.toggle(cls, cat ? categories.has(cat) : ids.has(dev || catDev));
      });
    }
    // Keep hover off the WebGL render path in both views.
    const spatialPreview = document.createElement('div');
    spatialPreview.className = 'spatial-preview';
    spatialPreview.setAttribute('aria-hidden', 'true');
    viewport.append(spatialPreview);

    function positionPreview() {
      if (!spatialPreview.childElementCount) return;
      const point = new T.Vector3();
      for (const badge of spatialPreview.children) {
        const vis = deviceVisuals.get(badge.dataset.id);
        badge.hidden = !vis?.node.visible || !bubbleLayer.hidden || !!focusPoint;
        if (badge.hidden) continue;
        point.copy(vis.worldPos).project(camera);
        badge.style.left = (1 + point.x) * 50 + '%';
        badge.style.top = (1 - point.y) * 50 + '%';
      }
    }

    function previewDevice(id = null, category = null) {
      if (id === hoverDevice && category === hoverCategory) return;
      hoverDevice = id;
      hoverCategory = category;
      markPanelDevices(new Set(id ? [id] : []), 'is-linked');
      spatialPreview.replaceChildren();
      if (!bubbleLayer.hidden) {
        syncBubbleHighlights();
        return;
      }
      if (!id && !category) return;
      for (const [key, button] of bubbleDevices) {
        if (id ? key !== id : deviceVisuals.get(key)?.category !== category) continue;
        const badge = document.createElement('span');
        badge.dataset.id = key;
        badge.className = 'bubble-device' + (button.classList.contains('on') ? ' on' : '');
        badge.style.cssText = button.style.cssText;
        badge.innerHTML = button.innerHTML;
        spatialPreview.append(badge);
      }
      positionPreview();
    }
    chips.addEventListener('pointerover', e => {
      if (e.pointerType === 'touch') return;
      const card = e.target.closest('[data-dev], [data-cat-dev], [data-cat]');
      previewDevice(card?.dataset.dev || card?.dataset.catDev, card?.dataset.cat);
    });
    chips.addEventListener('pointerleave', () => previewDevice());

    let hoverFrame = 0;
    function clearHover() {
      cancelAnimationFrame(hoverFrame);
      hoverFrame = 0;
      canvas.classList.remove('is-interactive');
      if (hoveredRoomId) { hoveredRoomId = null; syncRoomHighlights(); repaint(); }
      previewDevice();
    }
    canvas.addEventListener('pointerleave', clearHover);
    canvas.addEventListener('pointerdown', clearHover);
    canvas.addEventListener('pointermove', e => {
      if (spatialEditMode && (editTool === 'wall' || editDragDev)) {
        const hitFloor = raycastFloor(e);
        if (hitFloor) {
          const [px, py] = worldToPlan(hitFloor.x, hitFloor.z);
          if (editTool === 'wall') {
            const sp = snapPlanPoint(px, py);
            editSnapInfo = sp;
            if (editWallStart) editWallCur = sp;
            renderEditOverlay();
            return;
          }
          if (editDragDev) {
            if (Math.hypot(e.clientX - editDragDev.startX, e.clientY - editDragDev.startY) > 3) {
              editDragDev.moved = true;
            }
            if (editDragDev.moved) {
              const g = 25;
              editDragDev.x = Math.round(px / g) * g;
              editDragDev.y = Math.round(py / g) * g;
              const vis = deviceVisuals.get(editDragDev.id);
              if (vis) {
                const [wx, wz] = planToWorld(editDragDev.x, editDragDev.y);
                vis.node.position.x = wx;
                vis.node.position.z = wz;
                vis.worldPos.x = wx;
                vis.worldPos.z = wz;
              }
              renderEditOverlay();
              repaint();
              return;
            }
          }
        }
      }

      if (!placingDevice && !pointer) {
        if (!bubbleLayer.hidden) return;
        if (e.pointerType !== 'touch' && !hoverFrame) hoverFrame = requestAnimationFrame(() => {
          hoverFrame = 0;
          const hitFloor = raycastFloor(e);
          const picked = pickInteractive();
          const nextHoverRm = (!picked && hasActiveMap()) ? roomIdAtWorld(hitFloor) : null;
          if (nextHoverRm !== hoveredRoomId) {
            hoveredRoomId = nextHoverRm;
            syncRoomHighlights();
            repaint();
          }
          canvas.classList.toggle('is-interactive', !!picked);
          previewDevice(picked?.object.userData.deviceId);
        });
        return;
      }
      if (placingDevice && (!pointer || !pointer.dragged)) {
        const hitFloor = raycastFloor(e);
        if (hitFloor) {
          cursorGroup.visible = true;
          cursorGroup.position.set(hitFloor.x, 0.012, hitFloor.z);
          const err = devicePlacementError(hitFloor);
          ringMat.color.set(err ? '#b44738' : '#287869');
          el('bulbNotice').textContent = err || `点击房间地面摆放「${placingDevice.name}」（按 Esc 取消）`;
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
      if (spatialEditMode && editTool === 'wall' && editWallStart && editWallCur) {
        const a = [editWallStart.x, editWallStart.y];
        const b = [editWallCur.x, editWallCur.y];
        editWallStart = null;
        editWallCur = null;
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 20) {
          const nextWalls = [...(localPlan?.walls || []), { a, b, custom: true }];
          try {
            const res = await api.saveWalls(currentKey, nextWalls);
            applySnapshot(res.snapshot, false);
            syncEditToolbar();
            showToast('已添加墙体');
          } catch (err) { showToast(err.message, true); }
        }
        renderEditOverlay();
        return;
      }
      if (spatialEditMode && editDragDev) {
        const drag = editDragDev;
        editDragDev = null;
        if (drag.moved) {
          try {
            const res = await api.updateDevice(currentKey, drag.id, { x: drag.x, y: drag.y });
            applySnapshot(res.snapshot, false);
            showToast('已更新设备位置');
          } catch (err) { showToast(err.message, true); }
        }
        renderEditOverlay();
        return;
      }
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
          selection.active = res.item.id;
          applySnapshot(res.snapshot, false);
          showToast(`已摆放「${res.item.name}」`);
        } catch (ex) { showToast(ex.message, true); }
        return;
      }
      const picked = pickInteractive();
      if (picked?.object?.userData?.deviceId) {
        openMapDevice(picked.object.userData.deviceId);
        return;
      }

      if (!localPlan || placingDevice || focusPoint) return;
      const labels = roomLabelSprites.filter(entry => entry.sprite.visible);
      const labelHit = liveRay.intersectObjects(labels.map(entry => entry.sprite), false)[0];
      const label = labels.find(entry => entry.sprite === labelHit?.object);
      const [x, y] = hitFloor ? worldToPlan(hitFloor.x, hitFloor.z) : [];
      const room = label ? localPlan.rooms.find(r => r.id === label.roomId)
        : hitFloor && roomOfPlanItem({ x, y });
      if (room && !room.restricted) {
        lookAtRoom(room.id);
        if (window.innerWidth > 780) el('roomList').scrollIntoView({ block: 'nearest' });
      }
    });

    viewport.addEventListener('wheel', e => {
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
        if (e.defaultPrevented || document.querySelector('dialog[open]') || !el('slashMenu')?.hidden) return;
        if (spatialEditMode) {
          if (editWallStart) { editWallStart = null; editWallCur = null; renderEditOverlay(); return; }
          exitSpatialEdit();
          return;
        }
        closeMenu();
        closeMemberCard();
        closeAllHudPops();
        setMemberDockOpen(false);
        cancelDevicePlacement();
        unfocusBulb();
        clearWasdWalk();
        selectedRoom = null;
        zoom = 1;
        yaw3 = YAW;
        tilt3 = ANGLE;
        syncUI();
        move({ speed: 11 });
        return;
      }
      if (spatialEditMode && (e.key === 'Delete' || e.key === 'Backspace') && !isTypingTarget(document.activeElement)) {
        if (selectedWallIdx >= 0 && editDeleteWallBtn && !editDeleteWallBtn.hidden) {
          e.preventDefault();
          editDeleteWallBtn.click();
          return;
        }
        if (editSelectedId && el('editDeleteItem') && !editSelActionsEl?.hidden) {
          e.preventDefault();
          el('editDeleteItem').click();
          return;
        }
      }
      if (!WALK_KEYS.has(e.code)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || !hasActiveMap()) return;
      if (isTypingTarget(document.activeElement) || document.querySelector('dialog[open]')) return;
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
      const item = localPlan?.items.find(x => x.id === selection.active);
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
        track.style.setProperty('--ratio', `${ratio}`);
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
      track.style.setProperty('--ratio', `${ratio}`);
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

    const hudPopDefs = [
      { pop: 'timePop', dock: 'timeDock', triggers: ['timePillBtn'] },
      { pop: 'weatherPop', triggers: ['outdoorWeatherComp'] },
      { pop: 'indoorPop', triggers: ['indoorTempComp', 'indoorHumComp'] },
    ];
    function closeAllHudPops(exceptPopId = '') {
      for (const def of hudPopDefs) {
        if (def.pop === exceptPopId) continue;
        if (def.dock) {
          const d = el(def.dock);
          if (d) { d.classList.remove('is-open'); d.setAttribute('aria-hidden', 'true'); }
        } else {
          const p = el(def.pop);
          if (p) p.hidden = true;
        }
        for (const tid of def.triggers) el(tid)?.setAttribute('aria-expanded', 'false');
      }
    }
    function toggleHudPop(popId, triggerId) {
      if (popId === 'timePop' && snapshot?.role === 'guest') return;
      const def = hudPopDefs.find(x => x.pop === popId);
      const p = el(popId);
      if (!def || !p) return;
      const d = def.dock ? el(def.dock) : null;
      const opening = d ? !d.classList.contains('is-open') : p.hidden;
      closeAllHudPops(opening ? popId : '');
      if (opening) setMemberDockOpen(false);
      if (d) {
        d.classList.toggle('is-open', opening);
        d.setAttribute('aria-hidden', String(!opening));
      } else {
        p.hidden = !opening;
      }
      for (const tid of def.triggers) el(tid)?.setAttribute('aria-expanded', String(opening));
      if (opening && triggerId) el(triggerId)?.setAttribute('aria-expanded', 'true');
    }
    if (el('timePillBtn')) el('timePillBtn').onclick = e => { e.stopPropagation(); toggleHudPop('timePop', 'timePillBtn'); };
    if (el('outdoorWeatherComp')) el('outdoorWeatherComp').onclick = e => { e.stopPropagation(); toggleHudPop('weatherPop', 'outdoorWeatherComp'); };
    if (el('indoorTempComp')) el('indoorTempComp').onclick = e => { e.stopPropagation(); toggleHudPop('indoorPop', 'indoorTempComp'); };
    if (el('indoorHumComp')) el('indoorHumComp').onclick = e => { e.stopPropagation(); toggleHudPop('indoorPop', 'indoorHumComp'); };
    document.addEventListener('pointerdown', e => {
      if (!e.target.closest('.hud-pop-wrap, #timeDock')) closeAllHudPops();
    });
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
    if (el('guestExitTopBtn')) {
      el('guestExitTopBtn').onclick = async () => {
        try {
          const ok = await api.logoutTab('已退出访客模式，请选择身份');
          if (ok) location.reload();
        } catch (err) { showToast(err.message, true); }
      };
    }

    // Production RoomPlan Studio Overlay
    function openRoomPlanStudioOverlay() {
      if (document.getElementById('rbStudioOverlay')) return;
      const wrap = document.createElement('div');
      wrap.id = 'rbStudioOverlay';
      wrap.className = 'rb-studio-overlay';
      const frame = document.createElement('iframe');
      const curTh = document.documentElement.dataset.theme === 'night' ? 'night' : 'day';
      frame.src = `./room-builder.html?embed=studio&theme=${curTh}`;
      frame.setAttribute('aria-label', '空间建图工作台');
      frame.addEventListener('load', () => {
        if (localPlan?.custom_built && Array.isArray(localPlan.rooms) && localPlan.rooms.length) {
          try { frame.contentWindow?.postMessage({ type: 'rb-load', plan: localPlan }, location.origin); } catch {}
        }
      });
      wrap.appendChild(frame);
      document.body.appendChild(wrap);
      requestAnimationFrame(() => wrap.classList.add('is-open'));
      const onMsg = async ev => {
        if (ev.origin !== location.origin || !ev.data) return;
        if (ev.data.type === 'rb-save' && ev.data.planPayload) {
          try {
            const p = ev.data.planPayload;
            const cur = await api.get(currentKey);
            const wasCustom = Boolean(cur.plan?.custom_built);
            const ptInPoly = (x, y, poly) => {
              if (!Array.isArray(poly) || poly.length < 3) return false;
              let inside = false;
              for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
                const xi = poly[i][0], yi = poly[i][1];
                const xj = poly[j][0], yj = poly[j][1];
                const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-9) + xi);
                if (intersect) inside = !inside;
              }
              return inside;
            };
            const nextItems = !wasCustom
              ? []
              : (cur.plan?.items || [])
                  .filter(it => it && it.type !== 'scanned')
                  .map(it => {
                    if (ptInPoly(it.x, it.y, p.outline)) return it;
                    const oldRoom = (cur.plan?.rooms || []).find(r => ptInPoly(it.x, it.y, r.p));
                    const matchRoom = oldRoom
                      ? (p.rooms || []).find(r => r.id === oldRoom.id || r.name === oldRoom.name)
                      : null;
                    const fallbackTag = matchRoom?.tag || p.rooms?.[0]?.tag;
                    if (Array.isArray(fallbackTag) && fallbackTag.length >= 2) {
                      return { ...it, x: fallbackTag[0], y: fallbackTag[1] };
                    }
                    return it;
                  });
            const saved = await api.replacePlan(currentKey, {
              rev: cur.rev,
              replace: !wasCustom,
              force: true,
              plan: {
                ...p,
                key: currentKey,
                title: cur.home_title || cur.plan?.title || '我的家',
                items: nextItems,
              },
            });
            applySnapshot(saved, true);
            showToast('户型已保存');
          } catch (err) {
            showToast(err?.message || '户型保存失败', true);
          }
          return;
        }
        if (ev.data.type !== 'rb-close') return;
        window.removeEventListener('message', onMsg);
        wrap.classList.remove('is-open');
        setTimeout(() => wrap.remove(), 360);
      };
      window.addEventListener('message', onMsg);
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
          label: spatialEditMode ? '退出编辑户型' : '编辑户型',
          onPick: () => { if (spatialEditMode) exitSpatialEdit(); else enterSpatialEdit(); }
        });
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
        if (!memberDockOpen) closeAllHudPops();
        setMemberDockOpen(!memberDockOpen);
      };
    }

    function closeMemberCard() {
      if (activeMemberCard) {
        const stale = activeMemberCard;
        activeMemberCard = null;
        stale.classList.add('is-leaving');
        stale.style.pointerEvents = 'none';
        setTimeout(() => stale.remove(), 140);
      }
    }

    function openMemberCard(memberId, anchorEl) {
      closeMenu();
      const mb = (snapshot?.members || []).find(m => String(m.id) === String(memberId));
      if (!mb) return;
      const alreadyOpen = activeMemberCard?.dataset.memberId === String(memberId);
      closeMemberCard();
      if (alreadyOpen) return;
      const entry = residentActors.get(String(memberId));
      const roomLbl = entry?.roomId ? labelForRoomId(entry.roomId) : '未定位';
      const isActive = String(snapshot?.active_member_id ?? '') === String(memberId);
      const card = document.createElement('div');
      card.className = 'glass-popover-menu member-map-card';
      card.dataset.memberId = String(memberId);
      card.innerHTML = `
        <div class="mmc-head">
          <div class="mmc-av">${avatarMarkup(mb)}</div>
          <div class="mmc-meta">
            <strong>${esc(mb.name)}</strong>
            <span>${esc(roomLbl)} ${esc(memberStatusText(mb))}</span>
          </div>
        </div>
        <div class="popover-sep"></div>
        ${isActive ? '' : `<button type="button" class="popover-item" data-mmc-act="switch"><span>切换为当前视角</span></button>`}
        <button type="button" class="popover-item" data-mmc-act="${mb.sleeping ? 'wake' : 'sleep'}"><span>${mb.sleeping ? '设为起床清醒' : '回卧室睡眠'}</span></button>
        <button type="button" class="popover-item" data-mmc-act="${mb.presence === 'away' ? 'arrive' : 'leave'}"><span>${mb.presence === 'away' ? '模拟回到家' : '模拟外出离家'}</span></button>
        <p class="mmc-hint">按住头像可拖到任意房间</p>`;
      document.body.append(card);
      activeMemberCard = card;

      const r = anchorEl.getBoundingClientRect();
      const m = card.getBoundingClientRect();
      const left = Math.max(12, Math.min(r.right + 10 + m.width <= window.innerWidth - 12 ? r.right + 10 : r.left - m.width - 10, window.innerWidth - m.width - 12));
      const top = Math.max(12, Math.min(r.top - 8, window.innerHeight - m.height - 12));
      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${Math.round(top)}px`;

      card.onclick = async e => {
        const actBtn = e.target.closest('[data-mmc-act]');
        if (!actBtn) return;
        const act = actBtn.dataset.mmcAct;
        closeMemberCard();
        try {
          if (act === 'switch') {
            const res = await api.setActiveMember(currentKey, memberId);
            const rb = el('replyBubble');
            if (rb) { rb.hidden = true; rb.innerHTML = ''; }
            applySnapshot(res.snapshot, false);
          } else {
            const res = await api.memberEvent(currentKey, memberId, act);
            applySnapshot(res.snapshot, false);
            if (res.explanation) showToast(res.explanation);
          }
          repaint();
        } catch (err) { showToast(err.message || '操作失败', true); }
      };
    }

    document.addEventListener('pointerdown', e => {
      if (activeMemberCard && !activeMemberCard.contains(e.target) && !e.target.closest('[data-pick-member], [data-map-member]')) {
        closeMemberCard();
      }
    });

    function setupMemberDragAndClick(container, selector, idAttr) {
      container.addEventListener('pointerdown', e => {
        if (e.button !== 0 || !e.isPrimary) return;
        const targetEl = e.target.closest(selector);
        if (!targetEl) return;
        const memberId = targetEl.dataset[idAttr];
        const isGuest = snapshot?.role === 'guest';
        const mb = isGuest
          ? (String(memberId) === GUEST_ACTOR_ID ? getGuestActorDesc() : null)
          : (snapshot?.members || []).find(m => String(m.id) === String(memberId));
        if (!mb) return;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX, startY = e.clientY;
        let dragging = false, ghost = null, lastTargetRid = null, lastHit = null;

        const onMove = mv => {
          if (!dragging && Math.hypot(mv.clientX - startX, mv.clientY - startY) < 6) return;
          if (!dragging) {
            dragging = true;
            closeMemberCard();
            document.body.classList.add('is-member-dragging');
            targetEl.classList.add('is-dragging');
            ghost = document.createElement('div');
            ghost.className = 'map-drag-ghost';
            ghost.innerHTML = `<span class="ghost-av">${avatarMarkup(mb)}</span><span class="ghost-lbl">拖到目标房间</span>`;
            document.body.append(ghost);
          }
          ghost.style.left = `${mv.clientX}px`;
          ghost.style.top = `${mv.clientY}px`;
          let targetRid = null;
          lastHit = null;
          if (!bubbleLayer.hidden) {
            const under = document.elementFromPoint(mv.clientX, mv.clientY)?.closest?.('.plan-bubble');
            if (under?.dataset.roomBubble) targetRid = under.dataset.roomBubble;
          }
          if (!targetRid) {
            lastHit = raycastFloor(mv);
            targetRid = roomIdAtWorld(lastHit);
          }
          if (targetRid !== lastTargetRid) {
            lastTargetRid = targetRid;
            dragTargetRoomId = targetRid;
            bubbleLayer.querySelectorAll('.plan-bubble.is-drop-target').forEach(b => b.classList.remove('is-drop-target'));
            const w = ensureWalker();
            const srcEntry = residentActors.get(String(memberId));
            if (targetRid && isGuestRoomAllowed(targetRid)) {
              bubbleLayer.querySelector(`.plan-bubble[data-room-bubble="${CSS.escape(targetRid)}"]`)?.classList.add('is-drop-target');
              ghost.classList.add('is-valid');
              ghost.querySelector('.ghost-lbl').textContent = `移动到「${labelForRoomId(targetRid)}」`;
              if (w && srcEntry) {
                const slotIdx = [...residentActors.values()].filter(e => e !== srcEntry && e.visible && e.roomId === targetRid).length;
                const spot = (lastHit && w.isWalkable(lastHit.x, lastHit.z)) ? lastHit : w.roomSpot(targetRid, slotIdx);
                const pts = (spot && w.pointPath(srcEntry.position, spot)) || w.roomPath(srcEntry.position, targetRid);
                dragPreviewPath = pts && pts.length >= 2 ? { points: pts, targetPoint: pts[pts.length - 1] } : null;
              }
            } else if (targetRid) {
              ghost.classList.remove('is-valid');
              ghost.querySelector('.ghost-lbl').textContent = '受限区域需先申请';
              dragPreviewPath = null;
            } else {
              ghost.classList.remove('is-valid');
              ghost.querySelector('.ghost-lbl').textContent = '拖到目标房间';
              dragPreviewPath = null;
            }
            syncRoomHighlights();
            repaint();
          }
        };

        const finish = up => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', finish);
          window.removeEventListener('pointercancel', finish);
          if (!dragging) {
            if (!isGuest) openMemberCard(memberId, targetEl);
            return;
          }
          document.body.classList.remove('is-member-dragging');
          targetEl.classList.remove('is-dragging');
          ghost?.remove();
          bubbleLayer.querySelectorAll('.plan-bubble.is-drop-target').forEach(b => b.classList.remove('is-drop-target'));
          const destRid = lastTargetRid;
          dragTargetRoomId = null;
          dragPreviewPath = null;
          syncRoomHighlights();
          repaint();
          if (up.type === 'pointerup' && destRid && isGuestRoomAllowed(destRid)) {
            walkMemberToTarget(memberId, destRid, lastHit, { silentOcc: isGuest });
            showToast(`${mb.name} → ${labelForRoomId(destRid)}`);
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', finish);
      });
    }

    setupMemberDragAndClick(portraits, '.map-pin[data-pick-member]', 'pickMember');
    setupMemberDragAndClick(bubbleLayer, '.bubble-member-btn[data-map-member]', 'mapMember');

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
            repaint();
          }
        } catch (err) { showToast(err.message || '切换失败', true); }
      };
    }

    el('roomList').addEventListener('pointerover', e => {
      const b = e.target.closest('[data-room]');
      const rid = b?.dataset.room;
      const next = (rid && rid !== '__all__') ? rid : null;
      if (next !== hoveredRoomId) { hoveredRoomId = next; syncRoomHighlights(); repaint(); }
    });
    el('roomList').addEventListener('pointerleave', () => {
      if (hoveredRoomId) { hoveredRoomId = null; syncRoomHighlights(); repaint(); }
    });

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
    };

    el('roomLinks').onclick = e => {
      const b = e.target.closest('[data-portal-to]');
      if (!b) return;
      const targetId = b.dataset.portalTo;
      const door = scanRooms.get(selectedRoom)?.neighbors.get(targetId);
      lookAtRoom(targetId, door);
    };

    let expandRepaintTimer = 0;
    el('deviceChips').addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const tile = e.target.closest('.acc-tile');
      if (!tile || e.target.closest('button, input, select')) return;
      e.preventDefault();
      tile.click();
    });
    function toggleSingleDevice(it) {
      if (!it) return;
      const caps = types[it.type]?.caps || {};
      if ('power' in caps) sendCmd(it.id, 'power', !it.power);
      else if ('locked' in caps) sendCmd(it.id, 'locked', !it.locked);
      else if ('position' in caps) sendCmd(it.id, 'position', Number(it.position ?? 0) > 5 ? 0 : 100);
    }

    function setCategoryPower(key, turnOn) {
      const smarts = (localPlan?.items || []).filter(it => Object.keys(types[it.type]?.caps || {}).length > 0);
      const cat = groupDevicesByCategory(smarts).find(c => c.key === key);
      if (!cat) return;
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

    el('deviceChips').onclick = e => {
      if (e.target.closest('#deviceControls')) return;
      const toggleBtn = e.target.closest('[data-tile-toggle]');
      if (toggleBtn) {
        e.stopPropagation();
        const did = toggleBtn.dataset.tileToggle;
        selection.active = did;
        toggleSingleDevice(localPlan?.items.find(x => x.id === did));
        return;
      }
      const catToggleBtn = e.target.closest('[data-cat-toggle]');
      if (catToggleBtn) {
        e.stopPropagation();
        const key = catToggleBtn.dataset.catToggle;
        const smarts = (localPlan?.items || []).filter(it => Object.keys(types[it.type]?.caps || {}).length > 0);
        const cat = groupDevicesByCategory(smarts).find(c => c.key === key);
        if (cat) setCategoryPower(key, cat.onCount === 0);
        return;
      }
      const catTile = e.target.closest('[data-cat]');
      if (catTile) {
        const key = catTile.dataset.cat;
        selection.category = (selection.category === key) ? null : key;
        renderDevices(true);
        clearTimeout(expandRepaintTimer);
        expandRepaintTimer = setTimeout(repaint, reduced.matches ? 0 : 270);
        return;
      }
      const tile = e.target.closest('[data-dev]');
      if (!tile) return;
      const did = tile.dataset.dev;
      selection.device = (selection.device === did) ? null : did;
      selection.active = selection.device || did;
      unfocusBulb();
      renderDevices(true);
      clearTimeout(expandRepaintTimer);
      expandRepaintTimer = setTimeout(repaint, reduced.matches ? 0 : 270);
    };

    ctrlHost.onclick = async e => {
      const catBatchBtn = e.target.closest('[data-cat-batch]');
      if (catBatchBtn) {
        const [key, dir] = catBatchBtn.dataset.catBatch.split(':');
        setCategoryPower(key, dir === 'on');
        return;
      }

      const catDevToggle = e.target.closest('[data-cat-dev-toggle]');
      if (catDevToggle) {
        e.stopPropagation();
        toggleSingleDevice(localPlan?.items.find(x => x.id === catDevToggle.dataset.catDevToggle));
        return;
      }

      const catDevRow = e.target.closest('[data-cat-dev-open]') || e.target.closest('.cat-dev-row[data-cat-dev]');
      if (catDevRow) {
        const did = catDevRow.dataset.catDevOpen || catDevRow.dataset.catDev;
        const it = localPlan?.items.find(x => x.id === did);
        if (it) {
          selection.device = (selection.device === did) ? null : did;
          selection.active = did;
          unfocusBulb();
          renderDevices(false);
          repaint();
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

      const item = localPlan?.items.find(x => x.id === selection.active);
      if (!item) return;

      const reqAcBtn = e.target.closest('[data-guest-req-ac]');
      if (reqAcBtn) {
        const devId = reqAcBtn.dataset.guestReqAc;
        const acIt = localPlan?.items.find(x => x.id === devId);
        const val = Number(guestDraftTargets[devId]);
        if (!acIt || !Number.isFinite(val)) return;
        reqAcBtn.disabled = true;
        try {
          const res = await api.requestGuestAction(currentKey, {
            summary: `将${acIt.name}临时调至 ${val}°C`,
            actions: [
              { deviceId: acIt.id, capability: 'power', value: true },
              { deviceId: acIt.id, capability: 'target', value: val },
            ],
          });
          delete guestDraftTargets[devId];
          applySnapshot(res.snapshot, false);
          api.notifySync?.();
          showToast('已发送调温申请，等待主人确认');
        } catch (err) {
          showToast(err.message, true);
        } finally {
          reqAcBtn.disabled = false;
        }
        return;
      }

      const stepBtn = e.target.closest('[data-step-cap]');
      if (stepBtn) {
        const ck = stepBtn.dataset.stepCap;
        const isGuestAc = snapshot?.role === 'guest' && ck === 'target' && Array.isArray(snapshot?.guest_pass?.temp_bounds);
        const baseVal = isGuestAc && guestDraftTargets[item.id] != null
          ? Number(guestDraftTargets[item.id])
          : Number(item[ck] ?? 26);
        const nextVal = Math.max(16, Math.min(30, baseVal + Number(stepBtn.dataset.stepDelta)));
        if (isGuestAc) {
          const [minT, maxT] = snapshot.guest_pass.temp_bounds.map(Number);
          if (nextVal < minT || nextVal > maxT) {
            guestDraftTargets[item.id] = nextVal;
            renderDevices(false);
            return;
          }
          delete guestDraftTargets[item.id];
        }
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
        closeupBulbId = item.id;
        focusPoint = vis.worldPos.clone().add(new T.Vector3(0, -0.053, 0));
        renderDevices();
        snapDetail();
      }
      if (e.target.closest('[data-remove]')) {
        try {
          unfocusBulb();
          const next = await api.remove(currentKey, item.id, false);
          selection.active = null;
          applySnapshot(next, false);
        } catch (err) {
          if (err.status === 409 && confirm(`${err.message}\n\n确认移除吗？`)) {
            const next = await api.remove(currentKey, item.id, true);
            selection.active = null;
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
      const prevCurVis = cursorGroup.visible;
      const prevPassVis = passage.visible;
      const prevLabelsVis = roomLabelsGroup.visible;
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

      try {
        // Configure authentic enclosed indoor room lighting
        scanHome.visible = isScanMode();
        customHome.visible = !isScanMode();
        base.visible = true;
        cursorGroup.visible = false;
        passage.visible = false;
        roomLabelsGroup.visible = false;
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

        renderer.setPixelRatio(1);
        renderer.setSize(560, 350, false);
        renderer.render(scene, indoorCam);
        snapCtx.drawImage(canvas, 0, 0, 560, 350);
      } finally {
        indoorCeiling.visible = false;
        indoorBounceLight.visible = false;
        sky.intensity = prevSky;
        sun.intensity = prevSun;
        scanHome.visible = prevScanVis;
        customHome.visible = prevCustVis;
        base.visible = prevBaseVis;
        cursorGroup.visible = prevCurVis;
        passage.visible = prevPassVis;
        roomLabelsGroup.visible = prevLabelsVis;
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
      }

      const dataUrl = snapCanvas.toDataURL('image/jpeg', 0.86);
      const out = { dataUrl, room: rid, label: camItem?.name || `${rLabel}镜头`, deviceId: camItem?.id || null, isUpload: false };
      if (camItem) {
        camLiveFeedMap.set(camItem.id, dataUrl);
        camLiveSigMap.set(camItem.id, `${camItem.power}|${camItem.mode}|${panOverride ?? camItem.pan ?? 0}`);
        const imgEl = el('camDevFeedImg');
        if (imgEl && selection.active === camItem.id) imgEl.src = dataUrl;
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

    const { renderSiriThinking, renderSiriCard } = createAssistantCards({
      el, esc, selection, roomOfPlanItem, renderDevices, repaint, itemOrb,
      api, applySnapshot, showToast, submitUtterance,
      openManage: (tab, id = null) => manageStudio?.openStudio?.(tab, id),
      getState: () => ({ localPlan, snapshot, currentKey })
    });

    const SLASH_COMMANDS = [
      { cmd: '/llm', desc: '强制 LLM 推理', arg: '<指令>', instant: false, guest: true },
      { cmd: '/old', desc: '强制本地规则匹配', arg: '<指令>', instant: false, guest: true },
      { cmd: '/scene', desc: '快速切换场景', arg: '[场景名]', instant: true, guest: false },
      { cmd: '/status', desc: '全屋状态速览', arg: '', instant: true, guest: false },
      { cmd: '/energy', desc: '实时功耗与今日用电', arg: '', instant: true, guest: false },
      { cmd: '/inspect', desc: '全屋忘关巡检', arg: '', instant: true, guest: false },
      { cmd: '/undo', desc: '撤回最近一次操作', arg: '', instant: true, guest: false },
      { cmd: '/model', desc: '打开 AI 模型配置', arg: '', instant: true, guest: false },
      { cmd: '/clear', desc: '清空当前对话', arg: '', instant: true, guest: true },
    ];
    const visibleSlashCommands = () => {
      const canManage = Boolean(snapshot?.permissions?.canEditLayout);
      return SLASH_COMMANDS.filter(c => canManage || c.guest);
    };
    let slashIdx = 0;
    let slashFiltered = [];
    let activeRouterMode = null; // null | 'force_llm' | 'force_offline'
    const CHIP_CLOSE_SVG = '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>';

    function defaultAskPlaceholder(activeMember = null) {
      const isGuest = snapshot?.role === 'guest';
      if (isGuest) return '可控制已开放区域的设备';
      const member = activeMember || (snapshot?.members || []).find(mb => mb.id === snapshot?.active_member_id) || snapshot?.members?.[0] || null;
      const h = getEffectiveHour();
      const greet = (h >= 5 && h < 11) ? '早上好'
        : (h >= 11 && h < 14) ? '中午好'
        : (h >= 14 && h < 18) ? '下午好'
        : '晚上好';
      return member?.name ? `${member.name}，${greet}！` : `${greet}！`;
    }

    function setAskRouterMode(mode) {
      activeRouterMode = mode || null;
      const chip = el('askModeChip');
      const form = el('butlerForm');
      const inp = el('butlerInput');
      if (form) form.classList.toggle('has-mode', Boolean(activeRouterMode));
      if (!chip) return;
      if (activeRouterMode === 'force_llm') {
        chip.innerHTML = `<span>LLM</span>${CHIP_CLOSE_SVG}`;
        chip.className = 'ask-mode-chip is-llm';
        chip.setAttribute('aria-label', '取消强制 LLM 模式');
        chip.hidden = false;
        if (inp) inp.placeholder = '输入指令，强制走 LLM 推理';
      } else if (activeRouterMode === 'force_offline') {
        chip.innerHTML = `<span>本地</span>${CHIP_CLOSE_SVG}`;
        chip.className = 'ask-mode-chip is-old';
        chip.setAttribute('aria-label', '取消强制本地规则模式');
        chip.hidden = false;
        if (inp) inp.placeholder = '输入指令，强制走本地规则';
      } else {
        chip.hidden = true;
        chip.innerHTML = '';
        if (inp) inp.placeholder = defaultAskPlaceholder();
      }
    }

    if (el('askModeChip')) {
      el('askModeChip').onclick = () => {
        setAskRouterMode(null);
        el('butlerInput')?.focus();
      };
    }

    function hideSlashMenu() {
      const menu = el('slashMenu');
      if (menu) menu.hidden = true;
      slashFiltered = [];
    }

    function renderSlashMenu(raw) {
      const menu = el('slashMenu');
      if (!menu) return;
      if (!raw.startsWith('/') || raw.includes(' ')) {
        hideSlashMenu();
        return;
      }
      const q = raw.toLowerCase();
      slashFiltered = visibleSlashCommands().filter(c => c.cmd.startsWith(q) || c.desc.includes(q.slice(1)));
      if (!slashFiltered.length) {
        hideSlashMenu();
        return;
      }
      slashIdx = Math.max(0, Math.min(slashIdx, slashFiltered.length - 1));
      menu.innerHTML = slashFiltered.map((c, i) => `
        <button type="button" class="slash-item ${i === slashIdx ? 'is-active' : ''}" role="option" aria-selected="${i === slashIdx}" data-slash-cmd="${esc(c.cmd)}">
          <span class="slash-cmd">${esc(c.cmd)}${c.arg ? ` <em>${esc(c.arg)}</em>` : ''}</span>
          <span class="slash-desc">${esc(c.desc)}</span>
        </button>`).join('');
      menu.hidden = false;
      menu.querySelectorAll('[data-slash-cmd]').forEach(btn => {
        btn.onmousedown = ev => {
          ev.preventDefault();
          pickSlashCommand(btn.dataset.slashCmd);
        };
      });
    }

    function pickSlashCommand(cmdName) {
      const spec = SLASH_COMMANDS.find(c => c.cmd === cmdName);
      const inp = el('butlerInput');
      if (!spec || !inp) return;
      hideSlashMenu();
      if (spec.cmd === '/llm') {
        setAskRouterMode('force_llm');
        inp.value = '';
        inp.focus();
      } else if (spec.cmd === '/old') {
        setAskRouterMode('force_offline');
        inp.value = '';
        inp.focus();
      } else if (!spec.instant) {
        inp.value = spec.cmd + ' ';
        inp.focus();
      } else {
        inp.value = '';
        setAskRouterMode(null);
        submitUtterance(spec.cmd);
      }
    }

    async function runSlashUtility(cmd, rest) {
      const quote = rest ? `${cmd} ${rest}` : cmd;
      const isGuest = snapshot?.role === 'guest';
      if (isGuest && ['/model', '/undo', '/energy', '/inspect', '/scene'].includes(cmd)) {
        showToast('访客模式不可使用此命令', true);
        return true;
      }
      if (cmd === '/clear') {
        const box = el('replyBubble');
        if (box) box.hidden = true;
        return true;
      }
      if (cmd === '/model') {
        if (!snapshot?.permissions?.canEditLayout) {
          showToast('访客模式不可配置 AI 模型', true);
        } else {
          manageStudio?.open('llm');
        }
        return true;
      }
      if (cmd === '/undo') {
        const top = snapshot?.undo_stack?.[0];
        if (!top) {
          renderSiriCard(quote, { reply: '暂无可撤回的操作。', cards: [] });
          return true;
        }
        try {
          const res = await api.undoChange(currentKey, top.id);
          applySnapshot(res.snapshot, false);
          renderSiriCard(quote, { reply: res.restored || '已撤回最近操作。', cards: [] });
        } catch (err) {
          renderSiriCard(quote, { reply: err.message, cards: [] });
        }
        return true;
      }
      if (cmd === '/status') {
        const items = (localPlan?.items || []).filter(i => {
          const spec = types[i.type];
          return Object.keys(spec?.caps || {}).length > 0 || Boolean(spec?.readonly) || i.type === 'sensor';
        });
        const onCnt = items.filter(i => {
          const spec = types[i.type];
          if (spec?.readonly || i.type === 'sensor') return false;
          return Boolean(i.power ?? (i.position != null ? i.position > 0 : i.running));
        }).length;
        const offCnt = items.filter(i => i.sim_fault === 'offline' || i.sim_fault === 'timeout').length;
        const clim = snapshot?.climate || {};
        const modeMap = { normal: '在家', away: '离家', sleep: '睡眠', arriving: '归途中' };
        const actNames = Object.values(snapshot?.active_activities || {}).map(a => a.name).filter(Boolean);
        renderSiriCard(quote, {
          reply: `当前**${modeMap[snapshot?.mode] || snapshot?.mode || '在家'}**，${onCnt} 台运行中` +
            (offCnt ? `，**${offCnt} 台离线**` : '') +
            (actNames.length ? ` · 活动：${actNames.join('、')}` : '') + '。',
          cards: [],
          ui_widgets: [{
            kind: 'metrics',
            title: '全屋状态',
            items: [
              { label: '室温', value: `${clim.indoor ?? '—'}°C` },
              { label: '湿度', value: `${clim.humidity ?? '—'}%` },
              { label: '照度', value: `${clim.lux ?? '—'} lx` },
              { label: '在线/离线', value: `${items.length - offCnt} / ${offCnt}` },
            ],
          }],
        });
        return true;
      }
      if (cmd === '/energy') {
        renderSiriThinking(quote);
        try {
          const res = await api.getEnergyConfig(currentKey);
          const t = res.total || {};
          const cfg = res.config || {};
          const alerts = res.alerts || [];
          renderSiriCard(quote, {
            reply: alerts.length
              ? `当前 **${Math.round(t.watts || 0)} W**，今日 **${(t.kwh || 0).toFixed(2)} kWh**，${alerts.length} 项超限或异常提醒。`
              : `当前 **${Math.round(t.watts || 0)} W**，今日 **${(t.kwh || 0).toFixed(2)} kWh**，运行在上限内。`,
            cards: [],
            ui_widgets: [
              {
                kind: 'energy_card',
                watts: Math.round(t.watts || 0),
                threshold: Math.round(cfg.threshold || 2500),
                kwh: Number((t.kwh || 0).toFixed(2)),
                daily_budget: Number(cfg.daily_budget || 15),
                over_threshold: Boolean(t.over_threshold),
                over_budget: Boolean(t.over_budget),
                alerts: alerts.slice(0, 3),
                top_devices: [],
              },
              {
                kind: 'actions',
                items: [
                  { label: '巡检忘关设备', prompt: '/inspect' },
                  { label: '分析省电建议', prompt: '/llm 分析当前用电并给出节能建议' },
                ],
              },
            ],
          });
        } catch (err) {
          renderSiriCard(quote, { reply: err.message, cards: [] });
        }
        return true;
      }
      if (cmd === '/inspect') {
        renderSiriThinking(quote);
        try {
          const res = await api.runInspection(currentKey);
          applySnapshot(res.snapshot, false);
          const al = res.alert;
          renderSiriCard(quote, {
            reply: al?.summary || '全屋巡检完毕，暂未发现忘关或空转设备。',
            cards: [],
            inspection_alert: al || null,
          });
        } catch (err) {
          renderSiriCard(quote, { reply: err.message, cards: [] });
        }
        return true;
      }
      if (cmd === '/scene') {
        const scenes = snapshot?.scenes || {};
        const entries = Object.entries(scenes);
        if (!rest) {
          renderSiriCard(quote, {
            reply: '选择要切换的场景：',
            cards: [],
            ui_widgets: [{
              kind: 'actions',
              items: entries.map(([sid, sc]) => ({ label: sc.name || sid, prompt: `/scene ${sc.name || sid}` })),
            }],
          });
          return true;
        }
        const hit = entries.find(([sid, sc]) => sid === rest || (sc.name || '').includes(rest));
        if (!hit) {
          renderSiriCard(quote, { reply: `未找到场景「${rest}」。`, cards: [] });
          return true;
        }
        try {
          const res = await api.scene(currentKey, hit[0], { active_room: selectedRoom || activeResidentRoom() });
          applySnapshot(res.snapshot || res, false);
          renderSiriCard(quote, { reply: res.explanation || `已切换至「${hit[1].name || hit[0]}」。`, cards: [] });
        } catch (err) {
          renderSiriCard(quote, { reply: err.message, cards: [] });
        }
        return true;
      }
      return false;
    }

    async function submitUtterance(rawText) {
      const isGuest = snapshot?.role === 'guest';
      if (isGuest && snapshot?.guest_pass?.allow_voice === false) return;
      let text = (rawText || '').trim();
      let routerMode = activeRouterMode || 'auto';
      if (isGuest && !['auto', 'force_llm', 'force_offline'].includes(routerMode)) {
        routerMode = 'auto';
      }
      if (!text && !camAttachment) {
        if (routerMode !== 'auto') showToast('请输入要发送的指令', true);
        return;
      }
      hideSlashMenu();

      let displayQuote = text;
      const slashMatch = text.match(/^(\/[a-z]+)\b\s*(.*)$/i);
      if (slashMatch) {
        const cmd = slashMatch[1].toLowerCase();
        const rest = slashMatch[2].trim();
        if (isGuest && !['/llm', '/old', '/clear'].includes(cmd)) {
          showToast('访客模式不可使用此命令', true);
          return;
        }
        if (await runSlashUtility(cmd, rest)) {
          el('butlerInput').value = '';
          setAskRouterMode(null);
          return;
        }
        if (cmd === '/llm') {
          if (!rest && !camAttachment) {
            setAskRouterMode('force_llm');
            el('butlerInput').value = '';
            return;
          }
          routerMode = 'force_llm';
          text = rest;
          displayQuote = rest;
        } else if (cmd === '/old') {
          if (!rest && !camAttachment) {
            setAskRouterMode('force_offline');
            el('butlerInput').value = '';
            return;
          }
          routerMode = 'force_offline';
          text = rest;
          displayQuote = rest;
        }
      }

      // Auto-capture indoor room camera when user asks to visually inspect a room!
      const wantsVisual = !isGuest
        && ['看看', '看一眼', '你看', '画面', '镜头', '摄像头', '监控', '光线怎么样'].some(w => text.includes(w))
        && !['哪个房间', '哪间房', '哪盏灯', '最冷', '最热', '最亮', '最暗'].some(w => text.includes(w));
      let snapCam = isGuest ? null : camAttachment;
      if (!snapCam && wantsVisual) {
        const mentionedRoom = inferRoomFromUtterance(text);
        const curCam = localPlan?.items.find(x => x.id === selection.active && x.type === 'camera' && x.power && x.mode !== '隐私遮蔽');
        if (curCam && !mentionedRoom) {
          snapCam = captureCameraDeviceFeed(curCam);
        } else {
          snapCam = captureCameraDeviceFeed(mentionedRoom || selectedRoom || activeResidentRoom() || 'living');
        }
      }
      camAttachment = null;

      displayQuote = displayQuote || `${snapCam?.label || '室内摄像头'}画面分析`;
      el('butlerInput').value = '';
      setAskRouterMode(null);
      renderSiriThinking(displayQuote);
      try {
        const res = await api.butlerChat(currentKey, {
          text: text || '看看这个房间光线怎么样',
          camera_frame: snapCam?.dataUrl || null,
          camera_room: snapCam?.room || selectedRoom || null,
          active_room: selectedRoom || activeResidentRoom() || null,
          active_member_id: snapshot?.active_member_id || null,
          router_mode: routerMode
        });
        applySnapshot(res.snapshot, false);
        renderSiriCard(displayQuote, res);
      } catch (err) {
        renderSiriCard(displayQuote, { reply: err.message, cards: [] });
      }
    }

    if (el('camUploadInput')) {
      el('camUploadInput').onchange = e => {
        if (snapshot?.role === 'guest') { e.target.value = ''; return; }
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

    const butlerInputEl = el('butlerInput');
    if (butlerInputEl) {
      butlerInputEl.addEventListener('input', () => {
        const v = butlerInputEl.value;
        if (!activeRouterMode) {
          const m = v.match(/^\/(llm|old)\s+(.*)$/i);
          if (m) {
            setAskRouterMode(m[1].toLowerCase() === 'llm' ? 'force_llm' : 'force_offline');
            butlerInputEl.value = m[2];
            hideSlashMenu();
            return;
          }
        }
        slashIdx = 0;
        if (activeRouterMode && v.startsWith('/')) {
          const q = v.toLowerCase();
          if (q.startsWith('/llm') || q.startsWith('/old')) {
            hideSlashMenu();
            return;
          }
        }
        renderSlashMenu(v);
      });
      butlerInputEl.addEventListener('keydown', e => {
        if (
          e.key === 'Backspace' &&
          activeRouterMode &&
          butlerInputEl.selectionStart === 0 &&
          butlerInputEl.selectionEnd === 0
        ) {
          e.preventDefault();
          setAskRouterMode(null);
          return;
        }
        const menu = el('slashMenu');
        if (!menu || menu.hidden || !slashFiltered.length) return;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          slashIdx = (slashIdx + 1) % slashFiltered.length;
          renderSlashMenu(butlerInputEl.value);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          slashIdx = (slashIdx - 1 + slashFiltered.length) % slashFiltered.length;
          renderSlashMenu(butlerInputEl.value);
        } else if (e.key === 'Tab') {
          e.preventDefault();
          const chosen = slashFiltered[slashIdx];
          if (chosen) {
            if (chosen.cmd === '/llm' || chosen.cmd === '/old') {
              pickSlashCommand(chosen.cmd);
            } else {
              butlerInputEl.value = chosen.instant ? chosen.cmd : chosen.cmd + ' ';
              hideSlashMenu();
            }
          }
        } else if (e.key === 'Enter' && !butlerInputEl.value.includes(' ')) {
          const chosen = slashFiltered[slashIdx];
          if (chosen) {
            e.preventDefault();
            pickSlashCommand(chosen.cmd);
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          hideSlashMenu();
        }
      });
      butlerInputEl.addEventListener('blur', () => setTimeout(hideSlashMenu, 140));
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
      try {
        const savedHome = localStorage.getItem('smart_home_name');
        const hTitle = el('homeTitleText');
        if (savedHome && hTitle && currentKey === 'house') hTitle.textContent = savedHome;
      } catch {}
      if (initial.role !== 'guest' && initial.climate?.sim_hour == null && !initial.climate?.weather_live) api.syncWeather(currentKey).then(r => { if (r?.snapshot) applySnapshot(r.snapshot, false); }).catch(() => {});
      setInterval(() => {
        if (!document.hidden && snapshot?.climate?.sim_hour == null && localScrubHour === null) {
          syncTimeOfDayAtmosphere();
          sync3DStatesFromPlan();
          repaint();
        }
      }, 30000);

      // Pre-warm navmesh walker & residents during browser idle time
      const idleInit = window.requestIdleCallback || (fn => setTimeout(fn, 250));
      idleInit(() => {
        if (!walker && hasActiveMap()) { syncResidentActors(); syncVacuumActors(); repaint(); }
      });

      observeHome({
        api, current: () => snapshot,
        paused: () => busyDevices.size || placingDevice || sliderDrag,
        accept: (next, catalog) => {
          if (catalog) types = catalog;
          applySnapshot(next);
        }
      });
    }).catch(err => showToast(err.message, true));

  } catch (error) {
    console.warn('Spatial preview error:', error);
    el('fallback').hidden = false;
    el('renderError').hidden = false;
  }
})();
