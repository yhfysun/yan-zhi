/**
 * LibTV 融合 · UI 纯逻辑（不含 Vue 响应式，便于单测）。
 *
 * 只做视图形状的推导，不复制 shared 的业务规则：
 * 生产状态、证据裁决等一律委托 @yan-zhi/shared/drama 的实现。
 */
import {
  DRAMA_EVIDENCE_CHECKLIST_TEMPLATE,
  DRAMA_SHOT_PRODUCTION_STATE_LABEL,
  estimateLibtvVideoCostCny,
  normalizeDramaEngineRecipe,
  resolveDramaShotProductionState,
  validateDramaReferencesAgainstContract,
  type DramaEnginePricing,
  type DramaEngineRecipe,
  type DramaEvidenceChecklistItem,
  type DramaEvidenceChecklistKey,
  type DramaExternalRenderTask,
  type DramaExternalTaskStatus,
  type DramaMediaReference,
  type DramaReferenceRole,
  type DramaShot,
  type DramaShotEvidence,
  type DramaShotProductionState,
  type DramaShotProductionStateInput,
  type DramaVideoModelContract,
} from '@yan-zhi/shared';

export const PRODUCTION_STATE_LABEL = DRAMA_SHOT_PRODUCTION_STATE_LABEL;

/** 七态徽章的视觉档位；颜色由 CSS 按 --is-* 变量取 token。 */
export function productionStateTone(state: DramaShotProductionState): string {
  switch (state) {
    case 'approved': return 'ok';
    case 'needs-redo':
    case 'stale': return 'danger';
    case 'generating': return 'busy';
    case 'pending-review':
    case 'ready-to-trial': return 'warn';
    default: return 'muted';
  }
}

/**
 * 镜头 → 生产状态推导输入。isGenerating 兼容既有拍摄状态字段：
 * DramaShot.status 的 queued/generating 是旧的原生通道口径，一并视为生成中。
 * 外壳可传入 overrides（如 LibTV 授权状态、外部素材变更）覆盖默认推断。
 */
export function buildShotProductionStateInput(
  shot: DramaShot,
  overrides?: Partial<DramaShotProductionStateInput>,
): DramaShotProductionStateInput {
  const tasks = shot.externalTasks || [];
  const latest = latestExternalTask(tasks);
  const failedKeys = (shot.evidence?.checklist || [])
    .filter((item) => item.status === 'fail').map((item) => item.key);
  return {
    hasRecipe: true,
    hasModel: tasks.some((task) => !!task.modelKey) || !!latest?.modelKey || shot.status !== 'draft',
    hasAuthorization: true,
    hasPlanAndBudget: shot.status !== 'draft',
    isGenerating: shot.status === 'queued' || shot.status === 'generating',
    hasOutput: (shot.outputs || []).some((output) => output.kind === 'video' || output.kind === 'final'),
    ...(shot.evidence?.verdict ? { evidenceVerdict: shot.evidence.verdict } : {}),
    ...(failedKeys.length ? { evidenceFailedKeys: failedKeys } : {}),
    ...(latest?.status ? { externalTaskStatus: latest.status } : {}),
    ...overrides,
  };
}

/** 方案 §10 七态的最终出口：未配置/待试拍/生成中/待验收/需重做/已通过/已失效。 */
export function shotProductionState(
  shot: DramaShot,
  overrides?: Partial<DramaShotProductionStateInput>,
): DramaShotProductionState {
  return resolveDramaShotProductionState(buildShotProductionStateInput(shot, overrides));
}

