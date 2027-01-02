import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { Repository } from '../backend/data/repository.ts';
import { type Home } from '../backend/domain.ts';
import { get_types, valid_cap_value } from '../backend/device/registry.ts';
import { dispatch_command } from '../backend/control/service.ts';
import { update_environment } from '../backend/strategy/engine.ts';
import { measure } from '../backend/studio/energy.ts';

function makeHome(): Home {
  const repo = new Repository(':memory:');
  return { repo, mount_origin: repo.mount_origin, _catalog: null, pending_confirms: {} };
}

function getVacuum(m: any) {
  return m.plan.items.find((it: any) => it.type === 'vacuum');
}

test('vacuum catalog enriches target_room wildcard and validates dynamic room ids', () => {
  const home = makeHome();
  const types = get_types(home);
  assert.deepEqual(types.vacuum.caps.target_room, ['*']);
  assert.equal(types.vacuum.cap_meta.target_room.default, 'all');
  assert.equal(valid_cap_value(types.vacuum.caps.target_room, 'all'), true);
  assert.equal(valid_cap_value(types.vacuum.caps.target_room, 'kitchen'), true);
  assert.equal(valid_cap_value(types.vacuum.caps.target_room, ''), false);
  assert.equal(valid_cap_value(types.vacuum.caps.target_room, 'bad room!'), false);
  assert.equal(valid_cap_value(types.vacuum.caps.target_room, 123), false);
});

test('vacuum room-targeted cleaning, mode/power coherence, and sleep DND guard', () => {
  const home = makeHome();
  const key = 'house';
  const m = home.repo.read_model(key);
  const vac = getVacuum(m);
  assert.ok(vac, 'house fixture should include a robot vacuum');

  // Target kitchen and turn on from docked state -> auto-switches mode to 自动清扫
  const targetRoom = m.plan.rooms.find((r: any) => r.zone === 'public' && r.id !== 'living') || m.plan.rooms[0];
  dispatch_command(home, key, m, vac.id, { capability: 'target_room', value: targetRoom.id }, 'admin');
  assert.equal(vac.target_room, targetRoom.id);
  dispatch_command(home, key, m, vac.id, { capability: 'power', value: true }, 'admin');
  assert.equal(vac.power, true);
  assert.equal(vac.mode, '自动清扫');

  // Switching mode to 回充 turns power off
  dispatch_command(home, key, m, vac.id, { capability: 'mode', value: '回充' }, 'admin');
  assert.equal(vac.power, false);
  assert.equal(vac.mode, '回充');

  // Switching directly to 沿边 wakes power on and is NOT reported as staged
  const edgeRes = dispatch_command(home, key, m, vac.id, { capability: 'mode', value: '沿边' }, 'admin');
  assert.equal(vac.power, true);
  assert.equal(vac.mode, '沿边');
  assert.equal(edgeRes.staged, false);

  // Put bedroom into sleep DND via update_room (same path used by AI set_room_dnd tool)
  const bed = m.plan.rooms.find((r: any) => r.zone === 'rest') || m.plan.rooms.find((r: any) => /卧/.test(r.name));
  assert.ok(bed, 'house fixture should include a bedroom');
  bed.sleep = false;
  update_environment(home, key, m, { update_room: { room: bed.id, sleep: true } });
  assert.equal(bed.sleep, true);

  // Directly targeting sleeping bedroom is blocked with 409
  assert.throws(
    () => dispatch_command(home, key, m, vac.id, { capability: 'target_room', value: bed.id }, 'admin'),
    (err: any) => err?.status === 409,
  );

  // Whole-home cleaning succeeds and records skipped sleeping bedroom
  dispatch_command(home, key, m, vac.id, { capability: 'target_room', value: 'all' }, 'admin');
  dispatch_command(home, key, m, vac.id, { capability: 'mode', value: '回充' }, 'admin');
  dispatch_command(home, key, m, vac.id, { capability: 'power', value: true }, 'admin');
  const recent = home.repo.query_events(key, vac.id, 5);
  assert.ok(recent.some((ev: any) => String(ev.message).includes('已自动避开睡眠中的') && String(ev.message).includes(bed.name)));
});

