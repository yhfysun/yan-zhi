/**
 * LibTV 融合 · UI 纯逻辑（不含 Vue 响应式，便于单测）。
 *
 * 只做视图形状的推导，不复制 shared 的业务规则：
 * 生产状态、证据裁决等一律委托 @yan-zhi/shared/drama 的实现。
 */
import {
  DRAMA_EVIDENCE_CHECKLIST_TEMPLATE,
  DRAMA_SHOT_PRODUCTION_STATE_LABEL,
  normalizeDramaEngineRecipe,
  resolveDramaShotProductionState,
  validateDramaReferencesAgainstContract,
  type DramaEngineRecipe,
  type DramaEvidenceChecklistItem,
  type DramaEvidenceChecklistKey,
  type DramaExternalRenderTask,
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
 * 由引擎配方推导参考矩阵校验用的最小契约。
 * 角色全集放行、首帧放行：保守不误判；数量/时长/音频上限来自运行时发现的配方字段。
 * 服务端 external_render_submit 的契约校验仍是权威拦截，这里只做生成前提示。
 */
export function recipeContract(recipe?: DramaEngineRecipe): Pick<
  DramaVideoModelContract,
  'maxReferences' | 'supportedReferenceRoles' | 'supportsFirstFrame' | 'nativeAudio' | 'maxDurationSec'
> | null {
  const normalized = normalizeDramaEngineRecipe(recipe);
  if (!normalized || normalized.engine !== 'libtv') return null;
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
