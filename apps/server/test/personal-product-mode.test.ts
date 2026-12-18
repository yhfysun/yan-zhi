import { describe, expect, it } from 'vitest';
import { basename } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.YZ_TEST_FORCE_SQLJS = '1';
process.env.YZ_PRODUCT_MODE = 'personal';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'yz-personal-test-'));
delete process.env.YZ_AUTH_MODE;

describe('本地个人版运行边界', () => {
  it('使用独立 personal.db，不沿用企业版 data.db', async () => {
    const [{ dbFilePath }, { getProductMode, isPersonalProduct }] = await Promise.all([
      import('../src/db.js'),
      import('../src/product-mode.js'),
    ]);
    expect(basename(dbFilePath)).toBe('personal.db');
    expect(isPersonalProduct()).toBe(true);
    expect(getProductMode()).toBe('personal');
  });

  it('个人版不需要登录，即使远程地址也不会被认证中间件拦截', async () => {
    const [{ getAuthMode }, { authMiddleware }] = await Promise.all([
      import('../src/rbac.js'),
      import('../src/auth.js'),
    ]);
    expect(getAuthMode()).toBe('guest');
    let nextCalled = false;
    const req = {
      headers: {},
      method: 'GET',
      query: {},
      socket: { remoteAddress: '203.0.113.88' },
    } as any;
    const res = { status: () => { throw new Error('personal mode should not reject'); } } as any;
    authMiddleware(req, res, () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
    expect(req.user?.username).toBe('guest');
  });

  it('个人版默认放行构建内全部模式，不依赖会过期的授权码', async () => {
    const [{ verifyLicenseCode }] = await Promise.all([
      import('../src/license.js'),
    ]);
    const prevEdition = process.env.YZ_EDITION;
    const prevBuildModes = process.env.YZ_BUILD_MODES;
    try {
      process.env.YZ_EDITION = 'pro';
      delete process.env.YZ_BUILD_MODES;
      const result = verifyLicenseCode('not-a-real-license', {
        machineId: 'TESTMACHINEID1234',
        mac: 'AA:BB:CC:DD:EE:FF',
        source: 'test',
      });
      expect(result.valid).toBe(true);
      expect(result.edition).toBe('pro');
      expect(result.modes).toContain('ops');
      expect(result.reason).toBe('personal-full');
    } finally {
      if (prevEdition === undefined) delete process.env.YZ_EDITION;
      else process.env.YZ_EDITION = prevEdition;
      if (prevBuildModes === undefined) delete process.env.YZ_BUILD_MODES;
      else process.env.YZ_BUILD_MODES = prevBuildModes;
    }
  });
});
