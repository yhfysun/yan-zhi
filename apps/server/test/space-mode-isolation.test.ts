/**
 * 目录按模式隔离 + 多目录（2026-12-13 用户拍板）。
 *
 * 钉两件事（都属"错了不报错、只是列表少数据"的静默坑）：
 *   ① 迁移把新列加上了：space.modes_json / space.dirs_json / conversation.modes_json。
 *   ② 存量目录归属回填 SQL 的并集语义：取目录下会话 mode 去重并集；无会话 → ["office"]。
 *      （server/db.ts 用 JS 逐行回填，core/db/schema.ts 用同语义的 json_group_array SQL；
 *        这里验证该 SQL 口径，与 server 侧 JS 逻辑等价。）
 */
import { describe, it, expect } from 'vitest';
import { db } from '../src/db.js';
import { openSqlite } from '../src/services/sqlite-driver.js';

/** 与 core/db/schema.ts 回填语句逐字一致的 SQL（改实现必须同步这里）。 */
const BACKFILL_SQL = `UPDATE space SET modes_json = COALESCE(NULLIF((SELECT json_group_array(m) FROM (
    SELECT DISTINCT COALESCE(NULLIF(mode,''),'office') AS m FROM conversation WHERE conversation.space_id = space.id
  )),'[]'),'["office"]') WHERE modes_json IS NULL;`;

describe('目录模式隔离 · 迁移列存在', () => {
  function cols(table: string): string[] {
    return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
  }
  it('space 有 modes_json / dirs_json', () => {
    expect(cols('space')).toContain('modes_json');
    expect(cols('space')).toContain('dirs_json');
  });
  it('conversation 有 modes_json', () => {
    expect(cols('conversation')).toContain('modes_json');
  });
});

describe('目录归属回填 · 并集语义', () => {
  it('多模式并集 / 无会话归 office / NULL 会话归 office', async () => {
    const { db: d } = await openSqlite(':memory:');

    d.exec(`
      CREATE TABLE space (id TEXT PRIMARY KEY, modes_json TEXT);
      CREATE TABLE conversation (id TEXT PRIMARY KEY, space_id TEXT, mode TEXT);
    `);
    // s_multi：含 office + dev 两条会话 → 应回填 ["office","dev"]（顺序不定，按集合比）
    d.prepare("INSERT INTO space (id) VALUES ('s_multi')").run();
    d.prepare("INSERT INTO conversation (id, space_id, mode) VALUES ('a','s_multi','office')").run();
    d.prepare("INSERT INTO conversation (id, space_id, mode) VALUES ('b','s_multi','dev')").run();
    // s_empty：无会话 → ["office"]
    d.prepare("INSERT INTO space (id) VALUES ('s_empty')").run();
    // s_nullmode：会话 mode 为 NULL → 兜成 office → ["office"]
    d.prepare("INSERT INTO space (id) VALUES ('s_nullmode')").run();
    d.prepare("INSERT INTO conversation (id, space_id, mode) VALUES ('c','s_nullmode',NULL)").run();

    d.exec(BACKFILL_SQL);

    const read = (id: string) => new Set<string>(JSON.parse((d.prepare('SELECT modes_json AS m FROM space WHERE id = ?').get(id) as any).m));
    expect([...read('s_multi')].sort()).toEqual(['dev', 'office']);
    expect([...read('s_empty')]).toEqual(['office']);
    expect([...read('s_nullmode')]).toEqual(['office']);
  });

  it('回填幂等：已非 NULL 的行不被覆盖', async () => {
    const { db: d } = await openSqlite(':memory:');

    d.exec(`
      CREATE TABLE space (id TEXT PRIMARY KEY, modes_json TEXT);
      CREATE TABLE conversation (id TEXT PRIMARY KEY, space_id TEXT, mode TEXT);
    `);
    d.prepare("INSERT INTO space (id, modes_json) VALUES ('s1', '[\"novel\"]')").run();
    d.prepare("INSERT INTO conversation (id, space_id, mode) VALUES ('a','s1','office')").run();
    d.exec(BACKFILL_SQL);
    expect((d.prepare("SELECT modes_json AS m FROM space WHERE id='s1'").get() as any).m).toBe('["novel"]');
  });
});
