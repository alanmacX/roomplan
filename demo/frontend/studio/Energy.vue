<script setup lang="ts">
import { glassHint } from '../core/glassHint.ts';
const hints = new WeakMap<HTMLElement, () => void>();
const vHint = {
  mounted(el: HTMLElement) {
    hints.set(
      el,
      glassHint(el, () => el.getAttribute('aria-label') ?? ''),
    );
  },
  beforeUnmount(el: HTMLElement) {
    hints.get(el)?.();
  },
};
import GlassSelect from './GlassSelect.vue';
import { api as homeApi, tabAuthHeaders } from '../core/api.ts';
import { ref, computed, watch } from 'vue';
const props = defineProps<{ data: any; plan?: string; onToast?: (msg: string, isErr?: boolean) => void }>();
const cfgThreshold = ref(Number(props.data.energyConfig?.threshold ?? props.data.threshold ?? 2500));
const cfgBudget = ref(Number(props.data.energyConfig?.daily_budget ?? props.data.daily_budget ?? 15));
const cfgSaving = ref(false);
const cfgDirty = ref(false);
const overThreshold = computed(() => Number(props.data.total?.watts ?? power.value) >= Number(cfgThreshold.value || 2500));
const budgetPct = computed(() =>
  Math.min(100, Math.round((Number(props.data.total?.kwh ?? 0) / Math.max(0.1, Number(cfgBudget.value || 15))) * 1000) / 10),
);
const overBudget = computed(() => Number(props.data.total?.kwh ?? 0) >= Number(cfgBudget.value || 15));
watch(
  () => props.data.energyConfig,
  (ec) => {
    if (!ec || cfgDirty.value) return;
    cfgThreshold.value = Number(ec.threshold ?? 2500);
    cfgBudget.value = Number(ec.daily_budget ?? 15);
  },
);
async function saveEnergyCfg() {
  if (cfgSaving.value) return;
  cfgSaving.value = true;
  try {
    const planKey = props.plan || 'house';
    const r = await fetch(`/api/plans/${encodeURIComponent(planKey)}/energy/config`, {
      method: 'PUT',
      headers: tabAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        threshold: Number(cfgThreshold.value),
        daily_budget: Number(cfgBudget.value),
      }),
    });
    const res = await r.json();
    if (!r.ok) throw new Error(res.error || '保存失败');
    cfgDirty.value = false;
    homeApi.notifySync?.();
    props.onToast?.('上限已保存');
  } catch (err: any) {
    props.onToast?.(err.message || '保存失败', true);
  } finally {
    cfgSaving.value = false;
  }
}
const filter = ref('*'),
  period = ref(0);
