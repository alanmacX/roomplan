<script setup lang="ts">
import GlassSelect from './GlassSelect.vue';
import { computed, inject, ref } from 'vue';
import { child, indexWorkspace } from '../../shared/program.ts';
import { exprTone, inferValueSpec, isCompound, labels, setCleanDragImage, uid, type Flow, type Target, type ValueSpec } from './flow.ts';
import { Plus, Clock3, X } from 'lucide-vue-next';

const props = defineProps<{ node: any; slotTarget?: Target; depth?: number }>();
const n = props.node;
const depth = computed(() => props.depth ?? 0);
const f = inject<Flow>('flow')!;
const spec = f.defs[n.type];
const delay = ref(!!n.fields?.DELAY);
const fields = computed(() => n.fields ?? {});
const evalInfo = computed(() => f.evals.value[n.id]);

const slotFooterOptions = computed(() =>
  props.slotTarget
    ? [
        ['⇄ 更换为其他条件 / 函数…', '__replace'],
        ['× 清空此项', '__clear'],
      ]
    : undefined,
);

const params = computed(() => {
  const all = [...f.procedures.value, ...f.returnProcedures.value];
  return all.find((b) => b.fields?.NAME === n.extraState?.name)?.extraState?.params ?? [];
});

const pieces = computed(() => {
  const args = spec.args0;
  const parts = spec.message0
    .split(/(%\d+)/)
    .map((s) => (s.startsWith('%') ? args[Number(s.slice(1)) - 1] : s.trim()))
    .filter(Boolean);
  if (n.type === 'procedures_callnoreturn' || n.type === 'procedures_callreturn')
    params.value.forEach((p, i) => parts.push(p.name, { type: 'input_value', name: 'ARG' + i }));
  if (n.type === 'text_join')
    for (let i = 2; i < (n.extraState?.itemCount ?? 2); i++)
      parts.push('+', { type: 'input_value', name: 'ADD' + i });
  if (f.data.isScene && ['set_device', 'set_group', 'device_multi'].includes(n.type))
    parts.push({ type: 'field_number', name: 'DELAY' });
  return parts;
});

const condSlotKey = computed(() => {
  if (['when', 'wait_until', 'guard'].includes(n.type)) return 'IF';
  if (n.type === 'controls_if') return 'IF0';
  return '';
});

function deviceFor(id?: string) {
  return f.data.devicesList.find((d) => d.id === id);
}

function capMetaFor(node: any, cap: string) {
  if (node.type === 'set_group') {
    const devices = f.data.devicesList.filter(
      (d) => !d.high && d.type !== 'lock' && (node.fields?.ROLE === 'all' || d.roles?.includes(node.fields?.ROLE)),
    );
    const match = devices.find((d) => Object.hasOwn(d.caps, cap));
    return { domain: match?.caps?.[cap], meta: match?.meta?.[cap] };
  }
  const d = deviceFor(node.fields?.ID);
  return { domain: d?.caps?.[cap], meta: d?.meta?.[cap] };
}

function isSimpleLiteral(b?: any) {
  return !!b && ['logic_boolean', 'math_number', 'text'].includes(b.type);
}

function isSmartCapSlot(slotName: string) {
  if (n.type === 'set_device' || n.type === 'set_group') return slotName === 'VALUE';
  if (n.type === 'device_multi') return slotName.startsWith('VAL_');
  return false;
}

function smartCapKey(slotName: string) {
  return n.type === 'device_multi' ? slotName.slice(4) : fields.value.CAP;
}

function smartSpec(slotName: string) {
  const cap = smartCapKey(slotName);
  const { domain, meta } = capMetaFor(n, cap);
  if (!domain) return null;
  if (meta?.kind === 'bool' || typeof domain[0] === 'boolean') {
    return {
      kind: 'bool',
      cap,
      trueLabel: meta?.true_label || '开启',
      falseLabel: meta?.false_label || '关闭',
    };
  }
  if (meta?.kind === 'enum' || (Array.isArray(domain) && typeof domain[0] === 'string')) {
    return {
      kind: 'enum',
      cap,
      options: (meta?.options ?? domain).map((x: string) => [x, x]),
    };
  }
  if (meta?.kind === 'range' || (Array.isArray(domain) && typeof domain[0] === 'number')) {
    const baseMin = meta?.min ?? domain[0];
    const baseMax = meta?.max ?? domain[1];
    const step = meta?.step ?? (cap === 'target' ? 0.5 : 1);
    const isRel =
      (n.type === 'set_device' || n.type === 'set_group') &&
      slotName === 'VALUE' &&
      (fields.value.OP === 'inc' || fields.value.OP === 'dec');
    if (isRel) {
      const span = Math.max(step, baseMax - baseMin);
      return {
        kind: 'range',
        cap,
        min: step,
        max: Math.max(step * 10, Math.round((span / 2) / step) * step),
        step,
        unit: meta?.unit ?? '',
        isRel: true,
        defaultVal: cap === 'target' ? 2 : cap === 'level' || cap === 'position' ? 10 : step,
      };
    }
    return {
      kind: 'range',
      cap,
      min: baseMin,
      max: baseMax,
      step,
      unit: meta?.unit ?? '',
      isRel: false,
      defaultVal: meta?.default ?? baseMin,
    };
  }
  return null;
}

