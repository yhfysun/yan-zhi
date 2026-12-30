import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSqlite } from '../src/services/sqlite-driver.js';
import {
  isDesktopSharedDatabase,
  mergePersonalDbInto,
  takeoverPersonalDbFiles,
} from '../src/services/desktop-db-unify.js';
import { productDatabaseFileName, productDataDirectoryName } from '../src/product-mode.js';

process.env.YZ_TEST_FORCE_SQLJS = '1';

const dirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-shared-db-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('桌面端统一库与旧 personal.db 迁移', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const key of ['YZ_DESKTOP_SHARED_DB', 'YZ_PRODUCT_MODE']) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('开关语义：桌面端统一 data.db，移动端/未开启时 personal 仍独立', () => {
    process.env.YZ_PRODUCT_MODE = 'personal';
    delete process.env.YZ_DESKTOP_SHARED_DB;
    expect(isDesktopSharedDatabase()).toBe(false);
    expect(productDatabaseFileName()).toBe('personal.db');
    expect(productDataDirectoryName()).toBe('yan-zhi-personal');

    process.env.YZ_DESKTOP_SHARED_DB = '1';
    expect(isDesktopSharedDatabase()).toBe(true);
    expect(productDatabaseFileName()).toBe('data.db');
    expect(productDataDirectoryName()).toBe('yan-zhi');
  });

  it('data.db 不存在时直接接管 personal.db（含 -wal）', () => {
    process.env.YZ_DESKTOP_SHARED_DB = '1';
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'personal.db'), 'payload');
    fs.writeFileSync(path.join(dir, 'personal.db-wal'), 'wal');
    expect(takeoverPersonalDbFiles(dir)).toBe('renamed');
    expect(fs.readFileSync(path.join(dir, 'data.db'), 'utf8')).toBe('payload');
    expect(fs.readFileSync(path.join(dir, 'data.db-wal'), 'utf8')).toBe('wal');
    expect(fs.existsSync(path.join(dir, 'personal.db'))).toBe(false);
    expect(takeoverPersonalDbFiles(dir)).toBe('none');
  });

  it('data.db 已存在时按主键并表，不覆盖已有行，并归档 personal.db', async () => {
    process.env.YZ_DESKTOP_SHARED_DB = '1';
    const dir = tempDir();
    const targetPath = path.join(dir, 'data.db');
    const legacyPath = path.join(dir, 'personal.db');

    const target = (await openSqlite(targetPath)).db;
    target.exec('CREATE TABLE demo (id TEXT PRIMARY KEY, val TEXT)');
    target.prepare('INSERT INTO demo VALUES (?, ?)').run('a', 'from-data');
    target.close();

    const legacy = (await openSqlite(legacyPath)).db;
    legacy.exec('CREATE TABLE demo (id TEXT PRIMARY KEY, val TEXT)');
    legacy.prepare('INSERT INTO demo VALUES (?, ?)').run('a', 'from-personal');
    legacy.prepare('INSERT INTO demo VALUES (?, ?)').run('b', 'from-personal');
    legacy.close();

    const reopened = (await openSqlite(targetPath)).db;
    const first = await mergePersonalDbInto(reopened, dir);
    expect(first.mergedRows).toBe(2);
    expect(first.mergedTables).toBe(1);
    expect(reopened.prepare('SELECT id, val FROM demo ORDER BY id').all()).toEqual([
      { id: 'a', val: 'from-data' },
      { id: 'b', val: 'from-personal' },
    ]);
    // 幂等：旧库已归档，重复调用不再合并
    expect((await mergePersonalDbInto(reopened, dir)).mergedRows).toBe(0);
    reopened.close();

    expect(fs.existsSync(legacyPath)).toBe(false);
    expect(fs.readdirSync(dir).some((f) => f.startsWith('personal.db.unified-'))).toBe(true);
  });

  it('桌面主进程注入统一库开关，且打包脚本校验后缀与 productMode 一致', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const main = fs.readFileSync(path.join(root, 'apps/desktop/main.cjs'), 'utf8');
    // dev 与 packaged 两条分支都必须注入（缺一就会在对应启动路径换库）
    expect(main.match(/YZ_DESKTOP_SHARED_DB: '1'/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    const serverDb = fs.readFileSync(path.join(root, 'apps/server/src/db.ts'), 'utf8');
    expect(serverDb).toContain('takeoverPersonalDbFiles(dataDir)');
    expect(serverDb).toContain('await mergePersonalDbInto(db, dataDir)');
    const unify = fs.readFileSync(path.join(root, 'apps/server/src/services/desktop-db-unify.ts'), 'utf8');
    expect(unify).toContain("sql NOT LIKE '%VIRTUAL TABLE%'");
    expect(unify).toContain('db.loadExtension(vecPath)');
    const builder = fs.readFileSync(path.join(root, 'apps/desktop/scripts/build-all-editions.cjs'), 'utf8');
    expect(builder).toContain('assertProductModeMatchesSuffix(suffix)');
    expect(builder).toContain("suffix.includes('local-enterprise') && mode !== 'enterprise'");
  });
});
