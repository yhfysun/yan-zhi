// @yan-zhi/shared - 游戏工作室领域类型（tasks/game-studio-self-developed/plan.md §3.3）
//
// 稳定契约先于实现：本项目/版本/证据/模板的类型是服务端存储、Agent 工具面和
// UI 三方共用的唯一事实来源。纯类型 + normalize 校验器，无 IO，可单测。
// 与 drama/production.ts 同一套约定：schemaVersion 先行，字段收敛在 normalize 里做。

export const GAME_PROJECT_SCHEMA_VERSION = 1 as const;

export type GameProjectStatus = 'draft' | 'building' | 'verified' | 'published' | 'failed';
export type GameRuntimeKind = 'canvas2d' | 'three3d' | 'external-unity' | 'external-unreal';
export type GameOrientation = 'landscape' | 'portrait';

export interface GameProjectManifest {
  schemaVersion: typeof GAME_PROJECT_SCHEMA_VERSION;
  id: string;
  title: string;
  runtime: GameRuntimeKind;
  orientation: GameOrientation;
  entry: string;
  status: GameProjectStatus;
  createdAt: number;
  updatedAt: number;
  currentRevision: number;
}

export interface GameProjectRevision {
  projectId: string;
  revision: number;
  parentRevision: number | null;
  summary: string;
  filesHash: string;
  createdAt: number;
}

export type GameEvidenceKind =
  | 'validate'
  | 'simulate'
  | 'groundTruth'
  | 'playtest'
  | 'visual'
  | 'performance'
  | 'cover'
  | 'trailer';
export type GameEvidenceStatus = 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';

export interface GameEvidenceDiagnostic {
  code: string;
  message: string;
  file?: string;
  line?: number;
}

export interface GameEvidence {
  id: string;
  projectId: string;
  revision: number;
  kind: GameEvidenceKind;
  status: GameEvidenceStatus;
  inputHash: string;
  artifacts: string[];
  diagnostics: GameEvidenceDiagnostic[];
  createdAt: number;
}

export type GameKnowledgeRuleKind = 'skill' | 'fact';
export type GameKnowledgeBoundary = 'exact' | 'simplified' | 'fictionalised';

export interface GameKnowledgeRule {
  id: string;
  kind: GameKnowledgeRuleKind;
  statement: string;
  misconception?: string;
  source: string;
  boundary: GameKnowledgeBoundary;
  boundaryNote?: string;
  mechanic?: string;
  verification?: string;
  dependsOn?: string[];
}

export interface GameKnowledgeMap {
  version: 1;
  goal: string;
  rules: GameKnowledgeRule[];
}

export type GameGroundTruthRuleStatus = 'passed' | 'failed';

export interface GameGroundTruthRuleResult {
  ruleId: string;
  status: GameGroundTruthRuleStatus;
  seeds: number[];
  informedScore: number;
  misconceptionScore: number;
  gapRatio: number;
  informedTags: string[];
  misconceptionTags: string[];
  /** informed 策略在各 seed 的终局（'won' / 'lost' …），用于判定规则是否“决定结局” */
  informedStatuses?: string[];
  /** 误区策略在各 seed 的终局；与 informedStatuses 全等说明违反规则不改变胜负（规则是装饰） */
  misconceptionStatuses?: string[];
  /** 违反该规则是否改变了可观察结局（对齐 Game-Anything groundTruth “删规则结局必须变”） */
  decisive?: boolean;
  diagnostics: string[];
}

export interface GameGroundTruthReport {
  version: 1;
  projectId: string;
  revision: number;
  seed: number;
  generatedAt: number;
  ok: boolean;
  rules: GameGroundTruthRuleResult[];
}

// ===== 人机共用训练环境（对标 Game-Anything 的 ga.json / Gymnasium 环境契约）=====
// 纯声明类型，存于工程内 design/env.json（文件，非 DB，避免 schema 迁移）。

