// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import DesignStudioAssets from './DesignStudioAssets.vue';

let app: App | null = null;
let host: HTMLDivElement | null = null;
const realFetch = globalThis.fetch;

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
  globalThis.fetch = realFetch;
});

describe('DesignStudioAssets', () => {
  it('读取资产清单并展示模型、材质、HDRI 统计与许可详情', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        schema: 'yanzhi.design.asset-manifest.v1',
        generatedAt: '2026-12-19T00:00:00.000Z',
        resolution: '1k',
        packs: [{ id: 'core', name: '核心', required: true }],
        totals: { models: 1, materials: 1, hdris: 1, files: 3, bytes: 3072 },
        assets: [{
          id: 'model:polyhaven:Sofa_01',
          kind: 'model',
          pack: 'core',
          name: 'Sofa 01',
          category: ['furniture', 'seating'],
          tags: ['sofa'],
          description: '真实沙发模型',
          source: {
            site: 'Poly Haven',
            url: 'https://polyhaven.com/a/Sofa_01',
            author: 'Author',
            license: 'CC0 1.0',
          },
          files: [{ path: 'models/polyhaven/Sofa_01/Sofa_01_1k.gltf', variant: 'realtime', bytes: 1024, sha256: 'x' }],
          thumbnail: { path: 'previews/models/Sofa_01.webp', bytes: 100, sha256: 'y' },
        }],
      }),
    })) as unknown as typeof fetch;

    host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(DesignStudioAssets);
    app.mount(host);
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    expect(globalThis.fetch).toHaveBeenCalledWith('/design-studio/asset-manifest.json', { cache: 'no-store' });
    expect(host.textContent).toContain('真实素材库');
    expect(host.textContent).toContain('Sofa 01');
    expect(host.textContent).toContain('CC0 1.0');
    expect(host.textContent).toContain('找参考图');
  });
});
