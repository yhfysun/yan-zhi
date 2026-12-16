// 游戏工程安全工作区（tasks/game-studio-self-developed/plan.md Task 1.2）
//
// 所有工程文件读写必须经过本模块：
//   - 路径只能落在 <dataDir>/game-studio/projects/<project-id>/ 内（防穿越/防绝对路径/防 symlink 逃逸）；
//   - 写入走"临时文件 + rename"原子落盘，批量写失败时回滚已写文件；
//   - 文本/二进制分别有大小上限；超限、越界一律 GameStoreError。
//
// 与 game-project-store.ts（SQLite 元数据）配合：删除工程 = 先 deleteProjectWorkspace 再 deleteGameProject。
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../db.js';
import { GameStoreError } from './game-project-store.js';

/** 单个文本文件上限：游戏源码/设计文档足够（与 OpenGame write_files 8MiB 对齐） */
export const GAME_TEXT_MAX_BYTES = 8 * 1024 * 1024;
/** 单个二进制文件上限（图片/音频/模型） */
export const GAME_BINARY_MAX_BYTES = 64 * 1024 * 1024;
/** 一次批量写入的文件数上限 */
export const GAME_WRITE_BATCH_MAX = 100;

export function gameProjectsRoot(): string {
  return path.join(dataDir, 'game-studio', 'projects');
}

/** 工程目录：project id 必须是 gp_ 前缀 + 十六进制，杜绝 ".."、分隔符和任意串 */
export function gameProjectDir(projectId: string): string {
  if (!/^gp_[0-9a-f]{32}$/.test(projectId)) {
    throw new GameStoreError('INVALID_INPUT', `非法工程 ID：${projectId}`);
  }
  return path.join(gameProjectsRoot(), projectId);
}

/** 规范化工程内相对路径；返回以 / 分隔的规范形式（用于存储与展示） */
export function normalizeWorkspaceRelPath(input: string, fallback = ''): string {
  const raw = typeof input === 'string' ? input.trim().replace(/\\/g, '/') : '';
  const rel = raw ? raw.replace(/^\/+/, '') : fallback;
  if (!rel) return fallback;
  if (/^[a-zA-Z]:/.test(rel) || rel.split('/').includes('..')) {
    throw new GameStoreError('INVALID_INPUT', `非法工程内路径：${input}`);
  }
  return rel.replace(/\/+/g, '/').replace(/\/$/, '');
}

/** 工程内相对路径 → 绝对路径；逐段校验，并确认已存在部分没有符号链接逃逸 */
function safeResolve(projectDir: string, relPath: string): string {
  const target = path.resolve(projectDir, relPath);
  const root = path.resolve(projectDir);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new GameStoreError('INVALID_INPUT', `路径越界：${relPath}`);
  }
  // 已存在的部分逐段检查 symlink（symlink 指向工程外 = 逃逸）
  let probe = root;
  const segments = path.relative(root, target).split(path.sep).filter(Boolean);
  for (const segment of segments) {
    probe = path.join(probe, segment);
    if (fs.existsSync(probe) && fs.lstatSync(probe).isSymbolicLink()) {
      const resolved = fs.realpathSync(probe);
      if (!resolved.startsWith(root + path.sep) && resolved !== root) {
        throw new GameStoreError('INVALID_INPUT', `符号链接逃逸被拒绝：${relPath}`);
      }
    }
  }
  return target;
}

function assertFileSize(buffer: Buffer, maxBytes: number, relPath: string): void {
  if (buffer.byteLength > maxBytes) {
    throw new GameStoreError('INVALID_INPUT', `文件过大：${relPath}（${buffer.byteLength} > ${maxBytes} 字节）`);
  }
}

export interface WorkspaceFileInput {
  path: string;
  content: string | Buffer;
}

