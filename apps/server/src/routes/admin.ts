/**
 * 管理后台路由：用户 / 组织 / 角色 / 权限管理。
 * 全部要求对应管理权限（admin.*）；系统管理员（拥有 admin 权限点）拥有一切。
 * 本文件只做管理面 CRUD；数据面隔离（user_id 过滤）仍由各业务路由自己负责。
 */
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { authMiddleware } from '../auth.js';
import {
  invalidatePermissionCache, PERMISSION_TREE,
  ROOT_ORG_ID, getUserDetail, getUserPermissions, getAuthMode, userIsSuperAdmin,
} from '../rbac.js';
import { ensureAgensPlatform } from '../agens-platform/service.js';
import { auditRequest } from '../enterprise/audit.js';

const router = Router();
router.use(authMiddleware);
router.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) { next(); return; }
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    try {
      auditRequest(req, `${req.method} /api/admin${req.path}`, {
        resourceType: req.path.split('/').filter(Boolean)[0] || undefined,
        resourceId: req.params?.id || undefined,
        after: req.method === 'DELETE' ? null : req.body,
      });
    } catch { /* 审计失败不影响主流程 */ }
  });
  next();
});

function requirePerm(permissionId: string) {
  return (req: Request, res: Response, next: () => void) => {
    // ★ guest 本地单机模式：本机用户就是管理员（2026-11-01 用户拍板「dev 里也要能看到管理菜单」）——
    //   组织/角色/权限在本地预配好，切到 multi 部署后直接生效。multi 模式维持权限收口不变。
    if (getAuthMode() === 'guest') {
      next();
      return;
    }
    // ★ 管理接口永远按真实登录身份鉴权（req.realUser）：管理员切到某用户视角查看数据时，
    //   管理能力不能跟着丢（否则管理页全 403，2026-11-01 实锤）。
    const actor = (req as any).realUser || req.user;
    // 平台级用户/组织/角色后台只给内置超级管理员；企业管理员使用独立的企业空间接口，
    // 避免旧管理后台的全局查询把其他企业的数据一起暴露出去。
    if (!actor || !userIsSuperAdmin(actor.userId)) {
      res.status(403).json({ error: '仅内置超级管理员可访问平台管理后台', code: 'SUPER_ADMIN_REQUIRED' });
      return;
    }
    next();
  };
}

function bad(res: Response, msg: string, status = 400) {
  res.status(status).json({ error: msg });
}

// ==================== 用户管理 ====================

router.get('/users', requirePerm('admin.user.manage'), (_req: Request, res: Response) => {
  const rows = db.prepare(
    `SELECT id, username, display_name, email, phone, email_verified, phone_verified,
            created_at, updated_at, quota_cost_cny, manager_id
     FROM user ORDER BY created_at ASC`,
  ).all() as any[];
  const usedMap = new Map<string, number>(
    (db.prepare('SELECT user_id, COALESCE(SUM(cost_cny), 0) AS c FROM usage_event GROUP BY user_id').all() as any[])
      .map((r) => [r.user_id, r.c]),
  );
  const nameById = new Map<string, string>(rows.map((u: any) => [u.id, u.username]));
  const list = rows
    .filter((u) => u.id !== 'guest')
    .map((u) => ({
      ...u,
      displayName: u.display_name || u.username,
      emailVerified: !!u.email_verified,
      phoneVerified: !!u.phone_verified,
      usedCost: usedMap.get(u.id) || 0,
      managerName: u.manager_id ? nameById.get(u.manager_id) || u.manager_id : null,
      orgs: db.prepare(
        'SELECT org.id, org.name FROM user_org JOIN org ON org.id = user_org.org_id WHERE user_org.user_id = ?',
      ).all(u.id),
      roles: db.prepare(
        'SELECT role.id, role.name FROM role JOIN user_role ON role.id = user_role.role_id WHERE user_role.user_id = ?',
      ).all(u.id),
      permissions: getUserPermissions(u.id),
    }));
  res.json({ users: list });
});

