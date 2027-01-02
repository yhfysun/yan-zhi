/**
 * 项目级品牌素材包（BrandKit）。
 *
 * 它属于稳定的店铺项目，而不是某条会话：
 * - 品牌事实、口吻、禁用表达；
 * - 产品/模特/Logo/参考素材及授权信息；
 * - 从参考内容提炼出的结构规律卡；
 * - 每次保存提升 revision，内容任务可追溯使用了哪一版。
 */
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';

export type BrandAssetKind = 'product' | 'model' | 'logo' | 'reference' | 'other';
export type BrandContentGoal = 'traffic' | 'engagement' | 'conversion';
export type BrandContentFormat = 'image_text' | 'short_video' | 'live';
export type BrandAssetStatus = 'draft' | 'scheduled' | 'published' | 'failed' | 'archived';
export type BrandAttributionConfidence = 'explicit_id' | 'time_window' | 'manual_confirmed' | 'unlinked';
export type BrandExperimentVerdict = 'validated' | 'falsified' | 'inconclusive';

export interface BrandKitAsset {
  id: string;
  kitId: string;
  kind: BrandAssetKind;
  name: string;
  filePath?: string;
  sourceUrl?: string;
  license?: string;
  licenseScope?: string;
  expiresAt?: number | null;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BrandReferencePattern {
  id: string;
  kitId: string;
  platform: string;
  goal: BrandContentGoal;
  title: string;
  hook?: string;
  structure?: string;
  visualRules?: string;
  cta?: string;
  sourceUrl?: string;
  rightsNote?: string;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface BrandContentTask {
  id: string;
  kitId: string;
  title: string;
  platform: string;
  goal: BrandContentGoal;
  format: BrandContentFormat;
  patternId?: string;
  brandRevision: number;
  audience?: string;
  experimentVariable?: string;
  brief?: string;
  status: 'draft' | 'planned' | 'ready' | 'published';
  createdAt: number;
  updatedAt: number;
}

export interface BrandContentAsset {
  id: string;
  kitId: string;
  taskId?: string;
  title: string;
  platform: string;
  format: BrandContentFormat;
  platformContentId?: string;
  contentUrl?: string;
  filePath?: string;
  status: BrandAssetStatus;
  publishedAt?: number | null;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BrandPerformanceSnapshot {
  id: string;
  kitId: string;
  taskId?: string;
  assetId?: string;
  platform: string;
  capturedAt: number;
  views: number;
  completions: number;
  clicks: number;
  orders: number;
  gmvCents: number;
  adSpendCents: number;
  refundCents: number;
  source: 'manual' | 'csv' | 'screenshot' | 'api';
  attributionConfidence: BrandAttributionConfidence;
  attributionNote?: string;
  note?: string;
  createdAt: number;
}

export interface BrandExperimentReview {
  id: string;
  kitId: string;
  taskId?: string;
  snapshotIds: string[];
  verdict: BrandExperimentVerdict;
  validatedRule?: string;
  falsifiedHypothesis?: string;
  nextExperiment?: string;
  brandRevision: number;
  createdAt: number;
}

export interface BrandPerformanceMetrics {
  clickRate: number | null;
  conversionRate: number | null;
  roas: number | null;
  netRevenueCents: number;
}

export interface BrandKit {
  id: string;
  userId: string;
  projectId: string;
  workspaceDir?: string;
  name: string;
  brandName: string;
  positioning: string;
  voice: string;
  values: string[];
  forbiddenClaims: string[];
  colors: string[];
  typography: string[];
  audience: string[];
  revision: number;
  assets: BrandKitAsset[];
  patterns: BrandReferencePattern[];
  contentTasks: BrandContentTask[];
  contentAssets: BrandContentAsset[];
  performance: BrandPerformanceSnapshot[];
  experimentReviews: BrandExperimentReview[];
  createdAt: number;
  updatedAt: number;
}

export interface BrandKitInput {
  workspaceDir?: unknown;
  name?: unknown;
  brandName?: unknown;
  positioning?: unknown;
  voice?: unknown;
  values?: unknown;
  forbiddenClaims?: unknown;
  colors?: unknown;
  typography?: unknown;
  audience?: unknown;
}

export interface BrandAssetInput {
  kind?: unknown;
  name?: unknown;
  filePath?: unknown;
  sourceUrl?: unknown;
  license?: unknown;
  licenseScope?: unknown;
  expiresAt?: unknown;
  notes?: unknown;
}

export interface BrandPatternInput {
  platform?: unknown;
  goal?: unknown;
  title?: unknown;
  hook?: unknown;
  structure?: unknown;
  visualRules?: unknown;
  cta?: unknown;
  sourceUrl?: unknown;
  rightsNote?: unknown;
  active?: unknown;
}

export interface BrandContentTaskInput {
  title?: unknown;
  platform?: unknown;
  goal?: unknown;
  format?: unknown;
  patternId?: unknown;
  audience?: unknown;
  experimentVariable?: unknown;
  brief?: unknown;
  status?: unknown;
}

export interface BrandContentAssetInput {
  taskId?: unknown;
  title?: unknown;
  platform?: unknown;
  format?: unknown;
  platformContentId?: unknown;
  contentUrl?: unknown;
  filePath?: unknown;
  status?: unknown;
  publishedAt?: unknown;
  notes?: unknown;
}

export interface BrandPerformanceInput {
  taskId?: unknown;
  assetId?: unknown;
  platform?: unknown;
  capturedAt?: unknown;
  views?: unknown;
  completions?: unknown;
  clicks?: unknown;
  orders?: unknown;
  gmvCents?: unknown;
  adSpendCents?: unknown;
  refundCents?: unknown;
  source?: unknown;
  attributionConfidence?: unknown;
  attributionNote?: unknown;
  note?: unknown;
}

export interface BrandExperimentReviewInput {
  taskId?: unknown;
  snapshotIds?: unknown;
  verdict?: unknown;
  validatedRule?: unknown;
  falsifiedHypothesis?: unknown;
  nextExperiment?: unknown;
}

let schemaReady = false;

function text(value: unknown, max = 2000): string {
  return String(value ?? '').trim().slice(0, max);
}

function normalizeWorkspaceDir(value: unknown): string {
  return text(value, 1500).replace(/\\/g, '/').replace(/\/+$/, '');
}

function textList(value: unknown, limit = 40): string[] {
  const source = Array.isArray(value)
    ? value
    : String(value ?? '').split(/\r?\n|[,，]/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of source) {
    const cleaned = text(item, 240);
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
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

function normalizeKind(value: unknown): BrandAssetKind {
  return ['product', 'model', 'logo', 'reference', 'other'].includes(String(value))
    ? String(value) as BrandAssetKind
    : 'other';
}

function normalizeGoal(value: unknown): BrandContentGoal {
  return ['traffic', 'engagement', 'conversion'].includes(String(value))
    ? String(value) as BrandContentGoal
    : 'traffic';
}

function normalizeTimestamp(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (Number.isFinite(n) && n > 0) {
    return n < 10_000_000_000 ? Math.round(n * 1000) : Math.round(n);
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function normalizeBrandKitInput(input: BrandKitInput): Omit<BrandKit, 'id' | 'userId' | 'projectId' | 'revision' | 'assets' | 'patterns' | 'contentTasks' | 'contentAssets' | 'performance' | 'experimentReviews' | 'createdAt' | 'updatedAt'> {
  return {
    name: text(input.name, 120) || '未命名品牌项目',
    ...(normalizeWorkspaceDir(input.workspaceDir) ? { workspaceDir: normalizeWorkspaceDir(input.workspaceDir) } : {}),
    brandName: text(input.brandName, 120),
    positioning: text(input.positioning, 3000),
    voice: text(input.voice, 2000),
    values: textList(input.values),
    forbiddenClaims: textList(input.forbiddenClaims),
    colors: textList(input.colors),
    typography: textList(input.typography),
    audience: textList(input.audience),
  };
}

export function normalizeBrandAssetInput(input: BrandAssetInput): Omit<BrandKitAsset, 'id' | 'kitId' | 'createdAt' | 'updatedAt'> {
  const filePath = text(input.filePath, 1000);
  const sourceUrl = text(input.sourceUrl, 1000);
  if (!filePath && !sourceUrl) throw new Error('素材至少填写本地路径或来源链接');
  return {
    kind: normalizeKind(input.kind),
    name: text(input.name, 160) || filePath.split(/[\\/]/).pop() || sourceUrl || '未命名素材',
    ...(filePath ? { filePath } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(text(input.license, 500) ? { license: text(input.license, 500) } : {}),
    ...(text(input.licenseScope, 1000) ? { licenseScope: text(input.licenseScope, 1000) } : {}),
    expiresAt: normalizeTimestamp(input.expiresAt),
    ...(text(input.notes, 1000) ? { notes: text(input.notes, 1000) } : {}),
  };
}

export function normalizeBrandPatternInput(input: BrandPatternInput): Omit<BrandReferencePattern, 'id' | 'kitId' | 'createdAt' | 'updatedAt'> {
  const title = text(input.title, 200);
  if (!title) throw new Error('规律卡标题必填');
  return {
    platform: text(input.platform, 80) || '通用',
    goal: normalizeGoal(input.goal),
    title,
    ...(text(input.hook, 1500) ? { hook: text(input.hook, 1500) } : {}),
    ...(text(input.structure, 4000) ? { structure: text(input.structure, 4000) } : {}),
    ...(text(input.visualRules, 3000) ? { visualRules: text(input.visualRules, 3000) } : {}),
    ...(text(input.cta, 1000) ? { cta: text(input.cta, 1000) } : {}),
    ...(text(input.sourceUrl, 1000) ? { sourceUrl: text(input.sourceUrl, 1000) } : {}),
    ...(text(input.rightsNote, 1000) ? { rightsNote: text(input.rightsNote, 1000) } : {}),
    active: input.active !== false,
  };
}

export function ensureBrandKitSchema(): void {
  if (schemaReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS brand_kit (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      workspace_dir TEXT,
      name TEXT NOT NULL,
      brand_name TEXT NOT NULL DEFAULT '',
      positioning TEXT NOT NULL DEFAULT '',
      voice TEXT NOT NULL DEFAULT '',
      values_json TEXT NOT NULL DEFAULT '[]',
      forbidden_claims_json TEXT NOT NULL DEFAULT '[]',
      colors_json TEXT NOT NULL DEFAULT '[]',
      typography_json TEXT NOT NULL DEFAULT '[]',
      audience_json TEXT NOT NULL DEFAULT '[]',
      revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(user_id, project_id)
    );
    CREATE INDEX IF NOT EXISTS idx_brand_kit_project
      ON brand_kit(user_id, project_id);

    CREATE TABLE IF NOT EXISTS brand_kit_asset (
      id TEXT PRIMARY KEY,
      kit_id TEXT NOT NULL REFERENCES brand_kit(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'other',
      name TEXT NOT NULL,
      file_path TEXT,
      source_url TEXT,
      license TEXT,
      license_scope TEXT,
      expires_at INTEGER,
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_brand_kit_asset_kit
      ON brand_kit_asset(kit_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS brand_reference_pattern (
      id TEXT PRIMARY KEY,
      kit_id TEXT NOT NULL REFERENCES brand_kit(id) ON DELETE CASCADE,
      platform TEXT NOT NULL DEFAULT '通用',
      goal TEXT NOT NULL DEFAULT 'traffic',
      title TEXT NOT NULL,
      hook TEXT,
      structure TEXT,
      visual_rules TEXT,
      cta TEXT,
      source_url TEXT,
      rights_note TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_brand_pattern_kit
      ON brand_reference_pattern(kit_id, active, updated_at DESC);

    CREATE TABLE IF NOT EXISTS brand_content_task (
      id TEXT PRIMARY KEY,
      kit_id TEXT NOT NULL REFERENCES brand_kit(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT '通用',
      goal TEXT NOT NULL DEFAULT 'traffic',
      format TEXT NOT NULL DEFAULT 'short_video',
      pattern_id TEXT,
      brand_revision INTEGER NOT NULL DEFAULT 1,
      audience TEXT,
      experiment_variable TEXT,
      brief TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_brand_content_task_kit
      ON brand_content_task(kit_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS brand_content_asset (
      id TEXT PRIMARY KEY,
      kit_id TEXT NOT NULL REFERENCES brand_kit(id) ON DELETE CASCADE,
      task_id TEXT,
      title TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT '通用',
      format TEXT NOT NULL DEFAULT 'short_video',
      platform_content_id TEXT,
      content_url TEXT,
      file_path TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      published_at INTEGER,
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_brand_content_asset_kit
      ON brand_content_asset(kit_id, published_at DESC, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_brand_content_asset_external
      ON brand_content_asset(kit_id, platform, platform_content_id);

    CREATE TABLE IF NOT EXISTS brand_performance_snapshot (
      id TEXT PRIMARY KEY,
      kit_id TEXT NOT NULL REFERENCES brand_kit(id) ON DELETE CASCADE,
      task_id TEXT,
      asset_id TEXT,
      platform TEXT NOT NULL DEFAULT '通用',
      captured_at INTEGER NOT NULL,
      views INTEGER NOT NULL DEFAULT 0,
      completions INTEGER NOT NULL DEFAULT 0,
      clicks INTEGER NOT NULL DEFAULT 0,
      orders INTEGER NOT NULL DEFAULT 0,
      gmv_cents INTEGER NOT NULL DEFAULT 0,
      ad_spend_cents INTEGER NOT NULL DEFAULT 0,
      refund_cents INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual',
      attribution_confidence TEXT NOT NULL DEFAULT 'unlinked',
      attribution_note TEXT,
      note TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_brand_perf_kit
      ON brand_performance_snapshot(kit_id, captured_at DESC);

    CREATE TABLE IF NOT EXISTS brand_experiment_review (
      id TEXT PRIMARY KEY,
      kit_id TEXT NOT NULL REFERENCES brand_kit(id) ON DELETE CASCADE,
      task_id TEXT,
      snapshot_ids_json TEXT NOT NULL DEFAULT '[]',
      verdict TEXT NOT NULL DEFAULT 'inconclusive',
      validated_rule TEXT,
      falsified_hypothesis TEXT,
      next_experiment TEXT,
      brand_revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_brand_experiment_kit
      ON brand_experiment_review(kit_id, created_at DESC);
  `);
  try { db.exec('ALTER TABLE brand_kit ADD COLUMN workspace_dir TEXT'); } catch {}
  try { db.exec('ALTER TABLE brand_performance_snapshot ADD COLUMN asset_id TEXT'); } catch {}
  try { db.exec("ALTER TABLE brand_performance_snapshot ADD COLUMN attribution_confidence TEXT NOT NULL DEFAULT 'unlinked'"); } catch {}
  try { db.exec('ALTER TABLE brand_performance_snapshot ADD COLUMN attribution_note TEXT'); } catch {}
  db.exec('CREATE INDEX IF NOT EXISTS idx_brand_kit_workspace ON brand_kit(user_id, workspace_dir)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_brand_perf_asset ON brand_performance_snapshot(asset_id, captured_at DESC)');
  schemaReady = true;
}

function mapAsset(row: any): BrandKitAsset {
  return {
    id: String(row.id),
    kitId: String(row.kit_id),
    kind: normalizeKind(row.kind),
    name: String(row.name || ''),
    ...(row.file_path ? { filePath: String(row.file_path) } : {}),
    ...(row.source_url ? { sourceUrl: String(row.source_url) } : {}),
    ...(row.license ? { license: String(row.license) } : {}),
    ...(row.license_scope ? { licenseScope: String(row.license_scope) } : {}),
    expiresAt: row.expires_at == null ? null : Number(row.expires_at),
    ...(row.notes ? { notes: String(row.notes) } : {}),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function mapPattern(row: any): BrandReferencePattern {
  return {
    id: String(row.id),
    kitId: String(row.kit_id),
    platform: String(row.platform || '通用'),
    goal: normalizeGoal(row.goal),
    title: String(row.title || ''),
    ...(row.hook ? { hook: String(row.hook) } : {}),
    ...(row.structure ? { structure: String(row.structure) } : {}),
    ...(row.visual_rules ? { visualRules: String(row.visual_rules) } : {}),
    ...(row.cta ? { cta: String(row.cta) } : {}),
    ...(row.source_url ? { sourceUrl: String(row.source_url) } : {}),
    ...(row.rights_note ? { rightsNote: String(row.rights_note) } : {}),
    active: Number(row.active) !== 0,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function normalizeFormat(value: unknown): BrandContentFormat {
  return ['image_text', 'short_video', 'live'].includes(String(value))
    ? String(value) as BrandContentFormat
    : 'short_video';
}

function normalizeTaskStatus(value: unknown): BrandContentTask['status'] {
  return ['draft', 'planned', 'ready', 'published'].includes(String(value))
    ? String(value) as BrandContentTask['status']
    : 'draft';
}

function defaultContentBrief(goal: BrandContentGoal, format: BrandContentFormat): string {
  if (format === 'live') {
    return goal === 'conversion'
      ? '锁人 → 场景与痛点 → 看数据决定留人或进品 → 产品证据 → 成交理由'
      : '锁人 → 场景与痛点 → 看数据决定留人或进品 → 单一互动动作';
  }
  if (goal === 'conversion') {
    return '目标人群识别 → 真实场景与痛点 → 产品方案与证据 → 对比/异议处理 → 购买理由';
  }
  return '3 秒钩子 → 痛点场景 → 证据/演示 → 一个 CTA';
}

function normalizeAssetStatus(value: unknown): BrandAssetStatus {
  return ['draft', 'scheduled', 'published', 'failed', 'archived'].includes(String(value))
    ? String(value) as BrandAssetStatus
    : 'draft';
}

function normalizeAttributionConfidence(value: unknown): BrandAttributionConfidence {
  return ['explicit_id', 'time_window', 'manual_confirmed', 'unlinked'].includes(String(value))
    ? String(value) as BrandAttributionConfidence
    : 'unlinked';
}

function normalizeExperimentVerdict(value: unknown): BrandExperimentVerdict {
  return ['validated', 'falsified', 'inconclusive'].includes(String(value))
    ? String(value) as BrandExperimentVerdict
    : 'inconclusive';
}

function mapContentTask(row: any): BrandContentTask {
  return {
    id: String(row.id),
    kitId: String(row.kit_id),
    title: String(row.title || ''),
    platform: String(row.platform || '通用'),
    goal: normalizeGoal(row.goal),
    format: normalizeFormat(row.format),
    ...(row.pattern_id ? { patternId: String(row.pattern_id) } : {}),
    brandRevision: Number(row.brand_revision) || 1,
    ...(row.audience ? { audience: String(row.audience) } : {}),
    ...(row.experiment_variable ? { experimentVariable: String(row.experiment_variable) } : {}),
    ...(row.brief ? { brief: String(row.brief) } : {}),
    status: normalizeTaskStatus(row.status),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function mapContentAsset(row: any): BrandContentAsset {
  return {
    id: String(row.id),
    kitId: String(row.kit_id),
    ...(row.task_id ? { taskId: String(row.task_id) } : {}),
    title: String(row.title || ''),
    platform: String(row.platform || '通用'),
    format: normalizeFormat(row.format),
    ...(row.platform_content_id ? { platformContentId: String(row.platform_content_id) } : {}),
    ...(row.content_url ? { contentUrl: String(row.content_url) } : {}),
    ...(row.file_path ? { filePath: String(row.file_path) } : {}),
    status: normalizeAssetStatus(row.status),
    publishedAt: row.published_at == null ? null : Number(row.published_at),
    ...(row.notes ? { notes: String(row.notes) } : {}),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function normalizePerfSource(value: unknown): BrandPerformanceSnapshot['source'] {
  return ['manual', 'csv', 'screenshot', 'api'].includes(String(value))
    ? String(value) as BrandPerformanceSnapshot['source']
    : 'manual';
}

function nonNegativeInt(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function mapPerformance(row: any): BrandPerformanceSnapshot {
  return {
    id: String(row.id),
    kitId: String(row.kit_id),
    ...(row.task_id ? { taskId: String(row.task_id) } : {}),
    ...(row.asset_id ? { assetId: String(row.asset_id) } : {}),
    platform: String(row.platform || '通用'),
    capturedAt: Number(row.captured_at) || 0,
    views: Number(row.views) || 0,
    completions: Number(row.completions) || 0,
    clicks: Number(row.clicks) || 0,
    orders: Number(row.orders) || 0,
    gmvCents: Number(row.gmv_cents) || 0,
    adSpendCents: Number(row.ad_spend_cents) || 0,
    refundCents: Number(row.refund_cents) || 0,
    source: normalizePerfSource(row.source),
    attributionConfidence: normalizeAttributionConfidence(row.attribution_confidence),
    ...(row.attribution_note ? { attributionNote: String(row.attribution_note) } : {}),
    ...(row.note ? { note: String(row.note) } : {}),
    createdAt: Number(row.created_at) || 0,
  };
}

function mapExperimentReview(row: any): BrandExperimentReview {
  return {
    id: String(row.id),
    kitId: String(row.kit_id),
    ...(row.task_id ? { taskId: String(row.task_id) } : {}),
    snapshotIds: parseJson<string[]>(row.snapshot_ids_json, []),
    verdict: normalizeExperimentVerdict(row.verdict),
    ...(row.validated_rule ? { validatedRule: String(row.validated_rule) } : {}),
    ...(row.falsified_hypothesis ? { falsifiedHypothesis: String(row.falsified_hypothesis) } : {}),
    ...(row.next_experiment ? { nextExperiment: String(row.next_experiment) } : {}),
    brandRevision: Number(row.brand_revision) || 1,
    createdAt: Number(row.created_at) || 0,
  };
}

export function computeBrandPerformance(snapshot: Pick<
  BrandPerformanceSnapshot,
  'views' | 'clicks' | 'orders' | 'gmvCents' | 'adSpendCents' | 'refundCents'
>): BrandPerformanceMetrics {
  const views = nonNegativeInt(snapshot.views);
  const clicks = nonNegativeInt(snapshot.clicks);
  const orders = nonNegativeInt(snapshot.orders);
  const gmv = nonNegativeInt(snapshot.gmvCents);
  const adSpend = nonNegativeInt(snapshot.adSpendCents);
  const refunds = nonNegativeInt(snapshot.refundCents);
  return {
    clickRate: views > 0 ? clicks / views : null,
    conversionRate: clicks > 0 ? orders / clicks : views > 0 ? orders / views : null,
    roas: adSpend > 0 ? gmv / adSpend : null,
    netRevenueCents: gmv - refunds,
  };
}

function getKitRow(userId: string, projectId: string): any | null {
  ensureBrandKitSchema();
  return db.prepare('SELECT * FROM brand_kit WHERE user_id = ? AND project_id = ?')
    .get(userId, projectId) || null;
}

function mapKit(row: any): BrandKit {
  const assets = db.prepare(
    'SELECT * FROM brand_kit_asset WHERE kit_id = ? ORDER BY updated_at DESC',
  ).all(row.id) as any[];
  const patterns = db.prepare(
    'SELECT * FROM brand_reference_pattern WHERE kit_id = ? ORDER BY active DESC, updated_at DESC',
  ).all(row.id) as any[];
  const contentTasks = db.prepare(
    'SELECT * FROM brand_content_task WHERE kit_id = ? ORDER BY updated_at DESC LIMIT 100',
  ).all(row.id) as any[];
  const contentAssets = db.prepare(
    'SELECT * FROM brand_content_asset WHERE kit_id = ? ORDER BY COALESCE(published_at, updated_at) DESC, updated_at DESC LIMIT 200',
  ).all(row.id) as any[];
  const performance = db.prepare(
    'SELECT * FROM brand_performance_snapshot WHERE kit_id = ? ORDER BY captured_at DESC, created_at DESC LIMIT 200',
  ).all(row.id) as any[];
  const experimentReviews = db.prepare(
    'SELECT * FROM brand_experiment_review WHERE kit_id = ? ORDER BY created_at DESC LIMIT 100',
  ).all(row.id) as any[];
  return {
    id: String(row.id),
    userId: String(row.user_id),
    projectId: String(row.project_id),
    ...(row.workspace_dir ? { workspaceDir: String(row.workspace_dir) } : {}),
    name: String(row.name || ''),
    brandName: String(row.brand_name || ''),
    positioning: String(row.positioning || ''),
    voice: String(row.voice || ''),
    values: parseJson<string[]>(row.values_json, []),
    forbiddenClaims: parseJson<string[]>(row.forbidden_claims_json, []),
    colors: parseJson<string[]>(row.colors_json, []),
    typography: parseJson<string[]>(row.typography_json, []),
    audience: parseJson<string[]>(row.audience_json, []),
    revision: Number(row.revision) || 1,
    assets: assets.map(mapAsset),
    patterns: patterns.map(mapPattern),
    contentTasks: contentTasks.map(mapContentTask),
    contentAssets: contentAssets.map(mapContentAsset),
    performance: performance.map(mapPerformance),
    experimentReviews: experimentReviews.map(mapExperimentReview),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function ensureKitForMutation(userId: string, projectId: string): { kit: BrandKit; created: boolean } {
  const existing = getBrandKit(userId, projectId);
  if (existing) return { kit: existing, created: false };
  return {
    kit: upsertBrandKit(userId, projectId, { name: '未命名品牌项目' }),
    created: true,
  };
}

function touchKitRevision(kitId: string): void {
  db.prepare('UPDATE brand_kit SET revision = revision + 1, updated_at = ? WHERE id = ?').run(Date.now(), kitId);
}

function touchKitUpdatedAt(kitId: string): void {
  db.prepare('UPDATE brand_kit SET updated_at = ? WHERE id = ?').run(Date.now(), kitId);
}

export function getBrandKit(userId: string, projectId: string): BrandKit | null {
  const project = text(projectId, 200);
  if (!project) return null;
  const row = getKitRow(userId, project);
  return row ? mapKit(row) : null;
}

/** 列出当前用户的品牌包摘要，供视觉创作 BrandKit 下拉选择（只读）。 */
export function listBrandKits(userId: string): Array<{ projectId: string; brandName: string; revision: number }> {
  ensureBrandKitSchema();
  const rows = db.prepare(
    'SELECT project_id, brand_name, revision FROM brand_kit WHERE user_id = ? ORDER BY updated_at DESC',
  ).all(userId) as Array<{ project_id: string; brand_name: string; revision: number }>;
  return rows.map((r) => ({ projectId: r.project_id, brandName: r.brand_name, revision: r.revision }));
}

export function getBrandKitByWorkspace(userId: string, workspaceDir: string): BrandKit | null {
  const workspace = normalizeWorkspaceDir(workspaceDir);
  if (!workspace) return null;
  ensureBrandKitSchema();
  const row = db.prepare(
    'SELECT * FROM brand_kit WHERE user_id = ? AND workspace_dir = ? ORDER BY updated_at DESC LIMIT 1',
  ).get(userId, workspace);
  return row ? mapKit(row) : null;
}

export function upsertBrandKit(userId: string, projectId: string, input: BrandKitInput): BrandKit {
  ensureBrandKitSchema();
  const project = text(projectId, 200);
  if (!project) throw new Error('projectId 必填');
  const normalized = normalizeBrandKitInput(input);
  const now = Date.now();
  const existing = getKitRow(userId, project);
  if (!existing) {
    const kitId = id('bk');
    db.prepare(
      `INSERT INTO brand_kit
        (id, user_id, project_id, workspace_dir, name, brand_name, positioning, voice,
         values_json, forbidden_claims_json, colors_json, typography_json, audience_json,
         revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      kitId, userId, project, normalized.workspaceDir ?? null,
      normalized.name, normalized.brandName, normalized.positioning, normalized.voice,
      JSON.stringify(normalized.values), JSON.stringify(normalized.forbiddenClaims),
      JSON.stringify(normalized.colors), JSON.stringify(normalized.typography),
      JSON.stringify(normalized.audience), now, now,
    );
  } else {
    db.prepare(
      `UPDATE brand_kit SET
         workspace_dir = COALESCE(?, workspace_dir), name = ?, brand_name = ?, positioning = ?, voice = ?,
         values_json = ?, forbidden_claims_json = ?, colors_json = ?,
         typography_json = ?, audience_json = ?, revision = revision + 1, updated_at = ?
       WHERE id = ?`,
    ).run(
      normalized.workspaceDir ?? null, normalized.name, normalized.brandName, normalized.positioning, normalized.voice,
      JSON.stringify(normalized.values), JSON.stringify(normalized.forbiddenClaims),
      JSON.stringify(normalized.colors), JSON.stringify(normalized.typography),
      JSON.stringify(normalized.audience), now, existing.id,
    );
  }
  return mapKit(getKitRow(userId, project)!);
}

export function addBrandAsset(userId: string, projectId: string, input: BrandAssetInput): BrandKit {
  const { kit, created } = ensureKitForMutation(userId, projectId);
  const normalized = normalizeBrandAssetInput(input);
  const now = Date.now();
  db.prepare(
    `INSERT INTO brand_kit_asset
      (id, kit_id, kind, name, file_path, source_url, license, license_scope, expires_at, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id('bka'), kit.id, normalized.kind, normalized.name,
    normalized.filePath ?? null, normalized.sourceUrl ?? null,
    normalized.license ?? null, normalized.licenseScope ?? null,
    normalized.expiresAt ?? null, normalized.notes ?? null, now, now,
  );
  if (!created) touchKitRevision(kit.id);
  return getBrandKit(userId, projectId)!;
}

export function removeBrandAsset(userId: string, projectId: string, assetId: string): BrandKit | null {
  const kit = getBrandKit(userId, projectId);
  if (!kit) return null;
  const result = db.prepare('DELETE FROM brand_kit_asset WHERE id = ? AND kit_id = ?').run(assetId, kit.id);
  if (result.changes > 0) touchKitRevision(kit.id);
  return getBrandKit(userId, projectId);
}

export function addBrandPattern(userId: string, projectId: string, input: BrandPatternInput): BrandKit {
  const { kit, created } = ensureKitForMutation(userId, projectId);
  const normalized = normalizeBrandPatternInput(input);
  const now = Date.now();
  db.prepare(
    `INSERT INTO brand_reference_pattern
      (id, kit_id, platform, goal, title, hook, structure, visual_rules, cta,
       source_url, rights_note, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id('brp'), kit.id, normalized.platform, normalized.goal, normalized.title,
    normalized.hook ?? null, normalized.structure ?? null, normalized.visualRules ?? null,
    normalized.cta ?? null, normalized.sourceUrl ?? null, normalized.rightsNote ?? null,
    normalized.active ? 1 : 0, now, now,
  );
  if (!created) touchKitRevision(kit.id);
  return getBrandKit(userId, projectId)!;
}

export function removeBrandPattern(userId: string, projectId: string, patternId: string): BrandKit | null {
  const kit = getBrandKit(userId, projectId);
  if (!kit) return null;
  const result = db.prepare('DELETE FROM brand_reference_pattern WHERE id = ? AND kit_id = ?').run(patternId, kit.id);
  if (result.changes > 0) touchKitRevision(kit.id);
  return getBrandKit(userId, projectId);
}

export function addBrandContentTask(userId: string, projectId: string, input: BrandContentTaskInput): BrandKit {
  const { kit, created } = ensureKitForMutation(userId, projectId);
  const title = text(input.title, 240);
  if (!title) throw new Error('内容任务标题必填');
  const patternId = text(input.patternId, 200);
  if (patternId && !kit.patterns.some((item) => item.id === patternId)) {
    throw new Error('所选内容规律卡不存在');
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO brand_content_task
      (id, kit_id, title, platform, goal, format, pattern_id, brand_revision,
       audience, experiment_variable, brief, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id('bct'), kit.id, title,
    text(input.platform, 80) || '通用',
    normalizeGoal(input.goal),
    normalizeFormat(input.format),
    patternId || null,
    kit.revision,
    text(input.audience, 1000) || null,
    text(input.experimentVariable, 1000) || null,
    text(input.brief, 4000) || defaultContentBrief(
      normalizeGoal(input.goal),
      normalizeFormat(input.format),
    ),
    normalizeTaskStatus(input.status),
    now, now,
  );
  if (!created) touchKitUpdatedAt(kit.id);
  return getBrandKit(userId, projectId)!;
}

export function removeBrandContentTask(userId: string, projectId: string, taskId: string): BrandKit | null {
  const kit = getBrandKit(userId, projectId);
  if (!kit) return null;
  const result = db.prepare('DELETE FROM brand_content_task WHERE id = ? AND kit_id = ?').run(taskId, kit.id);
  if (result.changes > 0) touchKitUpdatedAt(kit.id);
  return getBrandKit(userId, projectId);
}

export function addBrandContentAsset(
  userId: string,
  projectId: string,
  input: BrandContentAssetInput,
): BrandKit {
  const { kit, created } = ensureKitForMutation(userId, projectId);
  const title = text(input.title, 240);
  if (!title) throw new Error('内容资产标题必填');
  const taskId = text(input.taskId, 200);
  if (taskId && !kit.contentTasks.some((item) => item.id === taskId)) {
    throw new Error('关联的内容任务不存在');
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO brand_content_asset
      (id, kit_id, task_id, title, platform, format, platform_content_id,
       content_url, file_path, status, published_at, notes, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id('bca'),
    kit.id,
    taskId || null,
    title,
    text(input.platform, 80) || '通用',
    normalizeFormat(input.format),
    text(input.platformContentId, 240) || null,
    text(input.contentUrl, 1500) || null,
    text(input.filePath, 1500) || null,
    normalizeAssetStatus(input.status),
    normalizeTimestamp(input.publishedAt),
    text(input.notes, 2000) || null,
    now,
    now,
  );
  if (!created) touchKitUpdatedAt(kit.id);
  return getBrandKit(userId, projectId)!;
}

export function removeBrandContentAsset(userId: string, projectId: string, assetId: string): BrandKit | null {
  const kit = getBrandKit(userId, projectId);
  if (!kit) return null;
  db.transaction(() => {
    db.prepare(
      "UPDATE brand_performance_snapshot SET asset_id = NULL, attribution_confidence = CASE WHEN task_id IS NULL THEN 'unlinked' ELSE 'manual_confirmed' END, attribution_note = '内容资产已删除，关联已解除' WHERE kit_id = ? AND asset_id = ?",
    ).run(kit.id, assetId);
    db.prepare('DELETE FROM brand_content_asset WHERE id = ? AND kit_id = ?').run(assetId, kit.id);
    touchKitUpdatedAt(kit.id);
  })();
  return getBrandKit(userId, projectId);
}

export function addBrandPerformanceSnapshot(
  userId: string,
  projectId: string,
  input: BrandPerformanceInput,
): BrandKit {
  const { kit, created } = ensureKitForMutation(userId, projectId);
  const assetId = text(input.assetId, 200);
  const asset = assetId ? kit.contentAssets.find((item) => item.id === assetId) : null;
  if (assetId && !asset) throw new Error('关联的内容资产不存在');
  let taskId = text(input.taskId, 200);
  if (asset?.taskId) {
    if (taskId && taskId !== asset.taskId) throw new Error('内容资产与内容任务不匹配');
    taskId = asset.taskId;
  }
  if (taskId && !kit.contentTasks.some((item) => item.id === taskId)) {
    throw new Error('关联的内容任务不存在');
  }
  let attributionConfidence = normalizeAttributionConfidence(input.attributionConfidence);
  if (assetId && input.attributionConfidence == null) {
    attributionConfidence = 'explicit_id';
  } else if (!taskId) {
    attributionConfidence = 'unlinked';
  } else if (input.attributionConfidence == null) {
    attributionConfidence = 'manual_confirmed';
  } else if (attributionConfidence === 'explicit_id' && !assetId) {
    throw new Error('标记为 explicit_id 时必须关联内容资产');
  }
  const attributionNote = text(input.attributionNote, 1000)
    || (asset?.platformContentId && assetId
      ? `按作品 ID ${asset.platformContentId} 明确关联`
      : taskId
        ? attributionConfidence === 'time_window' ? '按发布时间窗口推断关联' : '人工确认关联'
        : '未关联到内容任务或内容资产');
  const capturedAt = normalizeTimestamp(input.capturedAt) || Date.now();
  const now = Date.now();
  db.prepare(
    `INSERT INTO brand_performance_snapshot
      (id, kit_id, task_id, asset_id, platform, captured_at, views, completions, clicks, orders,
       gmv_cents, ad_spend_cents, refund_cents, source, attribution_confidence,
       attribution_note, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id('bps'), kit.id, taskId || null, assetId || null,
    text(input.platform, 80) || '通用',
    capturedAt,
    nonNegativeInt(input.views),
    nonNegativeInt(input.completions),
    nonNegativeInt(input.clicks),
    nonNegativeInt(input.orders),
    nonNegativeInt(input.gmvCents),
    nonNegativeInt(input.adSpendCents),
    nonNegativeInt(input.refundCents),
    normalizePerfSource(input.source),
    attributionConfidence,
    attributionNote,
    text(input.note, 2000) || null,
    now,
  );
  if (!created) touchKitUpdatedAt(kit.id);
  return getBrandKit(userId, projectId)!;
}

export function removeBrandPerformanceSnapshot(userId: string, projectId: string, snapshotId: string): BrandKit | null {
  const kit = getBrandKit(userId, projectId);
  if (!kit) return null;
  const result = db.prepare('DELETE FROM brand_performance_snapshot WHERE id = ? AND kit_id = ?').run(snapshotId, kit.id);
  if (result.changes > 0) touchKitUpdatedAt(kit.id);
  return getBrandKit(userId, projectId);
}

export function addBrandExperimentReview(
  userId: string,
  projectId: string,
  input: BrandExperimentReviewInput,
): BrandKit {
  const { kit } = ensureKitForMutation(userId, projectId);
  const taskId = text(input.taskId, 200);
  if (taskId && !kit.contentTasks.some((item) => item.id === taskId)) {
    throw new Error('复盘关联的内容任务不存在');
  }
  const snapshotIds = textList(input.snapshotIds, 100)
    .filter((item) => kit.performance.some((snapshot) => snapshot.id === item));
  const verdict = normalizeExperimentVerdict(input.verdict);
  const validatedRule = text(input.validatedRule, 2000);
  const falsifiedHypothesis = text(input.falsifiedHypothesis, 2000);
  const nextExperiment = text(input.nextExperiment, 2000);
  if (!validatedRule && !falsifiedHypothesis && !nextExperiment) {
    throw new Error('复盘至少填写已验证规律、已证伪假设或下一次实验之一');
  }
  db.prepare(
    `INSERT INTO brand_experiment_review
      (id, kit_id, task_id, snapshot_ids_json, verdict, validated_rule,
       falsified_hypothesis, next_experiment, brand_revision, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id('ber'),
    kit.id,
    taskId || null,
    JSON.stringify(snapshotIds),
    verdict,
    validatedRule || null,
    falsifiedHypothesis || null,
    nextExperiment || null,
    kit.revision + 1,
    Date.now(),
  );
  touchKitRevision(kit.id);
  return getBrandKit(userId, projectId)!;
}

export function removeBrandExperimentReview(
  userId: string,
  projectId: string,
  reviewId: string,
): BrandKit | null {
  const kit = getBrandKit(userId, projectId);
  if (!kit) return null;
  const result = db.prepare(
    'DELETE FROM brand_experiment_review WHERE id = ? AND kit_id = ?',
  ).run(reviewId, kit.id);
  if (result.changes > 0) touchKitUpdatedAt(kit.id);
  return getBrandKit(userId, projectId);
}

export interface BrandPerformanceCsvInput {
  csv?: unknown;
  platform?: unknown;
  timeWindowHours?: unknown;
  defaultTaskId?: unknown;
}

export interface BrandPerformanceImportResult {
  imported: number;
  skipped: number;
  errors: string[];
  warnings: string[];
  snapshots: BrandPerformanceSnapshot[];
  kit: BrandKit;
}

function parseCsvRows(raw: unknown): string[][] {
  const source = String(raw ?? '').replace(/^\uFEFF/, '');
  if (!source.trim()) throw new Error('CSV 内容为空');
  if (source.length > 2 * 1024 * 1024) throw new Error('CSV 超过 2MB 上限');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(cell);
      if (row.some((item) => item.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error('CSV 存在未闭合的引号');
  row.push(cell);
  if (row.some((item) => item.trim() !== '')) rows.push(row);
  return rows;
}

const CSV_HEADER_ALIASES: Record<string, string> = {
  assetid: 'assetId',
  '内容资产id': 'assetId',
  '内容资产': 'assetId',
  taskid: 'taskId',
  '任务id': 'taskId',
  '内容任务id': 'taskId',
  platformcontentid: 'platformContentId',
  '作品id': 'platformContentId',
  '平台作品id': 'platformContentId',
  '内容id': 'platformContentId',
  contenturl: 'contentUrl',
  '内容链接': 'contentUrl',
  '作品链接': 'contentUrl',
  platform: 'platform',
  '平台': 'platform',
  capturedat: 'capturedAt',
  '采集时间': 'capturedAt',
  '日期': 'capturedAt',
  '时间': 'capturedAt',
  views: 'views',
  '播放': 'views',
  '曝光': 'views',
  '播放量': 'views',
  completions: 'completions',
  '完播': 'completions',
  '完播量': 'completions',
  clicks: 'clicks',
  '点击': 'clicks',
  '点击量': 'clicks',
  orders: 'orders',
  '订单': 'orders',
  '订单数': 'orders',
  gmvcents: 'gmvCents',
  '成交额分': 'gmvCents',
  gmv: 'gmvYuan',
  gmvyuan: 'gmvYuan',
  '成交额': 'gmvYuan',
  '成交金额': 'gmvYuan',
  adspendcents: 'adSpendCents',
  '广告花费分': 'adSpendCents',
  adspend: 'adSpendYuan',
  adspendyuan: 'adSpendYuan',
  '广告花费': 'adSpendYuan',
  '消耗': 'adSpendYuan',
  refundcents: 'refundCents',
  '退款分': 'refundCents',
  refund: 'refundYuan',
  refunds: 'refundYuan',
  refundyuan: 'refundYuan',
  '退款': 'refundYuan',
  '退款金额': 'refundYuan',
  note: 'note',
  '备注': 'note',
};

function normalizeCsvHeader(value: string): string {
  return String(value || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[（）()]/g, '');
}

function csvNumber(value: unknown): number {
  const normalized = String(value ?? '')
    .trim()
    .replace(/[¥￥$,，\s]/g, '')
    .replace(/%$/, '');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function csvTimestamp(value: unknown): number | null {
  const normalized = String(value ?? '').trim();
  if (!normalized) return null;
  const numeric = Number(normalized);
  if (Number.isFinite(numeric) && numeric > 0) return normalizeTimestamp(numeric);
  return normalizeTimestamp(normalized);
}

/**
 * 批量导入内容表现 CSV。
 *
 * 关联优先级：
 * 1. 显式 assetId / platformContentId → explicit_id；
 * 2. 显式 taskId → manual_confirmed；
 * 3. 同平台已发布内容资产在时间窗内且唯一命中 → time_window；
 * 4. 其余保留未关联，不伪造归因。
 */
export function importBrandPerformanceCsv(
  userId: string,
  projectId: string,
  input: BrandPerformanceCsvInput,
): BrandPerformanceImportResult {
  const { kit } = ensureKitForMutation(userId, projectId);
  const rows = parseCsvRows(input.csv);
  if (rows.length < 2) throw new Error('CSV 至少需要表头和一行数据');
  if (rows.length > 501) throw new Error('单次最多导入 500 行，请分批导入');
  const headers = rows[0].map((header) => (
    CSV_HEADER_ALIASES[normalizeCsvHeader(header)]
    || CSV_HEADER_ALIASES[normalizeCsvHeader(header).replace(/_/g, '')]
    || ''
  ));
  if (!headers.some(Boolean)) throw new Error('CSV 表头未识别到支持的字段');

  const defaultPlatform = text(input.platform, 80);
  const defaultTaskId = text(input.defaultTaskId, 200);
  const requestedWindow = Number(input.timeWindowHours);
  const timeWindowHours = Number.isFinite(requestedWindow) && requestedWindow > 0
    ? Math.min(720, requestedWindow)
    : 72;
  const beforeIds = new Set(kit.performance.map((item) => item.id));
  const errors: string[] = [];
  const warnings: string[] = [];
  let imported = 0;
  let skipped = 0;

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const record: Record<string, string> = {};
    headers.forEach((key, index) => {
      if (key) record[key] = String(row[index] ?? '').trim();
    });
    const lineNo = rowIndex + 1;
    if (!Object.values(record).some(Boolean)) {
      skipped += 1;
      continue;
    }

    const platform = record.platform || defaultPlatform;
    if (!platform) {
      errors.push(`第 ${lineNo} 行缺少平台`);
      skipped += 1;
      continue;
    }
    const capturedAt = csvTimestamp(record.capturedAt) || Date.now();
    let asset = record.assetId
      ? kit.contentAssets.find((item) => item.id === record.assetId) || null
      : null;
    if (record.assetId && !asset) {
      errors.push(`第 ${lineNo} 行内容资产不存在：${record.assetId}`);
      skipped += 1;
      continue;
    }
    if (!asset && record.platformContentId) {
      const matches = kit.contentAssets.filter((item) =>
        item.platform === platform && item.platformContentId === record.platformContentId);
      if (matches.length === 1) asset = matches[0];
      else if (matches.length > 1) warnings.push(`第 ${lineNo} 行作品 ID 命中多个内容资产，未自动关联`);
    }

    let taskId = record.taskId || defaultTaskId || asset?.taskId || '';
    if (taskId && !kit.contentTasks.some((item) => item.id === taskId)) {
      errors.push(`第 ${lineNo} 行内容任务不存在：${taskId}`);
      skipped += 1;
      continue;
    }
    if (!asset && !taskId) {
      const windowMs = timeWindowHours * 60 * 60 * 1000;
      const candidates = kit.contentAssets.filter((item) => (
        item.platform === platform
        && item.status === 'published'
        && item.publishedAt != null
        && Math.abs(item.publishedAt - capturedAt) <= windowMs
      ));
      if (candidates.length === 1) {
        asset = candidates[0];
        taskId = asset.taskId || '';
      } else if (candidates.length > 1) {
        warnings.push(`第 ${lineNo} 行时间窗命中 ${candidates.length} 条内容资产，未自动关联`);
      }
    }

    let attributionConfidence: BrandAttributionConfidence = 'unlinked';
    if (asset) attributionConfidence = record.assetId || record.platformContentId ? 'explicit_id' : 'time_window';
    else if (taskId) attributionConfidence = 'manual_confirmed';
    try {
      addBrandPerformanceSnapshot(userId, projectId, {
        taskId: taskId || undefined,
        assetId: asset?.id,
        platform,
        capturedAt,
        views: csvNumber(record.views),
        completions: csvNumber(record.completions),
        clicks: csvNumber(record.clicks),
        orders: csvNumber(record.orders),
        gmvCents: record.gmvCents != null && record.gmvCents !== ''
          ? Math.round(csvNumber(record.gmvCents))
          : Math.round(csvNumber(record.gmvYuan) * 100),
        adSpendCents: record.adSpendCents != null && record.adSpendCents !== ''
          ? Math.round(csvNumber(record.adSpendCents))
          : Math.round(csvNumber(record.adSpendYuan) * 100),
        refundCents: record.refundCents != null && record.refundCents !== ''
          ? Math.round(csvNumber(record.refundCents))
          : Math.round(csvNumber(record.refundYuan) * 100),
        source: 'csv',
        attributionConfidence,
        attributionNote: attributionConfidence === 'explicit_id'
          ? `CSV 按${record.assetId ? '内容资产 ID' : `作品 ID ${record.platformContentId}`}明确关联`
          : attributionConfidence === 'time_window'
            ? `CSV 按 ${timeWindowHours} 小时时间窗唯一匹配`
            : attributionConfidence === 'manual_confirmed'
              ? 'CSV 指定内容任务'
              : 'CSV 未找到可确认的内容关联',
        note: record.note || `CSV 第 ${lineNo} 行`,
      });
      imported += 1;
    } catch (error) {
      errors.push(`第 ${lineNo} 行导入失败：${(error as Error).message}`);
      skipped += 1;
    }
  }

  const finalKit = getBrandKit(userId, projectId)!;
  return {
    imported,
    skipped,
    errors,
    warnings,
    snapshots: finalKit.performance.filter((item) => !beforeIds.has(item.id)),
    kit: finalKit,
  };
}

export function buildBrandKitPrompt(kit: BrandKit | null): string {
  if (!kit) return '';
  const now = Date.now();
  const lines = [
    `## 当前项目品牌素材包（BrandKit v${kit.revision}）`,
    `- 项目：${kit.name}${kit.brandName ? ` · 品牌：${kit.brandName}` : ''}`,
    ...(kit.positioning ? [`- 定位：${kit.positioning}`] : []),
    ...(kit.voice ? [`- 品牌口吻：${kit.voice}`] : []),
    ...(kit.values.length ? [`- 品牌价值观：${kit.values.join('；')}`] : []),
    ...(kit.audience.length ? [`- 目标客群/痛点：${kit.audience.join('；')}`] : []),
    ...(kit.colors.length ? [`- 品牌色：${kit.colors.join('；')}`] : []),
    ...(kit.typography.length ? [`- 字体与排版：${kit.typography.join('；')}`] : []),
    ...(kit.forbiddenClaims.length ? [`- 禁用表达与宣称红线：${kit.forbiddenClaims.join('；')}`] : []),
  ];
  if (kit.assets.length) {
    lines.push('- 素材：');
    for (const asset of kit.assets.slice(0, 30)) {
      const expired = asset.expiresAt != null && asset.expiresAt <= now;
      lines.push(
        `  - ${asset.name}（${asset.kind}）`
        + (asset.filePath ? ` · 路径 ${asset.filePath}` : '')
        + (asset.sourceUrl ? ` · 来源 ${asset.sourceUrl}` : '')
        + (asset.license ? ` · 授权 ${asset.license}` : ' · 未登记授权')
        + (asset.licenseScope ? `（${asset.licenseScope}）` : '')
        + (expired ? ' · 已过期，禁止用于新内容' : ''),
      );
    }
  }
  if (kit.patterns.length) {
    lines.push('- 有效内容规律卡：');
    for (const pattern of kit.patterns.filter((item) => item.active).slice(0, 12)) {
      lines.push(
        `  - [${pattern.platform}/${pattern.goal}] ${pattern.title}`
        + (pattern.hook ? `；钩子：${pattern.hook}` : '')
        + (pattern.structure ? `；结构：${pattern.structure}` : '')
        + (pattern.cta ? `；CTA：${pattern.cta}` : '')
        + (pattern.rightsNote ? `；权利边界：${pattern.rightsNote}` : ''),
      );
    }
  }
  if (kit.contentTasks.length) {
    lines.push('- 内容任务：');
    for (const task of kit.contentTasks.slice(0, 12)) {
      const pattern = kit.patterns.find((item) => item.id === task.patternId);
      lines.push(
        `  - [${task.status}] ${task.title} · ${task.platform}/${task.goal}/${task.format}`
        + ` · 使用 BrandKit v${task.brandRevision}`
        + (pattern ? ` · 规律卡 ${pattern.title}` : '')
        + (task.experimentVariable ? ` · 本次实验变量：${task.experimentVariable}` : ''),
      );
    }
  }
  if (kit.contentAssets.length) {
    lines.push('- 内容资产：');
    for (const asset of kit.contentAssets.slice(0, 12)) {
      const task = kit.contentTasks.find((item) => item.id === asset.taskId);
      lines.push(
        `  - [${asset.status}] ${asset.title} · ${asset.platform}/${asset.format}`
        + (asset.platformContentId ? ` · 作品 ID ${asset.platformContentId}` : '')
        + (asset.contentUrl ? ` · 链接 ${asset.contentUrl}` : '')
        + (task ? ` · 任务 ${task.title}` : ''),
      );
    }
  }
  if (kit.performance.length) {
    lines.push('- 最近经营反馈：');
    for (const snapshot of kit.performance.slice(0, 6)) {
      const metrics = computeBrandPerformance(snapshot);
      const task = kit.contentTasks.find((item) => item.id === snapshot.taskId);
      const asset = kit.contentAssets.find((item) => item.id === snapshot.assetId);
      lines.push(
        `  - ${snapshot.platform}${asset ? ` · 内容 ${asset.title}` : ''}${task ? ` · 任务 ${task.title}` : ''}`
        + ` · 播放 ${snapshot.views} / 点击 ${snapshot.clicks} / 订单 ${snapshot.orders}`
        + (metrics.clickRate != null ? ` · 点击率 ${(metrics.clickRate * 100).toFixed(1)}%` : '')
        + (metrics.conversionRate != null ? ` · 成交率 ${(metrics.conversionRate * 100).toFixed(1)}%` : '')
        + (metrics.roas != null ? ` · ROAS ${metrics.roas.toFixed(2)}` : '')
        + ` · 来源 ${snapshot.source}`
        + ` · 关联 ${snapshot.attributionConfidence}`,
      );
    }
  }
  if (kit.experimentReviews.length) {
    lines.push('- 最近经营复盘：');
    for (const review of kit.experimentReviews.slice(0, 8)) {
      lines.push(
        `  - [${review.verdict}] v${review.brandRevision}`
        + (review.validatedRule ? ` · 已验证：${review.validatedRule}` : '')
        + (review.falsifiedHypothesis ? ` · 已证伪：${review.falsifiedHypothesis}` : '')
        + (review.nextExperiment ? ` · 下一实验：${review.nextExperiment}` : ''),
      );
    }
  }
  lines.push(
    '使用纪律：事实、价格、成分、资质和宣称必须来自本素材包或用户本轮输入；未登记授权或已过期素材不得用于新内容。'
    + '规律卡只用于提炼结构，必须重新选题、重写表达并使用授权素材，不复制原片、原声、肖像或品牌标识。',
  );
  return lines.join('\n');
}

export function buildBrandKitPromptForConversation(userId: string, conversationId: string): string {
  const conv = db.prepare('SELECT id, source_meta_json FROM conversation WHERE id = ? AND user_id = ?')
    .get(conversationId, userId) as { id?: string; source_meta_json?: string | null } | undefined;
  if (!conv?.id) return '';
  const meta = parseJson<Record<string, unknown>>(conv.source_meta_json, {});
  const projectId = text(meta.shopProjectId, 200) || String(conv.id);
  const byProject = getBrandKit(userId, projectId);
  if (byProject) return buildBrandKitPrompt(byProject);
  return buildBrandKitPromptForContext(userId, { conversationId });
}

export function buildBrandKitPromptForContext(
  userId: string,
  opts: { conversationId?: string | null; workspaceDir?: string | null } = {},
): string {
  if (opts.conversationId) {
    const conv = db.prepare('SELECT id, source_meta_json FROM conversation WHERE id = ? AND user_id = ?')
      .get(opts.conversationId, userId) as { id?: string; source_meta_json?: string | null } | undefined;
    if (conv?.id) {
      const meta = parseJson<Record<string, unknown>>(conv.source_meta_json, {});
      const projectId = text(meta.shopProjectId, 200) || String(conv.id);
      const byProject = getBrandKit(userId, projectId);
      if (byProject) return buildBrandKitPrompt(byProject);
    }
  }
  if (opts.workspaceDir) {
    const byWorkspace = getBrandKitByWorkspace(userId, opts.workspaceDir);
    if (byWorkspace) return buildBrandKitPrompt(byWorkspace);
  }
  return '';
}

/** 测试隔离用：下次访问重新建表。 */
export function __resetBrandKitSchemaForTest(): void {
  schemaReady = false;
}
