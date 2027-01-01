import {
  type Row,
  type Home,
  Problem,
  token,
  good_id,
  good_name,
  room_for_item,
  isRow,
  size,
  hasValue,
  contains,
  take,
  sequence,
  enumerate,
  numeric,
  integer,
  round,
} from '../domain.ts';
import { _dispatch_rules } from './automation.ts';
import { evaluate_ambient_and_occupancy } from './occupancy.ts';
import { comfort_target, _is_ac_overridden, _current_hour } from './climate.ts';
import { trigger_scene } from './scenes.ts';
import { check_edit_permission } from '../control/projection.ts';
import { apply_state_internal } from '../control/service.ts';
import { get_types } from '../control/catalog.ts';
import { normalize_member_profile } from '../data/profiles.ts';
export function resolve_conflict(
  home: Home,
  key: string,
  m: Row,
  accept: boolean,
  role: string = 'admin',
): Row {
  check_edit_permission(home, role);
  const notice = m.conflict_notice;
  m.conflict_notice = null;
  if (!hasValue(accept) || !isRow(notice)) {
    home.repo.write_model(key, m);
    return { accepted: false, explanation: '已保持当前手工设定。' };
  }
  const did = notice.device_id;
  const item = m.plan.items.find((x) => x.id === did) ?? null;
  if (!item) {
    home.repo.write_model(key, m);
    return { accepted: false, explanation: '设备已不在户型中。' };
  }
  const types = get_types(home);
  const caps = (types[item.type] ?? {}).caps ?? {};
  if (contains(caps, 'target') && notice.suggested_target != null) {
    apply_state_internal(home, key, m, item, 'target', notice.suggested_target, '多人折中调温', 'strategy');
  }
  if (contains(caps, 'fan_speed') && hasValue(notice.suggested_fan)) {
    apply_state_internal(home, key, m, item, 'fan_speed', notice.suggested_fan, '多人协商风速', 'strategy');
  }
  const expl = `已采纳多人折中建议：${item.name}设为 ${notice.suggested_target}°C（${notice.suggested_fan ?? '自动'}）`;
  m.last_explanation = expl;
  home.repo.record_event(key, item.id, 'ok', expl, undefined, 'strategy');
  home.repo.write_model(key, m);
  return { accepted: true, explanation: expl };
}

export function set_active_member(
  home: Home,
  key: string,
  m: Row,
  member_id: string,
  role: string = 'admin',
  persist: any = true,
): Row {
  if (role === 'guest') {
    throw new Problem('访客模式不可切换家庭成员身份。', 403);
  }
  const members = sequence(m.members || []);
  const mb = members.find((x) => x.id === member_id || x.name === member_id) ?? null;
  if (!mb) {
    throw new Problem('找不到要切换的家庭成员。', 404);
  }
  if (hasValue(persist)) {
    m.active_member_id = mb.id;
    home.repo.write_model(key, m);
  }
  return { member: mb, active_member_id: mb.id, explanation: `已切换到「${mb.name}」的家庭视图` };
}

export function upsert_member(home: Home, key: string, m: Row, body: Row, role: string = 'admin'): Row {
  check_edit_permission(home, role);
  let mid = String(body.id || '').trim();
  if (!mid) {
    const existingIds = new Set((m.members || []).map((x: Row) => x.id));
    do {
      mid = `m_${integer(Date.now() / 1000) % 100000}_${token(2)}`;
    } while (existingIds.has(mid));
  }
  const name = String(body.name || '').trim();
  if (!good_id(mid) || !good_name(name)) {
    throw new Problem('请输入成员名称。');
  }
  const members = sequence(m.members || []);
  const idx =
    enumerate(members, 0)
      .filter(([i, x]) => x.id === mid)
      .map(([i, x]) => i)[0] ?? -1;
  const prev = idx >= 0 ? members[idx] : {};
  const valid_scenes = new Set<any>([
    'normal',
    'arriving',
    'home',
    'away',
    'sleep',
    ...Object.keys(home.repo.read_scenes(key)),
  ]);
  const merged: Row = { ...prev, ...body, id: mid, name: name };
  merged.presence = prev.presence ?? body.presence ?? 'home';
  merged.sleeping = hasValue(prev.sleeping ?? body.sleeping ?? false);
  const spec = normalize_member_profile(merged, m.plan);
  spec.favorite_scenes = spec.favorite_scenes.filter((sid) => contains(valid_scenes, sid)).slice(0, 3);
  if (idx >= 0) {
    members[idx] = spec;
  } else {
    members.push(spec);
  }
  m.members = members;
  if (!m.active_member_id || !members.some((x: Row) => x.id === m.active_member_id)) {
    m.active_member_id = spec.id;
  }
  home.repo.record_event(key, null, 'ok', `已保存成员「${name}」档案`, undefined, 'strategy');
  home.repo.write_model(key, m);
  return spec;
}

