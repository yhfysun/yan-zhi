import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { GameStoreError, getGameProject } from './game-project-store.js';
import { gameProjectDir } from './game-workspace-store.js';
import { detectExternalEngines } from './game-engine-detection.js';

export interface OpenGameEditorResult {
  opened: boolean;
  engine: string;
  editorPath: string;
  projectPath: string;
  args: string[];
}

export type EditorLauncher = (cmd: string, args: string[]) => void;

function defaultLauncher(cmd: string, args: string[]): void {
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
}

/** 拉起本机已检测到的官方编辑器；只接受检测结果里的可执行路径与工作区工程目录。 */
export function openGameProjectInEngine(
  projectId: string,
  launcher: EditorLauncher = defaultLauncher,
): OpenGameEditorResult {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
  const engine = project.engine;
  if (!['cocos', 'godot', 'unity', 'unreal'].includes(engine)) {
    throw new GameStoreError('INVALID_INPUT', `当前引擎 ${engine} 没有外部官方编辑器`);
  }
  const detection = detectExternalEngines();
  const editor = engine === 'cocos'
    ? detection.cocos[0]
    : engine === 'godot'
      ? detection.godot[0]
      : engine === 'unity'
        ? detection.unity[0]
        : detection.unreal[0];
  const envHint = engine === 'cocos'
    ? 'YZ_COCOS_CREATOR_PATH'
    : engine === 'godot'
      ? 'YZ_GODOT_PATH'
      : engine === 'unity'
        ? 'YZ_UNITY_HUB_ROOT'
        : 'YZ_UNREAL_ROOT';
  if (!editor) {
    throw new GameStoreError('PREREQ_MISSING', `未检测到 ${engine} 官方编辑器，请安装或设置 ${envHint}`);
  }
  const managed = engine === 'cocos' || engine === 'godot';
  const externalPath = (project as typeof project & { externalPath?: string }).externalPath || '';
  const projectPath = managed ? gameProjectDir(project.id) : externalPath;
  if (!projectPath || !fs.existsSync(projectPath)) {
    throw new GameStoreError('PREREQ_MISSING', `工程目录不存在：${projectPath || '未设置'}`);
  }
  if (engine === 'godot' && !fs.existsSync(path.join(projectPath, 'project.godot'))) {
    throw new GameStoreError('INVALID_INPUT', 'Godot 工程缺少 project.godot');
  }
  if (engine === 'cocos' && !fs.existsSync(path.join(projectPath, 'assets'))) {
    throw new GameStoreError('INVALID_INPUT', 'Cocos Creator 工程缺少 assets/');
  }
  const args = engine === 'godot'
    ? ['--editor', '--path', projectPath]
    : engine === 'cocos'
      ? ['--project', projectPath]
      : engine === 'unity'
        ? ['-projectPath', projectPath]
        : [projectPath];
  launcher(editor.path, args);
  return { opened: true, engine, editorPath: editor.path, projectPath, args };
}
