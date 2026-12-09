/**
 * LibTV / HappyWan 融合 P2（docs/LibTV-HappyWan视频创作融合方案-2026-12-08.md §九 P2）。
 *
 * 覆盖：
 * - 项目受控同步：剧本 / 分镜 / 角色 / 场景 / 时间线 / 画布节点的内容指纹与差异计划；
 * - 多模型同一提示词对比；
 * - 时间戳编辑、局部重生成、配音与字幕变体；
 * - 多语言版本矩阵与广告 A/B 变体；
 * - 批量任务队列的部分失败重试。
 *
 * 本模块只有纯逻辑，不发网络请求。三条硬约束贯穿全部函数：
 * 1. 不静默花钱：任何会产生外部付费的批量动作都要先出计划、算预估、受预算约束；
 * 2. 不静默删远端：同步计划只报告「远端孤儿」，删除永远由人决定；
 * 3. 恢复优先：同一意图重复提交必须命中同一幂等键。
 */
import {
  computeDramaContentFingerprint,
  computeDramaRenderIdempotencyKey,
  estimateLibtvVideoCostCny,
  validateDramaReferencesAgainstContract,
  type DramaEnginePricing,
  type DramaExternalBatchPlanItem,
  type DramaExternalRenderTask,
  type DramaExternalTaskStatus,
  type DramaMediaReference,
  type DramaReferenceValidationIssue,
  type DramaVideoModelContract,
} from './libtv';
import type { DramaProject, DramaShot } from './production';

// ---------------------------------------------------------------------------
// 1. 项目受控同步（剧本 / 分镜 / 角色 / 时间线 / 节点）
// ---------------------------------------------------------------------------

export type DramaSyncEntityKind =
  | 'script'
  | 'episode'
  | 'shot'
  | 'character'
  | 'scene'
  | 'timeline'
  | 'node';

export const DRAMA_SYNC_ENTITY_LABEL: Record<DramaSyncEntityKind, string> = {
  script: '剧本',
  episode: '分集',
  shot: '分镜',
  character: '角色',
  scene: '场景',
  timeline: '时间线',
  node: '画布节点',
};

/** 已同步实体的远端记录：内容指纹 + 远端引用 + 同步时间。 */
export interface DramaLibtvSyncEntityRecord {
  revision: string;
  externalRef?: string;
  syncedAt: number;
}

export interface DramaLibtvSyncState {
  /** LibTV 侧项目 id（target_project 的结果）。 */
  externalProjectId?: string;
  lastSyncedAt?: number;
  entities: Record<string, DramaLibtvSyncEntityRecord>;
}

export interface DramaLibtvSyncItem {
  entityKey: string;
  kind: DramaSyncEntityKind;
  label: string;
  /**
   * create = 远端还没有；update = 本地内容变了；unchanged = 指纹一致；
   * orphan = 远端有记录但本地已删除（只报告，不自动删）。
   */
  action: 'create' | 'update' | 'unchanged' | 'orphan';
  localRevision?: string;
  remoteRevision?: string;
  reason: string;
}

export interface DramaLibtvSyncPlan {
  items: DramaLibtvSyncItem[];
  summary: { create: number; update: number; unchanged: number; orphan: number };
  externalProjectId?: string;
  lastSyncedAt?: number;
  notes: string[];
}

function shotSyncPayload(shot: DramaShot): unknown {
  return {
    no: shot.no,
    title: shot.title,
    duration: shot.duration,
    shotSize: shot.shotSize,
    action: shot.action,
    dialogue: shot.dialogue,
    characterIds: [...(shot.characterIds || [])].sort(),
    sceneId: shot.sceneId,
    stage: {
      location: shot.stage?.location || '',
      camera: shot.stage?.camera || null,
      actors: (shot.stage?.actors || []).map((actor) => [actor.characterId, actor.x, actor.y, actor.facing]),
    },
    references: (shot.references || []).map((reference) => [
      reference.id,
      reference.role,
      reference.nodeId || '',
      reference.file || '',
      reference.url || '',
    ]),
  };
}

/**
 * 采集项目里所有「需要同步到 LibTV 的实体」及其内容指纹。
 * 指纹只覆盖语义字段：改状态、改 UI 选中项不会触发重新同步。
 */
