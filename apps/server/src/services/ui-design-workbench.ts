/**
 * UI 设计工作台项目数据。
 *
 * 与住宅/室内「智造设计」完全分离：这里保存通用 UI 设计项目、灵感素材、
 * 设计令牌、组件清单与 AI 方案，代码修改仍复用开发工作台。
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';

export interface DesignTokenSet {
  colors: string[];
  typography: string[];
  spacing: string[];
  radii: string[];
  shadows: string[];
  motion: string[];
}

export interface UiDesignInspiration {
  id: string;
  projectId: string;
  name: string;
  filePath?: string;
  sourceUrl?: string;
  license?: string;
  tags: string[];
  palette: string[];
  typography: string[];
  layoutNotes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface UiDesignComponent {
  id: string;
  projectId: string;
  name: string;
  sourcePath?: string;
  variants: string[];
  states: string[];
  screenshotPath?: string;
  codeFingerprint?: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface UiDesignProposal {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  previewUrl?: string;
  previewPath?: string;
  inspirationIds: string[];
  componentIds: string[];
  tokenSet: DesignTokenSet;
  status: 'draft' | 'selected' | 'archived';
  createdAt: number;
  updatedAt: number;
}

export type UiDesignViewport = 'desktop' | 'tablet' | 'mobile' | 'custom';

export interface UiDesignViewportCheck {
  id: string;
  projectId: string;
  proposalId?: string;
  viewport: UiDesignViewport;
  width: number;
  height: number;
  screenshotPath?: string;
  status: 'passed' | 'warning' | 'failed';
  issues: string[];
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface UiDesignAuditFinding {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  path?: string;
  line?: number;
}

export interface UiDesignAuditResult {
  projectId: string;
  proposalId?: string;
  status: 'passed' | 'warning' | 'failed';
  componentCount: number;
  reachableComponents: number;
  viewportChecks: number;
  passedViewports: string[];
  staleScreenshots: number;
  findings: UiDesignAuditFinding[];
  generatedAt: number;
}

export interface UiDesignAuditRun {
  id: string;
  projectId: string;
  status: UiDesignAuditResult['status'];
  result: UiDesignAuditResult;
  createdAt: number;
}

export interface UiDesignProject {
  id: string;
  userId: string;
  name: string;
  status: 'draft' | 'in_review' | 'approved' | 'archived';
  workspaceDir: string;
  productBrief: string;
  audience: string;
  constraints: string[];
  tokenSet: DesignTokenSet;
  inspirations: UiDesignInspiration[];
  components: UiDesignComponent[];
  proposals: UiDesignProposal[];
  viewportChecks: UiDesignViewportCheck[];
  latestAudit?: UiDesignAuditRun;
  createdAt: number;
  updatedAt: number;
}

export interface UiDesignProjectInput {
  name?: unknown;
  status?: unknown;
  workspaceDir?: unknown;
  productBrief?: unknown;
  audience?: unknown;
  constraints?: unknown;
  tokenSet?: unknown;
}

export interface UiDesignInspirationInput {
  name?: unknown;
  filePath?: unknown;
  sourceUrl?: unknown;
  license?: unknown;
  tags?: unknown;
  palette?: unknown;
  typography?: unknown;
  layoutNotes?: unknown;
}

export interface UiDesignComponentInput {
  name?: unknown;
  sourcePath?: unknown;
  variants?: unknown;
  states?: unknown;
  screenshotPath?: unknown;
  codeFingerprint?: unknown;
  notes?: unknown;
}

export interface UiDesignProposalInput {
  title?: unknown;
  summary?: unknown;
  previewUrl?: unknown;
  previewPath?: unknown;
  inspirationIds?: unknown;
  componentIds?: unknown;
  tokenSet?: unknown;
  status?: unknown;
}

export interface UiDesignViewportCheckInput {
  proposalId?: unknown;
  viewport?: unknown;
  width?: unknown;
  height?: unknown;
  screenshotPath?: unknown;
  status?: unknown;
  issues?: unknown;
  notes?: unknown;
}

let schemaReady = false;

function text(value: unknown, max = 2000): string {
  return String(value ?? '').trim().slice(0, max);
}

function list(value: unknown, limit = 60): string[] {
  const source = Array.isArray(value) ? value : String(value ?? '').split(/\r?\n|[,，]/);
  return [...new Set(source.map((item) => text(item, 300)).filter(Boolean))].slice(0, limit);
}

function normalizeWorkspace(value: unknown): string {
  return text(value, 1500).replace(/\\/g, '/').replace(/\/+$/, '');
}

function normalizeProjectStatus(value: unknown): UiDesignProject['status'] {
  return ['draft', 'in_review', 'approved', 'archived'].includes(String(value))
    ? String(value) as UiDesignProject['status']
    : 'draft';
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}

function id(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 18)}`;
}

export function emptyTokenSet(): DesignTokenSet {
  return { colors: [], typography: [], spacing: [], radii: [], shadows: [], motion: [] };
}

export function normalizeTokenSet(value: unknown): DesignTokenSet {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    colors: list(raw.colors),
    typography: list(raw.typography),
    spacing: list(raw.spacing),
    radii: list(raw.radii),
    shadows: list(raw.shadows),
    motion: list(raw.motion),
  };
}

function normalizeProjectInput(input: UiDesignProjectInput): {
  name: string;
  status: UiDesignProject['status'];
  workspaceDir: string;
  productBrief: string;
  audience: string;
  constraints: string[];
  tokenSet: DesignTokenSet;
} {
  return {
    name: text(input.name, 160) || '未命名 UI 设计项目',
    status: normalizeProjectStatus(input.status),
    workspaceDir: normalizeWorkspace(input.workspaceDir),
    productBrief: text(input.productBrief, 5000),
    audience: text(input.audience, 2000),
    constraints: list(input.constraints),
    tokenSet: normalizeTokenSet(input.tokenSet),
  };
}

export function ensureUiDesignSchema(): void {
  if (schemaReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS ui_design_project (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      workspace_dir TEXT NOT NULL DEFAULT '',
      product_brief TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT '',
      constraints_json TEXT NOT NULL DEFAULT '[]',
      token_set_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ui_design_project_user
      ON ui_design_project(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ui_design_project_workspace
      ON ui_design_project(user_id, workspace_dir);

    CREATE TABLE IF NOT EXISTS ui_design_inspiration (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES ui_design_project(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      file_path TEXT,
      source_url TEXT,
      license TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      palette_json TEXT NOT NULL DEFAULT '[]',
      typography_json TEXT NOT NULL DEFAULT '[]',
      layout_notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ui_design_inspiration_project
      ON ui_design_inspiration(project_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS ui_design_component (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES ui_design_project(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      source_path TEXT,
      variants_json TEXT NOT NULL DEFAULT '[]',
      states_json TEXT NOT NULL DEFAULT '[]',
      screenshot_path TEXT,
      code_fingerprint TEXT,
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ui_design_component_project
      ON ui_design_component(project_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS ui_design_proposal (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES ui_design_project(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      preview_url TEXT,
      preview_path TEXT,
      inspiration_ids_json TEXT NOT NULL DEFAULT '[]',
      component_ids_json TEXT NOT NULL DEFAULT '[]',
      token_set_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'draft',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ui_design_proposal_project
      ON ui_design_proposal(project_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS ui_design_viewport_check (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES ui_design_project(id) ON DELETE CASCADE,
      proposal_id TEXT,
      viewport TEXT NOT NULL DEFAULT 'desktop',
      width INTEGER NOT NULL DEFAULT 1440,
      height INTEGER NOT NULL DEFAULT 900,
      screenshot_path TEXT,
      status TEXT NOT NULL DEFAULT 'warning',
      issues_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ui_design_viewport_project
      ON ui_design_viewport_check(project_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS ui_design_audit_run (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES ui_design_project(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ui_design_audit_project
      ON ui_design_audit_run(project_id, created_at DESC);
  `);
  try { db.exec("ALTER TABLE ui_design_project ADD COLUMN status TEXT NOT NULL DEFAULT 'draft'"); } catch { /* 列已存在 */ }
  try { db.exec('ALTER TABLE ui_design_component ADD COLUMN code_fingerprint TEXT'); } catch { /* 列已存在 */ }
  try { db.exec("ALTER TABLE ui_design_proposal ADD COLUMN component_ids_json TEXT NOT NULL DEFAULT '[]'"); } catch { /* 列已存在 */ }
  schemaReady = true;
}

