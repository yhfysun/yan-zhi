/**
 * 视觉创作项目 / 方案 / 资产的本地持久化（独立 DDL，模块加载期自初始化）。
 *
 * 关键约束（对齐方案 §5.4 / §12）：
 * - 每个项目绑定一条稳定的 `projectConversationId`，作为 `conversation_file` 外键与
 *   `resolveArtifactDirFor()` 的共同键；切换会话不换项目主会话，产物登记保持连续；
 * - 本表只存项目语义与血缘，不复制文件存储（文件权威仍是 `conversation_file`）；
 * - DDL 独立导出并由本模块 `db.exec`，不依赖服务端统一 initSchema。
 */
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import type { VisualAsset, VisualGenerationCall, VisualPlan, VisualProject } from '@yan-zhi/shared';

export const VISUAL_PROJECT_DDL = `
CREATE TABLE IF NOT EXISTS visual_project (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_conversation_id TEXT NOT NULL,
  name TEXT NOT NULL,
  workspace_dir TEXT,
  brand_kit_project_id TEXT,
  brand_revision INTEGER,
  template_id TEXT,
  template_version INTEGER,
  brief_json TEXT NOT NULL DEFAULT '{}',
  selected_asset_ids_json TEXT NOT NULL DEFAULT '[]',
  current_plan_id TEXT,
  category TEXT NOT NULL DEFAULT 'image',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_visual_project_user ON visual_project(user_id, updated_at);

CREATE TABLE IF NOT EXISTS visual_plan (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES visual_project(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'draft',
  plan_json TEXT NOT NULL,
  calls_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_visual_plan_project ON visual_plan(project_id, created_at);

CREATE TABLE IF NOT EXISTS visual_asset (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES visual_project(id) ON DELETE CASCADE,
  conversation_file_id TEXT,
  kind TEXT NOT NULL,
  role TEXT NOT NULL,
  parent_asset_ids_json TEXT NOT NULL DEFAULT '[]',
  operation TEXT NOT NULL,
  provider TEXT,
  platform_id TEXT,
  model TEXT,
  engine TEXT,
  params_json TEXT NOT NULL DEFAULT '{}',
  prompt TEXT,
  mask_json TEXT,
  status TEXT NOT NULL DEFAULT 'ready',
  file_path TEXT,
  url TEXT,
  name TEXT,
  source_license TEXT,
  source_url TEXT,
  rejection_reason TEXT,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_visual_asset_project ON visual_asset(project_id, created_at);
`;

