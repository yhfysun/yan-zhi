import { describe, expect, it } from 'vitest';
import {
  applyDramaLibtvSyncResult,
  buildDramaAbTestPlan,
  buildDramaLanguageVariantMatrix,
  buildDramaLibtvSyncPlan,
  buildDramaModelComparisonPlan,
  buildDramaShotEditPlan,
  collectDramaSyncEntities,
  createDramaExternalBatchQueue,
  dramaExternalBatchQueueProgress,
  groupDramaVariantTasks,
  markDramaExternalBatchQueueItem,
  retryFailedDramaExternalBatchQueue,
  summarizeDramaModelComparison,
} from './libtv-p2';
import {
  createDramaExternalRenderTask,
  transitionDramaExternalTask,
  type DramaExternalRenderTask,
  type DramaVideoModelContract,
} from './libtv';
import type { DramaProject } from './production';

const baseContract: DramaVideoModelContract = {
  modelKey: 'happy-wan-v3',
  maxDurationSec: 45,
  maxReferences: 9,
  supportedReferenceRoles: ['character-identity', 'scene', 'first-frame', 'video-motion'],
  nativeAudio: true,
  supportedLanguages: ['zh', 'en', 'ja', 'th', 'es'],
  inputKinds: ['text', 'image', 'video'],
  supportsFirstFrame: true,
  pricing: { currency: 'CNY', perSecond: 0.5, source: 'provider-live' },
  contractSource: 'provider-live',
};

// ---------------------------------------------------------------------------
// 1. 项目受控同步
// ---------------------------------------------------------------------------

describe('collectDramaSyncEntities', () => {
  it('采集剧本 / 分集 / 分镜 / 时间线 / 角色 / 场景 / 节点', () => {
    const project = {
      id: 'p1', title: '夜行者', logline: 'x', genre: '悬疑', artStyle: '写实',
      targetPlatform: '抖音', aspect: '9:16', fps: 24,
      characters: [{ id: 'c1', name: '林哥', role: '主角', baseAnchor: '', voiceId: '', voiceStyle: '', variants: [] }],
      scenes: [{ id: 'sc1', name: '巷子', time: '夜', light: '低照度', palette: '冷', anchor: '', referenceStatus: 'ready' }],
      episodes: [{
        id: 'e1', no: 1, title: '第1集', synopsis: '', hook: '', targetDurationSec: 60,
        shots: [{
          id: 'sh1', no: 1, title: '巷口', duration: 5, shotSize: '中景', action: '',
          dialogue: '', characterIds: ['c1'], sceneId: 'sc1',
          references: [{ id: 'r1', role: 'character-identity', label: '林哥', nodeId: 'n1' }],
          renderReferences: [], externalTasks: [], evidence: [], outputs: [],
          status: 'draft', stage: { location: '', camera: null, actors: [] },
        }],
        status: 'draft',
      }],
      proposals: [], selectedProposalId: '', selectedEpisodeId: '', selectedShotId: '',
      selectedCharacterId: '', activeStage: 'proposal', proposalLocked: false,
    } as unknown as DramaProject;

    const entities = collectDramaSyncEntities(project);
    const kinds = entities.map((e) => e.kind);
    expect(kinds).toContain('script');
    expect(kinds).toContain('character');
    expect(kinds).toContain('scene');
    expect(kinds).toContain('episode');
    expect(kinds).toContain('shot');
    expect(kinds).toContain('timeline');
    expect(kinds).toContain('node');
    expect(entities.every((e) => e.revision.length > 0)).toBe(true);
  });
});