function isNumericCapNode() {
  if (!['set_device', 'set_group'].includes(n.type)) return false;
  const { domain, meta } = capMetaFor(n, fields.value.CAP);
  return !!domain && (meta?.kind === 'range' || (Array.isArray(domain) && typeof domain[0] === 'number'));
}

function compareSpec(slotName: string): ValueSpec | null {
  if (n.type === 'logic_compare' && slotName === 'B') return inferValueSpec(child(n, 'A'), f.data);
  if (n.type === 'changed_to' && slotName === 'B') return inferValueSpec(child(n, 'A'), f.data);
  if (n.type === 'between' && (slotName === 'MIN' || slotName === 'MAX'))
    return inferValueSpec(child(n, 'VALUE'), f.data);
  return null;
}

function compareLiteralValue(slotName: string, specInfo: ValueSpec) {
  const b = child(n, slotName);
  if (!b) return specInfo.defaultVal;
  if (specInfo.kind === 'bool') return b.fields?.BOOL === 'TRUE' || b.fields?.BOOL === true;
  if (specInfo.kind === 'number') return Number(b.fields?.NUM ?? specInfo.defaultVal ?? 0);
  return String(b.fields?.TEXT ?? specInfo.defaultVal ?? '');
}

function updateCompareVal(slotName: string, specInfo: ValueSpec, raw: any, commit = true) {
  const apply = () => {
    let block: any;
    if (specInfo.kind === 'bool') {
      block = { id: uid(), type: 'logic_boolean', fields: { BOOL: raw ? 'TRUE' : 'FALSE' } };
    } else if (specInfo.kind === 'number') {
      const num = Number(raw);
      if (!Number.isFinite(num)) return;
      block = { id: uid(), type: 'math_number', fields: { NUM: num } };
    } else {
      block = { id: uid(), type: 'text', fields: { TEXT: String(raw) } };
    }
    f.put({ parent: n, key: slotName }, block);
  };
  if (commit) f.commit(apply);
  else apply();
}

function onExprDragStart(event: DragEvent, exprNode: any) {
  if (!exprNode) return;
  const el = event.target as HTMLElement;
  if (el.closest('input, button, select')) {
    event.preventDefault();
    return;
  }
  f.drag.value = exprNode.id;
  event.dataTransfer?.setData('text/plain', exprNode.id);
  setCleanDragImage(event, labels[exprNode.type] || exprNode.type, exprTone(exprNode.type) === 'var' ? 'var' : exprTone(exprNode.type) === 'math' ? 'action' : exprTone(exprNode.type) === 'logic' ? 'control' : exprTone(exprNode.type) === 'trigger' ? 'trigger' : 'condition');
}

function canShowExprDel(exprNode: any, slotName: string) {
  if (!exprNode) return false;
  if (exprNode.type === 'logic_operation' && (child(exprNode, 'A') || child(exprNode, 'B'))) return false;
  if (n.type === 'logic_compare' && slotName === 'B' && ['math_number', 'text'].includes(exprNode.type)) return false;
  return true;
}

function previewSmartVal(slotName: string, specInfo: any, raw: any) {
  let block: any;
  if (specInfo.kind === 'bool') {
    block = { id: uid(), type: 'logic_boolean', fields: { BOOL: raw ? 'TRUE' : 'FALSE' } };
  } else if (specInfo.kind === 'range') {
    const num = Number(raw);
    if (!Number.isFinite(num)) return;
    block = { id: uid(), type: 'math_number', fields: { NUM: num } };
  } else {
    block = { id: uid(), type: 'text', fields: { TEXT: String(raw) } };
  }
  f.put({ parent: n, key: slotName }, block);
}

function updateSmartVal(slotName: string, specInfo: any, raw: any) {
  f.commit(() => previewSmartVal(slotName, specInfo, raw));
}