export function collectDramaSyncEntities(project: DramaProject): Array<{
  entityKey: string;
  kind: DramaSyncEntityKind;
  label: string;
  revision: string;
}> {
  const entities: Array<{ entityKey: string; kind: DramaSyncEntityKind; label: string; revision: string }> = [];

  entities.push({
    entityKey: `script:${project.id}`,
    kind: 'script',
    label: project.title || '未命名作品',
    revision: computeDramaContentFingerprint({
      title: project.title,
      logline: project.logline,
      genre: project.genre,
      artStyle: project.artStyle,
      targetPlatform: project.targetPlatform,
      aspect: project.aspect,
      fps: project.fps,
    }),
  });

  for (const character of project.characters || []) {
    entities.push({
      entityKey: `character:${character.id}`,
      kind: 'character',
      label: character.name || character.id,
      revision: computeDramaContentFingerprint({
        name: character.name,
        role: character.role,
        baseAnchor: character.baseAnchor,
        voiceId: character.voiceId,
        voiceStyle: character.voiceStyle,
        variants: (character.variants || []).map((variant) => [variant.id, variant.name, variant.outfit, variant.anchor]),
      }),
    });
  }

  for (const scene of project.scenes || []) {
    entities.push({
      entityKey: `scene:${scene.id}`,
      kind: 'scene',
      label: scene.name || scene.id,
      revision: computeDramaContentFingerprint({
        name: scene.name,
        time: scene.time,
        light: scene.light,
        palette: scene.palette,
        anchor: scene.anchor,
        referenceStatus: scene.referenceStatus,
      }),
    });
  }

  for (const episode of project.episodes || []) {
    entities.push({
      entityKey: `episode:${episode.id}`,
      kind: 'episode',
      label: `EP${episode.no} ${episode.title}`,
      revision: computeDramaContentFingerprint({
        no: episode.no,
        title: episode.title,
        synopsis: episode.synopsis,
        hook: episode.hook,
        targetDurationSec: episode.targetDurationSec ?? null,
      }),
    });
    entities.push({
      entityKey: `timeline:${episode.id}`,
      kind: 'timeline',
      label: `EP${episode.no} 时间线`,
      revision: computeDramaContentFingerprint(
        (episode.shots || []).map((shot) => [shot.id, shot.no, shot.duration, shot.sceneId]),
      ),
    });
    for (const shot of episode.shots || []) {
      entities.push({
        entityKey: `shot:${shot.id}`,
        kind: 'shot',
        label: `SC-${String(shot.no).padStart(3, '0')} ${shot.title}`,
        revision: computeDramaContentFingerprint(shotSyncPayload(shot)),
      });
      for (const reference of shot.references || []) {
        if (!reference.nodeId) continue;
        entities.push({
          entityKey: `node:${reference.nodeId}`,
          kind: 'node',
          label: `节点 ${reference.nodeId}（${reference.label}）`,
          revision: computeDramaContentFingerprint([reference.id, reference.role, reference.file || '', reference.url || '']),
        });
      }
    }
  }

  return entities;
}

/**
 * 生成受控同步计划。
 * 只在「本地指纹与远端记录不一致」时建议写入；远端多出来的实体报告为 orphan，
 * 本函数不会把 orphan 变成删除动作。
 */