export interface GameEnvAction {
  /** 传给 step() 的动作值（数值输入模板用 0/1/2…，字符串模板用动作 id） */
  id: string | number;
  label?: string;
}

export interface GameEnvTier {
  id: string;
  seeds: number[];
}

export interface GameEnvManifest {
  version: 1;
  goal: string;
  actionSpace: GameEnvAction[];
  /** 可观察字段名（供 Agent 侧观测对齐） */
  observationFields?: string[];
  /** 难度分档，每档一组固定种子 */
  difficultyTiers: GameEnvTier[];
  /** 训练/留出划分：按 tier id；留出档用于测泛化 */
  split?: { train: string[]; heldout: string[] };
  /** 同种子同动作序列是否可复现 */
  deterministic?: boolean;
}

export interface GameArenaPolicyResult {
  policy: 'random' | 'greedy' | 'informed';
  trainWinRate: number;
  heldoutWinRate: number;
  episodes: number;
}

export interface GameArenaReport {
  version: 1;
  projectId: string;
  revision: number;
  generatedAt: number;
  status: 'passed' | 'failed' | 'pending';
  /** 留出集上 informed 相对最强基线的净胜率差（mastery 代理） */
  mastery: number;
  /** 留出集上 informed 相对最强基线是否显著更强 */
  masteryConfirmed: boolean;
  /** informed 胜率落在 20–80% 的难度档（有效训练区间） */
  difficultyWindow: string[];
  policies: GameArenaPolicyResult[];
  diagnostics: GameEvidenceDiagnostic[];
}

export interface GameAssetProvenance {
  source: string;
  license: string;
  author: string;
  modifications?: string;
}

/** 素材登记：无许可信息的资产不能进入发布构建（plan.md Task 7.1） */
export interface GameAssetRecord {
  id: string;
  projectId: string;
  path: string;
  kind: 'image' | 'audio' | 'font' | 'model' | 'video' | 'other';
  size: number;
  provenance: GameAssetProvenance | null;
  createdAt: number;
}

export type GameBuildStatus = 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';

export interface GameBuildRecord {
  id: string;
  projectId: string;
  revision: number;
  status: GameBuildStatus;
  artifacts: string[];
  manifestHash: string;
  error?: string;
  createdAt: number;
}

export type GamePublicationTarget = 'local' | 'web-zip' | 'wechat-minigame' | 'douyin-minigame' | 'taptap' | 'itchio' | string;
export type GamePublicationStatus = 'queued' | 'running' | 'published' | 'failed' | 'rolled-back';

export interface GamePublicationRecord {
  id: string;
  projectId: string;
  revision: number;
  buildId: string;
  target: GamePublicationTarget;
  status: GamePublicationStatus;
  createdAt: number;
}

export interface GameTemplateProvenance {
  source: string;
  license: string;
  author: string;
  modifications?: string;
}

/**
 * 模板登记：缺少 source/license/author 的模板拒绝注册（ADR-0002 / plan.md Task 4.1）。
 * 模板源只读，Remix 后创建独立工程。
 */
export interface GameTemplateRecord {
  id: string;
  title: string;
  description: string;
  runtime: GameRuntimeKind;
  orientation: GameOrientation;
  entry: string;
  provenance: GameTemplateProvenance;
  builtin: boolean;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface NewGameProjectInput {
  title: string;
  runtime: GameRuntimeKind;
  orientation: GameOrientation;
  entry?: string;
}

const GAME_RUNTIME_KINDS: readonly GameRuntimeKind[] = ['canvas2d', 'three3d', 'external-unity', 'external-unreal'];
const GAME_PROJECT_STATUSES: readonly GameProjectStatus[] = ['draft', 'building', 'verified', 'published', 'failed'];
const GAME_EVIDENCE_KINDS: readonly GameEvidenceKind[] = [
  'validate', 'simulate', 'groundTruth', 'playtest', 'visual', 'performance', 'cover', 'trailer',
];
const GAME_EVIDENCE_STATUSES: readonly GameEvidenceStatus[] = ['queued', 'running', 'passed', 'failed', 'cancelled'];

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function trimOr(value: unknown, fallback: string, max = 200): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return fallback;
  return text.length > max ? text.slice(0, max) : text;
}