const all = computed(() => Object.values<any>(props.data.devices));
const visible = computed(() =>
  all.value.filter(
    (d) => filter.value === '*' || 'r:' + d.room === filter.value || 'd:' + d.id === filter.value,
  ),
);
function bucket(d: Date) {
  if (period.value === 1) d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  if (period.value === 2) d.setDate(1);
  return d.toLocaleDateString('sv-SE');
}
const bars = computed(() => {
  const bins = Array.from({ length: period.value === 0 ? 14 : 12 }, (_, i) => {
    const d = new Date();
    const diff = (period.value === 0 ? 13 : 11) - i;
    if (period.value === 2) {
      d.setDate(1);
      d.setMonth(d.getMonth() - diff);
    } else d.setDate(d.getDate() - diff * (period.value === 1 ? 7 : 1));
    return { day: bucket(d), kwh: 0, cost: 0 };
  });
  for (const row of props.data.history) {
    if (filter.value !== '*' && 'r:' + row.room !== filter.value && 'd:' + row.device !== filter.value)
      continue;
    const bin = bins.find((b) => b.day === bucket(new Date(row.day + 'T12:00:00')));
    if (bin) {
      bin.kwh += row.kwh;
      bin.cost += row.cost;
    }
  }
  return bins;
});
const peak = computed(() => Math.max(0.000001, ...bars.value.map((x) => x.kwh)));
const power = computed(() => visible.value.reduce((a, d) => a + (d.capacity ? 0 : d.watts), 0));
const inspect = ref('');
const selected = computed(() => bars.value.find((b) => b.day === inspect.value) ?? bars.value.at(-1)!);
import {
  Zap,
  Lightbulb,
  Fan,
  Plug,
  Blinds,
  ThermometerSun,
  AirVent,
  Wind,
  Camera,
  LockKeyhole,
  BatteryMedium,
  TriangleAlert,
} from 'lucide-vue-next';
const icons = {
  lamp: Lightbulb,
  ac: AirVent,
  fan: Fan,
  floor_heat: ThermometerSun,
  camera: Camera,
  curtain: Blinds,
  lock: LockKeyhole,
  purifier: Wind,
};
const ranking = computed(() =>
  visible.value
    .slice()
    .sort((a, b) => Number(!!b.alerts.length) - Number(!!a.alerts.length) || b.watts - a.watts),
);
const colors = ['#eea33d', '#3ca993', '#5b9cdd', '#9d88db', '#d88067'];
const breakdown = computed(() => {
  const rooms = new Map<string, number>();
  for (const d of visible.value)
    if (!d.capacity && d.watts) rooms.set(d.roomName, (rooms.get(d.roomName) ?? 0) + d.watts);
  let start = 0;
  return [...rooms.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, w], i) => {
      const share = (w / power.value) * 100;
      const part = { name, w, share, start, color: colors[i % colors.length] };
      start += share;
      return part;
    });
});
const format = (v: unknown) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return Number(n.toFixed(n < 0.01 ? 5 : n < 1 ? 3 : 2)).toLocaleString('zh-CN', { maximumFractionDigits: 5 });
};
</script>
<template>
  <article class="usage">
    <header>
      <GlassSelect
        v-model="filter"
        :separators="[1, 1 + data.rooms.length]"
        :options="[
          ['全屋', '*'],
          ...data.rooms.map(([name, id]) => [name, 'r:' + id]),
          ...all.map((d) => [d.name, 'd:' + d.id]),
        ]"
      />
    </header>
    <div class="overview">
      <section class="mg-card live">
        <div class="ring">
          <svg viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="54" fill="none" stroke="var(--glass-pill)" stroke-width="8" />
            <circle
              v-for="part in breakdown"
              cx="60"
              cy="60"
              r="54"
              fill="none"
              pathLength="100"
              :stroke="part.color"
              stroke-width="8"
              :stroke-dasharray="Math.max(0, part.share - 0.42) + ' 100'"
              :stroke-dashoffset="-part.start"
              transform="rotate(-90 60 60)"
            />
          </svg>
          <Zap :size="17" fill="currentColor" /><strong>{{ format(power) }}</strong
          ><small>W</small>
        </div>
        <div class="legend">
          <div v-for="part in breakdown.slice(0, 4)">
            <i :style="{ background: part.color }" />{{ part.name }}<span>{{ Math.round(part.share) }}%</span>
          </div>
        </div>
      </section>
      <section class="mg-card trend">
        <div class="period">
          <time>{{ selected.day }}</time>
          <div>
            <button
              v-for="(label, i) in ['日', '周', '月']"
              :class="{ current: period === i }"
              @click="
                period = i;
                inspect = '';
              "
            >
              {{ label }}
            </button>
          </div>
        </div>
        <div class="amount">
          <strong>{{ format(selected.kwh) }}</strong> kWh
        </div>
        <div class="plot">
          <button
            v-for="(b, i) in bars"
            :class="{ active: b === selected }"
            v-hint
            :aria-label="b.day + ' ' + format(b.kwh) + ' kWh'"
            @click="inspect = b.day"
          >
            <i :style="{ transform: 'scaleY(' + Math.max(0.015, b.kwh / peak) + ')' }"></i
            ><small v-if="i % 3 === 0 || (i === bars.length - 1 && i % 3 !== 1)">{{
              period === 2 ? b.day.slice(5, 7) : b.day.slice(5)
            }}</small>
          </button>
        </div>
      </section>
    </div>
    <section class="mg-card energy-cfg-card">
      <div class="energy-cfg-head">
        <div class="energy-cfg-title-row">
          <strong>上限与预算提醒</strong>
          <span v-if="overThreshold" class="alert"><TriangleAlert :size="12" />功率超上限</span>
          <span v-if="overBudget" class="alert"><TriangleAlert :size="12" />电量超预算</span>
        </div>
        <button type="button" class="mg-pill-btn primary energy-save-btn" :disabled="cfgSaving" @click="saveEnergyCfg">
          {{ cfgSaving ? '保存中…' : cfgDirty ? '保存上限 •' : '保存上限' }}
        </button>
      </div>
      <div class="energy-budget-bar">
        <div class="energy-budget-meta">
          <span>今日预算进度</span>
          <b>{{ format(data.total?.kwh ?? 0) }} / {{ format(cfgBudget) }} kWh（{{ budgetPct }}%）</b>
        </div>
        <div class="energy-budget-track"><i :class="{ over: overBudget }" :style="{ transform: 'scaleX(' + Math.min(1, Math.max(0, budgetPct / 100)) + ')' }"></i></div>
      </div>
      <div class="energy-cfg-grid">
        <label class="energy-field"><span>功率上限 (W)</span><input type="number" min="100" max="25000" step="100" v-model.number="cfgThreshold" @input="cfgDirty = true" /></label>
        <label class="energy-field"><span>每日预算上限 (kWh)</span><input type="number" min="0.5" max="500" step="0.5" v-model.number="cfgBudget" @input="cfgDirty = true" /></label>
      </div>
    </section>
    <section class="mg-card devices">
      <div class="device caption"><b>设备</b><span>W</span><span>今日 kWh</span></div>
      <div class="device" v-for="d in ranking" :key="d.id">
        <div class="identity">
          <div class="deviceIcon" :class="{ on: d.on }">
            <component :is="icons[d.type] || Plug" :size="18" />
          </div>
          <div>
            <b>{{ d.name }}</b><small
              >{{ d.roomName }}
              <template v-if="d.capacity"
                ><BatteryMedium :size="15" /> {{ format(d.battery) }}%</template
              ></small
            >
          </div>
          <div v-if="d.alerts.length" class="alert">
            <TriangleAlert :size="12" />{{ d.alerts.join(' ') }}
          </div>
        </div>
        <span>{{ format(d.watts) }}</span><span>{{ format(d.kwh) }}</span>
      </div>
    </section>
  </article>
