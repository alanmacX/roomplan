import { type Home, type Row, room_for_item } from '../domain.ts';
import { get_types, valid_cap_value } from '../device/registry.ts';
import { apply_state_internal } from '../control/service.ts';

export interface ArbitrationIntent {
  deviceId: string;
  capability: string;
  value: any;
  ruleId: string;
  ruleName: string;
  scopeLevel: 0 | 1 | 2 | 3; // 3=single_device, 2=room, 1=zone, 0=whole_home
  isCustom: boolean;
  isSceneFlow?: boolean;
  manualPolicy: 'yield' | 'takeover';
  isGroup?: boolean;
  reason?: string;
}

export interface ArbitrationConflict {
  deviceId: string;
  capability: string;
  winnerRuleId: string;
  winnerRuleName: string;
  loserRuleId: string;
  loserRuleName: string;
  winnerValue: any;
  loserValue: any;
}

export interface BreakerCheckResult {
  allowed: boolean;
  tripped: boolean;
  justTripped: boolean;
  remainingSec: number;
  rules: string[];
}

export const BREAKER_WINDOW_MS = 60_000;
export const BREAKER_MAX_FLIPS = 4;
export const BREAKER_TRIP_MS = 120_000;
const NOTICE_CAP = 12;

export function intentRank(i: ArbitrationIntent): string {
  return `${i.isSceneFlow ? '1' : '0'}${i.scopeLevel}${i.isCustom ? '1' : '0'}${i.ruleId}`;
}

