import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/server.ts';

test('lifecycle & security regressions: fresh state, home name persistence, fail-closed guest ACL, pairing auth, member delete invalidation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-life-'));
  const dbPath = join(dir, 'fresh.sqlite3');
  const app = await createApp(dbPath, false, true);
  try {
    // 1. Fresh DB starts with 0 members, 0 items, empty LLM config
    const prof0 = await app.inject({ method: 'GET', url: '/api/profiles?plan=house' });
    assert.equal(prof0.statusCode, 200);
    const p0 = prof0.json();
    assert.equal(p0.members.length, 0);
    assert.equal(p0.title, '我的家');

    // 2. Unauthenticated pairing/lookup is rejected (401)
    const pairUnauth = await app.inject({ method: 'GET', url: '/api/pairing/lookup?latest=1' });
    assert.equal(pairUnauth.statusCode, 401);

    // Login as admin (tab_only)
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { role: 'admin', plan: 'house', tab_only: true },
    });
    assert.equal(loginRes.statusCode, 200);
    const adminTok = loginRes.json().session_token;
    const adminH = { 'x-session-token': adminTok };

    // 3. Fresh snapshot has null active_member_id and empty items
    const snap0 = (await app.inject({ method: 'GET', url: '/api/plans/house', headers: adminH })).json();
    assert.equal(snap0.active_member_id, null);
    assert.equal(snap0.plan.items.length, 0);

    // 4. First member auto-becomes active_member_id
    const m1Res = await app.inject({
      method: 'POST',
      url: '/api/plans/house/members',
      headers: adminH,
      payload: { name: '张三', avatar_color: 'blue', role: 'admin' },
    });
    assert.equal(m1Res.statusCode, 200);
    const m1 = m1Res.json().member;
    assert.equal(m1Res.json().snapshot.active_member_id, m1.id);

    // 5. Home name persists via PUT /api/settings/home -> GET /api/profiles
    const saveTitle = await app.inject({
      method: 'PUT',
      url: '/api/settings/home',
      headers: adminH,
      payload: { name: '云起之家' },
    });
    assert.equal(saveTitle.statusCode, 200);
    const prof1 = (await app.inject({ method: 'GET', url: '/api/profiles?plan=house' })).json();
    assert.equal(prof1.title, '云起之家');

    // Add second member and bind a dedicated tab session to it
    const m2Res = await app.inject({
      method: 'POST',
      url: '/api/plans/house/members',
      headers: adminH,
      payload: { name: '李四', avatar_color: 'green', role: 'member' },
    });
    const m2 = m2Res.json().member;
    const m2Login = (
      await app.inject({
        method: 'POST',
        url: '/api/login',
        payload: { role: 'admin', member_id: m2.id, plan: 'house', tab_only: true },
      })
    ).json();
    const m2H = { 'x-session-token': m2Login.session_token };

    // 6. Deleting member m2 invalidates m2's bound session immediately
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/plans/house/members/${m2.id}`,
      headers: adminH,
    });
    assert.equal(delRes.statusCode, 200);
    const m2After = await app.inject({ method: 'GET', url: '/api/plans/house', headers: m2H });
    assert.equal(m2After.statusCode, 401);

    // 7. Register custom high-risk device + add living lamp + private bedroom lamp
    const ctRes = await app.inject({
      method: 'POST',
      url: '/api/types',
      headers: adminH,
      payload: {
        name: '保险柜锁',
        code: 'safe_lock',
        risk_level: 'high',
        category: 'security',
        capabilities: [{ key: 'power', label: '开关', kind: 'bool', default: false }],
      },
    });
    assert.equal(ctRes.statusCode, 200);
    const safeDev = (
      await app.inject({
        method: 'POST',
        url: '/api/plans/house/devices',
        headers: adminH,
        payload: { type: 'safe_lock', name: '客厅保险柜', room_id: 'living' },
      })
    ).json().item;
    const livLamp = (
      await app.inject({
        method: 'POST',
        url: '/api/plans/house/devices',
        headers: adminH,
        payload: { type: 'lamp', name: '客厅灯', room_id: 'living' },
      })
    ).json().item;
    const bedLamp = (
      await app.inject({
        method: 'POST',
        url: '/api/plans/house/devices',
        headers: adminH,
        payload: { type: 'lamp', name: '主卧灯', room_id: 'bed' },
      })
    ).json().item;

    // 8. Guest pass scoped to 'living' + bait-and-switch & private-room request blocked
    const gpRes = await app.inject({
      method: 'POST',
      url: '/api/plans/house/guest/pass',
      headers: adminH,
      payload: { preset: 'party', hours: 2, allowed_rooms: ['living'] },
    });
    assert.equal(gpRes.statusCode, 200);
    const pin = gpRes.json().guest_pass.pin;
    const gLogin = (
      await app.inject({ method: 'POST', url: '/api/login', payload: { pin, tab_only: true } })
    ).json();
    assert.equal(gLogin.plan, 'house');
    const gH = { 'x-session-token': gLogin.session_token };

    const gSnap = (await app.inject({ method: 'GET', url: '/api/plans/house', headers: gH })).json();
    assert.ok(!gSnap.plan.items.some((x: any) => x.id === safeDev.id), 'high-risk custom device must be hidden from guest');
    assert.ok(gSnap.plan.items.some((x: any) => x.id === livLamp.id));

    const cmdHigh = await app.inject({
      method: 'POST',
      url: `/api/plans/house/devices/${safeDev.id}/command`,
      headers: gH,
      payload: { capability: 'power', value: true },
    });
    assert.equal(cmdHigh.statusCode, 403);

    const reqPriv = await app.inject({
      method: 'POST',
      url: '/api/plans/house/guest/requests',
      headers: gH,
      payload: {
        summary: '开一下客厅灯',
        actions: [{ deviceId: bedLamp.id, capability: 'power', value: true }],
      },
    });
    assert.equal(reqPriv.statusCode, 403);

    const reqPub = await app.inject({
      method: 'POST',
      url: '/api/plans/house/guest/requests',
      headers: gH,
      payload: {
        summary: '调亮一下',
        actions: [{ deviceId: livLamp.id, capability: 'power', value: true }],
      },
    });
    assert.equal(reqPub.statusCode, 200);
    assert.ok(reqPub.json().request.summary.includes('客厅灯'), 'target device name must be appended to summary');

    // 9. Fail-closed: turning 'living' private leaves allowed_rooms = [], which must expose 0 items
    const kitchenLamp = (
      await app.inject({
        method: 'POST',
        url: '/api/plans/house/devices',
        headers: adminH,
        payload: { type: 'lamp', name: '厨房灯', room_id: 'kitchen' },
      })
    ).json().item;
    await app.inject({
      method: 'PUT',
      url: '/api/plans/house/rooms/living',
      headers: adminH,
      payload: { private: true },
    });
    const gSnapClosed = (await app.inject({ method: 'GET', url: '/api/plans/house', headers: gH })).json();
    assert.ok(!gSnapClosed.plan.items.some((x: any) => x.id === kitchenLamp.id), 'empty allowed_rooms must fail closed');
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('custom-built floorplan persists openings/furniture and snaps devices physically to windows, doors, walls & clear floor', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-place-'));
  const dbPath = join(dir, 'fresh.sqlite3');
  const app = await createApp(dbPath, false, true);
  try {
    const loginRes = (await app.inject({
      method: 'POST', url: '/api/login',
      payload: { role: 'admin', plan: 'house', tab_only: true },
    })).json();
    const h = { 'x-session-token': loginRes.session_token };
    const snap0 = (await app.inject({ method: 'GET', url: '/api/plans/house', headers: h })).json();

    const customPlan = {
      key: 'house',
      title: '测试公寓',
      custom_built: true,
      outline: [[0, 0], [500, 0], [500, 400], [0, 400]],
      rooms: [{ id: 'r1', name: '起居室', zone: 'public', p: [[0, 0], [500, 0], [500, 400], [0, 400]], tag: [250, 200], sleep: false, private: false }],
      walls: [
        { a: [0, 0], b: [500, 0] },
        { a: [500, 0], b: [500, 400] },
        { a: [500, 400], b: [0, 400] },
        { a: [0, 400], b: [0, 0] },
      ],
      doors: [{ a: [50, 400], b: [140, 400] }],
      windows: [{ a: [150, 0], b: [350, 0] }],
      openings: [
        { id: 'd1', kind: 'door', x: 95, y: 400, ux: 1, uz: 0, width: 90, flip: 1, sill: 0 },
        { id: 'w1', kind: 'window', x: 250, y: 0, ux: 1, uz: 0, width: 200, flip: 1, sill: 80 },
      ],
      furniture: [
        { id: 'f1', kind: 'sofa3', label: '沙发', x: 250, y: 200, w: 200, d: 100, angle: 0 },
      ],
      items: [],
    };
    const putRes = await app.inject({
      method: 'PUT', url: '/api/plans/house', headers: h,
      payload: { rev: snap0.rev, replace: true, force: true, plan: customPlan },
    });
    assert.equal(putRes.statusCode, 200);
    assert.equal(putRes.json().plan.custom_built, true);
    assert.equal(putRes.json().plan.openings.length, 2);
    assert.equal(putRes.json().plan.furniture.length, 1);

    const curtain = (await app.inject({
      method: 'POST', url: '/api/plans/house/devices', headers: h,
      payload: { type: 'curtain', name: '起居室窗帘', room_id: 'r1' },
    })).json().item;
    assert.ok(Math.abs(curtain.y - 16) <= 2, `curtain should snap inward from north window, got y=${curtain.y}`);

    const lock = (await app.inject({
      method: 'POST', url: '/api/plans/house/devices', headers: h,
      payload: { type: 'lock', name: '入户门锁', room_id: 'r1' },
    })).json().item;
    assert.ok(lock.y >= 370 && lock.y <= 398, `lock should snap near south door, got y=${lock.y}`);

    const ac = (await app.inject({
      method: 'POST', url: '/api/plans/house/devices', headers: h,
      payload: { type: 'ac', name: '起居室空调', room_id: 'r1' },
    })).json().item;
    const onWall = ac.x <= 25 || ac.x >= 475 || ac.y <= 25 || ac.y >= 375;
    assert.ok(onWall, `AC should snap to room wall, got (${ac.x}, ${ac.y})`);

    const purifier = (await app.inject({
      method: 'POST', url: '/api/plans/house/devices', headers: h,
      payload: { type: 'purifier', name: '净化器', room_id: 'r1' },
    })).json().item;
    const hitsSofa = Math.abs(purifier.x - 250) < 100 && Math.abs(purifier.y - 200) < 50;
    assert.ok(!hitsSofa, `purifier should avoid sofa footprint, got (${purifier.x}, ${purifier.y})`);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
