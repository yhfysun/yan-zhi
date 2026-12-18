// 游戏工作室项目存储 DAO（tasks/game-studio-self-developed/plan.md Task 1.1/1.3）
//
// 职责边界：
//   - 本模块只管 SQLite 元数据（工程/版本/证据/素材/模板/构建/发布）。
//   - 工程文件树由 GameWorkspaceStore（Task 1.2）管理，路径 `<dataDir>/game-studio/projects/<id>/`；
//     删除工程时由上层组合两者：先删文件树再删行（本模块 `deleteProject` 只删行）。
//   - 领域类型与 normalize 契约在 @yan-zhi/shared 的 game 模块，本模块是它的持久化一侧。
//
// 错误约定（plan.md §3.3）：统一抛 GameStoreError，code 供路由映射
//   409 VERSION_CONFLICT / 409 DUPLICATE_REQUEST / 404 NOT_FOUND / 400 INVALID_INPUT / 403 FORBIDDEN_PROVENANCE。
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import {
  normalizeGameManifest,
  normalizeGameEvidence,
  normalizeGameEntryPath,
  isGameRuntimeCompatibleWithEngine,
  validateGameTemplateProvenance,
  type GameProjectManifest,
  type GameProjectRevision,
  type GameEvidence,
  type GameEvidenceKind,
  type GameEvidenceDiagnostic,
  type GameEvidenceStatus,
  type GameAssetRecord,
  type GameAssetProvenance,
  type GameBuildRecord,
  type GamePublicationRecord,
  type GamePublicationTarget,
  type GamePublicationStatus,
  type GameTemplateRecord,
  type GameTemplateProvenance,
  type GameProjectStatus,
  type GameProjectTarget,
  type GameReleaseAction,
  type GameReleaseOperation,
  type GameReleaseOperationStatus,
} from '@yan-zhi/shared';
import { isValidKnowledgeGameRef } from '@yan-zhi/shared/learning/knowledge-game';

export class GameStoreError extends Error {
  code: string;
  retryable: boolean;
  details?: Record<string, unknown>;

  constructor(code: string, message: string, opts: { retryable?: boolean; details?: Record<string, unknown> } = {}) {
    super(message);
    this.name = 'GameStoreError';
    this.code = code;
    this.retryable = opts.retryable ?? false;
    this.details = opts.details;
  }
}

interface GameProjectRow {
  id: string;
  user_id: string;
  title: string;
  runtime: string;
  engine: string | null;
  targets_json: string | null;
  orientation: string;
  entry: string;
  status: string;
  template_id: string | null;
  provenance_json: string | null;
  external_path: string | null;
  game_ref: string | null;
  current_revision: number;
  created_at: number;
  updated_at: number;
}

function rowToManifest(row: GameProjectRow): GameProjectManifest & { userId: string; templateId: string | null; provenance: GameTemplateProvenance | null; externalPath: string | null; gameRef: string | null } {
  let targets: unknown = undefined;
  try {
    targets = row.targets_json ? JSON.parse(row.targets_json) : undefined;
  } catch {
    targets = undefined;
  }
  const manifest = normalizeGameManifest({
    id: row.id,
    title: row.title,
    runtime: row.runtime as GameProjectManifest['runtime'],
    engine: (row.engine || undefined) as GameProjectManifest['engine'] | undefined,
    targets: targets as GameProjectTarget[] | undefined,
    orientation: row.orientation as GameProjectManifest['orientation'],
    entry: row.entry,
    status: row.status as GameProjectStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    currentRevision: row.current_revision,
  });
  let provenance: GameTemplateProvenance | null = null;
  try {
    provenance = row.provenance_json ? (JSON.parse(row.provenance_json) as GameTemplateProvenance) : null;
  } catch {
    provenance = null;
  }
  return { ...manifest, userId: row.user_id, templateId: row.template_id, provenance, externalPath: row.external_path ?? null, gameRef: row.game_ref ?? null };
}

const SELECT_PROJECT = `SELECT id, user_id, title, runtime, engine, targets_json, orientation, entry, status, template_id, provenance_json,
  external_path, game_ref, current_revision, created_at, updated_at FROM game_project`;