router.post('/users', requirePerm('admin.user.manage'), (req: Request, res: Response) => {
  const {
    username, password, email, displayName, phone,
    orgIds = [], roleIds = [], quotaCostCny, managerId = null,
  } = req.body || {};
  if (!username || !password) return bad(res, '用户名和密码为必填项');
  if (String(username).length < 2 || String(username).length > 32) return bad(res, '用户名长度 2-32 字符');
  if (String(password).length < 6) return bad(res, '密码至少 6 位');
  if (db.prepare('SELECT id FROM user WHERE username = ?').get(username)) return bad(res, '该用户名已存在', 409);
  // 额度（元）：null/缺省 = 不限；非法值在建用户前拒绝，避免留下半成品账号
  let quotaVal: number | null = null;
  if (quotaCostCny !== undefined && quotaCostCny !== null) {
    quotaVal = Number(quotaCostCny);
    if (!Number.isFinite(quotaVal) || quotaVal < 0) return bad(res, '额度需为非负数字或 null（不限）');
  }
  const id = uuid();
  const now = Date.now();
  if (managerId && !db.prepare('SELECT id FROM user WHERE id = ?').get(managerId)) return bad(res, '直属上级不存在', 404);
  db.prepare(
    `INSERT INTO user
     (id, username, display_name, email, phone, password_hash, email_verified, phone_verified,
      quota_cost_cny, manager_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    username,
    String(displayName || username).trim(),
    email || null,
    phone || null,
    bcrypt.hashSync(password, 10),
    email ? 1 : 0,
    phone ? 1 : 0,
    quotaVal,
    managerId || null,
    now,
    now,
  );
  const insOrg = db.prepare('INSERT OR IGNORE INTO user_org (user_id, org_id, created_at) VALUES (?, ?, ?)');
  for (const orgId of orgIds) insOrg.run(id, orgId, now);
  const insRole = db.prepare('INSERT OR IGNORE INTO user_role (user_id, role_id, created_at) VALUES (?, ?, ?)');
  for (const roleId of roleIds) insRole.run(id, roleId, now);
  try { ensureAgensPlatform(id); } catch { /* seeding 失败不阻断创建 */ }
  invalidatePermissionCache(id);
  res.json({ user: getUserDetail(id) });
});

router.patch('/users/:id', requirePerm('admin.user.manage'), (req: Request, res: Response) => {
  const target = req.params.id;
  const row = db.prepare('SELECT id FROM user WHERE id = ?').get(target) as { id: string } | undefined;
  if (!row) return bad(res, '用户不存在', 404);
  if (target === 'guest') return bad(res, 'guest 是内置数据归属身份，不可修改', 403);
  const { email, password, orgIds, roleIds, quotaCostCny, managerId } = req.body || {};
  if (quotaCostCny !== undefined) {
    // 额度（元）：null = 不限；非负数字生效
    const v = quotaCostCny === null ? null : Number(quotaCostCny);
    if (v !== null && (!Number.isFinite(v) || v < 0)) return bad(res, '额度需为非负数字或 null（不限）');
    db.prepare('UPDATE user SET quota_cost_cny = ? WHERE id = ?').run(v, target);
  }
  if (email !== undefined) db.prepare('UPDATE user SET email = ? WHERE id = ?').run(email || null, target);
  if (managerId !== undefined) {
    if (managerId) {
      if (managerId === target) return bad(res, '直属上级不能是自己');
      if (!db.prepare('SELECT id FROM user WHERE id = ?').get(managerId)) return bad(res, '直属上级不存在', 404);
    }
    db.prepare('UPDATE user SET manager_id = ? WHERE id = ?').run(managerId || null, target);
  }
  if (password) {
    if (String(password).length < 6) return bad(res, '密码至少 6 位');
    db.prepare('UPDATE user SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(password, 10), target);
  }
  if (Array.isArray(orgIds)) {
    db.prepare('DELETE FROM user_org WHERE user_id = ?').run(target);
    const ins = db.prepare('INSERT OR IGNORE INTO user_org (user_id, org_id, created_at) VALUES (?, ?, ?)');
    for (const orgId of orgIds) ins.run(target, orgId, Date.now());
  }
  if (Array.isArray(roleIds)) {
    db.prepare('DELETE FROM user_role WHERE user_id = ?').run(target);
    const ins = db.prepare('INSERT OR IGNORE INTO user_role (user_id, role_id, created_at) VALUES (?, ?, ?)');
    for (const roleId of roleIds) ins.run(target, roleId, Date.now());
  }
  invalidatePermissionCache(target);
  res.json({ user: getUserDetail(target) });
});

router.delete('/users/:id', requirePerm('admin.user.manage'), (req: Request, res: Response) => {
  const target = req.params.id;
  if (target === 'guest') return bad(res, 'guest 是内置数据归属身份，不可删除', 403);
  const actor = (req as any).realUser || req.user;
  if (actor && actor.userId === target) return bad(res, '不能删除当前登录的账号', 403);
  const row = db.prepare('SELECT id FROM user WHERE id = ?').get(target) as { id: string } | undefined;
  if (!row) return bad(res, '用户不存在', 404);
  // ★ 级联清理（递归）：user 被十余张业务表外键引用，而这些表的行又被第三层引用
  //   （实锤链条：user → platform → platform_api_key）——只删一层 FOREIGN KEY 仍失败。
  //   通用递归：对外键图做深度删除，按外键**实际列名**（fk.from）删，以后新增表无需登记。
  const allTables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
  const seen = new Set<string>();
  const walk = (table: string, col: string, val: unknown) => {
    const key = `${table}:${String(val)}`;
    if (seen.has(key)) return;
    seen.add(key);
    for (const { name } of allTables) {
      if (name.startsWith('sqlite_')) continue;
      let fks: any[] = [];
      try { fks = db.prepare(`PRAGMA foreign_key_list("${name}")`).all() as any[]; } catch { continue; }
      for (const fk of fks) {
        if (fk.table !== table || (fk.to && fk.to !== col)) continue;
        // 先收集子行 id（供下一层递归），再递归删它们的依赖，最后删自身
        let childIds: any[] = [];
        try {
          const hasId = (db.prepare(`PRAGMA table_info("${name}")`).all() as any[]).some((c) => c.name === 'id');
          if (hasId) childIds = (db.prepare(`SELECT id FROM "${name}" WHERE "${fk.from}" = ?`).all(val) as any[]).map((r) => r.id);
          for (const cid of childIds) walk(name, 'id', cid);
        } catch { /* 无 id 列的关联表无法深递归，直接删行 */ }
        try { db.prepare(`DELETE FROM "${name}" WHERE "${fk.from}" = ?`).run(val); } catch { /* 尽力而为 */ }
      }
    }
  };
  const cascade = db.transaction(() => {
    walk('user', 'id', target);
    db.prepare('DELETE FROM user WHERE id = ?').run(target);
  });
  cascade();
  invalidatePermissionCache(target);
  res.json({ ok: true });
});

// ==================== 组织管理（树形） ====================

router.get('/orgs', requirePerm('admin.org.manage'), (_req: Request, res: Response) => {
  const rows = db.prepare(
    `SELECT o.id, o.name, o.parent_id, o.sort_order, o.created_at, o.leader_id,
            (SELECT username FROM user WHERE user.id = o.leader_id) AS leader_name,
            (SELECT COUNT(*) FROM user_org WHERE org_id = o.id) AS user_count
       FROM org o ORDER BY o.sort_order ASC, o.created_at ASC`,
  ).all() as any[];
  // 附带每个组织的角色授权（org_role），前端展示/编辑用
  const roleRows = db.prepare('SELECT org_id, role_id FROM org_role').all() as { org_id: string; role_id: string }[];
  const roleMap = new Map<string, string[]>();
  for (const r of roleRows) {
    const list = roleMap.get(r.org_id) || [];
    list.push(r.role_id);
    roleMap.set(r.org_id, list);
  }
  // 成员清单：组织管理页直接看/编成员，不必绕到用户页
  const memberRows = db.prepare(
    'SELECT uo.org_id, u.id, u.username FROM user_org uo JOIN user u ON u.id = uo.user_id ORDER BY u.username ASC',
  ).all() as Array<{ org_id: string; id: string; username: string }>;
  const memberMap = new Map<string, Array<{ id: string; name: string }>>();
  for (const m of memberRows) {
    const list = memberMap.get(m.org_id) || [];
    list.push({ id: m.id, name: m.username });
    memberMap.set(m.org_id, list);
  }
  res.json({
    orgs: rows.map((o) => ({
      ...o,
      role_ids: roleMap.get(o.id) || [],
      members: memberMap.get(o.id) || [],
    })),
  });
});

router.put('/orgs/:id/members', requirePerm('admin.org.manage'), (req: Request, res: Response) => {
  const id = req.params.id;
  if (!db.prepare('SELECT id FROM org WHERE id = ?').get(id)) return bad(res, '组织不存在', 404);
  const { userIds = [] } = req.body || {};
  db.prepare('DELETE FROM user_org WHERE org_id = ?').run(id);
  const ins = db.prepare('INSERT OR IGNORE INTO user_org (user_id, org_id, created_at) VALUES (?, ?, ?)');
  for (const userId of userIds) ins.run(userId, id, Date.now());
  invalidatePermissionCache();
  res.json({ ok: true, count: userIds.length });
});

router.post('/orgs', requirePerm('admin.org.manage'), (req: Request, res: Response) => {
  const { name, parentId = null, sortOrder = 0, leaderId = null } = req.body || {};
  if (!name || !String(name).trim()) return bad(res, '组织名称为必填项');
  if (parentId) {
    const parent = db.prepare('SELECT id FROM org WHERE id = ?').get(parentId);
    if (!parent) return bad(res, '父组织不存在', 404);
  }
  if (leaderId && !db.prepare('SELECT id FROM user WHERE id = ?').get(leaderId)) return bad(res, '负责人不存在', 404);
  const id = uuid();
  db.prepare('INSERT INTO org (id, name, parent_id, sort_order, leader_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, String(name).trim(), parentId, Number(sortOrder) || 0, leaderId || null, Date.now());
  res.json({ org: db.prepare('SELECT * FROM org WHERE id = ?').get(id) });
});

router.patch('/orgs/:id', requirePerm('admin.org.manage'), (req: Request, res: Response) => {
  const id = req.params.id;
  const row = db.prepare('SELECT * FROM org WHERE id = ?').get(id) as any;
  if (!row) return bad(res, '组织不存在', 404);
  if (id === ROOT_ORG_ID && req.body?.parentId) return bad(res, '根组织不可挂到其它组织下', 403);
  const { name, parentId, sortOrder, leaderId } = req.body || {};
  if (leaderId && !db.prepare('SELECT id FROM user WHERE id = ?').get(leaderId)) return bad(res, '负责人不存在', 404);
  if (parentId) {
    if (parentId === id) return bad(res, '父组织不能是自己');
    // 防环：新父不能在自己子树里
    let cursor: string | null = parentId as string;
    const seen = new Set<string>();
    while (cursor) {
      if (cursor === id) return bad(res, '不能把组织挂到自己的子组织下');
      if (seen.has(cursor)) break;
      seen.add(cursor);
      const p = db.prepare('SELECT parent_id FROM org WHERE id = ?').get(cursor) as { parent_id: string | null } | undefined;
      cursor = p?.parent_id ?? null;
    }
  }
  db.prepare('UPDATE org SET name = ?, parent_id = ?, sort_order = ?, leader_id = ? WHERE id = ?').run(
    name !== undefined ? String(name).trim() : row.name,
    parentId !== undefined ? parentId : row.parent_id,
    sortOrder !== undefined ? Number(sortOrder) || 0 : row.sort_order,
    leaderId !== undefined ? leaderId || null : row.leader_id ?? null,
    id,
  );
  invalidatePermissionCache();
  res.json({ org: db.prepare('SELECT * FROM org WHERE id = ?').get(id) });
});

router.delete('/orgs/:id', requirePerm('admin.org.manage'), (req: Request, res: Response) => {
  const id = req.params.id;
  if (id === ROOT_ORG_ID) return bad(res, '根组织不可删除', 403);
  const child = db.prepare('SELECT id FROM org WHERE parent_id = ? LIMIT 1').get(id);
  if (child) return bad(res, '请先删除或移走子组织');
  db.prepare('DELETE FROM org_role WHERE org_id = ?').run(id);
  db.prepare('DELETE FROM user_org WHERE org_id = ?').run(id);
  db.prepare('DELETE FROM org WHERE id = ?').run(id);
  invalidatePermissionCache();
  res.json({ ok: true });
});

// 组织 ↔ 角色授权
router.put('/orgs/:id/roles', requirePerm('admin.org.manage'), (req: Request, res: Response) => {
  const id = req.params.id;
  const row = db.prepare('SELECT id FROM org WHERE id = ?').get(id);
  if (!row) return bad(res, '组织不存在', 404);
  const { roleIds = [] } = req.body || {};
  db.prepare('DELETE FROM org_role WHERE org_id = ?').run(id);
  const ins = db.prepare('INSERT OR IGNORE INTO org_role (org_id, role_id, created_at) VALUES (?, ?, ?)');
  for (const roleId of roleIds) ins.run(id, roleId, Date.now());
  invalidatePermissionCache();
  res.json({ ok: true, roleIds });
});

// ==================== 角色管理（树形） ====================

router.get('/roles', requirePerm('admin.role.manage'), (_req: Request, res: Response) => {
  const roles = db.prepare(
    `SELECT r.*, (SELECT COUNT(*) FROM role_permission WHERE role_id = r.id) AS permission_count
       FROM role r ORDER BY r.created_at ASC`,
  ).all();
  const bindings = db.prepare('SELECT role_id, permission_id FROM role_permission').all();
  res.json({ roles, bindings });
});

router.post('/roles', requirePerm('admin.role.manage'), (req: Request, res: Response) => {
  const { name, parentId = null, remark = null, permissionIds = [] } = req.body || {};
  if (!name || !String(name).trim()) return bad(res, '角色名称为必填项');
  if (parentId) {
    const parent = db.prepare('SELECT id FROM role WHERE id = ?').get(parentId);
    if (!parent) return bad(res, '父角色不存在', 404);
  }
  const id = uuid();
  const now = Date.now();
  db.prepare('INSERT INTO role (id, name, parent_id, is_system, remark, created_at) VALUES (?, ?, ?, 0, ?, ?)')
    .run(id, String(name).trim(), parentId, remark, now);
  const ins = db.prepare('INSERT OR IGNORE INTO role_permission (role_id, permission_id) VALUES (?, ?)');
  for (const pid of permissionIds) ins.run(id, pid);
  invalidatePermissionCache();
  res.json({ role: db.prepare('SELECT * FROM role WHERE id = ?').get(id) });
});

router.patch('/roles/:id', requirePerm('admin.role.manage'), (req: Request, res: Response) => {
  const id = req.params.id;
  const row = db.prepare('SELECT * FROM role WHERE id = ?').get(id) as any;
  if (!row) return bad(res, '角色不存在', 404);
  if (row.is_system && (req.body?.name || req.body?.parentId !== undefined || req.body?.delete)) {
    return bad(res, '内置系统角色不可修改名称/层级，仅可调整权限', 403);
  }
  const { name, parentId, remark, permissionIds } = req.body || {};
  if (parentId) {
    if (parentId === id) return bad(res, '父角色不能是自己');
    let cursor: string | null = parentId as string;
    const seen = new Set<string>();
    while (cursor) {
      if (cursor === id) return bad(res, '不能把角色挂到自己的子角色下');
      if (seen.has(cursor)) break;
      seen.add(cursor);
      const p = db.prepare('SELECT parent_id FROM role WHERE id = ?').get(cursor) as { parent_id: string | null } | undefined;
      cursor = p?.parent_id ?? null;
    }
  }
  db.prepare('UPDATE role SET name = ?, parent_id = ?, remark = ? WHERE id = ?').run(
    name !== undefined ? String(name).trim() : row.name,
    parentId !== undefined ? parentId : row.parent_id,
    remark !== undefined ? remark : row.remark,
    id,
  );
  if (Array.isArray(permissionIds)) {
    db.prepare('DELETE FROM role_permission WHERE role_id = ?').run(id);
    const ins = db.prepare('INSERT OR IGNORE INTO role_permission (role_id, permission_id) VALUES (?, ?)');
    for (const pid of permissionIds) ins.run(id, pid);
  }
  invalidatePermissionCache();
  res.json({ role: db.prepare('SELECT * FROM role WHERE id = ?').get(id) });
});

router.delete('/roles/:id', requirePerm('admin.role.manage'), (req: Request, res: Response) => {
  const id = req.params.id;
  const row = db.prepare('SELECT * FROM role WHERE id = ?').get(id) as any;
  if (!row) return bad(res, '角色不存在', 404);
  if (row.is_system) return bad(res, '内置系统角色不可删除', 403);
  const child = db.prepare('SELECT id FROM role WHERE parent_id = ? LIMIT 1').get(id);
  if (child) return bad(res, '请先删除或移走子角色');
  db.prepare('DELETE FROM role_permission WHERE role_id = ?').run(id);
  db.prepare('DELETE FROM user_role WHERE role_id = ?').run(id);
  db.prepare('DELETE FROM org_role WHERE role_id = ?').run(id);
  db.prepare('DELETE FROM role WHERE id = ?').run(id);
  invalidatePermissionCache();
  res.json({ ok: true });
});

// ==================== 权限目录（只读，供角色授权勾选） ====================

router.get('/permissions', requirePerm('admin.role.manage'), (_req: Request, res: Response) => {
  res.json({ permissions: PERMISSION_TREE });
});

// ==================== 智造设计 · 生图请求记录（仅平台管理员） ====================

router.get('/design-image-requests', requirePerm('admin'), (req: Request, res: Response) => {
  try {
    const where: string[] = [];
    const params: unknown[] = [];
    const taskType = String(req.query.taskType || '').trim();
    const status = String(req.query.status || '').trim();
    const keyword = String(req.query.keyword || '').trim();
    if (taskType === 'text-to-image' || taskType === 'image-to-image') {
      where.push('l.task_type = ?');
      params.push(taskType);
    }
    if (status === 'success' || status === 'failed') {
      where.push('l.status = ?');
      params.push(status);
    }
    if (keyword) {
      where.push(`(COALESCE(l.project_title, '') LIKE ? OR COALESCE(l.prompt, '') LIKE ?
        OR COALESCE(l.model, '') LIKE ? OR COALESCE(u.username, '') LIKE ?)`);
      const like = `%${keyword}%`;
      params.push(like, like, like, like);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const items = db.prepare(
      `SELECT l.id, l.user_id, l.project_id, l.project_title, l.route, l.task_type,
              l.prompt, l.option_id, l.provider, l.model, l.status, l.http_status,
              l.error_code, l.error_message, l.reference_count, l.reference_bytes,
              l.duration_ms, l.result_url, l.created_at,
              u.username, u.display_name
       FROM design_image_request_log l
       LEFT JOIN user u ON u.id = l.user_id
       ${clause}
       ORDER BY l.created_at DESC
       LIMIT ? OFFSET ?`,
    ).all(...params, limit, offset);
    const total = Number((db.prepare(
      `SELECT COUNT(*) AS n
       FROM design_image_request_log l
       LEFT JOIN user u ON u.id = l.user_id
       ${clause}`,
    ).get(...params) as any)?.n || 0);
    const stats = db.prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
         SUM(CASE WHEN task_type = 'image-to-image' THEN 1 ELSE 0 END) AS imageToImage,
         SUM(CASE WHEN task_type = 'text-to-image' THEN 1 ELSE 0 END) AS textToImage
       FROM design_image_request_log`,
    ).get() as any;
    res.json({
      data: {
        items,
        total,
        stats: {
          total: Number(stats?.total || 0),
          success: Number(stats?.success || 0),
          failed: Number(stats?.failed || 0),
          imageToImage: Number(stats?.imageToImage || 0),
          textToImage: Number(stats?.textToImage || 0),
        },
      },
    });
  } catch (error) {
    bad(res, error instanceof Error ? error.message : String(error), 500);
  }
});

