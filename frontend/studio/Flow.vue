<script setup lang="ts">
import { computed, provide, ref, watch } from 'vue';
import { Search, Plus, X, ChevronRight, Variable, Globe } from 'lucide-vue-next';
import Steps from './Steps.vue';
import { categoryOf, groups, icon, keywords, labels, rootType, rows, setCleanDragImage, type Flow } from './flow.ts';
import { child } from '../../shared/program.ts';

const { model: f } = defineProps<{ model: Flow }>();
provide('flow', f);
const { roots, query, picker, target, drag } = f;
const mode = ref<'all' | 'stmt' | 'expr'>('all');
const showAllTypes = ref(false);
const newVarName = ref('');
const hintMsg = ref('');
let hintTimer = 0;

function flashHint(text: string) {
  hintMsg.value = text;
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => {
    if (hintMsg.value === text) hintMsg.value = '';
  }, 2400);
}

watch(
  () => target.value,
  (t) => {
    if (t?.value) mode.value = 'expr';
    else if (t) mode.value = 'stmt';
    else {
      mode.value = 'all';
      showAllTypes.value = false;
    }
  },
);

const activeCheck = computed(() => (target.value?.value ? f.expectedCheck(target.value) : undefined));
const checkLabel = computed(() => {
  if (activeCheck.value === 'Boolean') return '条件';
  if (activeCheck.value === 'Number') return '数值';
  if (target.value?.value) return '条件 / 函数';
  return '操作步骤';
});