export function resolveIntents(intents: ArbitrationIntent[]): {
  winners: ArbitrationIntent[];
  conflicts: ArbitrationConflict[];
} {
  const map = new Map<string, ArbitrationIntent>();
  const conflicts: ArbitrationConflict[] = [];
  for (const intent of intents) {
    const key = `${intent.deviceId}\0${intent.capability}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, intent);
      continue;
    }
    const prevRank = intentRank(prev);
    const curRank = intentRank(intent);
    const curWins = curRank > prevRank;
    const winner = curWins ? intent : prev;
    const loser = curWins ? prev : intent;
    if (winner.value !== loser.value) {
      conflicts.push({
        deviceId: intent.deviceId,
        capability: intent.capability,
        winnerRuleId: winner.ruleId,
        winnerRuleName: winner.ruleName,
        loserRuleId: loser.ruleId,
        loserRuleName: loser.ruleName,
        winnerValue: winner.value,
        loserValue: loser.value,
      });
    }
    map.set(key, winner);
  }
  const winners = Array.from(map.values()).sort((a, b) => {
    const am = a.capability === 'mode' ? 0 : 1;
    const bm = b.capability === 'mode' ? 0 : 1;
    if (am !== bm) return am - bm;
    if (a.deviceId !== b.deviceId) return a.deviceId < b.deviceId ? -1 : 1;
    return a.capability < b.capability ? -1 : a.capability > b.capability ? 1 : 0;
  });
  return { winners, conflicts };
}

export function pushAutomationNotice(
  m: Row,
  stateHost: Row,
  dedupKey: string,
  message: string,
  now: number,
  cooldownMs = 300_000,
): boolean {
  const cooldowns: Row = (stateHost.noticeCooldowns ??= {});
  const last = Number(cooldowns[dedupKey] ?? -Infinity);
  if (now - last < cooldownMs) return false;
  cooldowns[dedupKey] = now;
  // Prune expired cooldown entries occasionally so state stays bounded.
  if (Object.keys(cooldowns).length > 128) {
    for (const [k, ts] of Object.entries(cooldowns)) {
      if (now - Number(ts) > Math.max(cooldownMs * 2, 600_000)) {
        delete cooldowns[k];
      }
    }
  }
  m.automationNotices = [...(m.automationNotices ?? []), { message, at: now }].slice(-NOTICE_CAP);
  return true;
}

export function checkAndRecordBreaker(
  stateHost: Row,
  deviceId: string,
  capability: string,
  nextValue: any,
  curValue: any,
  ruleId: string,
  ruleName: string,
  now: number,
): BreakerCheckResult {
  if (curValue === nextValue) {
    return { allowed: true, tripped: false, justTripped: false, remainingSec: 0, rules: [] };
  }
  const breakers: Row = (stateHost.breaker ??= {});
  const key = `${deviceId}\0${capability}`;
  const rec: { flips: Array<{ ts: number; value: any; ruleId: string; ruleName: string }>; trippedUntil?: number } =
    (breakers[key] ??= { flips: [] });

  if (rec.trippedUntil && now < rec.trippedUntil) {
    const rules = Array.from(new Set(rec.flips.map((f) => f.ruleName || f.ruleId)));
    return {
      allowed: false,
      tripped: true,
      justTripped: false,
      remainingSec: Math.ceil((rec.trippedUntil - now) / 1000),
      rules,
    };
  }
  if (rec.trippedUntil && now >= rec.trippedUntil) {
    delete rec.trippedUntil;
    rec.flips = [];
  }

  rec.flips = rec.flips.filter((f) => now - f.ts <= BREAKER_WINDOW_MS);
  rec.flips.push({ ts: now, value: nextValue, ruleId, ruleName });

  const distinctValues = new Set(rec.flips.map((f) => JSON.stringify(f.value)));
  if (rec.flips.length >= BREAKER_MAX_FLIPS && distinctValues.size >= 2) {
    rec.trippedUntil = now + BREAKER_TRIP_MS;
    const rules = Array.from(new Set(rec.flips.map((f) => f.ruleName || f.ruleId)));
    return {
      allowed: false,
      tripped: true,
      justTripped: true,
      remainingSec: Math.ceil(BREAKER_TRIP_MS / 1000),
      rules,
    };
  }
  return { allowed: true, tripped: false, justTripped: false, remainingSec: 0, rules: [] };
}

export function applyArbitratedIntents(
  home: Home,
  key: string,
  m: Row,
  stateHost: Row,
  intents: ArbitrationIntent[],
  now: number,
): {
  applied: Array<{ deviceId: string; capability: string; value: any; ruleId: string }>;
  skippedOffline: Array<{ deviceId: string; name: string; ruleName: string }>;
  tripped: Array<{ deviceId: string; capability: string; name: string; rules: string[] }>;
  conflicts: ArbitrationConflict[];
  dirty: boolean;
} {
  const { winners, conflicts } = resolveIntents(intents);
  const types = get_types(home);
  const applied: Array<{ deviceId: string; capability: string; value: any; ruleId: string }> = [];
  const skippedOffline: Array<{ deviceId: string; name: string; ruleName: string }> = [];
  const tripped: Array<{ deviceId: string; capability: string; name: string; rules: string[] }> = [];
  let dirty = false;

  for (const intent of winners) {
    const item = m.plan.items.find((i: Row) => i.id === intent.deviceId);
    if (!item) continue;
    const spec = types[item.type];
    if (!spec || spec.risk_level === 'high' || item.type === 'lock' || intent.capability === 'locked') {
      continue;
    }

    if (item.sim_fault === 'offline' || item.sim_fault === 'timeout') {
      skippedOffline.push({ deviceId: item.id, name: item.name, ruleName: intent.ruleName });
      if (
        pushAutomationNotice(
          m,
          stateHost,
          `offline:${item.id}`,
          `设备「${item.name}」离线，规则「${intent.ruleName}」未能生效`,
          now,
        )
      ) {
        dirty = true;
      }
      continue;
    }

    const ov = m.device_overrides?.[item.id];
    if (!intent.isSceneFlow) {
      if (ov) {
        if (intent.manualPolicy === 'takeover' && ov.kind !== 'pinned') {
          delete m.device_overrides[item.id];
          dirty = true;
        } else {
          continue;
        }
      }
    } else if (ov && ov.kind !== 'pinned') {
      delete m.device_overrides[item.id];
      dirty = true;
    } else if (ov?.kind === 'pinned') {
      continue;
    }

    let nextVal = intent.value;
    const room = room_for_item(m.plan, item);
    if (room?.sleep && (!intent.isSceneFlow || intent.isGroup)) {
      if (intent.capability === 'power' && nextVal === true && ['lamp', 'switch'].includes(item.type)) {
        continue;
      }
      if (intent.capability === 'position' && Number(nextVal) > Number(item.position ?? 0)) {
        continue;
      }
      if (['mode', 'fan_speed'].includes(intent.capability) && nextVal === '强力') {
        if (spec.caps?.[intent.capability] && valid_cap_value(spec.caps[intent.capability], '静音')) {
          nextVal = '静音';
        } else {
          continue;
        }
      }
    }

    // Skip no-op writes BEFORE recording breaker flips so steady-state re-evaluation never false-trips.
    if (item[intent.capability] === nextVal) continue;

    const br = checkAndRecordBreaker(
      stateHost,
      item.id,
      intent.capability,
      nextVal,
      item[intent.capability],
      intent.ruleId,
      intent.ruleName,
      now,
    );
    if (!br.allowed) {
      tripped.push({
        deviceId: item.id,
        capability: intent.capability,
        name: item.name,
        rules: br.rules,
      });
      if (br.justTripped) {
        const msg = `检测到「${item.name}」在 60 秒内频繁震荡，已熔断自动控制 120 秒（涉及规则：${br.rules.join('、')}）`;
        pushAutomationNotice(m, stateHost, `breaker:${item.id}:${intent.capability}`, msg, now, BREAKER_TRIP_MS);
        home.repo.record_event(key, item.id, 'fail', msg, null, 'strategy');
        dirty = true;
      }
      continue;
    }

    const reason = intent.reason ?? `规则:${intent.ruleName}`;
    if (apply_state_internal(home, key, m, item, intent.capability, nextVal, reason, 'strategy')) {
      applied.push({ deviceId: item.id, capability: intent.capability, value: nextVal, ruleId: intent.ruleId });
      dirty = true;
    }
  }

  return { applied, skippedOffline, tripped, conflicts, dirty };
}
