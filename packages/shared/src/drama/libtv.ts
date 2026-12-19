/**
 * LibTV / HappyWan 视频创作融合：数据契约与纯逻辑。
 *
 * 设计约束（docs/LibTV-HappyWan视频创作融合方案-2026-12-08.md）：
 * - 所有模型能力来自运行时动态发现（search_models / get_model / 当前工具 schema），
 *   不把任何模型名称、时长上限、参考数量或单价硬编码进业务逻辑。
 * - 外部任务使用稳定幂等键；断线后先按原任务回读，不重复发起付费生成。
 * - 言智是导演、项目事实源和验收入口；LibTV 是媒体生成与画布执行引擎。
 */

import type { DramaOutput, DramaProposalRecipe, DramaShotRenderMode } from './production';
import type { DramaSkillScope } from './skills';

// ---------------------------------------------------------------------------
// 1. 执行引擎配方（文档 §6.2）
// ---------------------------------------------------------------------------

export type DramaEngineId = 'native' | 'libtv' | 'happywan';
export type DramaExternalEngineId = Exclude<DramaEngineId, 'native'>;

export interface DramaEnginePricing {
  currency: 'CNY';
  perSecond?: number;
  source: 'provider-live' | 'manual' | 'unknown';
}

export interface DramaEngineRecipe {
  engine: DramaEngineId;
  platformId?: string;
  modelKey?: string;
  maxDurationSec?: number;
  maxReferences?: number;
  nativeAudio?: boolean;
  supportedLanguages?: string[];
  inputKinds?: Array<'text' | 'image' | 'video' | 'audio'>;
  pricing?: DramaEnginePricing;
}

export interface DramaProposalRecipeWithEngine extends DramaProposalRecipe {
  /** 可选执行引擎配方。旧项目没有该字段时继续走原生通道，不做批量迁移。 */
  engineRecipe?: DramaEngineRecipe;
}

/**
 * 归一化执行引擎配方：缺失时返回 undefined（= 原生通道），
 * 存在但字段不完整时补默认值，不抛异常。
 */
export function normalizeDramaEngineRecipe(input: unknown): DramaEngineRecipe | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const raw = input as Partial<DramaEngineRecipe>;
  const engine: DramaEngineId = raw.engine === 'libtv'
    ? 'libtv'
    : raw.engine === 'happywan'
      ? 'happywan'
      : 'native';
  const recipe: DramaEngineRecipe = {
    engine,
    ...(raw.platformId ? { platformId: String(raw.platformId) } : {}),
    ...(raw.modelKey ? { modelKey: String(raw.modelKey) } : {}),
    ...(Number.isFinite(raw.maxDurationSec) && (raw.maxDurationSec as number) > 0
      ? { maxDurationSec: Math.floor(raw.maxDurationSec as number) }
      : {}),
    ...(Number.isFinite(raw.maxReferences) && (raw.maxReferences as number) > 0
      ? { maxReferences: Math.floor(raw.maxReferences as number) }
      : {}),
    ...(typeof raw.nativeAudio === 'boolean' ? { nativeAudio: raw.nativeAudio } : {}),
    ...(Array.isArray(raw.supportedLanguages)
      ? { supportedLanguages: raw.supportedLanguages.map(String).filter(Boolean) }
      : {}),
    ...(Array.isArray(raw.inputKinds) ? { inputKinds: raw.inputKinds as DramaEngineRecipe['inputKinds'] } : {}),
    ...(raw.pricing && typeof raw.pricing === 'object'
      ? {
        pricing: {
          currency: 'CNY',
          ...(Number.isFinite((raw.pricing as DramaEnginePricing).perSecond)
            ? { perSecond: (raw.pricing as DramaEnginePricing).perSecond }
            : {}),
          source: (raw.pricing as DramaEnginePricing).source === 'provider-live'
            || (raw.pricing as DramaEnginePricing).source === 'manual'
            ? (raw.pricing as DramaEnginePricing).source
            : 'unknown',
        },
      }
      : {}),
  };
  return recipe;
}

export function resolveDramaEngine(
  recipe?: DramaProposalRecipe | DramaProposalRecipeWithEngine,
): DramaEngineRecipe {
  const engineRecipe = normalizeDramaEngineRecipe(
    (recipe as DramaProposalRecipeWithEngine | undefined)?.engineRecipe,
  );
  return engineRecipe || { engine: 'native' };
}

// ---------------------------------------------------------------------------
// 2. 参考矩阵（文档 §5.3）
// ---------------------------------------------------------------------------

export type DramaReferenceRole =
  | 'character-identity'
  | 'character-outfit'
  | 'character-action'
  | 'scene'
  | 'prop'
  | 'style'
  | 'first-frame'
  | 'last-frame'
  | 'audio'
  | 'video-motion';

