import { studio, studioTick, readAlerts, readEnergyConfig, saveEnergyConfig } from './studio/service.ts';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import assets from '@fastify/static';
import QRCode from 'qrcode';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { Repository } from './data/repository.ts';
import pairing from './data/pairing.json' with { type: 'json' };
import schema from '../shared/rules.json' with { type: 'json' };
import { type Row, type Home, Problem, token, randomInt } from './domain.ts';
import { get_types, register_type, delete_type } from './device/registry.ts';
import { validateEnergyFormula } from '../shared/energy_formula.ts';
import { project_snapshot, check_edit_permission } from './control/projection.ts';
import { export_items_csv } from './control/assets.ts';
import { tick_plan } from './strategy/scheduler.ts';
import { member_event } from './strategy/household.ts';
import { fetchWeather } from './strategy/weather.ts';
import { planAction } from './api/plans.ts';
import { Inference } from './api/inference.ts';
import { setTimeout as delay } from 'node:timers/promises';

function loadEffectiveLlmConfig(repo: Repository, fresh = false) {
  const saved = repo.read_setting('llm_config') as Row | null;
  if (fresh && !saved) {
    return {
      base_url: '',
      api_key: '',
      model: '',
      thinking_budget: 0,
      persisted: false,
    };
  }
  const envKey = (
    process.env.HOME_LLM_API_KEY ||
    process.env.DEEPSEEK_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim();
  const envBudgetRaw = process.env.HOME_LLM_THINKING_BUDGET ?? '';
  const envBudget =
    envBudgetRaw !== ''
      ? Math.max(0, Math.min(32768, Math.round(Number(envBudgetRaw) || 0)))
      : process.env.HOME_LLM_THINKING === 'low'
        ? 1024
        : 0;
  return {
    base_url: String(saved?.base_url ?? (process.env.HOME_LLM_BASE_URL || (envKey ? 'https://api.deepseek.com' : ''))).trim(),
    api_key: saved && Object.hasOwn(saved, 'api_key') ? String(saved.api_key ?? '').trim() : envKey,
    model: String(saved?.model ?? (process.env.HOME_LLM_MODEL || 'deepseek-chat')).trim() || 'deepseek-chat',
    thinking_budget:
      saved && Number.isFinite(Number(saved.thinking_budget))
        ? Math.max(0, Math.min(32768, Math.round(Number(saved.thinking_budget))))
        : envBudget,
    persisted: Boolean(saved),
  };
}

function sanitizeLlmConfig(cfg: Row) {
  const key = String(cfg.api_key ?? '').trim();
  const preview = key ? (key.length > 8 ? `${key.slice(0, 4)}••••${key.slice(-4)}` : '••••') : '';
  return {
    base_url: String(cfg.base_url ?? ''),
    model: String(cfg.model ?? 'deepseek-chat'),
    thinking_budget: Math.max(0, Math.min(32768, Math.round(Number(cfg.thinking_budget) || 0))),
    api_key_set: Boolean(key),
    api_key_preview: preview,
  };
}

export async function createApp(path: string, timers = false, fresh = false) {
  mkdirSync(dirname(path), { recursive: true });
  const repo = new Repository(path, { fresh });
  const home: Home = {
    repo,
    _catalog: null,
    pending_confirms: Object.create(null),
    mount_origin: repo.mount_origin,
    on_member_event: (h, k, m, memberId, event, role) =>
      member_event(h, k, m, memberId, event, role, false),
  };
  const app = Fastify({ bodyLimit: 16 * 1024 * 1024 });
  const ai = new Inference();
  const initialLlm = loadEffectiveLlmConfig(repo, fresh);
  if (initialLlm.persisted) {
    ai.setLlmConfig({
      base_url: initialLlm.base_url,
      api_key: initialLlm.api_key,
      model: initialLlm.model,
      thinking_budget: initialLlm.thinking_budget,
    }).catch(() => {});
  } else if (fresh) {
    ai.setLlmConfig({ base_url: '', api_key: '', model: '', thinking_budget: 0 }).catch(() => {});
  }
  const sessions = new Map<string, Row>();
  const now = () => Date.now() / 1000;
  try {
    const savedSessions = repo.read_setting('sessions_v1');
    if (savedSessions && typeof savedSessions === 'object') {
      for (const [sid, s] of Object.entries(savedSessions as Record<string, Row>)) {
        if (s && Number(s.exp) > now()) sessions.set(sid, s);
      }
    }
  } catch {}
  const persistSessions = () => {
    for (const [key, s] of sessions) if (!s || Number(s.exp) <= now()) sessions.delete(key);
    try {
      const persisted = Object.fromEntries(
        [...sessions.entries()].filter(([, s]) => Boolean(s?.tab_only)),
      );
      repo.write_setting('sessions_v1', persisted);
    } catch {}
  };
  const pairs: Row = structuredClone(pairing);
  let latest = '';
  await app.register(cookie);
  app.setErrorHandler((e: any, req, res) => {
    if (!e.status && !e.statusCode) console.error(e);
    res.code(e.status ?? e.statusCode ?? 500).send({ error: e.message });
  });
  app.addHook('onRequest', async (req, res) => {
    res.header('cache-control', 'no-store');
    const origin = req.headers.origin;
    if (req.method !== 'GET' && origin) {
      let originHost = '';
      try {
        originHost = new URL(origin).host;
      } catch {
        throw new Problem('无效的跨站请求来源。', 403);
      }
      if (originHost !== req.headers.host) throw new Problem('无效的跨站请求来源。', 403);
    }
  });
  app.all('/api/*', async (req, res) => {
    const method = req.method,
      path = (req.params as any)['*'],
      post = method === 'POST';
    const query = req.query as Row,
      body = (req.body ?? {}) as Row;
    const headerTok = String(req.headers['x-session-token'] ?? '').trim();
    const isExplicitUnsignedTab = headerTok === 'none' || (!headerTok && query.tab === '1');
    const id = isExplicitUnsignedTab ? '' : headerTok || (req.cookies.home_demo ?? '');
    const session = id ? sessions.get(id) : undefined;
    let signed = !!(session && session.exp > now());
    let statusReason: string | null = null;
    if (signed && session && session.role === 'guest' && session.pass) {
      try {
        const gp = repo.read_model(String(session.plan || 'house')).guest_pass;
        if (!gp?.active || gp.expires_at <= now() || gp.pass_id !== session.pass) {
          sessions.delete(id);
          persistSessions();
          signed = false;
          statusReason = 'guest_expired';
        }
      } catch {
        signed = false;
      }
    }
    if (path === 'profiles' && method === 'GET') {
      const keys = repo.list_plan_keys();
      const reqPlan = String(query.plan ?? '').trim();
      const planKey = keys.includes(reqPlan) ? reqPlan : keys.includes('house') ? 'house' : keys[0];
      const m = planKey ? repo.read_model(planKey) : { members: [], guest_pass: null };
      const gp = m.guest_pass;
      const guestActive = Boolean(gp?.active && gp.expires_at > now());
      const savedTitle = String(repo.read_setting('home_name') || '').trim();
      return {
        plan: planKey || 'house',
        title: savedTitle || '我的家',
        members: Array.isArray(m.members)
          ? m.members.map((mb: Row) => ({
              id: mb.id,
              name: mb.name,
              avatar_url: mb.avatar_url || null,
              avatar_color: mb.avatar_color || 'blue',
            }))
          : [],
        guest_available: guestActive,
        guest_label: guestActive ? gp.label : null,
      };
    }
    if (path === 'status') {
      const status = await ai
        .run({ status: true })
        .catch(() => ({ jev_online: false, stage: 'next_stage_reserved' }));
      return {
        service: 'smart-home-demo',
        architecture: '5-layer',
        signedIn: !!signed,
        role: signed && session ? session.role : null,
        member_id:
          signed && session && session.role !== 'guest'
            ? (session.actors?.[String(query.plan || 'house')] ?? null)
            : null,
        ...(statusReason ? { reason: statusReason } : {}),
        router_status: status,
      };
    }
    if (path === 'pairing/devices' && post) {
      if (!signed || !session || session.role === 'guest') throw new Problem('请先以家庭成员身份登录。', 403);
      const name = String(body.name ?? '').trim();
      if (!name) throw new Problem('请填写设备名称。');
      const pairKeys = Object.keys(pairs);
      if (pairKeys.length >= 64) {
        const oldest = pairKeys.sort((a, b) => (pairs[a]?.ts ?? 0) - (pairs[b]?.ts ?? 0))[0];
        if (oldest) delete pairs[oldest];
      }
      if (body.energy_profile?.curve_mode === 'formula') {
        const extraVars = [
          ...(Array.isArray(body.capabilities) ? body.capabilities.map((c: any) => String(c?.key ?? '')).filter(Boolean) : []),
          ...(Array.isArray(body.read_capabilities) ? body.read_capabilities.map((c: any) => String(c?.key ?? '')).filter(Boolean) : []),
        ];
        const fRes = validateEnergyFormula(String(body.energy_profile.formula ?? ''), extraVars);
        if (!fRes.ok) throw new Problem(fRes.error || '能耗公式无效', 400);
      }
      latest = String(randomInt(10000000, 100000000));
      return (pairs[latest] = {
        setup_code: latest.slice(0, 4) + '-' + latest.slice(4),
        name,
        code: body.code || 'dev_' + token(2),
        device_kind: body.device_kind ?? undefined,
        category: body.category ?? 'appliance',
        automation_roles: Array.isArray(body.automation_roles) ? body.automation_roles : undefined,
        shape3d: body.shape3d ?? undefined,
        color: body.color ?? undefined,
        w: body.w ?? 44,
        h: body.h ?? 38,
        height3d: body.height3d ?? undefined,
        lumens_gain: body.lumens_gain ?? undefined,
        risk_level: body.risk_level ?? undefined,
        hide_in_main: body.hide_in_main ?? undefined,
        non_spatial: body.non_spatial ?? undefined,
        participation: body.participation ?? undefined,
        capabilities: body.capabilities ?? null,
        read_capabilities: body.read_capabilities ?? null,
        energy_profile: body.energy_profile ?? null,
        cap: body.cap ?? null,
        ts: now(),
      });
    }
    if (path === 'pairing/qr')
      return res.type('image/svg+xml').send(
        await QRCode.toString('http://' + req.headers.host + '/?pair=' + (query.code || '6219-8340'), {
          type: 'svg',
          margin: 2,
        }),
      );
    if (['login', 'auth/login'].includes(path) && post) {
      const pin = String(body.pin ?? body.passcode ?? '').trim();
      let role =
        (!pin && ['member', 'admin'].includes(body.role)) || pin === (process.env.HOME_DEMO_PIN || '2468')
          ? 'admin'
          : pin === '1357'
            ? 'member'
            : pin === '0000'
              ? 'guest'
              : '';
      const grant: Row = {};
      if (role === 'guest') {
        const reqPlan = String(body.plan ?? '').trim();
        const keys = repo.list_plan_keys();
        const gKey = keys.includes(reqPlan) ? reqPlan : keys.includes('house') ? 'house' : keys[0];
        if (gKey) {
          grant.plan = gKey;
          try {
            const gp = repo.read_model(gKey).guest_pass;
            if (gp?.active && gp.expires_at > now() && gp.pass_id) grant.pass = gp.pass_id;
          } catch {}
        }
      }
      if (!role)
        for (const key of repo.list_plan_keys()) {
          const gp = repo.read_model(key).guest_pass;
          if (gp?.active && gp.expires_at > now() && pin === gp.pin) {
            role = 'guest';
            grant.plan = key;
            grant.pass = gp.pass_id;
            break;
          }
        }
      if (!role) throw new Problem('访客口令不正确或已过期（默认演示口令: 0000）。', 401);
      const sid = token(24);
      const actors: Row = {};
      let boundMemberId: string | null = null;
      if (role !== 'guest' && body.member_id) {
        const reqPlan = String(body.plan ?? '').trim();
        const keys = repo.list_plan_keys();
        const planKey = keys.includes(reqPlan) ? reqPlan : keys.includes('house') ? 'house' : keys[0];
        if (planKey) {
          try {
            const pm = repo.read_model(planKey);
            const hit = (pm.members || []).find((mb: Row) => String(mb.id) === String(body.member_id));
            if (hit) {
              actors[planKey] = hit.id;
              boundMemberId = hit.id;
            }
          } catch {}
        }
      }
      const isTabOnly = Boolean(headerTok || body.tab_only);
      sessions.set(sid, { role, exp: now() + 43200, actors, version: token(6), tab_only: isTabOnly, ...grant });
      persistSessions();
      if (!isTabOnly) {
        res.setCookie('home_demo', sid, { path: '/', sameSite: 'strict', httpOnly: true, maxAge: 43200 });
      }
      return { signedIn: true, role, session_token: sid, member_id: boundMemberId, plan: grant.plan || null };
    }
    if (path === 'logout' && post) {
      if (id) {
        sessions.delete(id);
        persistSessions();
      }
      if (!headerTok && !body.tab_only) {
        res.clearCookie('home_demo', { path: '/' });
      }
      return { signedIn: false };
    }
    if (!signed || !session) throw new Problem('请先输入家庭角色口令登录系统。', 401);
    const activeSession = session;
    const { role } = activeSession;
    if (path === 'pairing/lookup') {
      check_edit_permission(home, role);
      const hit =
        pairs[
          latest && ['true', '1'].includes(query.latest)
            ? latest
            : String(query.code ?? '').replace(/\D/g, '')
        ];
      if (!hit) throw new Problem('未找到该配对码对应的设备，请先在设备配对页生成配对码。', 404);
      return hit;
    }
    if (path === 'settings/home' && (method === 'PUT' || method === 'POST')) {
      check_edit_permission(home, role);
      const name = String(body.name ?? '').trim();
      if (!name || name.length > 40) throw new Problem('请输入 1–40 字符的家庭名称。', 400);
      repo.write_setting('home_name', name);
      for (const k of repo.list_plan_keys()) {
        repo.revisions[k] = (repo.revisions[k] ?? 0) + 1;
      }
      return { ok: true, name };
    }
    if (path === 'types') {
      if (!post) return get_types(home);
      check_edit_permission(home, role);
      return { created: register_type(home, body), types: get_types(home) };
    }
    const delTypeM = /^types\/([a-zA-Z0-9_-]{1,80})$/.exec(path);
    if (delTypeM && method === 'DELETE') {
      check_edit_permission(home, role);
      delete_type(home, delTypeM[1]);
      return { deleted: delTypeM[1], types: get_types(home) };
    }
    if (path === 'llm/config') {
      check_edit_permission(home, role);
      if (method === 'GET') {
        const cfg = loadEffectiveLlmConfig(repo, fresh);
        const router_status = await ai.run({ status: true }).catch(() => ({ jev_online: false, llm_online: false }));
        return { ...sanitizeLlmConfig(cfg), router_status };
      }
      if (method === 'PUT' || method === 'POST') {
        const cur = loadEffectiveLlmConfig(repo, fresh);
        const base_url = String(body.base_url ?? cur.base_url).trim();
        if (base_url && !/^https?:\/\/.+/i.test(base_url)) {
          throw new Problem('接口地址需以 http:// 或 https:// 开头', 400);
        }
        const model = String(body.model ?? cur.model).trim() || 'deepseek-chat';
        const budgetNum = Number(body.thinking_budget ?? cur.thinking_budget);
        if (!Number.isFinite(budgetNum) || budgetNum < 0 || budgetNum > 32768) {
          throw new Problem('Thinking Budget 范围：0 ~ 32768', 400);
        }
        let api_key = cur.api_key;
        if (body.api_key === '__clear__' || body.clear_key === true) api_key = '';
        else if (typeof body.api_key === 'string' && body.api_key.trim()) api_key = body.api_key.trim();
        const savedCfg = {
          base_url,
          api_key,
          model,
          thinking_budget: Math.round(budgetNum),
        };
        repo.write_setting('llm_config', savedCfg);
        for (const k of repo.list_plan_keys()) {
          repo.revisions[k] = (repo.revisions[k] ?? 0) + 1;
        }
        const router_status = await ai.setLlmConfig(savedCfg);
        return { ...sanitizeLlmConfig(savedCfg), router_status };
      }
    }
    if (path === 'llm/models' && post) {
      check_edit_permission(home, role);
      const cur = loadEffectiveLlmConfig(repo, fresh);
      const base_url = String(body.base_url ?? cur.base_url).trim();
      if (base_url && !/^https?:\/\/.+/i.test(base_url)) {
        throw new Problem('接口地址需以 http:// 或 https:// 开头', 400);
      }
      const api_key =
        typeof body.api_key === 'string' && body.api_key.trim() ? body.api_key.trim() : cur.api_key;
      return await ai.listLlmModels({ base_url, api_key });
    }
    if (path === 'llm/test' && post) {
      check_edit_permission(home, role);
      return await ai.testLlm();
    }
    const [, key, action = ''] = /^plans\/(apartment|house|apple|custom)(?:\/(.*))?$/.exec(path) ?? [];
    if (!key) throw new Problem('请求的 API 路径不存在。', 404);
    const guest = role === 'guest';
    const version = () => [activeSession.version, key, repo.revisions[key], repo.catalog_revision].join(':');
    const validate = () => {
      if (!sessions.has(id) || activeSession.exp <= now()) throw new Problem('请先输入家庭角色口令登录系统。', 401);
      if (!guest) return;
      const gp = repo.read_model(key).guest_pass;
      if (
        activeSession.pass &&
        (activeSession.plan !== key || activeSession.pass !== gp?.pass_id || !gp?.active || gp.expires_at <= now())
      )
        throw new Problem('访客口令不正确或已过期（默认演示口令: 0000）。', 403);
      if (action === 'butler/confirm') {
        throw new Problem('访客模式无权执行高风险二次确认操作。', 403);
      }
      if (action.startsWith('butler/') && gp?.active && gp.expires_at > now() && !gp.allow_voice) {
        throw new Problem('当前访客通行证未开启语音助手权限。', 403);
      }
      if (
        ['scenes', 'automations', 'export'].includes(action) ||
        (method !== 'GET' &&
          !['guest/requests', 'butler/chat'].includes(action) &&
          !action.endsWith('/command'))
      )
        check_edit_permission(home, role);
    };
    validate();
    if (!guest && !action && method === 'GET' && query.since === version()) return { unchanged: true };
    if (action === 'export' && method === 'GET') {
      const csv = !query.format || query.format === 'csv';
      if (csv || ['1', 'true'].includes(query.download))
        res.header(
          'content-disposition',
          'attachment; filename="' + key + '-assets.' + (csv ? 'csv' : 'json') + '"',
        );
      if (csv) return res.type('text/csv;charset=utf-8').send('\uFEFF' + export_items_csv(home, key, role));
      const plan = repo.read_model(key).plan;
      return ['1', 'true'].includes(query.download) ? { items: plan.items } : plan;
    }
    if (action === 'weather/sync' && post) body.reading = await fetchWeather(body.city);
    if (action.endsWith('/command') && post) await delay(body.outcome === 'timeout' ? 650 : 60);
    validate();
    const model = repo.read_model(key);
    let actor = guest ? null : (activeSession.actors[key] ?? model.active_member_id);
    if (!guest && !model.members.some((m) => m.id === actor)) actor = model.active_member_id;
    const explicitActor = !guest && (body.actor_id || body.active_member_id);
    if (explicitActor && model.members.some((m) => m.id === explicitActor)) {
      actor = explicitActor;
    }
    body.actor_id = actor;
    body.active_member_id = actor;
    if (action === 'studio') {
      check_edit_permission(home, role);
      return repo.transaction(() => studio(home, key, model, post ? body : {}));
    }
    if (action === 'energy/config') {
      check_edit_permission(home, role);
      if (method === 'GET') return repo.transaction(() => readEnergyConfig(home, key, model));
      if (method === 'PUT' || method === 'POST')
        return repo.transaction(() => saveEnergyConfig(home, key, model, body));
    }
    const args = Object.fromEntries(Object.entries(query).map(([k, v]) => [k, [v]]));
    const run = () => planAction(home, key, model, action, method, body, args, role);
    if (action === 'butler/chat' && post && guest) {
      delete body.camera_frame;
      delete body.camera_room;
      body.router_mode = ['auto', 'force_llm', 'force_offline'].includes(body.router_mode)
        ? body.router_mode
        : 'auto';
      if (typeof body.text === 'string') body.text = body.text.trim().slice(0, 240);
    }
    const result =
      action === 'butler/chat' && post
        ? {
            ...(await ai.chat(home, key, role, body, id, validate)),
            snapshot: project_snapshot(home, key, role),
          }
        : method === 'GET'
          ? run()
          : repo.transaction(run);
    if (action === 'members/active' && post) {
      actor = activeSession.actors[key] = result.active_member_id;
      activeSession.version = token(6);
      persistSessions();
    }
    const delMemberM = /^members\/([A-Za-z0-9_-]{1,80})$/.exec(action);
    if (delMemberM && method === 'DELETE') {
      const deletedId = delMemberM[1];
      let changed = false;
      for (const [sid, s] of sessions) {
        if (s?.actors?.[key] === deletedId) {
          sessions.delete(sid);
          changed = true;
        }
      }
      if (changed) persistSessions();
    }
    const snap = result.snapshot ?? result;
    if (snap.plan && snap.seq != null) {
      if (!guest) {
        if (snap.members.some((m) => m.id === actor)) snap.active_member_id = actor;
        snap.rule_schema = schema;
        snap.energy_alerts = readAlerts(home, key);
        snap.automationNotices=repo.read_model(key).automationNotices??[];
      }
      snap.version = version();
      snap.catalog_revision = repo.catalog_revision;
    }
    return result;
  });
  for (const root of ['assets', 'vendor', 'dist'])
    if (existsSync(root))
      await app.register(assets, {
        root: resolve(root),
        prefix: root === 'dist' ? '/' : '/' + root + '/',
        decorateReply: false,
      });
  const timer = timers
    ? setInterval(() => {
        for (const key of repo.list_plan_keys())
          try {
            repo.transaction(() => tick_plan(home, key, now()));
            repo.transaction(() => studioTick(home, key, Date.now()));
          } catch (e) {
            console.error(key, e);
          }
      }, 300)
    : null;
  app.addHook('onClose', async () => {
    if (timer) clearInterval(timer);
    ai.close();
    repo.db.close();
  });
  return app;
}
if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      host: { type: 'string', default: process.env.HOST || '127.0.0.1' },
      port: { type: 'string', default: process.env.PORT || '8768' },
      db: { type: 'string', default: '.local/demo.sqlite3' },
      fresh: { type: 'boolean', default: false },
      verbose: { type: 'boolean' },
    },
  });
  const app = await createApp(values.db!, true, Boolean(values.fresh));
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => app.close());
  console.log(await app.listen({ host: values.host!, port: Number(values.port) }));
}
