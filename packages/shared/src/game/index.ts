// @yan-zhi/shared - 游戏工作室领域类型（tasks/game-studio-self-developed/plan.md §3.3）
//
// 稳定契约先于实现：本项目/版本/证据/模板的类型是服务端存储、Agent 工具面和
// UI 三方共用的唯一事实来源。纯类型 + normalize 校验器，无 IO，可单测。
// 与 drama/production.ts 同一套约定：schemaVersion 先行，字段收敛在 normalize 里做。

export * from './platform';
export * from './ad-bridge';

export const GAME_PROJECT_SCHEMA_VERSION = 1 as const;

export type GameProjectStatus = 'draft' | 'building' | 'verified' | 'published' | 'failed';
export type GameRuntimeKind =
  | 'canvas2d'
  | 'three3d'
  | 'external-cocos'
  | 'external-godot'
  | 'external-unity'
  | 'external-unreal';
export type GameEngineKind = 'canvas' | 'three' | 'cocos' | 'godot' | 'unity' | 'unreal';
export type GameTargetId =
  | 'web'
  | 'wechat-minigame'
  | 'alipay-minigame'
  | 'steam-windows'
  | 'steam-linux'
  | 'steam-macos';
export type GameTargetStatus =
  | 'not-configured'
  | 'configured'
  | 'building'
  | 'built'
  | 'preflight-failed'
  | 'ready-to-upload'
  | 'uploaded-dev'
  | 'in-review'
  | 'published'
  | 'failed';
export type GameOrientation = 'landscape' | 'portrait';

export interface GameAdPlacement {
  kind: 'rewarded' | 'interstitial' | 'banner';
  adUnitId?: string;
  adUnitIdRef?: string;
  enabled?: boolean;
}

export interface GameTargetProfile {
  orientation?: GameOrientation;
  appId?: string;
  appIdRef?: string;
  subpackages?: boolean;
  remoteResourceUrl?: string;
  steamAppId?: string;
  steamDepotId?: string;
  steamBranch?: string;
  adPlacements?: GameAdPlacement[];
}

export interface GameProjectTarget {
  id: GameTargetId;
  status: GameTargetStatus;
  profile: GameTargetProfile;
  lastBuildId?: string;
  lastError?: string;
  updatedAt?: number;
}

export interface GameProjectManifest {
  schemaVersion: typeof GAME_PROJECT_SCHEMA_VERSION;
  id: string;
  title: string;
  runtime: GameRuntimeKind;
  /** 统一引擎标识；runtime 为兼容旧工程/旧服务继续保留。 */
  engine: GameEngineKind;
  /** 一个工程可配置多个发布目标，彼此状态独立。 */
  targets: GameProjectTarget[];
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
  /** 该素材是否由 AI 生成/绘制（Steam 等平台上架需 AI 披露）。默认 false。 */
  aiGenerated?: boolean;
  /**
   * AI 披露说明（对标 create-game-assets 的 Steam AI disclosure 纪律）：
   * 预生成素材还是运行时实时生成、用了什么工具、玩家可见性。aiGenerated=true 时必填。
   */
  aiDisclosure?: string;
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
  target?: string;
  outputDir?: string;
  toolVersions?: Record<string, string>;
  error?: string;
  createdAt: number;
}

export type GameReleaseAction = 'build' | 'upload-dev' | 'preview' | 'submit-review' | 'release';
export type GameReleaseOperationStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'blocked';

export interface GameReleaseOperation {
  id: string;
  projectId: string;
  buildId?: string;
  target: string;
  action: GameReleaseAction;
  status: GameReleaseOperationStatus;
  logPath?: string;
  externalRef?: string;
  error?: string;
  details: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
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
  engine?: GameEngineKind;
  targets?: GameProjectTarget[];
  orientation: GameOrientation;
  entry?: string;
}

const GAME_RUNTIME_KINDS: readonly GameRuntimeKind[] = [
  'canvas2d', 'three3d', 'external-cocos', 'external-godot', 'external-unity', 'external-unreal',
];
export const GAME_ENGINE_KINDS: readonly GameEngineKind[] = ['canvas', 'three', 'cocos', 'godot', 'unity', 'unreal'];
export const GAME_TARGET_IDS: readonly GameTargetId[] = [
  'web', 'wechat-minigame', 'alipay-minigame', 'steam-windows', 'steam-linux', 'steam-macos',
];
const GAME_TARGET_STATUSES: readonly GameTargetStatus[] = [
  'not-configured', 'configured', 'building', 'built', 'preflight-failed',
  'ready-to-upload', 'uploaded-dev', 'in-review', 'published', 'failed',
];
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

export function gameEngineOfRuntime(runtime: GameRuntimeKind): GameEngineKind {
  if (runtime === 'canvas2d') return 'canvas';
  if (runtime === 'three3d') return 'three';
  if (runtime === 'external-cocos') return 'cocos';
  if (runtime === 'external-godot') return 'godot';
  if (runtime === 'external-unity') return 'unity';
  return 'unreal';
}

/** runtime 是兼容旧代码/存储的粗粒度运行器标识；两侧必须指向同一个权威引擎。 */
export function isGameRuntimeCompatibleWithEngine(runtime: GameRuntimeKind, engine: GameEngineKind): boolean {
  return gameEngineOfRuntime(runtime) === engine;
}

