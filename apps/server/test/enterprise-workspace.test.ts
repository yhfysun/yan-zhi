import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { v4 as uuid } from 'uuid';

process.env.YZ_TEST_FORCE_SQLJS = '1';
process.env.YZ_AUTH_MODE = 'multi';
process.env.YZ_PRODUCT_MODE = 'enterprise';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'yz-workspace-test-'));

import { db } from '../src/db.js';
import { seedRbac } from '../src/rbac.js';
import {
  addWorkspaceMember,
  consumeWorkspaceInvite,
  createWorkspaceInvite,
  createWorkspace,
  ensureDefaultWorkspace,
  getWorkspaceContext,
  listWorkspaceMembers,
  listUserWorkspaces,
  updateWorkspace,
  workspaceLogoAsset,
  workspacePublicView,
} from '../src/services/enterprise-workspace.js';

function createUser(username: string, superAdmin = false): string {
  const id = uuid();
  db.prepare(
    `INSERT INTO user (id, username, display_name, password_hash, created_at, updated_at, platform_role)
     VALUES (?, ?, ?, 'x', ?, ?, ?)`,
  ).run(id, username, username, Date.now(), Date.now(), superAdmin ? 'super_admin' : null);
  return id;
}

describe('企业空间与三角色边界', () => {
  let superId = '';
  let workspaceA = '';
  let workspaceB = '';
  let tenantAdminId = '';
  let memberId = '';

  beforeAll(() => {
    seedRbac();
    superId = createUser('yanZhiPower', true);
    ensureDefaultWorkspace();
    workspaceA = createWorkspace({ name: '测试企业甲', slug: 'tenant-a' }).id;
    workspaceB = createWorkspace({ name: '测试企业乙', slug: 'tenant-b' }).id;
    tenantAdminId = createUser('tenant_admin_user');
    memberId = createUser('tenant_member_user');
    addWorkspaceMember(tenantAdminId, workspaceA, 'tenant_admin');
    addWorkspaceMember(memberId, workspaceA, 'member');
  });

  it('内置超级管理员拥有平台视角并可进入任意企业空间', () => {
    const ctxA = getWorkspaceContext(superId, workspaceA);
    const ctxB = getWorkspaceContext(superId, workspaceB);
    expect(ctxA?.role).toBe('super_admin');
    expect(ctxA?.workspace.id).toBe(workspaceA);
    expect(ctxB?.workspace.id).toBe(workspaceB);
    expect(ctxA?.permissions).toContain('platform.workspace.manage');
    expect(ctxA?.permissions).toContain('platform.feedback.manage');
  });

  it('企业管理员只能管理自己的企业空间', () => {
    const ctx = getWorkspaceContext(tenantAdminId, workspaceB);
    expect(ctx?.workspace.id).toBe(workspaceA);
    expect(ctx?.role).toBe('tenant_admin');
    expect(ctx?.isTenantAdmin).toBe(true);
    expect(ctx?.permissions).not.toContain('platform.feedback.manage');
    expect(ctx?.permissions).toContain('tenant.workspace.manage');
  });

  it('普通成员可见模式跟随企业启用模块，并保留个人模型配置和基础设置', () => {
    const ctx = getWorkspaceContext(memberId, workspaceA);
    expect(ctx?.role).toBe('member');
    expect(ctx?.permissions).toEqual(expect.arrayContaining([
      'menu.office', 'menu.models', 'menu.settings',
    ]));
    expect(ctx?.permissions.some((id) => id.startsWith('admin') || id.startsWith('share.'))).toBe(false);
    expect(listUserWorkspaces(memberId).some((w) => w.id === workspaceA)).toBe(true);
  });

  it('普通成员的菜单权限跟随企业启用模块，而不是写死两个模式', () => {
    updateWorkspace(workspaceA, { enabledModules: ['office', 'learning', 'news', 'efficiency'] });
    const ctx = getWorkspaceContext(memberId, workspaceA);
    expect(ctx?.permissions).toEqual(expect.arrayContaining([
      'menu.office', 'menu.learning', 'menu.news', 'menu.efficiency', 'menu.models', 'menu.settings',
    ]));
    updateWorkspace(workspaceA, { enabledModules: ['office'] });
  });

  it('登录不指定企业时按账号自动进入所属企业', () => {
    expect(getWorkspaceContext(memberId, '')?.workspace.id).toBe(workspaceA);
    expect(getWorkspaceContext(tenantAdminId, '')?.workspace.id).toBe(workspaceA);
  });

  it('企业管理员可以配置品牌、登录页和启用模块', () => {
    const updated = updateWorkspace(workspaceA, {
      name: '言智科技',
      loginTitle: '登录言智科技',
      loginSubtitle: '使用企业账号进入工作空间',
      primaryColor: '#2f608c',
      enabledModules: ['office', 'learning', 'novel'],
    });
    expect(updated.name).toBe('言智科技');
    expect(updated.loginTitle).toBe('登录言智科技');
    expect(updated.primaryColor).toBe('#2f608c');
    expect(updated.enabledModules).toEqual(['office', 'learning', 'novel']);
  });

  it('企业 Logo 支持上传图片，并由登录页和桌面/Web/移动端统一复用', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl7Z1cAAAAASUVORK5CYII=';
    const updated = updateWorkspace(workspaceA, { logoUrl: png });
    expect(updated.logoFile).toMatch(/^logo-.*\.png$/);
    expect(workspacePublicView(updated).logoUrl).toMatch(/^\/api\/public\/workspaces\/tenant-a\/logo\?v=\d+$/);
    const asset = workspaceLogoAsset(updated);
    expect(asset?.mime).toBe('image/png');
    expect(asset?.filePath && existsSync(asset.filePath)).toBe(true);
    expect(() => updateWorkspace(workspaceA, { logoUrl: 'data:text/html;base64,PHNjcmlwdD4=' })).toThrow(/Logo/);
    updateWorkspace(workspaceA, { logoUrl: '' });
    expect(asset?.filePath && existsSync(asset.filePath)).toBe(false);
  });

  it('成员列表只返回当前企业空间成员', () => {
    const members = listWorkspaceMembers(workspaceA);
    const names = members.map((m) => m.username);
    expect(names).toContain('tenant_admin_user');
    expect(names).toContain('tenant_member_user');
    expect(names).not.toContain('yanZhiPower');
  });

  it('邀请码绑定目标企业空间并只能按额度使用', () => {
    const invite = createWorkspaceInvite(workspaceA, 'member', superId, 24, 1);
    const consumed = consumeWorkspaceInvite(invite.code);
    expect(consumed).toEqual({ tenantId: workspaceA, role: 'member' });
    expect(() => consumeWorkspaceInvite(invite.code)).toThrow(/无效或已过期/);
  });
});
