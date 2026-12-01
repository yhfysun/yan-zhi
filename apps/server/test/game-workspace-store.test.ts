// 游戏工程安全工作区测试（plan.md Task 1.2 验收）
// 覆盖：路径穿越、绝对路径、符号链接逃逸、原子写与失败回滚、大小上限、批量上限、删除清理。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db.js';
import { GameStoreError } from '../src/services/game-project-store.js';
import {
  GAME_BINARY_MAX_BYTES,
  GAME_TEXT_MAX_BYTES,
  deleteProjectFile,
  deleteProjectWorkspace,
  gameProjectDir,
  readProjectFile,
  listProjectFiles,
  normalizeWorkspaceRelPath,
  readProjectTextFile,
  writeProjectFiles,
} from '../src/services/game-workspace-store.js';

function newProjectId(): string {
  return `gp_${randomUUID().replace(/-/g, '')}`;
}

/** 直接造一个合法工程目录（不依赖 DAO，隔离文件层测试） */
function seedProjectDir(): string {
  const id = newProjectId();
  const dir = gameProjectDir(id);
  fs.mkdirSync(dir, { recursive: true });
  return id;
}

describe('game-workspace-store：路径安全', () => {
  it('工程 ID 校验：非 gp_ 十六进制格式直接拒绝', () => {
    expect(() => gameProjectDir('../../etc')).toThrowError(GameStoreError);
    expect(() => gameProjectDir('gp_xyz')).toThrowError(GameStoreError);
    expect(gameProjectDir(`gp_${'0'.repeat(32)}`)).toMatch(/game-studio[\\/]projects[\\/]gp_0+/);
  });

  it('相对路径规范化：穿越、绝对路径、盘符、反斜杠', () => {
    expect(normalizeWorkspaceRelPath('src/main.js')).toBe('src/main.js');
    expect(normalizeWorkspaceRelPath('src\\lib\\a.ts')).toBe('src/lib/a.ts');
    expect(normalizeWorkspaceRelPath('/index.html')).toBe('index.html');
    expect(() => normalizeWorkspaceRelPath('../escape.js')).toThrowError(GameStoreError);
    expect(() => normalizeWorkspaceRelPath('src/../../escape.js')).toThrowError(GameStoreError);
    expect(() => normalizeWorkspaceRelPath('C:/Windows/system32')).toThrowError(GameStoreError);
    expect(normalizeWorkspaceRelPath('')).toBe('');
  });

  it('写入拒绝穿越与越界读取', () => {
    const projectId = seedProjectDir();
    expect(() => writeProjectFiles(projectId, [{ path: '../outside.js', content: 'x' }])).toThrowError(GameStoreError);
    expect(() => readProjectFile(projectId, '../../package.json')).toThrowError(GameStoreError);
    deleteProjectWorkspace(projectId);
  });

  it('符号链接逃逸被拒绝（文件与目录两层）', () => {
    const projectId = seedProjectDir();
    const dir = gameProjectDir(projectId);
    const outside = path.join(path.dirname(dir), 'outside-secret.txt');
    fs.writeFileSync(outside, 'secret');

    // 目录 junction 指向工程外（Windows 无需管理员权限，lstat 视为 symlink）；
    // 文件级 symlink 在非 Windows 上额外覆盖。
    fs.symlinkSync(path.dirname(dir), path.join(dir, 'escape-dir'), 'junction');
    expect(() => writeProjectFiles(projectId, [{ path: 'escape-dir/pwned.js', content: 'x' }]))
      .toThrowError(/符号链接逃逸/);

    if (process.platform !== 'win32') {
      fs.writeFileSync(path.join(dir, 'link.js'), 'placeholder');
      fs.rmSync(path.join(dir, 'link.js'));
      fs.symlinkSync(outside, path.join(dir, 'link.js'));
      expect(() => writeProjectFiles(projectId, [{ path: 'link.js', content: 'overwrite' }]))
        .toThrowError(/符号链接逃逸/);
    }
    expect(fs.existsSync(path.join(dir, 'escape-dir', 'pwned.js'))).toBe(false);
    expect(fs.readFileSync(outside, 'utf8')).toBe('secret');

    fs.rmSync(outside, { force: true });
    deleteProjectWorkspace(projectId);
  });
});

