import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGameProject, deleteGameProject } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { createBlankGodot2DScaffold } from '../src/plugins/game-studio/scaffold.js';
import { openGameProjectInEngine } from '../src/services/game-editor-launcher.js';

const tempDirs: string[] = [];
const projectIds: string[] = [];

afterEach(() => {
  delete process.env.YZ_GODOT_PATH;
  delete process.env.YZ_COCOS_CREATOR_PATH;
  for (const id of projectIds.splice(0)) deleteGameProject(id);
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('官方游戏编辑器启动', () => {
  it('Godot：只使用检测到的官方可执行文件和工作区项目路径', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-godot-launch-'));
    tempDirs.push(dir);
    const exe = path.join(dir, process.platform === 'win32' ? 'Godot_v4.3-stable_win64.exe' : 'Godot_v4.3-stable_linux.x86_64');
    fs.writeFileSync(exe, 'fake');
    process.env.YZ_GODOT_PATH = exe;
    const project = createGameProject({ title: '打开 Godot', runtime: 'external-godot', engine: 'godot', userId: 'guest' });
    projectIds.push(project.id);
    writeProjectRevision({
      projectId: project.id,
      expectedRevision: 0,
      summary: '脚手架',
      files: createBlankGodot2DScaffold({ manifest: { ...project, currentRevision: 1 } }),
    });
    const calls: Array<{ cmd: string; args: string[] }> = [];
    const result = openGameProjectInEngine(project.id, (cmd, args) => calls.push({ cmd, args }));
    expect(result.opened).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd).toBe(exe);
    expect(calls[0].args.slice(0, 3)).toEqual(['--editor', '--path', result.projectPath]);
  });

  it('编辑器未检测到时明确阻断，不执行任意程序', () => {
    const project = createGameProject({ title: '无编辑器', runtime: 'external-cocos', engine: 'cocos', userId: 'guest' });
    projectIds.push(project.id);
    expect(() => openGameProjectInEngine(project.id)).toThrow(/未检测到 cocos 官方编辑器/);
  });
});
