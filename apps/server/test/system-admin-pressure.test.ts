import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const routes = readFileSync(resolve(__dirname, '../src/routes/system.ts'), 'utf8');
const index = readFileSync(resolve(__dirname, '../src/index.ts'), 'utf8');

describe('电脑资源状态管理员权限', () => {
  it('多用户模式仅超级管理员可看，单用户/免登录模式放行，普通账号 403', () => {
    expect(routes).toContain("adminSystemRouter.get('/pressure'");
    expect(routes).toContain("getAuthMode() !== 'multi'");
    expect(routes).toContain('userIsSuperAdmin(req.user.userId)');
    expect(routes).toContain('res.status(403)');
    expect(routes).toContain("adminSystemRouter.get('/pressure/history'");
    expect(routes).toContain('listPressureHistory(range)');
    expect(routes).toContain("adminSystemRouter.get('/pressure/processes'");
    expect(routes).toContain('listNearestProcessSnapshot(at, windowMs)');
    expect(index).toContain("app.use('/api/system-admin', authMiddleware, adminSystemRouter)");
    expect(index).not.toContain('/api/user-system');
    expect(index).toContain('recordPressureSample({');
    expect(index).toContain('maybeRecordProcessAttribution({');
    expect(index).toContain('registerSystemMonitorTools()');
  });
});
