import { type Row, size, hasValue, contains, numeric, integer, round } from '../domain.ts';
export function normalize_member_profile(mb: Row, plan: Row | null = null): Row {
  // Ensure a member dictionary contains every validated personal-profile field.
  const rooms = (plan || {}).rooms || [];
  const rids = rooms.filter((r) => !hasValue(r.restricted) && hasValue(r.id)).map((r) => r.id ?? '');
  const fallback_id = hasValue(rids) ? rids[0] : '';
  const bed_fallback =
    rooms.filter((r) => r.zone === 'rest' && contains(rids, r.id)).map((r) => r.id)[0] ?? fallback_id;
  function _clamp_step(val: any, lo: number, hi: number, fallback: number, step: number = 0.5): number {
    let num: any;
    try {
      num = numeric(val);
    } catch (error) {
      num = fallback;
    }
    num = Math.max(lo, Math.min(hi, num));
    return round(round(num / step) * step, 1);
  }
  function _clamp_int(val: any, lo: number, hi: number, fallback: number): number {
    let num: any;
    try {
      num = integer(round(numeric(val)));
    } catch (error) {
      num = fallback;
    }
    return Math.max(lo, Math.min(hi, num));
  }
  function _hhmm(val: any, fallback: string): string {
    const s = String(val || '').trim();
    const parts = s.split(':');
    if (size(parts) === 2 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
      let [hh, mm] = [integer(parts[0]), integer(parts[1])];
      if (0 <= hh && hh <= 23 && 0 <= mm && mm <= 59) {
        return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      }
    }
    return fallback;
  }
  let bedroom_id: any = String(mb.bedroom_id || '');
  if (!contains(rids, bedroom_id)) {
    bedroom_id = bed_fallback;
  }
  let presence: any = String(mb.presence || 'home');
  if (!['home', 'away', 'arriving'].includes(presence)) {
    presence = 'home';
  }
  let ac_fan: any = String(mb.ac_fan || '自动');
  if (ac_fan === '低风') ac_fan = '静音';
  if (!['静音', '自动', '强风'].includes(ac_fan)) {
    ac_fan = '自动';
  }
  let sleep_ac_fan: any = String(mb.sleep_ac_fan || '静音');
  if (sleep_ac_fan === '低风') sleep_ac_fan = '静音';
  if (!['静音', '自动', '强风'].includes(sleep_ac_fan)) {
    sleep_ac_fan = '静音';
  }
  let light_temp: any = String(mb.light_temp || '自然光');
  if (!['暖白', '自然光', '冷白'].includes(light_temp)) {
    light_temp = '自然光';
  }
  const raw_fav = mb.favorite_scenes;
  let fav_scenes: any;
  if (Array.isArray(raw_fav)) {
    fav_scenes = raw_fav
      .filter((x) => hasValue(String(x).trim()))
      .map((x) => String(x).trim())
      .slice(0, 3);
  } else {
    fav_scenes = ['home', 'sleep'];
  }
  let avatar_color: any = String(mb.avatar_color || '');
  if (!['blue', 'rose', 'amber', 'mint', 'indigo', 'violet'].includes(avatar_color)) {
    avatar_color = 'blue';
  }
  const default_avatar_by_id: Row = {
    dad: 'assets/avatars/dad.jpg',
    mom: 'assets/avatars/mom.jpg',
    grandma: 'assets/avatars/grandma.jpg',
    son: 'assets/avatars/son.jpg',
    me: 'assets/avatars/me.jpg',
  };
  const raw_av = String(mb.avatar_url || '').trim();
  let avatar_url: any;
  if (raw_av.startsWith('assets/avatars/') || raw_av.startsWith('https://') || raw_av.startsWith('http://')) {
    avatar_url = raw_av.slice(0, 512);
  } else if (raw_av.startsWith('data:image/') && size(raw_av) <= 160000) {
    avatar_url = raw_av;
  } else {
    avatar_url = default_avatar_by_id[String(mb.id || '')] ?? 'assets/avatars/extra1.jpg';
  }
  return {
    id: String(mb.id || 'm_1'),
    name: String(mb.name || '成员'),
    avatar_color: avatar_color,
    avatar_url: avatar_url,
    bedroom_id: bedroom_id,
    presence: presence,
    sleeping: presence === 'home' ? hasValue(mb.sleeping ?? false) : false,
    pref_temp: _clamp_step(mb.pref_temp, 18.0, 29.0, 25.0),
    sleep_temp: _clamp_step(mb.sleep_temp, 18.0, 29.0, 26.0),
    ac_fan: ac_fan,
    sleep_ac_fan: sleep_ac_fan,
    light_temp: light_temp,
    light_level: _clamp_int(mb.light_level, 20, 100, 75),
    sleep_nightlight: _clamp_int(mb.sleep_nightlight, 0, 25, 0),
    sleep_curtain: _clamp_int(mb.sleep_curtain, 0, 30, 0),
    wake_curtain: _clamp_int(mb.wake_curtain, 0, 100, 75),
    wake_light_level: _clamp_int(mb.wake_light_level, 0, 100, 45),
    bedtime: _hhmm(mb.bedtime, '23:00'),
    waketime: _hhmm(mb.waketime, '07:30'),
    auto_schedule: hasValue(mb.auto_schedule ?? true),
    late_return_level: _clamp_int(mb.late_return_level, 10, 40, 20),
    auto_off_on_leave: hasValue(mb.auto_off_on_leave ?? true),
    favorite_scenes: fav_scenes,
  };
}