export function buildDramaLibtvSyncPlan(input: {
  project: DramaProject;
  state?: DramaLibtvSyncState;
  includeUnchanged?: boolean;
}): DramaLibtvSyncPlan {
  const collected = collectDramaSyncEntities(input.project);
  const localKeys = new Set(collected.map((entity) => entity.entityKey));
  const state = input.state;
  const items: DramaLibtvSyncItem[] = [];

  for (const entity of collected) {
    const record = state?.entities?.[entity.entityKey];
    if (!record) {
      items.push({
        entityKey: entity.entityKey,
        kind: entity.kind,
        label: entity.label,
        action: 'create',
        localRevision: entity.revision,
        reason: '远端还没有该实体。',
      });
      continue;
    }
    if (record.revision === entity.revision) {
      items.push({
        entityKey: entity.entityKey,
        kind: entity.kind,
        label: entity.label,
        action: 'unchanged',
        localRevision: entity.revision,
        remoteRevision: record.revision,
        reason: '内容指纹一致，跳过。',
      });
      continue;
    }
    items.push({
      entityKey: entity.entityKey,
      kind: entity.kind,
      label: entity.label,
      action: 'update',
      localRevision: entity.revision,
      remoteRevision: record.revision,
      reason: '本地内容已变更，需要推送新版本。',
    });
  }

  for (const [entityKey, record] of Object.entries(state?.entities || {})) {
    if (localKeys.has(entityKey)) continue;
    const kind = (entityKey.split(':')[0] || 'shot') as DramaSyncEntityKind;
    items.push({
      entityKey,
      kind,
      label: entityKey,
      action: 'orphan',
      remoteRevision: record.revision,
      reason: '本地已不存在该实体：保留远端内容，需要人工确认后再删。',
    });
  }

  const filtered = input.includeUnchanged ? items : items.filter((item) => item.action !== 'unchanged');
  const summary = {
    create: items.filter((item) => item.action === 'create').length,
    update: items.filter((item) => item.action === 'update').length,
    unchanged: items.filter((item) => item.action === 'unchanged').length,
    orphan: items.filter((item) => item.action === 'orphan').length,
  };
  return {
    items: filtered,
    summary,
    ...(state?.externalProjectId ? { externalProjectId: state.externalProjectId } : {}),
    ...(state?.lastSyncedAt ? { lastSyncedAt: state.lastSyncedAt } : {}),
    notes: [
      '同步是受控写入：只推送指纹变化的实体，不覆盖远端未记录的改动。',
      summary.orphan
        ? `${summary.orphan} 个远端实体在本地已不存在，需要人工确认后再删除。`
        : '没有孤儿实体。',
    ],
  };
}

/** 把智能体回写的同步结果合并进同步状态（不改变本地事实）。 */
export function applyDramaLibtvSyncResult(input: {
  state?: DramaLibtvSyncState;
  externalProjectId?: string;
  results: Array<{ entityKey: string; externalRef?: string; revision?: string; syncedAt?: number }>;
  now?: number;
}): DramaLibtvSyncState {
  const now = input.now ?? Date.now();
  const entities: Record<string, DramaLibtvSyncEntityRecord> = { ...(input.state?.entities || {}) };
  for (const result of input.results) {
    if (!result.entityKey || !result.revision) continue;
    entities[result.entityKey] = {
      revision: result.revision,
      ...(result.externalRef ? { externalRef: result.externalRef } : {}),
      syncedAt: result.syncedAt || now,
    };
  }
  return {
    ...(input.externalProjectId || input.state?.externalProjectId
      ? { externalProjectId: input.externalProjectId || input.state?.externalProjectId }
      : {}),
    lastSyncedAt: now,
    entities,
  };
}

// ---------------------------------------------------------------------------
// 2. 多模型同一提示词对比
// ---------------------------------------------------------------------------

export interface DramaModelComparisonCandidate {
  modelKey: string;
  ok: boolean;
  durationSec: number;
  referenceCount: number;
  estimatedCostCny?: number;
  issues: DramaReferenceValidationIssue[];
  removableReferenceIds: string[];
  note?: string;
}

export interface DramaModelComparisonPlan {
  groupId: string;
  shotId: string;
  /** 对比的前提：所有候选共用同一提示词与同一参考矩阵。 */
  prompt: string;
  requestedDurationSec: number;
  candidates: DramaModelComparisonCandidate[];
  submittableCount: number;
  estimatedTotalCostCny?: number;
  notes: string[];
}

/**
 * 多模型对比计划：同一提示词、同一参考矩阵，逐个模型按各自契约校验与估价。
 * 校验不通过的候选只标注原因，不会被静默剔除或改参数。
 */
