import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuid } from 'uuid';
import { db, dataDir } from '../db.js';
import {
  ADMIN_ROLE_ID,
  DEFAULT_ADMIN_ID,
  MEMBER_PERMISSION_IDS,
  MEMBER_ROLE_ID,
  PERMISSION_TREE,
  TENANT_ADMIN_PERMISSION_IDS,
  TENANT_ADMIN_ROLE_ID,
  invalidatePermissionCache,
  userIsSuperAdmin,
} from '../rbac.js';

export const DEFAULT_WORKSPACE_ID = 'ws_default';
export const DEFAULT_WORKSPACE_SLUG = 'default';

export interface WorkspaceModuleDef {
  key: string;
  label: string;
  description: string;
  platforms: Array<'desktop' | 'web' | 'mobile'>;
}

export const WORKSPACE_MODULE_CATALOG: WorkspaceModuleDef[] = [
  { key: 'office', label: '办公与聊天', description: '日常对话、文件处理、任务执行与个人工作空间', platforms: ['desktop', 'web', 'mobile'] },
  { key: 'efficiency', label: '效率中心', description: '笔记、计划、任务、日历、账本与个人时间管理', platforms: ['desktop', 'web', 'mobile'] },
  { key: 'news', label: '资讯', description: '新闻流、正文与行情浏览', platforms: ['desktop', 'web', 'mobile'] },
  { key: 'wf', label: '工作流', description: '编排多步骤任务，调试并复用流程', platforms: ['desktop', 'web'] },
  { key: 'rpa', label: '自动化', description: '录制固定操作、定时执行并查看运行记录', platforms: ['desktop', 'web'] },
  { key: 'clip', label: '剪辑', description: '素材整理、时间轴编辑、字幕与成片导出', platforms: ['desktop', 'web'] },
  { key: 'design-studio', label: '智造设计', description: '空间、室内、结构、机械方案与设计资产', platforms: ['desktop', 'web', 'mobile'] },
  { key: 'cnc-studio', label: '数控工作室', description: '3D 打印建模、参数检查与 STL 导出', platforms: ['desktop', 'web'] },
  { key: 'electronics-studio', label: '电子工坊', description: '电路打板、机器人、懒人开关与创客项目', platforms: ['desktop'] },
  { key: 'novel', label: '小说工作室', description: '长篇创作、章节管理、故事记忆与发布', platforms: ['desktop', 'web', 'mobile'] },
  { key: 'learning', label: '学习', description: '课程、陪练、知识卡与沉浸学习', platforms: ['desktop', 'web', 'mobile'] },
  { key: 'visual-learning', label: '视觉学习', description: '图像化知识、实验与可视化训练', platforms: ['desktop', 'web', 'mobile'] },
  { key: 'career', label: '求职', description: '岗位筛选、简历匹配与面试准备', platforms: ['desktop', 'web', 'mobile'] },
  { key: 'qa', label: '测试', description: '接口与协议调试、断言、批量运行与证据记录', platforms: ['desktop', 'web', 'mobile'] },
  { key: 'dev', label: '开发', description: '代码阅读、修改、调试与项目工作台', platforms: ['desktop'] },
  { key: 'embedded', label: '嵌入式开发', description: '板卡、串口、编译烧录与实验记录', platforms: ['desktop'] },
  { key: 'ops', label: '运维', description: '服务器、Docker、数据库与远程终端', platforms: ['desktop'] },
  { key: 'sec', label: '安全', description: '资产侦察、扫描、审计与安全验证', platforms: ['desktop'] },
  { key: 'shop', label: '店铺运营', description: '商品、订单、仓储与店铺运营', platforms: ['desktop'] },
  { key: 'director', label: '多媒体工作室', description: '短剧、口播、图片、音频与视频创作', platforms: ['desktop'] },
  { key: 'live', label: '直播', description: '人工直播、宠物直播与互动场景', platforms: ['desktop'] },
  { key: 'game-studio', label: '游戏工作室', description: '模板、游戏工程、测试与发布', platforms: ['desktop'] },
];

const MODULE_KEYS = new Set(WORKSPACE_MODULE_CATALOG.map((m) => m.key));
const WORKSPACE_ASSET_ROOT = path.join(dataDir, 'workspace-assets');
const MAX_LOGO_BYTES = 1.5 * 1024 * 1024;

