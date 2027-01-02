<script setup lang="ts">
import { inject, computed, ref } from 'vue';
import { child } from '../../shared/program.ts';
import { categoryOf, exprTone, icon, labels, rows, rootType, setCleanDragImage, type Flow } from './flow.ts';
import Fields from './Fields.vue';
import {
  Plus,
  X,
  GripVertical,
  Copy,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  ArrowUp,
  ArrowDown,
} from 'lucide-vue-next';

const props = defineProps<{ head?: any; parent?: any; branch?: string }>();
const f = inject<Flow>('flow')!;
const { active, drag, hoverJoint, hoverStep } = f;
const list = computed(() => rows(props.head));
const confirmId = ref('');
let expandTimer = 0;

function clearStepHover(id?: string) {
  if (!id || hoverStep.value?.id === id) hoverStep.value = null;
  clearTimeout(expandTimer);
}

function onStepDragOver(event: DragEvent, n: any, i: number) {
  if (!f.isDraggingStmt.value) return;
  if (drag.value === n.id) return;
  event.preventDefault();
  event.stopPropagation();
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const isTopHalf = event.clientY < rect.top + rect.height / 2;
  const edge: 'before' | 'after' = rootType(n.type) ? 'after' : isTopHalf ? 'before' : 'after';
  if (hoverStep.value?.id !== n.id || hoverStep.value?.edge !== edge) {
    hoverStep.value = { id: n.id, edge };
  }
  if (isContainer(n) && f.collapsed.has(n.id)) {
    clearTimeout(expandTimer);
    expandTimer = window.setTimeout(() => {
      if (hoverStep.value?.id === n.id) f.toggleCollapse(n.id);
    }, 380);
  }
}

function onStepDrop(event: DragEvent, n: any, i: number) {
  if (!f.isDraggingStmt.value) return;
  event.preventDefault();
  event.stopPropagation();
  const edge = hoverStep.value?.id === n.id ? hoverStep.value!.edge : 'after';
  clearStepHover();
  hoverJoint.value = '';
  if (edge === 'before' && !rootType(n.type)) {
    const prev = i > 0 ? list.value[i - 1] : undefined;
    if (prev) f.drop({ parent: prev, key: 'next' });
    else if (props.parent && props.branch) f.drop({ parent: props.parent, key: props.branch });
  } else {
    f.drop({ parent: n, key: 'next' });
  }
}

function ifIndices(n: any) {
  return Object.keys(n.inputs ?? {})
    .filter((k) => /^IF\d+$/.test(k))
    .map((k) => Number(k.slice(2)))
    .sort((a, b) => a - b);
}

function hasElseBranch(n: any) {
  return Boolean(n.extraState?.hasElse || child(n, 'ELSE'));
}

function branches(n: any) {
  switch (n.type) {
    case 'controls_if': {
      const out = ifIndices(n).map((i) => 'DO' + i);
      if (hasElseBranch(n)) out.push('ELSE');
      return out;
    }
    case 'controls_repeat_ext':
    case 'controls_whileUntil':
      return ['DO'];
    case 'procedures_defnoreturn':
    case 'procedures_defreturn':
      return ['STACK'];
    case 'parallel':
      return ['A', 'B'];
    default:
      return [];
  }
}

function endLabel(t: string) {
  if (t === 'controls_if') return '结束如果';
  if (t === 'controls_repeat_ext' || t === 'controls_whileUntil') return '结束循环';
  if (t === 'parallel') return '结束并行';
  if (t === 'procedures_defnoreturn' || t === 'procedures_defreturn') return '结束定义';
  return '';
}

function isContainer(n: any) {
  return branches(n).length > 0;
}

function hasChildren(n: any) {
  return branches(n).some((k) => !!child(n, k));
}

function jointKey(parent: any, key: string) {
  return parent.id + ':' + key;
}

function onDragOver(parent: any, key: string) {
  hoverJoint.value = jointKey(parent, key);
}

function onDragLeave(parent: any, key: string) {
  if (hoverJoint.value === jointKey(parent, key)) hoverJoint.value = '';
}

function onDrop(parent: any, key: string) {
  hoverJoint.value = '';
  f.drop({ parent, key });
}

