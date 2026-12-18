import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  setPlatformAdapter,
  type FsAdapter,
  type PlatformAdapter,
} from '@yan-zhi/core';
import { runWithDeviceExecution } from '../src/services/device-execution.js';
import { exportGamePackageOnSurface } from '../src/services/game-export-service.js';
import { importExternalGameProjectOnSurface } from '../src/services/game-project-import-service.js';
import { createGameProject, deleteGameProject } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';

const tempDirs: string[] = [];
const projectIds: string[] = [];

afterEach(() => {
  for (const id of projectIds.splice(0)) {
    try { deleteGameProject(id); } catch { /* ignore */ }
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function installFsAdapter(): void {
  const fsAdapter: FsAdapter = {
    readFile: (p) => fs.promises.readFile(p, 'utf8'),
    readFileBase64: async (p) => (await fs.promises.readFile(p)).toString('base64'),
    writeFile: async (p, content) => {
      await fs.promises.mkdir(path.dirname(p), { recursive: true });
      await fs.promises.writeFile(p, content, 'utf8');
    },
    writeFileBase64: async (p, b64) => {
      await fs.promises.mkdir(path.dirname(p), { recursive: true });
      await fs.promises.writeFile(p, Buffer.from(b64, 'base64'));
    },
    exists: (p) => fs.promises.stat(p).then(() => true).catch(() => false),
    stat: async (p) => {
      const st = await fs.promises.stat(p);
      return { size: st.size, mtimeMs: st.mtimeMs, isDir: st.isDirectory() };
    },
    mkdir: async (p) => { await fs.promises.mkdir(p, { recursive: true }); },
    remove: async (p) => { await fs.promises.rm(p, { recursive: true, force: true }); },
    rename: async (from, to) => { await fs.promises.rename(from, to); },
    copy: async (from, to) => { await fs.promises.cp(from, to, { recursive: true }); },
    readDir: (p) => fs.promises.readdir(p),
    listDirEntries: async (p) => {
      const entries = await fs.promises.readdir(p, { withFileTypes: true });
      return Promise.all(entries.map(async (entry) => {
        const full = path.join(p, entry.name);
        const st = await fs.promises.lstat(full);
        return {
          name: entry.name,
          path: full,
          isDir: entry.isDirectory(),
          isSymlink: entry.isSymbolicLink(),
          size: st.isFile() ? st.size : 0,
        };
      }));
    },
  };
  setPlatformAdapter({
    platform: 'desktop',
    fs: fsAdapter,
  } as PlatformAdapter);
}

function deviceContext(workspaceDir: string) {
  return {
    userId: 'u1',
    workspaceDir,
    capabilities: { filesystem: true, shell: true, git: true },
  };
}

describe('游戏工程壳端导入导出', () => {
  it('导入时只经绑定壳文件面读源码，并写入受控数据库工作区', async () => {
    installFsAdapter();
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-game-surface-'));
    tempDirs.push(workspace);
    const source = path.join(workspace, 'input', 'godot-demo');
    fs.mkdirSync(path.join(source, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(source, '.git'), { recursive: true });
    fs.writeFileSync(path.join(source, 'project.godot'), [
      'config_version=5',
      '[application]',
      'config/name="壳端 Godot 导入"',
      '[display]',
      'window/size/viewport_width=720',
      'window/size/viewport_height=1280',
    ].join('\n'));
    fs.writeFileSync(path.join(source, 'main.tscn'), '[gd_scene format=3]\n');
    fs.writeFileSync(path.join(source, 'scripts/main.gd'), 'extends Node2D\n');
    fs.writeFileSync(path.join(source, '.git', 'config'), 'token=must-not-import');

    const imported = await runWithDeviceExecution(deviceContext(workspace), () =>
      importExternalGameProjectOnSurface({
        sourcePath: source,
        userId: 'u1',
        requestId: 'surface-import-1',
      }),
    );
    projectIds.push(imported.project!.id);
    expect(imported.engine).toBe('godot');
    expect(imported.project?.orientation).toBe('portrait');
    expect(imported.sourcePath).toBe(source);
    expect(imported.importedFiles).toBeGreaterThanOrEqual(4);
    expect(fs.existsSync(path.join(workspace, '.yan-zhi', 'game-studio'))).toBe(false);
  });

  it('导出时在内存组包，ZIP 落到绑定壳授权工作区', async () => {
    installFsAdapter();
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-game-export-'));
    tempDirs.push(workspace);

    const result = await runWithDeviceExecution(deviceContext(workspace), async () => {
      const project = createGameProject({
        title: '壳端导出测试',
        runtime: 'canvas2d',
        userId: 'u1',
      });
      projectIds.push(project.id);
      writeProjectRevision({
        projectId: project.id,
        expectedRevision: 0,
        summary: 'seed',
        files: [
          {
            path: 'game.json',
            content: JSON.stringify({
              schemaVersion: 1,
              id: project.id,
              title: project.title,
              runtime: 'canvas2d',
              orientation: 'landscape',
              entry: 'index.html',
              status: 'draft',
              currentRevision: 1,
            }),
          },
          {
            path: 'index.html',
            content: '<!doctype html><html><body><canvas id="game"></canvas><script src="./main.js"></script></body></html>',
          },
          { path: 'main.js', content: 'console.log("ok");' },
        ],
      });
      return await exportGamePackageOnSurface(project.id);
    });

    expect(result.zipPath.startsWith(path.join(workspace, '.yan-zhi', 'game-studio', 'exports'))).toBe(true);
    expect(fs.existsSync(result.zipPath)).toBe(true);
    expect(result.bytes).toBeGreaterThan(0);
  });
});