export function buildDramaModelComparisonPlan(input: {
  groupId: string;
  shotId: string;
  prompt: string;
  candidates: DramaVideoModelContract[];
  references: DramaMediaReference[];
  requestedDurationSec: number;
}): DramaModelComparisonPlan {
  const rows: DramaModelComparisonCandidate[] = input.candidates.map((contract) => {
    const durationSec = Math.min(
      Math.max(1, Math.floor(input.requestedDurationSec || contract.maxDurationSec || 1)),
      Math.max(1, Math.floor(contract.maxDurationSec || 1)),
    );
    const validation = validateDramaReferencesAgainstContract(
      input.references,
      {
        maxReferences: contract.maxReferences,
        supportedReferenceRoles: contract.supportedReferenceRoles,
        supportsFirstFrame: contract.supportsFirstFrame,
        nativeAudio: contract.nativeAudio,
        maxDurationSec: contract.maxDurationSec,
      },
      { requestedDurationSec: input.requestedDurationSec },
    );
    const estimatedCostCny = estimateLibtvVideoCostCny({ durationSec }, contract.pricing);
    return {
      modelKey: contract.modelKey,
      ok: validation.ok,
      durationSec,
      referenceCount: input.references.length,
      ...(estimatedCostCny !== undefined ? { estimatedCostCny } : {}),
      issues: validation.issues,
      removableReferenceIds: validation.removableReferenceIds,
      ...(contract.contractSource !== 'provider-live'
        ? { note: `契约来源：${contract.contractSource}，价格与上限需以平台实时值为准。` }
        : {}),
    };
  });
  const knownCosts = rows.filter((row) => typeof row.estimatedCostCny === 'number');
  return {
    groupId: input.groupId,
    shotId: input.shotId,
    prompt: input.prompt,
    requestedDurationSec: input.requestedDurationSec,
    candidates: rows,
    submittableCount: rows.filter((row) => row.ok).length,
    ...(knownCosts.length === rows.length && rows.length
      ? {
        estimatedTotalCostCny:
          Math.round(knownCosts.reduce((sum, row) => sum + (row.estimatedCostCny || 0), 0) * 100) / 100,
      }
      : {}),
    notes: [
      '对比只在「同一提示词 + 同一参考矩阵」时成立，改任何一个变量都不是对比。',
      rows.length && knownCosts.length !== rows.length
        ? '部分模型缺少实时单价，预估总额不完整，提交前需补价格来源。'
        : '费用按各模型实时单价预估，实际以平台账单为准。',
    ],
  };
}

export interface DramaModelComparisonRow {
  modelKey: string;
  taskIds: string[];
  latestStatus: DramaExternalTaskStatus | 'not-started';
  /** 已等待秒数（相对最近一次状态更新）。 */
  waitedSec: number;
  requestedDurationSec?: number;
  estimatedCostCny?: number;
  actualCostCny?: number;
  hasOutput: boolean;
  error?: string;
}

/** 对比结果汇总：同一组内按模型横向对齐，缺失任务也占位，避免「看起来只有一个候选」。 */
export function summarizeDramaModelComparison(input: {
  groupId: string;
  modelKeys?: string[];
  tasks: DramaExternalRenderTask[];
  now?: number;
}): { groupId: string; rows: DramaModelComparisonRow[]; progress: { total: number; pending: number; done: number; failed: number } } {
  const now = input.now ?? Date.now();
  const groupTasks = input.tasks.filter((task) => task.comparisonGroupId === input.groupId);
  const rows: DramaModelComparisonRow[] = [];
  const modelKeys = input.modelKeys?.length ? input.modelKeys : [...new Set(groupTasks.map((task) => task.modelKey || 'unknown'))];
  for (const modelKey of modelKeys) {
    const tasks = groupTasks.filter((task) => (task.modelKey || 'unknown') === modelKey);
    const latest = tasks.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0];
    rows.push({
      modelKey,
      taskIds: tasks.map((task) => task.id),
      latestStatus: latest?.status || 'not-started',
      waitedSec: latest ? Math.max(0, Math.round((now - latest.updatedAt) / 1000)) : 0,
      ...(latest?.requestedDurationSec ? { requestedDurationSec: latest.requestedDurationSec } : {}),
      ...(latest?.estimatedCostCny !== undefined ? { estimatedCostCny: latest.estimatedCostCny } : {}),
      ...(latest?.actualCostCny !== undefined ? { actualCostCny: latest.actualCostCny } : {}),
      hasOutput: tasks.some((task) => task.status === 'completed' || task.status === 'review'),
      ...(latest?.error ? { error: latest.error } : {}),
    });
  }
  const done = rows.filter((row) => row.latestStatus === 'completed' || row.latestStatus === 'review').length;
  const failed = rows.filter((row) => row.latestStatus === 'failed' || row.latestStatus === 'cancelled').length;
  return {
    groupId: input.groupId,
    rows,
    progress: { total: rows.length, pending: rows.length - done - failed, done, failed },
  };
}

