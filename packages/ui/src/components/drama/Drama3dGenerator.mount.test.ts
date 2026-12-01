// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import Drama3dGenerator from './Drama3dGenerator.vue';
import { api } from '../../api/client';

vi.mock('../../api/client', () => ({
  API_BASE: '/api',
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
  },
  buildRequestHeaders: vi.fn(() => ({})),
  withMediaAuthQuery: vi.fn(() => ''),
}));

let app: App | null = null;
let host: HTMLElement | null = null;

async function flush(): Promise<void> {
  await nextTick();
  await Promise.resolve();
  await Promise.resolve();
  await nextTick();
}

async function mountGenerator(): Promise<HTMLElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(Drama3dGenerator, {
    open: true,
    projectId: 'drama-wuyin-town',
    targetKind: 'character',
    targetId: 'wuyin-char-shen',
    targetName: '沈砚',
    defaultPrompt: '二十八岁男性，短黑发，左眉浅疤，深灰旧夹克',
  });
  app.mount(host);
  await flush();
  return host;
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
});

describe('Drama3dGenerator', () => {
  it('shows the complete provider setup before generating', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        defaultTextProvider: 'meshy',
        defaultImageProvider: 'replicate',
        hasMeshyToken: false,
        hasReplicateToken: false,
        models: { textTo3d: 'meshy-7.1', textToImage: 'black-forest-labs/flux-schnell', imageTo3d: 'firtoz/trellis' },
        pricing: { currency: 'USD', trellisApproxPerRun: 0.038, note: '' },
      },
    } as any);
    await mountGenerator();
    expect(document.body.textContent).toContain('AI 3D 建模');
    expect(document.body.textContent).toContain('连接 Meshy');
    expect(document.body.textContent).toContain('API Token');
    expect(document.body.textContent).toContain('获取 Token');
  });

  it('submits a text-to-3D job using the documented provider contract', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        defaultTextProvider: 'meshy',
        defaultImageProvider: 'replicate',
        hasMeshyToken: true,
        hasReplicateToken: false,
        models: { textTo3d: 'meshy-7.1', textToImage: 'black-forest-labs/flux-schnell', imageTo3d: 'firtoz/trellis' },
        pricing: { currency: 'USD', trellisApproxPerRun: 0.038, note: '' },
      },
    } as any);
    vi.mocked(api.post).mockResolvedValue({
      data: {
        job: {
          id: 'd3d_testjob1234567890',
          projectId: 'drama-wuyin-town',
          targetKind: 'character',
          targetId: 'wuyin-char-shen',
          targetName: '沈砚',
          mode: 'text',
          quality: 'standard',
          prompt: '二十八岁男性，短黑发，左眉浅疤，深灰旧夹克',
          status: 'queued',
          stage: 'queued',
          progress: 3,
          provider: 'meshy',
          model: 'meshy-7.1',
          createdAt: 1,
          updatedAt: 1,
        },
      },
    } as any);
    await mountGenerator();
    const start = [...document.body.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('开始生成 3D 模型')) as HTMLButtonElement;
    start.click();
    await flush();

    expect(api.post).toHaveBeenCalledWith('/plugin/clip-mode/3d/jobs', expect.objectContaining({
      projectId: 'drama-wuyin-town',
      targetKind: 'character',
      targetId: 'wuyin-char-shen',
      mode: 'text',
      quality: 'standard',
      prompt: '二十八岁男性，短黑发，左眉浅疤，深灰旧夹克',
    }));
    expect(document.body.textContent).toContain('任务排队中');
  });
});