function writeProjectFilesInternal(projectId: string, files: WorkspaceFileInput[], maxBatch: number): void {
  if (!files.length) return;
  if (files.length > maxBatch) {
    throw new GameStoreError('INVALID_INPUT', `单次批量写入超过上限：${files.length} > ${maxBatch}`);
  }
  const projectDir = gameProjectDir(projectId);
  fs.mkdirSync(projectDir, { recursive: true });

  const planned = files.map((file) => {
    const relPath = normalizeWorkspaceRelPath(file.path);
    if (!relPath) throw new GameStoreError('INVALID_INPUT', '文件路径不能为空');
    const buffer = Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content, 'utf8');
    const isBinary = Buffer.isBuffer(file.content);
    assertFileSize(buffer, isBinary ? GAME_BINARY_MAX_BYTES : GAME_TEXT_MAX_BYTES, relPath);
    return { relPath, buffer, target: safeResolve(projectDir, relPath) };
  });

  // 备份已存在文件（内容留在内存，失败时还原）；临时文件与目标同目录保证 rename 原子性
  const backups = new Map<string, Buffer | null>();
  const tmpFiles: Array<{ tmp: string; target: string }> = [];
  try {
    for (const item of planned) {
      fs.mkdirSync(path.dirname(item.target), { recursive: true });
      if (fs.existsSync(item.target) && !fs.lstatSync(item.target).isSymbolicLink()) {
        backups.set(item.target, fs.readFileSync(item.target));
      } else {
        backups.set(item.target, null);
      }
      const tmp = `${item.target}.tmp-${randomToken()}`;
      fs.writeFileSync(tmp, item.buffer);
      tmpFiles.push({ tmp, target: item.target });
    }
    for (const item of tmpFiles) {
      fs.renameSync(item.tmp, item.target);
    }
  } catch (error) {
    // 回滚：恢复旧内容或删除新文件；临时文件尽力清理
    for (const item of tmpFiles) {
      try { if (fs.existsSync(item.tmp)) fs.rmSync(item.tmp, { force: true }); } catch { /* 清理失败不影响回滚 */ }
    }
    for (const [target, previous] of backups) {
      try {
        if (previous === null) {
          if (fs.existsSync(target)) fs.rmSync(target, { force: true });
        } else {
          fs.writeFileSync(target, previous);
        }
      } catch { /* 回滚尽力而为 */ }
    }
    throw error instanceof GameStoreError
      ? error
      : new GameStoreError('INVALID_INPUT', `写入工程文件失败：${(error as Error)?.message ?? String(error)}`);
  }
}

/** 批量原子写入：全部写成功才生效；任一失败则回滚本次已替换的文件 */
export function writeProjectFiles(projectId: string, files: WorkspaceFileInput[]): void {
  writeProjectFilesInternal(projectId, files, GAME_WRITE_BATCH_MAX);
}

/** 仅工程导入等受控大批量场景使用；仍保留原子回滚与逐文件大小校验。 */
export function writeProjectFilesBulk(projectId: string, files: WorkspaceFileInput[]): void {
  writeProjectFilesInternal(projectId, files, 5000);
}

export function readProjectFile(projectId: string, relPath: string): Buffer {
  const target = safeResolve(gameProjectDir(projectId), normalizeWorkspaceRelPath(relPath));
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw new GameStoreError('NOT_FOUND', `文件不存在：${relPath}`);
  }
  return fs.readFileSync(target);
}

export function readProjectTextFile(projectId: string, relPath: string): string {
  return readProjectFile(projectId, relPath).toString('utf8');
}

export function projectFileExists(projectId: string, relPath: string): boolean {
  try {
    const target = safeResolve(gameProjectDir(projectId), normalizeWorkspaceRelPath(relPath));
    return fs.existsSync(target) && fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

export interface WorkspaceFileInfo {
  path: string;
  size: number;
  updatedAt: number;
}

/** 列出工程内全部文件（跳过临时文件与内部版本快照 versions/；上限 5000 个防止失控工程拖垮列表） */
export function listProjectFiles(projectId: string): WorkspaceFileInfo[] {
  const projectDir = gameProjectDir(projectId);
  if (!fs.existsSync(projectDir)) return [];
  const results: WorkspaceFileInfo[] = [];
  const walk = (dir: string, isRoot: boolean): void => {
    if (results.length >= 5000) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue; // 不追踪工程内 symlink，避免环与越界
      if (entry.isDirectory()) {
        // versions/ 是版本快照内部目录，不属于工程源文件
        if (isRoot && entry.name === 'versions') continue;
        walk(full, false);
      } else if (entry.isFile()) {
        if (/\.tmp-[0-9a-z]+$/.test(entry.name)) continue;
        const stat = fs.statSync(full);
        results.push({
          path: path.relative(projectDir, full).replace(/\\/g, '/'),
          size: stat.size,
          updatedAt: stat.mtimeMs,
        });
      }
    }
  };
  walk(projectDir, true);
  return results;
}

export function deleteProjectFile(projectId: string, relPath: string): boolean {
  const target = safeResolve(gameProjectDir(projectId), normalizeWorkspaceRelPath(relPath));
  if (!fs.existsSync(target)) return false;
  fs.rmSync(target, { force: true });
  return true;
}

/** 删除整个工程目录（删除工程时调用；目录不存在视为已清理） */
export function deleteProjectWorkspace(projectId: string): void {
  const projectDir = gameProjectDir(projectId);
  fs.rmSync(projectDir, { recursive: true, force: true });
}

function randomToken(): string {
  return Math.random().toString(36).slice(2, 10);
}