export function _apply_member_sleep_room(home: Home, key: string, m: Row, mb: Row): Row | null {
  const bed_id = mb.bedroom_id;
  const bed_rm = m.plan.rooms.find((r) => r.id === bed_id) ?? null;
  if (!bed_rm) {
    return null;
  }
  const dev_ovs = m.device_overrides ?? {};
  const season = (m.climate ?? {}).season ?? '夏';
  bed_rm.sleep = true;
  take(m.overrides, bed_id);
  const night_lvl = integer((mb.sleep_nightlight ?? 0) || 0);
  const sleep_curtain = integer((mb.sleep_curtain ?? 0) || 0);
  const sleep_fan = mb.sleep_ac_fan || '静音';
  for (let it of m.plan.items) {
    const rm = room_for_item(m.plan, it);
    if (!rm || rm.id !== bed_id) {
      continue;
    }
    if ((dev_ovs[it.id] ?? {}).kind === 'pinned') {
      continue;
    }
    take(dev_ovs, it.id);
    if (it.type === 'lamp') {
      if (night_lvl > 0) {
        apply_state_internal(home, key, m, it, 'power', true, `${mb.name}入睡夜灯`, 'scene');
        apply_state_internal(home, key, m, it, 'level', night_lvl, '专属睡眠夜灯', 'scene');
        apply_state_internal(home, key, m, it, 'color_temp', '暖白', '夜间柔暖色温', 'scene');
      } else if (hasValue(it.power)) {
        apply_state_internal(home, key, m, it, 'power', false, `${mb.name}入睡关灯`, 'scene');
      }
    } else if (it.type === 'switch' && hasValue(it.power)) {
      apply_state_internal(home, key, m, it, 'power', false, `${mb.name}入睡关灯`, 'scene');
    } else if (it.type === 'curtain' && it.position !== sleep_curtain) {
      apply_state_internal(home, key, m, it, 'position', sleep_curtain, `${mb.name}入睡遮光`, 'scene');
    } else if (it.type === 'ac' && ['夏', '冬'].includes(season)) {
      apply_state_internal(home, key, m, it, 'power', true, `${mb.name}睡眠调温`, 'scene');
      apply_state_internal(home, key, m, it, 'mode', season === '夏' ? '制冷' : '制热', '睡眠模式', 'scene');
      apply_state_internal(
        home,
        key,
        m,
        it,
        'target',
        comfort_target(season, mb.sleep_temp ?? 26.0),
        `${mb.name}睡眠温度`,
        'scene',
      );
      if (contains(it, 'fan_speed')) {
        apply_state_internal(home, key, m, it, 'fan_speed', sleep_fan, '睡眠风速偏好', 'scene');
      }
    }
  }
  return bed_rm;
}

