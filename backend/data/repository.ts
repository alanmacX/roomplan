import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { Problem, type Row } from '../domain.ts';
import bootstrap from './bootstrap.json' with { type: 'json' };
import types from './types.json' with { type: 'json' };
import defaults from './defaults.json' with { type: 'json' };
import { build_default_builtin_scene } from './presets.ts';

const schema = readFileSync(new URL('../../sql/schema.sql', import.meta.url), 'utf8');
const clock = (ts: number, withDate = false) => {
  const d = new Date(ts * 1000);
  return (withDate ? d.toLocaleDateString('sv-SE') + ' ' : '') + d.toTimeString().slice(0, 8);
};
export class Repository {
  readonly db: DatabaseSync;
  readonly mount_origin = bootstrap.mountOrigin;
  revisions: Record<string, number> = {};
  catalog_revision = 0;
  constructor(path: string, opts?: { fresh?: boolean }) {
    const fresh = Boolean(opts?.fresh);
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA busy_timeout=4000;' + schema);
    this.transaction(() => {
      const columns = this.db
        .prepare('pragma table_info(events)')
        .all()
        .map((c) => c.name);
      if (!columns.includes('source'))
        this.db.exec("ALTER TABLE events ADD COLUMN source TEXT NOT NULL DEFAULT 'system'");
      if (!columns.includes('actor')) this.db.exec('ALTER TABLE events ADD COLUMN actor TEXT');
      const seedType = this.db.prepare('INSERT OR IGNORE INTO device_types VALUES (?,?)');
      for (const [key, spec] of Object.entries(types)) seedType.run(key, JSON.stringify(spec));
      for (const [key, seed] of Object.entries(bootstrap.models)) {
        this.revisions[key] = 0;
        const exists = this.db.prepare('SELECT 1 FROM plans WHERE id=?').get(key);
        if (exists) {
          const storedRow = this.db.prepare('SELECT payload FROM plans WHERE id=?').get(key);
          if (storedRow) {
            const stored = JSON.parse(String(storedRow.payload));
            let dirty = false;
            if (!stored._automations_seeded_v1) {
              const ensureRule = this.db.prepare('INSERT OR IGNORE INTO automations VALUES (?,?,?)');
              for (const rule of defaults.DEFAULT_AUTOMATIONS) ensureRule.run(key, rule.id, JSON.stringify(rule));
              stored._automations_seeded_v1 = true;
              dirty = true;
            }
            if (!stored._sensor_pack_v1 && Array.isArray(seed.plan?.items) && Array.isArray(stored.plan?.items)) {
              const existingIds = new Set(stored.plan.items.map((it: Row) => it.id));
              for (const item of seed.plan.items as Row[]) {
                if ((types as Row)[item.type]?.hide_in_main && !existingIds.has(item.id)) {
                  stored.plan.items.push(structuredClone(item));
                  dirty = true;
                }
              }
              stored._sensor_pack_v1 = true;
              dirty = true;
            }
            if (dirty) {
              stored.seq = (stored.seq ?? 1) + 1;
              this.db.prepare('UPDATE plans SET payload=? WHERE id=?').run(JSON.stringify(stored), key);
            }
          }
          continue;
        }
        const model = structuredClone(seed) as Row;
        if (fresh) {
          if (model.plan && Array.isArray(model.plan.items)) model.plan.items = [];
          model.members = [];
          model.active_member_id = null;
        }
        model._sensor_pack_v1 = true;
        model._automations_seeded_v1 = true;
        model.climate.updated_ts = Date.now() / 1000;
        this.db.prepare('INSERT INTO plans VALUES (?,?)').run(key, JSON.stringify(model));
        for (const id of Object.keys(defaults.DEFAULT_SCENES))
          this.save_scene(key, id, build_default_builtin_scene(model.plan, id));
        if (!fresh) this.reset_automations(key);
      }
    });
  }
  transaction<T>(fn: () => T): T {
    if (this.db.isTransaction) return fn();
    const revisions = { ...this.revisions },
      catalog = this.catalog_revision;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      if (result instanceof Promise) throw new Error('SQLite transactions must be synchronous');
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      this.revisions = revisions;
      this.catalog_revision = catalog;
      throw err;
    }
  }
  list_plan_keys() {
    return Object.keys(this.revisions);
  }
  read_setting(k: string): any {
    const row = this.db.prepare('SELECT v FROM settings WHERE k=?').get(k);
    return row ? JSON.parse(String(row.v)) : null;
  }
  write_setting(k: string, v: any) {
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(k, JSON.stringify(v));
  }
  read_model(key: string): Row {
    const row = this.db.prepare('SELECT payload FROM plans WHERE id=?').get(key);
    if (!row) throw new Problem('找不到请求的户型方案。', 404);
    return JSON.parse(String(row.payload));
  }
  write_model(key: string, m: Row) {
    m.seq = (m.seq ?? 1) + 1;
    this.db.prepare('UPDATE plans SET payload=? WHERE id=?').run(JSON.stringify(m), key);
    this.revisions[key]++;
  }
  read_types(): Row {
    return Object.fromEntries(
      this.db
        .prepare('SELECT * FROM device_types ORDER BY rowid')
        .all()
        .map((r) => [r.code, JSON.parse(String(r.payload))]),
    );
  }
  save_type(code: string, spec: Row) {
    this.db.prepare('INSERT OR REPLACE INTO device_types VALUES (?,?)').run(code, JSON.stringify(spec));
    this.catalog_revision++;
  }
  delete_type(code: string) {
    this.db.prepare('DELETE FROM device_types WHERE code=?').run(code);
    this.catalog_revision++;
  }
  read_scenes(key: string): Row {
    return Object.fromEntries(
      this.db
        .prepare('SELECT * FROM scenes WHERE plan=? ORDER BY rowid')
        .all(key)
        .map((r) => [r.scene_id, JSON.parse(String(r.payload))]),
    );
  }
  save_scene(key: string, id: string, spec: Row) {
    this.db
      .prepare(
        'INSERT INTO scenes VALUES (?,?,?) ON CONFLICT(plan,scene_id) DO UPDATE SET payload=excluded.payload',
      )
      .run(key, id, JSON.stringify(spec));
    this.revisions[key]++;
  }
  delete_scene(key: string, id: string) {
    this.db.prepare('DELETE FROM scenes WHERE plan=? AND scene_id=?').run(key, id);
    this.revisions[key]++;
  }
  read_automations(key: string): Row[] {
    return this.db
      .prepare('SELECT payload FROM automations WHERE plan=? ORDER BY rowid')
      .all(key)
      .map((r) => JSON.parse(String(r.payload)));
  }
  save_automation(key: string, id: string, spec: Row) {
    this.db
      .prepare(
        'INSERT INTO automations VALUES (?,?,?) ON CONFLICT(plan,rule_id) DO UPDATE SET payload=excluded.payload',
      )
      .run(key, id, JSON.stringify(spec));
    this.revisions[key]++;
  }
  delete_automation(key: string, id: string) {
    this.db.prepare('DELETE FROM automations WHERE plan=? AND rule_id=?').run(key, id);
    this.revisions[key]++;
  }
  reset_automations(key: string) {
    for (const rule of defaults.DEFAULT_AUTOMATIONS) this.save_automation(key, rule.id, rule);
    return this.read_automations(key);
  }
  record_event(
    key: string,
    device: string | null,
    status: string,
    message: string,
    state: Row | null = null,
    source = 'system',
    actor: string | null = null,
  ) {
    this.db
      .prepare(
        'INSERT INTO events(plan,device,ts,status,source,actor,message,state) VALUES (?,?,?,?,?,?,?,?)',
      )
      .run(
        key,
        device,
        Date.now() / 1000,
        status,
        source,
        actor,
        message,
        state ? JSON.stringify(state) : null,
      );
    this.revisions[key]++;
  }
  query_events(
    key: string,
    device: string | null = null,
    limit = 35,
    allowed: string[] | null = null,
    now = Date.now() / 1000,
  ): Row[] {
    if (allowed?.length === 0) return [];
    const clauses = ['plan=?'],
      params = [key];
    if (device) {
      clauses.push('device=?');
      params.push(device);
    }
    if (allowed) {
      clauses.push('device IN (' + allowed.map(() => '?').join(',') + ')');
      params.push(...allowed);
    }
    return this.db
      .prepare('SELECT * FROM events WHERE ' + clauses.join(' AND ') + ' ORDER BY id DESC LIMIT ?')
      .all(...params, limit)
      .map((r: Row) => {
        const age = now - r.ts,
          redacted = !!r.actor && age > 3600;
        const message =
          redacted && r.message.startsWith(r.actor + ' · ') ? r.message.slice(r.actor.length + 3) : r.message;
        return {
          id: r.id,
          device: r.device,
          ts: Math.round(r.ts * 100) / 100,
          time: clock(r.ts, age > 43200),
          status: r.status,
          source: r.source,
          actor: redacted ? null : r.actor,
          actor_redacted: redacted,
          actor_remaining_sec: r.actor && !redacted ? Math.max(1, Math.floor(3600 - age)) : 0,
          message,
          state: r.state ? JSON.parse(r.state) : null,
        };
      });
  }
  // Give the inference engine a read-only view of already projected events, never a connection to the home database.
  query_events_sql(key: string, sql: string, allowed: string[] | null = null, limit = 20): Row[] {
    const query = sql
      .trim()
      .replace(/;$/, '')
      .replace(/\b(FROM|JOIN)\s+events\b/gi, '$1 logs');
    if (
      !/^select\b/i.test(query) ||
      /;|--|\/\*|\b(pragma|attach|sqlite_master|sqlite_schema|load_extension|recursive|randomblob|zeroblob|join|cross)\b/i.test(
        query,
      )
    )
      throw new Problem('SQL 查询仅支持单条只读 SELECT 语句，不允许分号或注释。');
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('CREATE TABLE logs(id,device,ts,time_str,status,source,actor,message,state)');
      const add = db.prepare('INSERT INTO logs VALUES (?,?,?,?,?,?,?,?,?)');
      for (const e of this.query_events(key, null, -1, allowed))
        add.run(
          e.id,
          e.device,
          e.ts,
          clock(e.ts, true),
          e.status,
          e.source,
          allowed ? null : e.actor,
          allowed && e.actor ? e.message.replace(e.actor + ' · ', '') : e.message,
          JSON.stringify(e.state),
        );
      db.exec('PRAGMA query_only=ON');
      return db.prepare('SELECT * FROM (' + query + ') LIMIT ?').all(Math.min(50, Math.max(1, limit)));
    } catch {
      throw new Problem('安全拦截：SQL 包含禁止的操作或受限表名。');
    } finally {
      db.close();
    }
  }
}
