<script setup lang="ts">
import GlassSelect from './GlassSelect.vue';
import { ref, computed, onMounted, onBeforeUnmount, nextTick, toRaw, watch, shallowRef } from 'vue';
import { validateProgram } from '../../shared/program.ts';
import Energy from './Energy.vue';
import { Undo2, Redo2, ArrowLeft, SlidersHorizontal, Bug, Play, Plus, X, ChevronDown, ChevronUp } from 'lucide-vue-next';
import Flow from './Flow.vue';
import { flow } from './flow.ts';

const props = defineProps<{
  plan?: string;
  tab?: string;
  id?: string;
  inline?: boolean;
  onBack?: () => void;
  onSaved?: (savedId: string) => void;
  onTemplate?: (tplKey: string) => void;
  onToast?: (message: string, isError?: boolean) => void;
}>();

const query = new URLSearchParams(location.search);
const planKey = props.plan ?? query.get('plan') ?? 'house';
const activeTab = props.tab ?? query.get('tab') ?? '';
const energy = activeTab === 'energy';
const url = '/api/plans/' + planKey + '/studio';
const id = props.id ?? query.get('id');
const kind = id ? activeTab : null;
const scene = kind === 'scenes';

const model = shallowRef<ReturnType<typeof flow>>();
const name = ref(''),
  description = ref(''),
  pinned = ref(false),
  security = ref('none'),
  restore = ref(false);
const draft = 'studio:' + url + ':' + kind + ':' + id;
const BUILTIN_TRIGGER_NOTES: Record<string, string> = {
  arriving: '内置触发：成员快到家 · 首位 (0→1) 全屋撤防预温，家中有人时仅预调本人卧室',
  home: '内置触发：成员回家 · 首位 (0→1) 全屋迎宾，有人在睡时静默微光迎宾',
  away: '内置触发：成员离家 · 最后一人 (1→0) 全屋关电合帘布防，仍有人时仅关本人独占区',
  sleep: '内置触发：成员入睡 / 作息到点 · 最后清醒者 (1→0) 开夜间警戒，其余人仅锁本人卧室免打扰',
};
const builtinTriggerNote = computed(() => (scene && id ? BUILTIN_TRIGGER_NOTES[id] ?? '' : ''));
const sceneAutoEnabled = computed(() =>
  Boolean(model.value?.roots.value.some((r) => r.type === 'when')),
);
function setSceneTriggerMode(auto: boolean) {
  if (!ed) return;
  const hasWhen = ed.roots.value.some((r) => r.type === 'when');
  if (auto && !hasWhen) {
    ed.addFlow('when');
    changed();
  } else if (!auto && hasWhen) {
    ed.commit(() => {
      ed.doc.value.blocks.blocks = ed.doc.value.blocks.blocks.filter((r) => r.type !== 'when');
    });
    changed();
  }
}
const data = ref<any>(),
  message = ref(''),
  messageErr = ref(false),
  trace = ref<any[]>([]),
  dirty = ref(false),
  busy = ref(false),
  example = ref(''),
  advice = ref<any[]>(),
  optionsOpen = ref(false),
  debugOpen = ref(false),
  traceOpen = ref(false);

const simHour = ref('22:30');
const simIndoor = ref(26);
const simHumidity = ref(58);
const simLux = ref(110);
const simWeather = ref('晴');
const simOccupied = ref<Record<string, boolean>>({});
function toggleSimOcc(roomId: string) {
  simOccupied.value = { ...simOccupied.value, [roomId]: !simOccupied.value[roomId] };
}

let ed: ReturnType<typeof flow>,
  timer: number,
  version: string | number = 0;

function notifyToast(text: string, err = false) {
  if (props.onToast) {
    props.onToast(text, err);
    return;
  }
  message.value = text;
  messageErr.value = err;
  if (!err) {
    setTimeout(() => {
      if (message.value === text) message.value = '';
    }, 1800);
  }
}

async function api(body?: any) {
  const r = await fetch(
    url,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, kind, id }),
        }
      : {},
  );
  const v = await r.json();
  if (!r.ok) throw Error(v.error);
  return v;
}

