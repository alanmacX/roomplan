<script setup lang="ts">
import GlassSelect from './GlassSelect.vue';
import { api as homeApi, tabAuthHeaders } from '../core/api.ts';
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
  optionsOpen = ref(false),
  debugOpen = ref(false),
  traceOpen = ref(false),
  diagOpen = ref(false),
  compileReport = ref<any>(null),
  sandboxResult = ref<any>(null),
  simForceTrigger = ref(false);

let compileTimer: number | undefined;
let compileSeq = 0;

function syncDiagMap(report: any) {
  if (!ed) return;
  const map: Record<string, 'error' | 'warning'> = {};
  for (const d of report?.diagnostics ?? []) {
    if (!d.nodeId) continue;
    if (d.severity === 'error') map[d.nodeId] = 'error';
    else if (d.severity === 'warning' && map[d.nodeId] !== 'error') map[d.nodeId] = 'warning';
  }
  ed.diagnostics.value = map;
}

async function runCompile(runDynamic = true) {
  if (!ed || !kind || energy) return;
  const seq = ++compileSeq;
  try {
    const result = await api({
      op: 'compile',
      workspace: ed.save(),
      name: name.value,
      runDynamic,
    });
    if (seq !== compileSeq) return;
    compileReport.value = result;
    syncDiagMap(result);
  } catch {}
}

function scheduleCompile() {
  if (!ed || !kind || energy) return;
  if (compileTimer) clearTimeout(compileTimer);
  compileTimer = window.setTimeout(() => runCompile(true), 450);
}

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
          cache: 'no-store',
          headers: tabAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ ...body, kind, id }),
        }
      : { cache: 'no-store', headers: tabAuthHeaders() },
  );
  const v = await r.json();
  if (!r.ok) {
    const err: any = Error(v.error || '请求失败');
    err.status = r.status;
    throw err;
  }
  if (body && body.op && body.op !== 'load' && body.op !== 'poll') {
    homeApi.notifySync?.();
  }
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
      (manualRoot.fields ??= {}).NAME = val;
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
  const oe = model.value?.doc.value?.on_exit ?? 'keep';
  return (p !== 'parallel' ? 1 : 0) + (c > 0 ? 1 : 0) + (mp !== 'yield' ? 1 : 0) + (oe === 'restore' ? 1 : 0);
});

