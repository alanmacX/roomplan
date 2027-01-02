import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Repository } from '../backend/data/repository.ts';

const { values } = parseArgs({
  options: {
    db: { type: 'string', default: '.local/demo.sqlite3' },
    fresh: { type: 'boolean', default: false },
  },
});

const dbPath = resolve(String(values.db));
mkdirSync(dirname(dbPath), { recursive: true });

const repo = new Repository(dbPath, { fresh: Boolean(values.fresh) });
const planKeys = repo.list_plan_keys();
const typeCount = Object.keys(repo.read_types()).length;
const mode = values.fresh ? '空白初始化库 (--fresh)' : '完整演示库';

console.log(`已初始化 SQLite 数据库：${dbPath}`);
console.log(`模式：${mode} | 户型方案：${planKeys.join(', ')} | 设备类型：${typeCount} 类`);
repo.db.close();
