import bcrypt from 'bcryptjs';
import { db } from './db.js';
import {
  WORKSPACE_MODULE_CATALOG,
  addWorkspaceMember,
  createWorkspace,
  getWorkspaceBySlug,
  updateWorkspace,
} from './services/enterprise-workspace.js';
import { invalidatePermissionCache } from './rbac.js';

export interface BuiltinDemoAccount {
  key: 'demo1' | 'demo2' | 'demo3';
  label: string;
  id: string;
  username: string;
  password: string;
  displayName: string;
  workspaceSlug: string;
  workspaceName: string;
}

/** 体验账号就是普通成员：开放完整模块，由各体验空间设置页统一控制。 */
export const DEMO_WORKSPACE_MODULES = WORKSPACE_MODULE_CATALOG.map((module) => module.key);

const DEMO_PLUGIN_IDS = ['learning-mode'];

export const DEMO_ACCOUNTS: BuiltinDemoAccount[] = [
  {
    key: 'demo1',
    label: '体验账号 1',
    id: 'user-yanzhi-demo-1',
    username: 'yanzhi_demo1',
    password: 'YanZhi-Demo1',
    displayName: '体验账号 1',
    workspaceSlug: 'demo-1',
    workspaceName: '言智体验空间 1',
  },
  {
    key: 'demo2',
    label: '体验账号 2',
    id: 'user-yanzhi-demo-2',
    username: 'yanzhi_demo2',
    password: 'YanZhi-Demo2',
    displayName: '体验账号 2',
    workspaceSlug: 'demo-2',
    workspaceName: '言智体验空间 2',
  },
  {
    key: 'demo3',
    label: '体验账号 3',
    id: 'user-yanzhi-demo-3',
    username: 'yanzhi_demo3',
    password: 'YanZhi-Demo3',
    displayName: '体验账号 3',
    workspaceSlug: 'demo-3',
    workspaceName: '言智体验空间 3',
  },
];

export function demoAccountsEnabled(): boolean {
  return String(process.env.YZ_DEMO_ACCOUNTS || '').trim() !== '0';
}

export function isBuiltinDemoUserId(userId: string): boolean {
  return DEMO_ACCOUNTS.some((account) => account.id === userId);
}

export function isBuiltinDemoUsername(username: string): boolean {
  return DEMO_ACCOUNTS.some((account) => account.username === username);
}

/**
 * 创建三个彼此隔离的普通成员体验账号。
 *
 * - 每个账号只属于一个独立体验空间，不进入默认企业空间；
 * - workspace 角色固定为 member，角色只含普通成员权限，不授予后台权限；
 * - 密码固定并由改密接口拒绝修改，避免公开体验账号被锁死；
 * - 数据归属仍使用各自 userId，因此任何账号都只能读写自己的体验数据。
 */
export function ensureDemoAccounts(): { users: string[]; workspaces: string[] } {
  if (!demoAccountsEnabled()) return { users: [], workspaces: [] };
  const createdUsers: string[] = [];
  const createdWorkspaces: string[] = [];

  for (const account of DEMO_ACCOUNTS) {
    let workspace = getWorkspaceBySlug(account.workspaceSlug);
    if (!workspace) {
      workspace = createWorkspace({
        name: account.workspaceName,
        slug: account.workspaceSlug,
        loginTitle: '言智体验空间',
        loginSubtitle: '',
        enabledModules: DEMO_WORKSPACE_MODULES,
        status: 'active',
      });
      createdWorkspaces.push(workspace.slug);
    } else {
      updateWorkspace(workspace.id, {
        enabledModules: DEMO_WORKSPACE_MODULES,
        status: 'active',
      });
      workspace = getWorkspaceBySlug(account.workspaceSlug) || workspace;
    }

    const existing = db.prepare(
      'SELECT id, username, password_hash FROM user WHERE id = ? OR username = ? LIMIT 1',
    ).get(account.id, account.username) as { id: string; username: string; password_hash?: string | null } | undefined;
    const now = Date.now();
    let userId = existing?.id || account.id;
    if (!existing) {
      db.prepare(
        `INSERT INTO user
          (id, username, display_name, email, phone, password_hash, email_verified, phone_verified,
           must_change_password, quota_cost_cny, platform_role, created_at, updated_at)
         VALUES (?, ?, ?, NULL, NULL, ?, 0, 0, 0, 5, NULL, ?, ?)`,
      ).run(
        account.id,
        account.username,
        account.displayName,
        bcrypt.hashSync(account.password, 10),
        now,
        now,
      );
      createdUsers.push(account.username);
    } else {
      userId = existing.id;
      const passwordMatches = !!existing.password_hash
        && bcrypt.compareSync(account.password, existing.password_hash);
      db.prepare(
        `UPDATE user
         SET username = ?, display_name = ?, password_hash = ?, must_change_password = 0,
             quota_cost_cny = 5, platform_role = NULL, updated_at = ?
         WHERE id = ?`,
      ).run(
        account.username,
        account.displayName,
        passwordMatches ? existing.password_hash : bcrypt.hashSync(account.password, 10),
        now,
        userId,
      );
    }

    // 保证体验账号只有一个工作空间，且永远是普通成员。
    db.prepare('DELETE FROM enterprise_member WHERE user_id = ? AND tenant_id <> ?').run(userId, workspace.id);
    addWorkspaceMember(userId, workspace.id, 'member');
    for (const pluginId of DEMO_PLUGIN_IDS) {
      db.prepare(
        `INSERT OR IGNORE INTO resource_acl
          (resource_type, resource_id, user_id, principal_type, created_at)
         VALUES ('plugin', ?, ?, 'user', ?)`,
      ).run(pluginId, userId, now);
    }
    invalidatePermissionCache(userId);
  }

  return { users: createdUsers, workspaces: createdWorkspaces };
}