export function apply_member_comfort(
  home: Home,
  key: string,
  m: Row,
  member_id: string,
  room_id: string | null = null,
  role: string = 'admin',
): Row {
  if (role === 'guest') {
    throw new Problem('访客模式不可套用家庭成员偏好。', 403);
  }
  const members = sequence(m.members || []);
  const mb = members.find((x) => x.id === member_id || x.name === member_id) ?? null;
  if (!mb) {
    throw new Problem('找不到该家庭成员。', 404);
  }
  const rooms = m.plan.rooms.filter((r) => !hasValue(r.restricted));
  const cand_ids = [room_id, mb.bedroom_id];
  let target_rm: any = null;

  for (let cid of cand_ids) {
    if (hasValue(cid)) {
      const hit = rooms.find((r) => r.id === cid) ?? null;
      if (hasValue(hit)) {
        target_rm = hit;
        break;
      }
    }
  }
  if (!target_rm) {
    target_rm = rooms.find((r) => r.zone === 'public') ?? (hasValue(rooms) ? rooms[0] : null);
  }
  if (!target_rm) {
    throw new Problem('当前没有可套用偏好的房间。', 400);
  }
  const sleeping_conflict = members.some(
    (x) => x.id !== mb.id && x.presence === 'home' && hasValue(x.sleeping) && x.bedroom_id === target_rm.id,
  );
  if (hasValue(sleeping_conflict) || (hasValue(target_rm.sleep) && target_rm.id !== mb.bedroom_id)) {
    throw new Problem(`${target_rm.name}正在休息免打扰中，已跳过调整。`, 409);
  }
  const season = (m.climate ?? {}).season ?? '夏';
  const dev_ovs = m.device_overrides ?? {};
  const applied: any[] = [];
  for (let it of m.plan.items) {
    const rm = room_for_item(m.plan, it);
    if (!rm || rm.id !== target_rm.id) {
      continue;
    }
    if ((dev_ovs[it.id] ?? {}).kind === 'pinned') {
      continue;
    }
    let changed_it: any = false;
    if (it.type === 'lamp') {
      changed_it =
        apply_state_internal(home, key, m, it, 'power', true, `套用${mb.name}照明偏好`, 'scene') ||
        changed_it;
      changed_it =
        apply_state_internal(
          home,
          key,
          m,
          it,
          'level',
          integer(mb.light_level ?? 75),
          '个人日常亮度',
          'scene',
        ) || changed_it;
      changed_it =
        apply_state_internal(
          home,
          key,
          m,
          it,
          'color_temp',
          mb.light_temp ?? '自然光',
          '个人色温偏好',
          'scene',
        ) || changed_it;
    } else if (it.type === 'ac' && ['夏', '冬'].includes(season)) {
      changed_it =
        apply_state_internal(home, key, m, it, 'power', true, `套用${mb.name}温控偏好`, 'scene') ||
        changed_it;
      changed_it =
        apply_state_internal(
          home,
          key,
          m,
          it,
          'mode',
          season === '夏' ? '制冷' : '制热',
          '季节舒适制冷制热',
          'scene',
        ) || changed_it;
      changed_it =
        apply_state_internal(
          home,
          key,
          m,
          it,
          'target',
          numeric(mb.pref_temp ?? 25.0),
          '个人日常目标温度',
          'scene',
        ) || changed_it;
      if (contains(it, 'fan_speed')) {
        changed_it =
          apply_state_internal(home, key, m, it, 'fan_speed', mb.ac_fan ?? '自动', '个人风速偏好', 'scene') ||
          changed_it;
      }
    }
    if (hasValue(changed_it)) {
      applied.push(it.name);
    }
  }
  let expl: any;
  if (hasValue(applied)) {
    expl = `已按${mb.name}偏好设置${target_rm.name}（${applied.join('、')}）`;
  } else {
    expl = `${target_rm.name}已符合${mb.name}的日常舒适偏好`;
  }
  m.last_explanation = expl;
  home.repo.record_event(key, null, 'ok', expl, undefined, 'scene');
  home.repo.write_model(key, m);
  return { member: mb, room_id: target_rm.id, applied: applied, explanation: expl };
}