export function latestExternalTask(tasks: DramaExternalRenderTask[]): DramaExternalRenderTask | undefined {
  return tasks.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

/** 已等待时长（秒）：queued/running 从 createdAt 起算，其余按 updatedAt 结算。 */
export function taskWaitedSec(task: DramaExternalRenderTask, now = Date.now()): number {
  const end = task.status === 'queued' || task.status === 'running' ? now : task.updatedAt;
  return Math.max(0, Math.floor((end - task.createdAt) / 1000));
}

export function formatWaited(sec: number): string {
  if (sec < 60) return `${sec} 秒`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m} 分 ${s} 秒` : `${m} 分钟`;
}

/**
 * 把镜头里已保存的证据清单与官方模板对齐：
 * 模板新增的检查项补为 pending，镜头里多余的历史项丢弃，保证七项结构稳定。
 */
export function mergeEvidenceChecklist(evidence?: DramaShotEvidence): DramaEvidenceChecklistItem[] {
  const byKey = new Map<DramaEvidenceChecklistKey, DramaEvidenceChecklistItem>();
  for (const item of evidence?.checklist || []) byKey.set(item.key, item);
  return DRAMA_EVIDENCE_CHECKLIST_TEMPLATE.map((template) => {
    const existing = byKey.get(template.key);
    if (existing) return { ...template, ...existing, label: template.label, detail: template.detail };
    return { ...template, status: 'pending' as const };
  });
}

/**
 * 由外部引擎配方推导参考矩阵校验用的最小契约（LibTV / HappyWan 共用）。
 * 角色全集放行、首帧放行：保守不误判；数量/时长/音频上限来自运行时发现的配方字段。
 * 服务端 external_render_submit 的契约校验仍是权威拦截，这里只做生成前提示。
 */
export function recipeContract(recipe?: DramaEngineRecipe): Pick<
  DramaVideoModelContract,
  'maxReferences' | 'supportedReferenceRoles' | 'supportsFirstFrame' | 'nativeAudio' | 'maxDurationSec'
> | null {
  const normalized = normalizeDramaEngineRecipe(recipe);
  if (!normalized || normalized.engine === 'native') return null;
  const ALL_ROLES: DramaReferenceRole[] = [
    'character-identity', 'character-outfit', 'character-action', 'scene', 'prop',
    'style', 'first-frame', 'last-frame', 'audio', 'video-motion',
  ];
  const contract = {
    maxReferences: normalized.maxReferences ?? 6,
    supportedReferenceRoles: ALL_ROLES,
    supportsFirstFrame: true,
    nativeAudio: normalized.nativeAudio !== false,
    ...(normalized.maxDurationSec ? { maxDurationSec: normalized.maxDurationSec } : {}),
  } as Pick<
    DramaVideoModelContract,
    'maxReferences' | 'supportedReferenceRoles' | 'supportsFirstFrame' | 'nativeAudio' | 'maxDurationSec'
  >;
  return contract;
}

/** 当前镜头是否有 LibTV 外部引擎任务。 */
export function hasExternalTask(shot: DramaShot): boolean {
  return (shot.externalTasks || []).length > 0;
}

/**
 * 参考矩阵数据源：优先结构化 references；
 * 旧镜头没有结构化矩阵时从 renderReferences 推导（still=首帧候选、previs=视频动作），
 * 避免已有素材的镜头在矩阵里显示为空。
 */
export function matrixReferences(shot: DramaShot): DramaMediaReference[] {
  if (shot.references?.length) return shot.references;
  return (shot.renderReferences || []).map((item) => ({
    id: item.id,
    role: item.kind === 'previs' ? 'video-motion' : 'first-frame',
    file: item.file,
    ...(item.url ? { url: item.url } : {}),
    label: item.kind === 'previs' ? `演播转台视频 ${item.width}×${item.height}` : `演播帧 ${item.width}×${item.height}`,
    required: false,
    source: 'project' as const,
  }));
}

/** 镜头工作面的矩阵校验结果（供测试与视图共用）。 */
export function validateShotReferences(
  shot: DramaShot,
  recipe?: DramaEngineRecipe,
): ReturnType<typeof validateDramaReferencesAgainstContract> | null {
  const contract = recipeContract(recipe);
  if (!contract) return null;
  const latest = latestExternalTask(shot.externalTasks || []);
  return validateDramaReferencesAgainstContract(matrixReferences(shot), contract, {
    ...(latest?.requestedDurationSec ? { requestedDurationSec: latest.requestedDurationSec } : {}),
  });
}

// ---------------------------------------------------------------------------
// P2 · 多语言版本矩阵（方案 §9 P2）：语言 × 任务状态，语言变体走独立幂等键
// ---------------------------------------------------------------------------

/** 语言矩阵行：一种语言在当前镜头下的最新任务与成本。 */
export interface DramaLanguageVariantRow {
  language: string;
  label: string;
  /** undefined = 该语言还没有任务（待生成）。 */
  status?: DramaExternalTaskStatus;
  taskId?: string;
  estimatedCostCny?: number;
  actualCostCny?: number;
  error?: string;
}

const LANGUAGE_LABELS: Record<string, string> = {
  zh: '中文', 'zh-CN': '中文（普通话）', en: '英语', ja: '日语', ko: '韩语',
  yue: '粤语', es: '西班牙语', fr: '法语', de: '德语', pt: '葡萄牙语',
  ar: '阿拉伯语', ru: '俄语',
};

export function languageVariantLabel(language: string): string {
  return LANGUAGE_LABELS[language] || language;
}

/**
 * 多语言矩阵：仅原生音频模型支持语言变体（配音由模型生成）。
 * 默认行（无 language 参数的主产物）始终在最前。
 */
export function languageVariantRows(
  shot: DramaShot,
  recipe?: DramaEngineRecipe,
): DramaLanguageVariantRow[] {
  const normalized = normalizeDramaEngineRecipe(recipe);
  if (!normalized || normalized.engine === 'native' || normalized.nativeAudio === false) return [];
  const languages = normalized.supportedLanguages || [];
  if (!languages.length) return [];
  const byLanguage = new Map<string, DramaExternalRenderTask>();
  for (const task of shot.externalTasks || []) {
    const key = task.language || '';
    const prev = byLanguage.get(key);
    if (!prev || task.updatedAt > prev.updatedAt) byLanguage.set(key, task);
  }
  const rows: DramaLanguageVariantRow[] = [];
  const main = byLanguage.get('');
  if (main) {
    rows.push({
      language: '',
      label: '默认（配方语言）',
      ...(main ? { status: main.status, taskId: main.taskId, error: main.error } : {}),
      ...(main?.estimatedCostCny !== undefined ? { estimatedCostCny: main.estimatedCostCny } : {}),
      ...(main?.actualCostCny !== undefined ? { actualCostCny: main.actualCostCny } : {}),
    });
  }
  for (const language of languages) {
    const task = byLanguage.get(language);
    rows.push({
      language,
      label: languageVariantLabel(language),
      ...(task ? { status: task.status, taskId: task.taskId, error: task.error } : {}),
      ...(task?.estimatedCostCny !== undefined ? { estimatedCostCny: task.estimatedCostCny } : {}),
      ...(task?.actualCostCny !== undefined ? { actualCostCny: task.actualCostCny } : {}),
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// P2 · 多模型同一提示词对比（方案 §9 P2）：运行时发现模型 → 可行性与成本对比
// ---------------------------------------------------------------------------

/** 对比行：同一镜头提示词在不同模型下的可行性与预计成本。 */
export interface DramaModelCompareRow {
  modelKey: string;
  maxDurationSec?: number;
  maxReferences?: number;
  nativeAudio?: boolean;
  languages: string[];
  perSecond?: number;
  estimatedCostCny?: number;
  /** 不可生成的唯一原因（时长超限 / 参考超限 / 缺素材输入等），可生成时为空。 */
  blockedReason?: string;
}

/** search_models 返回的宽松条目：只挑对比需要的字段，未知字段丢弃。 */
function normalizeModelEntry(raw: unknown): DramaModelCompareRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const modelKey = String(r.modelKey || r.model_key || r.id || r.name || '').trim();
  if (!modelKey) return null;
  const num = (v: unknown): number | undefined => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const pricing = (r.pricing && typeof r.pricing === 'object' ? r.pricing : {}) as Record<string, unknown>;
  const perSecond = num(pricing.perSecond ?? pricing.per_second);
  return {
    modelKey,
    ...(num(r.maxDurationSec ?? r.max_duration_sec) ? { maxDurationSec: num(r.maxDurationSec ?? r.max_duration_sec) } : {}),
    ...(num(r.maxReferences ?? r.max_references) ? { maxReferences: num(r.maxReferences ?? r.max_references) } : {}),
    ...(r.nativeAudio !== undefined ? { nativeAudio: Boolean(r.nativeAudio) } : {}),
    languages: Array.isArray(r.supportedLanguages)
      ? r.supportedLanguages.map(String).filter(Boolean)
      : [],
    ...(perSecond !== undefined ? { perSecond } : {}),
  };
}

/** 把 search_models 的宽松返回（数组或 {models:[]}）规范化为对比行候选。 */
export function normalizeDiscoveredModels(raw: unknown): DramaModelCompareRow[] {
  const list = Array.isArray(raw)
    ? raw
    : (raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).models))
      ? (raw as Record<string, unknown>).models as unknown[]
      : [];
  const seen = new Set<string>();
  const rows: DramaModelCompareRow[] = [];
  for (const entry of list) {
    const row = normalizeModelEntry(entry);
    if (row && !seen.has(row.modelKey)) {
      seen.add(row.modelKey);
      rows.push(row);
    }
  }
  return rows;
}

/**
 * 同一提示词的模型对比：对每个候选模型推导可生成性与预计成本。
 * 时长/参考上限超出的模型给 blockedReason（不隐藏，方便对比取舍）。
 */
export function modelCompareRows(
  models: DramaModelCompareRow[],
  shot: DramaShot,
  recipe?: DramaEngineRecipe,
): DramaModelCompareRow[] {
  const durationSec = shot.duration || 5;
  const referenceTotal = matrixReferences(shot).filter((item) => item.required).length
    || matrixReferences(shot).length;
  const pricingOf = (row: DramaModelCompareRow): DramaEnginePricing | undefined => (
    row.perSecond !== undefined ? { currency: 'CNY', perSecond: row.perSecond, source: 'provider-live' } : undefined
  );
  return models.map((model) => {
    let blockedReason: string | undefined;
    if (model.maxDurationSec !== undefined && durationSec > model.maxDurationSec) {
      blockedReason = `时长超限（${durationSec}s > ${model.maxDurationSec}s）`;
    } else if (model.maxReferences !== undefined && referenceTotal > model.maxReferences) {
      blockedReason = `参考超限（${referenceTotal} > ${model.maxReferences}）`;
    }
    const cost = estimateLibtvVideoCostCny({ durationSec }, pricingOf(model));
    return {
      ...model,
      ...(cost !== undefined ? { estimatedCostCny: cost } : {}),
      ...(blockedReason ? { blockedReason } : {}),
    };
  });
}

// ---------------------------------------------------------------------------
// P2 · 供 model_compare / variant_matrix op 使用的构造助手
// ---------------------------------------------------------------------------

/** 货币格式化：缺价（无实时单价）显示占位而不是 ¥0，避免误读成免费。 */
export function formatCostCny(value?: number): string {
  return typeof value === 'number' && Number.isFinite(value) ? `¥${value.toFixed(2)}` : '待补价';
}

const DEFAULT_REFERENCE_ROLES: DramaReferenceRole[] = [
  'character-identity', 'character-outfit', 'character-action',
  'scene', 'prop', 'style', 'first-frame', 'audio', 'video-motion',
];

/**
 * 把运行时发现的对比行组装成 model_compare 需要的 DramaVideoModelContract。
 * 未知字段按保守默认：有 perSecond 视为 provider-live，否则 unknown；
 * 缺上限时用配方值兜底，缺语言时以配方支持语言为准。
 */
export function compareRowToContract(
  row: DramaModelCompareRow,
  recipe?: DramaEngineRecipe,
): DramaVideoModelContract {
  const pricing = row.perSecond !== undefined
    ? { currency: 'CNY' as const, perSecond: row.perSecond, source: 'provider-live' as const }
    : recipe?.pricing;
  return {
    modelKey: row.modelKey,
    ...(recipe?.platformId ? { platformId: recipe.platformId } : {}),
    maxDurationSec: row.maxDurationSec ?? recipe?.maxDurationSec ?? 15,
    maxReferences: row.maxReferences ?? recipe?.maxReferences ?? 9,
    supportedReferenceRoles: DEFAULT_REFERENCE_ROLES,
    nativeAudio: row.nativeAudio ?? recipe?.nativeAudio ?? false,
    supportedLanguages: row.languages.length ? row.languages : (recipe?.supportedLanguages || []),
    inputKinds: ['text', 'image', 'video'],
    supportsFirstFrame: true,
    ...(pricing ? { pricing } : {}),
    contractSource: row.perSecond !== undefined ? 'provider-live' : 'unknown',
  };
}

/**
 * 解析 A/B 轴文本：每行 `标签：差异指令`（全角/半角冒号均可），
 * key 取自序号，公共 basePrompt 留在镜头主提示词里，这里只写差异。
 */
export function parseAbAxes(text: string): Array<{ key: string; label: string; instruction: string }> {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const matched = line.split(/[：:]/);
      if (matched.length >= 2) {
        const label = matched[0].trim();
        const instruction = matched.slice(1).join('：').trim();
        return { key: `axis-${index + 1}`, label, instruction };
      }
      return { key: `axis-${index + 1}`, label: `变体 ${index + 1}`, instruction: line };
    });
}

// ---------------------------------------------------------------------------
// P2 · 批量任务队列展示辅助（部分失败重试）
// ---------------------------------------------------------------------------

export interface DramaQueueProgressTone {
  tone: 'muted' | 'busy' | 'warn' | 'danger' | 'ok';
  label: string;
}

/** 队列进度档位：把 progress 映射成一条人话 + 视觉档位。 */
export function queueProgressTone(progress: {
  total: number;
  inFlight: number;
  failed: number;
  review: number;
  settled: boolean;
}): DramaQueueProgressTone {
  if (!progress.total) return { tone: 'muted', label: '队列为空' };
  if (progress.failed) return { tone: 'danger', label: `${progress.failed} 个失败，可原键重试` };
  if (progress.inFlight) return { tone: 'busy', label: `${progress.inFlight}/${progress.total} 进行中` };
  if (progress.review) return { tone: 'warn', label: `${progress.review} 个待验收` };
  return { tone: 'ok', label: `${progress.total}/${progress.total} 已就绪` };
}

/** 外部任务状态中文标签（复用于队列 / 变体 / 对比行）。 */
export function taskStatusLabel(status: DramaExternalTaskStatus | 'not-started'): string {
  switch (status) {
    case 'queued': return '排队中';
    case 'running': return '生成中';
    case 'review': return '待验收';
    case 'completed': return '已完成';
    case 'failed': return '失败';
    case 'cancelled': return '已取消';
    case 'not-started': return '未开始';
    default: return status;
  }
}