const settings = () => ({
  name: name.value,
  description: description.value,
  pinned: pinned.value,
  security: security.value,
  restore: restore.value,
});
let initialSettings = '';
watch([name, description, pinned, security, restore], () => {
  if (ed && kind) changed();
});

const sceneTitle = computed({
  get() {
    const manualRoot = model.value?.roots.value.find((r) => r.type === 'manual');
    return manualRoot?.fields?.NAME ?? name.value;
  },
  set(val: string) {
    name.value = val;
    const manualRoot = ed?.roots.value.find((r) => r.type === 'manual');
    if (manualRoot) {
      ed.commit(() => {
        (manualRoot.fields ??= {}).NAME = val;
      });
    }
  },
});

const optionSummaryCount = computed(() => {
  if (scene) {
    return (restore.value ? 1 : 0) + (pinned.value ? 1 : 0);
  }
  const p = model.value?.doc.value?.policy ?? 'parallel';
  const c = model.value?.doc.value?.cooldown ?? 0;
  const mp = model.value?.doc.value?.manual_policy ?? 'yield';
  return (p !== 'parallel' ? 1 : 0) + (c > 0 ? 1 : 0) + (mp !== 'yield' ? 1 : 0);
});

function policy(key: string, event: Event | string) {
  const value = typeof event === 'string' ? event : (event.target as HTMLInputElement).value;
  ed.commit(() => {
    ed.doc.value[key] = key === 'cooldown' ? Number(value) : value;
  });
}

function changed() {
  const workspace = ed.save();
  dirty.value =
    (!!kind && initialSettings !== JSON.stringify(settings())) ||
    JSON.stringify(workspace) !== JSON.stringify(data.value.workspace);
  if (dirty.value)
    sessionStorage.setItem(draft, JSON.stringify({ version, workspace, settings: settings() }));
  else sessionStorage.removeItem(draft);
}

function focus(stepId: string) {
  if (!ed || !stepId) return;
  ed.active.value = stepId;
  document.querySelector('[data-step="' + CSS.escape(stepId) + '"]')?.scrollIntoView({
    block: 'center',
    behavior: 'smooth',
  });
}

function buildSimPayload() {
  const [hh, mm] = (simHour.value || '12:00').split(':').map(Number);
  return {
    hour: Number.isFinite(hh) ? hh + (Number.isFinite(mm) ? mm / 60 : 0) : 12,
    indoor: Number(simIndoor.value),
    humidity: Number(simHumidity.value),
    lux: Number(simLux.value),
    weather: simWeather.value,
    occupied: { ...simOccupied.value },
  };
}

async function act(op: string, extra: Record<string, any> = {}) {
  if (busy.value) return;
  busy.value = true;
  message.value = '';
  optionsOpen.value = false;
  try {
    const workspace = ed?.save();
    if (workspace && ['save', 'preview'].includes(op)) validateProgram(workspace);
    const sim = op === 'preview' && debugOpen.value ? buildSimPayload() : undefined;
    const result = await api({
      op,
      workspace,
      version,
      sim,
      name: name.value,
      description: description.value,
      pinned: pinned.value,
      security: security.value,
      restore: restore.value,
      enabled: data.value.record?.enabled ?? true,
      ...extra,
    });
    if (result.saved) {
      sessionStorage.removeItem(draft);
      props.onSaved?.(result.saved);
      return;
    }
    if (op === 'advice') {
      advice.value = result.advice;
      return;
    }
    trace.value = result.trace ?? [];
    if (op === 'preview') {
      if (ed && result.evals) ed.evals.value = result.evals;
      traceOpen.value = true;
      notifyToast('调试验算完成，已标注求值结果');
      return;
    }
    data.value = result;
    version = result.version;
    if (ed) changed();
    notifyToast('已保存');
  } catch (e: any) {
    try {
      const error = JSON.parse(e.message);
      notifyToast(error.message, true);
      trace.value = error.trace ?? [];
      if (error.trace?.length) traceOpen.value = true;
      focus(error.id);
    } catch {
      notifyToast(e.message, true);
    }
  } finally {
    busy.value = false;
  }
}

