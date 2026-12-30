<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue';
import { Check, ChevronDown } from 'lucide-vue-next';
defineOptions({ inheritAttrs: false });
const props = defineProps<{
  modelValue: string;
  options: string[][];
  footerOptions?: string[][];
  placeholder?: string;
  separators?: number[];
}>();
const emit = defineEmits<{ 'update:modelValue': [value: string]; change: [value: string] }>();
const trigger = ref<HTMLButtonElement>();
const menu = ref<HTMLElement>();
const id = useId();
const allOptions = computed(() =>
  props.footerOptions?.length ? [...props.options, ...props.footerOptions] : props.options,
);
const footerStart = computed(() => (props.footerOptions?.length ? props.options.length : -1));
const selected = computed(() => props.options.findIndex(([, v]) => v === props.modelValue));
const opened = ref(false);
const cursor = ref(0);
const teleportTarget = ref<HTMLElement | string>('body');
let listeners: AbortController | undefined;

function close(restore = false) {
  listeners?.abort();
  opened.value = false;
  if (restore) trigger.value?.focus({ preventScroll: true });
}
function move(i: number) {
  const list = menu.value;
  if (!list) return;
  cursor.value = Math.max(0, Math.min(i, allOptions.value.length - 1));
  const item = list.children[cursor.value] as HTMLElement;
  if (!item) return;
  if (item.offsetTop < list.scrollTop + 5) list.scrollTop = item.offsetTop - 5;
  else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight - 5)
    list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight + 5;
}
async function open() {
  if (opened.value || !allOptions.value.length) return;
  const dialog = trigger.value?.closest('dialog') as HTMLElement | null;
  teleportTarget.value = dialog ?? 'body';
  opened.value = true;
  await nextTick();
  const list = menu.value,
    button = trigger.value;
  if (!list || !button) return;
  const r = button.getBoundingClientRect();
  const offsetHost =
    dialog && getComputedStyle(dialog).backdropFilter !== 'none'
      ? dialog.getBoundingClientRect()
      : dialog && getComputedStyle(dialog).transform !== 'none'
        ? dialog.getBoundingClientRect()
        : { left: 0, top: 0 };
  const below = innerHeight - r.bottom - 14,
    above = r.top - 14;
  const up = below < Math.min(300, list.scrollHeight) && above > below;
  list.style.minWidth = Math.min(innerWidth - 16, Math.max(r.width, 168)) + 'px';
  list.style.maxHeight = Math.min(300, Math.max(100, up ? above : below)) + 'px';
  const viewLeft = Math.max(8, Math.min(r.left, innerWidth - list.offsetWidth - 8));
  const viewTop = up ? Math.max(8, r.top - list.offsetHeight - 6) : r.bottom + 6;
  list.style.left = viewLeft - offsetHost.left + 'px';
  list.style.top = viewTop - offsetHost.top + 'px';
  move(Math.max(0, selected.value));
  listeners = new AbortController();
  const opts = { capture: true, signal: listeners.signal };
  const outside = (e: Event) => {
    if (!list.contains(e.target as Node) && !button.contains(e.target as Node)) close();
  };
  document.addEventListener('pointerdown', outside, opts);
  document.addEventListener('focusin', outside, opts);
  document.addEventListener('scroll', (e) => {
    if (!list.contains(e.target as Node)) close();
  }, opts);
  window.addEventListener('resize', () => close(), opts);
  window.addEventListener('blur', () => close(), opts);
}
function pick(value: string) {
  const isFooter = props.footerOptions?.some(([, v]) => v === value) ?? false;
  close(true);
  if (!isFooter) emit('update:modelValue', value);
  emit('change', value);
}
function key(e: KeyboardEvent) {
  if (!opened.value) {
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      open();
    }
    return;
  }
  if (e.key === 'Tab') {
    close();
    return;
  }
  const actions: Record<string, () => void> = {
    ArrowDown: () => move(cursor.value + 1),
    ArrowUp: () => move(cursor.value - 1),
    Home: () => move(0),
    End: () => move(allOptions.value.length - 1),
    Enter: () => pick(allOptions.value[cursor.value][1]),
    ' ': () => pick(allOptions.value[cursor.value][1]),
    Escape: () => close(true),
  };
  if (Object.hasOwn(actions, e.key)) {
    e.preventDefault();
    e.stopPropagation();
    actions[e.key]();
  }
}
onBeforeUnmount(() => close());
</script>
<template>
  <button
    ref="trigger"
    v-bind="$attrs"
    type="button"
    class="glass-choice"
    aria-haspopup="listbox"
    :aria-expanded="opened"
    :aria-controls="opened ? id : undefined"
    :aria-activedescendant="opened ? id + '-' + cursor : undefined"
    role="combobox"
    @keydown="key"
    @click.stop="opened ? close() : open()"
  >
    <span>{{ options[selected]?.[0] ?? (modelValue || placeholder || '—') }}</span><ChevronDown
      :size="13"
      aria-hidden="true"
    />
  </button>
  <Teleport :to="teleportTarget">
    <Transition name="pop">
      <div v-if="opened" ref="menu" :id="id" class="glass-popover-menu studio-options" role="listbox">
        <button
          v-for="([label, value], i) in allOptions"
          :key="value"
          :id="id + '-' + i"
          type="button"
          tabindex="-1"
          role="option"
          class="popover-item"
          :class="{
            'is-active': selected === i,
            'is-current': cursor === i,
            'group-start': separators?.includes(i) || i === footerStart,
            'is-footer': footerStart >= 0 && i >= footerStart,
          }"
          :aria-selected="selected === i"
          @pointermove="cursor = i"
          @mousedown.prevent
          @click.stop="pick(value)"
        >
          <span class="popover-check"><Check :size="14" /></span><span>{{ label }}</span>
        </button>
      </div>
    </Transition>
  </Teleport>
</template>
<style>
.glass-choice {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  line-height: 1.25;
}
.glass-choice span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.glass-choice svg {
  flex: none;
  opacity: 0.72;
  transition: transform 0.16s ease;
}
.glass-choice[aria-expanded='true'] svg {
  transform: rotate(180deg);
}
.studio-options {
  width: max-content;
  max-width: min(320px, calc(100vw - 16px));
  padding: 6px;
  box-sizing: border-box;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--glass-border-strong) transparent;
  background-color: var(--glass-tag-bg);
}
.studio-options .popover-item {
  min-height: 32px;
  height: auto;
  padding-block: 5px;
  line-height: 1.38;
  overflow-wrap: anywhere;
}
.studio-options .popover-check {
  flex: none;
}
.studio-options .group-start {
  position: relative;
  margin-top: 8px;
}
.studio-options .group-start::before {
  content: '';
  position: absolute;
  inset: -4px 6px auto;
  height: 1px;
  background: var(--glass-border-strong);
}
.studio-options .is-current {
  background: var(--glass-pill);
}
.studio-options .is-footer {
  font-size: 0.78rem;
  color: var(--glass-sub);
}
.studio-options .is-footer .popover-check {
  display: none;
}
</style>