/** 推理/建工程时可只给 engine，由它反推应写入的兼容 runtime。 */
export function gameRuntimeOfEngine(engine: GameEngineKind): GameRuntimeKind {
  if (engine === 'canvas') return 'canvas2d';
  if (engine === 'three') return 'three3d';
  if (engine === 'cocos') return 'external-cocos';
  if (engine === 'godot') return 'external-godot';
  if (engine === 'unity') return 'external-unity';
  return 'external-unreal';
}

export function defaultGameTargetIdsForEngine(engine: GameEngineKind): GameTargetId[] {
  if (engine === 'canvas' || engine === 'three') return ['web'];
  if (engine === 'cocos') return ['web', 'wechat-minigame', 'alipay-minigame', 'steam-windows'];
  if (engine === 'godot') return ['web', 'steam-windows', 'steam-linux', 'steam-macos'];
  if (engine === 'unity') return ['steam-windows', 'steam-linux', 'steam-macos'];
  return ['steam-windows'];
}

function normalizeAdPlacements(value: unknown): GameAdPlacement[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const placements: GameAdPlacement[] = [];
  const seen = new Set<string>();
  for (const raw of value.slice(0, 20)) {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Partial<GameAdPlacement>;
    if (item.kind !== 'rewarded' && item.kind !== 'interstitial' && item.kind !== 'banner') continue;
    const key = `${item.kind}:${item.adUnitId || item.adUnitIdRef || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    placements.push({
      kind: item.kind,
      ...(typeof item.adUnitId === 'string' && item.adUnitId.trim() ? { adUnitId: item.adUnitId.trim().slice(0, 120) } : {}),
      ...(typeof item.adUnitIdRef === 'string' && item.adUnitIdRef.trim() ? { adUnitIdRef: item.adUnitIdRef.trim().slice(0, 200) } : {}),
      ...(item.enabled !== undefined ? { enabled: !!item.enabled } : {}),
    });
  }
  return placements.length ? placements : undefined;
}

export function normalizeGameTargetProfile(input: unknown): GameTargetProfile {
  const raw = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Partial<GameTargetProfile>;
  const profile: GameTargetProfile = {};
  if (raw.orientation === 'landscape' || raw.orientation === 'portrait') profile.orientation = raw.orientation;
  if (typeof raw.appId === 'string' && raw.appId.trim()) profile.appId = raw.appId.trim().slice(0, 120);
  if (typeof raw.appIdRef === 'string' && raw.appIdRef.trim()) profile.appIdRef = raw.appIdRef.trim().slice(0, 200);
  if (raw.subpackages !== undefined) profile.subpackages = !!raw.subpackages;
  if (typeof raw.remoteResourceUrl === 'string' && raw.remoteResourceUrl.trim()) {
    const url = raw.remoteResourceUrl.trim();
    if (/^https?:\/\//i.test(url)) profile.remoteResourceUrl = url.slice(0, 500);
  }
  if (typeof raw.steamAppId === 'string' && raw.steamAppId.trim()) profile.steamAppId = raw.steamAppId.trim().slice(0, 64);
  if (typeof raw.steamDepotId === 'string' && raw.steamDepotId.trim()) profile.steamDepotId = raw.steamDepotId.trim().slice(0, 64);
  if (typeof raw.steamBranch === 'string' && raw.steamBranch.trim()) profile.steamBranch = raw.steamBranch.trim().slice(0, 120);
  const adPlacements = normalizeAdPlacements(raw.adPlacements);
  if (adPlacements) profile.adPlacements = adPlacements;
  return profile;
}

export function normalizeGameTarget(input: unknown): GameProjectTarget | null {
  const raw = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Partial<GameProjectTarget>;
  if (!GAME_TARGET_IDS.includes(raw.id as GameTargetId)) return null;
  return {
    id: raw.id as GameTargetId,
    status: oneOf(raw.status, GAME_TARGET_STATUSES, 'not-configured'),
    profile: normalizeGameTargetProfile(raw.profile),
    ...(typeof raw.lastBuildId === 'string' && raw.lastBuildId.trim() ? { lastBuildId: raw.lastBuildId.trim().slice(0, 120) } : {}),
    ...(typeof raw.lastError === 'string' && raw.lastError.trim() ? { lastError: raw.lastError.trim().slice(0, 2000) } : {}),
    ...(Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0 ? { updatedAt: Number(raw.updatedAt) } : {}),
  };
}

export function normalizeGameTargets(input: unknown, engine: GameEngineKind): GameProjectTarget[] {
  const items = Array.isArray(input) ? input : [];
  const byId = new Map<GameTargetId, GameProjectTarget>();
  for (const raw of items) {
    const target = normalizeGameTarget(raw);
    if (target && !byId.has(target.id)) byId.set(target.id, target);
  }
  if (byId.size === 0) {
    for (const id of defaultGameTargetIdsForEngine(engine)) {
      byId.set(id, { id, status: 'not-configured', profile: {} });
    }
  }
  return [...byId.values()];
}

/** 项目清单收敛：任何字段非法都回落安全默认，调用方拿到的永远是合法 manifest */
export function normalizeGameManifest(input: Partial<GameProjectManifest> & Pick<GameProjectManifest, 'id'>): GameProjectManifest {
  const now = Date.now();
  const runtime = oneOf(input.runtime, GAME_RUNTIME_KINDS, 'canvas2d');
  const engine = oneOf(input.engine, GAME_ENGINE_KINDS, gameEngineOfRuntime(runtime));
  return {
    schemaVersion: GAME_PROJECT_SCHEMA_VERSION,
    id: input.id,
    title: trimOr(input.title, '未命名游戏', 120),
    runtime,
    engine,
    targets: normalizeGameTargets(input.targets, engine),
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