function pickTemplate() {
  props.onTemplate?.(example.value);
  example.value = '';
}

async function applyRows(payload: { title?: string; rows: any[] }) {
  if (!scene || !Array.isArray(payload?.rows) || !ed) return;
  const { fromRecord, nativeScene } = await import('../../shared/binding.ts');
  const w = ed.save(),
    root = w.blocks?.blocks.find((r) => r.type === 'manual');
  if (!root) return;
  const patch = payload.rows.flatMap((row) =>
    Object.entries(row.caps).map(([capability, value]) => ({
      deviceId: row.deviceId,
      capability,
      value,
      delay_sec: 0,
    })),
  );
  const old = nativeScene(root);
  const actions =
    old && !payload.title
      ? [
          ...old.actions.filter(
            (a) => !patch.some((p) => p.deviceId === a.deviceId && p.capability === a.capability),
          ),
          ...patch,
        ]
      : patch;
  const added = fromRecord('scenes', {
    name: payload.title || root.fields.NAME,
    actions,
    group_actions: payload.title ? [] : old?.group_actions,
  });
  const head = added.blocks!.blocks[0];
  if (!old && !payload.title) {
    let end = root;
    while (end.next?.block) end = end.next.block;
    end.next = head.next;
  } else {
    root.fields = head.fields;
    root.next = head.next;
  }
  if (payload.title) name.value = payload.title;
  ed.commit(() => ed.load(w));
  changed();
}

defineExpose({ applyRows });

function onKeydown(e: KeyboardEvent) {
  if (!ed || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || e.target instanceof HTMLInputElement)
    return;
  e.preventDefault();
  ed.undo(e.shiftKey);
}

function closeOptionsOnOutside(e: PointerEvent) {
  const el = e.target as HTMLElement;
  if (!el.closest('.opt-wrap')) optionsOpen.value = false;
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown);
  document.addEventListener('pointerdown', closeOptionsOnOutside);
  try {
    data.value = await api(kind ? { op: 'load' } : undefined);
    const record = data.value.record ?? {};
    name.value = record.name ?? (scene ? '新场景' : '');
    description.value = record.description ?? '';
    pinned.value = !!record.pinned;
    security.value = record.global_actions?.find((a) => a.security)?.security || 'none';
    restore.value = record.kind === 'activity';
    version = data.value.version;
    trace.value = data.value.trace ?? [];
    if (!energy) {
      await nextTick();
      data.value.isScene = scene;
      initialSettings = JSON.stringify(settings());
      ed = flow(data.value, changed);
      model.value = ed;
      const unsaved = JSON.parse(sessionStorage.getItem(draft) ?? 'null');
      if (unsaved?.version === version && unsaved.settings) {
        const x = unsaved.settings;
        name.value = x.name;
        description.value = x.description ?? '';
        pinned.value = x.pinned;
        security.value = x.security;
        restore.value = x.restore;
      }
      ed.load(
        unsaved?.version === version ? unsaved.workspace : structuredClone(toRaw(data.value.workspace)),
      );
      if (unsaved?.version !== version) data.value.workspace = ed.save();
      changed();
    }
    timer = window.setInterval(async () => {
      if (document.hidden || busy.value) return;
      try {
        const res = await api(energy ? undefined : { op: 'poll', version });
        if (busy.value) return;
        if (energy) data.value = res;
        else if (res.version === version) {
          data.value.jobs = res.jobs;
          data.value.enabled = res.enabled;
          if (res.sharedVars) data.value.sharedVars = res.sharedVars;
          if (!dirty.value && res.trace?.at(-1)?.time !== data.value.trace?.at(-1)?.time)
            trace.value = res.trace;
          data.value.trace = res.trace;
        }
      } catch (e: any) {
        notifyToast(e.message, true);
      }
    }, 3000);
  } catch (e: any) {
    notifyToast(e.message, true);
  }
});