// ---------------------------------------------------------------------------
// 3. 时间戳编辑、局部重生成、配音与字幕变体
// ---------------------------------------------------------------------------

export type DramaShotEditKind = 'timestamp-cut' | 'partial-regenerate' | 'dubbing' | 'subtitle';

export const DRAMA_SHOT_EDIT_LABEL: Record<DramaShotEditKind, string> = {
  'timestamp-cut': '时间戳编辑',
  'partial-regenerate': '局部重生成',
  dubbing: '配音变体',
  subtitle: '字幕变体',
};

/** 只有局部重生成会产生外部付费；其余是本地后期动作。 */
const DRAMA_SHOT_EDIT_RULES: Record<DramaShotEditKind, { minSec: number; external: boolean; note: string }> = {
  'timestamp-cut': {
    minSec: 1,
    external: false,
    note: '时间戳编辑按现有产物裁剪/替换片段，落在剪辑台执行，不重新生成整镜。',
  },
  'partial-regenerate': {
    minSec: 2,
    external: true,
    note: '局部重生成只提交该时间窗，需保留原任务作为前后段来源。',
  },
  dubbing: {
    minSec: 2,
    external: false,
    note: '配音变体走应用内 TTS 音轨替换；口型是否重绘由模型原生音频能力决定。',
  },
  subtitle: {
    minSec: 1,
    external: false,
    note: '字幕变体在本地生成字幕文件并挂到剪辑工程，不发起付费生成。',
  },
};

export interface DramaShotEditIssue {
  code: 'invalid-window' | 'window-too-short' | 'window-exceeds-shot' | 'window-exceeds-model' | 'no-source-output';
  message: string;
}

export interface DramaShotEditPlan {
  shotId: string;
  kind: DramaShotEditKind;
  sourceTaskId?: string;
  window: { startSec: number; endSec: number; lengthSec: number };
  requiresExternalGeneration: boolean;
  estimatedCostCny?: number;
  /** 进幂等键的盐：同窗口同指令重复提交只回读原任务。 */
  salt: string;
  idempotencyKey: string;
  issues: DramaShotEditIssue[];
  notes: string[];
}

/**
 * 时间窗口的生产计划。
 * 窗口越界、过短、超出模型单次上限都会阻止；局部重生成的费用按窗口长度预估。
 */
export function buildDramaShotEditPlan(input: {
  shotId: string;
  kind: DramaShotEditKind;
  shotDurationSec: number;
  startSec: number;
  endSec: number;
  instruction?: string;
  sourceTaskId?: string;
  hasOutput?: boolean;
  modelKey?: string;
  contract?: Pick<DramaVideoModelContract, 'maxDurationSec'> & Partial<DramaVideoModelContract>;
  pricing?: DramaEnginePricing;
}): DramaShotEditPlan {
  const rule = DRAMA_SHOT_EDIT_RULES[input.kind];
  const issues: DramaShotEditIssue[] = [];
  const shotDurationSec = Math.max(0, Number(input.shotDurationSec) || 0);
  let startSec = Math.max(0, Math.floor(Number(input.startSec) || 0));
  let endSec = Math.floor(Number(input.endSec) || 0);
  if (shotDurationSec > 0 && endSec > shotDurationSec) {
    issues.push({
      code: 'window-exceeds-shot',
      message: `窗口结束 ${endSec} 秒超出镜头时长 ${shotDurationSec} 秒，已按镜头时长裁剪。`,
    });
    endSec = shotDurationSec;
  }
  if (endSec <= startSec) {
    issues.push({ code: 'invalid-window', message: '时间窗口无效：结束必须晚于开始。' });
  }
  const lengthSec = Math.max(0, endSec - startSec);
  if (lengthSec && lengthSec < rule.minSec) {
    issues.push({
      code: 'window-too-short',
      message: `${DRAMA_SHOT_EDIT_LABEL[input.kind]}最少需要 ${rule.minSec} 秒，当前 ${lengthSec} 秒。`,
    });
  }
  if (rule.external && input.contract?.maxDurationSec && lengthSec > input.contract.maxDurationSec) {
    issues.push({
      code: 'window-exceeds-model',
      message: `窗口 ${lengthSec} 秒超过模型单次上限 ${input.contract.maxDurationSec} 秒，需要再细分。`,
    });
  }
  // 局部重生成（partial-regenerate）生成新内容，不需要已有产物；
  // 时间戳编辑 / 配音 / 字幕变体需要现有产物作为基础，才检查 no-source-output。
  if (!rule.external && input.hasOutput === false) {
    issues.push({ code: 'no-source-output', message: '该镜头还没有产物，无法做时间戳编辑 / 配音 / 字幕变体。' });
  }
  const salt = [
    'edit',
    input.kind,
    `${startSec}-${endSec}`,
    input.sourceTaskId || '',
    computeDramaContentFingerprint(input.instruction || ''),
  ].join(':');
  const durationSec = rule.external ? lengthSec || rule.minSec : lengthSec;
  const estimatedCostCny = rule.external
    ? estimateLibtvVideoCostCny({ durationSec }, input.pricing || input.contract?.pricing)
    : undefined;
  return {
    shotId: input.shotId,
    kind: input.kind,
    ...(input.sourceTaskId ? { sourceTaskId: input.sourceTaskId } : {}),
    window: { startSec, endSec, lengthSec },
    requiresExternalGeneration: rule.external,
    ...(estimatedCostCny !== undefined ? { estimatedCostCny } : {}),
    salt,
    idempotencyKey: computeDramaRenderIdempotencyKey({
      shotId: input.shotId,
      engine: 'libtv',
      ...(input.modelKey ? { modelKey: input.modelKey } : {}),
      prompt: input.instruction || `shot-edit:${input.kind}`,
      durationSec,
      salt,
    }),
    issues,
    notes: [rule.note],
  };
}