function onStartDrag(event: DragEvent, n: any) {
  const el = event.target as HTMLElement;
  if (el.closest('input, button, select')) {
    event.preventDefault();
    return;
  }
  drag.value = n.id;
  event.dataTransfer?.setData('text/plain', n.id);
  setCleanDragImage(event, labels[n.type] || n.type, categoryOf(n.type));
}

function move(i: number, dir: number) {
  const a = list.value;
  const k = dir === 1 ? i + 1 : i - 2;
  if (!a[i + dir] || rootType(a[i + dir].type)) return;
  f.insert(
    a[i].type,
    k >= 0 ? { parent: a[k], key: 'next' } : { parent: props.parent, key: props.branch! },
    a[i],
  );
}

function requestRemove(n: any) {
  if (hasChildren(n) && confirmId.value !== n.id) {
    confirmId.value = n.id;
    setTimeout(() => {
      if (confirmId.value === n.id) confirmId.value = '';
    }, 2400);
    return;
  }
  confirmId.value = '';
  f.remove(n);
}

function canDeleteRoot(n: any) {
  if (!rootType(n.type)) return true;
  if (n.type === 'procedures_defnoreturn' || n.type === 'procedures_defreturn') return true;
  return f.roots.value.filter((r) => r.type === n.type).length > 1;
}
</script>
<template>
  <div class="sequence">
    <button
      v-if="parent"
      type="button"
      class="joint"
      :class="{
        vacant: !head,
        'drop-hot': hoverJoint === jointKey(parent, branch!),
      }"
      @click="f.choose({ parent, key: branch! })"
      @dragover.prevent="onDragOver(parent, branch!)"
      @dragleave="onDragLeave(parent, branch!)"
      @drop.prevent.stop="onDrop(parent, branch!)"
    >
      <span class="joint-pill"><Plus :size="12" />{{ !head ? '点击或拖入操作' : '插入到这里' }}</span>
    </button>
    <template v-for="(n, i) in list" :key="n.id">
      <div
        class="step"
        :data-step="n.id"
        :class="[
          'cat-' + categoryOf(n.type),
          {
            lit: active === n.id,
            'is-root': rootType(n.type),
            'is-disabled': !!n.disabledReasons?.length,
            'eval-ok': f.evals.value[n.id]?.ok === true,
            'eval-fail': f.evals.value[n.id]?.ok === false,
            'diag-error': f.diagnostics.value[n.id] === 'error',
            'diag-warn': f.diagnostics.value[n.id] === 'warning',
            'drop-before': hoverStep?.id === n.id && hoverStep?.edge === 'before',
            'drop-after': hoverStep?.id === n.id && hoverStep?.edge === 'after',
          },
        ]"
        @click.self="active = n.id"
        @dragover="onStepDragOver($event, n, i)"
        @dragleave.self="clearStepHover(n.id)"
        @drop="onStepDrop($event, n, i)"
      >
        <div
          class="line"
          :draggable="!rootType(n.type)"
          @dragstart="onStartDrag($event, n)"
          @dragend="
            drag = '';
            hoverJoint = '';
            clearStepHover();
          "
        >
          <span v-if="!rootType(n.type)" class="drag-handle" title="拖拽移动"><GripVertical :size="14" /></span>
          <button
            type="button"
            class="glyph"
            :class="'cat-' + categoryOf(n.type)"
            @click="active = n.id"
            @keydown.up.prevent="move(i, -1)"
            @keydown.down.prevent="move(i, 1)"
          >
            <component :is="icon(n.type)" :size="15" />
          </button>
          <div class="phrase"><Fields :node="n" /></div>
          <span v-if="n.disabledReasons?.length" class="disabled-pill">已停用</span>
          <span
            v-if="['when', 'manual'].includes(n.type) && f.evals.value[n.id]"
            class="eval-badge"
            :class="f.evals.value[n.id].ok ? 'ok' : 'fail'"
          >
            {{ f.evals.value[n.id].value }}
          </span>
          <div class="step-actions">
            <button
              v-if="isContainer(n)"
              type="button"
              class="act-icon"
              :title="f.collapsed.has(n.id) ? '展开' : '折叠'"
              @click.stop="f.toggleCollapse(n.id)"
            >
              <ChevronRight v-if="f.collapsed.has(n.id)" :size="13" />
              <ChevronDown v-else :size="13" />
            </button>
            <template v-if="!rootType(n.type)">
              <button type="button" class="act-icon" :disabled="i === 0" title="上移" @click.stop="move(i, -1)">
                <ArrowUp :size="12" />
              </button>
              <button
                type="button"
                class="act-icon"
                :disabled="i + 1 === list.length"
                title="下移"
                @click.stop="move(i, 1)"
              >
                <ArrowDown :size="12" />
              </button>
              <button type="button" class="act-icon" title="复制" @click.stop="f.duplicate(n)">
                <Copy :size="12" />
              </button>
              <button
                type="button"
                class="act-icon"
                :title="n.disabledReasons?.length ? '启用' : '停用'"
                @click.stop="f.toggleDisable(n)"
              >
                <Eye v-if="n.disabledReasons?.length" :size="12" />
                <EyeOff v-else :size="12" />
              </button>
            </template>
            <button
              v-if="canDeleteRoot(n)"
              type="button"
              class="act-icon remove"
              :class="{ confirming: confirmId === n.id }"
              :title="confirmId === n.id ? '再次点击确认删除' : '删除'"
              @click.stop="requestRemove(n)"
            >
              <span v-if="confirmId === n.id" class="confirm-txt">确认删?</span>
              <X v-else :size="13" />
            </button>
          </div>
        </div>

        <template v-if="!f.collapsed.has(n.id)">
          <div v-for="k in branches(n)" class="nested" :class="'cat-' + categoryOf(n.type)" :key="k">
            <div v-if="k === 'ELSE' || k === 'B'" class="divider">
              <span>{{ k === 'ELSE' ? '否则' : '同时并行' }}</span>
              <button
                v-if="k === 'ELSE'"
                type="button"
                class="branch-mini-btn"
                title="移除否则分支"
                @click="f.toggleElse(n)"
              >
                <X :size="11" />
              </button>
            </div>
            <div v-if="/^DO[1-9]\d*$/.test(k)" class="divider else-if-row">
              <div class="phrase">
                <span class="phrase-text">否则如果</span>
                <span
                  class="operand"
                  :class="{
                    empty: !child(n, 'IF' + k.slice(2)),
                    'is-compound': !!child(n, 'IF' + k.slice(2))?.inputs,
                    'drag-over': f.hoverSlot.value === n.id + ':IF' + k.slice(2),
                    'drop-ready': f.isDraggingExpr.value && !child(n, 'IF' + k.slice(2)),
                  }"
                  @dragover.stop.prevent="f.hoverSlot.value = n.id + ':IF' + k.slice(2)"
                  @dragleave.stop="f.hoverSlot.value === n.id + ':IF' + k.slice(2) && (f.hoverSlot.value = '')"
                  @drop.stop.prevent="f.drop({ parent: n, key: 'IF' + k.slice(2), value: true })"
                >
                  <template v-if="child(n, 'IF' + k.slice(2))">
                    <span
                      class="expr-chip"
                      :class="[
                        'expr-tone-' + exprTone(child(n, 'IF' + k.slice(2))!.type),
                        'expr-d0',
                        { 'is-op': child(n, 'IF' + k.slice(2))?.type === 'logic_operation' },
                      ]"
                    >
                      <Fields
                        :node="child(n, 'IF' + k.slice(2))"
                        :key="child(n, 'IF' + k.slice(2))!.id"
                        :slot-target="{ parent: n, key: 'IF' + k.slice(2), value: true }"
                      />
                      <button
                        type="button"
                        class="expr-del-btn"
                        title="移除此项"
                        aria-label="移除此项"
                        @click.stop="f.removeExprAt({ parent: n, key: 'IF' + k.slice(2), value: true })"
                      >
                        <X :size="10" />
                      </button>
                    </span>
                  </template>
                  <button
                    v-else
                    type="button"
                    class="slotpick-empty"
                    @click.stop="f.choose({ parent: n, key: 'IF' + k.slice(2), value: true })"
                  >
                    <Plus :size="12" />条件
                  </button>
                </span>
              </div>
              <button
                type="button"
                class="branch-mini-btn"
                title="删除此分支"
                @click="f.removeElseIf(n, Number(k.slice(2)))"
              >
                <X :size="11" />
              </button>
            </div>
            <Steps :head="child(n, k)" :parent="n" :branch="k" />
          </div>

          <!-- Return slot for procedures_defreturn -->
          <div v-if="n.type === 'procedures_defreturn'" class="nested return-row cat-var">
            <div class="phrase">
              <span class="phrase-text">返回结果</span>
              <span
                class="operand"
                :class="{
                  empty: !child(n, 'RETURN'),
                  'is-compound': !!child(n, 'RETURN')?.inputs,
                  'drag-over': f.hoverSlot.value === n.id + ':RETURN',
                  'drop-ready': f.isDraggingExpr.value && !child(n, 'RETURN'),
                }"
                @dragover.stop.prevent="f.hoverSlot.value = n.id + ':RETURN'"
                @dragleave.stop="f.hoverSlot.value === n.id + ':RETURN' && (f.hoverSlot.value = '')"
                @drop.stop.prevent="f.drop({ parent: n, key: 'RETURN', value: true })"
              >
                <template v-if="child(n, 'RETURN')">
                  <span
                    class="expr-chip"
                    :class="['expr-tone-' + exprTone(child(n, 'RETURN')!.type), 'expr-d0']"
                  >
                    <Fields
                      :node="child(n, 'RETURN')"
                      :key="child(n, 'RETURN')!.id"
                      :slot-target="{ parent: n, key: 'RETURN', value: true }"
                    />
                    <button
                      type="button"
                      class="expr-del-btn"
                      title="移除此项"
                      aria-label="移除此项"
                      @click.stop="f.removeExprAt({ parent: n, key: 'RETURN', value: true })"
                    >
                      <X :size="10" />
                    </button>
                  </span>
                </template>
                <button
                  v-else
                  type="button"
                  class="slotpick-empty"
                  @click.stop="f.choose({ parent: n, key: 'RETURN', value: true })"
                >
                  <Plus :size="12" />数值 / 条件
                </button>
              </span>
            </div>
          </div>

          <!-- controls_if branch controls -->
          <div v-if="n.type === 'controls_if'" class="if-footer">
            <button type="button" class="branch-add-btn" @click="f.addElseIf(n)">
              <Plus :size="11" />否则如果
            </button>
            <button type="button" class="branch-add-btn" @click="f.toggleElse(n)">
              {{ hasElseBranch(n) ? '移除否则' : '＋ 添加否则' }}
            </button>
          </div>

          <div v-if="isContainer(n) && endLabel(n.type)" class="step-end">{{ endLabel(n.type) }}</div>
        </template>
      </div>

      <!-- Empty flow onboarding dropzone (skip for scene auto-trigger root which triggers the scene directly) -->
      <div
        v-if="!parent && !n.next?.block && f.data.isScene && n.type === 'when'"
        class="scene-auto-note"
      >
        满足上述条件时，将自动触发此场景
      </div>
      <button
        v-else-if="!parent && !n.next?.block && ['when', 'manual'].includes(n.type)"
        type="button"
        class="empty-flow-cta"
        :class="{ 'drop-hot': hoverJoint === jointKey(n, 'next') }"
        @click="f.choose({ parent: n, key: 'next' })"
        @dragover.prevent="onDragOver(n, 'next')"
        @dragleave="onDragLeave(n, 'next')"
        @drop.prevent.stop="onDrop(n, 'next')"
      >
        <Plus :size="15" />
        <span>从右侧点击或拖入操作，开始编排流程</span>
      </button>

      <button
        v-else-if="!['procedures_defnoreturn', 'procedures_defreturn'].includes(n.type)"
        type="button"
        class="joint"
        :class="{
          tail: !n.next?.block && !parent,
          'drop-hot': hoverJoint === jointKey(n, 'next'),
        }"
        :aria-label="!n.next?.block && !parent ? '添加下一步' : '插入到这里'"
        :title="!n.next?.block && !parent ? '添加下一步' : undefined"
        @click="f.choose({ parent: n, key: 'next' })"
        @dragover.prevent="onDragOver(n, 'next')"
        @dragleave="onDragLeave(n, 'next')"
        @drop.prevent.stop="onDrop(n, 'next')"
      >
        <span v-if="!n.next?.block && !parent" class="joint-pill"><Plus :size="14" /></span>
        <span v-else class="joint-pill"><Plus :size="12" />插入到这里</span>
      </button>
    </template>
  </div>
</template>
