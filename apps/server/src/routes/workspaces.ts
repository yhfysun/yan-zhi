import { Router, type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { authMiddleware } from '../auth.js';
import { invalidatePermissionCache, userIsSuperAdmin } from '../rbac.js';
import { ensureAgensPlatform } from '../agens-platform/service.js';
import { DEMO_ACCOUNTS } from '../demo-accounts.js';
import {
  DEFAULT_WORKSPACE_ID,
  WORKSPACE_MODULE_CATALOG,
  addWorkspaceMember,
  createWorkspace,
  createWorkspaceInvite,
  deleteWorkspace,
  ensureWorkspaceSchema,
  getWorkspaceById,
  getWorkspaceBySlug,
  getWorkspaceContext,
  getWorkspaceMembership,
  listWorkspaceMembers,
  listWorkspaces,
  removeWorkspaceMember,
  setWorkspaceMemberRole,
  updateWorkspace,
  workspaceLogoAsset,
  workspacePublicView,
} from '../services/enterprise-workspace.js';

function actor(req: Request) {
  return (req as any).realUser || req.user!;
}

function requestedTenant(req: Request): string {
  return String(req.headers['x-yz-workspace'] || '').trim();
}

function currentContext(req: Request) {
  return getWorkspaceContext(actor(req).userId, requestedTenant(req));
}

function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!userIsSuperAdmin(actor(req).userId)) {
    res.status(403).json({ error: '仅内置超级管理员可执行该操作', code: 'SUPER_ADMIN_REQUIRED' });
    return;
  }
  next();
}

function requireWorkspaceAdmin(req: Request, res: Response, next: NextFunction): void {
  const ctx = currentContext(req);
  if (!ctx || !ctx.isTenantAdmin) {
    res.status(403).json({ error: '需要企业管理员权限', code: 'TENANT_ADMIN_REQUIRED' });
    return;
  }
  next();
}

function fail(res: Response, error: unknown, status = 400): void {
  res.status(status).json({ error: error instanceof Error ? error.message : String(error) });
}

export const publicWorkspaceRouter = Router();
publicWorkspaceRouter.get('/', (_req, res) => {
  try {
    ensureWorkspaceSchema();
    // 登录页只需要“可展示给用户的名称 + 稳定入口”，不要暴露成员数和完整后台配置。
    // 体验空间只服务公开体验账号，不混进企业切换列表。
    const demoSlugs = new Set(DEMO_ACCOUNTS.map((account) => account.workspaceSlug));
    const workspaces = listWorkspaces()
      .filter((workspace) => workspace.status === 'active' && !demoSlugs.has(workspace.slug))
      .map((workspace) => ({
        slug: workspace.slug,
        name: workspace.name,
      }));
    res.json({ data: { workspaces } });
  } catch (error) {
    fail(res, error, 500);
  }
});

publicWorkspaceRouter.get('/:slug/logo', (req, res) => {
  try {
    ensureWorkspaceSchema();
    const workspace = getWorkspaceBySlug(req.params.slug);
    if (!workspace || workspace.status !== 'active') {
      res.status(404).json({ error: '企业空间不存在或已停用' });
      return;
    }
    const asset = workspaceLogoAsset(workspace);
    if (!asset) {
      res.status(404).json({ error: '企业 Logo 不存在' });
      return;
    }
    res.setHeader('Content-Type', asset.mime);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(asset.filePath);
  } catch (error) {
    fail(res, error, 500);
  }
});

publicWorkspaceRouter.get('/:slug', (req, res) => {
  try {
    ensureWorkspaceSchema();
    const workspace = getWorkspaceBySlug(req.params.slug);
    if (!workspace || workspace.status !== 'active') {
      res.status(404).json({ error: '企业空间不存在或已停用' });
      return;
    }
    res.json({ data: workspacePublicView(workspace) });
  } catch (error) {
    fail(res, error, 500);
  }
});

export const workspaceAdminRouter = Router();
workspaceAdminRouter.use(authMiddleware);

workspaceAdminRouter.get('/current', requireWorkspaceAdmin, (req, res) => {
  const ctx = currentContext(req)!;
  const memberCount = (db.prepare('SELECT COUNT(*) AS n FROM enterprise_member WHERE tenant_id = ?').get(ctx.workspace.id) as any)?.n || 0;
  res.json({
    data: {
      workspace: {
        ...workspacePublicView(ctx.workspace),
        enabledModules: ctx.enabledModules,
        settings: ctx.workspace.settings,
      },
      role: ctx.role,
      memberCount,
      modules: WORKSPACE_MODULE_CATALOG,
      roleOptions: [
        { value: 'tenant_admin', label: '企业管理员', desc: '管理成员、部门与企业空间配置' },
        { value: 'member', label: '普通成员', desc: '仅使用办公聊天与个人模型配置' },
      ],
    },
  });
});

workspaceAdminRouter.patch('/current', requireWorkspaceAdmin, (req, res) => {
  try {
    const ctx = currentContext(req)!;
    const updated = updateWorkspace(ctx.workspace.id, req.body || {});
    res.json({
      data: {
        workspace: {
          ...workspacePublicView(updated),
          enabledModules: updated.enabledModules,
          settings: updated.settings,
        },
      },
    });
  } catch (error) {
    fail(res, error);
  }
});

workspaceAdminRouter.get('/members', requireWorkspaceAdmin, (req, res) => {
  const ctx = currentContext(req)!;
  res.json({ data: { members: listWorkspaceMembers(ctx.workspace.id) } });
});