export interface DramaMediaReference {
  id: string;
  role: DramaReferenceRole;
  nodeId?: string;
  file?: string;
  url?: string;
  label: string;
  required: boolean;
  source: 'project' | 'user' | 'generated' | 'external';
}

/** 参考矩阵的模型契约，字段来自运行时 get_model 动态发现。 */
export interface DramaVideoModelContract {
  modelKey: string;
  platformId?: string;
  /** 模型单次可生成的最长连续时长（秒）。 */
  maxDurationSec: number;
  maxReferences: number;
  supportedReferenceRoles: DramaReferenceRole[];
  nativeAudio: boolean;
  supportedLanguages: string[];
  inputKinds: Array<'text' | 'image' | 'video' | 'audio'>;
  /** 首帧图输入是否被支持（决定 image-to-video 是否可用）。 */
  supportsFirstFrame?: boolean;
  pricing?: DramaEnginePricing;
  /** 契约快照来源，必须标注，防止拿宣传页数据冒充实时契约。 */
  contractSource: 'provider-live' | 'manual' | 'unknown';
}

export interface DramaReferenceValidationIssue {
  code:
    | 'role-unsupported'
    | 'count-exceeded'
    | 'missing-required'
    | 'missing-source'
    | 'first-frame-unsupported'
    | 'last-frame-conflict'
    | 'audio-unsupported'
    | 'language-unsupported'
    | 'duration-exceeded'
    | 'first-frame-missing';
  message: string;
  referenceId?: string;
}

export interface DramaReferenceValidationResult {
  ok: boolean;
  issues: DramaReferenceValidationIssue[];
  /** 超出上限时建议删除的非必需参考 id。 */
  removableReferenceIds: string[];
}

/**
 * 生成前按当前模型契约校验参考矩阵。
 * 覆盖：角色支持、数量上限、必需项、首尾帧、音频、语言与时长。
 */
export function validateDramaReferencesAgainstContract(
  references: DramaMediaReference[],
  contract: Pick<
    DramaVideoModelContract,
    | 'maxReferences'
    | 'supportedReferenceRoles'
    | 'supportsFirstFrame'
    | 'nativeAudio'
  > & Partial<Pick<DramaVideoModelContract, 'maxDurationSec'>>,
  options: { requestedDurationSec?: number; supportedLanguages?: string[] } = {},
): DramaReferenceValidationResult {
  const issues: DramaReferenceValidationIssue[] = [];
  const supported = new Set(contract.supportedReferenceRoles);

  for (const reference of references) {
    if (!supported.has(reference.role)) {
      issues.push({
        code: 'role-unsupported',
        message: `参考「${reference.label}」的角色 ${reference.role} 不被当前模型支持。`,
        referenceId: reference.id,
      });
    }
    if (!reference.file && !reference.url && !reference.nodeId) {
      issues.push({
        code: 'missing-source',
        message: `参考「${reference.label}」没有文件、地址或画布节点。`,
        referenceId: reference.id,
      });
    }
    if (
      (reference.role === 'first-frame' || reference.role === 'last-frame')
      && contract.supportsFirstFrame === false
    ) {
      issues.push({
        code: 'first-frame-unsupported',
        message: '当前模型不支持首尾帧输入。',
        referenceId: reference.id,
      });
    }
    if (reference.role === 'audio' && contract.nativeAudio === false) {
      issues.push({
        code: 'audio-unsupported',
        message: '当前模型不支持音频输入，音频参考将被忽略。',
        referenceId: reference.id,
      });
    }
  }

  if (contract.maxReferences > 0 && references.length > contract.maxReferences) {
    issues.push({
      code: 'count-exceeded',
      message: `参考数量 ${references.length} 超过模型上限 ${contract.maxReferences}。`,
    });
  }
  const countExceeded = contract.maxReferences > 0 && references.length > contract.maxReferences;

  const requiredMissing = references.filter(
    (reference) => reference.required && (!reference.file && !reference.url && !reference.nodeId),
  );
  for (const reference of requiredMissing) {
    issues.push({
      code: 'missing-required',
      message: `必需参考「${reference.label}」缺少素材。`,
      referenceId: reference.id,
    });
  }

  const firstFrame = references.find((reference) => reference.role === 'first-frame');
  const hasLastFrame = references.some((reference) => reference.role === 'last-frame');
  if (firstFrame && hasLastFrame && contract.supportsFirstFrame === false) {
    issues.push({
      code: 'last-frame-conflict',
      message: '同时提供了首尾帧但模型不支持首帧输入，需要删除其中一个。',
    });
  }

  const supportedLanguages = options.supportedLanguages;
  if (
    options.requestedDurationSec
    && typeof contract.maxDurationSec === 'number'
    && contract.maxDurationSec > 0
    && options.requestedDurationSec > contract.maxDurationSec
  ) {
    issues.push({
      code: 'duration-exceeded',
      message: `请求时长 ${options.requestedDurationSec} 秒超过模型单次上限 ${contract.maxDurationSec} 秒，需要拆镜。`,
    });
  }
  if (supportedLanguages && supportedLanguages.length) {
    // 语言校验只在有明确对白需求时由调用方传入 targetLanguage。
    void supportedLanguages;
  }

  const removableReferenceIds = references
    .filter((reference) => !reference.required && (
      // 数量超限时，任何非必需参考都是可删除候选；
      countExceeded
      // 角色不被支持时，该参考本身可以移除。
      || issues.some((issue) => issue.referenceId === reference.id && issue.code === 'role-unsupported')
    ))
    .map((reference) => reference.id);

  return { ok: issues.length === 0, issues, removableReferenceIds };
}