function smartLiteralValue(slotName: string, specInfo: any) {
  const b = child(n, slotName);
  if (!b) return specInfo.kind === 'bool' ? true : specInfo.kind === 'range' ? specInfo.min : specInfo.options?.[0]?.[1];
  if (specInfo.kind === 'bool') return b.fields?.BOOL === 'TRUE' || b.fields?.BOOL === true;
  if (specInfo.kind === 'range') return Number(b.fields?.NUM ?? specInfo.min);
  return String(b.fields?.TEXT ?? '');
}

function toggleExprMode(slotName: string) {
  const cur = child(n, slotName);
  if (isSimpleLiteral(cur)) {
    f.choose({ parent: n, key: slotName, value: true });
  } else {
    const info = smartSpec(slotName);
    if (!info) return;
    updateSmartVal(
      slotName,
      info,
      info.kind === 'bool' ? true : info.kind === 'range' ? info.min : info.options?.[0]?.[1],
    );
  }
}

const multiCaps = computed<string[]>(() => (n.type === 'device_multi' ? n.extraState?.caps ?? [] : []));
const availableMultiCaps = computed(() => {
  if (n.type !== 'device_multi') return [];
  const d = deviceFor(fields.value.ID);
  if (!d) return [];
  return Object.keys(d.caps)
    .filter((k) => k !== 'locked' && !multiCaps.value.includes(k))
    .map((k) => [d.meta?.[k]?.label || k, k]);
});
function capLabel(cap: string) {
  return deviceFor(fields.value.ID)?.meta?.[cap]?.label || cap;
}

function options(a) {
  if (n.type === 'meter' && a.name === 'KEY') {
    let opts = a.options;
    if (!f.data.devices[fields.value.ID]?.capacity) opts = opts.filter(([, k]) => k !== 'battery');
    if (fields.value.ID !== '*') opts = opts.filter(([, k]) => k !== 'budget_pct');
    return opts;
  }
  if (n.type === 'set_group' && a.name === 'CAP') {
    const devices = f.data.devicesList.filter(
      (d) =>
        !d.high &&
        !d.readonly &&
        d.type !== 'lock' &&
        d.type !== 'sensor' &&
        (fields.value.ROLE === 'all' || d.roles?.includes(fields.value.ROLE)),
    );
    if (devices.length === 0) return a.options;
    return a.options.filter(([, k]) => devices.some((d) => Object.hasOwn(d.caps, k)));
  }
  if (a.type === 'var') return f.variables.value.map((v) => [v.name, v.id]);
  if (a.type === 'call') return f.procedures.value.map((v) => [v.fields!.NAME, v.fields!.NAME]);
  if (a.type === 'call_ret') return f.returnProcedures.value.map((v) => [v.fields!.NAME, v.fields!.NAME]);
  if (a.name === 'CAP' && n.type !== 'set_group') {
    const d = deviceFor(fields.value.ID);
    if (d) {
      if (n.type === 'read_device') {
        const rc = d.readCaps ?? d.caps ?? {};
        const rm = d.readMeta ?? d.meta ?? {};
        return Object.keys(rc).map((k) => [rm?.[k]?.label ?? d.meta?.[k]?.label ?? k, k]);
      }
      const keys =
        ['step_device', 'ramp_device'].includes(n.type)
          ? Object.keys(d.caps).filter((k) => typeof d.caps[k]?.[0] === 'number')
          : Object.keys(d.caps);
      return keys.map((k) => [d.meta?.[k]?.label ?? k, k]);
    }
  }
  return a.options;
}

function val(a) {
  if (a.name === 'HOUR') {
    const mins = Math.round(Number(fields.value.HOUR ?? 0) * 60) % 1440;
    return [Math.floor(mins / 60), mins % 60].map((x) => String(x).padStart(2, '0')).join(':');
  }
  if (a.type === 'var') return fields.value.VAR?.id;
  if (a.type === 'call' || a.type === 'call_ret') return n.extraState?.name;
  if (a.name === 'DELAY') return fields.value.DELAY ?? 0;
  return fields.value[a.name];
}