describe('buildDramaLibtvSyncPlan', () => {
  const project = {
    id: 'p1', title: '测试', logline: '', genre: '', artStyle: '',
    targetPlatform: '', aspect: '16:9', fps: 24,
    characters: [], scenes: [], episodes: [], proposals: [],
    selectedProposalId: '', selectedEpisodeId: '', selectedShotId: '',
    selectedCharacterId: '', activeStage: 'proposal', proposalLocked: false,
  } as unknown as DramaProject;

  it('无历史状态时所有实体为 create', () => {
    const plan = buildDramaLibtvSyncPlan({ project });
    expect(plan.summary.create).toBeGreaterThan(0);
    expect(plan.summary.update).toBe(0);
  });

  it('指纹一致 → unchanged（includeUnchanged 时出现）', () => {
    const first = buildDramaLibtvSyncPlan({ project });
    const items = first.items.map((i) => ({
      entityKey: i.entityKey, revision: i.localRevision || '',
    }));
    const state = applyDramaLibtvSyncResult({ results: items, now: 1000 });
    const second = buildDramaLibtvSyncPlan({ project, state, includeUnchanged: true });
    expect(second.summary.unchanged).toBeGreaterThan(0);
    expect(second.summary.create).toBe(0);
  });

  it('本地已删实体报告为 orphan，不自动删除', () => {
    const state = applyDramaLibtvSyncResult({
      results: [{ entityKey: 'character:ghost', revision: 'old-rev' }],
    });
    const plan = buildDramaLibtvSyncPlan({ project, state });
    expect(plan.summary.orphan).toBe(1);
    expect(plan.items.find((i) => i.entityKey === 'character:ghost')?.action).toBe('orphan');
  });

  it('orphan 数量出现在 notes 中', () => {
    const state = applyDramaLibtvSyncResult({
      results: [{ entityKey: 'shot:gone', revision: 'rev' }],
    });
    const plan = buildDramaLibtvSyncPlan({ project, state });
    expect(plan.notes.some((n) => n.includes('1 个远端实体'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. 多模型对比
// ---------------------------------------------------------------------------

describe('buildDramaModelComparisonPlan', () => {
  const groupId = 'cmp-test';
  const prompt = '雨夜街头追逐';

  it('全部候选可用时 submittableCount = candidates.length', () => {
    const plan = buildDramaModelComparisonPlan({
      groupId, shotId: 's1', prompt, references: [],
      candidates: [baseContract, { ...baseContract, modelKey: 'wan-v2', maxDurationSec: 10 }],
      requestedDurationSec: 8,
    });
    expect(plan.submittableCount).toBe(2);
    expect(plan.candidates.every((c) => c.ok)).toBe(true);
  });

  it('时长超限的候选 ok=false，不静默剔除', () => {
    const plan = buildDramaModelComparisonPlan({
      groupId, shotId: 's1', prompt, references: [],
      candidates: [baseContract, { ...baseContract, modelKey: 'short-model', maxDurationSec: 5 }],
      requestedDurationSec: 10,
    });
    const short = plan.candidates.find((c) => c.modelKey === 'short-model');
    expect(short?.ok).toBe(false);
    expect(short?.issues.length).toBeGreaterThan(0);
    expect(plan.submittableCount).toBe(1);
  });

  it('缺价模型不出现在 estimatedTotalCostCny', () => {
    const noPricing = { ...baseContract, modelKey: 'free-model', pricing: undefined, contractSource: 'unknown' as const };
    const plan = buildDramaModelComparisonPlan({
      groupId, shotId: 's1', prompt, references: [],
      candidates: [baseContract, noPricing],
      requestedDurationSec: 5,
    });
    expect(plan.estimatedTotalCostCny).toBeUndefined();
  });
});

describe('summarizeDramaModelComparison', () => {
  const tasks: DramaExternalRenderTask[] = [
    transitionDramaExternalTask(
      createDramaExternalRenderTask({ id: 't1', shotId: 's1', idempotencyKey: 'k1' }),
      'running', { taskId: 'r1' },
    ),
    createDramaExternalRenderTask({ id: 't2', shotId: 's1', idempotencyKey: 'k2' }),
  ];
  tasks[0].modelKey = 'model-a';
  tasks[0].comparisonGroupId = 'cmp-1';
  tasks[1].modelKey = 'model-b';
  tasks[1].comparisonGroupId = 'cmp-1';

  it('按 modelKey 横向对齐，缺失模型也占位', () => {
    const result = summarizeDramaModelComparison({
      groupId: 'cmp-1', modelKeys: ['model-a', 'model-b', 'model-c'], tasks,
    });
    expect(result.rows).toHaveLength(3);
    expect(result.rows.find((r) => r.modelKey === 'model-c')?.latestStatus).toBe('not-started');
  });

  it('progress.done 统计 completed/review 状态', () => {
    const completedTask = transitionDramaExternalTask(
      transitionDramaExternalTask(
        createDramaExternalRenderTask({ id: 't3', shotId: 's1', idempotencyKey: 'k3' }),
        'running',
      ), 'review',
    );
    completedTask.modelKey = 'model-a';
    completedTask.comparisonGroupId = 'cmp-2';
    const result = summarizeDramaModelComparison({ groupId: 'cmp-2', tasks: [completedTask] });
    expect(result.progress.done).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 3. 时间戳编辑 / 局部重生成 / 配音 / 字幕
// ---------------------------------------------------------------------------

describe('buildDramaShotEditPlan', () => {
  const shotId = 'sh1';

  it('timestamp-cut 不产生外部付费任务', () => {
    const plan = buildDramaShotEditPlan({
      shotId, kind: 'timestamp-cut', shotDurationSec: 10, startSec: 2, endSec: 5, hasOutput: true,
    });
    expect(plan.requiresExternalGeneration).toBe(false);
    expect(plan.estimatedCostCny).toBeUndefined();
    expect(plan.issues).toHaveLength(0);
  });

  it('局部重生成窗口有效时产生费用估算', () => {
    const plan = buildDramaShotEditPlan({
      shotId, kind: 'partial-regenerate', shotDurationSec: 10, startSec: 1, endSec: 6,
      contract: baseContract, hasOutput: true,
    });
    expect(plan.requiresExternalGeneration).toBe(true);
    expect(plan.estimatedCostCny).toBeGreaterThan(0);
  });

  it('窗口超出镜头时长 → 裁剪 + issue', () => {
    const plan = buildDramaShotEditPlan({
      shotId, kind: 'timestamp-cut', shotDurationSec: 10, startSec: 0, endSec: 20, hasOutput: true,
    });
    expect(plan.window.endSec).toBe(10);
    expect(plan.issues.some((i) => i.code === 'window-exceeds-shot')).toBe(true);
  });

  it('窗口无效（end <= start）→ issue', () => {
    const plan = buildDramaShotEditPlan({
      shotId, kind: 'timestamp-cut', shotDurationSec: 10, startSec: 5, endSec: 3, hasOutput: true,
    });
    expect(plan.issues.some((i) => i.code === 'invalid-window')).toBe(true);
  });

  it('窗口过短 → issue', () => {
    const plan = buildDramaShotEditPlan({
      shotId, kind: 'dubbing', shotDurationSec: 10, startSec: 2, endSec: 3, hasOutput: true,
    });
    expect(plan.issues.some((i) => i.code === 'window-too-short')).toBe(true);
  });

  it('局部重生成窗口超出模型上限 → issue', () => {
    const plan = buildDramaShotEditPlan({
      shotId, kind: 'partial-regenerate', shotDurationSec: 50, startSec: 0, endSec: 46,
      contract: { ...baseContract, maxDurationSec: 45 }, hasOutput: true,
    });
    expect(plan.issues.some((i) => i.code === 'window-exceeds-model')).toBe(true);
  });

  it('无产物时 timestamp-cut / dubbing / subtitle → no-source-output issue', () => {
    const kinds = ['timestamp-cut', 'dubbing', 'subtitle'] as const;
    for (const kind of kinds) {
      const plan = buildDramaShotEditPlan({
        shotId, kind, shotDurationSec: 10, startSec: 0, endSec: 5, hasOutput: false,
      });
      expect(plan.issues.some((i) => i.code === 'no-source-output')).toBe(true);
    }
  });

  it('无产物时 partial-regenerate → 不阻断（生成新内容，不需要现有产物）', () => {
    const plan = buildDramaShotEditPlan({
      shotId, kind: 'partial-regenerate', shotDurationSec: 10, startSec: 1, endSec: 5,
      hasOutput: false, contract: baseContract,
    });
    expect(plan.issues.some((i) => i.code === 'no-source-output')).toBe(false);
  });

  it('幂等键稳定：相同参数 → 相同 key', () => {
    const p1 = buildDramaShotEditPlan({ shotId, kind: 'partial-regenerate', shotDurationSec: 10, startSec: 1, endSec: 5, instruction: '加亮' });
    const p2 = buildDramaShotEditPlan({ shotId, kind: 'partial-regenerate', shotDurationSec: 10, startSec: 1, endSec: 5, instruction: '加亮' });
    expect(p1.idempotencyKey).toBe(p2.idempotencyKey);
  });
});

// ---------------------------------------------------------------------------
// 4. 多语言矩阵 / A/B 变体
// ---------------------------------------------------------------------------

describe('buildDramaLanguageVariantMatrix', () => {
  const groupId = 'lang-1';

  it('支持的语言 supported=true，不支持的 supported=false', () => {
    const matrix = buildDramaLanguageVariantMatrix({
      groupId, shotId: 's1', languages: ['zh', 'en', 'ko'],
      contract: baseContract, durationSec: 5,
    });
    expect(matrix.items.find((i) => i.language === 'zh')?.supported).toBe(true);
    expect(matrix.items.find((i) => i.language === 'ko')?.supported).toBe(false);
    expect(matrix.submittableCount).toBe(2);
  });

  it('nativeAudio=false 时全部不支持，说明原因', () => {
    const noAudio = { ...baseContract, nativeAudio: false };
    const matrix = buildDramaLanguageVariantMatrix({
      groupId, shotId: 's1', languages: ['zh', 'en'],
      contract: noAudio, durationSec: 5,
    });
    expect(matrix.submittableCount).toBe(0);
    expect(matrix.items.every((i) => i.reason.includes('原生音频'))).toBe(true);
  });

  it('baseLanguage 标记为基准', () => {
    const matrix = buildDramaLanguageVariantMatrix({
      groupId, shotId: 's1', languages: ['zh', 'en'], baseLanguage: 'zh',
      contract: baseContract, durationSec: 5,
    });
    expect(matrix.items.find((i) => i.language === 'zh')?.isBase).toBe(true);
    expect(matrix.items.find((i) => i.language === 'en')?.isBase).toBe(false);
  });
});

describe('buildDramaAbTestPlan', () => {
  const groupId = 'ab-1';

  it('每个轴一个变体，幂等键各不相同', () => {
    const plan = buildDramaAbTestPlan({
      groupId, shotId: 's1', basePrompt: '街头追逐',
      axes: [
        { key: 'hook', label: '钩子前置', instruction: '开头 2 秒直接冲突' },
        { key: 'closeup', label: '产品特写', instruction: '插入材质微距' },
      ],
      durationSec: 5, references: [], pricing: baseContract.pricing,
    });
    expect(plan.variants).toHaveLength(2);
    const keys = new Set(plan.variants.map((v) => v.idempotencyKey));
    expect(keys.size).toBe(2);
  });

  it('controlledVariables 含模型/参考矩阵/时长/画幅', () => {
    const plan = buildDramaAbTestPlan({
      groupId, shotId: 's1', basePrompt: 'x',
      axes: [{ key: 'a', label: 'A', instruction: 'x' }],
      durationSec: 5, references: [],
    });
    expect(plan.controlledVariables).toEqual(
      expect.arrayContaining(['模型', '参考矩阵', '时长', '画幅']),
    );
  });

  it('>3 个轴时 notes 警告费用放大', () => {
    const plan = buildDramaAbTestPlan({
      groupId, shotId: 's1', basePrompt: 'x',
      axes: Array.from({ length: 4 }, (_, i) => ({ key: `a${i}`, label: `A${i}`, instruction: 'x' })),
      durationSec: 5, references: [],
    });
    expect(plan.notes.some((n) => n.includes('放大'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 5. 变体分组（groupDramaVariantTasks）
// ---------------------------------------------------------------------------

describe('groupDramaVariantTasks', () => {
  it('按 variantGroup 过滤并按标签排序', () => {
    const t1 = createDramaExternalRenderTask({ id: 't1', shotId: 's1', idempotencyKey: 'k1' });
    t1.variantGroup = 'g1'; t1.variantLabel = 'A';
    const t2 = createDramaExternalRenderTask({ id: 't2', shotId: 's1', idempotencyKey: 'k2' });
    t2.variantGroup = 'g1'; t2.variantLabel = 'B';
    const t3 = createDramaExternalRenderTask({ id: 't3', shotId: 's1', idempotencyKey: 'k3' });
    t3.variantGroup = 'g2';
    const result = groupDramaVariantTasks({ tasks: [t2, t1, t3], groupId: 'g1' });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].label).toBe('A');
  });
});

// ---------------------------------------------------------------------------
// 6. 批量任务队列
// ---------------------------------------------------------------------------

describe('批量任务队列', () => {
  const now = 1000;
  const planItems = [
    { shotId: 's1', action: 'submit' as const, status: 'queued' as const, reason: '' },
    { shotId: 's2', action: 'resume' as const, status: 'failed' as const, reason: '超时' },
    { shotId: 's3', action: 'skip' as const, status: 'queued' as const, reason: '未授权' },
  ];

  it('createDramaExternalBatchQueue 初始 status 对应 planItems', () => {
    const queue = createDramaExternalBatchQueue({
      id: 'q1', episodeId: 'e1', planItems, authorizationScope: 'batch', now,
    });
    expect(queue.items).toHaveLength(3);
    expect(queue.items.find((i) => i.shotId === 's1')?.status).toBe('queued');
    expect(queue.authorizationScope).toBe('batch');
  });

  it('retryFailedDramaExternalBatchQueue 只重排失败项，保留原幂等键', () => {
    let queue = createDramaExternalBatchQueue({ id: 'q1', episodeId: 'e1', planItems, now });
    queue = markDramaExternalBatchQueueItem(queue, 's1', { status: 'completed' });
    const { queue: retried, retriedShotIds } = retryFailedDramaExternalBatchQueue(queue);
    expect(retriedShotIds).toContain('s2');
    expect(retriedShotIds).not.toContain('s1');
    expect(retried.items.find((i) => i.shotId === 's2')?.status).toBe('queued');
    expect(retried.items.find((i) => i.shotId === 's2')?.action).toBe('resume');
    expect(retried.items.find((i) => i.shotId === 's2')?.attempts).toBe(1);
  });

  it('dramaExternalBatchQueueProgress 统计各类数量', () => {
    let queue = createDramaExternalBatchQueue({ id: 'q1', episodeId: 'e1', planItems, now });
    queue = markDramaExternalBatchQueueItem(queue, 's1', { status: 'running' });
    const progress = dramaExternalBatchQueueProgress(queue);
    expect(progress.total).toBe(3);
    expect(progress.running).toBe(1);
    expect(progress.failed).toBe(1);
    expect(progress.skipped).toBe(1);
    // s1 running + s3 status=queued（action=skip 不等于 status=cancelled，仍计 inFlight）
    expect(progress.inFlight).toBe(2);
    expect(progress.settled).toBe(false);
  });

  it('全部完成后 settled=true', () => {
    let queue = createDramaExternalBatchQueue({ id: 'q2', episodeId: 'e1', planItems: [planItems[0]], now });
    queue = markDramaExternalBatchQueueItem(queue, 's1', { status: 'completed' });
    expect(dramaExternalBatchQueueProgress(queue).settled).toBe(true);
  });
});