function getProjectRow(projectId: string): GameProjectRow | undefined {
  return db.prepare(`${SELECT_PROJECT} WHERE id = ?`).get(projectId) as GameProjectRow | undefined;
}

// ===== 工程 CRUD =====

export interface CreateGameProjectInput {
  title: string;
  runtime: GameProjectManifest['runtime'];
  engine?: GameProjectManifest['engine'];
  targets?: GameProjectTarget[];
  orientation?: GameProjectManifest['orientation'];
  entry?: string;
  templateId?: string | null;
  provenance?: GameTemplateProvenance | null;
  /** 外部引擎工程的受控目录（Unity/Unreal 项目路径，Task 9.1） */
  externalPath?: string | null;
  /** 知识游戏稳定绑定（stable-ID 约定）：格式 [a-z0-9][a-z0-9._-]* ≤64，全局唯一，重复绑定 409。 */
  gameRef?: string | null;
  userId?: string;
}

export function createGameProject(input: CreateGameProjectInput): GameProjectManifest {
  const title = String(input.title || '').trim();
  if (!title) throw new GameStoreError('INVALID_INPUT', '工程标题不能为空');
  const id = `gp_${randomUUID().replace(/-/g, '')}`;
  const now = Date.now();
  const runtime = input.runtime || 'canvas2d';
  const orientation = input.orientation || 'landscape';
  const entry = normalizeGameEntryPath(input.entry);
  const manifest = normalizeGameManifest({
    id,
    title,
    runtime,
    engine: input.engine,
    targets: input.targets,
    orientation,
    entry,
    status: 'draft',
    currentRevision: 0,
    createdAt: now,
    updatedAt: now,
  });
  if (input.engine && !isGameRuntimeCompatibleWithEngine(runtime, manifest.engine)) {
    throw new GameStoreError('INVALID_INPUT', `引擎 ${input.engine} 与旧运行器 ${runtime} 不匹配`);
  }
  if (input.templateId && !getGameTemplate(input.templateId)) {
    throw new GameStoreError('NOT_FOUND', `模板不存在：${input.templateId}`);
  }
  const gameRef = input.gameRef == null ? null : String(input.gameRef).trim() || null;
  if (gameRef) {
    if (!isValidKnowledgeGameRef(gameRef)) {
      throw new GameStoreError('INVALID_INPUT', 'gameRef 非法：需匹配 [a-z0-9][a-z0-9._-]* 且长度 ≤64');
    }
    const clash = db.prepare('SELECT id FROM game_project WHERE game_ref = ? LIMIT 1').get(gameRef) as { id?: string } | undefined;
    if (clash?.id) {
      throw new GameStoreError('DUPLICATE_GAME_REF', `gameRef 已被其它工程绑定：${gameRef}`, {
        details: { gameRef, projectId: clash.id },
      });
    }
  }
  try {
    db.prepare(
      `INSERT INTO game_project (id, user_id, title, runtime, engine, targets_json, orientation, entry, status, template_id, provenance_json, external_path, game_ref,
         current_revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, 0, ?, ?)`,
    ).run(
      id,
      String(input.userId || 'guest'),
      title,
      manifest.runtime,
      manifest.engine,
      JSON.stringify(manifest.targets),
      manifest.orientation,
      manifest.entry,
      input.templateId ?? null,
      input.provenance ? JSON.stringify(input.provenance) : null,
      input.externalPath ?? null,
      gameRef,
      now,
      now,
    );
  } catch (err) {
    // 并发下部分唯一索引兜底：转成稳定的 409 语义，而非裸驱动异常。
    if (gameRef && /UNIQUE constraint failed: game_project\.game_ref/i.test(String((err as Error)?.message))) {
      throw new GameStoreError('DUPLICATE_GAME_REF', `gameRef 已被其它工程绑定：${gameRef}`, {
        details: { gameRef },
      });
    }
    throw err;
  }
  return rowToManifest(getProjectRow(id)!);
}