export function delete_member(
  home: Home,
  key: string,
  m: Row,
  member_id: string,
  role: string = 'admin',
): Array<Row> {
  check_edit_permission(home, role);
  const members = sequence(m.members || []);
  if (size(members) <= 1) {
    throw new Problem('至少保留 1 位家庭成员。');
  }
  const kept = members.filter((x) => x.id !== member_id);
  if (size(kept) === size(members)) {
    throw new Problem('找不到该家庭成员。', 404);
  }
  m.members = kept;
  if (!contains(new Set<any>(kept.map((x) => x.id)), m.active_member_id)) {
    m.active_member_id = hasValue(kept) ? kept[0].id : null;
  }
  for (const it of m.plan?.items || []) {
    if (it.owner_member === member_id) it.owner_member = null;
  }
  if (m.device_last_actor && typeof m.device_last_actor === 'object') {
    for (const [did, info] of Object.entries(m.device_last_actor as Record<string, any>)) {
      if (info?.actor_id === member_id) delete m.device_last_actor[did];
    }
  }
  home.repo.record_event(key, null, 'ok', '已移除家庭成员', undefined, 'strategy');
  home.repo.write_model(key, m);
  return kept;
}

export function _precondition_member_room(
  home: Home,
  key: string,
  m: Row,
  mb: Row,
  reason_prefix: string = '提前预调',
): string | null {
  // Pre-warm or pre-cool a single member's personal bedroom on arriving/arrive (respecting roommate DND & manual priority).
  const bed_id = mb.bedroom_id;
  if (!hasValue(bed_id)) {
    return null;
  }
  const bed_rm = m.plan.rooms.find((r) => r.id === bed_id) ?? null;
  if (!bed_rm || bed_rm.zone === 'public') {
    return null;
  }
  const members = m.members || [];
  const sleeping_mate = members.some(
    (x) => x.id !== mb.id && x.presence === 'home' && hasValue(x.sleeping) && x.bedroom_id === bed_id,
  );
  if (hasValue(sleeping_mate) || hasValue(bed_rm.sleep)) {
    return null;
  }
  const season = (m.climate ?? {}).season ?? '夏';
  if (!['夏', '冬'].includes(season)) {
    return null;
  }
  const dev_ovs = m.device_overrides ?? {};
  const target_t = numeric(mb.pref_temp ?? 25.0);
  const desired_mode = season === '夏' ? '制冷' : '制热';
  const desired_fan = mb.ac_fan ?? '自动';
  const adjusted: any[] = [];
  for (let it of m.plan.items) {
    if (it.type !== 'ac') {
      continue;
    }
    const rm = room_for_item(m.plan, it);
    if (!rm || rm.id !== bed_id) {
      continue;
    }
    if (hasValue(dev_ovs[it.id])) {
      continue;
    }
    let ch: any = false;
    ch = apply_state_internal(home, key, m, it, 'power', true, `${mb.name}${reason_prefix}`, 'scene') || ch;
    ch = apply_state_internal(home, key, m, it, 'mode', desired_mode, '个人房间预调模式', 'scene') || ch;
    ch = apply_state_internal(home, key, m, it, 'target', target_t, '个人日常舒适温度', 'scene') || ch;
    if (contains(it, 'fan_speed')) {
      ch = apply_state_internal(home, key, m, it, 'fan_speed', desired_fan, '个人风速偏好', 'scene') || ch;
    }
    if (hasValue(ch)) {
      adjusted.push(it.name);
    }
  }
  if (!hasValue(adjusted)) {
    return null;
  }
  return `已${reason_prefix}${bed_rm.name}至 ${target_t}°C`;
}

