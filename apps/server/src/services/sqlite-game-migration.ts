export interface SqliteMigrationDriver {
  pragma(sql: string): unknown;
  exec(sql: string): unknown;
  prepare(sql: string): { get(...args: unknown[]): unknown; all(...args: unknown[]): unknown[] };
}

/**
 * 将旧 game_project/game_template 的 runtime CHECK 扩展到 Cocos/Godot。
 *
 * SQLite 不能直接修改 CHECK，只能重建表。外键切换必须在事务外进行；子表 SQL 始终
 * 引用 game_project/game_template 表名，因此重建期间关闭 FK 不会改写子表定义。
 * 函数幂等：表约束已包含 external-cocos 时直接返回。
 */
export function migrateGameRuntimeConstraints(db: SqliteMigrationDriver): {
  migratedTemplate: boolean;
  migratedProject: boolean;
} {
  const templateSql = String((db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'game_template'",
  ).get() as { sql?: string } | undefined)?.sql || '');
  const projectSql = String((db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'game_project'",
  ).get() as { sql?: string } | undefined)?.sql || '');
  const migratedTemplate = !!templateSql && !templateSql.includes("'external-cocos'");
  const migratedProject = !!projectSql && !projectSql.includes("'external-cocos'");
  if (!migratedTemplate && !migratedProject) {
    return { migratedTemplate: false, migratedProject: false };
  }

  db.pragma('foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (migratedTemplate) {
      db.exec(`
        CREATE TABLE game_template__yz_new (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          runtime TEXT NOT NULL CHECK (runtime IN ('canvas2d','three3d','external-cocos','external-godot','external-unity','external-unreal')),
          orientation TEXT NOT NULL DEFAULT 'landscape' CHECK (orientation IN ('landscape','portrait')),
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
        INSERT INTO game_template__yz_new
          (id, title, description, runtime, orientation, entry, source, license, author, modifications, builtin, enabled, created_at, updated_at)
        SELECT id, title, description, runtime, orientation, entry, source, license, author, modifications, builtin, enabled, created_at, updated_at
        FROM game_template;
        DROP TABLE game_template;
        ALTER TABLE game_template__yz_new RENAME TO game_template;
      `);
    }
    if (migratedProject) {
      db.exec(`
        CREATE TABLE game_project__yz_new (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL DEFAULT 'guest',
          title TEXT NOT NULL,
          runtime TEXT NOT NULL CHECK (runtime IN ('canvas2d','three3d','external-cocos','external-godot','external-unity','external-unreal')),
          engine TEXT,
          targets_json TEXT,
          orientation TEXT NOT NULL DEFAULT 'landscape' CHECK (orientation IN ('landscape','portrait')),
          entry TEXT NOT NULL DEFAULT 'index.html',
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','building','verified','published','failed')),
          template_id TEXT REFERENCES game_template(id) ON DELETE SET NULL,
          provenance_json TEXT,
          external_path TEXT,
          game_ref TEXT,
          current_revision INTEGER NOT NULL DEFAULT 0 CHECK (current_revision >= 0),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO game_project__yz_new
          (id, user_id, title, runtime, engine, targets_json, orientation, entry, status, template_id,
           provenance_json, external_path, game_ref, current_revision, created_at, updated_at)
        SELECT id, user_id, title, runtime, engine, targets_json, orientation, entry, status, template_id,
               provenance_json, external_path, game_ref, current_revision, created_at, updated_at
        FROM game_project;
        DROP TABLE game_project;
        ALTER TABLE game_project__yz_new RENAME TO game_project;
        CREATE INDEX IF NOT EXISTS idx_game_project_user ON game_project(user_id, updated_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_game_project_game_ref ON game_project(game_ref) WHERE game_ref IS NOT NULL;
      `);
    }
    const violations = db.prepare('PRAGMA foreign_key_check').all();
    if (violations.length) {
      throw new Error(`game runtime 迁移后外键校验失败（${violations.length} 条）`);
    }
    db.exec('COMMIT');
    return { migratedTemplate, migratedProject };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* 事务可能已自动回滚 */ }
    throw error;
  } finally {
    db.pragma('foreign_keys = ON');
  }
}
