// 游戏工程版本服务测试（plan.md Task 1.3 / Checkpoint B 验收）
// 覆盖：写入产生版本 + 快照、冲突回滚、request_id 幂等、恢复旧版本产生新版本、filesHash 确定性。
import { describe, expect, it } from 'vitest';
import { GameStoreError } from '../src/services/game-project-store.js';
import {
  computeFilesHash,
  getRevisionSnapshotFiles,
  restoreProjectRevision,
  writeProjectRevision,
} from '../src/services/game-revision-service.js';
import { readProjectTextFile } from '../src/services/game-workspace-store.js';
import { createGameProject, deleteGameProject, getGameProject, listGameRevisions } from '../src/services/game-project-store.js';

describe('game-revision-service', () => {
  it('批量写入产生版本：游标推进、filesHash 确定、快照可列出', () => {
    const project = createGameProject({ title: '版本服务', runtime: 'canvas2d', userId: 'guest' });
    const hash = computeFilesHash([
      { path: 'index.html', content: '<html></html>' },
      { path: 'src/main.js', content: 'let x = 1;' },
    ]);

    const result = writeProjectRevision({
      projectId: project.id,
      expectedRevision: 0,
      summary: '初版',
      files: [
        { path: 'index.html', content: '<html></html>' },
        { path: 'src/main.js', content: 'let x = 1;' },
      ],
      requestId: 'rev-req-1',
    });

    expect(result.created).toBe(true);
    expect(result.revision.revision).toBe(1);
    expect(result.revision.filesHash).toBe(hash); // 同内容必同哈希

    // 快照与工作区内容一致
    expect(getRevisionSnapshotFiles(project.id, 1)).toEqual(['index.html', 'src/main.js']);
    expect(readProjectTextFile(project.id, 'src/main.js')).toBe('let x = 1;');
    expect(getGameProject(project.id)?.currentRevision).toBe(1);

    // 同 request_id 重试幂等：不产生新版本
    const retry = writeProjectRevision({
      projectId: project.id,
      expectedRevision: 1,
      summary: '重试',
      files: [{ path: 'src/main.js', content: 'let x = 2;' }],
      requestId: 'rev-req-1',
    });
    expect(retry.created).toBe(false);
    expect(retry.revision.revision).toBe(1);
    expect(getGameProject(project.id)?.currentRevision).toBe(1);
    expect(readProjectTextFile(project.id, 'src/main.js')).toBe('let x = 1;'); // 未被重试覆盖

    deleteGameProject(project.id);
  });

  it('版本冲突：文件保持调用前状态，不产生版本', () => {
    const project = createGameProject({ title: '冲突回滚', runtime: 'canvas2d', userId: 'guest' });
    writeProjectRevision({ projectId: project.id, expectedRevision: 0, summary: 'v1', files: [{ path: 'a.js', content: 'v1' }] });

    try {
      writeProjectRevision({ projectId: project.id, expectedRevision: 0, summary: '过期写入', files: [{ path: 'a.js', content: 'bad' }] });
      expect.unreachable('应该抛出 VERSION_CONFLICT');
    } catch (e) {
      expect((e as GameStoreError).code).toBe('VERSION_CONFLICT');
    }

    expect(readProjectTextFile(project.id, 'a.js')).toBe('v1');
    expect(listGameRevisions(project.id)).toHaveLength(1);
    expect(getGameProject(project.id)?.currentRevision).toBe(1);
    deleteGameProject(project.id);
  });

  it('恢复旧版本：以快照为内容创建新版本，历史保留', () => {
    const project = createGameProject({ title: '恢复测试', runtime: 'canvas2d', userId: 'guest' });
    writeProjectRevision({ projectId: project.id, expectedRevision: 0, summary: 'v1', files: [{ path: 'main.js', content: 'version one' }] });
    writeProjectRevision({ projectId: project.id, expectedRevision: 1, summary: 'v2', files: [{ path: 'main.js', content: 'version two' }] });

    const restored = restoreProjectRevision({ projectId: project.id, expectedRevision: 2, revision: 1 });
    expect(restored.created).toBe(true);
    expect(restored.revision.revision).toBe(3);
    expect(restored.revision.summary).toContain('恢复自 revision 1');

    expect(readProjectTextFile(project.id, 'main.js')).toBe('version one');
    expect(getGameProject(project.id)?.currentRevision).toBe(3);
    expect(listGameRevisions(project.id).map((r) => r.revision)).toEqual([3, 2, 1]);

    // 不存在的快照拒绝
    expect(() => restoreProjectRevision({ projectId: project.id, expectedRevision: 3, revision: 9 }))
      .toThrowError(/快照不存在/);

    deleteGameProject(project.id);
  });
});
