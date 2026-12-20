// 数据面预热幂等回归（2026-12-20）：修复启动日志里
//   `数据面预热失败: UNIQUE constraint failed: data_source.id`
// 根因：历史行 ds_project_guest 的 user_id 被改写成真实默认用户，ensureProjectDataSource('guest')
// 查不到它却 INSERT 同一确定性 id → 撞主键，每次重启报一次。
import { describe, it, expect, beforeAll } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fsSync from 'node:fs';

process.env.DATA_DIR = fsSync.mkdtempSync(path.join(os.tmpdir(), 'yz-ds-idem-'));

const OWNER = 'user-yanzhipower-default';

let db: typeof import('../src/db.js').db;
let ensureProjectDataSource: typeof import('../src/services/datasource.js').ensureProjectDataSource;
let resolveBuiltinOwnerId: typeof import('../src/services/datasource.js').resolveBuiltinOwnerId;

beforeAll(async () => {
  ({ db } = await import('../src/db.js'));
  ({ ensureProjectDataSource, resolveBuiltinOwnerId } = await import('../src/services/datasource.js'));
});

function insertDriftedRow() {
  const now = Date.now();
  db.prepare(
    `INSERT INTO data_source (id, user_id, name, type, readonly, allow_write, builtin, status, created_at, updated_at)
     VALUES (?, ?, '言智项目库', 'project', 1, 0, 1, 'ok', ?, ?)`,
  ).run('ds_project_guest', OWNER, now, now);
}

describe('ensureProjectDataSource 幂等 / 不撞主键', () => {
  it('确定性 id 已被他人占用时不再抛 UNIQUE，且不篡改他人行', () => {
    db.prepare("INSERT OR REPLACE INTO user (id, username, password_hash, created_at) VALUES (?, ?, '!test', 0)").run(OWNER, 'admin');
    insertDriftedRow();

    let id = '';
    expect(() => { id = ensureProjectDataSource('guest'); }).not.toThrow();

    // 不能复用别人的确定性 id；应退化为本用户自己的新行。
    expect(id).not.toBe('ds_project_guest');
    expect(db.prepare('SELECT user_id FROM data_source WHERE id = ?').get(id)).toMatchObject({ user_id: 'guest' });
    // 历史漂移行原封不动。
    expect(db.prepare('SELECT user_id FROM data_source WHERE id = ?').get('ds_project_guest')).toMatchObject({ user_id: OWNER });
  });

  it('重复调用幂等：本用户内置项目库恒为一条', () => {
    ensureProjectDataSource('guest');
    ensureProjectDataSource('guest');
    const cnt = (db.prepare(
      "SELECT COUNT(*) AS c FROM data_source WHERE user_id = 'guest' AND builtin = 1 AND type = 'project'",
    ).get() as { c: number }).c;
    expect(cnt).toBe(1);
  });
});

describe('resolveBuiltinOwnerId 落到真实 owner', () => {
  it('存在非 guest 用户时优先默认管理员', () => {
    db.prepare("INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, '!test', 0)").run(OWNER, 'admin');
    expect(resolveBuiltinOwnerId()).toBe(OWNER);
  });
});