export function getGameProject(projectId: string): GameProjectManifest & { userId: string; templateId: string | null; provenance: GameTemplateProvenance | null } | null {
  const row = getProjectRow(projectId);
  return row ? rowToManifest(row) : null;
}

export function listGameProjects(userId?: string | null): Array<ReturnType<typeof rowToManifest>> {
  const rows = (userId
    ? db.prepare(`${SELECT_PROJECT} WHERE user_id = ? ORDER BY updated_at DESC`).all(String(userId))
    : db.prepare(`${SELECT_PROJECT} ORDER BY updated_at DESC`).all()) as GameProjectRow[];
  return rows.map(rowToManifest);
}

export interface UpdateGameProjectPatch {
  title?: string;
  status?: GameProjectStatus;
  entry?: string;
  targets?: GameProjectTarget[];
}

/** 更新清单字段（不带 revision bump：文件写入才产生版本，见 commitGameRevision） */
export function updateGameProject(projectId: string, patch: UpdateGameProjectPatch): void {
  const row = getProjectRow(projectId);
  if (!row) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
  const sets: string[] = ['updated_at = ?'];
  const args: unknown[] = [Date.now()];
  if (patch.title !== undefined) {
    const title = String(patch.title || '').trim();
    if (!title) throw new GameStoreError('INVALID_INPUT', '工程标题不能为空');
    sets.push('title = ?');
    args.push(title);
  }
  if (patch.status !== undefined) {
    sets.push('status = ?');
    args.push(patch.status);
  }
  if (patch.entry !== undefined) {
    sets.push('entry = ?');
    args.push(normalizeGameEntryPath(patch.entry));
  }
  if (patch.targets !== undefined) {
    const current = getGameProject(projectId);
    const engine = current?.engine || 'canvas';
    const normalized = normalizeGameManifest({
      ...(current || { id: projectId, title: row.title, runtime: row.runtime as GameProjectManifest['runtime'] }),
      targets: patch.targets,
      engine,
    }).targets;
    sets.push('targets_json = ?');
    args.push(JSON.stringify(normalized));
  }
  args.push(projectId);
  db.prepare(`UPDATE game_project SET ${sets.join(', ')} WHERE id = ?`).run(...args);
}

/** 删除工程的所有 DB 记录（版本/证据/素材/构建/发布随外键级联）。文件树清理由工作区层负责。 */
export function deleteGameProject(projectId: string): boolean {
  const info = db.prepare('DELETE FROM game_project WHERE id = ?').run(projectId);
  return Number((info as { changes?: number })?.changes ?? 0) > 0;
}

// ===== 版本（Task 1.3 的存储原语；上层 RevisionService 组合工作区哈希）=====

const SELECT_REVISION = `SELECT project_id, revision, parent_revision, summary, files_hash, request_id, created_at
  FROM game_project_revision`;

function rowToRevision(row: Record<string, unknown>): GameProjectRevision & { requestId: string | null } {
  return {
    projectId: String(row.project_id),
    revision: Number(row.revision),
    parentRevision: row.parent_revision == null ? null : Number(row.parent_revision),
    summary: String(row.summary || ''),
    filesHash: String(row.files_hash || ''),
    requestId: row.request_id == null ? null : String(row.request_id),
    createdAt: Number(row.created_at),
  };
}

export interface CommitGameRevisionInput {
  projectId: string;
  /** 乐观锁：调用方读取工程时的 currentRevision；不匹配拒绝写入 */
  expectedRevision: number;
  summary: string;
  filesHash: string;
  requestId?: string | null;
}

/**
 * 提交一个不可变版本：事务内校验 expectedRevision → 插入 revision=current+1 → 推进工程游标。
 * - 冲突抛 409 VERSION_CONFLICT（details 携带 expected/actual）；
 * - 同一 requestId 重试幂等：唯一索引拦截，返回已存在的版本（不产生重复版本）。
 */
