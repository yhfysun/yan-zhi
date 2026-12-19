import { afterEach, describe, expect, it } from 'vitest';
import { auditGameAssets } from '../src/services/game-asset-audit-service.js';
import {
  createGameProject,
  deleteGameProject,
  registerGameAsset,
} from '../src/services/game-project-store.js';
import { writeProjectFiles } from '../src/services/game-workspace-store.js';

const projectIds: string[] = [];

afterEach(() => {
  for (const id of projectIds.splice(0)) deleteGameProject(id);
});

describe('游戏素材与 AI 披露审计', () => {
  it('把缺来源素材、未披露 AI 素材列为阻断项，未登记文件只作提醒', () => {
    const project = createGameProject({
      title: '素材审计',
      runtime: 'canvas2d',
      engine: 'canvas',
      userId: 'guest',
    });
    projectIds.push(project.id);
    registerGameAsset({
      projectId: project.id,
      path: 'assets/player.png',
      kind: 'image',
      provenance: { source: '', license: '', author: '' },
    });
    writeProjectFiles(project.id, [
      { path: 'assets/unregistered.png', content: Buffer.from('not-a-real-png') },
      { path: 'assets/ai.png', content: Buffer.from('not-a-real-png') },
      {
        path: 'design/assets.csv',
        content: [
          'path,kind,source,license,author,ai_generated,disclosed,transparent',
          'assets/ai.png,image,即梦,CC0,me,true,,false',
        ].join('\n'),
      },
    ]);

    const audit = auditGameAssets(project.id);
    expect(audit.ok).toBe(false);
    expect(audit.blocking.map((item) => item.code)).toEqual(expect.arrayContaining([
      'ASSET_PROVENANCE_MISSING',
      'ASSET_AI_UNDISCLOSED',
    ]));
    expect(audit.warnings.map((item) => item.code)).toContain('ASSET_UNREGISTERED');
    expect(audit.db.missingProvenance).toContain('assets/player.png');
    expect(audit.csv.exists).toBe(true);
  });

  it('补齐来源、AI 披露并登记全部素材后审计通过', () => {
    const project = createGameProject({
      title: '素材审计通过',
      runtime: 'canvas2d',
      engine: 'canvas',
      userId: 'guest',
    });
    projectIds.push(project.id);
    registerGameAsset({
      projectId: project.id,
      path: 'assets/player.png',
      kind: 'image',
      provenance: {
        source: '自制',
        license: 'CC0',
        author: 'me',
      },
    });
    writeProjectFiles(project.id, [
      { path: 'assets/unregistered.png', content: Buffer.from('not-a-real-png') },
      { path: 'assets/ai.png', content: Buffer.from('not-a-real-png') },
      {
        path: 'design/assets.csv',
        content: [
          'path,kind,source,license,author,ai_generated,disclosed,transparent',
          'assets/ai.png,image,即梦,CC0,me,true,用即梦预生成并人工修图；玩家可见,false',
          'assets/unregistered.png,image,自制,CC0,me,false,false,false',
        ].join('\n'),
      },
    ]);

    const audit = auditGameAssets(project.id);
    expect(audit.ok).toBe(true);
    expect(audit.blocking).toEqual([]);
    expect(audit.warnings).toEqual([]);
  });
});