export interface WorkspaceRow {
  id: string;
  slug: string;
  name: string;
  logoUrl: string;
  logoFile: string;
  primaryColor: string;
  loginTitle: string;
  loginSubtitle: string;
  backgroundUrl: string;
  supportContact: string;
  enabledModules: string[];
  settings: Record<string, unknown>;
  status: string;
  createdAt: number;
  updatedAt: number;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return value == null ? fallback : value as T;
  } catch {
    return fallback;
  }
}

function normalizeModules(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out = new Set<string>();
  for (const raw of input) {
    const key = String(raw || '').trim();
    if (MODULE_KEYS.has(key)) out.add(key);
  }
  // 企业空间至少保留办公入口，避免配置出“登录后无页面可进”的空空间。
  out.add('office');
  return [...out];
}

function normalizeSlug(raw: unknown): string {
  const slug = String(raw || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug)) {
    throw new Error('企业编码需为 2-40 位小写字母、数字或短横线，且以字母或数字开头');
  }
  return slug;
}

function normalizeColor(raw: unknown): string {
  const value = String(raw || '').trim();
  if (!value) return '#14705a';
  if (!/^#[0-9a-f]{3,8}$/i.test(value)) throw new Error('主题色需为十六进制颜色值');
  return value;
}

function normalizeUrl(raw: unknown, label: string): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (!/^https?:\/\/[^\s]+$/i.test(value)) throw new Error(`${label}需为 http:// 或 https:// 地址`);
  return value.slice(0, 1000);
}

function detectImageMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf.length >= 6) {
    const head = buf.subarray(0, 6).toString('ascii');
    if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif';
  }
  if (
    buf.length >= 12
    && buf.subarray(0, 4).toString('ascii') === 'RIFF'
    && buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function extensionForMime(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/gif') return 'gif';
  return 'webp';
}

function mimeForLogoFile(file: string): string {
  const ext = path.extname(String(file || '')).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.webp') return 'image/webp';
  return 'application/octet-stream';
}

type LogoInput =
  | { kind: 'empty' }
  | { kind: 'url'; url: string }
  | { kind: 'data'; mime: string; buffer: Buffer };

function parseLogoInput(raw: unknown): LogoInput {
  const value = String(raw ?? '').trim();
  if (!value) return { kind: 'empty' };
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(value)) {
    const comma = value.indexOf(',');
    const base64 = value.slice(comma + 1).replace(/\s+/g, '');
    if (!base64) throw new Error('Logo 图片内容为空');
    if (base64.length > Math.ceil((MAX_LOGO_BYTES * 4) / 3) + 16) {
      throw new Error('Logo 图片不能超过 1.5MB');
    }
    const buffer = Buffer.from(base64, 'base64');
    if (!buffer.length) throw new Error('Logo 图片内容为空');
    if (buffer.length > MAX_LOGO_BYTES) throw new Error('Logo 图片不能超过 1.5MB');
    const mime = detectImageMime(buffer);
    if (!mime) throw new Error('Logo 仅支持 PNG、JPG、WebP、GIF 图片');
    return { kind: 'data', mime, buffer };
  }
  if (/^https?:\/\/[^\s]+$/i.test(value)) {
    return { kind: 'url', url: value.slice(0, 1000) };
  }
  throw new Error('Logo 需上传图片文件，或填写 http:// / https:// 图片地址');
}

function workspaceAssetDir(workspaceId: string): string {
  const safeId = path.basename(String(workspaceId || '')).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) throw new Error('企业空间标识非法');
  return path.join(WORKSPACE_ASSET_ROOT, safeId);
}

function logoFilePath(workspaceId: string, file: string): string | null {
  const safeFile = path.basename(String(file || ''));
  if (!safeFile) return null;
  const dir = workspaceAssetDir(workspaceId);
  const target = path.resolve(dir, safeFile);
  if (!target.startsWith(path.resolve(dir) + path.sep)) return null;
  return target;
}

function storeLogoFile(workspaceId: string, logo: Extract<LogoInput, { kind: 'data' }>): string {
  const dir = workspaceAssetDir(workspaceId);
  fs.mkdirSync(dir, { recursive: true });
  const file = `logo-${Date.now()}-${uuid().replace(/-/g, '').slice(0, 12)}.${extensionForMime(logo.mime)}`;
  fs.writeFileSync(path.join(dir, file), logo.buffer, { mode: 0o600 });
  return file;
}

