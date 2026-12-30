import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSqlite } from '../src/services/sqlite-driver.js';
import { loadOracleLikeDriver } from '../src/services/oracle-like-driver.js';

vi.mock('../src/utils/crypto.js', () => ({
  encrypt: (value: string) => `ENC:${value}`,
  decrypt: (value: string) => String(value).replace(/^ENC:/, ''),
}));

vi.mock('ssh2', () => {
  class FakeClient {
    on() { return this; }
    once() { return this; }
    connect() { return this; }
    end() {}
  }
  return { Client: FakeClient };
});

import { opsShellModule } from '../src/plugins/ops-shell.js';

type Handler = (req: unknown, res: unknown) => Promise<void> | void;
interface Route { method: string; pattern: string; handler: Handler }

function makeStorage() {
  const store = new Map<string, unknown>();
  return {
    store,
    get: async (key: string) => store.get(key),
    set: async (key: string, value: unknown) => {
      store.set(key, value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
    },
  };
}

function mockRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) { res.statusCode = code; return res; },
    json(value: unknown) { res.body = value; return res; },
  };
  return res;
}

async function makeHarness() {
  const storage = makeStorage();
  const routes: Route[] = [];
  const ctx = {
    id: 'ops-shell', log: () => {}, adapter: {}, config: {},
    registerTool: () => ({ dispose: () => {} }),
    registerBackendRoute: (setup: (app: unknown) => void) => {
      const app = {
        get: (pattern: string, handler: Handler) => routes.push({ method: 'GET', pattern, handler }),
        post: (pattern: string, handler: Handler) => routes.push({ method: 'POST', pattern, handler }),
        put: (pattern: string, handler: Handler) => routes.push({ method: 'PUT', pattern, handler }),
        delete: (pattern: string, handler: Handler) => routes.push({ method: 'DELETE', pattern, handler }),
      };
      setup(app);
      return { dispose: () => {} };
    },
    storage,
    emit: () => {},
    on: () => ({ dispose: () => {} }),
    registerWebSocket: () => ({ dispose: () => {} }),
  };
  await opsShellModule.activate(ctx as never);

  async function call(method: string, path: string, body: Record<string, unknown> = {}) {
    const [pathname, rawQuery = ''] = path.split('?');
    const parts = pathname.split('/').filter(Boolean);
    const query = Object.fromEntries(new URLSearchParams(rawQuery).entries());
    for (const route of routes) {
      if (route.method !== method) continue;
      const pattern = route.pattern.split('/').filter(Boolean);
      if (pattern.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let matched = true;
      for (let i = 0; i < pattern.length; i++) {
        if (pattern[i].startsWith(':')) params[pattern[i].slice(1)] = decodeURIComponent(parts[i]);
        else if (pattern[i] !== parts[i]) { matched = false; break; }
      }
      if (!matched) continue;
      const res = mockRes();
      await route.handler({ body, params, query }, res);
      return res;
    }
    throw new Error(`路由未注册: ${method} ${path}`);
  }
  return { call, storage };
}

let harness: Awaited<ReturnType<typeof makeHarness>>;
let tempDir = '';

beforeEach(async () => {
  harness = await makeHarness();
});

afterEach(() => {
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = '';
  }
});

describe('ops-shell · 扩展数据库类型', () => {
  it('Oracle 与达梦官方驱动已随服务安装，且两种导出形态都能解析 getConnection', async () => {
    const [oracle, dm] = await Promise.all([
      loadOracleLikeDriver('oracle'),
      loadOracleLikeDriver('dm'),
    ]);
    expect(typeof oracle.getConnection).toBe('function');
    expect(typeof dm.getConnection).toBe('function');
  });

  it('MariaDB 与 Oracle 类型按真实类型落库并使用默认端口', async () => {
    const maria = await harness.call('POST', '/connections', {
      type: 'database', name: 'maria', dbType: 'mariadb',
      host: '10.0.0.8', username: 'reader', secret: 'pw', database: 'app',
    });
    expect(maria.statusCode).toBe(200);
    expect((maria.body as any).data).toMatchObject({ dbType: 'mariadb', port: 3306 });

    const oracle = await harness.call('POST', '/connections', {
      type: 'database', name: 'oracle', dbType: 'oracle',
      host: '10.0.0.9', username: 'reader', secret: 'pw', database: 'ORCLPDB1',
    });
    expect(oracle.statusCode).toBe(200);
    expect((oracle.body as any).data).toMatchObject({ dbType: 'oracle', port: 1521 });
  });

  it('SQLite 不要求密码，可测试连接、列目录并执行只读查询', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'yz-ops-sqlite-'));
    const file = join(tempDir, 'archive.db');
    const opened = await openSqlite(file, { forceDriver: 'sql.js' });
    opened.db.exec('CREATE TABLE sample (id INTEGER PRIMARY KEY, name TEXT)');
    opened.db.prepare('INSERT INTO sample (name) VALUES (?)').run('alpha');
    opened.db.prepare('INSERT INTO sample (name) VALUES (?)').run('beta');
    opened.db.close();

    const created = await harness.call('POST', '/connections', {
      type: 'database', name: 'local-sqlite', dbType: 'sqlite', database: file,
    });
    expect(created.statusCode).toBe(200);
    const id = (created.body as any).data.id as string;
    expect((created.body as any).data).toMatchObject({
      type: 'database', dbType: 'sqlite', host: '', port: 0, username: '', database: file,
    });

    const tested = await harness.call('POST', '/connections/test', {
      type: 'database', name: 'local-sqlite', dbType: 'sqlite', database: file,
    });
    expect((tested.body as any).data.ok).toBe(true);

    const tables = await harness.call('GET', `/db/tables?connectionId=${encodeURIComponent(id)}`);
    expect((tables.body as any).data).toEqual(['sample']);

    const query = await harness.call('POST', '/db/query', {
      connectionId: id,
      sql: 'SELECT name FROM sample ORDER BY id',
    });
    expect((query.body as any).data.fields).toEqual(['name']);
    expect((query.body as any).data.rows).toEqual([{ name: 'alpha' }, { name: 'beta' }]);
  });
});
