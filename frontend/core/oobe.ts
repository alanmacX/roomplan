import type { ProfilesPayload } from './profileGate.ts';

export interface OobeOptions {
  planKey?: string;
  fetchProfiles: () => Promise<ProfilesPayload>;
  loginMember: (memberId: string) => Promise<any>;
  getPlan?: () => Promise<any>;
  replacePlan?: (body: any) => Promise<any>;
  saveMember: (body: any) => Promise<any>;
  saveHomeName?: (name: string) => Promise<any>;
  addDevice: (body: any) => Promise<any>;
  getLlmConfig: () => Promise<any>;
  saveLlmConfig: (body: any) => Promise<any>;
  listLlmModels: (body: any) => Promise<any>;
  onHomeName?: (name: string) => void;
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const HOME_MARK_SVG = `<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-6h6v6"/></svg>`;

const STARTER_DEVICES = [
  {
    type: 'lamp',
    label: '吸顶灯',
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2v.3h6v-.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2z"/></svg>`,
  },
  {
    type: 'ac',
    label: '变频空调',
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="9" rx="2"/><path d="M6 9h12"/><path d="M8 17c0 1.5-1 2.5-1 3.5"/><path d="M12 17v4"/><path d="M16 17c0 1.5 1 2.5 1 3.5"/></svg>`,
  },
  {
    type: 'curtain',
    label: '电动窗帘',
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h18"/><path d="M5 4v16c2 0 4-2 4-6V4"/><path d="M19 4v16c-2 0-4-2-4-6V4"/><path d="M3 20h18"/></svg>`,
  },
  {
    type: 'floor_heat',
    label: '智能地暖',
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 15c0-2 2-2 2-4s-2-2-2-4"/><path d="M12 15c0-2 2-2 2-4s-2-2-2-4"/><path d="M17 15c0-2 2-2 2-4s-2-2-2-4"/><path d="M4 19h16"/></svg>`,
  },
  {
    type: 'purifier',
    label: '空气净化器',
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="3" width="12" height="18" rx="3"/><circle cx="12" cy="10" r="3"/><path d="M9 17h6"/></svg>`,
  },
  {
    type: 'outlet',
    label: '智能插座',
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9.5 9.5v2"/><path d="M14.5 9.5v2"/><path d="M12 14v2"/></svg>`,
  },
  {
    type: 'lock',
    label: '智能门锁',
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/><circle cx="12" cy="16" r="1"/></svg>`,
  },
  {
    type: 'sensor',
    label: '存在传感器',
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="2.2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4"/><path d="M7.8 16.2a6 6 0 0 1 0-8.4"/><path d="M19 5a10 10 0 0 1 0 14"/><path d="M5 19a10 10 0 0 1 0-14"/></svg>`,
  },
  {
    type: 'camera',
    label: '室内摄像头',
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>`,
  },
];

const ROOM_CHOICES_BY_PLAN: Record<string, Array<{ id: string; label: string }>> = {
  house: [
    { id: 'living', label: '客厅' },
    { id: 'bed', label: '主卧' },
    { id: 'bed3', label: '书房' },
    { id: 'bed2', label: '次卧' },
    { id: 'entry', label: '玄关' },
    { id: 'kitchen', label: '厨房' },
    { id: 'dining', label: '餐厅' },
    { id: 'bath', label: '卫浴' },
  ],
  apartment: [
    { id: 'living', label: '客厅' },
    { id: 'bed', label: '主卧' },
    { id: 'bed2', label: '次卧' },
    { id: 'study', label: '书房' },
    { id: 'kitchen', label: '厨房' },
    { id: 'bath', label: '卫浴' },
  ],
};

const RECOMMENDED_PRESET: Record<string, string[]> = {
  living: ['lamp', 'ac', 'curtain', 'sensor'],
  bed: ['lamp', 'ac', 'curtain'],
  bed3: ['lamp', 'ac'],
  entry: ['lock', 'camera'],
  kitchen: ['lamp'],
};

const LLM_PRESETS = [
  { id: 'deepseek', label: 'DeepSeek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'openai', label: 'OpenAI', base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'ollama', label: 'Ollama', base_url: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
  { id: 'custom', label: '自定义', base_url: '', model: '' },
];

const AVATAR_PRESETS: Array<[string, string]> = [
  ['assets/avatars/dad.jpg', '头像 1'],
  ['assets/avatars/mom.jpg', '头像 2'],
  ['assets/avatars/grandma.jpg', '头像 3'],
  ['assets/avatars/son.jpg', '头像 4'],
  ['assets/avatars/me.jpg', '头像 5'],
  ['assets/avatars/extra1.jpg', '头像 6'],
];

const AVATAR_COLORS = ['blue', 'green', 'amber', 'violet', 'rose'];
const COLOR_HEX: Record<string, string> = {
  blue: '#3b82f6',
  green: '#10b981',
  amber: '#f59e0b',
  violet: '#8b5cf6',
  rose: '#f43f5e',
};

const RB_STEPS: Array<'layout' | 'openings' | 'furniture'> = ['layout', 'openings', 'furniture'];

interface SpatialState {
  mode: string;
  activeStep: 'layout' | 'openings' | 'furniture';
  roomCount: number;
  openings: number;
  items: number;
  area: number;
  rooms: Array<{ id: string; name: string; area: number }>;
}

interface StagedMember {
  name: string;
  color: string;
  avatar_url?: string;
}

let activeOobe: Promise<any> | null = null;

export function showOOBE(opts: OobeOptions): Promise<any> {
  if (activeOobe) return activeOobe;

  activeOobe = new Promise((resolve) => {
    document.getElementById('oobeOverlay')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'oobeOverlay';
    overlay.className = 'oobe-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '首次设置');

    if (!document.documentElement.dataset.theme) {
      const h = new Date().getHours();
      document.documentElement.dataset.theme = h >= 6 && h < 18 ? 'day' : 'night';
    }

    const planKey = opts.planKey || 'house';
    const roomChoices = ROOM_CHOICES_BY_PLAN[planKey] || ROOM_CHOICES_BY_PLAN.house;

    let step = 0; // 0 Welcome | 1 Spatial (3 sub-steps) | 2 Family | 3 Devices | 4 LLM
    let homeName = localStorage.getItem('smart_home_name') || '我的家';
    let profiles: ProfilesPayload['members'] = [];
    let selectedMemberId = '';
    let addingMember = false;
    let newMemberName = '';
    let newMemberColor = 'blue';
    let newMemberAvatar = '';
    const stagedMembers: StagedMember[] = [];
    let activeRoomId = roomChoices[0]?.id || 'living';
    const pickedDevices = new Map<string, Set<string>>();
    let rbPlanPayload: any = null;
    const getActiveRooms = (): Array<{ id: string; label: string; zone?: string }> => {
      if (rbPlanPayload && Array.isArray(rbPlanPayload.rooms) && rbPlanPayload.rooms.length > 0) {
        return rbPlanPayload.rooms.map((r: any) => ({
          id: String(r.id),
          label: String(r.name || r.id),
          zone: String(r.zone || 'public'),
        }));
      }
      return roomChoices;
    };
    const syncRoomsWithPicked = () => {
      const rooms = getActiveRooms();
      const validIds = new Set(rooms.map((r) => r.id));
      for (const rid of [...pickedDevices.keys()]) {
        if (!validIds.has(rid)) pickedDevices.delete(rid);
      }
      if (!validIds.has(activeRoomId)) activeRoomId = rooms[0]?.id || 'living';
    };
    let llmPresetId = 'deepseek';
    let llmBaseUrl = '';
    let llmApiKey = '';
    let llmModel = '';
    let llmModels: string[] = [];
    let llmStatus = '';
    let llmStatusKind: 'idle' | 'ok' | 'err' = 'idle';
    let sessionObj: any = null;
    let sessionMemberId = '';
    let finishing = false;

    const rbState: SpatialState = {
      mode: 'welcome',
      activeStep: 'layout',
      roomCount: 0,
      openings: 0,
      items: 0,
      area: 0,
      rooms: [],
    };

    const loadProfiles = async () => {
      try {
        const data = await opts.fetchProfiles();
        profiles = data.members || [];
        if (data.title && !localStorage.getItem('smart_home_name')) homeName = data.title;
        if (!selectedMemberId && profiles.length) selectedMemberId = profiles[0].id;
        if (!profiles.length) addingMember = true;
      } catch {
        profiles = [];
        addingMember = true;
      }
      updateChrome();
    };
    const profilesReady = loadProfiles();

    const ensureSignedIn = async (targetMemberId?: string) => {
      const wantId = targetMemberId ?? (selectedMemberId || profiles[0]?.id || '');
      if (sessionObj && (!wantId || sessionMemberId === wantId)) return sessionObj;
      sessionObj = await opts.loginMember(wantId);
      sessionMemberId = sessionObj?.member_id || wantId || '';
      return sessionObj;
    };

    const loadLlmDefaults = async () => {
      try {
        await ensureSignedIn();
        const cfg = await opts.getLlmConfig();
        if (!llmBaseUrl && cfg?.base_url) llmBaseUrl = cfg.base_url;
        if (!llmModel && cfg?.model) llmModel = cfg.model;
        if (llmBaseUrl) {
          const hit = LLM_PRESETS.find((p) => p.base_url && llmBaseUrl.includes(p.base_url.replace(/\/v1$/, '')));
          if (hit) llmPresetId = hit.id;
        }
      } catch {}
    };

    const totalPickedDevices = () => {
      let total = 0;
      for (const s of pickedDevices.values()) total += s.size;
      return total;
    };

    const countPickedRooms = () => {
      let rooms = 0;
      for (const s of pickedDevices.values()) if (s.size > 0) rooms += 1;
      return rooms;
    };

    const computeStepValidation = () => {
      const isFreshHome = profiles.length === 0;
      if (step === 0) {
        return {
          canContinue: true,
          nextLabel: '开始',
          skipLabel: isFreshHome ? '' : '退出',
        };
      }
      if (step === 1) {
        const ok = (rbState.mode === 'studio' || rbState.mode === 'reveal') && rbState.roomCount > 0;
        return {
          canContinue: ok,
          nextLabel: '继续',
          skipLabel: isFreshHome ? '' : '跳过',
        };
      }
      if (step === 2) {
        const hasName = homeName.trim().length > 0;
        const hasMember =
          Boolean(selectedMemberId) || stagedMembers.length > 0 || newMemberName.trim().length > 0;
        return {
          canContinue: hasName && hasMember,
          nextLabel: '继续',
          skipLabel: '',
        };
      }
      if (step === 3) {
        return {
          canContinue: totalPickedDevices() > 0,
          nextLabel: '继续',
          skipLabel: '跳过',
        };
      }
      const urlOk = /^https?:\/\/.+/i.test(llmBaseUrl.trim());
      const modelOk = llmModel.trim().length > 0;
      return {
        canContinue: urlOk && modelOk,
        nextLabel: '完成',
        skipLabel: '跳过',
      };
    };

    overlay.innerHTML = `
      <div class="oobe-backdrop" aria-hidden="true"></div>
      <div class="oobe-stage" id="oobeStage"></div>
      <div class="oobe-dots oobe-corner-tl" id="oobeDots" aria-hidden="true">
        ${[0, 1, 2, 3, 4].map((i) => `<i data-dot="${i}"></i>`).join('')}
      </div>
      <button type="button" class="oobe-nav-btn is-quiet oobe-corner-tr" id="oobeSkip"></button>
      <button type="button" class="oobe-nav-btn oobe-corner-bl" id="oobeBack">上一步</button>
      <button type="button" class="oobe-nav-btn is-primary oobe-corner-br" id="oobeNext">开始</button>`;

    document.body.appendChild(overlay);
    document.documentElement.classList.add('has-oobe');

    const stageEl = overlay.querySelector<HTMLElement>('#oobeStage')!;
    const backBtn = overlay.querySelector<HTMLButtonElement>('#oobeBack')!;
    const skipBtn = overlay.querySelector<HTMLButtonElement>('#oobeSkip')!;
    const nextBtn = overlay.querySelector<HTMLButtonElement>('#oobeNext')!;

    const updateChrome = () => {
      overlay.querySelectorAll<HTMLElement>('#oobeDots i').forEach((d, idx) => {
        d.classList.toggle('is-active', idx === step);
        d.classList.toggle('is-done', idx < step);
      });
      const v = computeStepValidation();
      backBtn.hidden = step === 0;
      if (v.skipLabel) {
        skipBtn.hidden = false;
        skipBtn.textContent = v.skipLabel;
      } else {
        skipBtn.hidden = true;
      }
      nextBtn.textContent = v.nextLabel;
      nextBtn.disabled = finishing || !v.canContinue;
    };

    let spatialFrame: HTMLIFrameElement | null = null;
    const sendSpatialStep = (target: 'layout' | 'openings' | 'furniture') => {
      rbState.activeStep = target;
      try {
        spatialFrame?.contentWindow?.postMessage({ type: 'rb-set-step', step: target }, location.origin);
      } catch {}
    };

    const onSpatialMsg = (ev: MessageEvent) => {
      if (ev.origin !== location.origin || !ev.data) return;
      if (ev.data.type === 'rb-state') {
        rbState.mode = String(ev.data.mode || 'welcome');
        if (RB_STEPS.includes(ev.data.activeStep)) rbState.activeStep = ev.data.activeStep;
        rbState.roomCount = Number(ev.data.roomCount || 0);
        rbState.openings = Number(ev.data.openings || 0);
        rbState.items = Number(ev.data.items || 0);
        rbState.area = Number(ev.data.area || 0);
        rbState.rooms = Array.isArray(ev.data.rooms) ? ev.data.rooms : [];
        if (ev.data.planPayload && Array.isArray(ev.data.planPayload.rooms) && ev.data.planPayload.rooms.length > 0) {
          rbPlanPayload = ev.data.planPayload;
          syncRoomsWithPicked();
        }
        if (step === 1) updateChrome();
      } else if (ev.data.type === 'rb-summary') {
        rbState.mode = 'studio';
        rbState.roomCount = Number(ev.data.rooms || rbState.roomCount);
        rbState.openings = Number(ev.data.openings || rbState.openings);
        rbState.items = Number(ev.data.items || rbState.items);
        rbState.area = Number(ev.data.area || rbState.area);
        if (step === 1) updateChrome();
      }
    };
    window.addEventListener('message', onSpatialMsg);

    const finalize = async (modeOpts?: { skipLlm?: boolean; exitOnly?: boolean }) => {
      if (finishing) return;
      finishing = true;
      nextBtn.disabled = true;
      backBtn.disabled = true;
      skipBtn.disabled = true;

      try {
        await profilesReady;
        const exitOnly = Boolean(modeOpts?.exitOnly && profiles.length > 0);
        let sess = await ensureSignedIn();

        if (!exitOnly) {
          const cleanName = homeName.trim() || '我的家';
          localStorage.setItem('smart_home_name', cleanName);
          opts.onHomeName?.(cleanName);
          try {
            await opts.saveHomeName?.(cleanName);
          } catch {}

          // Persist custom floorplan from Step 1 BEFORE creating members & adding devices
          if (rbPlanPayload && Array.isArray(rbPlanPayload.rooms) && rbPlanPayload.rooms.length > 0 && opts.getPlan && opts.replacePlan) {
            const curPlanSnap = await opts.getPlan();
            await opts.replacePlan({
              rev: curPlanSnap.rev,
              replace: true,
              force: true,
              plan: {
                ...rbPlanPayload,
                key: planKey,
                title: cleanName,
                items: [],
              },
            });
          }

          const toCreate: StagedMember[] = [...stagedMembers];
          const typed = newMemberName.trim();
          if (typed && !toCreate.some((m) => m.name === typed)) {
            toCreate.push({
              name: typed,
              color: newMemberColor || 'blue',
              ...(newMemberAvatar ? { avatar_url: newMemberAvatar } : {}),
            });
          }
          if (profiles.length === 0 && toCreate.length === 0 && !selectedMemberId) {
            toCreate.push({ name: '房主', color: 'blue' });
          }

          let firstCreatedId = '';
          for (let i = 0; i < toCreate.length; i += 1) {
            const m = toCreate[i];
            try {
              const savedRes = await opts.saveMember({
                name: m.name,
                avatar_color: m.color,
                ...(m.avatar_url ? { avatar_url: m.avatar_url } : {}),
                role: profiles.length === 0 && i === 0 ? 'admin' : 'member',
              });
              const createdId =
                savedRes?.member?.id ||
                savedRes?.id ||
                (Array.isArray(savedRes?.members)
                  ? savedRes.members.find((x: any) => x?.name === m.name)?.id
                  : '');
              if (createdId && !firstCreatedId) firstCreatedId = String(createdId);
            } catch {}
          }

          const bindId = selectedMemberId || firstCreatedId;
          if (bindId && bindId !== sessionMemberId) {
            try {
              sess = await opts.loginMember(bindId);
              sessionObj = sess;
              sessionMemberId = bindId;
            } catch {}
          }

          const activeRooms = getActiveRooms();
          for (const [roomId, typeSet] of pickedDevices) {
            const roomLbl = activeRooms.find((r) => r.id === roomId)?.label || '';
            for (const devType of typeSet) {
              const def = STARTER_DEVICES.find((d) => d.type === devType);
              if (!def) continue;
              try {
                await opts.addDevice({
                  type: def.type,
                  name: `${roomLbl}${def.label}`,
                  room_id: roomId,
                });
              } catch {}
            }
          }

          if (!modeOpts?.skipLlm && /^https?:\/\/.+/i.test(llmBaseUrl.trim()) && llmModel.trim()) {
            try {
              await opts.saveLlmConfig({
                base_url: llmBaseUrl.trim(),
                ...(llmApiKey.trim() ? { api_key: llmApiKey.trim() } : {}),
                model: llmModel.trim(),
              });
            } catch {}
          }
        }

        localStorage.setItem('smart_home_oobe_done', '1');
        window.removeEventListener('message', onSpatialMsg);
        overlay.classList.add('is-leaving');
        document.documentElement.classList.remove('has-oobe');
        setTimeout(() => {
          overlay.remove();
          activeOobe = null;
          resolve(sess);
        }, 560);
      } catch (err: any) {
        finishing = false;
        backBtn.disabled = false;
        skipBtn.disabled = false;
        llmStatus = err?.message || '初始化失败';
        llmStatusKind = 'err';
        render();
      }
    };

    const render = () => {
      updateChrome();

      if (step === 1) {
        stageEl.innerHTML = '';
        if (!spatialFrame) {
          spatialFrame = document.createElement('iframe');
          spatialFrame.className = 'oobe-spatial-frame';
          const th = document.documentElement.dataset.theme === 'night' ? 'night' : 'day';
          spatialFrame.src = `./room-builder.html?embed=oobe&theme=${th}`;
          spatialFrame.setAttribute('aria-label', '空间建图');
        }
        stageEl.className = 'oobe-stage is-spatial';
        stageEl.appendChild(spatialFrame);
        return;
      }

      stageEl.className = 'oobe-stage';

      if (step === 0) {
        stageEl.innerHTML = `
          <div class="oobe-welcome">
            <div class="oobe-mark">${HOME_MARK_SVG}</div>
            <h1 class="oobe-title">欢迎使用${esc(homeName || '我的家')}</h1>
          </div>`;
        return;
      }

      if (step === 2) {
        const isFreshMembers = profiles.length === 0;
        const previewAvatars = [
          ...profiles.map((m) =>
            m.avatar_url
              ? `<img class="oobe-prev-av" src="${esc(m.avatar_url)}" alt="${esc(m.name)}">`
              : `<span class="oobe-prev-av" style="background:${COLOR_HEX[m.avatar_color || 'blue'] || '#3b82f6'}">${esc(m.name.slice(0, 1))}</span>`,
          ),
          ...stagedMembers.map((m) =>
            m.avatar_url
              ? `<img class="oobe-prev-av" src="${esc(m.avatar_url)}" alt="${esc(m.name)}">`
              : `<span class="oobe-prev-av" style="background:${COLOR_HEX[m.color] || '#10b981'}">${esc(m.name.slice(0, 1))}</span>`,
          ),
        ];
        const spatialSummary =
          rbState.roomCount > 0 ? `${rbState.roomCount} 房间  ${rbState.area.toFixed(1)} ㎡` : '';
        const isCustomAvatar = Boolean(newMemberAvatar) && !AVATAR_PRESETS.some(([u]) => u === newMemberAvatar);

        stageEl.innerHTML = `
          <div class="oobe-split">
            <aside class="oobe-preview-card">
              <div class="oobe-prev-mark">${HOME_MARK_SVG}</div>
              <div class="oobe-prev-name" id="oobePreviewName">${esc(homeName.trim() || '我的家')}</div>
              ${spatialSummary ? `<div class="oobe-prev-meta">${esc(spatialSummary)}</div>` : ''}
              ${previewAvatars.length ? `<div class="oobe-prev-avs">${previewAvatars.join('')}</div>` : ''}
            </aside>
            <section class="oobe-form-col">
              <h2 class="oobe-h2 is-left">家庭档案</h2>
              <div class="oobe-field">
                <label for="oobeHomeName">家庭名称</label>
                <input id="oobeHomeName" class="oobe-input" type="text" maxlength="40" value="${esc(homeName)}" placeholder="我的家">
              </div>
              <div class="oobe-field">
                <label>${isFreshMembers ? '成员' : '选择身份'}</label>
                ${
                  isFreshMembers
                    ? ''
                    : `<div class="oobe-members" id="oobeMembers">
                  ${profiles
                    .map(
                      (m) => `
                    <button type="button" class="oobe-member${selectedMemberId === m.id ? ' is-active' : ''}" data-mid="${esc(m.id)}">
                      ${
                        m.avatar_url
                          ? `<img src="${esc(m.avatar_url)}" alt="${esc(m.name)}">`
                          : `<span class="oobe-av" style="background:${COLOR_HEX[m.avatar_color || 'blue'] || '#3b82f6'}">${esc(m.name.slice(0, 1))}</span>`
                      }
                      <span>${esc(m.name)}</span>
                    </button>`,
                    )
                    .join('')}
                  <button type="button" class="oobe-member is-add" id="oobeAddMemBtn">
                    <span class="oobe-av is-plus">+</span>
                    <span>新增</span>
                  </button>
                </div>`
                }
                ${
                  stagedMembers.length
                    ? `<div class="oobe-staged-list">
                        ${stagedMembers
                          .map(
                            (m, idx) => `
                          <span class="oobe-staged-chip">
                            ${
                              m.avatar_url
                                ? `<img class="oobe-staged-av" src="${esc(m.avatar_url)}" alt="${esc(m.name)}">`
                                : `<i class="oobe-staged-dot" style="background:${COLOR_HEX[m.color] || '#10b981'}"></i>`
                            }
                            <span>${esc(m.name)}</span>
                            <button type="button" class="oobe-staged-del" data-sdel="${idx}" aria-label="移除 ${esc(m.name)}">×</button>
                          </span>`,
                          )
                          .join('')}
                      </div>`
                    : ''
                }
              </div>
              ${
                isFreshMembers || addingMember
                  ? `<div class="oobe-add-panel">
                      <div class="oobe-av-picker" role="group" aria-label="头像">
                        ${AVATAR_PRESETS.map(
                          ([url, lbl]) => `
                          <button type="button" class="oobe-av-opt${newMemberAvatar === url ? ' is-active' : ''}" data-oav="${esc(url)}" aria-label="${esc(lbl)}">
                            <img src="${esc(url)}" alt="${esc(lbl)}">
                          </button>`,
                        ).join('')}
                        ${
                          isCustomAvatar
                            ? `<button type="button" class="oobe-av-opt is-active" data-oav="${esc(newMemberAvatar)}" aria-label="已上传头像">
                                <img src="${esc(newMemberAvatar)}" alt="自定义头像">
                              </button>`
                            : ''
                        }
                        <label class="oobe-av-upload">
                          上传
                          <input type="file" accept="image/*" id="oobeAvatarFile" hidden>
                        </label>
                      </div>
                      <div class="oobe-add-row">
                        <input id="oobeNewMemName" class="oobe-input" type="text" maxlength="20" value="${esc(newMemberName)}" placeholder="称呼">
                        ${
                          !newMemberAvatar
                            ? `<div class="oobe-colors">
                                ${AVATAR_COLORS.map((c) => `<button type="button" data-mcol="${c}" class="oobe-cdot${newMemberColor === c ? ' is-active' : ''}" style="background:${COLOR_HEX[c]}" aria-label="${c}"></button>`).join('')}
                              </div>`
                            : ''
                        }
                        <button type="button" class="oobe-btn is-compact" id="oobeStageMemberBtn">添加</button>
                      </div>
                    </div>`
                  : ''
              }
            </section>
          </div>`;

        stageEl.querySelector<HTMLInputElement>('#oobeHomeName')?.addEventListener('input', (e) => {
          homeName = (e.target as HTMLInputElement).value;
          const prevEl = stageEl.querySelector('#oobePreviewName');
          if (prevEl) prevEl.textContent = homeName.trim() || '我的家';
          updateChrome();
        });
        stageEl.querySelectorAll<HTMLButtonElement>('[data-mid]').forEach((btn) => {
          btn.addEventListener('click', () => {
            selectedMemberId = btn.dataset.mid || '';
            render();
          });
        });
        stageEl.querySelector('#oobeAddMemBtn')?.addEventListener('click', () => {
          addingMember = !addingMember;
          render();
        });
        stageEl.querySelectorAll<HTMLButtonElement>('[data-oav]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const url = btn.dataset.oav || '';
            newMemberAvatar = newMemberAvatar === url ? '' : url;
            render();
          });
        });
        stageEl.querySelector<HTMLInputElement>('#oobeAvatarFile')?.addEventListener('change', (e) => {
          const file = (e.target as HTMLInputElement).files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            const img = new Image();
            img.onload = () => {
              const canvas = document.createElement('canvas');
              canvas.width = 256;
              canvas.height = 256;
              const g = canvas.getContext('2d');
              if (!g) return;
              const side = Math.min(img.width, img.height);
              g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
              newMemberAvatar = canvas.toDataURL('image/jpeg', 0.84);
              render();
            };
            img.src = String(reader.result || '');
          };
          reader.readAsDataURL(file);
        });
        const newMemInput = stageEl.querySelector<HTMLInputElement>('#oobeNewMemName');
        newMemInput?.addEventListener('input', (e) => {
          newMemberName = (e.target as HTMLInputElement).value;
          updateChrome();
        });
        const commitStagedMember = () => {
          const n = newMemberName.trim();
          if (!n) return;
          if (!stagedMembers.some((m) => m.name === n)) {
            stagedMembers.push({
              name: n,
              color: newMemberColor,
              ...(newMemberAvatar ? { avatar_url: newMemberAvatar } : {}),
            });
          }
          newMemberName = '';
          newMemberAvatar = '';
          const nextColIdx = (AVATAR_COLORS.indexOf(newMemberColor) + 1) % AVATAR_COLORS.length;
          newMemberColor = AVATAR_COLORS[nextColIdx];
          render();
          stageEl.querySelector<HTMLInputElement>('#oobeNewMemName')?.focus();
        };
        newMemInput?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitStagedMember();
          }
        });
        stageEl.querySelector('#oobeStageMemberBtn')?.addEventListener('click', commitStagedMember);
        stageEl.querySelectorAll<HTMLButtonElement>('[data-sdel]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.sdel);
            if (Number.isInteger(idx) && idx >= 0) stagedMembers.splice(idx, 1);
            render();
          });
        });
        stageEl.querySelectorAll<HTMLButtonElement>('[data-mcol]').forEach((btn) => {
          btn.addEventListener('click', () => {
            newMemberColor = btn.dataset.mcol || 'blue';
            render();
          });
        });
        return;
      }

      if (step === 3) {
        const activeRooms = getActiveRooms();
        syncRoomsWithPicked();
        const roomSet = pickedDevices.get(activeRoomId) || new Set<string>();
        const totalCount = totalPickedDevices();
        const roomCount = countPickedRooms();
        const activeRoomLabel = activeRooms.find((r) => r.id === activeRoomId)?.label || '';

        stageEl.innerHTML = `
          <div class="oobe-split is-devices">
            <aside class="oobe-room-rail">
              <div class="oobe-rail-head">
                <span class="oobe-rail-title">房间</span>
                ${totalCount > 0 ? `<span class="oobe-rail-sum">${totalCount} 台  ${roomCount} 房</span>` : ''}
              </div>
              <div class="oobe-room-list" role="tablist" aria-label="选择房间">
                ${activeRooms
                  .map((r) => {
                    const cnt = pickedDevices.get(r.id)?.size || 0;
                    const active = r.id === activeRoomId;
                    return `
                      <button type="button" role="tab" aria-selected="${active}" class="oobe-room-item${active ? ' is-active' : ''}" data-oroom="${esc(r.id)}">
                        <span>${esc(r.label)}</span>
                        ${cnt > 0 ? `<span class="oobe-room-cnt">${cnt}</span>` : ''}
                      </button>`;
                  })
                  .join('')}
              </div>
              <div class="oobe-rail-acts">
                <button type="button" class="oobe-quick-btn" id="oobeApplyPreset">推荐</button>
                ${totalCount > 0 ? `<button type="button" class="oobe-quick-btn" id="oobeClearDevices">清空</button>` : ''}
              </div>
            </aside>
            <section class="oobe-dev-col">
              <div class="oobe-step-head">
                <h2 class="oobe-h2 is-left">${esc(activeRoomLabel)}</h2>
                ${roomSet.size > 0 ? `<span class="oobe-step-sub">${roomSet.size}</span>` : ''}
              </div>
              <div class="oobe-dev-grid">
                ${STARTER_DEVICES.map((d) => {
                  const active = roomSet.has(d.type);
                  return `
                    <button type="button" class="oobe-dev-tile${active ? ' is-active' : ''}" data-dtype="${d.type}" aria-pressed="${active}">
                      ${d.icon}
                      <span>${d.label}</span>
                    </button>`;
                }).join('')}
              </div>
            </section>
          </div>`;

        stageEl.querySelector('#oobeApplyPreset')?.addEventListener('click', () => {
          pickedDevices.clear();
          const hasEntry = activeRooms.some((r) => /玄关|入户|entry/i.test(r.label + r.id));
          let addedLock = false;
          for (const r of activeRooms) {
            const text = `${r.label} ${r.id}`;
            if (/玄关|入户|entry/i.test(text)) {
              pickedDevices.set(r.id, new Set(['lock', 'camera']));
              addedLock = true;
            } else if (/客厅|起居|living/i.test(text) || r.zone === 'public') {
              const s = new Set(['lamp', 'ac', 'curtain', 'sensor']);
              if (!hasEntry && !addedLock && !/厨|卫|浴|bath|kitchen/i.test(text)) {
                s.add('lock');
                addedLock = true;
              }
              if (/厨|卫|浴|bath|kitchen/i.test(text)) {
                pickedDevices.set(r.id, new Set(['lamp']));
              } else {
                pickedDevices.set(r.id, s);
              }
            } else if (/卧|bed|master/i.test(text) || r.zone === 'rest') {
              pickedDevices.set(r.id, new Set(['lamp', 'ac', 'curtain']));
            } else if (/书房|study|work/i.test(text) || r.zone === 'work') {
              pickedDevices.set(r.id, new Set(['lamp', 'ac']));
            } else {
              pickedDevices.set(r.id, new Set(['lamp']));
            }
          }
          render();
        });
        stageEl.querySelector('#oobeClearDevices')?.addEventListener('click', () => {
          pickedDevices.clear();
          render();
        });
        stageEl.querySelectorAll<HTMLButtonElement>('[data-oroom]').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeRoomId = btn.dataset.oroom || activeRoomId;
            render();
          });
        });
        stageEl.querySelectorAll<HTMLButtonElement>('[data-dtype]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const t = btn.dataset.dtype!;
            let set = pickedDevices.get(activeRoomId);
            if (!set) {
              set = new Set<string>();
              pickedDevices.set(activeRoomId, set);
            }
            if (set.has(t)) {
              set.delete(t);
              if (set.size === 0) pickedDevices.delete(activeRoomId);
            } else {
              set.add(t);
            }
            render();
          });
        });
        return;
      }

      if (step === 4) {
        stageEl.innerHTML = `
          <div class="oobe-split">
            <aside class="oobe-preview-card is-llm">
              <div class="oobe-rail-head">
                <span class="oobe-rail-title">服务商</span>
              </div>
              <div class="oobe-preset-grid">
                ${LLM_PRESETS.map(
                  (p) => `
                  <button type="button" class="oobe-preset-card${llmPresetId === p.id ? ' is-active' : ''}" data-lpreset="${p.id}">
                    <span>${p.label}</span>
                  </button>`,
                ).join('')}
              </div>
              <div class="oobe-llm-check">
                <button type="button" class="oobe-btn" id="oobeTestConn">测试连接</button>
                ${
                  llmStatus
                    ? `<p class="oobe-status${llmStatusKind === 'ok' ? ' is-ok' : llmStatusKind === 'err' ? ' is-err' : ''}">${esc(llmStatus)}</p>`
                    : ''
                }
              </div>
            </aside>
            <section class="oobe-form-col">
              <h2 class="oobe-h2 is-left">AI 助手</h2>
              <div class="oobe-field">
                <label for="oobeLlmUrl">API 地址</label>
                <input id="oobeLlmUrl" class="oobe-input" type="url" value="${esc(llmBaseUrl)}" placeholder="https://api.deepseek.com/v1">
              </div>
              <div class="oobe-field">
                <label for="oobeLlmKey">API Key</label>
                <input id="oobeLlmKey" class="oobe-input" type="password" value="${esc(llmApiKey)}" placeholder="sk-...">
              </div>
              <div class="oobe-field">
                <label for="oobeLlmModel">模型</label>
                <div class="oobe-inline-row">
                  <input id="oobeLlmModel" class="oobe-input" type="text" list="oobeModelList" value="${esc(llmModel)}" placeholder="deepseek-chat">
                  <button type="button" class="oobe-btn" id="oobeFetchModels">拉取</button>
                </div>
                <datalist id="oobeModelList">
                  ${llmModels.map((m) => `<option value="${esc(m)}"></option>`).join('')}
                </datalist>
              </div>
              ${
                llmModels.length
                  ? `<div class="oobe-model-chips">
                      ${llmModels
                        .slice(0, 12)
                        .map(
                          (m) =>
                            `<button type="button" class="oobe-model-chip${llmModel === m ? ' is-active' : ''}" data-lmodel="${esc(m)}">${esc(m)}</button>`,
                        )
                        .join('')}
                    </div>`
                  : ''
              }
            </section>
          </div>`;

        stageEl.querySelectorAll<HTMLButtonElement>('[data-lpreset]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const p = LLM_PRESETS.find((x) => x.id === btn.dataset.lpreset);
            if (!p) return;
            llmPresetId = p.id;
            if (p.base_url) llmBaseUrl = p.base_url;
            if (p.model) llmModel = p.model;
            llmStatus = '';
            llmStatusKind = 'idle';
            render();
          });
        });
        stageEl.querySelector<HTMLInputElement>('#oobeLlmUrl')?.addEventListener('input', (e) => {
          llmBaseUrl = (e.target as HTMLInputElement).value;
          updateChrome();
        });
        stageEl.querySelector<HTMLInputElement>('#oobeLlmKey')?.addEventListener('input', (e) => {
          llmApiKey = (e.target as HTMLInputElement).value;
          updateChrome();
        });
        stageEl.querySelector<HTMLInputElement>('#oobeLlmModel')?.addEventListener('input', (e) => {
          llmModel = (e.target as HTMLInputElement).value;
          updateChrome();
        });
        stageEl.querySelectorAll<HTMLButtonElement>('[data-lmodel]').forEach((btn) => {
          btn.addEventListener('click', () => {
            llmModel = btn.dataset.lmodel || '';
            render();
          });
        });

        const probeModels = async () => {
          if (!/^https?:\/\/.+/i.test(llmBaseUrl.trim())) {
            llmStatus = '地址格式无效';
            llmStatusKind = 'err';
            render();
            return;
          }
          llmStatus = '连接中…';
          llmStatusKind = 'idle';
          render();
          try {
            await ensureSignedIn();
            const res = await opts.listLlmModels({
              base_url: llmBaseUrl.trim(),
              ...(llmApiKey.trim() ? { api_key: llmApiKey.trim() } : {}),
            });
            llmModels = Array.isArray(res?.models) ? res.models : [];
            if (llmModels.length && !llmModel.trim()) llmModel = llmModels[0];
            llmStatus = llmModels.length ? `已连通  ${llmModels.length} 个模型` : '已连通';
            llmStatusKind = 'ok';
          } catch {
            llmStatus = '未连通';
            llmStatusKind = 'err';
          }
          render();
        };
        stageEl.querySelector('#oobeFetchModels')?.addEventListener('click', probeModels);
        stageEl.querySelector('#oobeTestConn')?.addEventListener('click', probeModels);
      }
    };

    backBtn.addEventListener('click', () => {
      if (step === 1 && (rbState.mode === 'studio' || rbState.mode === 'reveal')) {
        const idx = RB_STEPS.indexOf(rbState.activeStep);
        if (idx > 0) {
          sendSpatialStep(RB_STEPS[idx - 1]);
          return;
        }
      }
      if (step > 0) {
        step -= 1;
        render();
      }
    });

    skipBtn.addEventListener('click', async () => {
      if (step === 0) {
        finalize({ exitOnly: true });
        return;
      }
      if (step === 1 && profiles.length > 0) {
        step = 2;
        render();
        return;
      }
      if (step === 3) {
        step = 4;
        await loadLlmDefaults();
        render();
        return;
      }
      if (step === 4) {
        finalize({ skipLlm: true });
      }
    });

    nextBtn.addEventListener('click', async () => {
      const v = computeStepValidation();
      if (!v.canContinue) return;
      if (step === 1) {
        const idx = RB_STEPS.indexOf(rbState.activeStep);
        if (idx >= 0 && idx < RB_STEPS.length - 1) {
          sendSpatialStep(RB_STEPS[idx + 1]);
          return;
        }
      }
      if (step < 4) {
        step += 1;
        if (step === 2) await profilesReady;
        if (step === 4) await loadLlmDefaults();
        render();
      } else {
        finalize({ skipLlm: false });
      }
    });

    render();
  });

  return activeOobe;
}