// ---------------------------------------------------------------------------
// 4. 多语言版本矩阵与广告 A/B 变体
// ---------------------------------------------------------------------------

export interface DramaLanguageVariantItem {
  language: string;
  supported: boolean;
  isBase: boolean;
  reason: string;
  durationSec: number;
  estimatedCostCny?: number;
  salt: string;
}

export interface DramaLanguageVariantMatrix {
  groupId: string;
  shotId: string;
  baseLanguage?: string;
  items: DramaLanguageVariantItem[];
  submittableCount: number;
  estimatedTotalCostCny?: number;
  notes: string[];
}

/**
 * 多语言矩阵：语言只在模型原生音频且明确支持该语言时才可提交。
 * 不支持的语言不会被丢掉，而是带原因列出——否则用户以为已经出了全部版本。
 */
export function buildDramaLanguageVariantMatrix(input: {
  groupId: string;
  shotId: string;
  languages: string[];
  baseLanguage?: string;
  contract: Pick<DramaVideoModelContract, 'modelKey' | 'maxDurationSec' | 'nativeAudio' | 'supportedLanguages'> & Partial<DramaVideoModelContract>;
  durationSec: number;
}): DramaLanguageVariantMatrix {
  const supportedSet = new Set((input.contract.supportedLanguages || []).map((item) => String(item).toLowerCase()));
  const durationSec = Math.min(
    Math.max(1, Math.floor(input.durationSec || 1)),
    Math.max(1, Math.floor(input.contract.maxDurationSec || 1)),
  );
  const items: DramaLanguageVariantItem[] = input.languages.map((language) => {
    const isBase = !!input.baseLanguage && language === input.baseLanguage;
    const supported = input.contract.nativeAudio === true && supportedSet.has(String(language).toLowerCase());
    const salt = `language:${String(language).toLowerCase()}`;
    const estimatedCostCny = estimateLibtvVideoCostCny({ durationSec }, input.contract.pricing);
    return {
      language,
      supported,
      isBase,
      reason: !input.contract.nativeAudio
        ? '当前模型不支持原生音频：该语言需要走配音变体，不是重新生成。'
        : !supportedSet.has(String(language).toLowerCase())
          ? `模型契约未列出该语言（支持：${(input.contract.supportedLanguages || []).join('/') || '无'}）。`
          : isBase
            ? '基础语言，作为对照版本。'
            : '模型支持该语言的原声音频。',
      durationSec,
      ...(estimatedCostCny !== undefined ? { estimatedCostCny } : {}),
      salt,
    };
  });
  const submittable = items.filter((item) => item.supported);
  const costsKnown = submittable.every((item) => typeof item.estimatedCostCny === 'number') && submittable.length > 0;
  return {
    groupId: input.groupId,
    shotId: input.shotId,
    ...(input.baseLanguage ? { baseLanguage: input.baseLanguage } : {}),
    items,
    submittableCount: submittable.length,
    ...(costsKnown
      ? {
        estimatedTotalCostCny:
          Math.round(submittable.reduce((sum, item) => sum + (item.estimatedCostCny || 0), 0) * 100) / 100,
      }
      : {}),
    notes: [
      '语言只驱动原声与口型策略；字幕变体需要在剪辑台另行生成。',
      items.length && submittable.length < items.length
        ? `${items.length - submittable.length} 个语言版本不被当前模型支持，未计入提交数量。`
        : '全部语言版本均可提交。',
    ],
  };
}

