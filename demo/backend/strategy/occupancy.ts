import { type Row, type Home, hasValue, contains, take, entries } from '../domain.ts';
import { _conditions_match, _candidates, _dispatch_rules } from './automation.ts';
import { _current_hour } from './climate.ts';
import { get_types } from '../device/registry.ts';

export function _on_room_vacated(m: Row, rid: string): void {
  // Zero-Fallback hook: leaving a room must NEVER silently clear MANUAL device ownership.
  return;
}

export function _presence_events(home: Home, key: any, m: Row, hour: any, types: Row, blocked: any): any {
  // Only dispatch transitions for occupancy-triggered automation rules.
  const edges = (m.rule_edges ??= {});
  const pending: Row[] = [],
    reserved = new Set<string>();
  for (let rule of home.repo.read_automations(key)) {
    const trig = rule.trigger || {};
    if (!hasValue(rule.enabled ?? true) || trig.kind !== 'occupancy') {
      continue;
    }
    const zone = trig.room ?? 'corridor';
    const active: string[] = [],
      rising: string[] = [];
    for (let room of m.plan.rooms) {
      const rid = room.id;
      if (!['any', rid].includes(zone) && !(zone === 'corridor' && ['entry', 'hall'].includes(rid))) {
        continue;
      }
      const edge = `${rule.id}:${rid}`;
      const present = m.occupied[rid];
      const matched =
        !contains(blocked, rid) && present != null && hasValue(present) === (trig.state === 'occupied');
      if (matched) {
        active.push(rid);
        if (!hasValue(edges[edge])) {
          rising.push(rid);
        }
      }
      edges[edge] = matched;
    }
    if (hasValue(rising)) {
      pending.push({ ...rule, _event_room: rising[0] });
    }
    if (!hasValue(active) || rule.action_type === 'scene') {
      continue;
    }
    const ok = _conditions_match(m, rule.conditions ?? [], hour, rule.condition_logic ?? 'all');
    const actions = rule[hasValue(ok) ? 'actions' : 'else_actions'] ?? [];
    Array.from(_candidates(home, m, rule, types, actions))
      .filter((i) => i.capability === 'power')
      .map((i) => i.device.id)
      .forEach((id) => reserved.add(id));
  }
  return [pending, reserved];
}

export function evaluate_ambient_and_occupancy(
  home: Home,
  key: string,
  m: Row,
  now: number | null = null,
): string | null {
  // Single Source of Truth: NO hidden lighting rules live here.
  // Only cleans expired room overrides and dispatches occupancy-triggered Automation Rules.
  now = now != null ? now : Date.now() / 1000;
  const types = get_types(home);
  const clim = m.climate ?? {};
  const is_sleep_mode = m.mode === 'sleep';
  const any_member_sleeping = (m.members || []).some((mb) => mb.presence === 'home' && hasValue(mb.sleeping));
  const rooms = m.plan.rooms;
  const cur_hour = _current_hour(clim);

  for (let r of rooms) {
    if ((m.overrides[r.id] ?? 0) <= now) {
      take(m.overrides, r.id);
    }
  }
  const blocked = new Set<any>(
    rooms
      .filter(
        (r) =>
          (m.overrides[r.id] ?? 0) > now + 7200 ||
          (hasValue(r.sleep) && (hasValue(is_sleep_mode) || hasValue(any_member_sleeping))),
      )
      .map((r) => r.id),
  );

  m.due = {};
  const [pending] = _presence_events(home, key, m, cur_hour, types, blocked);
  let note: any = null;
  if (pending.length) {
    const notes = _dispatch_rules(home, key, m, pending, cur_hour);
    if (hasValue(notes)) {
      note = notes.join('；');
    }
  }
  const live_ids = new Set<any>(rooms.map((r) => r.id));
  m.overrides = Object.fromEntries(entries(m.overrides).filter(([k]) => contains(live_ids, k)));
  return note;
}
