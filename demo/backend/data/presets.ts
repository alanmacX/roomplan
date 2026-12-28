import { type Row, room_for_item } from '../domain.ts';
import defaults from '../data/defaults.json' with { type: 'json' };
const DEFAULT_SCENES: Row = defaults.DEFAULT_SCENES;
export function build_default_builtin_scene(plan: Row, sid: string): Row {
  // Build a transparent, editable factory-default scene with group_actions + concrete overrides.
  const base = { ...DEFAULT_SCENES[sid] };
  base.global_actions = (base.global_actions ?? []).map((g) => ({ ...g }));
  base.customized = false;
  let group_actions: any[] = [];
  const actions: any[] = [];
  const items = plan.items ?? [];
  if (sid === 'arriving') {
    group_actions = [
      { id: 'ga_arr_shade', scope: 'public', role: 'shade', caps: { position: 75 }, delay_sec: 0 },
      {
        id: 'ga_arr_cold_heat',
        scope: 'public',
        role: 'hvac',
        when: { metric: 'outdoor', op: '<=', value: 14 },
        caps: { power: true, mode: '制热', target: 22 },
        delay_sec: 0,
      },
      {
        id: 'ga_arr_hot_cool',
        scope: 'public',
        role: 'hvac',
        when: { metric: 'outdoor', op: '>=', value: 28 },
        caps: { power: true, mode: '制冷', target: 26 },
        delay_sec: 0,
      },
    ];
    for (let o of items) {
      const rm = room_for_item(plan, o);
      if (o.type === 'lamp' && rm && rm.id === 'entry') {
        actions.push({ deviceId: o.id, capability: 'power', value: true, delay_sec: 0 });
        actions.push({ deviceId: o.id, capability: 'level', value: 60, delay_sec: 0 });
        actions.push({ deviceId: o.id, capability: 'color_temp', value: '暖白', delay_sec: 0 });
      }
    }
  } else if (sid === 'home') {
    group_actions = [
      { id: 'ga_home_shade', scope: 'public', role: 'shade', caps: { position: 85 }, delay_sec: 0 },
      {
        id: 'ga_home_cold_heat',
        scope: 'public',
        role: 'hvac',
        when: { metric: 'outdoor', op: '<=', value: 14 },
        caps: { power: true, mode: '制热', target: 22 },
        delay_sec: 0,
      },
      {
        id: 'ga_home_hot_cool',
        scope: 'public',
        role: 'hvac',
        when: { metric: 'outdoor', op: '>=', value: 28 },
        caps: { power: true, mode: '制冷', target: 26 },
        delay_sec: 0,
      },
    ];
    for (let o of items) {
      const rm = room_for_item(plan, o);
      if (
        ['lamp', 'switch'].includes(o.type) &&
        (rm == null || ['entry', 'living', 'scan-room'].includes(rm.id))
      ) {
        actions.push({ deviceId: o.id, capability: 'power', value: true, delay_sec: 0 });
        if (o.type === 'lamp') {
          actions.push({ deviceId: o.id, capability: 'level', value: 80, delay_sec: 0 });
          actions.push({ deviceId: o.id, capability: 'color_temp', value: '自然光', delay_sec: 0 });
        }
      }
    }
  } else if (sid === 'away') {
    group_actions = [
      { id: 'ga_away_off', scope: 'whole_home', role: 'all', caps: { power: false }, delay_sec: 0 },
      { id: 'ga_away_shade', scope: 'whole_home', role: 'shade', caps: { position: 0 }, delay_sec: 0 },
      {
        id: 'ga_away_security',
        scope: 'whole_home',
        role: 'security',
        caps: { power: true, mode: '移动侦测' },
        delay_sec: 0,
      },
    ];
  } else if (sid === 'sleep') {
    group_actions = [
      { id: 'ga_sleep_rest_light', scope: 'rest', role: 'lighting', caps: { power: false }, delay_sec: 0 },
      {
        id: 'ga_sleep_pub_light',
        scope: 'public_main',
        role: 'lighting',
        caps: { power: false },
        delay_sec: 0,
      },
      { id: 'ga_sleep_rest_shade', scope: 'rest', role: 'shade', caps: { position: 0 }, delay_sec: 0 },
      {
        id: 'ga_sleep_cold_heat',
        scope: 'whole_home',
        role: 'hvac',
        when: { metric: 'outdoor', op: '<=', value: 14 },
        caps: { power: true, mode: '制热', target: 20, fan_speed: '静音' },
        delay_sec: 0,
      },
      {
        id: 'ga_sleep_hot_cool',
        scope: 'whole_home',
        role: 'hvac',
        when: { metric: 'outdoor', op: '>=', value: 28 },
        caps: { power: true, mode: '制冷', target: 26, fan_speed: '静音' },
        delay_sec: 0,
      },
    ];
  }
  base.group_actions = group_actions;
  base.actions = actions;
  return base;
}