const types = computed(() => {
  const q = query.value.trim().toLowerCase();
  const items = Object.entries(groups).map(([name, list]) => {
    const filtered = list.filter((t) => {
      if (q) {
        const hay = `${labels[t] ?? ''} ${keywords[t] ?? ''} ${name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (t === 'procedures_callnoreturn' && !f.procedures.value.length) return false;
      if (t === 'procedures_callreturn' && !f.returnProcedures.value.length) return false;
      const isExpr = f.expression(t);
      if (mode.value === 'expr') {
        if (!isExpr) return false;
        if (target.value?.value && !showAllTypes.value) return f.accepts(t, activeCheck.value);
        return true;
      }
      if (mode.value === 'stmt') {
        if (isExpr) return false;
        if (rootType(t)) return t === 'procedures_defnoreturn' || t === 'procedures_defreturn';
        return true;
      }
      // 'all' — always show everything (actions, flow control, conditions, functions, definitions)!
      if (rootType(t)) return t === 'procedures_defnoreturn' || t === 'procedures_defreturn';
      return true;
    });
    return [name, filtered] as const;
  });
  const visible = items.filter(([, v]) => v.length);
  if (mode.value === 'expr') {
    const priority =
      activeCheck.value === 'Boolean'
        ? ['环境与状态', '比较与计算', '进阶工具']
        : ['比较与计算', '环境与状态', '进阶工具'];
    visible.sort(([a], [b]) => (priority.indexOf(a) + 1 || 10) - (priority.indexOf(b) + 1 || 10));
  }
  return visible;
});

function isGroupOpen(name: string) {
  if (query.value.trim() || mode.value === 'expr') return true;
  return ['常用操作', '逻辑与等待', '环境与状态'].includes(name);
}

function add(t: string) {
  const isExpr = f.expression(t);
  if (isExpr) {
    let slotAt = target.value?.value ? target.value : f.findEmptyExprTarget();
    if (!slotAt) {
      const whenRoot = roots.value.find((b) => b.type === 'when');
      if (whenRoot) {
        const curIf = child(whenRoot, 'IF');
        if (!curIf) {
          slotAt = { parent: whenRoot, key: 'IF', value: true };
        } else {
          f.wrap({ parent: whenRoot, key: 'IF', value: true }, 'logic_operation', 'AND');
          const wrapped = child(whenRoot, 'IF');
          if (wrapped) slotAt = { parent: wrapped, key: 'B', value: true };
        }
      }
    }
    if (!slotAt) {
      flashHint('可直接拖到左侧任意条件或数值位置');
      return;
    }
    f.insert(t, slotAt);
    return;
  }
  const head = roots.value.filter((b) => ['when', 'manual'].includes(b.type)).at(-1);
  const at =
    target.value && !target.value.value
      ? target.value
      : head && !rootType(t)
        ? { parent: rows(head).at(-1)!, key: 'next' }
        : undefined;
  f.insert(t, at);
  requestAnimationFrame(() =>
    document.querySelector('[data-step="' + CSS.escape(f.active.value) + '"]')?.scrollIntoView({
      block: 'nearest',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    }),
  );
}

function addLocalVar(varId: string) {
  const slotAt = target.value?.value ? target.value : f.findEmptyExprTarget();
  if (!slotAt) {
    flashHint('请将变量拖到左侧条件或数值位置');
    return;
  }
  f.insert('variables_get', slotAt, undefined, (b) => {
    (b.fields ??= {}).VAR = { id: varId };
  });
}

function addSharedVar(name: string) {
  const useGet = target.value?.value || mode.value === 'expr';
  const t = useGet ? 'shared_var_get' : 'shared_var_set';
  const head = roots.value.filter((b) => ['when', 'manual'].includes(b.type)).at(-1);
  const at = useGet
    ? target.value?.value
      ? target.value
      : f.findEmptyExprTarget()
    : target.value && !target.value.value
      ? target.value
      : head
        ? { parent: rows(head).at(-1)!, key: 'next' }
        : undefined;
  if (!at) {
    flashHint('请拖到左侧条件或数值位置');
    return;
  }
  f.insert(t, at, undefined, (b) => {
    (b.fields ??= {}).NAME = name;
  });
}

function createVar() {
  f.addVar(newVarName.value.trim());
  newVarName.value = '';
}

function close() {
  target.value = undefined;
  picker.value = false;
  query.value = '';
  showAllTypes.value = false;
  mode.value = 'all';
}
</script>
<template>
  <div
    class="flow"
    :class="{
      choosing: picker,
      'dragging-expr': f.isDraggingExpr.value,
      'dragging-stmt': f.isDraggingStmt.value,
    }"
    @keydown.esc="close"
  >
    <div class="timeline">
      <Steps v-for="r in roots" :key="r.id + f.revision.value" :head="r" />
      <button v-if="roots.length" type="button" class="mobileAdd circle" @click.stop="f.choose()">
        <Plus :size="18" />
      </button>
    </div>

    <aside v-if="roots.length" class="palette" @click.stop>
      <div class="palette-head">
        <div class="palette-seg" role="tablist" aria-label="分类筛选">
          <button type="button" :aria-pressed="mode === 'all'" @click="mode = 'all'">全部</button>
          <button type="button" :aria-pressed="mode === 'stmt'" @click="mode = 'stmt'">操作</button>
          <button type="button" :aria-pressed="mode === 'expr'" @click="mode = 'expr'">条件</button>
        </div>

        <div v-if="target" class="slot-context">
          <div>
            <strong>正在填入：{{ checkLabel }}</strong>
            <button
              v-if="activeCheck"
              type="button"
              class="filter-toggle"
              @click="showAllTypes = !showAllTypes"
            >
              {{ showAllTypes ? '仅看匹配类型' : '显示全部类型' }}
            </button>
          </div>
          <button type="button" class="circle" title="完成" @click="close"><X :size="13" /></button>
        </div>

        <div v-if="hintMsg" class="palette-hint" role="status">{{ hintMsg }}</div>

        <div class="lookup">
          <Search :size="14" />
          <input
            v-model="query"
            type="search"
            placeholder="搜索设备操作或条件…"
            aria-label="搜索设备操作或条件"
          />
          <button v-if="query" type="button" class="circle" title="清空" @click="query = ''"><X :size="12" /></button>
          <button v-else-if="picker && !target" type="button" class="circle" title="关闭" @click="close">
            <X :size="13" />
          </button>
        </div>

        <button
          v-if="target?.value && child(target.parent, target.key)"
          type="button"
          class="clear-slot-btn"
          @click="
            f.commit(() => f.put(target!));
            close();
          "
        >
          <X :size="13" />清空当前位置
        </button>
      </div>

      <div class="palette-body">
        <div v-if="!types.length" class="palette-empty">未找到匹配项</div>

        <details v-for="[group, items] in types" :key="group" :open="isGroupOpen(group)">
          <summary><ChevronRight :size="12" />{{ group }}<span class="grp-cnt">{{ items.length }}</span></summary>
          <button
            v-for="t in items"
            :key="t"
            type="button"
            class="palette-item"
            :class="['cat-' + categoryOf(t), { 'is-expr': f.expression(t) }]"
            :draggable="!rootType(t)"
            @dragstart="
              drag = t;
              $event.dataTransfer?.setData('text/plain', t);
              setCleanDragImage($event, labels[t] || t, categoryOf(t));
            "
            @dragend="
              drag = '';
              f.hoverJoint.value = '';
              f.hoverSlot.value = '';
              f.hoverStep.value = null;
            "
            @click="add(t)"
          >
            <span class="glyph" :class="'cat-' + categoryOf(t)"><component :is="icon(t)" :size="13" /></span>
            <span class="p-label">{{ labels[t] }}</span>
            <Plus :size="12" class="p-plus" />
          </button>
        </details>

        <!-- Variable Manager (Collapsed by default) -->
        <details v-if="!query">
          <summary>
            <ChevronRight :size="12" />临时记录与共享值<span class="grp-cnt">{{
              f.variables.value.length + f.sharedVarNames.value.length
            }}</span>
          </summary>
          <div class="var-manager">
            <div class="var-add-row">
              <input
                v-model="newVarName"
                type="text"
                placeholder="新建临时记录名…"
                @keydown.enter.prevent="createVar"
              />
              <button type="button" class="mini-circle" title="添加记录" @click="createVar"><Plus :size="12" /></button>
            </div>
            <div v-for="v in f.variables.value" :key="v.id" class="var-row">
              <button type="button" class="var-use" title="填入" @click="addLocalVar(v.id)">
                <Variable :size="12" />
              </button>
              <input :value="v.name" @change="f.renameVar(v.id, ($event.target as HTMLInputElement).value)" />
              <button type="button" class="chip-x" title="删除" @click="f.deleteVar(v.id)"><X :size="11" /></button>
            </div>
            <div v-for="sv in f.sharedVarNames.value" :key="'s:' + sv" class="var-row shared" @click="addSharedVar(sv)">
              <Globe :size="12" />
              <span>{{ sv }}</span>
              <small>{{ f.data.sharedVars?.[sv] ?? 0 }}</small>
            </div>
          </div>
        </details>

        <!-- Reusable Library Procedures -->
        <details v-if="!target?.value && f.data.library?.length">
          <summary><ChevronRight :size="12" />可复用步骤</summary>
          <button
            v-for="item in f.data.library"
            :key="item.id"
            type="button"
            class="palette-item cat-var"
            @click="f.reuse(item)"
          >
            <span class="glyph cat-var"><component :is="icon('procedures_defnoreturn')" :size="13" /></span>
            <span class="p-label">{{ item.name }} <small>{{ item.blocks.blocks.map((n) => n.fields.NAME).join('、') }}</small></span>
            <Plus :size="12" class="p-plus" />
          </button>
        </details>
      </div>
    </aside>
  </div>
</template>
<style src="./flow.css"></style>
