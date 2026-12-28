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
import { ref, computed } from 'vue';
const props = defineProps<{ data: any; advice?: any[] }>();
const emit = defineEmits(['act']);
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
  Sparkles,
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
const format = (v: number) =>
  Number(v.toFixed(v < 0.01 ? 5 : v < 1 ? 3 : 2)).toLocaleString('zh-CN', { maximumFractionDigits: 5 });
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
      <button class="ai" @click="emit('act', 'advice')"><Sparkles :size="15" />AI 节能建议</button>
    </header>
    <section v-if="advice" class="mg-card tips">
      <p v-if="!advice.length">—</p>
      <p v-for="a in advice">
        {{ a.name }} · {{ a.waste ? '无人运行 · ' : '' }}{{ a.excess ? '高于历史水平 · ' : '' }}少开 1 h ≈
        {{ format(a.saving) }} kWh
        <small v-if="a.samples">参考 {{ a.samples }} 日 · {{ format(a.baseline) }} kWh/日</small>
      </p>
    </section>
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
          <strong>{{ format(selected.kwh) }}</strong> kWh <span>¥ {{ format(selected.cost) }}</span>
        </div>
        <div class="plot">
          <button
            v-for="(b, i) in bars"
            :class="{ active: b === selected }"
            v-hint
            :aria-label="b.day + ' · ' + format(b.kwh) + ' kWh'"
            @click="inspect = b.day"
          >
            <i :style="{ height: (100 * b.kwh) / peak + '%' }"></i
            ><small v-if="i % 3 === 0 || (i === bars.length - 1 && i % 3 !== 1)">{{
              period === 2 ? b.day.slice(5, 7) : b.day.slice(5)
            }}</small>
          </button>
        </div>
      </section>
    </div>
    <section class="mg-card devices">
      <div class="device caption"><b>设备</b><span>W</span><span>今日 kWh</span><span>今日 ¥</span></div>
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
            <TriangleAlert :size="12" />{{ d.alerts.join(' · ') }}
          </div>
        </div>
        <span>{{ format(d.watts) }}</span><span>{{ format(d.kwh) }}</span
        ><span>{{ format(d.cost) }}</span>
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
.ai,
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
  width: min(176px, 45%);
  max-width: 50%;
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
  border-radius: 11px;
  padding: 3px;
  gap: 1px;
}
.usage .period button {
  background: none;
  border-radius: 8px;
  height: 25px;
  padding: 0 13px;
}
.usage button.current {
  background: var(--glass-header-btn-hover);
  box-shadow: var(--glass-header-btn-shadow);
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
  border-radius: 5px;
  background: var(--glass-sub);
  min-height: 2px;
  opacity: 0.5;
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
  grid-template-columns: minmax(0, 1fr) repeat(3, 13%);
  gap: 10px;
  align-items: center;
  padding: 10px 8px;
  margin-inline: -8px;
  border-radius: 11px;
  background: none;
  text-align: left;
  font-weight: 400;
  font-size: 0.85rem;
}
.usage .caption {
  font-size: 0.76rem;
  padding: 8px 8px;
  margin-inline: -8px;
  margin-bottom: 4px;
  border-radius: 0;
  border-bottom: 1px solid var(--glass-border);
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
  border-radius: 16px;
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
form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--glass-card);
  padding: 16px;
  border-radius: 18px;
  backdrop-filter: blur(40px);
}
input:not([type='checkbox']) {
  width: 84px;
}
p {
  margin: 0;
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
  .device > svg {
    display: none;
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
  .device > span:nth-child(4):before {
    content: '¥ ';
  }
  .alert {
    margin-left: auto;
  }
}
</style>