export function commitGameRevision(input: CommitGameRevisionInput): { revision: GameProjectRevision; created: boolean } {
  if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
    throw new GameStoreError('INVALID_INPUT', 'expectedRevision 必须是非负整数');
  }
  const attempt = db.transaction(() => {
    const row = getProjectRow(input.projectId);
    if (!row) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
    const current = row.current_revision;

    if (input.requestId) {
      const existing = db.prepare(
        `${SELECT_REVISION} WHERE project_id = ? AND request_id = ?`,
      ).get(input.projectId, input.requestId) as Record<string, unknown> | undefined;
      if (existing) return { revision: rowToRevision(existing), created: false as const };
    }

    if (current !== input.expectedRevision) {
      throw new GameStoreError('VERSION_CONFLICT', `版本冲突：期望 ${input.expectedRevision}，当前 ${current}`, {
        details: { expected: input.expectedRevision, actual: current },
      });
    }

    const next = current + 1;
    db.prepare(
      `INSERT INTO game_project_revision (project_id, revision, parent_revision, summary, files_hash, request_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(input.projectId, next, current > 0 ? current : null, String(input.summary || ''), input.filesHash, input.requestId ?? null, Date.now());
    db.prepare('UPDATE game_project SET current_revision = ?, updated_at = ? WHERE id = ?').run(next, Date.now(), input.projectId);
    return {
      revision: rowToRevision(
        db.prepare(`${SELECT_REVISION} WHERE project_id = ? AND revision = ?`).get(input.projectId, next) as Record<string, unknown>,
      ),
      created: true as const,
    };
  });
  return attempt();
}


/** 按请求 ID 查已有版本（幂等重试的快速通道：已存在则调用方无需再写文件） */
export function findGameRevisionByRequestId(projectId: string, requestId: string): (GameProjectRevision & { requestId: string | null }) | null {
  const row = db.prepare(
    `${SELECT_REVISION} WHERE project_id = ? AND request_id = ?`,
  ).get(projectId, requestId) as Record<string, unknown> | undefined;
  return row ? rowToRevision(row) : null;
}

/** 按请求 ID 反查工程（Remix/创建类请求的幂等去重入口） */
export function findGameProjectIdByRequestId(requestId: string): string | null {
  const row = db.prepare(
    'SELECT project_id FROM game_project_revision WHERE request_id = ? LIMIT 1',
  ).get(requestId) as { project_id?: string } | undefined;
  return row?.project_id ?? null;
}

export function listGameRevisions(projectId: string): Array<GameProjectRevision & { requestId: string | null }> {
  const rows = db.prepare(
    `${SELECT_REVISION} WHERE project_id = ? ORDER BY revision DESC`,
  ).all(projectId) as Array<Record<string, unknown>>;
  return rows.map(rowToRevision);
}

export function getGameRevision(projectId: string, revision: number): (GameProjectRevision & { requestId: string | null }) | null {
  const row = db.prepare(`${SELECT_REVISION} WHERE project_id = ? AND revision = ?`).get(projectId, revision) as Record<string, unknown> | undefined;
  return row ? rowToRevision(row) : null;
}

// ===== 证据链 =====

export function insertGameEvidence(input: Partial<GameEvidence> & Pick<GameEvidence, 'projectId' | 'revision' | 'kind'>): GameEvidence {
  if (!getProjectRow(input.projectId)) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  const id = `ge_${randomUUID().replace(/-/g, '')}`;
  const evidence = normalizeGameEvidence({ ...input, id });
  db.prepare(
    `INSERT INTO game_evidence (id, project_id, revision, kind, status, input_hash, artifacts_json, diagnostics_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    evidence.id,
    evidence.projectId,
    evidence.revision,
    evidence.kind,
    evidence.status,
    evidence.inputHash,
    JSON.stringify(evidence.artifacts),
    JSON.stringify(evidence.diagnostics),
    evidence.createdAt,
  );
  return evidence;
}

export function updateGameEvidenceStatus(evidenceId: string, status: GameEvidenceStatus): void {
  const info = db.prepare('UPDATE game_evidence SET status = ? WHERE id = ?').run(status, evidenceId);
  if (Number((info as { changes?: number })?.changes ?? 0) === 0) {
    throw new GameStoreError('NOT_FOUND', `证据不存在：${evidenceId}`);
  }
}

export interface ListGameEvidenceOptions {
  kind?: GameEvidenceKind;
  revision?: number;
  limit?: number;
}

export function listGameEvidence(projectId: string, opts: ListGameEvidenceOptions = {}): GameEvidence[] {
  const where: string[] = ['project_id = ?'];
  const args: unknown[] = [projectId];
  if (opts.kind) {
    where.push('kind = ?');
    args.push(opts.kind);
  }
  if (opts.revision !== undefined) {
    where.push('revision = ?');
    args.push(opts.revision);
  }
  const limit = Math.max(1, Math.min(Number(opts.limit) || 50, 200));
  const rows = db.prepare(
    `SELECT * FROM game_evidence WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ${limit}`,
  ).all(...args) as Array<Record<string, unknown>>;
  return rows.map((row) => normalizeGameEvidence({
    id: String(row.id),
    projectId: String(row.project_id),
    revision: Number(row.revision),
    kind: row.kind as GameEvidenceKind,
    status: row.status as GameEvidenceStatus,
    inputHash: String(row.input_hash || ''),
    artifacts: safeParseArray(row.artifacts_json) as string[],
    diagnostics: safeParseArray(row.diagnostics_json) as GameEvidenceDiagnostic[],
    createdAt: Number(row.created_at),
  }));
}

/** 源码推进后旧证据即过期：revision < 工程当前 revision 视为过期（plan.md Task 6.5 契约的存储侧） */
export function isGameEvidenceStale(evidence: GameEvidence, currentRevision: number): boolean {
  return evidence.revision < currentRevision;
}

function safeParseArray(value: unknown): unknown[] {
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// ===== 素材许可清单 =====

export function registerGameAsset(input: {
  projectId: string;
  path: string;
  kind?: GameAssetRecord['kind'];
  size?: number;
  provenance?: GameAssetProvenance | null;
}): GameAssetRecord {
  const relPath = String(input.path || '').trim().replace(/\\/g, '/');
  if (!relPath || relPath.includes('..') || relPath.startsWith('/')) {
    throw new GameStoreError('INVALID_INPUT', `非法素材路径：${input.path}`);
  }
  if (!getProjectRow(input.projectId)) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  const id = `ga_${randomUUID().replace(/-/g, '')}`;
  db.prepare(
    `INSERT INTO game_asset (id, project_id, path, kind, size, source, license, author, modifications, ai_generated, ai_disclosure, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (project_id, path) DO UPDATE SET
       kind = excluded.kind, size = excluded.size, source = excluded.source,
       license = excluded.license, author = excluded.author, modifications = excluded.modifications,
       ai_generated = excluded.ai_generated, ai_disclosure = excluded.ai_disclosure`,
  ).run(
    id,
    input.projectId,
    relPath,
    input.kind || 'other',
    Math.max(0, Math.floor(Number(input.size) || 0)),
    input.provenance?.source ?? null,
    input.provenance?.license ?? null,
    input.provenance?.author ?? null,
    input.provenance?.modifications ?? null,
    input.provenance?.aiGenerated ? 1 : 0,
    input.provenance?.aiDisclosure ?? null,
    Date.now(),
  );
  const row = db.prepare('SELECT * FROM game_asset WHERE project_id = ? AND path = ?').get(input.projectId, relPath) as Record<string, unknown>;
  return rowToAsset(row);
}

function rowToAsset(row: Record<string, unknown>): GameAssetRecord {
  const provenance = row.source || row.license || row.author
    ? {
        source: String(row.source || ''),
        license: String(row.license || ''),
        author: String(row.author || ''),
        modifications: row.modifications ? String(row.modifications) : undefined,
        aiGenerated: Number(row.ai_generated || 0) === 1,
        aiDisclosure: row.ai_disclosure ? String(row.ai_disclosure) : undefined,
      }
    : null;
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    path: String(row.path),
    kind: row.kind as GameAssetRecord['kind'],
    size: Number(row.size || 0),
    provenance,
    createdAt: Number(row.created_at),
  };
}

export function listGameAssets(projectId: string): GameAssetRecord[] {
  const rows = db.prepare('SELECT * FROM game_asset WHERE project_id = ? ORDER BY path').all(projectId) as Array<Record<string, unknown>>;
  return rows.map(rowToAsset);
}

/** 发布前审计：这些资产缺许可信息，不能进入发布构建（plan.md Task 7.1） */
export function listGameAssetsMissingProvenance(projectId: string): GameAssetRecord[] {
  return listGameAssets(projectId).filter((a) => !a.provenance || !a.provenance.source || !a.provenance.license || !a.provenance.author);
}

/**
 * 发布前审计（Steam AI 披露纪律，融入 create-game-assets）：
 * 由 AI 生成/绘制的素材必须写 aiDisclosure（工具、预生成还是实时生成、玩家可见性），
 * 否则不能进入发布构建——上架 Steam/itch 时这是硬性合规项，不能事后补。
 */
export function listGameAssetsMissingAiDisclosure(projectId: string): GameAssetRecord[] {
  return listGameAssets(projectId).filter(
    (a) => a.provenance?.aiGenerated && !(a.provenance.aiDisclosure || '').trim(),
  );
}

export function deleteGameAsset(projectId: string, assetPath: string): boolean {
  const info = db.prepare('DELETE FROM game_asset WHERE project_id = ? AND path = ?').run(projectId, assetPath);
  return Number((info as { changes?: number })?.changes ?? 0) > 0;
}

// ===== 模板登记 =====

export function registerGameTemplate(input: {
  id?: string;
  title: string;
  description?: string;
  runtime: GameTemplateRecord['runtime'];
  orientation?: GameTemplateRecord['orientation'];
  entry?: string;
  provenance: GameTemplateProvenance;
  builtin?: boolean;
}): GameTemplateRecord {
  const check = validateGameTemplateProvenance(input.provenance);
  if (!check.ok) throw new GameStoreError('FORBIDDEN_PROVENANCE', `模板许可元数据不完整：${check.reason}`);
  const id = input.id || `gt_${randomUUID().replace(/-/g, '')}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO game_template (id, title, description, runtime, orientation, entry, source, license, author, modifications, builtin, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       title = excluded.title, description = excluded.description, runtime = excluded.runtime,
       orientation = excluded.orientation, entry = excluded.entry, source = excluded.source,
       license = excluded.license, author = excluded.author, modifications = excluded.modifications,
       updated_at = excluded.updated_at`,
  ).run(
    id,
    String(input.title || '').trim() || '未命名模板',
    String(input.description || ''),
    input.runtime,
    input.orientation || 'landscape',
    normalizeGameEntryPath(input.entry),
    input.provenance.source.trim(),
    input.provenance.license.trim(),
    input.provenance.author.trim(),
    input.provenance.modifications ?? null,
    input.builtin ? 1 : 0,
    now,
    now,
  );
  return getGameTemplate(id)!;
}

export function getGameTemplate(templateId: string): GameTemplateRecord | null {
  const row = db.prepare('SELECT * FROM game_template WHERE id = ?').get(templateId) as Record<string, unknown> | undefined;
  return row ? rowToTemplate(row) : null;
}

export function listGameTemplates(opts: { enabledOnly?: boolean } = {}): GameTemplateRecord[] {
  const rows = (opts.enabledOnly
    ? db.prepare('SELECT * FROM game_template WHERE enabled = 1 ORDER BY created_at DESC').all()
    : db.prepare('SELECT * FROM game_template ORDER BY created_at DESC').all()) as Array<Record<string, unknown>>;
  return rows.map(rowToTemplate);
}

function rowToTemplate(row: Record<string, unknown>): GameTemplateRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description || ''),
    runtime: row.runtime as GameTemplateRecord['runtime'],
    orientation: row.orientation as GameTemplateRecord['orientation'],
    entry: String(row.entry || 'index.html'),
    provenance: {
      source: String(row.source || ''),
      license: String(row.license || ''),
      author: String(row.author || ''),
      modifications: row.modifications ? String(row.modifications) : undefined,
    },
    builtin: Number(row.builtin) === 1,
    enabled: Number(row.enabled) === 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

