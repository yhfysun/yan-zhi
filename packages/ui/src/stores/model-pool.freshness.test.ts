/**
 * 模型目录新鲜度回归（2026-12-18 用户实报）
 *
 * 现象：模型平台详情里配置了 5 个模型，但外面聊天输入框的模型下拉只有 1 个。
 * 根因：modelPoolStore.allModels 原先在 ensureModels() 首次加载成功后永久跳过，
 *       模型平台里拉取/新增模型后，外部下拉仍停在旧快照。
 * 修法：不再做永久缓存——每次打开模型选择器/候选池都重新请求后端全量清单，
 *       同时复用进行中的请求（并发去重），避免同一次展开打两遍接口。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const hm = vi.hoisted(() => {
  const row = (id: string, modelId: string) => ({
    id,
    platform_id: 'p-xf',
    model_id: modelId,
    alias: null,
    type: 'llm',
    context_window: 1048576,
    enabled: 1,
    visible: 1,
    is_default: 0,
    capabilities_json: '[]',
  });
  return {
    phase: 1,
    allModelsCalls: 0,
    hold: null as null | { promise: Promise<void>; release: () => void },
    oneModel: [row('m-1', 'spark-x2.6-4b')],
    fiveModels: [
      row('m-1', 'spark-x2.6-4b'),
      row('m-2', 'spark-x2.6-1.7b'),
      row('m-3', 'xopdeepseek41flash1017'),
      row('m-4', 'spark-x2.6-4b-preview'),
      row('m-5', 'xopdeepseek-flash'),
    ],
  };
});

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(async (url: string) => {
      if (url === '/platforms/all-models') {
        hm.allModelsCalls += 1;
        if (hm.hold) await hm.hold.promise;
        return { data: hm.phase === 1 ? hm.oneModel : hm.fiveModels };
      }
      if (url === '/platforms/p-xf/models') return { data: hm.fiveModels };
      return { data: [] };
    }),
    post: vi.fn(async () => ({ data: { id: 'm-new' } })),
    patch: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
  API_BASE: 'http://localhost:3001/api',
  buildRequestHeaders: () => ({}),
}));

vi.mock('./auth', () => ({
  useAuthStore: () => ({ useServerApi: true }),
}));

vi.mock('@yan-zhi/core', () => ({
  getPlatformAdapter: () => ({
    keyring: { set: vi.fn(async () => {}), delete: vi.fn(async () => {}) },
    db: { query: vi.fn(async () => []), exec: vi.fn(async () => {}) },
  }),
  LlmClient: class {
    async listModels() {
      return hm.fiveModels.map((m) => ({ id: m.model_id, type: 'llm' }));
    }
  },
}));

import { usePlatformStore } from './platform';
import { useModelPoolStore } from './model-pool';

beforeEach(() => {
  vi.clearAllMocks();
  hm.phase = 1;
  hm.allModelsCalls = 0;
  hm.hold = null;
  setActivePinia(createPinia());
});

describe('候选池全量清单不做永久缓存', () => {
  it('★ 拉取远程模型新增 4 个后，再次 ensureModels 会重拉并看到 5 个模型', async () => {
    const platformStore = usePlatformStore();
    const poolStore = useModelPoolStore();
    platformStore.platforms = [{
      id: 'p-xf',
      name: '讯飞星辰-spark-x2.6-4b',
      protocol: 'openai',
      apiUrl: 'https://maas-api.cn-huabei-1.xf-yun.com/v2',
      apiKeyEnc: '',
      headers: {},
      status: 'healthy',
      isBuiltin: false,
      createdAt: 0,
    } as any];

    await poolStore.ensureModels();
    expect(poolStore.allModels).toHaveLength(1);
    expect(hm.allModelsCalls).toBe(1);

    // 模拟用户在「模型平台」里拉取远程模型：后端从 1 个变为 5 个
    hm.phase = 2;
    await platformStore.fetchRemoteModels('p-xf');
    expect(platformStore.models).toHaveLength(5);

    // 回到聊天下拉：ensureModels 不再被 modelsLoaded 永久短路，会拿到最新 5 个
    await poolStore.ensureModels();
    expect(hm.allModelsCalls).toBe(2);
    expect(poolStore.allModels).toHaveLength(5);
    expect(poolStore.allModels.map((m) => m.modelId)).toContain('xopdeepseek41flash1017');
  });

  it('★ 并发调用 ensureModels 复用同一个进行中的请求，不重复打接口', async () => {
    const poolStore = useModelPoolStore();
    let release!: () => void;
    hm.hold = {
      promise: new Promise<void>((resolve) => { release = resolve; }),
      release: () => release(),
    };

    const first = poolStore.ensureModels();
    const second = poolStore.ensureModels();
    expect(hm.allModelsCalls).toBe(1);

    hm.hold.release();
    hm.hold = null;
    await Promise.all([first, second]);
    expect(poolStore.allModels).toHaveLength(1);
  });
});