</template>
<style scoped>
.usage {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  font-variant-numeric: tabular-nums;
  padding-bottom: 12px;
}
header,
.period,
.amount,
.identity,
.legend div,
.alert,
.period div {
  display: flex;
  align-items: center;
  gap: 7px;
}
header,
.period {
  justify-content: space-between;
}
header :deep(.glass-choice) {
  height: 32px;
  min-width: 108px;
  max-width: 50%;
  padding: 0 10px 0 12px;
  border-radius: var(--r-ctrl);
  background: var(--glass-pill);
  border: 0;
  box-shadow: none;
  color: var(--glass-strong);
  font-size: 0.84rem;
  font-weight: 600;
  transition: background-color 0.15s ease;
}
header :deep(.glass-choice:hover) {
  background: var(--glass-pill-hover);
}
.overview {
  display: grid;
  grid-template-columns: minmax(0, 4fr) minmax(0, 6fr);
  gap: 12px;
}
.live {
  display: grid;
  grid-template-columns: 1.3fr 1fr;
  align-items: center;
  gap: 14px;
}
.ring {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  aspect-ratio: 1;
}
.ring > svg:first-child {
  position: absolute;
  inset: 0;
  width: 100%;
}
.ring > svg + svg {
  color: #eea33d;
}
strong {
  font-size: 1.6rem;
  letter-spacing: -0.035em;
  font-weight: 600;
}
.ring strong {
  font-size: clamp(1rem, 2.5vw, 1.5rem);
}
.legend div {
  font-size: 0.77rem;
  margin: 8px 0;
}
.legend i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.legend span {
  margin-left: auto;
  color: var(--glass-sub);
}
.period div {
  background: var(--glass-pill);
  border-radius: var(--r-ctrl);
  padding: 3px;
  gap: 2px;
}
.usage .period button {
  background: none;
  border-radius: var(--r-sm);
  height: 26px;
  padding: 0 12px;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--glass-sub);
  transition: background-color 0.15s ease, color 0.15s ease;
}
.usage button.current {
  background: var(--glass-thumb-bg);
  color: var(--glass-strong);
  box-shadow: var(--elev-micro);
}
.amount {
  align-items: baseline;
}
.amount span {
  margin-left: 8px;
}
small,
time,
.amount,
.caption,
.device > svg {
  color: var(--glass-sub);
}
strong,
.identity b,
.caption b {
  color: var(--glass-strong);
}
.plot {
  height: 88px;
  display: flex;
  gap: 4px;
  margin: 0 4px 21px;
  background: repeating-linear-gradient(to top, var(--glass-border) 0 1px, transparent 1px 33%);
}
.usage .plot button {
  flex: 1;
  position: relative;
  height: 100%;
  padding: 0;
  background: none;
  border-radius: 0;
}
.plot i {
  position: absolute;
  bottom: 0;
  left: 19%;
  width: 62%;
  height: 100%;
  transform-origin: bottom center;
  border-radius: 4px;
  background: var(--glass-sub);
  min-height: 2px;
  opacity: 0.5;
  transition: transform 0.28s var(--ease-spring), opacity 0.16s ease, background-color 0.16s ease;
}
.active i,
.plot button:hover i {
  background: #eea33d;
  opacity: 1;
}
.plot small {
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  padding-top: 6px;
  font-size: 0.7rem;
}
.usage .devices {
  gap: 2px;
  padding-block: 6px;
}
.usage .device {
  height: auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr) repeat(2, 16%);
  gap: 10px;
  align-items: center;
  padding: 10px 8px;
  margin-inline: -8px;
  border-radius: var(--r-ctrl);
  background: none;
  text-align: left;
  font-weight: 400;
  font-size: 0.85rem;
}
.usage .caption {
  font-size: 0.76rem;
  padding: 8px 8px;
  margin-inline: -8px;
  margin-bottom: 6px;
  border-radius: 0;
  border-bottom: 0;
}
.device > span {
  text-align: right;
}
.deviceIcon {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  background: var(--glass-pill);
  color: var(--glass-sub);
  border-radius: 50%;
  flex: none;
}
.deviceIcon.on,
.alert {
  color: #ffa839;
  background: #ef992a1a;
}
:root[data-theme='day'] .usage .deviceIcon.on,
:root[data-theme='day'] .usage .alert {
  color: #a6640b;
}
.alert {
  padding: 4px 8px;
  border-radius: var(--r-pill);
  font-size: 0.72rem;
  margin-left: 6px;
}
.identity {
  gap: 10px;
}
.identity b {
  font-size: 0.86rem;
  font-weight: 550;
}
.identity small {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 0.74rem;
}
.energy-cfg-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.energy-cfg-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.energy-cfg-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.energy-cfg-title-row .alert {
  margin-left: 0;
}
.energy-cfg-head strong {
  font-size: 0.92rem;
}
.energy-save-btn {
  height: 36px;
  padding: 0 16px;
}
.energy-budget-bar {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.energy-budget-meta {
  display: flex;
  justify-content: space-between;
  font-size: 0.75rem;
  color: var(--glass-sub);
}
.energy-budget-meta b {
  color: var(--glass-strong);
  font-weight: 600;
}
.energy-budget-track {
  height: 6px;
  border-radius: 999px;
  background: var(--glass-pill);
  overflow: hidden;
}
.energy-budget-track i {
  display: block;
  width: 100%;
  height: 100%;
  transform-origin: left center;
  border-radius: 999px;
  background: linear-gradient(90deg, #10b981, #f59e0b);
  transition: transform 0.28s var(--ease-spring);
}
.energy-budget-track i.over {
  background: linear-gradient(90deg, #f59e0b, #ef4444);
}
.energy-cfg-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.energy-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.76rem;
  color: var(--glass-sub);
}
.energy-field input {
  flex: none;
  width: 100% !important;
  height: 40px;
  min-height: 40px;
  padding: 0 14px;
  border-radius: 12px;
  border: 0;
  background: var(--glass-pill);
  color: var(--glass-strong);
  font-size: 0.88rem;
  font-variant-numeric: tabular-nums;
}
.energy-field input:focus {
  outline: none;
  box-shadow: inset 0 0 0 1.5px var(--glass-link);
}
@media (min-width: 560px) and (max-width: 690px) {
  .overview {
    grid-template-columns: 33% 1fr;
  }
  .live {
    grid-template-columns: 1fr;
    gap: 4px;
    padding: 8px 12px;
  }
  .ring {
    width: 108px;
    justify-self: center;
  }
  .legend div {
    margin: 2px 0;
    font-size: 0.71rem;
  }
  .alert {
    max-width: 90px;
  }
  .identity {
    gap: 7px;
  }
  .usage .device {
    gap: 6px;
    font-size: 0.79rem;
  }
}
@media (max-width: 559px) {
  .overview {
    grid-template-columns: 1fr;
  }
  .ring {
    width: 110px;
    justify-self: center;
  }
  .live {
    grid-template-columns: 1fr 1fr;
  }
  .usage .caption {
    display: none;
  }
  .usage .device {
    grid-template-columns: repeat(3, 1fr);
    font-size: 0.76rem;
  }
  .identity {
    grid-column: 1/-1;
    flex-wrap: wrap;
  }
  .device > span {
    text-align: left;
  }
  .device > span:nth-child(2):after {
    content: ' W';
  }
  .device > span:nth-child(3):after {
    content: ' kWh';
  }
  .alert {
    margin-left: auto;
  }
}
</style>
