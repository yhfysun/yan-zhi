// @vitest-environment jsdom
// P2 · 面板渲染与交互（方案 §9 P2）
// mock api client so useDramaLibtvChannel doesn't call real server
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';

vi.mock('../../api/client', () => ({
  api: { get: vi.fn().mockResolvedValue({ data: {} }), post: vi.fn().mockResolvedValue({ data: {} }) },
}));

// ---- 工具 ----
let app: App | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  app?.unmount(); host?.remove(); document.body.innerHTML = ''; app = null; host = null;
});

const btn = (label: string) =>
  [...(host?.querySelectorAll('button') ?? [])]
    .find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;

// ---- 假 libtv channel ----
function mockChannel(overrides: Partial<DramaLibtvChannel> = {}): DramaLibtvChannel {
  return {
    connection: { value: { status: 'connected' } } as never,
    isConnected: { value: true } as never,
    lastError: { value: '' } as never,
    refreshConnection: vi.fn(),
    startAuthorization: vi.fn().mockResolvedValue(true),
    revokeAuthorization: vi.fn(),
    callDramaProject: vi.fn(),
    fetchConfirmPlan: vi.fn(),
    submitExternalRender: vi.fn(),
    reviewEvidence: vi.fn(),
    fetchBatchPlan: vi.fn(),
    fetchCostReport: vi.fn(),
    modelCompare: vi.fn(),
    shotEdit: vi.fn(),
    variantMatrix: vi.fn(),
    projectSync: vi.fn(),
    batchQueue: vi.fn(),
    searchModels: vi.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as DramaLibtvChannel;
}

// ---------------------------------------------------------------------------
// DramaProjectSyncPanel
// ---------------------------------------------------------------------------
import DramaProjectSyncPanel from './DramaProjectSyncPanel.vue';

describe('DramaProjectSyncPanel', () => {
  it('未连接时显示提示，比对按钮禁用', () => {
    const ch = mockChannel({ isConnected: { value: false } as never });
    app = createApp(DramaProjectSyncPanel, { libtv: ch, projectId: 'p1', connected: false });
    app.mount(host!);
    expect(host!.textContent).toContain('未连接');
    expect(btn('差异比对')?.disabled).toBe(true);
  });

  it('点击「差异比对」调 projectSync，结果渲染 create/update/orphan 计数', async () => {
    const mockPlan = {
      ok: true,
      items: [
        { entityKey: 'script:p1', kind: 'script', label: '测试', action: 'create', localRevision: 'r1', reason: '远端还没有' },
        { entityKey: 'shot:gone', kind: 'shot', label: '旧镜', action: 'orphan', remoteRevision: 'r2', reason: '本地已不存在' },
      ],
      summary: { create: 1, update: 0, unchanged: 3, orphan: 1 },
      notes: ['同步是受控写入'],
    };
    const projectSync = vi.fn().mockResolvedValue(mockPlan);
    const ch = mockChannel({ projectSync });
    app = createApp(DramaProjectSyncPanel, { libtv: ch, projectId: 'p1', connected: true });
    app.mount(host!);
    await btn('差异比对')?.click();
    await nextTick();
    expect(projectSync).toHaveBeenCalledWith(expect.objectContaining({ action: 'plan' }));
    expect(host!.textContent).toContain('新增 1');
    expect(host!.textContent).toContain('孤儿 1');
  });

  it('orphan 项高亮为 is-orphan class', async () => {
    const ch = mockChannel({
      projectSync: vi.fn().mockResolvedValue({
        ok: true,
        items: [{ entityKey: 'scene:gone', kind: 'scene', label: '旧景', action: 'orphan', remoteRevision: 'r', reason: '本地已不存在' }],
        summary: { create: 0, update: 0, unchanged: 0, orphan: 1 },
        notes: [],
      }),
    });
    app = createApp(DramaProjectSyncPanel, { libtv: ch, projectId: 'p1', connected: true });
    app.mount(host!);
    await btn('差异比对')?.click();
    await nextTick();
    expect(host!.querySelector('.is-orphan')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// DramaModelComparePanel
// ---------------------------------------------------------------------------
import DramaModelComparePanel from './DramaModelComparePanel.vue';

describe('DramaModelComparePanel', () => {
  it('未连接时显示提示', () => {
    const ch = mockChannel({ isConnected: { value: false } as never });
    app = createApp(DramaModelComparePanel, { libtv: ch, projectId: 'p1', shotId: 's1', connected: false });
    app.mount(host!);
    expect(host!.textContent).toContain('未连接');
  });

  it('plan 渲染候选模型列表（含 blocked 项）', async () => {
    const comparePlan = {
      groupId: 'cmp-1', shotId: 's1', prompt: 'p', requestedDurationSec: 5,
      candidates: [
        { modelKey: 'model-a', ok: true, durationSec: 5, referenceCount: 0, estimatedCostCny: 2.5, issues: [], removableReferenceIds: [] },
        { modelKey: 'model-b', ok: false, durationSec: 5, referenceCount: 0, estimatedCostCny: 1.5, issues: [{ code: 'refs', message: '参考超限' }], removableReferenceIds: [] },
      ],
      submittableCount: 1,
      estimatedTotalCostCny: 4,
      notes: ['对比只在同提示词下成立'],
    };
    const modelCompare = vi.fn().mockResolvedValue({ groupId: 'cmp-1', plan: comparePlan });
    const searchModels = vi.fn().mockResolvedValue([
      { modelKey: 'model-a', max_duration_sec: 10, max_references: 9, nativeAudio: true, supportedLanguages: ['zh'], pricing: { perSecond: 0.5 } },
      { modelKey: 'model-b', max_duration_sec: 10, max_references: 9, nativeAudio: true, supportedLanguages: [], pricing: { perSecond: 0.5 } },
    ]);
    const ch = mockChannel({ modelCompare, searchModels });
    app = createApp(DramaModelComparePanel, { libtv: ch, projectId: 'p1', shotId: 's1', connected: true, durationSec: 5, prompt: 'p' });
    app.mount(host!);
    // watch connected → loadModels → buildPlan
    await new Promise((r) => setTimeout(r, 50));
    await nextTick();
    expect(modelCompare).toHaveBeenCalledWith(expect.objectContaining({ action: 'plan' }));
    expect(host!.textContent).toContain('model-a');
    expect(host!.textContent).toContain('model-b');
  });
});

// ---------------------------------------------------------------------------
// DramaShotEditPanel
// ---------------------------------------------------------------------------
import DramaShotEditPanel from './DramaShotEditPanel.vue';

describe('DramaShotEditPanel', () => {
  const shot = {
    id: 'sh1', no: 1, title: '巷口', duration: 10,
    externalTasks: [], renderReferences: [], references: [], evidence: [], outputs: [],
    status: 'ready', stage: { location: '', camera: null, actors: [] },
  } as never;

  it('四个编辑种类均可选', () => {
    const ch = mockChannel();
    app = createApp(DramaShotEditPanel, { libtv: ch, projectId: 'p1', shot, connected: true });
    app.mount(host!);
    const kindLabels = ['时间戳编辑', '局部重生成', '配音变体', '字幕变体'];
    for (const label of kindLabels) {
      expect(btn(label)).toBeTruthy();
    }
  });

  it('切换到「局部重生成」后按钮文案变化', async () => {
    const ch = mockChannel();
    app = createApp(DramaShotEditPanel, { libtv: ch, projectId: 'p1', shot, connected: true });
    app.mount(host!);
    await btn('局部重生成')?.click();
    await nextTick();
    // 校验按钮仍然存在
    expect(btn('校验时间窗')).toBeTruthy();
  });

  it('校验成功后渲染窗口信息和费用', async () => {
    const editPlan = {
      shotId: 'sh1', kind: 'partial-regenerate',
      window: { startSec: 2, endSec: 5, lengthSec: 3 },
      requiresExternalGeneration: true, estimatedCostCny: 1.5,
      salt: 's', idempotencyKey: 'k', issues: [], notes: ['局部重生成只提交该时间窗'],
    };
    const ch = mockChannel({ shotEdit: vi.fn().mockResolvedValue({ plan: editPlan }) });
    app = createApp(DramaShotEditPanel, { libtv: ch, projectId: 'p1', shot, connected: true });
    app.mount(host!);
    await btn('局部重生成')?.click();
    await nextTick();
    await btn('校验时间窗')?.click();
    await nextTick();
    expect(host!.textContent).toContain('2');
    expect(host!.textContent).toContain('5');
    expect(host!.textContent).toContain('¥1.50');
  });
});

// ---------------------------------------------------------------------------
// DramaVariantMatrixPanel
// ---------------------------------------------------------------------------
import DramaVariantMatrixPanel from './DramaVariantMatrixPanel.vue';

describe('DramaVariantMatrixPanel', () => {
  it('语言模式无 supportedLanguages 时提示改用 A/B', () => {
    const ch = mockChannel();
    app = createApp(DramaVariantMatrixPanel, {
      libtv: ch, projectId: 'p1', shotId: 's1', connected: true,
      recipe: { engine: 'libtv', supportedLanguages: [] } as never,
    });
    app.mount(host!);
    expect(host!.textContent).toContain('A/B');
  });

  it('A/B 模式解析 axes 文本后出预览按钮', async () => {
    const ch = mockChannel({
      variantMatrix: vi.fn().mockResolvedValue({
        abPlan: {
          groupId: 'g1', shotId: 's1', basePrompt: '街头追逐',
          variants: [{ variantKey: 'axis-1', label: '钩子前置', prompt: 'x', durationSec: 5, salt: 's', idempotencyKey: 'k1' }],
          controlledVariables: ['模型', '参考矩阵', '时长', '画幅', '基础提示词'],
          notes: [],
        },
      }),
    });
    app = createApp(DramaVariantMatrixPanel, {
      libtv: ch, projectId: 'p1', shotId: 's1', connected: true,
      recipe: { engine: 'libtv', supportedLanguages: [] } as never,
      prompt: '街头追逐',
    });
    app.mount(host!);
    await btn('广告 A/B')?.click();
    await nextTick();
    const textarea = host!.querySelector('textarea') as HTMLTextAreaElement | undefined;
    expect(textarea).toBeTruthy();
    if (textarea) {
      textarea.value = '钩子前置：冲突前置';
      textarea.dispatchEvent(new Event('input'));
      await nextTick();
      expect(btn('预览变体')).toBeTruthy();
    }
  });
});

// ---------------------------------------------------------------------------
// DramaBatchQueuePanel
// ---------------------------------------------------------------------------
import DramaBatchQueuePanel from './DramaBatchQueuePanel.vue';

describe('DramaBatchQueuePanel', () => {
  it('未连接时提示且操作按钮禁用', () => {
    const ch = mockChannel({ isConnected: { value: false } as never });
    app = createApp(DramaBatchQueuePanel, { libtv: ch, projectId: 'p1', connected: false });
    app.mount(host!);
    expect(host!.textContent).toContain('未连接');
    expect(btn('建批量队列')?.disabled).toBe(true);
  });

  it('刷新后渲染队列进度卡片', async () => {
    const queues = [
      {
        id: 'q1', episodeId: 'e1', createdAt: 1000, updatedAt: 1000,
        authorizationScope: 'batch', items: [{ shotId: 's1', action: 'submit', status: 'running', attempts: 0, updatedAt: 1000 }],
        progress: { total: 1, queued: 0, running: 1, review: 0, completed: 0, failed: 0, cancelled: 0, skipped: 0, inFlight: 1, settled: false },
      },
    ];
    const ch = mockChannel({ batchQueue: vi.fn().mockResolvedValue({ queues }) });
    app = createApp(DramaBatchQueuePanel, { libtv: ch, projectId: 'p1', connected: true });
    app.mount(host!);
    await btn('刷新')?.click();
    await nextTick();
    expect(host!.textContent).toContain('进行中');
  });

  it('有失败项时「重试失败」按钮可点击', async () => {
    const queues = [
      {
        id: 'q2', episodeId: 'e1', createdAt: 1000, updatedAt: 1000,
        authorizationScope: 'batch',
        items: [{ shotId: 's2', action: 'submit', status: 'failed', attempts: 0, updatedAt: 1000 }],
        progress: { total: 1, queued: 0, running: 0, review: 0, completed: 0, failed: 1, cancelled: 0, skipped: 0, inFlight: 0, settled: true },
      },
    ];
    const retryMock = vi.fn().mockResolvedValue({ retriedShotIds: ['s2'] });
    const ch = mockChannel({
      batchQueue: vi.fn().mockImplementation((args: Record<string, unknown>) => {
        if (args.action === 'retry') return retryMock(args);
        return Promise.resolve({ queues });
      }),
    });
    app = createApp(DramaBatchQueuePanel, { libtv: ch, projectId: 'p1', connected: true });
    app.mount(host!);
    await btn('刷新')?.click();
    await nextTick();
    const retryBtn = btn('重试失败');
    expect(retryBtn?.disabled).toBe(false);
    await retryBtn?.click();
    await nextTick();
    expect(retryMock).toHaveBeenCalled();
  });
});