function policy(key: string, event: Event | string) {
  const value = typeof event === 'string' ? event : (event.target as HTMLInputElement).value;
  ed.commit(() => {
    ed.doc.value[key] = key === 'cooldown' || key === 'restore_delay' ? Number(value) : value;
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
  scheduleCompile();
}

function focus(stepId: string) {
  if (!ed || !stepId) return;
  ed.active.value = stepId;
  document.querySelector('[data-step="' + CSS.escape(stepId) + '"]')?.scrollIntoView({
    block: 'center',
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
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
  if (op === 'save' && kind) {
    if (compileTimer) {
      clearTimeout(compileTimer);
      compileTimer = 0;
    }
    await runCompile(true);
    if (compileReport.value?.errorCount > 0) {
      diagOpen.value = true;
      const firstErr = compileReport.value.diagnostics.find((d: any) => d.severity === 'error');
      if (firstErr?.nodeId) focus(firstErr.nodeId);
      notifyToast('编译未通过，请先修复标红错误', true);
      return;
    }
  }
  busy.value = true;
  message.value = '';
  optionsOpen.value = false;
  try {
    const workspace = ed?.save();
    if (workspace && op === 'save') validateProgram(workspace);
    const sim = op === 'preview' && debugOpen.value ? buildSimPayload() : undefined;
    const result = await api({
      op,
      workspace,
      version,
      sim,
      forceTrigger: op === 'preview' ? simForceTrigger.value : undefined,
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
    trace.value = result.trace ?? [];
    if (op === 'preview') {
      if (ed && result.evals) ed.evals.value = result.evals;
      sandboxResult.value = result;
      if (result.compile) {
        compileReport.value = result.compile;
        syncDiagMap(result.compile);
      }
      traceOpen.value = false;
      if (!result.ok && result.error) {
        notifyToast('沙盒运行异常：' + result.error.message, true);
        if (result.error.id) focus(result.error.id);
      } else {
        const msg = result.forced
          ? '已强制探测动作路径，查看下方变更预览'
          : result.matched
            ? `条件已满足，预计产生 ${result.diffs?.length ?? 0} 项设备变更`
            : '当前条件未满足，未触发动作';
        notifyToast(msg);
      }
      return;
    }
    data.value = result;
    version = result.version;
    if (ed) changed();
    notifyToast('已保存');
  } catch (e: any) {
    try {
      const error = JSON.parse(e.message);
      if (Array.isArray(error.diagnostics)) {
        compileReport.value = {
          ok: false,
          errorCount: error.diagnostics.filter((d: any) => d.severity === 'error').length,
          warningCount: error.diagnostics.filter((d: any) => d.severity === 'warning').length,
          diagnostics: error.diagnostics,
        };
        syncDiagMap(compileReport.value);
        diagOpen.value = true;
      }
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
  if (!el.closest('.opt-wrap, .glass-popover-menu')) optionsOpen.value = false;
}

let disposed = false;

onMounted(async () => {
  window.addEventListener('keydown', onKeydown);
  document.addEventListener('pointerdown', closeOptionsOnOutside);
  try {
    data.value = await api(kind ? { op: 'load' } : undefined);
    if (disposed) return;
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
      if (disposed) return;
      data.value.isScene = scene;
      initialSettings = JSON.stringify(settings());
      ed = flow(data.value, changed);
      model.value = ed;
      let unsaved: any = null;
      try {
        unsaved = JSON.parse(sessionStorage.getItem(draft) ?? 'null');
      } catch {
        sessionStorage.removeItem(draft);
      }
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
    if (disposed) return;
    timer = window.setInterval(async () => {
      if (disposed || document.hidden || busy.value) return;
      try {
        const res = await api(energy ? undefined : { op: 'poll', version });
        if (disposed || busy.value) return;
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
        if (e?.status === 401 || e?.status === 403) {
          clearInterval(timer);
          if (!disposed) notifyToast('登录会话已失效，请重新打开', true);
          return;
        }
        if (!disposed) notifyToast(e.message, true);
      }
    }, 3000);
  } catch (e: any) {
    if (!disposed) notifyToast(e.message, true);
  }
});

onBeforeUnmount(() => {
  disposed = true;
  clearInterval(timer);
  if (compileTimer) clearTimeout(compileTimer);
  if (id === '__new__') sessionStorage.removeItem(draft);
  window.removeEventListener('keydown', onKeydown);
  document.removeEventListener('pointerdown', closeOptionsOnOutside);
});
</script>
<template>
  <div class="studio-root" :class="{ 'is-inline': inline, 'is-energy': energy }">
    <div v-if="message && !inline" class="studio-toast" :class="{ err: messageErr }" role="status" @click="message = ''">
      {{ message }}
    </div>
    <Energy v-if="energy && data" :data="data" :plan="planKey" :on-toast="notifyToast" />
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
            <Transition name="pop">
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
                    <span>条件不再满足时</span>
                    <GlassSelect
                      :model-value="model.doc.value.on_exit ?? 'keep'"
                      :options="[
                        ['保持现状（默认）', 'keep'],
                        ['恢复触发前状态', 'restore'],
                      ]"
                      @change="policy('on_exit', $event)"
                    />
                  </div>
                  <div v-if="model.doc.value.on_exit === 'restore'" class="opt-row">
                    <span>延迟恢复</span>
                    <div class="opt-num">
                      <input
                        type="number"
                        min="0"
                        max="3600"
                        :value="model.doc.value.restore_delay ?? 0"
                        @change="policy('restore_delay', $event)"
                      />
                      <small>秒</small>
                    </div>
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
                  <label class="opt-check"><span>退出后恢复原状</span><input type="checkbox" class="ui-switch" v-model="restore" /></label>
                  <label class="opt-check"><span>置顶到主面板</span><input type="checkbox" class="ui-switch" v-model="pinned" /></label>
                </template>
              </div>
            </Transition>
          </div>

          <button
            v-if="model"
            type="button"
            class="studio-btn"
            @click="ed?.addFlow('when')"
          >
            <Plus :size="13" /><span>{{ scene ? '新增触发' : '新增判断' }}</span>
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
            v-if="kind && compileReport"
            type="button"
            class="studio-btn compile-pill"
            :class="{
              err: compileReport.errorCount > 0,
              warn: compileReport.errorCount === 0 && compileReport.warningCount > 0,
              ok: compileReport.ok && compileReport.warningCount === 0,
            }"
            title="点击展开编译诊断结果"
            @click="
              diagOpen = !diagOpen;
              runCompile(true);
            "
          >
            <template v-if="compileReport.errorCount > 0">✕ {{ compileReport.errorCount }} 错误</template>
            <template v-else-if="compileReport.warningCount > 0">⚠ {{ compileReport.warningCount }} 警告</template>
            <template v-else>✓ 编译通过</template>
          </button>
          <button
            type="button"
            class="studio-btn"
            :class="{ active: debugOpen }"
            title="展开模拟调试条"
            @click="debugOpen = !debugOpen"
          >
            <Bug :size="13" /><span>调试</span>
          </button>
          <button
            type="button"
            class="studio-btn primary"
            :class="{ 'has-err': compileReport?.errorCount > 0 }"
            :disabled="busy"
            @click="act('save')"
          >
            保存{{ dirty ? ' •' : '' }}
          </button>
        </div>
      </header>

      <!-- Scene Description & Auto-Trigger Switch -->
      <div v-if="scene && model" class="scene-meta-bar">
        <input
          v-model="description"
          class="scene-desc-input"
          placeholder="场景说明（选填）"
          aria-label="场景说明"
          maxlength="180"
        />
        <label class="ui-switch-inline">
          <span>自动触发</span>
          <input
            type="checkbox"
            class="ui-switch"
            :checked="sceneAutoEnabled"
            @change="setSceneTriggerMode(($event.target as HTMLInputElement).checked)"
          />
        </label>
      </div>

      <!-- Collapsible Simulation & Visual Debug Strip -->
      <Transition name="slide-fade">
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
          <label v-if="!scene" class="sim-force-check ui-switch-inline">
            <span>强制执行动作</span>
            <input type="checkbox" class="ui-switch" v-model="simForceTrigger" />
          </label>
          <button type="button" class="studio-btn sim-run" :disabled="busy" @click="act('preview')">
            <Play :size="12" />运行验算
          </button>
          <button
            v-if="model && (Object.keys(model.evals.value).length || sandboxResult)"
            type="button"
            class="studio-btn"
            @click="
              model.evals.value = {};
              sandboxResult = null;
            "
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
        <Transition name="slide-fade">
          <div v-if="sandboxResult" class="sim-result">
          <div class="sim-result-head">
            <span
              class="sim-status-pill"
              :class="{
                err: !sandboxResult.ok,
                ok: sandboxResult.ok && sandboxResult.matched,
                idle: sandboxResult.ok && !sandboxResult.matched && !sandboxResult.forced,
                force: sandboxResult.ok && sandboxResult.forced && !sandboxResult.matched,
              }"
            >
              <template v-if="!sandboxResult.ok">运行时异常：{{ sandboxResult.error?.message }}</template>
              <template v-else-if="sandboxResult.forced && !sandboxResult.matched">强制探测动作</template>
              <template v-else-if="sandboxResult.matched">条件已满足</template>
              <template v-else>条件未满足（未触发动作）</template>
            </span>
            <span v-if="sandboxResult.diffs?.length" class="sim-count">
              {{ sandboxResult.diffs.length }} 项变更
            </span>
            <span v-if="sandboxResult.blocked?.length" class="sim-count warn">
              {{ sandboxResult.blocked.length }} 项守卫拦截
            </span>
          </div>
          <div
            v-if="
              sandboxResult.diffs?.length ||
              sandboxResult.blocked?.length ||
              sandboxResult.securityChange ||
              sandboxResult.roomChanges?.length
            "
            class="sim-chips"
          >
            <span v-for="(d, idx) in sandboxResult.diffs" :key="'d' + idx" class="sim-diff-chip">
              <b>{{ d.name }}</b> {{ d.capLabel }}: {{ d.beforeText }} → <em>{{ d.afterText }}</em>
            </span>
            <span v-if="sandboxResult.securityChange" class="sim-diff-chip">
              <b>安防</b>: {{ sandboxResult.securityChange.before }} → <em>{{ sandboxResult.securityChange.after }}</em>
            </span>
            <span v-for="(rc, idx) in sandboxResult.roomChanges" :key="'r' + idx" class="sim-diff-chip">
              <b>{{ rc.roomName }}</b> {{ rc.field === 'sleep' ? '免打扰' : '隐私' }}:
              {{ rc.before ? '开启' : '关闭' }} → <em>{{ rc.after ? '开启' : '关闭' }}</em>
            </span>
            <span v-for="(b, idx) in sandboxResult.blocked" :key="'b' + idx" class="sim-block-chip">
              已跳过 {{ b.name }}：{{ b.detail }}
            </span>
          </div>
          </div>
        </Transition>
      </div>
      </Transition>

      <Flow v-if="model" :model="model" />

      <div
        v-if="!scene && model?.doc.value?.on_exit === 'restore'"
        class="on-exit-hint"
      >
        条件不再满足后{{
          Number(model.doc.value.restore_delay ?? 0) > 0
            ? `延迟 ${Number(model.doc.value.restore_delay)} 秒`
            : '立即'
        }}自动恢复本次改动的设备（跳过已被手动修改的设备）
      </div>

      <!-- Collapsible Compiler Diagnostics Drawer (No AI Repair UI) -->
      <Transition name="slide-fade">
        <footer v-if="diagOpen && compileReport?.diagnostics?.length" class="diag-drawer">
        <div class="diag-head">
          <span>
            编译诊断 <small class="sim-meta">{{ compileReport.errorCount }} 错误 / {{ compileReport.warningCount }} 警告</small>
          </span>
          <button type="button" class="diag-close" @click="diagOpen = false"><X :size="13" /></button>
        </div>
        <div class="diag-list">
          <button
            v-for="(d, i) in compileReport.diagnostics"
            :key="i"
            type="button"
            class="diag-row"
            :class="d.severity"
            @click="d.nodeId && focus(d.nodeId)"
          >
            <span class="diag-badge">{{ d.severity === 'error' ? '错误' : '警告' }}</span>
            <span class="diag-body">
              <span class="diag-msg">{{ d.message }}</span>
              <small v-if="d.suggestion" class="diag-sug">{{ d.suggestion }}</small>
            </span>
          </button>
        </div>
        </footer>
      </Transition>

      <!-- Collapsible Vertical Execution Timeline -->
      <footer v-if="trace.length" class="trace-drawer" :class="{ open: traceOpen }">
        <button type="button" class="trace-head" @click="traceOpen = !traceOpen">
          <span>执行轨迹 <small class="sim-meta">{{ trace.length }} 条</small></span>
          <ChevronDown v-if="traceOpen" :size="13" />
          <ChevronUp v-else :size="13" />
        </button>
        <Transition name="slide-fade">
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
        </Transition>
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
.on-exit-hint {
  flex: none;
  margin-top: 6px;
  padding: 5px 12px;
  border-radius: 10px;
  background: var(--glass-surface);
  color: var(--glass-sub);
  font-size: 0.72rem;
  font-weight: 500;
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
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  gap: 10px;
}
.program > .flow {
  flex: 1 1 0;
  min-height: 0;
}
.scene-meta-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--r-card);
  background: var(--glass-card);
  box-shadow: var(--elev-card);
  border: 0;
}
.scene-desc-input {
  flex: 1 1 220px;
  min-width: 160px;
  height: 36px;
  padding: 0 13px;
  border-radius: 11px;
  border: 0;
  background: var(--glass-pill);
  box-shadow: none;
  color: var(--glass-ink);
  font-size: 0.84rem;
  outline: none;
}
.scene-desc-input:focus {
  box-shadow: inset 0 0 0 1.5px var(--glass-link);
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
  height: 36px;
  min-width: 140px;
  max-width: 240px;
  flex: 1 1 150px;
  padding: 0 13px;
  border-radius: 11px;
  border: 0;
  background: var(--glass-pill);
  box-shadow: var(--elev-input);
  color: var(--glass-strong);
  font-size: 0.9rem;
  font-weight: 600;
  outline: none;
}
.studio-title-input:focus {
  box-shadow: inset 0 0 0 1.5px var(--glass-link);
}
.studio-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border-radius: var(--r-pill);
  border: 0;
  background: var(--glass-header-btn);
  color: var(--glass-strong);
  box-shadow: var(--elev-nav);
  font-size: 0.78rem;
  font-weight: 600;
  white-space: nowrap;
  transition: background-color 0.14s ease, opacity 0.14s ease, transform 0.12s ease;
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
  background: var(--glass-header-btn);
  border: 0;
  box-shadow: var(--elev-nav);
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
  min-width: 292px;
  padding: 12px 14px;
  border-radius: var(--r-pop);
  background: var(--glass-tag-bg);
  border: 1px solid var(--glass-border-strong);
  box-shadow: var(--elev-pop);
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
.opt-row > span {
  white-space: nowrap;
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
  border-radius: var(--r-sm);
  border: 0;
  background: var(--surface-input);
  box-shadow: var(--elev-input);
  color: var(--glass-strong);
  font-size: 0.78rem;
}
.opt-check {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 0.79rem;
  color: var(--glass-ink);
  cursor: pointer;
}
.sim-bar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 12px;
  border-radius: var(--r-card);
  background: color-mix(in srgb, var(--glass-card) 92%, transparent);
  box-shadow: var(--elev-card);
  border: 0;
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
  padding-top: 6px;
  border-top: 0;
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
  border: 0;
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
  border-radius: var(--r-sm);
  border: 0;
  background: var(--surface-input);
  box-shadow: var(--elev-input);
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
  border-radius: var(--r-sm);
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
  border-radius: var(--r-card);
  background: var(--glass-card);
  box-shadow: var(--elev-card);
  border: 0;
  overflow: hidden;
  flex: none;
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
  border-top: 0;
  padding-top: 2px;
  display: flex;
  flex-direction: column;
}
.trace-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 10px;
  margin: 2px 4px;
  border-radius: var(--r-sm);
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
.compile-pill.ok {
  background: color-mix(in srgb, #10b981 18%, var(--glass-pill));
  border-color: rgba(16, 185, 129, 0.35);
  color: #34d399;
}
.compile-pill.warn {
  background: color-mix(in srgb, #f59e0b 20%, var(--glass-pill));
  border-color: rgba(245, 158, 11, 0.45);
  color: #fbbf24;
}
.compile-pill.err {
  background: color-mix(in srgb, #ef4444 22%, var(--glass-pill));
  border-color: rgba(239, 68, 68, 0.5);
  color: #f87171;
}
:root[data-theme='day'] .compile-pill.ok { color: #059669; }
:root[data-theme='day'] .compile-pill.warn { color: #b45309; }
:root[data-theme='day'] .compile-pill.err { color: #dc2626; }
.studio-btn.primary.has-err {
  opacity: 0.72;
}
.sim-force-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.74rem;
  color: var(--glass-sub);
  cursor: pointer;
  margin-left: auto;
}
.sim-force-check + .sim-run {
  margin-left: 0;
}
.sim-result {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 0;
}
.sim-result-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.sim-status-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
}
.sim-status-pill.ok {
  background: rgba(16, 185, 129, 0.18);
  color: #34d399;
}
.sim-status-pill.idle {
  background: var(--glass-pill);
  color: var(--glass-sub);
}
.sim-status-pill.force {
  background: rgba(56, 189, 248, 0.18);
  color: #38bdf8;
}
.sim-status-pill.err {
  background: rgba(239, 68, 68, 0.22);
  color: #f87171;
}
:root[data-theme='day'] .sim-status-pill.ok { color: #059669; }
:root[data-theme='day'] .sim-status-pill.err { color: #dc2626; }
.sim-count {
  font-size: 0.72rem;
  color: var(--glass-sub);
}
.sim-count.warn {
  color: #fbbf24;
}
.sim-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.sim-diff-chip,
.sim-block-chip {
  font-size: 0.72rem;
  padding: 2px 8px;
  border-radius: var(--r-sm);
  border: 0;
  background: var(--glass-surface);
  color: var(--glass-ink);
}
.sim-diff-chip em {
  font-style: normal;
  font-weight: 700;
  color: #34d399;
}
:root[data-theme='day'] .sim-diff-chip em { color: #059669; }
.sim-block-chip {
  border-color: rgba(245, 158, 11, 0.35);
  background: rgba(245, 158, 11, 0.12);
  color: #fbbf24;
}
:root[data-theme='day'] .sim-block-chip { color: #b45309; }
.diag-drawer {
  border-radius: var(--r-card);
  background: var(--glass-card);
  box-shadow: var(--elev-card);
  border: 0;
  overflow: hidden;
  flex: none;
}
.diag-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 12px;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--glass-ink);
  border-bottom: 0;
}
.diag-close {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  color: var(--glass-sub);
}
.diag-close:hover {
  background: var(--glass-pill);
  color: var(--glass-strong);
}
.diag-list {
  max-height: 150px;
  overflow: auto;
  scrollbar-width: thin;
  display: flex;
  flex-direction: column;
  padding: 4px;
  gap: 3px;
}
.diag-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 9px;
  border-radius: var(--r-sm);
  text-align: left;
  font-size: 0.75rem;
  color: var(--glass-ink);
}
.diag-row:hover {
  background: var(--glass-pill);
}
.diag-badge {
  flex: none;
  padding: 1px 6px;
  border-radius: var(--r-sm);
  font-size: 0.68rem;
  font-weight: 700;
}
.diag-row.error .diag-badge {
  background: rgba(239, 68, 68, 0.22);
  color: #f87171;
}
.diag-row.warning .diag-badge {
  background: rgba(245, 158, 11, 0.22);
  color: #fbbf24;
}
:root[data-theme='day'] .diag-row.error .diag-badge { color: #dc2626; }
:root[data-theme='day'] .diag-row.warning .diag-badge { color: #b45309; }
.diag-body {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.diag-sug {
  font-size: 0.7rem;
  color: var(--glass-sub);
}
.pop-enter-active,
.pop-leave-active {
  transition: opacity 0.15s ease, transform 0.18s var(--ease-spring);
}
.pop-enter-from,
.pop-leave-to {
  opacity: 0;
  transform: translate3d(0, -5px, 0) scale(0.97);
}
.slide-fade-enter-active,
.slide-fade-leave-active {
  transition: opacity 0.18s ease, transform 0.2s var(--ease-spring);
}
.slide-fade-enter-from,
.slide-fade-leave-to {
  opacity: 0;
  transform: translate3d(0, -6px, 0);
}
</style>