function change(a, e) {
  let v = typeof e === 'string' ? e : e.target.value;
  if (props.slotTarget && v === '__replace') {
    f.choose(props.slotTarget);
    return;
  }
  if (props.slotTarget && v === '__clear') {
    f.removeExprAt(props.slotTarget);
    return;
  }
  if ((a.type === 'time' || a.name === 'HOUR') && !v) {
    if (e.target) e.target.value = val(a);
    return;
  }
  if (a.name === 'HOUR') v = Number(v.slice(0, 2)) + Number(v.slice(3)) / 60;
  if (a.type === 'field_number') {
    if (v === '' || !Number.isFinite(+v)) return;
    v = +v;
  }
  if (
    ['procedures_defnoreturn', 'procedures_defreturn'].includes(n.type) &&
    (!String(v).trim() ||
      [...f.procedures.value, ...f.returnProcedures.value].some((b) => b.id !== n.id && b.fields?.NAME === v))
  ) {
    if (e.target) e.target.value = val(a);
    return;
  }
  f.commit(() => {
    if (a.type === 'var' && v === '__add') {
      const id = uid();
      (f.doc.value.variables ??= []).push({ id, name: '变量 ' + (f.variables.value.length + 1) });
      v = id;
    }
    if (a.type === 'call' || a.type === 'call_ret') {
      n.extraState.name = v;
      return;
    }
    if (['procedures_defnoreturn', 'procedures_defreturn'].includes(n.type))
      for (const b of indexWorkspace(f.doc.value).values())
        if (
          ['procedures_callnoreturn', 'procedures_callreturn'].includes(b.type) &&
          b.extraState.name === fields.value.NAME
        )
          b.extraState.name = v;
    (n.fields ??= {})[a.name] = a.type === 'var' ? { id: v } : v;
    if (n.type === 'meter' && a.name === 'ID') {
      if (n.fields.KEY === 'battery' && !f.data.devices[v]?.capacity) n.fields.KEY = 'watts';
      if (n.fields.KEY === 'budget_pct' && v !== '*') n.fields.KEY = 'kwh';
    }
    if (n.type === 'device_multi' && a.name === 'ID') {
      const d = deviceFor(v);
      const firstCap = Object.keys(d?.caps ?? {})[0];
      n.extraState = { caps: firstCap ? [firstCap] : [] };
      n.inputs = firstCap ? { ['VAL_' + firstCap]: { block: f.makeLiteralForCap(d.caps[firstCap]) } } : {};
    }
    if (['step_device', 'ramp_device'].includes(n.type) && a.name === 'ID') {
      const d = deviceFor(v);
      const numCap = Object.keys(d?.caps ?? {}).find((k) => typeof d.caps[k]?.[0] === 'number');
      if (numCap) n.fields.CAP = numCap;
    }
    if (n.type === 'read_device' && a.name === 'ID') {
      const d = deviceFor(v);
      const caps = Object.keys(d?.readCaps ?? d?.caps ?? {});
      if (caps.length && !caps.includes(n.fields.CAP)) n.fields.CAP = caps[0];
    }
    if (n.type === 'set_group' && a.name === 'ROLE') {
      const caps = options(spec.args0.find((x) => x.name === 'CAP'));
      if (!caps.some(([, key]) => key === n.fields.CAP)) n.fields.CAP = caps[0]?.[1] ?? 'power';
    }
    if (a.name === 'ID' && n.type === 'set_device') {
      const caps = deviceFor(v)?.caps ?? {};
      if (!(n.fields.CAP in caps)) n.fields.CAP = Object.keys(caps)[0];
    }
    if (['CAP', 'ID', 'ROLE'].includes(a.name) && ['set_device', 'set_group'].includes(n.type)) {
      const { domain, meta } = capMetaFor(n, n.fields.CAP);
      const isNum = !!domain && (meta?.kind === 'range' || typeof domain[0] === 'number');
      if (!isNum) n.fields.OP = 'set';
      const current = child(n, 'VALUE');
      if (domain?.length && current && isSimpleLiteral(current)) {
        const option = domain[0];
        const type =
          typeof option === 'boolean' ? 'logic_boolean' : typeof option === 'number' ? 'math_number' : 'text';
        if (current.type !== type || (type === 'text' && !domain.includes(current.fields?.TEXT))) {
          f.put({ parent: n, key: 'VALUE' }, f.makeLiteralForCap(domain));
        }
      }
    }
    if (a.name === 'OP' && ['set_device', 'set_group'].includes(n.type)) {
      const { domain, meta } = capMetaFor(n, n.fields.CAP);
      const current = child(n, 'VALUE');
      if (domain && typeof domain[0] === 'number' && (!current || isSimpleLiteral(current))) {
        const numBlock = { id: uid(), type: 'math_number', fields: { NUM: 0 } };
        if (v === 'inc' || v === 'dec') {
          numBlock.fields.NUM = n.fields.CAP === 'target' ? 2 : n.fields.CAP === 'level' || n.fields.CAP === 'position' ? 10 : meta?.step ?? 1;
        } else {
          numBlock.fields.NUM = meta?.default ?? domain[0];
        }
        f.put({ parent: n, key: 'VALUE' }, numBlock);
      }
    }
  });
}