function removeLogoFile(workspaceId: string, file: string): void {
  const target = logoFilePath(workspaceId, file);
  if (!target) return;
  try { fs.rmSync(target, { force: true }); } catch { /* 清理失败不影响主流程 */ }
}

function removeWorkspaceAssets(workspaceId: string): void {
  const dir = path.resolve(workspaceAssetDir(workspaceId));
  const root = path.resolve(WORKSPACE_ASSET_ROOT);
  if (!dir.startsWith(root + path.sep)) return;
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 清理失败不影响删除 */ }
}

function rowToWorkspace(row: any): WorkspaceRow {
  const modules = parseJson<unknown>(row.enabled_modules_json, []);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    logoUrl: row.logo_url || '',
    logoFile: row.logo_file || '',
    primaryColor: row.primary_color || '#14705a',
    loginTitle: row.login_title || '',
    loginSubtitle: row.login_subtitle || '',
    backgroundUrl: row.background_url || '',
    supportContact: row.support_contact || '',
    enabledModules: Array.isArray(modules) && modules.length ? normalizeModules(modules) : [...MODULE_KEYS],
    settings: parseJson<Record<string, unknown>>(row.settings_json, {}),
    status: row.status || 'active',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

export function workspacePublicView(workspace: WorkspaceRow) {
  const logoUrl = workspace.logoFile
    ? `/api/public/workspaces/${encodeURIComponent(workspace.slug)}/logo?v=${workspace.updatedAt || workspace.createdAt}`
    : workspace.logoUrl;
  return {
    id: workspace.id,
    slug: workspace.slug,
    name: workspace.name,
    logoUrl,
    primaryColor: workspace.primaryColor,
    loginTitle: workspace.loginTitle,
    loginSubtitle: workspace.loginSubtitle,
    backgroundUrl: workspace.backgroundUrl,
    supportContact: workspace.supportContact,
    status: workspace.status,
  };
}

export function workspaceLogoAsset(workspace: WorkspaceRow): { filePath: string; mime: string } | null {
  if (!workspace.logoFile) return null;
  const filePath = logoFilePath(workspace.id, workspace.logoFile);
  if (!filePath || !fs.existsSync(filePath)) return null;
  return { filePath, mime: mimeForLogoFile(workspace.logoFile) };
}

let schemaReady = false;

export function ensureWorkspaceSchema(): void {
  if (schemaReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS enterprise_workspace (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      logo_url TEXT,
      logo_file TEXT,
      primary_color TEXT NOT NULL DEFAULT '#14705a',
      login_title TEXT,
      login_subtitle TEXT,
      background_url TEXT,
      support_contact TEXT,
      enabled_modules_json TEXT NOT NULL DEFAULT '[]',
      settings_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS enterprise_member (
      tenant_id TEXT NOT NULL REFERENCES enterprise_workspace(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member',
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_enterprise_member_user
      ON enterprise_member(user_id, status);
    CREATE TABLE IF NOT EXISTS enterprise_invite (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES enterprise_workspace(id) ON DELETE CASCADE,
      code TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL DEFAULT 'member',
      expires_at INTEGER NOT NULL,
      max_uses INTEGER NOT NULL DEFAULT 1,
      used_count INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at INTEGER NOT NULL
    );
  `);
  for (const sql of [
    'ALTER TABLE org ADD COLUMN tenant_id TEXT',
    'ALTER TABLE feedback ADD COLUMN tenant_id TEXT',
    'ALTER TABLE user ADD COLUMN platform_role TEXT',
    'ALTER TABLE enterprise_workspace ADD COLUMN logo_file TEXT',
  ]) {
    try { db.exec(sql); } catch { /* 列已存在 */ }
  }
  schemaReady = true;
}

export function listWorkspaces(): WorkspaceRow[] {
  ensureWorkspaceSchema();
  return (db.prepare('SELECT * FROM enterprise_workspace ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, created_at ASC')
    .all(DEFAULT_WORKSPACE_ID) as any[]).map(rowToWorkspace);
}

export function getWorkspaceById(id: string): WorkspaceRow | null {
  ensureWorkspaceSchema();
  if (!id) return null;
  const row = db.prepare('SELECT * FROM enterprise_workspace WHERE id = ?').get(id);
  return row ? rowToWorkspace(row) : null;
}

export function getWorkspaceBySlug(slug: string): WorkspaceRow | null {
  ensureWorkspaceSchema();
  const row = db.prepare('SELECT * FROM enterprise_workspace WHERE lower(slug) = lower(?)').get(String(slug || '').trim());
  return row ? rowToWorkspace(row) : null;
}

export function createWorkspace(input: {
  name: string;
  slug: string;
  logoUrl?: string;
  primaryColor?: string;
  loginTitle?: string;
  loginSubtitle?: string;
  backgroundUrl?: string;
  supportContact?: string;
  enabledModules?: unknown;
  status?: string;
}): WorkspaceRow {
  ensureWorkspaceSchema();
  const name = String(input.name || '').trim();
  if (name.length < 2 || name.length > 60) throw new Error('企业名称需为 2-60 个字符');
  const slug = normalizeSlug(input.slug);
  if (db.prepare('SELECT id FROM enterprise_workspace WHERE lower(slug) = lower(?)').get(slug)) {
    throw new Error('企业编码已被使用');
  }
  const id = `ws_${uuid().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();
  const modules = normalizeModules(input.enabledModules);
  const logoInput = parseLogoInput(input.logoUrl);
  const logoFile = logoInput.kind === 'data' ? storeLogoFile(id, logoInput) : null;
  const logoUrl = logoInput.kind === 'url' ? logoInput.url : null;
  try {
    db.prepare(
      `INSERT INTO enterprise_workspace
       (id, slug, name, logo_url, logo_file, primary_color, login_title, login_subtitle, background_url,
        support_contact, enabled_modules_json, settings_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`,
    ).run(
      id,
      slug,
      name,
      logoUrl,
      logoFile,
      normalizeColor(input.primaryColor),
      String(input.loginTitle || '').trim().slice(0, 80) || null,
      String(input.loginSubtitle || '').trim().slice(0, 160) || null,
      normalizeUrl(input.backgroundUrl, '登录页背景地址'),
      String(input.supportContact || '').trim().slice(0, 120) || null,
      JSON.stringify(modules),
      input.status === 'disabled' ? 'disabled' : 'active',
      now,
      now,
    );
  } catch (error) {
    if (logoFile) removeWorkspaceAssets(id);
    throw error;
  }
  return getWorkspaceById(id)!;
}

export function updateWorkspace(id: string, patch: Record<string, unknown>): WorkspaceRow {
  ensureWorkspaceSchema();
  const current = getWorkspaceById(id);
  if (!current) throw new Error('企业空间不存在');
  const sets: string[] = [];
  const vals: unknown[] = [];
  const put = (col: string, value: unknown) => { sets.push(`${col} = ?`); vals.push(value); };
  const currentLogoView = workspacePublicView(current).logoUrl;
  const rawLogo = patch.logoUrl !== undefined ? String(patch.logoUrl ?? '').trim() : undefined;
  const logoPatch = rawLogo !== undefined && rawLogo !== currentLogoView ? parseLogoInput(rawLogo) : null;

  if (patch.name !== undefined) {
    const name = String(patch.name || '').trim();
    if (name.length < 2 || name.length > 60) throw new Error('企业名称需为 2-60 个字符');
    put('name', name);
  }
  if (patch.slug !== undefined) {
    const slug = normalizeSlug(patch.slug);
    const clash = db.prepare('SELECT id FROM enterprise_workspace WHERE lower(slug) = lower(?) AND id <> ?').get(slug, id);
    if (clash) throw new Error('企业编码已被使用');
    put('slug', slug);
  }
  if (patch.primaryColor !== undefined) put('primary_color', normalizeColor(patch.primaryColor));
  if (patch.loginTitle !== undefined) put('login_title', String(patch.loginTitle || '').trim().slice(0, 80) || null);
  if (patch.loginSubtitle !== undefined) put('login_subtitle', String(patch.loginSubtitle || '').trim().slice(0, 160) || null);
  if (patch.backgroundUrl !== undefined) put('background_url', normalizeUrl(patch.backgroundUrl, '登录页背景地址') || null);
  if (patch.supportContact !== undefined) put('support_contact', String(patch.supportContact || '').trim().slice(0, 120) || null);
  if (patch.enabledModules !== undefined) put('enabled_modules_json', JSON.stringify(normalizeModules(patch.enabledModules)));
  if (patch.settings !== undefined && patch.settings && typeof patch.settings === 'object') {
    put('settings_json', JSON.stringify(patch.settings).slice(0, 20000));
  }
  if (patch.status !== undefined) put('status', patch.status === 'disabled' ? 'disabled' : 'active');
  let createdLogoFile = '';
  if (logoPatch) {
    if (logoPatch.kind === 'data') {
      createdLogoFile = storeLogoFile(id, logoPatch);
      put('logo_file', createdLogoFile);
      put('logo_url', null);
    } else {
      put('logo_file', null);
      put('logo_url', logoPatch.kind === 'url' ? logoPatch.url : null);
    }
  }
  if (!sets.length) return current;
  sets.push('updated_at = ?');
  vals.push(Date.now(), id);
  try {
    db.prepare(`UPDATE enterprise_workspace SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  } catch (error) {
    if (createdLogoFile) removeLogoFile(id, createdLogoFile);
    throw error;
  }
  if (logoPatch && current.logoFile) removeLogoFile(id, current.logoFile);
  return getWorkspaceById(id)!;
}

export function deleteWorkspace(id: string): boolean {
  ensureWorkspaceSchema();
  if (id === DEFAULT_WORKSPACE_ID) throw new Error('默认企业空间不可删除');
  const members = db.prepare('SELECT user_id FROM enterprise_member WHERE tenant_id = ?').all(id) as Array<{ user_id: string }>;
  const info = db.prepare('DELETE FROM enterprise_workspace WHERE id = ?').run(id);
  removeWorkspaceAssets(id);
  for (const member of members) invalidatePermissionCache(member.user_id);
  return info.changes > 0;
}

function workspaceRole(raw: unknown): 'tenant_admin' | 'member' {
  return String(raw || '').trim() === 'tenant_admin' ? 'tenant_admin' : 'member';
}

function syncMembershipRole(userId: string, role: 'tenant_admin' | 'member'): void {
  if (userIsSuperAdmin(userId)) return;
  db.prepare('DELETE FROM user_role WHERE user_id = ?').run(userId);
  db.prepare('INSERT OR IGNORE INTO user_role (user_id, role_id, created_at) VALUES (?, ?, ?)')
    .run(userId, role === 'tenant_admin' ? TENANT_ADMIN_ROLE_ID : MEMBER_ROLE_ID, Date.now());
  invalidatePermissionCache(userId);
}

export function addWorkspaceMember(userId: string, tenantId: string, roleRaw: unknown = 'member'): void {
  ensureWorkspaceSchema();
  const workspace = getWorkspaceById(tenantId);
  if (!workspace) throw new Error('企业空间不存在');
  const user = db.prepare('SELECT id FROM user WHERE id = ?').get(userId);
  if (!user) throw new Error('用户不存在');
  const role = workspaceRole(roleRaw);
  const now = Date.now();
  db.prepare(
    `INSERT INTO enterprise_member (tenant_id, user_id, role, status, created_at, updated_at)
     VALUES (?, ?, ?, 'active', ?, ?)
     ON CONFLICT(tenant_id, user_id) DO UPDATE SET role = excluded.role, status = 'active', updated_at = excluded.updated_at`,
  ).run(tenantId, userId, role, now, now);
  syncMembershipRole(userId, role);
}

export function setWorkspaceMemberRole(tenantId: string, userId: string, roleRaw: unknown): void {
  ensureWorkspaceSchema();
  const role = workspaceRole(roleRaw);
  const info = db.prepare(
    'UPDATE enterprise_member SET role = ?, updated_at = ? WHERE tenant_id = ? AND user_id = ?',
  ).run(role, Date.now(), tenantId, userId);
  if (!info.changes) throw new Error('成员不存在');
  syncMembershipRole(userId, role);
}

export function removeWorkspaceMember(tenantId: string, userId: string): boolean {
  ensureWorkspaceSchema();
  if (userIsSuperAdmin(userId)) throw new Error('内置超级管理员不能移出企业空间');
  const info = db.prepare('DELETE FROM enterprise_member WHERE tenant_id = ? AND user_id = ?').run(tenantId, userId);
  if (info.changes) {
    const remaining = db.prepare('SELECT COUNT(*) AS n FROM enterprise_member WHERE user_id = ?').get(userId) as { n: number };
    if (!remaining.n) db.prepare('DELETE FROM user_role WHERE user_id = ?').run(userId);
    invalidatePermissionCache(userId);
  }
  return info.changes > 0;
}

export function getWorkspaceMembership(userId: string, tenantId: string): { role: 'tenant_admin' | 'member'; status: string } | null {
  ensureWorkspaceSchema();
  const row = db.prepare('SELECT role, status FROM enterprise_member WHERE tenant_id = ? AND user_id = ?').get(tenantId, userId) as any;
  if (!row) return null;
  return { role: row.role === 'tenant_admin' ? 'tenant_admin' : 'member', status: row.status || 'active' };
}

export function listUserWorkspaces(userId: string): WorkspaceRow[] {
  ensureWorkspaceSchema();
  if (userIsSuperAdmin(userId)) return listWorkspaces();
  const rows = db.prepare(
    `SELECT w.* FROM enterprise_member m
     JOIN enterprise_workspace w ON w.id = m.tenant_id
     WHERE m.user_id = ? AND m.status = 'active'
     ORDER BY m.created_at ASC`,
  ).all(userId) as any[];
  return rows.map(rowToWorkspace);
}

export function listWorkspaceMembers(tenantId: string) {
  ensureWorkspaceSchema();
  return db.prepare(
    `SELECT u.id, u.username, u.display_name, u.email, u.phone, u.email_verified, u.created_at,
            m.role, m.status, m.created_at AS joined_at
       FROM enterprise_member m
       JOIN user u ON u.id = m.user_id
      WHERE m.tenant_id = ? AND u.id <> 'guest'
      ORDER BY CASE WHEN m.role = 'tenant_admin' THEN 0 ELSE 1 END, u.created_at ASC`,
  ).all(tenantId).map((row: any) => ({
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    email: row.email || '',
    role: row.role === 'tenant_admin' ? 'tenant_admin' : 'member',
    status: row.status || 'active',
    joinedAt: row.joined_at,
    emailVerified: !!row.email_verified,
  }));
}

export function createWorkspaceInvite(
  tenantId: string,
  roleRaw: unknown,
  createdBy: string,
  expiresInHours = 168,
  maxUses = 20,
) {
  ensureWorkspaceSchema();
  const id = `inv_${uuid().replace(/-/g, '').slice(0, 14)}`;
  const code = uuid().replace(/-/g, '').slice(0, 12).toUpperCase();
  const now = Date.now();
  const expiresAt = now + Math.max(1, Math.min(24 * 30, Number(expiresInHours) || 168)) * 3600_000;
  db.prepare(
    `INSERT INTO enterprise_invite
     (id, tenant_id, code, role, expires_at, max_uses, used_count, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(id, tenantId, code, workspaceRole(roleRaw), expiresAt, Math.max(1, Math.min(100, Number(maxUses) || 20)), createdBy, now);
  return { id, tenantId, code, role: workspaceRole(roleRaw), expiresAt, maxUses: Math.max(1, Math.min(100, Number(maxUses) || 20)) };
}

export function consumeWorkspaceInvite(rawCode: string): { tenantId: string; role: 'tenant_admin' | 'member' } {
  ensureWorkspaceSchema();
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) throw new Error('请输入企业邀请码');
  const row = db.prepare(
    `SELECT id, tenant_id, role, expires_at, max_uses, used_count
       FROM enterprise_invite WHERE code = ?`,
  ).get(code) as any;
  if (!row || row.expires_at < Date.now() || row.used_count >= row.max_uses) {
    throw new Error('企业邀请码无效或已过期');
  }
  db.prepare('UPDATE enterprise_invite SET used_count = used_count + 1 WHERE id = ?').run(row.id);
  return { tenantId: row.tenant_id, role: workspaceRole(row.role) };
}

export function enabledModuleKeys(workspace: WorkspaceRow): string[] {
  if (!workspace.enabledModules.length) return WORKSPACE_MODULE_CATALOG.map((m) => m.key);
  return workspace.enabledModules;
}

export interface WorkspaceContext {
  workspace: WorkspaceRow;
  role: 'super_admin' | 'tenant_admin' | 'member';
  isSuperAdmin: boolean;
  isTenantAdmin: boolean;
  enabledModules: string[];
  permissions: string[];
}

function effectivePermissions(
  role: WorkspaceContext['role'],
  enabled: string[],
  _workspaceSlug = '',
): string[] {
  if (role === 'super_admin') return PERMISSION_TREE.map((p) => p.id);
  const allowed = new Set(enabled);
  allowed.add('office');
  if (role === 'tenant_admin') {
    return TENANT_ADMIN_PERMISSION_IDS.filter((id) => {
      if (!id.startsWith('menu.')) return true;
      const key = id.slice('menu.'.length);
      return key === 'models' || key === 'settings' || allowed.has(key);
    });
  }
  // 普通成员的可见模式跟随企业空间启用的模块；模型配置和基础设置始终保留。
  return [...new Set([
    ...[...allowed].map((key) => `menu.${key}`),
    'menu.models',
    'menu.settings',
  ])];
}

export function getWorkspaceContext(userId: string, requestedTenantId = ''): WorkspaceContext | null {
  ensureWorkspaceSchema();
  const superAdmin = userIsSuperAdmin(userId);
  let workspace: WorkspaceRow | null = null;
  let role: WorkspaceContext['role'] = 'member';

  if (superAdmin) {
    workspace = (requestedTenantId && getWorkspaceById(requestedTenantId))
      || getWorkspaceById(DEFAULT_WORKSPACE_ID)
      || listWorkspaces()[0]
      || null;
    role = 'super_admin';
  } else {
    const membership = (requestedTenantId
      ? db.prepare("SELECT tenant_id, role FROM enterprise_member WHERE user_id = ? AND tenant_id = ? AND status = 'active'").get(userId, requestedTenantId) as any
      : null)
      || db.prepare("SELECT tenant_id, role FROM enterprise_member WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1").get(userId) as any;
    if (!membership) return null;
    workspace = getWorkspaceById(membership.tenant_id);
    role = membership.role === 'tenant_admin' ? 'tenant_admin' : 'member';
  }
  if (!workspace) return null;
  const enabled = enabledModuleKeys(workspace);
  return {
    workspace,
    role,
    isSuperAdmin: role === 'super_admin',
    isTenantAdmin: role === 'super_admin' || role === 'tenant_admin',
    enabledModules: enabled,
    permissions: effectivePermissions(role, enabled, workspace.slug),
  };
}

export function ensureDefaultWorkspace(): void {
  ensureWorkspaceSchema();
  const now = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO enterprise_workspace
     (id, slug, name, logo_url, primary_color, login_title, login_subtitle, background_url,
      support_contact, enabled_modules_json, settings_json, status, created_at, updated_at)
     VALUES (?, ?, ?, NULL, '#14705a', ?, ?, NULL, NULL, '[]', '{}', 'active', ?, ?)`,
  ).run(
    DEFAULT_WORKSPACE_ID,
    DEFAULT_WORKSPACE_SLUG,
    '默认企业空间',
    '登录企业空间',
    '使用企业账号登录，进入当前工作空间',
    now,
    now,
  );
  db.prepare("UPDATE org SET tenant_id = ? WHERE tenant_id IS NULL OR tenant_id = ''").run(DEFAULT_WORKSPACE_ID);
  db.prepare("UPDATE feedback SET tenant_id = ? WHERE tenant_id IS NULL OR tenant_id = ''").run(DEFAULT_WORKSPACE_ID);

  const admin = db.prepare(
    "SELECT id, username FROM user WHERE id = ? OR username = 'yanZhiPower' ORDER BY CASE WHEN username = 'yanZhiPower' THEN 0 ELSE 1 END LIMIT 1",
  ).get(DEFAULT_ADMIN_ID) as { id: string; username: string } | undefined;
  if (admin) {
    db.prepare("UPDATE user SET platform_role = 'super_admin' WHERE id = ?").run(admin.id);
  }

  const users = db.prepare("SELECT id FROM user WHERE id <> 'guest'").all() as Array<{ id: string }>;
  for (const user of users) {
    const existing = db.prepare('SELECT 1 FROM enterprise_member WHERE user_id = ? LIMIT 1').get(user.id);
    if (existing) continue;
    const superAdmin = userIsSuperAdmin(user.id);
    let role: 'tenant_admin' | 'member' = superAdmin ? 'tenant_admin' : 'member';
    if (!superAdmin) {
      const legacyAdmin = db.prepare(
        `SELECT 1 FROM user_role ur JOIN role_permission rp ON rp.role_id = ur.role_id
          WHERE ur.user_id = ? AND rp.permission_id = 'admin' LIMIT 1`,
      ).get(user.id);
      role = legacyAdmin ? 'tenant_admin' : 'member';
    }
    db.prepare(
      `INSERT OR IGNORE INTO enterprise_member (tenant_id, user_id, role, status, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?)`,
    ).run(DEFAULT_WORKSPACE_ID, user.id, role, now, now);
    if (!superAdmin) syncMembershipRole(user.id, role);
  }
  invalidatePermissionCache();
}
