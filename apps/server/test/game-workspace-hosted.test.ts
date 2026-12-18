import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  deleteProjectWorkspace,
  listProjectFiles,
  readProjectTextFile,
  readProjectWorkspaceSnapshot,
  saveProjectWorkspaceSnapshot,
  writeProjectFiles,
} from '../src/services/game-workspace-store.js';
import { runWithDeviceExecution } from '../src/services/device-execution.js';

describe('game-workspace-store · 网络版设备上下文', () => {
  it('写入/读取/快照走受控数据库工作区，不在服务器壳路径落盘', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-game-device-'));
    const projectId = `gp_${'a'.repeat(32)}`;
    try {
      runWithDeviceExecution({
        userId: 'u1',
        workspaceDir: root,
        capabilities: { filesystem: true, shell: true, git: true },
      }, () => {
        writeProjectFiles(projectId, [
          { path: 'src/main.js', content: 'export const ok = true;' },
          { path: 'design/game.json', content: '{"title":"test"}' },
        ]);
        expect(readProjectTextFile(projectId, 'src/main.js')).toContain('ok = true');
        expect(listProjectFiles(projectId).map((f) => f.path)).toEqual([
          'design/game.json',
          'src/main.js',
        ]);
        saveProjectWorkspaceSnapshot(projectId, 1);
        expect(readProjectWorkspaceSnapshot(projectId, 1).map((f) => f.path)).toEqual([
          'design/game.json',
          'src/main.js',
        ]);
        deleteProjectWorkspace(projectId);
        expect(listProjectFiles(projectId)).toEqual([]);
      });
      expect(fs.existsSync(path.join(root, '.yan-zhi'))).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
