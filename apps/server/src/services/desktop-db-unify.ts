/**
 * 桌面端「个人版 / 企业版共用同一套库」的一次性迁移层。
 *
 * 背景（2026-12-30 事故）：端口、userData、server-data 目录三者全版本一致，
 * 但 productDatabaseFileName() 曾按 productMode 把 personal 指向 personal.db、
 * enterprise 指向 data.db。同机从企业版覆盖装成个人版后，界面显示「暂无任务」，
 * 实际 149 会话 / 35728 消息全在 data.db。
 *
 * 统一口径：桌面端（main.cjs 注入 YZ_DESKTOP_SHARED_DB=1）恒用 data.db；
 * 旧 personal.db 在首次启动时被接管或并入 data.db，并改名归档而非删除。
 * 移动端不注入该开关，保持独立 personal.db 语义不变。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { openSqlite, type YzSqliteDb } from './sqlite-driver.js';
import { isDesktopSharedDatabase } from '../product-mode.js';

export { isDesktopSharedDatabase } from '../product-mode.js';

function renameDbFamily(from: string, to: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const src = from + suffix;
    if (fs.existsSync(src)) fs.renameSync(src, to + suffix);
  }
}

/**
 * 必须在打开主库之前调用：若统一库 data.db 尚不存在而旧 personal.db 存在，
 * 直接把 personal.db 接管为 data.db（含 -wal/-shm），零拷贝零丢失。
 */
export function takeoverPersonalDbFiles(
  dataDir: string,
  env: NodeJS.ProcessEnv = process.env,
): 'none' | 'renamed' {
  if (!isDesktopSharedDatabase(env)) return 'none';
  const target = path.join(dataDir, 'data.db');
  const legacy = path.join(dataDir, 'personal.db');
  if (fs.existsSync(target) || !fs.existsSync(legacy)) return 'none';
  renameDbFamily(legacy, target);
  return 'renamed';
}

function columnsOf(db: YzSqliteDb, table: string): Array<{ name: string; notnull: number; dflt: unknown }> {
  return (db.prepare(`PRAGMA table_info("${table}")`).all() as Array<Record<string, unknown>>).map((r) => ({
    name: String(r.name),
    notnull: Number(r.notnull || 0),
    dflt: r.dflt_value ?? r.dflt ?? null,
  }));
}

function tableNamesOf(db: YzSqliteDb): string[] {
  // 排除 vec0/FTS 虚拟表：它们依赖扩展模块且不参与跨库业务数据合并
  return (db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE '%VIRTUAL TABLE%'",
  ).all() as Array<{ name: string }>).map((r) => r.name);
}

/** 只读打开旧 personal.db：先加载 vec0 扩展，避免含向量虚拟表的库在读取 schema 时报 no such module */
async function openLegacyReadonly(dbPath: string): Promise<YzSqliteDb> {
  const { db } = await openSqlite(dbPath, { readonly: true });
  if (db.loadExtension) {
    try {
      const require = createRequire(import.meta.url);
      let vecPath: string = require('sqlite-vec').getLoadablePath();
      const asarIdx = vecPath.toLowerCase().indexOf(`.asar${path.sep}`);
      if (asarIdx !== -1) {
        vecPath = vecPath.slice(0, asarIdx + '.asar'.length) + '.unpacked' + vecPath.slice(asarIdx + '.asar'.length);
      }
      db.loadExtension(vecPath);
    } catch {
      // 扩展不可用仍可继续：虚拟表已在 tableNamesOf 中排除
    }
  }
  return db;
}

/**
 * data.db 与旧 personal.db 共存时：按主键/唯一约束 INSERT OR IGNORE 合并，
 * 不覆盖 data.db 已有记录。合并成功后归档 personal.db（改名保留，不删除）。
 */
export async function mergePersonalDbInto(
  targetDb: YzSqliteDb,
  dataDir: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ mergedTables: number; mergedRows: number; skippedTables: number }> {
  const result = { mergedTables: 0, mergedRows: 0, skippedTables: 0 };
  if (!isDesktopSharedDatabase(env)) return result;
  const legacy = path.join(dataDir, 'personal.db');
  if (!fs.existsSync(legacy)) return result;

  const targetTables = new Set(tableNamesOf(targetDb));
  const src = await openLegacyReadonly(legacy);
  try {
    const run = targetDb.transaction(() => {
      for (const table of tableNamesOf(src)) {
        if (!targetTables.has(table)) continue;
        const targetCols = columnsOf(targetDb, table);
        const srcCols = new Set(columnsOf(src, table).map((c) => c.name));
        // 只合并公共列；target 的 NOT NULL 且无默认列若在 src 缺失则跳过整表，避免写入失败
        if (targetCols.some((c) => c.notnull === 1 && c.dflt === null && !srcCols.has(c.name))) {
          result.skippedTables++;
          continue;
        }
        const common = targetCols.filter((c) => srcCols.has(c.name));
        if (common.length === 0) {
          result.skippedTables++;
          continue;
        }
        const colSql = common.map((c) => `"${c.name}"`).join(', ');
        const insert = targetDb.prepare(
          `INSERT OR IGNORE INTO "${table}" (${colSql}) VALUES (${common.map(() => '?').join(', ')})`,
        );
        const rows = src.prepare(`SELECT ${colSql} FROM "${table}"`).all() as Array<Record<string, unknown>>;
        for (const row of rows) {
          insert.run(...common.map((c) => row[c.name]));
          result.mergedRows++;
        }
        result.mergedTables++;
      }
    });
    run();
  } finally {
    src.close();
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  renameDbFamily(legacy, path.join(dataDir, `personal.db.unified-${stamp}`));
  return result;
}