export function default_members_for_plan(plan: Row, preset: string = 'family'): Array<Row> {
  // Generate progressive household member profiles supporting both 1-person solo & multi-gen family modes.
  const rooms = plan.rooms || [];
  const rids = new Set<any>(rooms.map((r) => r.id));
  const fallback_id = hasValue(rooms) ? (rooms[0].id ?? '') : '';
  const master_id = contains(rids, 'master')
    ? 'master'
    : contains(rids, 'bed')
      ? 'bed'
      : (rooms.filter((r) => r.zone === 'rest').map((r) => r.id)[0] ?? fallback_id);
  const elder_id = contains(rids, 'elder') ? 'elder' : contains(rids, 'bed2') ? 'bed2' : master_id;
  const son_id = contains(rids, 'study') ? 'study' : contains(rids, 'bed3') ? 'bed3' : master_id;
  let raw: any;
  if (preset === 'solo') {
    raw = [
      {
        id: 'me',
        name: '我',
        avatar_color: 'indigo',
        avatar_url: 'assets/avatars/me.jpg',
        bedroom_id: master_id,
        presence: 'home',
        sleeping: false,
        pref_temp: 25.0,
        sleep_temp: 26.0,
        ac_fan: '自动',
        sleep_ac_fan: '静音',
        light_temp: '自然光',
        light_level: 75,
        sleep_nightlight: 0,
        sleep_curtain: 0,
        wake_curtain: 80,
        wake_light_level: 45,
        bedtime: '23:00',
        waketime: '07:30',
        auto_schedule: true,
        late_return_level: 20,
        auto_off_on_leave: true,
        favorite_scenes: ['home', 'sleep'],
      },
    ];
  } else {
    raw = [
      {
        id: 'dad',
        name: '爸爸',
        avatar_color: 'blue',
        avatar_url: 'assets/avatars/dad.jpg',
        bedroom_id: master_id,
        presence: 'home',
        sleeping: false,
        pref_temp: 24.5,
        sleep_temp: 25.5,
        ac_fan: '自动',
        sleep_ac_fan: '静音',
        light_temp: '自然光',
        light_level: 70,
        sleep_nightlight: 0,
        sleep_curtain: 0,
        wake_curtain: 85,
        wake_light_level: 50,
        bedtime: '23:00',
        waketime: '07:15',
        auto_schedule: true,
        late_return_level: 20,
        auto_off_on_leave: true,
        favorite_scenes: ['home', 'sleep'],
      },
      {
        id: 'mom',
        name: '妈妈',
        avatar_color: 'rose',
        avatar_url: 'assets/avatars/mom.jpg',
        bedroom_id: master_id,
        presence: 'home',
        sleeping: false,
        pref_temp: 25.5,
        sleep_temp: 26.0,
        ac_fan: '静音',
        sleep_ac_fan: '静音',
        light_temp: '暖白',
        light_level: 65,
        sleep_nightlight: 0,
        sleep_curtain: 0,
        wake_curtain: 75,
        wake_light_level: 40,
        bedtime: '23:30',
        waketime: '07:45',
        auto_schedule: true,
        late_return_level: 20,
        auto_off_on_leave: true,
        favorite_scenes: ['home', 'sleep'],
      },
      {
        id: 'grandma',
        name: '奶奶',
        avatar_color: 'amber',
        avatar_url: 'assets/avatars/grandma.jpg',
        bedroom_id: elder_id,
        presence: 'home',
        sleeping: false,
        pref_temp: 27.0,
        sleep_temp: 27.5,
        ac_fan: '静音',
        sleep_ac_fan: '静音',
        light_temp: '暖白',
        light_level: 85,
        sleep_nightlight: 12,
        sleep_curtain: 0,
        wake_curtain: 65,
        wake_light_level: 35,
        bedtime: '21:30',
        waketime: '06:30',
        auto_schedule: true,
        late_return_level: 25,
        auto_off_on_leave: true,
        favorite_scenes: ['sleep', 'home'],
      },
      {
        id: 'son',
        name: '儿子',
        avatar_color: 'mint',
        avatar_url: 'assets/avatars/son.jpg',
        bedroom_id: son_id,
        presence: 'home',
        sleeping: false,
        pref_temp: 25.0,
        sleep_temp: 26.0,
        ac_fan: '自动',
        sleep_ac_fan: '静音',
        light_temp: '冷白',
        light_level: 80,
        sleep_nightlight: 0,
        sleep_curtain: 10,
        wake_curtain: 90,
        wake_light_level: 65,
        bedtime: '22:00',
        waketime: '07:00',
        auto_schedule: true,
        late_return_level: 20,
        auto_off_on_leave: true,
        favorite_scenes: ['sleep'],
      },
    ];
  }
  return raw.map((mb) => normalize_member_profile(mb, plan));
}
