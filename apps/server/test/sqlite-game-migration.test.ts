import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrateGameRuntimeConstraints } from '../src/services/sqlite-game-migration.js';

function migrateLegacyDb() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  sqlite.exec(`
    CREATE TABLE game_template (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      runtime TEXT NOT NULL CHECK (runtime IN ('canvas2d','three3d','external-unity','external-unreal')),
      orientation TEXT NOT NULL DEFAULT 'landscape',
      entry TEXT NOT NULL DEFAULT 'index.html',
      source TEXT NOT NULL,
      license TEXT NOT NULL,
      author TEXT NOT NULL,
      modifications TEXT,
      builtin INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE game_project (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'guest',
      title TEXT NOT NULL,
      runtime TEXT NOT NULL CHECK (runtime IN ('canvas2d','three3d','external-unity','external-unreal')),
      engine TEXT,
      targets_json TEXT,
      orientation TEXT NOT NULL DEFAULT 'landscape',
      entry TEXT NOT NULL DEFAULT 'index.html',
      status TEXT NOT NULL DEFAULT 'draft',
      template_id TEXT REFERENCES game_template(id) ON DELETE SET NULL,
      provenance_json TEXT,
      external_path TEXT,
      game_ref TEXT,
      current_revision INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX idx_game_project_user ON game_project(user_id, updated_at DESC);
    CREATE UNIQUE INDEX idx_game_project_game_ref ON game_project(game_ref) WHERE game_ref IS NOT NULL;
    CREATE TABLE game_project_revision (
      project_id TEXT NOT NULL REFERENCES game_project(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      files_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, revision)
    );
    INSERT INTO game_template
      (id, title, runtime, source, license, author, created_at, updated_at)
    VALUES ('gt_old', '旧模板', 'canvas2d', 'original', 'CC0', '言智', 1, 1);
    INSERT INTO game_project
      (id, title, runtime, template_id, current_revision, created_at, updated_at)
    VALUES ('gp_old', '旧工程', 'canvas2d', 'gt_old', 1, 1, 1);
    INSERT INTO game_project_revision (project_id, revision, files_hash, created_at)
    VALUES ('gp_old', 1, 'hash', 1);
  `);
  return sqlite;
}

describe('game runtime CHECK 迁移', () => {
  it('保留旧工程/模板/版本外键，允许写入 Cocos/Godot 真实 runtime，且可重复执行', () => {
    const sqlite = migrateLegacyDb();
    const adapter = {
      pragma: (sql: string) => sqlite.pragma(sql),
      exec: (sql: string) => sqlite.exec(sql),
      prepare: (sql: string) => sqlite.prepare(sql) as any,
    };
    const first = migrateGameRuntimeConstraints(adapter);
    expect(first).toEqual({ migratedTemplate: true, migratedProject: true });

    const schema = sqlite.prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name IN ('game_project','game_template')",
    ).all() as Array<{ name: string; sql: string }>;
    expect(schema.every((row) => row.sql.includes("'external-cocos'") && row.sql.includes("'external-godot'"))).toBe(true);
    expect(sqlite.prepare('SELECT title, template_id FROM game_project WHERE id = ?').get('gp_old')).toEqual({
      title: '旧工程',
      template_id: 'gt_old',
    });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM game_project_revision WHERE project_id = ?').get('gp_old')).toEqual({ n: 1 });
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);

    sqlite.prepare(
      `INSERT INTO game_project (id, title, runtime, engine, current_revision, created_at, updated_at)
       VALUES ('gp_cocos', 'Cocos 工程', 'external-cocos', 'cocos', 0, 2, 2)`,
    ).run();
    expect(sqlite.prepare('SELECT runtime FROM game_project WHERE id = ?').get('gp_cocos')).toEqual({ runtime: 'external-cocos' });
    sqlite.prepare(`DELETE FROM game_template WHERE id = 'gt_old'`).run();
    expect(sqlite.prepare('SELECT template_id FROM game_project WHERE id = ?').get('gp_old')).toEqual({ template_id: null });

    expect(migrateGameRuntimeConstraints(adapter)).toEqual({ migratedTemplate: false, migratedProject: false });
    expect(sqlite.pragma('foreign_keys')).toEqual([{ foreign_keys: 1 }]);
    sqlite.close();
  });
});