let schemaReady = false;
export function ensureVisualProjectSchema(): void {
  if (schemaReady) return;
  db.exec(VISUAL_PROJECT_DDL);
  try {
    const planCols = db.prepare(`SELECT name FROM pragma_table_info('visual_plan')`).all() as Array<{ name: string }>;
    if (!planCols.some((c) => c.name === 'calls_json')) {
      db.exec(`ALTER TABLE visual_plan ADD COLUMN calls_json TEXT NOT NULL DEFAULT '[]'`);
    }
    const projectCols = db.prepare(`SELECT name FROM pragma_table_info('visual_project')`).all() as Array<{ name: string }>;
    if (!projectCols.some((c) => c.name === 'current_plan_id')) {
      db.exec(`ALTER TABLE visual_project ADD COLUMN current_plan_id TEXT`);
    }
    if (!projectCols.some((c) => c.name === 'category')) {
      db.exec(`ALTER TABLE visual_project ADD COLUMN category TEXT NOT NULL DEFAULT 'image'`);
    }
    if (!projectCols.some((c) => c.name === 'status')) {
      db.exec(`ALTER TABLE visual_project ADD COLUMN status TEXT NOT NULL DEFAULT 'draft'`);
    }
  } catch { /* 表刚建好时列已存在 */ }
  schemaReady = true;
}
export function __resetVisualProjectSchemaForTest(): void {
  db.exec(VISUAL_PROJECT_DDL);
  schemaReady = true;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface ProjectRow {
  id: string;
  user_id: string;
  project_conversation_id: string;
  name: string;
  workspace_dir: string | null;
  brand_kit_project_id: string | null;
  brand_revision: number | null;
  template_id: string | null;
  template_version: number | null;
  brief_json: string;
  selected_asset_ids_json: string;
  current_plan_id: string | null;
  category: string;
  status: string;
  created_at: number;
  updated_at: number;
}

interface AssetRow {
  id: string;
  project_id: string;
  conversation_file_id: string | null;
  kind: VisualAsset['kind'];
  role: VisualAsset['role'];
  parent_asset_ids_json: string;
  operation: VisualAsset['operation'];
  provider: string | null;
  platform_id: string | null;
  model: string | null;
  engine: string | null;
  params_json: string;
  prompt: string | null;
  mask_json: string | null;
  status: VisualAsset['status'];
  file_path: string | null;
  url: string | null;
  name: string | null;
  source_license: string | null;
  source_url: string | null;
  rejection_reason: string | null;
  error: string | null;
  created_at: number;
}

function toProject(row: ProjectRow): VisualProject {
  return {
    id: row.id,
    userId: row.user_id,
    projectConversationId: row.project_conversation_id,
    name: row.name,
    ...(row.workspace_dir ? { workspaceDir: row.workspace_dir } : {}),
    ...(row.brand_kit_project_id ? { brandKitProjectId: row.brand_kit_project_id } : {}),
    ...(row.brand_revision !== null ? { brandRevision: row.brand_revision } : {}),
    ...(row.template_id ? { templateId: row.template_id } : {}),
    ...(row.template_version !== null ? { templateVersion: row.template_version } : {}),
    brief: parseJson(row.brief_json, { sellingPoints: [] }),
    selectedAssetIds: parseJson<string[]>(row.selected_asset_ids_json, []),
    ...(row.current_plan_id ? { currentPlanId: row.current_plan_id } : {}),
    category: row.category || 'image',
    status: row.status || 'draft',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toAsset(row: AssetRow): VisualAsset {
  return {
    id: row.id,
    projectId: row.project_id,
    ...(row.conversation_file_id ? { conversationFileId: row.conversation_file_id } : {}),
    kind: row.kind,
    role: row.role,
    parentAssetIds: parseJson<string[]>(row.parent_asset_ids_json, []),
    operation: row.operation,
    ...(row.provider ? { provider: row.provider } : {}),
    ...(row.platform_id ? { platformId: row.platform_id } : {}),
    ...(row.model ? { model: row.model } : {}),
    ...(row.engine ? { engine: row.engine } : {}),
    params: parseJson<Record<string, unknown>>(row.params_json, {}),
    ...(row.prompt ? { prompt: row.prompt } : {}),
    ...(row.mask_json ? { mask: parseJson<Record<string, unknown>>(row.mask_json, {}) } : {}),
    status: row.status,
    ...(row.file_path ? { filePath: row.file_path } : {}),
    ...(row.url ? { url: row.url } : {}),
    ...(row.name ? { name: row.name } : {}),
    ...(row.source_license ? { sourceLicense: row.source_license } : {}),
    ...(row.source_url ? { sourceUrl: row.source_url } : {}),
    ...(row.rejection_reason ? { rejectionReason: row.rejection_reason } : {}),
    ...(row.error ? { error: row.error } : {}),
    createdAt: row.created_at,
  };
}

export function createVisualProject(input: {
  userId: string;
  name: string;
  workspaceDir?: string;
  brandKitProjectId?: string;
  brandRevision?: number;
  brief: VisualProject['brief'];
  existingConversationId?: string;
  category?: string;
  status?: string;
}): VisualProject {
  ensureVisualProjectSchema();
  const now = Date.now();
  const id = `vp_${randomUUID().slice(0, 12)}`;
  let conversationId = String(input.existingConversationId || '').trim();
  if (!conversationId) {
    conversationId = `vc_${randomUUID().slice(0, 12)}`;
    db.prepare(
      'INSERT INTO conversation (id, user_id, title, mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(conversationId, input.userId, `视觉创作 · ${input.name}`, 'director', now, now);
  }
  db.prepare(
    `INSERT INTO visual_project (
      id, user_id, project_conversation_id, name, workspace_dir, brand_kit_project_id,
      brand_revision, brief_json, selected_asset_ids_json, current_plan_id,
      category, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, input.userId, conversationId, input.name,
    input.workspaceDir || null, input.brandKitProjectId || null,
    input.brandRevision ?? null, JSON.stringify(input.brief || { sellingPoints: [] }), '[]', null,
    input.category || 'image', input.status || 'draft', now, now,
  );
  return getVisualProject(id, input.userId)!;
}

export function getVisualProject(projectId: string, userId: string): VisualProject | null {
  ensureVisualProjectSchema();
  const row = db.prepare('SELECT * FROM visual_project WHERE id = ? AND user_id = ?').get(projectId, userId) as ProjectRow | undefined;
  return row ? toProject(row) : null;
}

export function listVisualProjects(userId: string): VisualProject[] {
  ensureVisualProjectSchema();
  const rows = db.prepare('SELECT * FROM visual_project WHERE user_id = ? ORDER BY updated_at DESC').all(userId) as ProjectRow[];
  return rows.map(toProject);
}

export function updateVisualProject(
  projectId: string,
  userId: string,
  patch: Partial<Pick<VisualProject,
    'name' | 'brief' | 'templateId' | 'templateVersion' | 'brandKitProjectId' | 'brandRevision' | 'selectedAssetIds' | 'currentPlanId'>>,
): VisualProject | null {
  ensureVisualProjectSchema();
  const current = getVisualProject(projectId, userId);
  if (!current) return null;
  const next: VisualProject = {
    ...current,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.brief !== undefined ? { brief: patch.brief } : {}),
    ...(patch.templateId !== undefined ? { templateId: patch.templateId } : {}),
    ...(patch.templateVersion !== undefined ? { templateVersion: patch.templateVersion } : {}),
    ...(patch.brandKitProjectId !== undefined ? { brandKitProjectId: patch.brandKitProjectId } : {}),
    ...(patch.brandRevision !== undefined ? { brandRevision: patch.brandRevision } : {}),
    ...(patch.selectedAssetIds !== undefined ? { selectedAssetIds: patch.selectedAssetIds } : {}),
    ...(patch.currentPlanId !== undefined ? { currentPlanId: patch.currentPlanId } : {}),
    updatedAt: Date.now(),
  };
  db.prepare(
    `UPDATE visual_project SET name = ?, template_id = ?, template_version = ?, brand_kit_project_id = ?,
      brand_revision = ?, brief_json = ?, selected_asset_ids_json = ?, current_plan_id = ?, updated_at = ?
      WHERE id = ? AND user_id = ?`,
  ).run(
    next.name, next.templateId || null, next.templateVersion ?? null,
    next.brandKitProjectId || null, next.brandRevision ?? null,
    JSON.stringify(next.brief), JSON.stringify(next.selectedAssetIds), next.currentPlanId || null,
    next.updatedAt, projectId, userId,
  );
  return getVisualProject(projectId, userId);
}

export function deleteVisualProject(projectId: string, userId: string): boolean {
  ensureVisualProjectSchema();
  const r = db.prepare('DELETE FROM visual_project WHERE id = ? AND user_id = ?').run(projectId, userId);
  return r.changes > 0;
}

export function saveVisualPlan(
  projectId: string,
  plan: VisualPlan,
  status: 'draft' | 'confirmed' = 'draft',
): VisualPlan {
  ensureVisualProjectSchema();
  const now = Date.now();
  const existing = db.prepare('SELECT id FROM visual_plan WHERE id = ?').get(plan.id) as { id: string } | undefined;
  if (existing) {
    db.prepare('UPDATE visual_plan SET plan_json = ?, status = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(plan), status, now, plan.id);
  } else {
    db.prepare('INSERT INTO visual_plan (id, project_id, status, plan_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(plan.id, projectId, status, JSON.stringify(plan), now, now);
  }
  return plan;
}

export function getVisualPlan(planId: string, projectId: string): VisualPlan | null {
  ensureVisualProjectSchema();
  const row = db.prepare('SELECT plan_json FROM visual_plan WHERE id = ? AND project_id = ?').get(planId, projectId) as { plan_json: string } | undefined;
  return row ? parseJson<VisualPlan>(row.plan_json, null as unknown as VisualPlan) : null;
}

/** 保存编译后的生成调用，保证执行与审计用的是同一份编译结果。 */
export function saveVisualPlanCalls(planId: string, calls: VisualGenerationCall[]): void {
  ensureVisualProjectSchema();
  db.prepare('UPDATE visual_plan SET calls_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(calls || []), Date.now(), planId);
}

export function getVisualPlanCalls(planId: string): VisualGenerationCall[] {
  ensureVisualProjectSchema();
  const row = db.prepare('SELECT calls_json FROM visual_plan WHERE id = ?').get(planId) as { calls_json: string } | undefined;
  return row ? parseJson<VisualGenerationCall[]>(row.calls_json, []) : [];
}

export function getVisualPlanStatus(planId: string): 'draft' | 'confirmed' | null {
  ensureVisualProjectSchema();
  const row = db.prepare('SELECT status FROM visual_plan WHERE id = ?').get(planId) as { status: 'draft' | 'confirmed' } | undefined;
  return row ? row.status : null;
}

export function insertVisualAsset(asset: VisualAsset): VisualAsset {
  ensureVisualProjectSchema();
  db.prepare(
    `INSERT OR REPLACE INTO visual_asset (
      id, project_id, conversation_file_id, kind, role, parent_asset_ids_json, operation,
      provider, platform_id, model, engine, params_json, prompt, mask_json, status,
      file_path, url, name, source_license, source_url, rejection_reason, error, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    asset.id, asset.projectId, asset.conversationFileId || null,
    asset.kind, asset.role, JSON.stringify(asset.parentAssetIds || []), asset.operation,
    asset.provider || null, asset.platformId || null, asset.model || null, asset.engine || null,
    JSON.stringify(asset.params || {}), asset.prompt || null,
    asset.mask ? JSON.stringify(asset.mask) : null, asset.status,
    asset.filePath || null, asset.url || null, asset.name || null,
    asset.sourceLicense || null, asset.sourceUrl || null,
    asset.rejectionReason || null, asset.error || null, asset.createdAt || Date.now(),
  );
  return asset;
}

export function getVisualAsset(assetId: string, projectId: string): VisualAsset | null {
  ensureVisualProjectSchema();
  const row = db.prepare('SELECT * FROM visual_asset WHERE id = ? AND project_id = ?').get(assetId, projectId) as AssetRow | undefined;
  return row ? toAsset(row) : null;
}

export function listVisualAssets(projectId: string): VisualAsset[] {
  ensureVisualProjectSchema();
  const rows = db.prepare('SELECT * FROM visual_asset WHERE project_id = ? ORDER BY created_at ASC').all(projectId) as AssetRow[];
  return rows.map(toAsset);
}

export function setVisualAssetConversationFileId(assetId: string, projectId: string, cfId: string): void {
  ensureVisualProjectSchema();
  db.prepare('UPDATE visual_asset SET conversation_file_id = ? WHERE id = ? AND project_id = ?')
    .run(cfId, assetId, projectId);
}

export function updateVisualAssetStatus(
  assetId: string,
  projectId: string,
  status: VisualAsset['status'],
  reason?: string,
): VisualAsset | null {
  ensureVisualProjectSchema();
  db.prepare('UPDATE visual_asset SET status = ?, rejection_reason = ? WHERE id = ? AND project_id = ?')
    .run(status, status === 'rejected' ? (reason || null) : null, assetId, projectId);
  return getVisualAsset(assetId, projectId);
}