// ===== 构建与发布 =====

export function insertGameBuild(input: {
  projectId: string;
  revision: number;
  status: GameBuildRecord['status'];
  artifacts?: string[];
  manifestHash?: string;
  target?: string;
  outputDir?: string;
  toolVersions?: Record<string, string>;
  error?: string;
}): GameBuildRecord {
  if (!getProjectRow(input.projectId)) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  const id = `gb_${randomUUID().replace(/-/g, '')}`;
  db.prepare(
    `INSERT INTO game_build
      (id, project_id, revision, target, status, artifacts_json, manifest_hash, output_dir, tool_versions_json, error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.revision,
    input.target ? String(input.target).slice(0, 80) : null,
    input.status,
    JSON.stringify(input.artifacts || []),
    input.manifestHash || '',
    input.outputDir ? String(input.outputDir).slice(0, 1000) : null,
    JSON.stringify(input.toolVersions || {}),
    input.error ?? null,
    Date.now(),
  );
  return getGameBuild(id)!;
}

export function getGameBuild(buildId: string): GameBuildRecord | null {
  const row = db.prepare('SELECT * FROM game_build WHERE id = ?').get(buildId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return rowToBuild(row);
}

function rowToBuild(row: Record<string, unknown>): GameBuildRecord {
  const toolVersions = safeParseObject(row.tool_versions_json);
  const normalizedVersions: Record<string, string> = {};
  for (const [key, value] of Object.entries(toolVersions)) {
    if (typeof value === 'string' || typeof value === 'number') normalizedVersions[key] = String(value);
  }
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    revision: Number(row.revision),
    status: row.status as GameBuildRecord['status'],
    artifacts: safeParseArray(row.artifacts_json) as string[],
    manifestHash: String(row.manifest_hash || ''),
    ...(row.target ? { target: String(row.target) } : {}),
    ...(row.output_dir ? { outputDir: String(row.output_dir) } : {}),
    ...(Object.keys(normalizedVersions).length ? { toolVersions: normalizedVersions } : {}),
    error: row.error ? String(row.error) : undefined,
    createdAt: Number(row.created_at),
  };
}

export function listGameBuilds(projectId: string, limit = 30): GameBuildRecord[] {
  const rows = db.prepare(
    `SELECT * FROM game_build WHERE project_id = ? ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(Number(limit) || 30, 200))}`,
  ).all(projectId) as Array<Record<string, unknown>>;
  return rows.map(rowToBuild);
}

function safeParseObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

export function createGameReleaseOperation(input: {
  projectId: string;
  buildId?: string | null;
  target: string;
  action: GameReleaseAction;
  status?: GameReleaseOperationStatus;
  logPath?: string;
  externalRef?: string;
  error?: string;
  details?: Record<string, unknown>;
}): GameReleaseOperation {
  if (!getProjectRow(input.projectId)) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  if (input.buildId) {
    const build = getGameBuild(input.buildId);
    if (!build || build.projectId !== input.projectId) {
      throw new GameStoreError('INVALID_INPUT', `构建不存在或不属于该工程：${input.buildId}`);
    }
  }
  const id = `grel_${randomUUID().replace(/-/g, '')}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO game_release_operation
      (id, project_id, build_id, target, action, status, log_path, external_ref, error, details_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.buildId || null,
    String(input.target),
    input.action,
    input.status || 'queued',
    input.logPath || null,
    input.externalRef || null,
    input.error || null,
    JSON.stringify(input.details || {}),
    now,
    now,
  );
  return getGameReleaseOperation(id)!;
}