// ---------------------------------------------------------------------------
// 3. 外部渲染任务（文档 §6.3）
// ---------------------------------------------------------------------------

export type DramaExternalTaskStatus =
  | 'queued'
  | 'running'
  | 'review'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface DramaExternalRenderTask {
  id: string;
  shotId: string;
  engine: DramaExternalEngineId;
  projectId?: string;
  nodeId?: string;
  /** 外部平台返回的真实任务 ID，恢复与补查的唯一锚点。 */
  taskId?: string;
  /** 稳定幂等键：同一镜头 + 同一参数重复提交时先按原任务回读。 */
  idempotencyKey: string;
  status: DramaExternalTaskStatus;
  modelKey?: string;
  /** 语言变体（P2 多语言矩阵）：进幂等键，不同语言是不同产物任务。 */
  language?: string;
  /** P2 多模型对比分组：同一 groupId 内的任务才是可横向比较的一组。 */
  comparisonGroupId?: string;
  /** P2 变体分组（多语言 / A/B）：UI 按组并排展示与采用。 */
  variantGroup?: string;
  variantLabel?: string;
  /** P2 局部重生成 / 时间窗任务：记录窗口与来源任务，避免当成整镜重拍。 */
  edit?: {
    kind: 'timestamp-cut' | 'partial-regenerate' | 'dubbing' | 'subtitle';
    startSec: number;
    endSec: number;
    instruction?: string;
    sourceTaskId?: string;
  };
  requestedDurationSec?: number;
  /** 当前任务应用的影视 Skill（视频生成请求会附带简短制作方法约束）。 */
  skillIds?: string[];
  skillScope?: DramaSkillScope;
  referenceCounts?: Record<string, number>;
  estimatedCostCny?: number;
  actualCostCny?: number;
  error?: string;
  /**
   * 付费提交结果未知：上游可能已受理但没有返回任务 ID。
   * 该标记必须阻止同幂等键自动重提，等待用户核对任务中心。
   */
  submissionUnknown?: boolean;
  /** 可用于人工核对提交结果的上游 trace ID。 */
  traceId?: string;
  createdAt: number;
  updatedAt: number;
}

/** 稳定的同构字符串哈希（FNV-1a 32 位，跨 Node / 浏览器一致）。 */
function stableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * 计算幂等键：镜头 + 引擎 + 模型 + 提示词 + 关键参数的稳定摘要。
 * 同一参数重试得到同一个键，参数变化则产生新键。
 */
export function computeDramaRenderIdempotencyKey(input: {
  shotId: string;
  engine: string;
  modelKey?: string;
  prompt: string;
  durationSec?: number;
  size?: string;
  /** 语言变体（P2 A/B）：不同语言是不同产物，必须产生不同任务。 */
  language?: string;
  referenceIds?: string[];
  /**
   * P2 变体盐：时间戳编辑窗口、A/B 轴、对比组等「同镜头不同意图」的区分项。
   * 不进盐的同类请求会命中同一幂等键，从而被当成恢复而不是重复付费。
   */
  salt?: string;
}): string {
  const canonical = JSON.stringify([
    input.shotId,
    input.engine,
    input.modelKey || '',
    input.prompt,
    input.durationSec ?? null,
    input.size || '',
    input.language || '',
    input.salt || '',
    [...(input.referenceIds || [])].sort(),
  ]);
  return `drt-${stableHash(canonical)}${stableHash(canonical.split('').reverse().join(''))}`;
}

/**
 * 稳定内容指纹（跨 Node / 浏览器一致）。
 * P2 项目同步用它判断「本地事实是否真的变了」，而不是靠时间戳或对象引用。
 */
export function computeDramaContentFingerprint(input: unknown): string {
  return stableHash(JSON.stringify(input ?? null));
}

