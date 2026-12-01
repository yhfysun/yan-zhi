import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSeedDramaProjects } from '@yan-zhi/shared';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-drama-store-'));
process.env.DATA_DIR = dataDir;

let store: typeof import('../src/services/drama-store.js');

beforeAll(async () => {
  store = await import('../src/services/drama-store.js');
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows keeps the SQLite handle briefly after the worker finishes.
  }
});

describe('drama store production handoff', () => {
  it('writes a final clip back to the episode and advances the handoff', () => {
    const project = createSeedDramaProjects()[0];
    project.productionHandoff = {
      id: 'handoff-test',
      episodeId: project.episodes[0].id,
      channel: 'agent',
      tier: 'balanced',
      estimatedCost: 8,
      status: 'dispatched',
      conversationId: 'conv-director',
      createdAt: 1,
      updatedAt: 1,
    };
    store.saveDramaProjects('guest', [project]);

    const updated = store.recordDramaOutput('guest', {
      projectId: project.id,
      episodeId: project.episodes[0].id,
      clipProjectId: 'conv-director',
      output: {
        id: 'final-1',
        kind: 'final',
        file: 'C:/output/final.mp4',
        createdAt: 2,
      },
    });

    expect(updated.episodes[0].clipProjectId).toBe('conv-director');
    expect(updated.episodes[0].status).toBe('review');
    expect(updated.productionHandoff).toEqual(expect.objectContaining({
      id: 'handoff-test',
      status: 'completed',
    }));
    expect(store.listDramaProjects('guest')[0].episodes[0].clipProjectId).toBe('conv-director');
  });

  it('preserves character modeling evidence in server persistence', () => {
    const project = createSeedDramaProjects()[0];
    project.characters[0].modelAsset = {
      kind: 'vrm',
      status: 'proxy',
      // 手动选择的内置样例必须带 source：无 source 的 vrm/proxy 会被
      // normalizeCharacterModelAsset 当作旧版自动注入数据迁移为未绑定（583159c3）
      source: 'builtin',
      assetId: 'sakurada',
      label: '沈砚 · 备用替身',
      basis: '短黑发、左眉浅疤、深灰旧夹克',
      updatedAt: 3,
    };
    store.saveDramaProjects('guest', [project]);
    const saved = store.getDramaProject('guest', project.id);
    expect(saved?.characters[0].modelAsset).toEqual(expect.objectContaining({
      kind: 'vrm',
      assetId: 'sakurada',
      basis: expect.stringContaining('左眉浅疤'),
    }));
  });
});