export function _negotiate_public_ac(home: Home, key: string, m: Row, force_on: boolean = false): any {
  // Balance shared public-zone AC setpoint among all awake home members (respecting elder weight & pins).
  const clim = m.climate ?? {};
  const season = clim.season ?? '夏';
  if (!['夏', '冬'].includes(season)) {
    return null;
  }
  const awake = (m.members || []).filter((mb) => mb.presence === 'home' && !hasValue(mb.sleeping));
  if (!hasValue(awake)) {
    return null;
  }
  const now = Date.now() / 1000;
  let total_w: any = 0.0;
  let weighted_t: any = 0.0;
  let want_quiet: any = false;
  for (let mb of awake) {
    if (mb.ac_fan === '静音') {
      want_quiet = true;
    }
    total_w += 1.0;
    weighted_t += numeric(mb.pref_temp ?? 25.0);
  }
  const target_t = round(comfort_target(season, weighted_t / total_w) * 2) / 2;
  const desired_mode = season === '夏' ? '制冷' : '制热';
  const desired_fan = hasValue(want_quiet) ? '静音' : '自动';
  let changed: any = false;
  for (let ac of m.plan.items) {
    if (ac.type !== 'ac') {
      continue;
    }
    const rm = room_for_item(m.plan, ac);
    if (rm && rm.zone !== 'public') {
      continue;
    }
    if (hasValue(_is_ac_overridden(m, ac, (rm || {}).id ?? '', now))) {
      continue;
    }
    if (!hasValue(ac.power) && !hasValue(force_on)) {
      continue;
    }
    if (hasValue(force_on) && !hasValue(ac.power)) {
      apply_state_internal(home, key, m, ac, 'power', true, '成员舒适开启', 'strategy');
      changed = true;
    }
    if (ac.mode !== desired_mode) {
      apply_state_internal(home, key, m, ac, 'mode', desired_mode, '季节温控匹配', 'strategy');
      changed = true;
    }
    if (ac.target !== target_t) {
      apply_state_internal(home, key, m, ac, 'target', target_t, '多人共享温区协商', 'strategy');
      changed = true;
    }
    if (contains(ac, 'fan_speed') && ac.fan_speed !== desired_fan) {
      apply_state_internal(home, key, m, ac, 'fan_speed', desired_fan, '共处柔风设定', 'strategy');
      changed = true;
    }
  }
  if (!hasValue(changed) && size(awake) < 2) {
    return null;
  }
  const names = awake.map((x) => x.name).join('、');
  return `公共区（${names}同在）空调已调至 ${target_t}°C${hasValue(want_quiet) ? ' 静音' : ''}`;
}

function shouldAutoTriggerStageScene(home: Home, key: string, sceneId: string): boolean {
  const sc = home.repo.read_scenes(key)[sceneId];
  if (!sc || sc.auto_trigger === false) return false;
  if (sc.program?.blocks?.blocks?.some((n: any) => n.type === 'when' && !n.disabledReasons?.length)) {
    return false;
  }
  return true;
}

