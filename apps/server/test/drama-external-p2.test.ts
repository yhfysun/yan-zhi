/**
 * P2 验收：项目同步 / 多模型对比 / 时间窗编辑 / 变体矩阵 / 批量队列（方案 §9 P2）。
 *
 * 走真实文件存储（临时 DATA_DIR），验证幂等、契约拦截与持久化；
 * 不 mock drama-store，因为「重启后仍能读到原任务」正是 P2 的核心性质。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createSeedDramaProjects,
  type DramaReferenceRole,
} from '@yan-zhi/shared';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-drama-p2-'));
process.env.DATA_DIR = dataDir;

let store: typeof import('../src/services/drama-store.js');
let gateway: typeof import('../src/services/drama-external-render.js');

const USER = 'u-p2';
const PROJECT_ID = 'drama-wuyin-town';
const SHOT_ID = 'wuyin-shot-2';
const EPISODE_ID = 'wuyin-ep-1';

const contract = {
  modelKey: 'happy-wan-p2',
  maxDurationSec: 45,
  maxReferences: 9,
  supportedReferenceRoles: ['first-frame', 'character-identity', 'scene', 'character-outfit'] as DramaReferenceRole[],
  supportsFirstFrame: true,
  nativeAudio: true,
  supportedLanguages: ['zh', 'en'],
  inputKinds: ['text', 'image'] as Array<'text' | 'image' | 'video' | 'audio'>,
  pricing: { currency: 'CNY' as const, perSecond: 0.5, source: 'provider-live' as const },
};

beforeAll(async () => {
  store = await import('../src/services/drama-store.js');
  gateway = await import('../src/services/drama-external-render.js');
  store.saveDramaProjects(USER, createSeedDramaProjects());
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  } catch {
    // Windows SQLite 文件锁：测试全通过后清理失败可忽略，临时目录由 OS 定期回收。
  }
});

// ---------------------------------------------------------------------------
// project_sync
// ---------------------------------------------------------------------------

describe('project_sync', () => {
  it('plan 初始状态全部实体为 create', () => {
    const plan = gateway.planDramaProjectSync({ userId: USER, projectId: PROJECT_ID });
    expect(plan.summary.create).toBeGreaterThan(0);
    expect(plan.summary.update).toBe(0);
  });

  it('record 回写后 plan 显示 unchanged', () => {
    const plan = gateway.planDramaProjectSync({ userId: USER, projectId: PROJECT_ID });
    const results = plan.items
      .filter((item) => item.action === 'create')
      .map((item) => ({ entityKey: item.entityKey, revision: item.localRevision || '' }));
    gateway.recordDramaProjectSync({ userId: USER, projectId: PROJECT_ID, results });
    const plan2 = gateway.planDramaProjectSync({ userId: USER, projectId: PROJECT_ID, includeUnchanged: true });
    expect(plan2.summary.unchanged).toBeGreaterThan(0);
    expect(plan2.summary.create).toBe(0);
  });

  it('orphan：远端有记录但本地不存在 → orphan 计数 ≥ 1', () => {
    gateway.recordDramaProjectSync({
      userId: USER, projectId: PROJECT_ID,
      results: [{ entityKey: 'shot:ghost-99', revision: 'x' }],
    });
    const plan = gateway.planDramaProjectSync({ userId: USER, projectId: PROJECT_ID });
    expect(plan.summary.orphan).toBeGreaterThanOrEqual(1);
    expect(plan.items.find((i) => i.entityKey === 'shot:ghost-99')?.action).toBe('orphan');
  });
});

// ---------------------------------------------------------------------------
// model_compare
// ---------------------------------------------------------------------------

describe('model_compare', () => {
  const cmpContract2 = { ...contract, modelKey: 'wan-alt-model' };

  it('同镜头同提示词二次提交 → resumed=true（不重复付费）', () => {
    const r1 = gateway.submitDramaModelComparison({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      candidates: [contract, cmpContract2],
      prompt: '雨夜追逐-p2-test',
    });
    expect(r1.submitted.length).toBe(2);
    expect(r1.submitted.every((s) => !s.resumed)).toBe(true);

    const r2 = gateway.submitDramaModelComparison({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      candidates: [contract, cmpContract2],
      prompt: '雨夜追逐-p2-test',
    });
    expect(r2.submitted.every((s) => s.resumed)).toBe(true);
  });

  it('契约不通过的候选进 blocked，不静默剔除', () => {
    const shortContract = { ...contract, modelKey: 'too-short-model', maxDurationSec: 1 };
    const result = gateway.submitDramaModelComparison({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      candidates: [contract, shortContract],
      prompt: '超长镜头测试',
      durationSec: 10,
    });
    expect(result.blocked.length).toBeGreaterThan(0);
    expect(result.blocked.find((b) => b.modelKey === 'too-short-model')).toBeTruthy();
  });

  it('report 按 modelKey 横向对齐，含 not-started 占位', () => {
    const submitted = gateway.submitDramaModelComparison({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      candidates: [contract, cmpContract2],
      prompt: '报告测试',
    });
    const report = gateway.reportDramaModelComparison({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      groupId: submitted.groupId,
      modelKeys: ['happy-wan-p2', 'wan-alt-model', 'never-submitted'],
    });
    expect(report.rows.length).toBe(3);
    expect(report.rows.find((r) => r.modelKey === 'never-submitted')?.latestStatus).toBe('not-started');
  });
});

// ---------------------------------------------------------------------------
// shot_edit
// ---------------------------------------------------------------------------

describe('shot_edit', () => {
  it('previewDramaShotEdit：timestamp-cut 无产物时 no-source-output issue', () => {
    const plan = gateway.previewDramaShotEdit({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      kind: 'timestamp-cut', startSec: 0, endSec: 3,
    });
    expect(plan.issues.some((i) => i.code === 'no-source-output')).toBe(true);
    expect(plan.requiresExternalGeneration).toBe(false);
  });

  it('previewDramaShotEdit：partial-regenerate 不要求已有产物（生成新内容）', () => {
    const plan = gateway.previewDramaShotEdit({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      kind: 'partial-regenerate', startSec: 1, endSec: 5,
      contract,
    });
    // partial-regenerate 生成新片段，不应因无产物而阻断
    expect(plan.requiresExternalGeneration).toBe(true);
  });

  it('submitDramaShotEdit：partial-regenerate 有效窗口产生 queued 任务', () => {
    const result = gateway.submitDramaShotEdit({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      kind: 'partial-regenerate', startSec: 1, endSec: 5,
      contract,
    });
    expect(result.task?.status).toBe('queued');
  });

  it('submitDramaShotEdit：重复提交 → resumed=true', () => {
    const r1 = gateway.submitDramaShotEdit({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      kind: 'partial-regenerate', startSec: 1, endSec: 5,
      contract,
    });
    expect(r1.resumed).toBe(true);
  });

  it('submitDramaShotEdit：无效窗口（end < start）抛阻断错误', () => {
    expect(() =>
      gateway.submitDramaShotEdit({
        userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
        kind: 'timestamp-cut', startSec: 5, endSec: 3,
      }),
    ).toThrow();
  });
});

// ---------------------------------------------------------------------------
// variant_matrix（语言矩阵 / A/B）
// ---------------------------------------------------------------------------

describe('variant_matrix', () => {
  it('language 模式：不支持的语言被跳过，不进 submitted', () => {
    const result = gateway.submitDramaLanguageVariants({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      languages: ['zh', 'ko'], contract,
    });
    expect(result.submitted.some((s) => s.language === 'zh')).toBe(true);
    expect(result.submitted.some((s) => s.language === 'ko')).toBe(false);
    expect(result.skipped.some((s) => s.label === 'ko')).toBe(true);
  });

  it('A/B 模式：每个轴一个变体，幂等键各不相同', () => {
    const result = gateway.submitDramaAbVariants({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      axes: [
        { key: 'hook', label: '钩子前置', instruction: '冲突前置' },
        { key: 'closeup', label: '产品特写', instruction: '材质微距' },
      ],
      contract, prompt: '街头追逐-p2',
    });
    expect(result.submitted.length).toBe(2);
    const keys = new Set(result.submitted.map((s) => s.task.idempotencyKey));
    expect(keys.size).toBe(2);
  });

  it('previewDramaVariantMatrix：language 模式含不支持项并给原因', () => {
    const plan = gateway.previewDramaVariantMatrix({
      userId: USER, projectId: PROJECT_ID, shotId: SHOT_ID,
      mode: 'language', languages: ['zh', 'fr'], contract,
    });
    const matrix = (plan as { languageMatrix?: { items: Array<{ language: string; supported: boolean }> } }).languageMatrix;
    expect(matrix?.items.find((i) => i.language === 'zh')?.supported).toBe(true);
    expect(matrix?.items.find((i) => i.language === 'fr')?.supported).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// batch_queue
// ---------------------------------------------------------------------------

describe('batch_queue', () => {
  const Q_ID = `queue-p2-${Date.now()}`;

  it('create → list 可见队列', () => {
    const created = gateway.createDramaExternalRenderQueue({
      userId: USER, projectId: PROJECT_ID, episodeId: EPISODE_ID,
      shotIds: [SHOT_ID], approvedShotIds: [SHOT_ID],
      authorizationScope: 'batch',
      queueId: Q_ID,
    });
    expect(created.queue.id).toBe(Q_ID);
    expect(created.queue.items.length).toBeGreaterThanOrEqual(0);
    const listed = gateway.listDramaExternalRenderQueues({ userId: USER, projectId: PROJECT_ID });
    expect(listed.some((q) => q.id === Q_ID)).toBe(true);
  });

  it('retry 无失败项时 retriedShotIds 为空', () => {
    const result = gateway.retryDramaExternalRenderQueue({
      userId: USER, projectId: PROJECT_ID, queueId: Q_ID,
    });
    expect(result.retriedShotIds).toHaveLength(0);
  });

  it('mark 更新单项状态后可在 progress 中反映', () => {
    gateway.markDramaExternalRenderQueueItem({
      userId: USER, projectId: PROJECT_ID, queueId: Q_ID,
      shotId: SHOT_ID, patch: { status: 'running' },
    });
    const listed = gateway.listDramaExternalRenderQueues({ userId: USER, projectId: PROJECT_ID });
    const q = listed.find((item) => item.id === Q_ID);
    expect(q?.items.find((i) => i.shotId === SHOT_ID)?.status).toBe('running');
  });
});