router.get('/design-image-requests/:id', requirePerm('admin'), (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    const row = db.prepare(
      `SELECT l.*, u.username, u.display_name
       FROM design_image_request_log l
       LEFT JOIN user u ON u.id = l.user_id
       WHERE l.id = ?`,
    ).get(id) as Record<string, any> | undefined;
    if (!row) {
      bad(res, '生图请求记录不存在', 404);
      return;
    }
    const assets = db.prepare(
      `SELECT position, media_type, byte_size, sha256, content
       FROM design_image_request_asset
       WHERE request_id = ?
       ORDER BY position ASC`,
    ).all(id) as Array<{
      position: number;
      media_type: string;
      byte_size: number;
      sha256: string;
      content: Uint8Array;
    }>;
    let requestParams: Record<string, unknown> | null = null;
    if (typeof row.request_params_json === 'string' && row.request_params_json.trim()) {
      try {
        const parsed = JSON.parse(row.request_params_json);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          requestParams = parsed as Record<string, unknown>;
        }
      } catch { /* 兼容损坏的旧 JSON，不影响详情主体 */ }
    }
    const base = { ...row };
    delete base.request_params_json;
    const referenceImages = assets.map((asset) => {
      const mediaType = /^image\/(?:png|jpeg|webp)$/i.test(String(asset.media_type))
        ? String(asset.media_type).toLowerCase()
        : 'image/png';
      const bytes = Buffer.from(asset.content);
      return {
        position: Number(asset.position) || 0,
        media_type: mediaType,
        bytes: Number(asset.byte_size) || bytes.length,
        sha256: String(asset.sha256 || ''),
        data_url: `data:${mediaType};base64,${bytes.toString('base64')}`,
      };
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        ...base,
        request_params: requestParams,
        reference_images: referenceImages,
      },
    });
  } catch (error) {
    bad(res, error instanceof Error ? error.message : String(error), 500);
  }
});

export default router;