function addParam() {
  f.commit(() => {
    const list = ((n.extraState ??= {}).params ??= []);
    const p = { name: '参数 ' + (list.length + 1), id: uid() };
    list.push(p);
    (f.doc.value.variables ??= []).push(p);
  });
}
function rename(id: string, e) {
  const v = e.target.value.trim();
  if (!v) return;
  f.renameVar(id, v);
}

function emptyLabel(slotName: string) {
  const check = f.expectedCheck({ parent: n, key: slotName, value: true });
  if (check === 'Boolean') return '条件';
  if (check === 'Number') return '数值';
  return '选择';
}

const formatEval = (v: any) => {
  if (typeof v === 'boolean') return v ? '✓ 真' : '✕ 假';
  if (typeof v === 'number') return Number(v.toFixed(2));
  return String(v);
};

const size = (v: any) =>
  Math.min(
    18,
    Math.max(2.2, [...String(v ?? '')].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? 1 : 0.62), 0) + 1.2),
  ) + 'em';
</script>
<template>
  <template v-for="(a, i) in pieces" :key="i">
    <span v-if="typeof a === 'string'" class="phrase-text">{{ a }}</span>
    <template v-else-if="a.type === 'input_value'">
      <!-- Smart capability control for set_device / set_group when value is a simple literal -->
      <span
        v-if="isSmartCapSlot(a.name) && smartSpec(a.name) && (!child(n, a.name) || isSimpleLiteral(child(n, a.name)))"
        class="smart-val"
        :class="{ 'slot-drop-hot': f.hoverSlot.value === n.id + ':' + a.name }"
        @dragover.stop.prevent="f.hoverSlot.value = n.id + ':' + a.name"
        @dragleave="f.hoverSlot.value === n.id + ':' + a.name && (f.hoverSlot.value = '')"
        @drop.stop.prevent="f.drop({ parent: n, key: a.name, value: true })"
      >
        <template v-if="smartSpec(a.name)!.kind === 'bool'">
          <button
            type="button"
            class="smart-toggle"
            :class="{ on: smartLiteralValue(a.name, smartSpec(a.name)) }"
            @click="updateSmartVal(a.name, smartSpec(a.name), !smartLiteralValue(a.name, smartSpec(a.name)))"
          >
            {{
              smartLiteralValue(a.name, smartSpec(a.name))
                ? smartSpec(a.name)!.trueLabel
                : smartSpec(a.name)!.falseLabel
            }}
          </button>
        </template>
        <template v-else-if="smartSpec(a.name)!.kind === 'enum'">
          <GlassSelect
            class="token smart-enum"
            :model-value="String(smartLiteralValue(a.name, smartSpec(a.name)))"
            :options="smartSpec(a.name)!.options"
            @change="updateSmartVal(a.name, smartSpec(a.name), $event)"
          />
        </template>
        <template v-else-if="smartSpec(a.name)!.kind === 'range'">
          <input
            type="range"
            class="smart-range"
            :min="smartSpec(a.name)!.min"
            :max="smartSpec(a.name)!.max"
            :step="smartSpec(a.name)!.step"
            :value="smartLiteralValue(a.name, smartSpec(a.name))"
            @input="previewSmartVal(a.name, smartSpec(a.name), ($event.target as HTMLInputElement).value)"
            @change="updateSmartVal(a.name, smartSpec(a.name), ($event.target as HTMLInputElement).value)"
          />
          <input
            type="number"
            class="inline smart-num"
            :min="smartSpec(a.name)!.min"
            :max="smartSpec(a.name)!.max"
            :step="smartSpec(a.name)!.step"
            :value="smartLiteralValue(a.name, smartSpec(a.name))"
            @change="updateSmartVal(a.name, smartSpec(a.name), ($event.target as HTMLInputElement).value)"
          />
          <small v-if="smartSpec(a.name)!.unit" class="unit">{{ smartSpec(a.name)!.unit }}</small>
        </template>
        <button
          type="button"
          class="fx-btn"
          title="切换为表达式/变量"
          @click.stop="toggleExprMode(a.name)"
        >
          ƒx
        </button>
      </span>
      <!-- Auto-unit matched RHS input for logic_compare / between / changed_to -->
      <span
        v-else-if="compareSpec(a.name) && (!child(n, a.name) || isSimpleLiteral(child(n, a.name)))"
        class="smart-val compare-smart"
        :class="{ 'slot-drop-hot': f.hoverSlot.value === n.id + ':' + a.name }"
        @dragover.stop.prevent="f.hoverSlot.value = n.id + ':' + a.name"
        @dragleave="f.hoverSlot.value === n.id + ':' + a.name && (f.hoverSlot.value = '')"
        @drop.stop.prevent="f.drop({ parent: n, key: a.name, value: true })"
      >
        <template v-if="compareSpec(a.name)!.kind === 'bool'">
          <button
            type="button"
            class="smart-toggle"
            :class="{ on: compareLiteralValue(a.name, compareSpec(a.name)!) }"
            @click="updateCompareVal(a.name, compareSpec(a.name)!, !compareLiteralValue(a.name, compareSpec(a.name)!))"
          >
            {{ compareLiteralValue(a.name, compareSpec(a.name)!) ? '是 / 开启' : '否 / 关闭' }}
          </button>
        </template>
        <template v-else-if="compareSpec(a.name)!.kind === 'enum'">
          <GlassSelect
            class="token smart-enum"
            :model-value="String(compareLiteralValue(a.name, compareSpec(a.name)!))"
            :options="compareSpec(a.name)!.options ?? []"
            @change="updateCompareVal(a.name, compareSpec(a.name)!, $event)"
          />
        </template>
        <template v-else-if="compareSpec(a.name)!.kind === 'number'">
          <input
            type="number"
            class="inline smart-num auto-unit-num"
            :step="compareSpec(a.name)!.step ?? 1"
            :value="compareLiteralValue(a.name, compareSpec(a.name)!)"
            @change="updateCompareVal(a.name, compareSpec(a.name)!, ($event.target as HTMLInputElement).value)"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
          />
          <small v-if="compareSpec(a.name)!.unit" class="unit auto-unit-badge">{{ compareSpec(a.name)!.unit }}</small>
        </template>
        <button
          type="button"
          class="fx-btn"
          title="切换为公式或变量"
          @click.stop="f.choose({ parent: n, key: a.name, value: true })"
        >
          ƒx
        </button>
      </span>
      <!-- Clean natural-language expression slot -->
      <span
        v-else
        class="operand"
        :class="{
          empty: !child(n, a.name),
          'is-nested-group': depth > 0 && isCompound(child(n, a.name)),
          'slot-drop-hot': f.hoverSlot.value === n.id + ':' + a.name,
        }"
        @dragover.stop.prevent="f.hoverSlot.value = n.id + ':' + a.name"
        @dragleave="f.hoverSlot.value === n.id + ':' + a.name && (f.hoverSlot.value = '')"
        @drop.stop.prevent="f.drop({ parent: n, key: a.name, value: true })"
        @contextmenu.prevent.stop="child(n, a.name) && f.choose({ parent: n, key: a.name, value: true })"
      >
        <template v-if="child(n, a.name)">
          <span
            class="expr-chip"
            :class="[
              'expr-tone-' + exprTone(child(n, a.name)!.type),
              'expr-d' + (depth % 4),
              { 'is-op': child(n, a.name)?.type === 'logic_operation' },
            ]"
            draggable="true"
            @dragstart.stop="onExprDragStart($event, child(n, a.name))"
            @dragend="
              f.drag.value = '';
              f.hoverSlot.value = '';
              f.hoverJoint.value = '';
              f.hoverStep.value = null;
            "
          >
            <Fields
              :node="child(n, a.name)"
              :key="child(n, a.name)!.id"
              :slot-target="{ parent: n, key: a.name, value: true }"
              :depth="depth + (isCompound(child(n, a.name)) ? 1 : 0)"
            />
            <button
              v-if="canShowExprDel(child(n, a.name), a.name)"
              type="button"
              class="expr-del-btn"
              title="移除此项"
              aria-label="移除此项"
              @click.stop="f.removeExprAt({ parent: n, key: a.name, value: true })"
            >
              <X :size="10" />
            </button>
          </span>
          <button
            v-if="isSmartCapSlot(a.name) && smartSpec(a.name)"
            type="button"
            class="fx-btn active"
            title="切回快捷控件"
            @click.stop="toggleExprMode(a.name)"
          >
            #
          </button>
          <button
            v-else-if="compareSpec(a.name)"
            type="button"
            class="fx-btn active"
            title="切回数值输入"
            @click.stop="updateCompareVal(a.name, compareSpec(a.name)!, compareSpec(a.name)!.defaultVal)"
          >
            #
          </button>
        </template>
        <button
          v-else
          type="button"
          class="slotpick-empty"
          @click.stop="f.choose({ parent: n, key: a.name, value: true })"
        >
          <Plus :size="12" />{{ emptyLabel(a.name) }}
        </button>
      </span>
    </template>
    <input
      v-else-if="a.type === 'time' || a.name === 'HOUR'"
      class="inline"
      type="time"
      required
      :value="val(a)"
      @change="change(a, $event)"
    />
    <span
      v-else-if="a.name === 'OP' && ['set_device', 'set_group'].includes(n.type) && !isNumericCapNode()"
      class="phrase-text"
    >
      设为
    </span>
    <GlassSelect
      class="token"
      :class="{ 'op-rel-select': a.name === 'OP' && ['set_device', 'set_group'].includes(n.type) && fields.OP !== 'set' }"
      v-else-if="a.options || a.type === 'var' || a.type === 'call' || a.type === 'call_ret'"
      :model-value="val(a) ?? (a.name === 'OP' && ['set_device', 'set_group'].includes(n.type) ? 'set' : undefined)"
      :options="a.type === 'var' ? [...options(a), ['＋ 新建变量', '__add']] : options(a)"
      :footer-options="slotFooterOptions"
      @change="change(a, $event)"
    />
    <template v-else-if="a.type.startsWith('field_')">
      <button v-if="a.name === 'DELAY'" type="button" @click="delay = !delay" class="clock" title="延迟执行">
        <Clock3 :size="13" />
      </button>
      <input
        v-if="a.name !== 'DELAY' || delay"
        class="inline"
        :type="a.type === 'field_number' ? 'number' : 'text'"
        :style="{ width: size(val(a)) }"
        :placeholder="n.type === 'text' ? '文本' : ''"
        :value="val(a)"
        @change="change(a, $event)"
        @keydown.enter="($event.target as HTMLInputElement).blur()"
      />
      <button
        v-if="props.slotTarget && ['math_number', 'text'].includes(n.type)"
        type="button"
        class="fx-btn lit-fx"
        title="更换为表达式或变量"
        @click.stop="f.choose(props.slotTarget)"
      >
        ƒx
      </button>
      <small v-if="a.name === 'DELAY' && delay" class="unit">秒后</small>
    </template>
  </template>

  <!-- 1-click natural condition chaining -->
  <button
    v-if="condSlotKey && child(n, condSlotKey)"
    type="button"
    class="add-cond-btn"
    title="追加条件（且 / 或）"
    @click.stop="f.wrap({ parent: n, key: condSlotKey, value: true }, 'logic_operation', 'AND')"
  >
    <Plus :size="11" />且
  </button>

  <!-- Multi-capability editor chips for device_multi -->
  <template v-if="n.type === 'device_multi'">
    <div class="multi-caps">
      <div v-for="cap in multiCaps" :key="cap" class="multi-cap-chip">
        <span class="multi-cap-lbl">{{ capLabel(cap) }}</span>
        <template v-if="smartSpec('VAL_' + cap) && (!child(n, 'VAL_' + cap) || isSimpleLiteral(child(n, 'VAL_' + cap)))">
          <button
            v-if="smartSpec('VAL_' + cap)!.kind === 'bool'"
            type="button"
            class="smart-toggle"
            :class="{ on: smartLiteralValue('VAL_' + cap, smartSpec('VAL_' + cap)) }"
            @click="updateSmartVal('VAL_' + cap, smartSpec('VAL_' + cap), !smartLiteralValue('VAL_' + cap, smartSpec('VAL_' + cap)))"
          >
            {{
              smartLiteralValue('VAL_' + cap, smartSpec('VAL_' + cap))
                ? smartSpec('VAL_' + cap)!.trueLabel
                : smartSpec('VAL_' + cap)!.falseLabel
            }}
          </button>
          <GlassSelect
            v-else-if="smartSpec('VAL_' + cap)!.kind === 'enum'"
            class="token smart-enum"
            :model-value="String(smartLiteralValue('VAL_' + cap, smartSpec('VAL_' + cap)))"
            :options="smartSpec('VAL_' + cap)!.options"
            @change="updateSmartVal('VAL_' + cap, smartSpec('VAL_' + cap), $event)"
          />
          <template v-else-if="smartSpec('VAL_' + cap)!.kind === 'range'">
            <input
              type="range"
              class="smart-range"
              :min="smartSpec('VAL_' + cap)!.min"
              :max="smartSpec('VAL_' + cap)!.max"
              :step="smartSpec('VAL_' + cap)!.step"
              :value="smartLiteralValue('VAL_' + cap, smartSpec('VAL_' + cap))"
              @input="previewSmartVal('VAL_' + cap, smartSpec('VAL_' + cap), ($event.target as HTMLInputElement).value)"
              @change="updateSmartVal('VAL_' + cap, smartSpec('VAL_' + cap), ($event.target as HTMLInputElement).value)"
            />
            <input
              type="number"
              class="inline smart-num"
              :min="smartSpec('VAL_' + cap)!.min"
              :max="smartSpec('VAL_' + cap)!.max"
              :step="smartSpec('VAL_' + cap)!.step"
              :value="smartLiteralValue('VAL_' + cap, smartSpec('VAL_' + cap))"
              @change="updateSmartVal('VAL_' + cap, smartSpec('VAL_' + cap), ($event.target as HTMLInputElement).value)"
            />
            <small v-if="smartSpec('VAL_' + cap)!.unit" class="unit">{{ smartSpec('VAL_' + cap)!.unit }}</small>
          </template>
          <button type="button" class="fx-btn" title="切换为表达式" @click.stop="toggleExprMode('VAL_' + cap)">ƒx</button>
        </template>
        <span
          v-else
          class="operand"
          :class="{
            empty: !child(n, 'VAL_' + cap),
            'is-nested-group': isCompound(child(n, 'VAL_' + cap)),
            'drag-over': f.hoverSlot.value === n.id + ':VAL_' + cap,
            'drop-ready': f.isDraggingExpr.value && !child(n, 'VAL_' + cap),
          }"
          @dragover.stop.prevent="f.hoverSlot.value = n.id + ':VAL_' + cap"
          @dragleave.stop="f.hoverSlot.value === n.id + ':VAL_' + cap && (f.hoverSlot.value = '')"
          @drop.stop.prevent="f.drop({ parent: n, key: 'VAL_' + cap, value: true })"
        >
          <Fields
            v-if="child(n, 'VAL_' + cap)"
            :node="child(n, 'VAL_' + cap)"
            :key="child(n, 'VAL_' + cap)!.id"
            :slot-target="{ parent: n, key: 'VAL_' + cap, value: true }"
            :depth="1"
          />
          <button
            v-else
            type="button"
            class="slotpick-empty"
            @click.stop="f.choose({ parent: n, key: 'VAL_' + cap, value: true })"
          >
            <Plus :size="12" />{{ emptyLabel('VAL_' + cap) }}
          </button>
          <button type="button" class="fx-btn active" title="切回快捷控件" @click.stop="toggleExprMode('VAL_' + cap)">#</button>
        </span>
        <button v-if="multiCaps.length > 1" type="button" class="chip-x" title="移除此属性" @click="f.removeMultiCap(n, cap)">
          <X :size="11" />
        </button>
      </div>
      <GlassSelect
        v-if="availableMultiCaps.length"
        class="token add-cap-btn"
        model-value=""
        placeholder="＋ 属性"
        :options="availableMultiCaps"
        @change="f.addMultiCap(n, $event)"
      />
    </div>
  </template>

  <!-- text_join +/- buttons -->
  <span v-if="n.type === 'text_join'" class="join-btns">
    <button type="button" class="mini-circle" title="增加拼接段" @click="f.resizeJoin(n, 1)"><Plus :size="11" /></button>
    <button
      v-if="(n.extraState?.itemCount ?? 2) > 2"
      type="button"
      class="mini-circle"
      title="减少拼接段"
      @click="f.resizeJoin(n, -1)"
    >
      <X :size="10" />
    </button>
  </span>

  <!-- Custom block params with delete -->
  <template v-if="['procedures_defnoreturn', 'procedures_defreturn'].includes(n.type)">
    <span class="param-pill" v-for="p in n.extraState?.params" :key="p.id">
      <input class="inline" :style="{ width: size(p.name) }" :value="p.name" @change="rename(p.id, $event)" />
      <button type="button" class="chip-x" title="移除参数" @click="f.removeParam(n, p.id)"><X :size="10" /></button>
    </span>
    <button type="button" class="mini-circle" title="添加参数" @click="addParam"><Plus :size="12" /></button>
  </template>

  <!-- Live debug evaluation badge -->
  <span v-if="evalInfo && !['when', 'manual'].includes(n.type)" class="eval-badge" :class="evalInfo.ok === true ? 'ok' : evalInfo.ok === false ? 'fail' : 'val'">
    {{ formatEval(evalInfo.value) }}
  </span>
</template>