export interface DramaAbTestAxis {
  key: string;
  label: string;
  /** 只写差异描述，公共部分留在 basePrompt，避免多处漂移。 */
  instruction: string;
}

export interface DramaAbTestVariant {
  variantKey: string;
  label: string;
  prompt: string;
  durationSec: number;
  estimatedCostCny?: number;
  salt: string;
  idempotencyKey: string;
}

export interface DramaAbTestPlan {
  groupId: string;
  shotId: string;
  basePrompt: string;
  variants: DramaAbTestVariant[];
  /** 被固定住的变量：A/B 只能动一个轴。 */
  controlledVariables: string[];
  notes: string[];
}

/** 广告 A/B 变体计划：共用镜头、参考与时长，只改变给定的指令轴。 */
export function buildDramaAbTestPlan(input: {
  groupId: string;
  shotId: string;
  basePrompt: string;
  axes: DramaAbTestAxis[];
  durationSec: number;
  modelKey?: string;
  references: DramaMediaReference[];
  pricing?: DramaEnginePricing;
}): DramaAbTestPlan {
  const durationSec = Math.max(1, Math.floor(input.durationSec || 1));
  const variants: DramaAbTestVariant[] = input.axes.map((axis) => {
    const prompt = `${input.basePrompt}\n${axis.instruction}`.trim();
    const salt = `ab:${axis.key}`;
    const estimatedCostCny = estimateLibtvVideoCostCny({ durationSec }, input.pricing);
    return {
      variantKey: axis.key,
      label: axis.label,
      prompt,
      durationSec,
      ...(estimatedCostCny !== undefined ? { estimatedCostCny } : {}),
      salt,
      idempotencyKey: computeDramaRenderIdempotencyKey({
        shotId: input.shotId,
        engine: 'libtv',
        ...(input.modelKey ? { modelKey: input.modelKey } : {}),
        prompt,
        durationSec,
        referenceIds: input.references.map((reference) => reference.id),
        salt,
      }),
    };
  });
  return {
    groupId: input.groupId,
    shotId: input.shotId,
    basePrompt: input.basePrompt,
    variants,
    controlledVariables: ['模型', '参考矩阵', '时长', '画幅', '基础提示词'],
    notes: [
      input.axes.length > 3
        ? `${input.axes.length} 个变体会成倍放大费用，建议先跑 2~3 个方向。`
        : '变体共用同一参考矩阵，结果差异可归因到指令轴。',
    ],
  };
}

/** 变体分组汇总：UI 用它把「同一组不同变体」并排展示。 */
export interface DramaVariantGroupRow {
  task: DramaExternalRenderTask;
  label: string;
  latestStatus: DramaExternalTaskStatus;
  waitedSec: number;
}

export function groupDramaVariantTasks(input: {
  tasks: DramaExternalRenderTask[];
  groupId: string;
  now?: number;
}): { groupId: string; rows: DramaVariantGroupRow[] } {
  const now = input.now ?? Date.now();
  const rows = input.tasks
    .filter((task) => task.variantGroup === input.groupId)
    .sort((a, b) => (a.variantLabel || '').localeCompare(b.variantLabel || ''))
    .map((task) => ({
      task,
      label: task.variantLabel || task.language || task.modelKey || task.variantGroup || task.id,
      latestStatus: task.status,
      waitedSec: Math.max(0, Math.round((now - task.updatedAt) / 1000)),
    }));
  return { groupId: input.groupId, rows };
}