export function updateGameReleaseOperation(
  id: string,
  patch: Partial<Pick<GameReleaseOperation, 'status' | 'logPath' | 'externalRef' | 'error' | 'details'>>,
): GameReleaseOperation {
  const current = getGameReleaseOperation(id);
  if (!current) throw new GameStoreError('NOT_FOUND', `发布操作不存在：${id}`);
  db.prepare(
    `UPDATE game_release_operation
     SET status = ?, log_path = ?, external_ref = ?, error = ?, details_json = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.status || current.status,
    patch.logPath ?? current.logPath ?? null,
    patch.externalRef ?? current.externalRef ?? null,
    patch.error ?? current.error ?? null,
    JSON.stringify(patch.details ?? current.details),
    Date.now(),
    id,
  );
  return getGameReleaseOperation(id)!;
}

export function getGameReleaseOperation(id: string): GameReleaseOperation | null {
  const row = db.prepare('SELECT * FROM game_release_operation WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return rowToReleaseOperation(row);
}

export function listGameReleaseOperations(projectId: string, limit = 80): GameReleaseOperation[] {
  const rows = db.prepare(
    `SELECT * FROM game_release_operation WHERE project_id = ? ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(Number(limit) || 80, 300))}`,
  ).all(projectId) as Array<Record<string, unknown>>;
  return rows.map(rowToReleaseOperation);
}

function rowToReleaseOperation(row: Record<string, unknown>): GameReleaseOperation {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ...(row.build_id ? { buildId: String(row.build_id) } : {}),
    target: String(row.target),
    action: row.action as GameReleaseAction,
    status: row.status as GameReleaseOperationStatus,
    ...(row.log_path ? { logPath: String(row.log_path) } : {}),
    ...(row.external_ref ? { externalRef: String(row.external_ref) } : {}),
    ...(row.error ? { error: String(row.error) } : {}),
    details: safeParseObject(row.details_json),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function insertGamePublication(input: {
  projectId: string;
  revision: number;
  buildId: string;
  target: GamePublicationTarget;
  status?: GamePublicationStatus;
}): GamePublicationRecord {
  const build = getGameBuild(input.buildId);
  if (!build || build.projectId !== input.projectId) {
    throw new GameStoreError('INVALID_INPUT', `构建不存在或不属于该工程：${input.buildId}`);
  }
  if (build.revision !== input.revision) {
    throw new GameStoreError('INVALID_INPUT', `发布必须绑定构建对应版本：构建在 revision ${build.revision}，请求为 ${input.revision}`);
  }
  const id = `gpub_${randomUUID().replace(/-/g, '')}`;
  db.prepare(
    `INSERT INTO game_publication (id, project_id, revision, build_id, target, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, input.projectId, input.revision, input.buildId, String(input.target), input.status || 'queued', Date.now());
  return {
    id,
    projectId: input.projectId,
    revision: input.revision,
    buildId: input.buildId,
    target: String(input.target),
    status: input.status || 'queued',
    createdAt: Date.now(),
  };
}