export function member_event(
  home: Home,
  key: string,
  m: Row,
  member_id: string,
  event: string,
  role: string = 'admin',
  syncTrackers: boolean = true,
): Row {
  // Handle independent per-member lifecycle event: sleep | wake | leave | arriving | arrive.
  if (role === 'guest') {
    throw new Problem('访客模式不可切换家庭成员状态。', 403);
  }
  if (!['sleep', 'wake', 'leave', 'arriving', 'arrive'].includes(event)) {
    throw new Problem(`不支持的成员动作：${event}`);
  }
  const members = sequence(m.members || []);
  const mb = members.find((x) => x.id === member_id || x.name === member_id) ?? null;
  if (!mb) {
    throw new Problem('找不到该家庭成员。', 404);
  }
  const now = Date.now() / 1000;
  const dev_ovs = m.device_overrides ?? {};
  const bed_id = mb.bedroom_id;
  let bed_rm: any = m.plan.rooms.find((r) => r.id === bed_id) ?? null;
  const season = (m.climate ?? {}).season ?? '夏';
  const cur_hour = _current_hour(m.climate ?? {});
  let house_action: any = 'none';
  let expl: any = '';

  if (event === 'sleep') {
    mb.presence = 'home';
    mb.sleeping = true;
    bed_rm = _apply_member_sleep_room(home, key, m, mb);
    const home_members = members.filter((x) => x.presence === 'home');
    if (hasValue(home_members) && home_members.every((x) => hasValue(x.sleeping))) {
      const autoTriggered = shouldAutoTriggerStageScene(home, key, 'sleep');
      if (autoTriggered) {
        trigger_scene(home, key, m, 'sleep', role);
      }
      for (let hm of home_members) {
        _apply_member_sleep_room(home, key, m, hm);
      }
      house_action = 'whole_home_sleep';
      expl = autoTriggered
        ? `${mb.name}已入睡，全员已歇息，已开启「睡眠」与夜间警戒`
        : `${mb.name}已入睡，全员已歇息（「睡眠」场景已关闭自动触发或由自定义规则接管）`;
    } else {
      evaluate_ambient_and_occupancy(home, key, m, now);
      house_action = 'bedroom_sleep';
      const r_name = bed_rm ? bed_rm.name : '卧室';
      const night_lvl = integer((mb.sleep_nightlight ?? 0) || 0);
      const light_note = night_lvl > 0 ? `保留 ${night_lvl}% 夜灯` : '已关灯';
      expl = `${mb.name}已入睡，${r_name}${light_note}并开启免打扰（其他房间不受影响）`;
    }
  } else if (event === 'wake') {
    mb.presence = 'home';
    mb.sleeping = false;
    const still_sleeping_mates = members.filter(
      (x) => x.id !== mb.id && x.presence === 'home' && hasValue(x.sleeping) && x.bedroom_id === bed_id,
    );
    if (hasValue(still_sleeping_mates)) {
      if (bed_rm) {
        bed_rm.sleep = true;
      }
      house_action = 'shared_room_protected';
      const mates_str = still_sleeping_mates.map((x) => x.name).join('、');
      const r_name = bed_rm ? bed_rm.name : '卧室';
      expl = `${mb.name}已起床，${mates_str}仍在${r_name}休息，保持该房间遮光免打扰`;
    } else {
      if (bed_rm) {
        bed_rm.sleep = false;
        const wake_curt = integer((mb.wake_curtain ?? 75) || 75);
        const wake_lvl = integer((mb.wake_light_level ?? 0) || 0);
        const natural_lux = numeric((m.climate ?? {}).lux ?? 150);
        for (let it of m.plan.items) {
          const rm = room_for_item(m.plan, it);
          if (!rm || rm.id !== bed_id || (dev_ovs[it.id] ?? {}).kind === 'pinned') {
            continue;
          }
          if (it.type === 'curtain' && 6.0 <= cur_hour && cur_hour < 18.5) {
            apply_state_internal(home, key, m, it, 'position', wake_curt, `${mb.name}起床拉开窗帘`, 'scene');
          } else if (it.type === 'lamp') {
            if (wake_lvl > 0 && natural_lux < 180.0) {
              apply_state_internal(home, key, m, it, 'power', true, `${mb.name}起床唤醒灯`, 'scene');
              apply_state_internal(home, key, m, it, 'level', wake_lvl, '起床唤醒亮度', 'scene');
              apply_state_internal(
                home,
                key,
                m,
                it,
                'color_temp',
                mb.light_temp ?? '自然光',
                '起床光色偏好',
                'scene',
              );
            } else if (hasValue(it.power) && integer((mb.sleep_nightlight ?? 0) || 0) > 0) {
              apply_state_internal(home, key, m, it, 'power', false, '天亮关闭睡眠夜灯', 'scene');
            }
          }
        }
      }
      house_action = 'bedroom_wake';
      const r_name = bed_rm ? bed_rm.name : '卧室';
      expl = `${mb.name}已起床，${r_name}已解除免打扰`;
    }
    if (m.mode === 'sleep') {
      m.mode = 'normal';
      m.security = 'disarmed';
      expl += '，客厅恢复日常与撤防';
    }
    const ac_note = _negotiate_public_ac(home, key, m, false);
    if (hasValue(ac_note)) {
      expl += `；${ac_note}`;
    }
  } else if (event === 'leave') {
    mb.presence = 'away';
    mb.sleeping = false;
    const remaining_home = members.filter((x) => x.presence === 'home');
    if (!hasValue(remaining_home)) {
      const autoTriggered = shouldAutoTriggerStageScene(home, key, 'away');
      if (autoTriggered) {
        trigger_scene(home, key, m, 'away', role);
      }
      house_action = 'whole_home_away';
      expl = autoTriggered
        ? `${mb.name}（最后一人）已离家，已自动开启「离家」并布防`
        : `${mb.name}（最后一人）已离家（「离家」场景已关闭自动触发或由自定义规则接管）`;
    } else {
      const exclusive_rids: any[] = [];

      let r_obj: any;

      for (let cand_rid of [bed_id]) {
        if (!hasValue(cand_rid) || contains(exclusive_rids, cand_rid)) {
          continue;
        }
        r_obj = m.plan.rooms.find((r) => r.id === cand_rid) ?? null;
        if (!hasValue(r_obj) || r_obj.zone === 'public') {
          continue;
        }
        const shared_with_home = remaining_home.some((x) => x.bedroom_id === cand_rid);
        if (!hasValue(shared_with_home) && !hasValue((m.occupied ?? {})[cand_rid])) {
          exclusive_rids.push(cand_rid);
        }
      }
      if (hasValue(mb.auto_off_on_leave ?? true) && hasValue(exclusive_rids)) {
        for (let cand_rid of exclusive_rids) {
          r_obj = m.plan.rooms.find((r) => r.id === cand_rid) ?? null;
          if (hasValue(r_obj)) {
            r_obj.sleep = false;
          }
        }
        const types = get_types(home);
        for (let it of m.plan.items) {
          const rm = room_for_item(m.plan, it);
          if (!rm || !contains(exclusive_rids, rm.id)) {
            continue;
          }
          if ((dev_ovs[it.id] ?? {}).kind === 'pinned') {
            continue;
          }
          if (contains((types[it.type] ?? {}).automation_roles || [], 'security')) {
            continue;
          }
          if (hasValue(it.power) && contains(it, 'power')) {
            apply_state_internal(home, key, m, it, 'power', false, `${mb.name}离家关闭专属区域`, 'scene');
          }
          if ((dev_ovs[it.id] ?? {}).kind !== 'pinned') {
            take(dev_ovs, it.id);
          }
        }
      }
      const ac_note = _negotiate_public_ac(home, key, m, false);
      house_action = 'partial_leave';
      const rem_names = remaining_home.map((x) => x.name).join('、');
      expl = `${mb.name}已离家，仅关闭个人专属区域；家中还有${rem_names}，保持公共供电与撤防`;
      if (hasValue(ac_note)) {
        expl += `；${ac_note}`;
      }
    }
  } else if (event === 'arriving') {
    const was_empty = !members.some((x) => x.presence === 'home');
    mb.presence = 'arriving';
    mb.sleeping = false;
    if (hasValue(was_empty)) {
      const autoTriggered = shouldAutoTriggerStageScene(home, key, 'arriving');
      if (autoTriggered) {
        trigger_scene(home, key, m, 'arriving', role);
      }
      _negotiate_public_ac(home, key, m, true);
      const personal_note = _precondition_member_room(home, key, m, mb, '归途预调');
      house_action = 'whole_home_arriving';
      expl = autoTriggered
        ? `${mb.name}（首位归家）快到家，家里目前无人，已解除警戒并准备公共环境`
        : `${mb.name}（首位归家）快到家，家里目前无人（「快到家」场景已关闭自动触发或由自定义规则接管）`;
      if (hasValue(personal_note)) {
        expl += `；${personal_note}`;
      }
    } else {
      const personal_note = _precondition_member_room(home, key, m, mb, '归途预调');
      house_action = 'personal_arriving';
      expl = `${mb.name}快到家，家中已有家人；${personal_note || '保持公共环境与家人状态不变'}`;
    }
  } else if (event === 'arrive') {
    const was_empty = !members.some((x) => x.presence === 'home' && x.id !== mb.id);
    const sleeping_others = members.filter(
      (x) => x.id !== mb.id && x.presence === 'home' && hasValue(x.sleeping),
    );
    mb.presence = 'home';
    mb.sleeping = false;
    if (hasValue(was_empty)) {
      const autoTriggered = shouldAutoTriggerStageScene(home, key, 'home');
      if (autoTriggered) {
        trigger_scene(home, key, m, 'home', role);
      }
      _negotiate_public_ac(home, key, m, true);
      const personal_note = _precondition_member_room(home, key, m, mb, '回家预调');
      house_action = 'whole_home_arrive';
      expl =
        (autoTriggered
          ? `欢迎${mb.name}回家，已解除警戒并准备舒适环境`
          : `欢迎${mb.name}回家（「在家」场景已关闭自动触发或由自定义规则接管）`) +
        (hasValue(personal_note) ? `；${personal_note}` : '');
    } else if (hasValue(sleeping_others)) {
      if (m.security === 'armed') {
        m.security = 'disarmed';
      }
      const late_lvl = integer((mb.late_return_level ?? 20) || 20);
      for (let it of m.plan.items) {
        const rm = room_for_item(m.plan, it);
        if (rm && ['entry', 'hall'].includes(rm.id) && it.type === 'lamp' && !hasValue(dev_ovs[it.id])) {
          apply_state_internal(home, key, m, it, 'power', true, `${mb.name}晚归静默迎宾`, 'scene');
          apply_state_internal(home, key, m, it, 'level', late_lvl, '晚归低亮不扰眠', 'scene');
          apply_state_internal(home, key, m, it, 'color_temp', '暖白', '晚归暖光', 'scene');
        }
      }
      const personal_note = _precondition_member_room(home, key, m, mb, '回家预调');
      house_action = 'silent_late_return';
      const slp_names = sleeping_others.map((x) => x.name).join('、');
      expl = `欢迎${mb.name}回家；${slp_names}正在休息，已启用静默迎宾（仅亮玄关微光 ${late_lvl}%）`;
      if (hasValue(personal_note)) {
        expl += `；${personal_note}`;
      }
    } else {
      if (m.mode === 'away') {
        m.mode = 'normal';
      }
      m.security = 'disarmed';
      const personal_note = _precondition_member_room(home, key, m, mb, '回家预调');
      const ac_note = _negotiate_public_ac(home, key, m, true);
      house_action = 'shared_comfort_sync';
      const parts = [personal_note, ac_note].filter((p) => hasValue(p));
      expl = `欢迎${mb.name}回家` + (hasValue(parts) ? `，${parts.join('；')}` : '');
    }
  }
  if (syncTrackers) {
    for (const it of m.plan?.items ?? []) {
      if (it.owner_member !== mb.id) continue;
      if (it.type === 'phone_tracker') {
        if (event === 'arriving') {
          it.distance_m = 800;
          it.moving_toward_home = true;
          it.zone = '归途';
        } else if (event === 'arrive') {
          it.distance_m = 15;
          it.moving_toward_home = false;
          it.zone = '在家';
        } else if (event === 'leave') {
          it.distance_m = 3200;
          it.moving_toward_home = false;
          it.zone = '外出';
        }
      } else if (it.type === 'bed_sensor') {
        if (event === 'sleep') {
          it.in_bed = true;
          if (!['浅睡', '深睡'].includes(it.sleep_stage)) it.sleep_stage = '浅睡';
        } else if (event === 'wake') {
          it.in_bed = false;
          it.sleep_stage = '清醒';
        }
      }
    }
  }
  m.members = members;
  m.lastStudioEvent = { event, member_id:mb.id, at: Date.now() };
  m.studioEvents=[...(m.studioEvents??[]),m.lastStudioEvent].slice(-16);
  const matching = home.repo
    .read_automations(key)
    .filter(
      (r) => hasValue(r.enabled ?? true) && r.trigger.kind === 'member_event' && r.trigger.event === event,
    );
  const auto_notes = _dispatch_rules(home, key, m, matching, cur_hour, mb.bedroom_id);
  if (hasValue(auto_notes)) {
    expl = `${expl}；${auto_notes.join('；')}`;
  }
  m.last_explanation = expl;
  home.repo.record_event(key, null, 'ok', expl, undefined, 'scene');
  home.repo.write_model(key, m);
  return { member: mb, house_action: house_action, explanation: expl };
}