// ---------------------------------------------------------------------------
// 5. 批量任务队列与部分失败重试
// ---------------------------------------------------------------------------

export interface DramaExternalBatchQueueItem {
  shotId: string;
  action: DramaExternalBatchPlanItem['action'];
  taskId?: string;
  idempotencyKey?: string;
  status: DramaExternalTaskStatus | 'not-started';
  reason?: string;
  error?: string;
  attempts: number;
  updatedAt: number;
}

export interface DramaExternalBatchQueue {
  id: string;
  episodeId: string;
  createdAt: number;
  updatedAt: number;
  /** 授权口径必须与确认单一致：试拍与批量分开授权。 */
  authorizationScope: 'trial-shot' | 'batch';
  budgetRemainingCny?: number;
  items: DramaExternalBatchQueueItem[];
}

export function createDramaExternalBatchQueue(input: {
  id: string;
  episodeId: string;
  planItems: DramaExternalBatchPlanItem[];
  authorizationScope?: 'trial-shot' | 'batch';
  budgetRemainingCny?: number;
  now?: number;
}): DramaExternalBatchQueue {
  const now = input.now ?? Date.now();
  return {
    id: input.id,
    episodeId: input.episodeId,
    createdAt: now,
    updatedAt: now,
    authorizationScope: input.authorizationScope || 'batch',
    ...(input.budgetRemainingCny !== undefined ? { budgetRemainingCny: input.budgetRemainingCny } : {}),
    items: input.planItems.map((item) => ({
      shotId: item.shotId,
      action: item.action,
      ...(item.taskId ? { taskId: item.taskId } : {}),
      ...(item.idempotencyKey ? { idempotencyKey: item.idempotencyKey } : {}),
      status: item.status,
      ...(item.reason ? { reason: item.reason } : {}),
      attempts: 0,
      updatedAt: now,
    })),
  };
}

export function markDramaExternalBatchQueueItem(
  queue: DramaExternalBatchQueue,
  shotId: string,
  patch: Partial<Pick<DramaExternalBatchQueueItem, 'status' | 'taskId' | 'idempotencyKey' | 'reason' | 'error' | 'attempts' | 'action'>>,
  now = Date.now(),
): DramaExternalBatchQueue {
  return {
    ...queue,
    updatedAt: now,
    items: queue.items.map((item) => {
      if (item.shotId !== shotId) return item;
      const next: DramaExternalBatchQueueItem = {
        ...item,
        ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
        updatedAt: now,
      };
      return next;
    }),
  };
}

/**
 * 只把失败项重新排队；已完成 / 待验收 / 跳过的项一律不动。
 * 保留原幂等键，重试仍是「按原键恢复」而不是新付费任务。
 */
export function retryFailedDramaExternalBatchQueue(
  queue: DramaExternalBatchQueue,
  now = Date.now(),
): { queue: DramaExternalBatchQueue; retriedShotIds: string[] } {
  const retriedShotIds: string[] = [];
  const items = queue.items.map((item) => {
    if (item.status !== 'failed') return item;
    retriedShotIds.push(item.shotId);
    return {
      ...item,
      status: 'queued' as const,
      action: 'resume' as const,
      attempts: item.attempts + 1,
      reason: '按原幂等键重试失败任务。',
      error: undefined,
      updatedAt: now,
    };
  });
  return { queue: { ...queue, updatedAt: now, items }, retriedShotIds };
}

export interface DramaExternalBatchQueueProgress {
  total: number;
  queued: number;
  running: number;
  review: number;
  completed: number;
  failed: number;
  cancelled: number;
  skipped: number;
  /** 仍在原任务上的数量：running + queued。 */
  inFlight: number;
  settled: boolean;
}

export function dramaExternalBatchQueueProgress(queue: DramaExternalBatchQueue): DramaExternalBatchQueueProgress {
  const count = (status: DramaExternalBatchQueueItem['status']) => queue.items.filter((item) => item.status === status).length;
  const skipped = queue.items.filter((item) => item.action === 'skip').length;
  const queued = count('queued');
  const running = count('running');
  return {
    total: queue.items.length,
    queued,
    running,
    review: count('review'),
    completed: count('completed'),
    failed: count('failed'),
    cancelled: count('cancelled'),
    skipped,
    inFlight: queued + running,
    settled: queued + running === 0,
  };
}