onBeforeUnmount(() => {
  clearInterval(timer);
  window.removeEventListener('keydown', onKeydown);
  document.removeEventListener('pointerdown', closeOptionsOnOutside);
});
</script>
<template>
  <div class="studio-root" :class="{ 'is-inline': inline, 'is-energy': energy }">
    <div v-if="message && !inline" class="studio-toast" :class="{ err: messageErr }" role="status" @click="message = ''">
      {{ message }}
    </div>
    <Energy v-if="energy && data" :data="data" :advice="advice" @act="act" />
    <section v-else-if="!energy" class="program">
      <header class="studio-header">
        <div class="studio-head-left">
          <button v-if="inline && onBack" type="button" class="studio-btn ghost-pill" @click="onBack">
            <ArrowLeft :size="14" />返回
          </button>
          <input
            v-if="kind && !scene"
            v-model="name"
            class="studio-title-input"
            placeholder="输入自动化规则名称…"
            aria-label="规则名称"
            maxlength="70"
          />
          <input
            v-else-if="scene && model"
            v-model="sceneTitle"
            class="studio-title-input"
            placeholder="输入场景名称…"
            aria-label="场景名称"
            maxlength="70"
          />

          <!-- Settings Popover (hidden on built-in scenes where no extra toggles apply) -->
          <div v-if="model && (!scene || !data?.record?.builtin)" class="opt-wrap">
            <button
              type="button"
              class="studio-btn"
              :class="{ active: optionsOpen || optionSummaryCount > 0 }"
              @click="optionsOpen = !optionsOpen"
            >
              <SlidersHorizontal :size="13" />
              <span>选项</span>
              <em v-if="optionSummaryCount" class="opt-count">{{ optionSummaryCount }}</em>
            </button>
            <div v-if="optionsOpen" class="opt-popover" @click.stop>
              <template v-if="!scene">
                <div class="opt-row">
                  <span>再次触发时</span>
                  <GlassSelect
                    :model-value="model.doc.value.policy ?? 'parallel'"
                    :options="[
                      ['并行运行', 'parallel'],
                      ['运行时忽略', 'single'],
                      ['重新开始', 'restart'],
                    ]"
                    @change="policy('policy', $event)"
                  />
                </div>
                <div class="opt-row">
                  <span>遇到手动设定时</span>
                  <GlassSelect
                    :model-value="model.doc.value.manual_policy ?? 'yield'"
                    :options="[
                      ['礼让手动（默认）', 'yield'],
                      ['触发瞬间接管', 'takeover'],
                    ]"
                    @change="policy('manual_policy', $event)"
                  />
                </div>
                <div class="opt-row">
                  <span>触发冷却</span>
                  <div class="opt-num">
                    <input
                      type="number"
                      min="0"
                      max="604800"
                      :value="model.doc.value.cooldown ?? 0"
                      @change="policy('cooldown', $event)"
                    />
                    <small>秒</small>
                  </div>
                </div>
              </template>
              <template v-else>
                <label class="opt-check"><input type="checkbox" v-model="restore" />退出后恢复原状</label>
                <label class="opt-check"><input type="checkbox" v-model="pinned" />置顶到主面板</label>
              </template>
            </div>
          </div>

          <button
            v-if="model"
            type="button"
            class="studio-btn"
            @click="ed?.addFlow(scene ? 'manual' : 'when')"
          >
            <Plus :size="13" /><span>新增判断</span>
          </button>

          <GlassSelect
            v-if="scene && id === '__new__'"
            class="studio-btn studio-example"
            v-model="example"
            placeholder="场景模板"
            :options="[
              ['观影模板', 'movie'],
              ['看书模板', 'reading'],
              ['会客模板', 'hosting'],
              ['午休模板', 'nap'],
            ]"
            @change="pickTemplate"
          />
        </div>

        <div class="studio-actions">
          <button
            v-if="scene && data?.record?.builtin"
            type="button"
            class="studio-btn"
            @click="act('reset')"
          >
            恢复默认
          </button>
          <div class="undo-group">
            <button type="button" class="studio-btn icon-only" title="撤销 (⌘Z)" @click="ed?.undo(false)">
              <Undo2 :size="14" />
            </button>
            <button type="button" class="studio-btn icon-only" title="重做 (⌘⇧Z)" @click="ed?.undo(true)">
              <Redo2 :size="14" />
            </button>
          </div>
          <button
            type="button"
            class="studio-btn"
            :class="{ active: debugOpen }"
            title="展开模拟调试条"
            @click="debugOpen = !debugOpen"
          >
            <Bug :size="13" /><span>调试</span>
          </button>
          <button type="button" class="studio-btn primary" :disabled="busy" @click="act('save')">
            保存{{ dirty ? ' •' : '' }}
          </button>
        </div>
      </header>

      <!-- Scene Description & Trigger Mode Strip -->
      <div v-if="scene && model" class="scene-meta-bar">
        <input
          v-model="description"
          class="scene-desc-input"
          placeholder="场景说明（例如：关主灯合窗帘，空调调至静音 25°C）"
          aria-label="场景说明"
          maxlength="180"
        />
        <div class="scene-trigger-seg" role="group" aria-label="触发方式">
          <button type="button" :aria-pressed="!sceneAutoEnabled" @click="setSceneTriggerMode(false)">
            仅手动点击 / 语音
          </button>
          <button type="button" :aria-pressed="sceneAutoEnabled" @click="setSceneTriggerMode(true)">
            点击 + 自动触发
          </button>
        </div>
        <div v-if="builtinTriggerNote" class="builtin-trigger-note">{{ builtinTriggerNote }}</div>
      </div>

      <!-- Collapsible Simulation & Visual Debug Strip -->
      <div v-if="debugOpen" class="sim-bar">
        <div class="sim-row">
          <span class="sim-lbl">模拟环境与传感</span>
          <label class="sim-field"><span>时间</span><input type="time" v-model="simHour" /></label>
          <label class="sim-field"><span>室温</span><input type="number" step="0.5" v-model.number="simIndoor" /><small>°C</small></label>
          <label class="sim-field"><span>湿度</span><input type="number" v-model.number="simHumidity" /><small>%</small></label>
          <label class="sim-field"><span>照度</span><input type="number" step="10" v-model.number="simLux" /><small>lx</small></label>
          <GlassSelect
            class="sim-weather"
            v-model="simWeather"
            :options="[
              ['晴', '晴'],
              ['多云', '多云'],
              ['雨', '雨'],
              ['雾霾', '雾霾'],
            ]"
          />
          <button type="button" class="studio-btn sim-run" :disabled="busy" @click="act('preview')">
            <Play :size="12" />运行验算
          </button>
          <button
            v-if="model && Object.keys(model.evals.value).length"
            type="button"
            class="studio-btn"
            @click="model.evals.value = {}"
          >
            清除标注
          </button>
        </div>
        <div v-if="data?.rooms?.length" class="sim-occ-row">
          <span class="sim-occ-lbl">存在传感</span>
          <button
            v-for="[rName, rId] in data.rooms"
            :key="rId"
            type="button"
            class="sim-occ-chip"
            :class="{ on: simOccupied[rId] }"
            @click="toggleSimOcc(rId)"
          >
            <span>{{ rName }}</span>
            <em>{{ simOccupied[rId] ? '有人' : '无人' }}</em>
          </button>
        </div>
      </div>

      <Flow v-if="model" :model="model" />

      <!-- Collapsible Vertical Execution Timeline -->
      <footer v-if="trace.length" class="trace-drawer" :class="{ open: traceOpen }">
        <button type="button" class="trace-head" @click="traceOpen = !traceOpen">
          <span>执行轨迹 · {{ trace.length }} 条</span>
          <ChevronDown v-if="traceOpen" :size="13" />
          <ChevronUp v-else :size="13" />
        </button>
        <div v-if="traceOpen" class="trace-list">
          <button
            v-for="(row, i) in trace.slice().reverse()"
            :key="i"
            type="button"
            class="trace-row"
            @click="focus(row.id)"
          >
            <time>{{ new Date(row.time).toLocaleTimeString() }}</time>
            <span>{{ row.message }}</span>
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>
<style>
.studio-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--glass-ink);
  font-size: 0.84rem;
}
.studio-root:not(.is-inline) {
  height: 100dvh;
  padding: 14px 18px;
}
.studio-root.is-energy {
  overflow: auto;
  scrollbar-width: thin;
}
.program {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  height: 100%;
  min-height: 0;
  gap: 10px;
}
.program:has(.scene-meta-bar) {
  grid-template-rows: auto auto minmax(0, 1fr) auto;
}
.program:has(.sim-bar) {
  grid-template-rows: auto auto minmax(0, 1fr) auto;
}
.program:has(.scene-meta-bar):has(.sim-bar) {
  grid-template-rows: auto auto auto minmax(0, 1fr) auto;
}
.scene-meta-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 13px;
  background: var(--glass-card);
  border: 1px solid var(--glass-border);
}
.scene-desc-input {
  flex: 1 1 220px;
  min-width: 160px;
  height: 28px;
  padding: 0 9px;
  border-radius: 8px;
  border: 1px solid var(--glass-border);
  background: var(--glass-surface);
  color: var(--glass-ink);
  font-size: 0.78rem;
  outline: none;
}
.scene-desc-input:focus {
  border-color: var(--glass-link);
}
.scene-trigger-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: var(--glass-pill);
  border: 1px solid var(--glass-border);
  flex: none;
}
.scene-trigger-seg button {
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--glass-sub);
  white-space: nowrap;
}
.scene-trigger-seg button[aria-pressed='true'] {
  background: var(--glass-cta-bg);
  color: var(--glass-cta-ink);
}
.builtin-trigger-note {
  width: 100%;
  font-size: 0.73rem;
  color: var(--glass-sub);
  padding: 2px 4px 0;
}
.studio-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 10px;
  padding-bottom: 2px;
}
.studio-head-left,
.studio-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.studio-head-left {
  flex: 1 1 280px;
  min-width: 0;
}
.studio-title-input {
  height: 34px;
  min-width: 140px;
  max-width: 240px;
  flex: 1 1 150px;
  padding: 0 12px;
  border-radius: 11px;
  border: 1px solid var(--glass-border-strong);
  background: var(--glass-surface);
  box-shadow: var(--glass-inset-shadow);
  color: var(--glass-strong);
  font-size: 0.9rem;
  font-weight: 600;
  outline: none;
}
.studio-title-input:focus {
  border-color: var(--glass-link);
}
.studio-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--glass-border);
  background: var(--glass-header-btn);
  color: var(--glass-ink);
  box-shadow: inset 0 1px 0 #ffffff40, 0 1px 2px #08182820;
  font-size: 0.78rem;
  font-weight: 600;
  white-space: nowrap;
  transition: background-color 0.14s ease, filter 0.14s ease, transform 0.12s ease;
}
.studio-btn:hover:not(:disabled) {
  background: var(--glass-pill-hover);
}
.studio-btn:active:not(:disabled) {
  transform: translateY(1px);
}
.studio-btn.active {
  background: color-mix(in srgb, var(--glass-link) 22%, var(--glass-pill));
  border-color: color-mix(in srgb, var(--glass-link) 45%, transparent);
  color: var(--glass-strong);
}
.studio-btn.primary {
  background: var(--glass-cta-bg);
  color: var(--glass-cta-ink);
  border-color: transparent;
  padding-inline: 15px;
}
.studio-btn.icon-only {
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
}
.studio-btn.icon-only:hover {
  background: var(--glass-pill);
}
.undo-group {
  display: inline-flex;
  align-items: center;
  padding: 1px;
  border-radius: 999px;
  background: var(--glass-pill);
  border: 1px solid var(--glass-border);
}
.opt-wrap {
  position: relative;
}
.opt-count {
  display: inline-grid;
  place-items: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--glass-cta-bg);
  color: var(--glass-cta-ink);
  font-style: normal;
  font-size: 0.66rem;
}
.opt-popover {
  position: absolute;
  top: calc(100% + 7px);
  left: 0;
  z-index: 60;
  min-width: 230px;
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--glass-tag-bg);
  border: 1px solid var(--glass-border-strong);
  box-shadow: var(--shadow);
  backdrop-filter: blur(28px) saturate(180%);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.opt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 0.78rem;
  color: var(--glass-sub);
}
.opt-row .glass-choice {
  padding: 5px 11px;
  border-radius: 999px;
  background: var(--glass-pill);
  color: var(--glass-ink);
  font-size: 0.78rem;
}
.opt-num {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.opt-num input {
  width: 68px;
  height: 28px;
  text-align: center;
  border-radius: 8px;
  border: 1px solid var(--glass-border-strong);
  background: var(--glass-surface);
  color: var(--glass-strong);
  font-size: 0.78rem;
}
.opt-check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.79rem;
  color: var(--glass-ink);
  cursor: pointer;
}
.studio-root input[type='checkbox'] {
  appearance: none;
  cursor: pointer;
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  margin: 0;
  border-radius: 5px;
  border: 1px solid var(--glass-border-strong);
  background: var(--glass-pill);
  color: var(--glass-cta-ink);
}
.studio-root input[type='checkbox']:checked {
  background: var(--glass-cta-bg);
  border-color: transparent;
}
.studio-root input[type='checkbox']:checked::after {
  content: '';
  width: 8px;
  height: 4px;
  border: solid currentColor;
  border-width: 0 0 2px 2px;
  transform: translateY(-1px) rotate(-45deg);
}
.sim-bar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--glass-card) 88%, transparent);
  border: 1px solid var(--glass-border-strong);
}
.sim-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.sim-occ-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  padding-top: 7px;
  border-top: 1px dashed var(--glass-border);
}
.sim-occ-lbl {
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--glass-sub);
  margin-right: 4px;
}
.sim-occ-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 0.72rem;
  background: var(--glass-surface);
  border: 1px solid var(--glass-border);
  color: var(--glass-sub);
}
.sim-occ-chip em {
  font-style: normal;
  font-size: 0.68rem;
  opacity: 0.8;
}
.sim-occ-chip.on {
  background: var(--glass-cta-bg);
  color: var(--glass-cta-ink);
  border-color: transparent;
}
.sim-lbl {
  font-size: 0.73rem;
  font-weight: 700;
  color: var(--glass-link);
  margin-right: 2px;
}
.sim-field {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.76rem;
  color: var(--glass-sub);
}
.sim-field input {
  height: 27px;
  width: 62px;
  padding: 0 6px;
  border-radius: 8px;
  border: 1px solid var(--glass-border-strong);
  background: var(--glass-surface);
  color: var(--glass-strong);
  font-size: 0.76rem;
  text-align: center;
}
.sim-field input[type='time'] {
  width: 84px;
}
.sim-weather {
  height: 27px;
  padding: 0 10px;
  border-radius: 8px;
  background: var(--glass-pill);
  font-size: 0.76rem;
}
.sim-run {
  height: 28px;
  background: color-mix(in srgb, #10b981 26%, var(--glass-pill));
  border-color: rgba(16, 185, 129, 0.4);
  margin-left: auto;
}
.trace-drawer {
  border-radius: 14px;
  background: var(--glass-card);
  border: 1px solid var(--glass-border);
  overflow: hidden;
}
.trace-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 12px;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--glass-sub);
}
.trace-head:hover {
  background: var(--glass-pill);
}
.trace-list {
  max-height: 118px;
  overflow: auto;
  scrollbar-width: thin;
  border-top: 1px solid var(--glass-border);
  display: flex;
  flex-direction: column;
}
.trace-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 10px;
  margin: 2px 4px;
  border-radius: 8px;
  font-size: 0.74rem;
  text-align: left;
  color: var(--glass-ink);
}
.trace-row:hover {
  background: var(--glass-pill);
}
.trace-row time {
  color: var(--glass-sub);
  font-variant-numeric: tabular-nums;
  flex: none;
}
.studio-toast {
  position: fixed;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 90;
  background: var(--glass-cta-bg);
  color: var(--glass-cta-ink);
  padding: 8px 16px;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 600;
  box-shadow: var(--shadow);
  cursor: pointer;
}
.studio-toast.err {
  background: #dc2626;
  color: #fff;
}
.studio-root.is-inline .studio-header {
  padding-right: 44px;
}
</style>