test('vacuum respects guest private-room isolation and service pass restrictions', () => {
  const home = makeHome();
  const key = 'house';
  const m = home.repo.read_model(key);
  const vac = getVacuum(m);
  const openRoom = m.plan.rooms.find((r: any) => !r.private && r.zone === 'public');
  const privRoom = m.plan.rooms.find((r: any) => r.private || r.zone === 'rest');
  assert.ok(openRoom && privRoom);

  m.guest_pass = {
    active: true,
    label: '朋友来访',
    preset: 'friend',
    allowed_rooms: [openRoom.id],
    expires_at: Date.now() / 1000 + 3600,
    temp_rooms: {},
  };

  // Guest can target allowed open room
  dispatch_command(home, key, m, vac.id, { capability: 'target_room', value: openRoom.id }, 'guest');
  assert.equal(vac.target_room, openRoom.id);

  // Guest cannot target private room
  assert.throws(
    () => dispatch_command(home, key, m, vac.id, { capability: 'target_room', value: privRoom.id }, 'guest'),
    (err: any) => err?.status === 403,
  );

  // Service pass blocks vacuum completely
  m.guest_pass.preset = 'service';
  assert.throws(
    () => dispatch_command(home, key, m, vac.id, { capability: 'power', value: true }, 'guest'),
    (err: any) => err?.status === 403,
  );
});

test('energy measure handles suction drain, low-battery auto-dock, and docked recharge', () => {
  const home = makeHome();
  const key = 'house';
  const m = home.repo.read_model(key);
  const vac = getVacuum(m);
  const s: any = { devices: {}, threshold: 2500, daily_budget: 15, hours: 4, price: 0.6 };
  const t0 = 1_700_000_000_000;

  // Suction-proportional power draw
  vac.power = true;
  vac.mode = '自动清扫';
  vac.battery = 80;
  vac.suction = '轻柔';
  measure(home, key, m, s, t0);
  const gentleW = s.devices[vac.id].watts;

  vac.suction = '强力';
  measure(home, key, m, s, t0 + 1000);
  const strongW = s.devices[vac.id].watts;
  assert.ok(strongW > gentleW, `expected strong (${strongW}W) > gentle (${gentleW}W)`);

  // Drain battery below 15% triggers auto-dock
  s.devices[vac.id].battery = 15.05;
  s.devices[vac.id].ts = t0 + 1000;
  s.devices[vac.id].watts = 45;
  s.devices[vac.id].on = true;
  const lowRes = measure(home, key, m, s, t0 + 10_000);
  assert.equal(lowRes.modelChanged, true);
  assert.equal(vac.mode, '回充');
  assert.equal(vac.power, false);

  // Recharges gently while docked
  const batAfterDock = s.devices[vac.id].battery;
  s.devices[vac.id].ts = t0 + 10_000;
  s.devices[vac.id].on = false;
  measure(home, key, m, s, t0 + 19_000);
  assert.ok(s.devices[vac.id].battery > batAfterDock, 'docked vacuum should recharge battery');
});

test('walk.js roomSweepPath produces walkable zigzag and edge waypoints across rooms', () => {
  const walkSrc = readFileSync(join(process.cwd(), 'walk.js'), 'utf8');
  const ctx: any = { window: {} };
  vm.runInNewContext(walkSrc, ctx);
  assert.equal(typeof ctx.window.createRoomWalker, 'function');

  class Vec3 {
    x: number;
    y: number;
    z: number;
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    clone() {
      return new Vec3(this.x, this.y, this.z);
    }
  }
  const T = { Vector3: Vec3 };
  const source = {
    rooms: [
      {
        id: 'living',
        name: '客厅',
        center: [0, 0],
        outline: [[-2, -2], [2, -2], [2, 2], [-2, 2]],
      },
      {
        id: 'kitchen',
        name: '厨房',
        center: [4, 0],
        outline: [[2, -2], [6, -2], [6, 2], [2, 2]],
      },
    ],
    portals: [
      { approach: [1.6, 0], exit: [2.4, 0], t: [0, 1], w: 1.2 },
    ],
    obstacles: [
      // Small coffee table obstacle inside living room
      [[-0.4, -0.4], [0.4, -0.4], [0.4, 0.4], [-0.4, 0.4]],
    ],
    spawnHint: [-1.2, 0],
  };

  const w = ctx.window.createRoomWalker(T, source);
  const zigzag = w.roomSweepPath('living', { mode: 'zigzag' });
  const edge = w.roomSweepPath('living', { mode: 'edge' });
  assert.ok(Array.isArray(zigzag) && zigzag.length >= 4, 'zigzag should yield multiple waypoints');
  assert.ok(Array.isArray(edge) && edge.length >= 4, 'edge should yield multiple waypoints');
  for (const pt of [...zigzag, ...edge]) {
    assert.equal(w.isWalkable(pt.x, pt.z), true, `waypoint (${pt.x}, ${pt.z}) must be walkable`);
  }
  const nw = w.nearestWalkable({ x: 0, z: 0 });
  assert.ok(nw && w.isWalkable(nw.x, nw.z), 'nearestWalkable should return a valid walkable point');
});