describe('game-workspace-store：写入与读取', () => {
  it('批量写入原子生效；读回内容一致；列表含路径与大小', () => {
    const projectId = seedProjectDir();
    writeProjectFiles(projectId, [
      { path: 'game.json', content: '{"title":"demo"}' },
      { path: 'index.html', content: '<html><body></body></html>' },
      { path: 'src/main.js', content: 'console.log(1);\n' },
    ]);
    expect(readProjectTextFile(projectId, 'game.json')).toBe('{"title":"demo"}');
    expect(readProjectTextFile(projectId, 'src/main.js')).toBe('console.log(1);\n');
    const files = listProjectFiles(projectId).map((f) => f.path).sort();
    expect(files).toEqual(['game.json', 'index.html', 'src/main.js']);
    deleteProjectWorkspace(projectId);
  });

  it('部分失败回滚：非法大文件让整批不生效，已有文件保持旧内容', () => {
    const projectId = seedProjectDir();
    writeProjectFiles(projectId, [{ path: 'keep.js', content: 'original' }]);

    const oversized = Buffer.alloc(GAME_BINARY_MAX_BYTES + 1, 'a');
    expect(() => writeProjectFiles(projectId, [
      { path: 'keep.js', content: 'replaced' },
      { path: 'new.js', content: 'new' },
      { path: 'huge.bin', content: oversized },
    ])).toThrowError(/文件过大/);

    expect(readProjectTextFile(projectId, 'keep.js')).toBe('original'); // 回滚生效
    expect(fs.existsSync(path.join(gameProjectDir(projectId), 'new.js'))).toBe(false);
    expect(listProjectFiles(projectId).some((f) => f.path.endsWith('.tmp-'))).toBe(false);
    deleteProjectWorkspace(projectId);
  });

  it('文本 8MiB / 批量 100 上限生效', () => {
    const projectId = seedProjectDir();
    const tooBig = 'a'.repeat(GAME_TEXT_MAX_BYTES + 1);
    expect(() => writeProjectFiles(projectId, [{ path: 'big.txt', content: tooBig }])).toThrowError(/文件过大/);

    const batch = Array.from({ length: 101 }, (_, i) => ({ path: `f/${i}.js`, content: 'x' }));
    expect(() => writeProjectFiles(projectId, batch)).toThrowError(/批量写入超过上限/);
    deleteProjectWorkspace(projectId);
  });

  it('同批多文件落盘后无 .tmp 残留；删除文件与目录清理生效', () => {
    const projectId = seedProjectDir();
    writeProjectFiles(projectId, [
      { path: 'a.js', content: 'a' },
      { path: 'b.js', content: 'b' },
    ]);
    expect(listProjectFiles(projectId)).toHaveLength(2);
    expect(deleteProjectFile(projectId, 'a.js')).toBe(true);
    expect(deleteProjectFile(projectId, 'missing.js')).toBe(false);
    deleteProjectWorkspace(projectId);
    expect(fs.existsSync(gameProjectDir(projectId))).toBe(false);
  });
});

describe('game-workspace-store：删除策略', () => {
  it('工程删除 = 文件树清空 + DB 行级联清除（组合语义）', async () => {
    const { createGameProject, deleteGameProject, getGameProject } = await import('../src/services/game-project-store.js');
    const project = createGameProject({ title: '删除策略', runtime: 'canvas2d', userId: 'guest' });
    writeProjectFiles(project.id, [{ path: 'index.html', content: '<html></html>' }]);

    deleteProjectWorkspace(project.id);
    deleteGameProject(project.id);

    expect(fs.existsSync(gameProjectDir(project.id))).toBe(false);
    expect(getGameProject(project.id)).toBeNull();
  });
});