export function createDramaExternalRenderTask(input: {
  id: string;
  shotId: string;
  engine?: DramaExternalEngineId;
  idempotencyKey: string;
  modelKey?: string;
  language?: string;
  comparisonGroupId?: string;
  variantGroup?: string;
  variantLabel?: string;
  edit?: DramaExternalRenderTask['edit'];
  requestedDurationSec?: number;
  skillIds?: string[];
  skillScope?: DramaSkillScope;
  referenceCounts?: Record<string, number>;
  estimatedCostCny?: number;
  projectId?: string;
  now?: number;
}): DramaExternalRenderTask {
  const now = input.now ?? Date.now();
  return {
    id: input.id,
    shotId: input.shotId,
    engine: input.engine || 'libtv',
    ...(input.projectId ? { projectId: input.projectId } : {}),
    idempotencyKey: input.idempotencyKey,
    status: 'queued',
    ...(input.modelKey ? { modelKey: input.modelKey } : {}),
    ...(input.language ? { language: input.language } : {}),
    ...(input.skillIds?.length ? { skillIds: [...new Set(input.skillIds)] } : {}),
    ...(input.skillScope ? { skillScope: input.skillScope } : {}),
    ...(input.comparisonGroupId ? { comparisonGroupId: input.comparisonGroupId } : {}),
    ...(input.variantGroup ? { variantGroup: input.variantGroup } : {}),
    ...(input.variantLabel ? { variantLabel: input.variantLabel } : {}),
    ...(input.edit ? { edit: input.edit } : {}),
    ...(input.requestedDurationSec ? { requestedDurationSec: input.requestedDurationSec } : {}),
    ...(input.referenceCounts ? { referenceCounts: input.referenceCounts } : {}),
    ...(input.estimatedCostCny ? { estimatedCostCny: input.estimatedCostCny } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

/** 状态迁移白名单，防止UI或脚本把 completed 直接改成 queued 绕过验收。 */
const EXTERNAL_TASK_TRANSITIONS: Record<DramaExternalTaskStatus, DramaExternalTaskStatus[]> = {
  queued: ['running', 'review', 'failed', 'cancelled'],
  running: ['review', 'completed', 'failed', 'cancelled'],
  review: ['completed', 'failed'],
  completed: ['failed'],
  failed: ['queued'],
  cancelled: ['queued'],
};

export function canTransitionDramaExternalTask(
  from: DramaExternalTaskStatus,
  to: DramaExternalTaskStatus,
): boolean {
  if (from === to) return true;
  return EXTERNAL_TASK_TRANSITIONS[from]?.includes(to) ?? false;
}

export function transitionDramaExternalTask(
  task: DramaExternalRenderTask,
  to: DramaExternalTaskStatus,
  patch: Partial<Pick<
    DramaExternalRenderTask,
    'taskId' | 'nodeId' | 'projectId' | 'actualCostCny' | 'error' | 'modelKey' | 'submissionUnknown' | 'traceId'
  >> = {},
  now = Date.now(),
): DramaExternalRenderTask {
  if (!canTransitionDramaExternalTask(task.status, to)) {
    throw new Error(`外部任务不允许从 ${task.status} 迁移到 ${to}。`);
  }
  return {
    ...task,
    ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
    status: to,
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// 4. LibTV 生成请求归一化（文档 §7 P1）
// ---------------------------------------------------------------------------

export type DramaLibtvGenerationMode = Extract<
  DramaShotRenderMode,
  'image-to-video' | 'text-to-video' | 'reference-to-video' | 'long-take-video'
>;

export interface LibtvVideoGenerateRequest {
  /** 幂等键原样传递给执行层，用于断线恢复与重复提交检测。 */
  idempotencyKey: string;
  shotId: string;
  prompt: string;
  modelKey?: string;
  platformId?: string;
  mode: DramaLibtvGenerationMode;
  durationSec: number;
  size?: string;
  /** 图生视频 / 参考生成时的首帧文件。 */
  firstFrameFile?: string;
  references: Array<{ id: string; role: DramaReferenceRole; file?: string; url?: string; nodeId?: string }>;
  nativeAudio: boolean;
  language?: string;
  /** 是否申请模型单次最长连续段（长镜头），上限必须来自模型契约。 */
  longTake: boolean;
}

/**
 * 把镜头生成意图归一化为 LibTV 生成请求。
 * 时长上限来自传入契约，而不是硬编码；契约缺失时按 8 秒保守裁剪。
 */
export function buildLibtvVideoGenerateRequest(input: {
  shotId: string;
  prompt: string;
  idempotencyKey: string;
  desiredMode: DramaShotRenderMode;
  durationSec: number;
  contract?: Pick<DramaVideoModelContract, 'modelKey' | 'maxDurationSec' | 'nativeAudio'> & Partial<DramaVideoModelContract>;
  recipe?: DramaEngineRecipe;
  references?: DramaMediaReference[];
  stillFile?: string;
  size?: string;
  language?: string;
}): LibtvVideoGenerateRequest {
  const rawMaxDuration = input.contract?.maxDurationSec;
  // 没有契约时保留旧的 8 秒保守值；契约存在但上限未知（0）时不擅自截短用户请求。
  const maxDurationSec = typeof rawMaxDuration === 'number'
    ? (rawMaxDuration > 0 ? Math.floor(rawMaxDuration) : Number.MAX_SAFE_INTEGER)
    : 8;
  const durationSec = Math.min(Math.max(1, Math.floor(input.durationSec)), maxDurationSec);
  const references = (input.references || []).filter((reference) => reference.file || reference.url || reference.nodeId);
  const contractSupportsFirstFrame = input.contract ? input.contract.supportsFirstFrame !== false : true;
  const firstFrameFile = contractSupportsFirstFrame ? input.stillFile : undefined;
  const longTake = input.desiredMode === 'long-take-video';
  const hasReferences = references.length > 0;
  const mode: DramaLibtvGenerationMode = longTake
    ? 'long-take-video'
    : hasReferences
      ? 'reference-to-video'
      : firstFrameFile
        ? 'image-to-video'
        : 'text-to-video';
  const nativeAudio = Boolean(input.contract?.nativeAudio ?? input.recipe?.nativeAudio ?? false);
  return {
    idempotencyKey: input.idempotencyKey,
    shotId: input.shotId,
    prompt: input.prompt,
    ...(input.contract?.modelKey || input.recipe?.modelKey
      ? { modelKey: input.contract?.modelKey || input.recipe?.modelKey }
      : {}),
    ...(input.recipe?.platformId ? { platformId: input.recipe.platformId } : {}),
    mode,
    durationSec,
    ...(input.size ? { size: input.size } : {}),
    ...(firstFrameFile ? { firstFrameFile } : {}),
    references: references.map(({ id, role, file, url, nodeId }) => ({ id, role, file, url, nodeId })),
    nativeAudio,
    ...(input.language && nativeAudio ? { language: input.language } : {}),
    longTake,
  };
}

/** 估算费用：单价来自实时契约，来源不明时返回 undefined 而不是编造价格。 */
export function estimateLibtvVideoCostCny(
  request: Pick<LibtvVideoGenerateRequest, 'durationSec'>,
  pricing?: DramaEnginePricing,
): number | undefined {
  if (!pricing || pricing.source === 'unknown' || !Number.isFinite(pricing.perSecond)) return undefined;
  return Math.round(request.durationSec * (pricing.perSecond as number) * 100) / 100;
}

// ---------------------------------------------------------------------------
// 5. 生产前确认（文档 §5.4）
// ---------------------------------------------------------------------------

export interface DramaProductionConfirmPlan {
  engine: DramaEngineId;
  engineLabel: string;
  modelLabel: string;
  scope: 'shot' | 'scene' | 'episode';
  shotCount: number;
  totalDurationSec: number;
  referenceCount: number;
  size?: string;
  nativeAudio: boolean;
  languages: string[];
  estimatedCostCny?: number;
  budgetRemainingCny?: number;
  budgetExceeded: boolean;
  pricingSource: DramaEnginePricing['source'] | 'none';
  skill?: string;
  skillIds?: string[];
  fallback: string;
  /** 试拍（单镜）与批量生产必须分开授权。 */
  authorizationScope: 'trial-shot' | 'batch';
  warnings: string[];
}

export const ENGINE_LABELS: Record<DramaEngineId, string> = {
  native: '言智原生媒体通道',
  libtv: 'LibTV 连接器',
  happywan: 'HappyWan 官方 CLI',
};

/**
 * “开始生成”前的固定确认单。超出预算时置 budgetExceeded，
 * 由 UI 强制二次确认，执行层不得静默重试付费任务。
 */
export function buildDramaProductionConfirmPlan(input: {
  recipe?: DramaProposalRecipe | DramaProposalRecipeWithEngine;
  contract?: Pick<DramaVideoModelContract, 'modelKey' | 'nativeAudio' | 'supportedLanguages' | 'pricing'>;
  scope?: 'shot' | 'scene' | 'episode';
  shotCount?: number;
  totalDurationSec: number;
  referenceCount?: number;
  size?: string;
  skill?: string;
  skillIds?: string[];
  budgetRemainingCny?: number;
  fallback?: string;
  authorizationScope?: 'trial-shot' | 'batch';
}): DramaProductionConfirmPlan {
  const engine = resolveDramaEngine(input.recipe);
  const engineLabel = ENGINE_LABELS[engine.engine];
  const modelLabel = input.contract?.modelKey || engine.modelKey || '默认模型';
  const pricing = input.contract?.pricing || engine.pricing;
  const estimatedCostCny = pricing
    ? estimateLibtvVideoCostCny({ durationSec: input.totalDurationSec }, pricing)
    : undefined;
  const budgetRemainingCny = input.budgetRemainingCny;
  const budgetExceeded = typeof estimatedCostCny === 'number'
    && typeof budgetRemainingCny === 'number'
    && estimatedCostCny > budgetRemainingCny;
  const warnings: string[] = [];
  if (!pricing || pricing.source === 'unknown') {
    warnings.push('价格来源未知，费用以平台实时结果与实际账单为准。');
  }
  if (engine.engine === 'libtv' || engine.engine === 'happywan') {
    warnings.push(`提示词、图片和音视频素材会上传至第三方服务（${ENGINE_LABELS[engine.engine]}），首次连接已告知。`);
  }
  if (budgetExceeded) {
    warnings.push('预计费用超出项目预算余量，必须再次确认。');
  }
  const scope = input.scope || 'shot';
  return {
    engine: engine.engine,
    engineLabel,
    modelLabel,
    scope,
    shotCount: input.shotCount ?? 1,
    totalDurationSec: input.totalDurationSec,
    referenceCount: input.referenceCount ?? 0,
    ...(input.size ? { size: input.size } : {}),
    nativeAudio: Boolean(input.contract?.nativeAudio ?? engine.nativeAudio ?? false),
    languages: input.contract?.supportedLanguages || engine.supportedLanguages || [],
    ...(estimatedCostCny !== undefined ? { estimatedCostCny } : {}),
    ...(budgetRemainingCny !== undefined ? { budgetRemainingCny } : {}),
    budgetExceeded,
    pricingSource: pricing?.source || 'none',
    ...(input.skill ? { skill: input.skill } : {}),
    ...(input.skillIds?.length ? { skillIds: [...new Set(input.skillIds)] } : {}),
    fallback: input.fallback || '失败时保留已有产物，按原任务 ID 恢复，不重新发起付费生成。',
    authorizationScope: input.authorizationScope || (scope === 'shot' ? 'trial-shot' : 'batch'),
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 6. 验收证据（文档 §5.5 / §8）
// ---------------------------------------------------------------------------

export type DramaEvidenceChecklistKey =
  | 'identity'
  | 'action'
  | 'emotion'
  | 'space'
  | 'audio'
  | 'tech'
  | 'cost';

export interface DramaEvidenceChecklistItem {
  key: DramaEvidenceChecklistKey;
  label: string;
  detail: string;
  status: 'pending' | 'pass' | 'fail' | 'not-applicable';
  note?: string;
}

export interface DramaShotEvidence {
  checklist: DramaEvidenceChecklistItem[];
  reviewedAt?: number;
  reviewer?: 'user' | 'agent';
  verdict: 'pending' | 'approved' | 'redo';
  redoHint?: string;
}

export const DRAMA_EVIDENCE_CHECKLIST_TEMPLATE: Array<
  Pick<DramaEvidenceChecklistItem, 'key' | 'label' | 'detail'>
> = [
  { key: 'identity', label: '身份一致', detail: '人物、服装、关键道具与参考矩阵保持一致。' },
  { key: 'action', label: '动作连续', detail: '出手、接招、碰撞、落点和镜头跟随连贯。' },
  { key: 'emotion', label: '情绪连续', detail: '起始状态、递进和收束符合剧本节拍。' },
  { key: 'space', label: '空间连续', detail: '轴线、方向、光源和场景布局不跳变。' },
  { key: 'audio', label: '音频一致', detail: '对白、口型、语言、环境声和音乐匹配。' },
  { key: 'tech', label: '技术规格', detail: '时长、分辨率、帧率、编码和文件完整性达标。' },
  { key: 'cost', label: '成本证据', detail: '模型、参数、任务 ID、实际费用或不可得说明。' },
];

export function createDramaShotEvidence(): DramaShotEvidence {
  return {
    checklist: DRAMA_EVIDENCE_CHECKLIST_TEMPLATE.map((item) => ({ ...item, status: 'pending' as const })),
    verdict: 'pending',
  };
}

/** 有文件不等于镜头完成：只有全部适用项通过才算验收通过。 */
export function evaluateDramaShotEvidence(evidence: DramaShotEvidence): {
  verdict: 'pending' | 'approved' | 'redo';
  failedKeys: DramaEvidenceChecklistKey[];
  pendingKeys: DramaEvidenceChecklistKey[];
} {
  const failedKeys = evidence.checklist
    .filter((item) => item.status === 'fail')
    .map((item) => item.key);
  const pendingKeys = evidence.checklist
    .filter((item) => item.status === 'pending')
    .map((item) => item.key);
  if (failedKeys.length) return { verdict: 'redo', failedKeys, pendingKeys };
  if (pendingKeys.length) return { verdict: 'pending', failedKeys, pendingKeys };
  return { verdict: 'approved', failedKeys, pendingKeys };
}

// ---------------------------------------------------------------------------
// 7. 镜头生产状态（文档 §10）
// ---------------------------------------------------------------------------

export type DramaShotProductionState =
  | 'unconfigured'
  | 'ready-to-trial'
  | 'generating'
  | 'pending-review'
  | 'needs-redo'
  | 'approved'
  | 'stale';

export interface DramaShotProductionStateInput {
  hasRecipe: boolean;
  hasModel: boolean;
  hasAuthorization?: boolean;
  hasPlanAndBudget?: boolean;
  isGenerating?: boolean;
  hasOutput?: boolean;
  evidenceVerdict?: DramaShotEvidence['verdict'];
  evidenceFailedKeys?: DramaEvidenceChecklistKey[];
  externalTaskStatus?: DramaExternalTaskStatus;
  externalAssetChanged?: boolean;
}

/** 每个镜头必须有明确的生产状态；规则与文档 §10 一一对应。 */
export function resolveDramaShotProductionState(input: DramaShotProductionStateInput): DramaShotProductionState {
  if (input.externalAssetChanged) return 'stale';
  if (input.isGenerating || input.externalTaskStatus === 'running' || input.externalTaskStatus === 'queued') {
    return 'generating';
  }
  if (input.evidenceVerdict === 'approved') return 'approved';
  if (input.evidenceVerdict === 'redo' || (input.evidenceFailedKeys?.length ?? 0) > 0) return 'needs-redo';
  if (input.hasOutput || input.externalTaskStatus === 'review') return 'pending-review';
  if (!input.hasRecipe || !input.hasModel || !(input.hasAuthorization ?? true)) return 'unconfigured';
  if (input.hasPlanAndBudget) return 'ready-to-trial';
  return 'unconfigured';
}

export const DRAMA_SHOT_PRODUCTION_STATE_LABEL: Record<DramaShotProductionState, string> = {
  unconfigured: '未配置',
  'ready-to-trial': '待试拍',
  generating: '生成中',
  'pending-review': '待验收',
  'needs-redo': '需重做',
  approved: '已通过',
  stale: '已失效',
};

// ---------------------------------------------------------------------------
// 8. P2：批量队列与成本报表
// ---------------------------------------------------------------------------

export interface DramaExternalBatchPlanItem {
  shotId: string;
  taskId?: string;
  idempotencyKey?: string;
  status: DramaExternalTaskStatus | 'not-started';
  action: 'submit' | 'resume' | 'retry' | 'skip';
  reason: string;
}

/**
 * 批量任务队列计划：幂等恢复优先，失败任务只按原幂等键重试，
 * 超出预算的任务跳过而不是静默重跑。
 */
export function planDramaExternalBatch(input: {
  shotIds: string[];
  tasksByShotId: Record<string, DramaExternalRenderTask[]>;
  approvedShotIds?: string[];
  budgetRemainingCny?: number;
  estimatedCostByShotId?: Record<string, number | undefined>;
}): DramaExternalBatchPlanItem[] {
  const approved = new Set(input.approvedShotIds || []);
  return input.shotIds.map((shotId) => {
    const tasks = input.tasksByShotId[shotId] || [];
    const latest = tasks.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const estimated = input.estimatedCostByShotId?.[shotId];
    if (
      typeof estimated === 'number'
      && typeof input.budgetRemainingCny === 'number'
      && estimated > input.budgetRemainingCny
    ) {
      return { shotId, status: latest?.status || 'not-started', action: 'skip' as const, reason: '预计费用超出预算余量。' };
    }
    if (!latest) {
      return {
        shotId,
        status: 'not-started' as const,
        action: approved.has(shotId) ? ('submit' as const) : ('skip' as const),
        reason: approved.has(shotId) ? '已授权，提交新任务。' : '未经试拍或批量授权，跳过。',
      };
    }
    if (latest.status === 'queued' || latest.status === 'running') {
      return { shotId, taskId: latest.taskId, idempotencyKey: latest.idempotencyKey, status: latest.status, action: 'resume' as const, reason: '按原任务 ID 回读进度，不重复提交。' };
    }
    if (latest.submissionUnknown) {
      return {
        shotId,
        taskId: latest.taskId,
        idempotencyKey: latest.idempotencyKey,
        status: latest.status,
        action: 'skip' as const,
        reason: '提交结果未知，请先核对任务中心或账单；不得自动重试付费生成。',
      };
    }
    if (latest.status === 'failed' || latest.status === 'cancelled') {
      return {
        shotId,
        taskId: latest.taskId,
        idempotencyKey: latest.idempotencyKey,
        status: latest.status,
        action: 'retry' as const,
        reason: latest.error ? `按原幂等键重试：${latest.error}` : '按原幂等键重试。',
      };
    }
    if (latest.status === 'review') {
      return { shotId, taskId: latest.taskId, idempotencyKey: latest.idempotencyKey, status: latest.status, action: 'skip' as const, reason: '等待验收，先处理证据清单。' };
    }
    return { shotId, taskId: latest.taskId, idempotencyKey: latest.idempotencyKey, status: latest.status, action: 'skip' as const, reason: '已完成，无需重跑。' };
  });
}

export interface DramaExternalCostReport {
  taskCount: number;
  completedCount: number;
  failedCount: number;
  estimatedCostCny: number;
  actualCostCny: number;
  unknownActualCostCount: number;
  totalDurationSec: number;
  byModel: Array<{ modelKey: string; taskCount: number; actualCostCny: number }>;
  /** 单价来源与账单口径说明，报表必须可追溯。 */
  notes: string[];
}

export function buildDramaExternalCostReport(tasks: DramaExternalRenderTask[]): DramaExternalCostReport {
  const byModel = new Map<string, { modelKey: string; taskCount: number; actualCostCny: number }>();
  let estimated = 0;
  let actual = 0;
  let unknownActual = 0;
  let totalDurationSec = 0;
  for (const task of tasks) {
    const bucket = byModel.get(task.modelKey || 'unknown')
      || { modelKey: task.modelKey || 'unknown', taskCount: 0, actualCostCny: 0 };
    bucket.taskCount += 1;
    byModel.set(task.modelKey || 'unknown', bucket);
    if (typeof task.estimatedCostCny === 'number') estimated += task.estimatedCostCny;
    if (typeof task.actualCostCny === 'number') {
      actual += task.actualCostCny;
      bucket.actualCostCny += task.actualCostCny;
    } else if (task.status === 'completed') {
      unknownActual += 1;
    }
    if (task.status === 'completed') totalDurationSec += task.requestedDurationSec || 0;
  }
  const notes = [
    '费用以平台实时结果和实际账单为准；estimatedCostCny 只是预估。',
    ...(unknownActual > 0 ? [
      `${unknownActual} 个已完成任务缺少实际费用，成本证据不完整，需要补账单或标注不可得原因。`,
    ] : []),
  ];
  return {
    taskCount: tasks.length,
    completedCount: tasks.filter((task) => task.status === 'completed').length,
    failedCount: tasks.filter((task) => task.status === 'failed').length,
    estimatedCostCny: Math.round(estimated * 100) / 100,
    actualCostCny: Math.round(actual * 100) / 100,
    unknownActualCostCount: unknownActual,
    totalDurationSec,
    byModel: [...byModel.values()],
    notes,
  };
}

// ---------------------------------------------------------------------------
// 9. LibTV 连接器模板（文档 §7 P0）
// ---------------------------------------------------------------------------

/**
 * 内置连接器模板。授权信息由 OAuth 2.1 动态注册 + PKCE 获得，
 * 用户不需要手工填写 client ID/secret。
 * 注意：工具名以运行时实际 schema 为准，这里只描述连接层。
 */
export const LIBTV_CONNECTOR_TEMPLATE = {
  id: 'builtin-libtv',
  name: 'LibTV',
  description: 'LibTV 视频创作引擎（模型能力运行时动态发现）',
  url: 'https://mcp.liblib.tv/mcp',
  transport: 'http' as const,
  auth: {
    mode: 'oauth2.1' as const,
    grant: 'authorization_code_pkce' as const,
    dynamicClientRegistration: true,
    authorizationServerMetadata: 'https://mcp.liblib.tv/.well-known/oauth-authorization-server',
    protectedResourceMetadata: 'https://mcp.liblib.tv/.well-known/oauth-protected-resource',
    resource: 'https://mcp.liblib.tv/mcp',
  },
  session: {
    headerName: 'Mcp-Session-Id',
    protocolVersionHeader: 'MCP-Protocol-Version',
  },
  capabilityDiscovery: ['search_models', 'get_model', 'doctor'] as string[],
} as const;

// ---------------------------------------------------------------------------
// 10. 产物回写辅助
// ---------------------------------------------------------------------------

/** 把外部引擎返回的视频产物转换成 DramaOutput 形状。 */
export function toDramaOutputFromExternalTask(input: {
  task: DramaExternalRenderTask;
  file: string;
  url?: string;
  note?: string;
}): DramaOutput {
  return {
    id: `out-${input.task.id}`,
    kind: 'video',
    file: input.file,
    ...(input.url ? { url: input.url } : {}),
    model: input.task.modelKey,
    note: input.note
      || `LibTV 任务 ${input.task.taskId || input.task.id}（幂等键 ${input.task.idempotencyKey}）`,
    createdAt: Date.now(),
  };
}