workspaceAdminRouter.post('/members', requireWorkspaceAdmin, async (req, res) => {
  try {
    const ctx = currentContext(req)!;
    const body = req.body || {};
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const displayName = String(body.displayName || username).trim();
    const role = String(body.role || 'member') === 'tenant_admin' ? 'tenant_admin' : 'member';
    if (!/^[A-Za-z0-9_.\-\u4e00-\u9fff]{3,32}$/.test(username)) {
      res.status(400).json({ error: '账号需为 3-32 位中文、字母、数字、下划线、点或短横线' });
      return;
    }

    let row = db.prepare('SELECT id, username FROM user WHERE username = ?').get(username) as { id: string; username: string } | undefined;
    if (row && userIsSuperAdmin(row.id)) {
      res.status(403).json({ error: '内置超级管理员不能作为普通成员加入企业空间' });
      return;
    }
    if (!row) {
      if (password.length < 6) {
        res.status(400).json({ error: '新成员密码至少 6 位' });
        return;
      }
      const id = uuid();
      const now = Date.now();
      db.prepare(
        `INSERT INTO user
         (id, username, display_name, email, phone, password_hash, email_verified, phone_verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, ?, 0, 0, ?, ?)`,
      ).run(id, username, displayName || username, String(body.email || '').trim() || null, bcrypt.hashSync(password, 10), now, now);
      try { ensureAgensPlatform(id); } catch { /* 模型种子失败不阻断账号创建 */ }
      row = { id, username };
    }
    const existing = getWorkspaceMembership(row.id, ctx.workspace.id);
    if (existing) {
      setWorkspaceMemberRole(ctx.workspace.id, row.id, role);
    } else {
      addWorkspaceMember(row.id, ctx.workspace.id, role);
    }
    invalidatePermissionCache(row.id);
    res.json({ data: { members: listWorkspaceMembers(ctx.workspace.id) } });
  } catch (error) {
    fail(res, error);
  }
});

workspaceAdminRouter.patch('/members/:userId', requireWorkspaceAdmin, (req, res) => {
  try {
    const ctx = currentContext(req)!;
    const target = req.params.userId;
    if (userIsSuperAdmin(target)) {
      res.status(403).json({ error: '内置超级管理员角色不可修改' });
      return;
    }
    if (target === actor(req).userId && String(req.body?.role || '') !== 'tenant_admin') {
      res.status(400).json({ error: '不能取消自己的企业管理员身份' });
      return;
    }
    setWorkspaceMemberRole(ctx.workspace.id, target, req.body?.role);
    res.json({ data: { members: listWorkspaceMembers(ctx.workspace.id) } });
  } catch (error) {
    fail(res, error);
  }
});

workspaceAdminRouter.delete('/members/:userId', requireWorkspaceAdmin, (req, res) => {
  try {
    const ctx = currentContext(req)!;
    const target = req.params.userId;
    if (target === actor(req).userId) {
      res.status(400).json({ error: '不能移出当前登录账号' });
      return;
    }
    removeWorkspaceMember(ctx.workspace.id, target);
    res.json({ data: { members: listWorkspaceMembers(ctx.workspace.id) } });
  } catch (error) {
    fail(res, error);
  }
});

workspaceAdminRouter.post('/invites', requireWorkspaceAdmin, (req, res) => {
  try {
    const ctx = currentContext(req)!;
    const invite = createWorkspaceInvite(
      ctx.workspace.id,
      req.body?.role,
      actor(req).userId,
      Number(req.body?.expiresInHours) || 168,
      Number(req.body?.maxUses) || 20,
    );
    res.json({ data: { invite } });
  } catch (error) {
    fail(res, error);
  }
});

export const platformWorkspacesRouter = Router();
platformWorkspacesRouter.use(authMiddleware);
platformWorkspacesRouter.use(requireSuperAdmin);

platformWorkspacesRouter.get('/', (_req, res) => {
  const workspaces = listWorkspaces().map((workspace) => ({
    ...workspacePublicView(workspace),
    enabledModules: workspace.enabledModules,
    memberCount: (db.prepare('SELECT COUNT(*) AS n FROM enterprise_member WHERE tenant_id = ?').get(workspace.id) as any)?.n || 0,
  }));
  res.json({ data: { workspaces, modules: WORKSPACE_MODULE_CATALOG } });
});

platformWorkspacesRouter.post('/', (req, res) => {
  try {
    const body = req.body || {};
    const workspace = createWorkspace({
      name: body.name,
      slug: body.slug,
      logoUrl: body.logoUrl,
      primaryColor: body.primaryColor,
      loginTitle: body.loginTitle,
      loginSubtitle: body.loginSubtitle,
      backgroundUrl: body.backgroundUrl,
      supportContact: body.supportContact,
      enabledModules: body.enabledModules,
    });
    if (body.adminUserId) {
      addWorkspaceMember(String(body.adminUserId), workspace.id, 'tenant_admin');
    }
    res.json({ data: { workspace } });
  } catch (error) {
    fail(res, error);
  }
});

platformWorkspacesRouter.patch('/:id', (req, res) => {
  try {
    const workspace = updateWorkspace(req.params.id, req.body || {});
    res.json({ data: { workspace } });
  } catch (error) {
    fail(res, error);
  }
});

platformWorkspacesRouter.delete('/:id', (req, res) => {
  try {
    if (req.params.id === DEFAULT_WORKSPACE_ID) {
      res.status(403).json({ error: '默认企业空间不可删除' });
      return;
    }
    deleteWorkspace(req.params.id);
    res.json({ data: { deleted: true } });
  } catch (error) {
    fail(res, error);
  }
});