/** 本地游戏库（Task 8.2）：跨工程的发布记录（按时间倒序，含工程标题） */
export function listAllGamePublications(limit = 100): Array<GamePublicationRecord & { projectTitle: string; projectRuntime: string }> {
  const rows = db.prepare(
    `SELECT p.*, pr.title AS project_title, pr.runtime AS project_runtime
     FROM game_publication p LEFT JOIN game_project pr ON pr.id = p.project_id
     ORDER BY p.created_at DESC LIMIT ${Math.max(1, Math.min(Number(limit) || 100, 500))}`,
  ).all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id),
    projectId: String(row.project_id),
    revision: Number(row.revision),
    buildId: String(row.build_id),
    target: String(row.target),
    status: row.status as GamePublicationStatus,
    createdAt: Number(row.created_at),
    projectTitle: String(row.project_title || '已删除工程'),
    projectRuntime: String(row.project_runtime || ''),
  }));
}

export function listGamePublications(projectId: string): GamePublicationRecord[] {
  const rows = db.prepare('SELECT * FROM game_publication WHERE project_id = ? ORDER BY created_at DESC').all(projectId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id),
    projectId: String(row.project_id),
    revision: Number(row.revision),
    buildId: String(row.build_id),
    target: String(row.target),
    status: row.status as GamePublicationStatus,
    createdAt: Number(row.created_at),
  }));
}