function mapInspiration(row: any): UiDesignInspiration {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    name: String(row.name || ''),
    ...(row.file_path ? { filePath: String(row.file_path) } : {}),
    ...(row.source_url ? { sourceUrl: String(row.source_url) } : {}),
    ...(row.license ? { license: String(row.license) } : {}),
    tags: parseJson<string[]>(row.tags_json, []),
    palette: parseJson<string[]>(row.palette_json, []),
    typography: parseJson<string[]>(row.typography_json, []),
    ...(row.layout_notes ? { layoutNotes: String(row.layout_notes) } : {}),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function mapComponent(row: any): UiDesignComponent {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    name: String(row.name || ''),
    ...(row.source_path ? { sourcePath: String(row.source_path) } : {}),
    variants: parseJson<string[]>(row.variants_json, []),
    states: parseJson<string[]>(row.states_json, []),
    ...(row.screenshot_path ? { screenshotPath: String(row.screenshot_path) } : {}),
    ...(row.code_fingerprint ? { codeFingerprint: String(row.code_fingerprint) } : {}),
    ...(row.notes ? { notes: String(row.notes) } : {}),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function mapProposal(row: any): UiDesignProposal {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    title: String(row.title || ''),
    summary: String(row.summary || ''),
    ...(row.preview_url ? { previewUrl: String(row.preview_url) } : {}),
    ...(row.preview_path ? { previewPath: String(row.preview_path) } : {}),
    inspirationIds: parseJson<string[]>(row.inspiration_ids_json, []),
    componentIds: parseJson<string[]>(row.component_ids_json, []),
    tokenSet: normalizeTokenSet(parseJson<Record<string, unknown>>(row.token_set_json, {})),
    status: ['draft', 'selected', 'archived'].includes(String(row.status))
      ? String(row.status) as UiDesignProposal['status']
      : 'draft',
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function normalizeViewport(value: unknown): UiDesignViewport {
  return ['desktop', 'tablet', 'mobile', 'custom'].includes(String(value))
    ? String(value) as UiDesignViewport
    : 'desktop';
}

function normalizeCheckStatus(value: unknown): UiDesignViewportCheck['status'] {
  return ['passed', 'warning', 'failed'].includes(String(value))
    ? String(value) as UiDesignViewportCheck['status']
    : 'warning';
}

function mapViewportCheck(row: any): UiDesignViewportCheck {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ...(row.proposal_id ? { proposalId: String(row.proposal_id) } : {}),
    viewport: normalizeViewport(row.viewport),
    width: Math.max(1, Number(row.width) || 1440),
    height: Math.max(1, Number(row.height) || 900),
    ...(row.screenshot_path ? { screenshotPath: String(row.screenshot_path) } : {}),
    status: normalizeCheckStatus(row.status),
    issues: parseJson<string[]>(row.issues_json, []),
    ...(row.notes ? { notes: String(row.notes) } : {}),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function mapAuditRun(row: any): UiDesignAuditRun {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    status: ['passed', 'warning', 'failed'].includes(String(row.status))
      ? String(row.status) as UiDesignAuditRun['status']
      : 'warning',
    result: parseJson<UiDesignAuditResult>(row.result_json, {
      projectId: String(row.project_id),
      status: 'warning',
      componentCount: 0,
      reachableComponents: 0,
      viewportChecks: 0,
      passedViewports: [],
      staleScreenshots: 0,
      findings: [],
      generatedAt: Number(row.created_at) || 0,
    }),
    createdAt: Number(row.created_at) || 0,
  };
}

function mapProject(row: any): UiDesignProject {
  ensureUiDesignSchema();
  const inspirations = db.prepare(
    'SELECT * FROM ui_design_inspiration WHERE project_id = ? ORDER BY updated_at DESC',
  ).all(row.id) as any[];
  const components = db.prepare(
    'SELECT * FROM ui_design_component WHERE project_id = ? ORDER BY updated_at DESC',
  ).all(row.id) as any[];
  const proposals = db.prepare(
    'SELECT * FROM ui_design_proposal WHERE project_id = ? ORDER BY updated_at DESC',
  ).all(row.id) as any[];
  const viewportChecks = db.prepare(
    'SELECT * FROM ui_design_viewport_check WHERE project_id = ? ORDER BY updated_at DESC LIMIT 100',
  ).all(row.id) as any[];
  const latestAuditRow = db.prepare(
    'SELECT * FROM ui_design_audit_run WHERE project_id = ? ORDER BY created_at DESC LIMIT 1',
  ).get(row.id) as any;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name || ''),
    status: normalizeProjectStatus(row.status),
    workspaceDir: String(row.workspace_dir || ''),
    productBrief: String(row.product_brief || ''),
    audience: String(row.audience || ''),
    constraints: parseJson<string[]>(row.constraints_json, []),
    tokenSet: normalizeTokenSet(parseJson<Record<string, unknown>>(row.token_set_json, {})),
    inspirations: inspirations.map(mapInspiration),
    components: components.map(mapComponent),
    proposals: proposals.map(mapProposal),
    viewportChecks: viewportChecks.map(mapViewportCheck),
    ...(latestAuditRow ? { latestAudit: mapAuditRun(latestAuditRow) } : {}),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function getProjectRow(userId: string, projectId: string): any | null {
  ensureUiDesignSchema();
  return db.prepare('SELECT * FROM ui_design_project WHERE id = ? AND user_id = ?')
    .get(projectId, userId) || null;
}

function requireProject(userId: string, projectId: string): UiDesignProject {
  const row = getProjectRow(userId, projectId);
  if (!row) throw new Error('UI 设计项目不存在');
  return mapProject(row);
}

export function listUiDesignProjects(userId: string): UiDesignProject[] {
  ensureUiDesignSchema();
  return (db.prepare(
    'SELECT * FROM ui_design_project WHERE user_id = ? ORDER BY updated_at DESC',
  ).all(userId) as any[]).map(mapProject);
}

export function getUiDesignProject(userId: string, projectId: string): UiDesignProject | null {
  const row = getProjectRow(userId, projectId);
  return row ? mapProject(row) : null;
}

export function getUiDesignProjectByWorkspace(userId: string, workspaceDir: string): UiDesignProject | null {
  ensureUiDesignSchema();
  const workspace = normalizeWorkspace(workspaceDir);
  if (!workspace) return null;
  const row = db.prepare(
    'SELECT * FROM ui_design_project WHERE user_id = ? AND workspace_dir = ? ORDER BY updated_at DESC LIMIT 1',
  ).get(userId, workspace);
  return row ? mapProject(row) : null;
}

export function saveUiDesignProject(
  userId: string,
  input: UiDesignProjectInput,
  projectId?: string,
): UiDesignProject {
  ensureUiDesignSchema();
  const normalized = normalizeProjectInput(input);
  const now = Date.now();
  if (projectId) {
    const existing = getProjectRow(userId, projectId);
    if (!existing) throw new Error('UI 设计项目不存在');
    const status = input.status === undefined ? normalizeProjectStatus(existing.status) : normalized.status;
    db.prepare(
      `UPDATE ui_design_project SET
         name = ?, status = ?, workspace_dir = ?, product_brief = ?, audience = ?,
         constraints_json = ?, token_set_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(
      normalized.name, status, normalized.workspaceDir, normalized.productBrief, normalized.audience,
      JSON.stringify(normalized.constraints), JSON.stringify(normalized.tokenSet), now,
      projectId, userId,
    );
    return requireProject(userId, projectId);
  }
  const nextId = id('uidp');
  db.prepare(
    `INSERT INTO ui_design_project
      (id, user_id, name, status, workspace_dir, product_brief, audience, constraints_json, token_set_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    nextId, userId, normalized.name, normalized.status, normalized.workspaceDir, normalized.productBrief, normalized.audience,
    JSON.stringify(normalized.constraints), JSON.stringify(normalized.tokenSet), now, now,
  );
  return requireProject(userId, nextId);
}

export function deleteUiDesignProject(userId: string, projectId: string): boolean {
  ensureUiDesignSchema();
  const result = db.prepare('DELETE FROM ui_design_project WHERE id = ? AND user_id = ?').run(projectId, userId);
  return result.changes > 0;
}

function touchProject(projectId: string): void {
  db.prepare('UPDATE ui_design_project SET updated_at = ? WHERE id = ?').run(Date.now(), projectId);
}

export function addUiDesignInspiration(
  userId: string,
  projectId: string,
  input: UiDesignInspirationInput,
): UiDesignProject {
  const project = requireProject(userId, projectId);
  const filePath = text(input.filePath, 1000);
  const sourceUrl = text(input.sourceUrl, 1000);
  const name = text(input.name, 200) || filePath.split(/[\\/]/).pop() || sourceUrl || '';
  if (!name || (!filePath && !sourceUrl)) throw new Error('灵感素材需要名称，并至少提供本地路径或来源链接');
  const now = Date.now();
  db.prepare(
    `INSERT INTO ui_design_inspiration
      (id, project_id, name, file_path, source_url, license, tags_json, palette_json, typography_json,
       layout_notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id('uidi'), project.id, name, filePath || null, sourceUrl || null,
    text(input.license, 500) || null,
    JSON.stringify(list(input.tags)),
    JSON.stringify(list(input.palette)),
    JSON.stringify(list(input.typography)),
    text(input.layoutNotes, 3000) || null,
    now, now,
  );
  touchProject(project.id);
  return requireProject(userId, projectId);
}

export function removeUiDesignInspiration(userId: string, projectId: string, itemId: string): UiDesignProject {
  const project = requireProject(userId, projectId);
  const result = db.prepare('DELETE FROM ui_design_inspiration WHERE id = ? AND project_id = ?').run(itemId, project.id);
  if (result.changes > 0) touchProject(project.id);
  return requireProject(userId, projectId);
}

export function addUiDesignComponent(
  userId: string,
  projectId: string,
  input: UiDesignComponentInput,
): UiDesignProject {
  const project = requireProject(userId, projectId);
  const name = text(input.name, 200);
  if (!name) throw new Error('组件名称必填');
  const sourcePath = text(input.sourcePath, 1000);
  const sourceFile = resolveInsideWorkspace(project.workspaceDir, sourcePath);
  let codeFingerprint = text(input.codeFingerprint, 160);
  if (!codeFingerprint && sourceFile && existsSync(sourceFile)) {
    try {
      codeFingerprint = `sha256:${createHash('sha256').update(readFileSync(sourceFile)).digest('hex').slice(0, 32)}`;
    } catch {
      codeFingerprint = '';
    }
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO ui_design_component
      (id, project_id, name, source_path, variants_json, states_json, screenshot_path,
       code_fingerprint, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id('uidc'), project.id, name,
    sourcePath || null,
    JSON.stringify(list(input.variants)),
    JSON.stringify(list(input.states)),
    text(input.screenshotPath, 1000) || null,
    codeFingerprint || null,
    text(input.notes, 2000) || null,
    now, now,
  );
  touchProject(project.id);
  return requireProject(userId, projectId);
}

export function removeUiDesignComponent(userId: string, projectId: string, componentId: string): UiDesignProject {
  const project = requireProject(userId, projectId);
  const result = db.prepare('DELETE FROM ui_design_component WHERE id = ? AND project_id = ?').run(componentId, project.id);
  if (result.changes > 0) touchProject(project.id);
  return requireProject(userId, projectId);
}

export function addUiDesignProposal(
  userId: string,
  projectId: string,
  input: UiDesignProposalInput,
): UiDesignProject {
  const project = requireProject(userId, projectId);
  const title = text(input.title, 240);
  if (!title) throw new Error('方案标题必填');
  const inspirationIds = list(input.inspirationIds, 100)
    .filter((item) => project.inspirations.some((inspiration) => inspiration.id === item));
  const componentIds = list(input.componentIds, 100)
    .filter((item) => project.components.some((component) => component.id === item));
  const now = Date.now();
  db.prepare(
    `INSERT INTO ui_design_proposal
      (id, project_id, title, summary, preview_url, preview_path, inspiration_ids_json,
       component_ids_json, token_set_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
  ).run(
    id('uidpr'), project.id, title, text(input.summary, 5000),
    text(input.previewUrl, 1500) || null,
    text(input.previewPath, 1500) || null,
    JSON.stringify(inspirationIds),
    JSON.stringify(componentIds),
    JSON.stringify(normalizeTokenSet(input.tokenSet || project.tokenSet)),
    now, now,
  );
  touchProject(project.id);
  return requireProject(userId, projectId);
}

export function selectUiDesignProposal(userId: string, projectId: string, proposalId: string): UiDesignProject {
  const project = requireProject(userId, projectId);
  if (!project.proposals.some((item) => item.id === proposalId)) throw new Error('设计方案不存在');
  const now = Date.now();
  db.transaction(() => {
    db.prepare("UPDATE ui_design_proposal SET status = 'archived', updated_at = ? WHERE project_id = ? AND status = 'selected'")
      .run(now, project.id);
    db.prepare("UPDATE ui_design_proposal SET status = 'selected', updated_at = ? WHERE id = ? AND project_id = ?")
      .run(now, proposalId, project.id);
    touchProject(project.id);
  })();
  return requireProject(userId, projectId);
}

export function removeUiDesignProposal(userId: string, projectId: string, proposalId: string): UiDesignProject {
  const project = requireProject(userId, projectId);
  const result = db.prepare('DELETE FROM ui_design_proposal WHERE id = ? AND project_id = ?').run(proposalId, project.id);
  if (result.changes > 0) touchProject(project.id);
  return requireProject(userId, projectId);
}

export function addUiDesignViewportCheck(
  userId: string,
  projectId: string,
  input: UiDesignViewportCheckInput,
): UiDesignProject {
  const project = requireProject(userId, projectId);
  const proposalId = text(input.proposalId, 200);
  if (proposalId && !project.proposals.some((item) => item.id === proposalId)) {
    throw new Error('关联的设计方案不存在');
  }
  const viewport = normalizeViewport(input.viewport);
  const defaultSize = viewport === 'mobile'
    ? { width: 390, height: 844 }
    : viewport === 'tablet'
      ? { width: 768, height: 1024 }
      : { width: 1440, height: 900 };
  const width = Math.max(1, Math.min(10000, Math.floor(Number(input.width) || defaultSize.width)));
  const height = Math.max(1, Math.min(10000, Math.floor(Number(input.height) || defaultSize.height)));
  const status = normalizeCheckStatus(input.status);
  const issues = list(input.issues, 100);
  const screenshotPath = text(input.screenshotPath, 1500);
  const now = Date.now();
  db.prepare(
    `INSERT INTO ui_design_viewport_check
      (id, project_id, proposal_id, viewport, width, height, screenshot_path,
       status, issues_json, notes, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id('uidv'),
    project.id,
    proposalId || null,
    viewport,
    width,
    height,
    screenshotPath || null,
    status,
    JSON.stringify(issues),
    text(input.notes, 2000) || null,
    now,
    now,
  );
  touchProject(project.id);
  return requireProject(userId, projectId);
}

export function removeUiDesignViewportCheck(
  userId: string,
  projectId: string,
  checkId: string,
): UiDesignProject {
  const project = requireProject(userId, projectId);
  const result = db.prepare(
    'DELETE FROM ui_design_viewport_check WHERE id = ? AND project_id = ?',
  ).run(checkId, project.id);
  if (result.changes > 0) touchProject(project.id);
  return requireProject(userId, projectId);
}

function resolveInsideWorkspace(workspaceDir: string, inputPath: string): string | null {
  if (!workspaceDir || !inputPath) return null;
  const root = path.resolve(workspaceDir);
  const candidate = path.isAbsolute(inputPath) ? path.resolve(inputPath) : path.resolve(root, inputPath);
  const relative = path.relative(root, candidate);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return candidate;
}

/**
 * UI 设计一致性审计：只读工作目录，检查组件源码可达、源码与截图新鲜度、
 * 组件内散落 HEX，以及桌面/移动端验收覆盖。结果落库但不修改源码。
 */
export function auditUiDesignProject(
  userId: string,
  projectId: string,
): UiDesignAuditRun {
  const project = requireProject(userId, projectId);
  const selected = project.proposals.find((item) => item.status === 'selected');
  const findings: UiDesignAuditFinding[] = [];
  let reachableComponents = 0;
  let staleScreenshots = 0;

  if (!project.workspaceDir) {
    findings.push({
      code: 'workspace-missing',
      severity: 'warning',
      message: '项目尚未绑定代码工作目录，无法核对组件源码与截图新鲜度。',
    });
  }
  for (const component of project.components) {
    if (!component.sourcePath) {
      findings.push({
        code: 'component-source-missing',
        severity: 'warning',
        message: `组件「${component.name}」未绑定源码路径。`,
      });
      continue;
    }
    const sourceFile = resolveInsideWorkspace(project.workspaceDir, component.sourcePath);
    if (!sourceFile) {
      findings.push({
        code: 'component-source-outside-workspace',
        severity: 'warning',
        message: `组件「${component.name}」的源码路径不在当前工作目录内。`,
        path: component.sourcePath,
      });
      continue;
    }
    if (!existsSync(sourceFile)) {
      findings.push({
        code: 'component-source-not-found',
        severity: 'error',
        message: `组件「${component.name}」的源码文件不存在。`,
        path: component.sourcePath,
      });
      continue;
    }
    reachableComponents += 1;
    let sourceMtime = 0;
    try {
      sourceMtime = statSync(sourceFile).mtimeMs;
      const content = readFileSync(sourceFile, 'utf8');
      const currentFingerprint = `sha256:${createHash('sha256').update(content).digest('hex').slice(0, 32)}`;
      if (component.codeFingerprint && component.codeFingerprint !== currentFingerprint) {
        findings.push({
          code: 'component-source-changed',
          severity: 'warning',
          message: `组件「${component.name}」源码指纹与登记时不同，需要复核设计规格与截图。`,
          path: component.sourcePath,
        });
      }
      const lines = content.split(/\r?\n/);
      const hexLines = lines
        .map((line, index) => ({ line, index: index + 1 }))
        .filter((item) => /#[0-9a-f]{3,8}\b/i.test(item.line) && !/^\s*\/\//.test(item.line))
        .slice(0, 20);
      for (const hit of hexLines) {
        findings.push({
          code: 'hardcoded-color',
          severity: 'warning',
          message: `组件「${component.name}」疑似直接写死颜色，应优先映射项目语义令牌。`,
          path: component.sourcePath,
          line: hit.index,
        });
      }
    } catch {
      findings.push({
        code: 'component-source-unreadable',
        severity: 'warning',
        message: `组件「${component.name}」的源码无法读取。`,
        path: component.sourcePath,
      });
    }
    if (!component.screenshotPath) {
      findings.push({
        code: 'component-screenshot-missing',
        severity: 'warning',
        message: `组件「${component.name}」尚未登记验收截图。`,
        path: component.sourcePath,
      });
      continue;
    }
    const screenshot = resolveInsideWorkspace(project.workspaceDir, component.screenshotPath);
    if (!screenshot || !existsSync(screenshot)) {
      findings.push({
        code: 'component-screenshot-not-found',
        severity: 'warning',
        message: `组件「${component.name}」的截图文件不存在或不在工作目录内。`,
        path: component.screenshotPath,
      });
      continue;
    }
    try {
      if (sourceMtime > statSync(screenshot).mtimeMs) {
        staleScreenshots += 1;
        findings.push({
          code: 'component-screenshot-stale',
          severity: 'warning',
          message: `组件「${component.name}」源码已更新，但截图仍旧。`,
          path: component.screenshotPath,
        });
      }
    } catch {
      findings.push({
        code: 'component-screenshot-unreadable',
        severity: 'warning',
        message: `组件「${component.name}」的截图无法读取。`,
        path: component.screenshotPath,
      });
    }
  }

  const checks = project.viewportChecks.filter((item) =>
    !selected || !item.proposalId || item.proposalId === selected.id);
  const passedViewports = [...new Set(
    checks.filter((item) => item.status === 'passed').map((item) => item.viewport),
  )];
  if (!selected) {
    findings.push({
      code: 'proposal-not-selected',
      severity: 'warning',
      message: '尚未选择当前设计方案，无法绑定最终验收结论。',
    });
  }
  for (const required of ['desktop', 'mobile'] as const) {
    if (!passedViewports.includes(required)) {
      findings.push({
        code: `viewport-${required}-missing`,
        severity: 'warning',
        message: `缺少${required === 'desktop' ? '桌面' : '移动端'}通过记录。`,
      });
    }
  }
  for (const check of checks.filter((item) => item.status === 'failed')) {
    findings.push({
      code: `viewport-${check.viewport}-failed`,
      severity: 'error',
      message: `视口 ${check.viewport}（${check.width}×${check.height}）验收失败：${check.issues.join('；') || '未填写原因'}`,
      ...(check.screenshotPath ? { path: check.screenshotPath } : {}),
    });
  }

  const status: UiDesignAuditResult['status'] = findings.some((item) => item.severity === 'error')
    ? 'failed'
    : findings.some((item) => item.severity === 'warning')
      ? 'warning'
      : 'passed';
  const result: UiDesignAuditResult = {
    projectId: project.id,
    ...(selected ? { proposalId: selected.id } : {}),
    status,
    componentCount: project.components.length,
    reachableComponents,
    viewportChecks: checks.length,
    passedViewports,
    staleScreenshots,
    findings,
    generatedAt: Date.now(),
  };
  const auditId = id('uida');
  db.prepare(
    `INSERT INTO ui_design_audit_run (id, project_id, status, result_json, created_at)
     VALUES (?,?,?,?,?)`,
  ).run(auditId, project.id, status, JSON.stringify(result), result.generatedAt);
  touchProject(project.id);
  return mapAuditRun(db.prepare('SELECT * FROM ui_design_audit_run WHERE id = ?').get(auditId));
}

export function buildUiDesignPrompt(project: UiDesignProject | null): string {
  if (!project) return '';
  const selected = project.proposals.find((item) => item.status === 'selected');
  const lines = [
    `## 当前 UI 设计项目：${project.name}`,
    project.workspaceDir ? `- 代码工作目录：${project.workspaceDir}` : '- 代码工作目录：未绑定',
    ...(project.productBrief ? [`- 产品说明：${project.productBrief}`] : []),
    ...(project.audience ? [`- 目标用户：${project.audience}`] : []),
    ...(project.constraints.length ? [`- 约束：${project.constraints.join('；')}`] : []),
    ...(project.inspirations.length
      ? [`- 灵感素材 ${project.inspirations.length} 项；使用前核对来源与许可，禁止照搬原设计。`]
      : []),
    ...(project.components.length
      ? [`- 组件清单：${project.components.slice(0, 20).map((item) => item.name).join('、')}`]
      : []),
    ...(project.viewportChecks.length
      ? [`- 视口验收：${project.viewportChecks.slice(0, 8).map((item) =>
        `${item.viewport} ${item.width}×${item.height} ${item.status}`).join('；')}`]
      : []),
    ...(project.latestAudit
      ? [`- 最近设计审计：${project.latestAudit.status}，${project.latestAudit.result.findings.length} 条问题`
        + `，过期截图 ${project.latestAudit.result.staleScreenshots} 张`]
      : []),
    ...(selected
      ? [`- 当前选中方案：${selected.title}${selected.summary ? `；${selected.summary}` : ''}`]
      : []),
    '工作纪律：先读项目现有 tokens、组件和页面模式；优先复用；设计令牌使用语义角色而非散落 HEX；桌面/窄屏与亮暗态都要实际检查。',
  ];
  return lines.join('\n');
}

export function buildUiDesignPromptForWorkspace(userId: string, workspaceDir: string): string {
  return buildUiDesignPrompt(getUiDesignProjectByWorkspace(userId, workspaceDir));
}

export function __resetUiDesignSchemaForTest(): void {
  schemaReady = false;
}
