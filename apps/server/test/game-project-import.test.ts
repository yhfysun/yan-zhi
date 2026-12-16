import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { importExternalGameProject } from '../src/services/game-project-import-service.js';
import { deleteGameProject } from '../src/services/game-project-store.js';
import { listProjectFiles, readProjectTextFile } from '../src/services/game-workspace-store.js';

const tempDirs: string[] = [];
const projectIds: string[] = [];

afterEach(() => {
  for (const id of projectIds.splice(0)) deleteGameProject(id);
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('外部游戏工程受控导入', () => {
  it('导入 Godot 工程：识别入口与画幅，跳过 .git/.godot/私钥，提交 revision 1', () => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-import-godot-'));
    tempDirs.push(source);
    fs.mkdirSync(path.join(source, '.git'), { recursive: true });
    fs.mkdirSync(path.join(source, '.godot'), { recursive: true });
    fs.mkdirSync(path.join(source, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(source, 'project.godot'), [
      'config_version=5',
      '[application]',
      'config/name="导入的竖屏 Godot"',
      '[display]',
      'window/size/viewport_width=540',
      'window/size/viewport_height=960',
    ].join('\n'));
    fs.writeFileSync(path.join(source, 'main.tscn'), '[gd_scene format=3]\n');
    fs.writeFileSync(path.join(source, 'scripts/main.gd'), 'extends Node2D\n');
    fs.writeFileSync(path.join(source, '.git/config'), 'token=must-not-import');
    fs.writeFileSync(path.join(source, '.godot/cache'), 'generated');
    fs.writeFileSync(path.join(source, 'release.pem'), 'private key');

    const imported = importExternalGameProject({
      sourcePath: source,
      userId: 'guest',
      requestId: 'import-godot-1',
    });
    projectIds.push(imported.project!.id);
    expect(imported.engine).toBe('godot');
    expect(imported.project?.runtime).toBe('external-godot');
    expect(imported.project?.orientation).toBe('portrait');
    expect(imported.project?.currentRevision).toBe(1);
    expect(imported.revision?.revision).toBe(1);
    const paths = listProjectFiles(imported.project!.id).map((item) => item.path);
    expect(paths).toEqual(expect.arrayContaining(['game.json', 'project.godot', 'main.tscn', 'scripts/main.gd']));
    expect(paths.some((item) => item.startsWith('.git/'))).toBe(false);
    expect(paths.some((item) => item.startsWith('.godot/'))).toBe(false);
    expect(paths).not.toContain('release.pem');
    expect(readProjectTextFile(imported.project!.id, 'scripts/main.gd')).toContain('extends Node2D');
    expect(imported.skippedEntries).toBeGreaterThanOrEqual(3);
  });

  it('导入 Cocos Creator 工程：保留 assets 与项目元数据', () => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-import-cocos-'));
    tempDirs.push(source);
    fs.mkdirSync(path.join(source, 'assets', 'scenes'), { recursive: true });
    fs.mkdirSync(path.join(source, 'library'), { recursive: true });
    fs.writeFileSync(path.join(source, 'project.json'), JSON.stringify({ name: 'Cocos 导入测试' }));
    fs.writeFileSync(path.join(source, 'assets/scenes/main.scene'), '{}');
    fs.writeFileSync(path.join(source, 'library/generated.json'), '{}');

    const imported = importExternalGameProject({ sourcePath: source, userId: 'guest' });
    projectIds.push(imported.project!.id);
    expect(imported.engine).toBe('cocos');
    expect(imported.project?.runtime).toBe('external-cocos');
    const paths = listProjectFiles(imported.project!.id).map((item) => item.path);
    expect(paths).toContain('assets/scenes/main.scene');
    expect(paths).not.toContain('library/generated.json');
  });

  it('非标准目录明确拒绝，不产生空工程', () => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-import-invalid-'));
    tempDirs.push(source);
    fs.writeFileSync(path.join(source, 'readme.txt'), 'not a game project');
    expect(() => importExternalGameProject({ sourcePath: source, userId: 'guest' }))
      .toThrow(/无法识别工程类型/);
  });
});