function positiveInt(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** 入口文件规范化：限制在工程内相对路径，禁止绝对路径与穿越 */
export function normalizeGameEntryPath(value: unknown, fallback = 'index.html'): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : fallback;
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || /^[a-zA-Z]:/.test(normalized)) return fallback;
  return normalized;
}

/** 项目清单收敛：任何字段非法都回落安全默认，调用方拿到的永远是合法 manifest */
export function normalizeGameManifest(input: Partial<GameProjectManifest> & Pick<GameProjectManifest, 'id'>): GameProjectManifest {
  const now = Date.now();
  return {
    schemaVersion: GAME_PROJECT_SCHEMA_VERSION,
    id: input.id,
    title: trimOr(input.title, '未命名游戏', 120),
    runtime: oneOf(input.runtime, GAME_RUNTIME_KINDS, 'canvas2d'),
    orientation: oneOf(input.orientation, ['landscape', 'portrait'] as const, 'landscape'),
    entry: normalizeGameEntryPath(input.entry),
    status: oneOf(input.status, GAME_PROJECT_STATUSES, 'draft'),
    createdAt: positiveInt(input.createdAt, now),
    updatedAt: positiveInt(input.updatedAt, now),
    currentRevision: positiveInt(input.currentRevision, 0),
  };
}

/** 证据收敛：kind/status 非法回落 failed（宁可展示失败也不冒充通过） */
export function normalizeGameEvidence(input: Partial<GameEvidence> & Pick<GameEvidence, 'id' | 'projectId' | 'revision' | 'kind'>): GameEvidence {
  return {
    id: input.id,
    projectId: input.projectId,
    revision: positiveInt(input.revision, 0),
    kind: oneOf(input.kind, GAME_EVIDENCE_KINDS, 'validate'),
    status: oneOf(input.status, GAME_EVIDENCE_STATUSES, 'failed'),
    inputHash: trimOr(input.inputHash, '', 128),
    artifacts: Array.isArray(input.artifacts) ? input.artifacts.filter((a): a is string => typeof a === 'string' && a.length > 0).slice(0, 100) : [],
    diagnostics: Array.isArray(input.diagnostics)
      ? input.diagnostics.slice(0, 200).map((d) => ({
          code: trimOr((d as GameEvidenceDiagnostic)?.code, 'UNKNOWN', 64),
          message: trimOr((d as GameEvidenceDiagnostic)?.message, '', 2000),
          file: (d as GameEvidenceDiagnostic)?.file ? trimOr((d as GameEvidenceDiagnostic).file, '', 500) : undefined,
          line: Number.isFinite(Number((d as GameEvidenceDiagnostic)?.line)) ? Number((d as GameEvidenceDiagnostic).line) : undefined,
        }))
      : [],
    createdAt: positiveInt(input.createdAt, Date.now()),
  };
}

/** 模板许可校验：provenance 三要素缺一即拒绝（Task 0.2 验收测试对应实现） */
export function validateGameTemplateProvenance(provenance: Partial<GameTemplateProvenance> | null | undefined): { ok: true } | { ok: false; reason: string } {
  if (!provenance || typeof provenance !== 'object') return { ok: false, reason: '缺少 provenance' };
  if (!provenance.source || !provenance.source.trim()) return { ok: false, reason: '缺少 provenance.source' };
  if (!provenance.license || !provenance.license.trim()) return { ok: false, reason: '缺少 provenance.license' };
  if (!provenance.author || !provenance.author.trim()) return { ok: false, reason: '缺少 provenance.author' };
  return { ok: true };
}
