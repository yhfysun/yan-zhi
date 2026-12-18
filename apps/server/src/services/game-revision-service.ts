// 游戏工程版本服务（tasks/game-studio-self-developed/plan.md Task 1.3）
//
// 组合三层能力形成完整的"批量写入 → 版本"闭环：
//   GameWorkspaceStore（Task 1.2，原子文件写） + game-project-store 的 commitGameRevision（乐观锁）
//   + 版本快照（`versions/<rev>/`，供恢复；工程目录自带 versions/，见 plan.md §3.2）。
//
// 语义：
//   - expectedRevision 不匹配 → 409 VERSION_CONFLICT，且文件保持调用前状态（先预检后写入，失败回滚）；
//   - 同一 request_id 重试 → 幂等返回已有版本（事务内 request_id 唯一索引兜底）；
//   - 恢复旧版本 = 以旧快照为内容创建**新**版本，历史不丢；
//   - filesHash 由排序后的 (path, sha256(content)) 决定，同内容必同哈希。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GameProjectRevision } from '@yan-zhi/shared';
import {
  GameStoreError,
  commitGameRevision,
  findGameRevisionByRequestId,
  getGameProject,
} from './game-project-store.js';
import {
  deleteProjectFile,
  deleteProjectWorkspaceSnapshot,
  gameProjectDir,
  listProjectFiles,
  projectFileExists,
  readProjectFile,
  readProjectWorkspaceSnapshot,
  saveProjectWorkspaceSnapshot,
  workspaceUsesControlPlaneStore,
  writeProjectFiles,
  writeProjectFilesBulk,
  type WorkspaceFileInput,
} from './game-workspace-store.js';

export function computeFilesHash(files: Array<{ path: string; content: string | Buffer }>): string {
  const lines = files
    .map((f) => ({
      p: f.path,
      h: createHash('sha256').update(Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content, 'utf8')).digest('hex'),
    }))
    .sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0))
    .map((f) => `${f.p}:${f.h}`)
    .join('\n');
  return createHash('sha256').update(lines, 'utf8').digest('hex');
}

function versionsDir(projectId: string): string {
  return path.join(gameProjectDir(projectId), 'versions');
}

/** 把当前工作区文件快照到 versions/<rev>/（排除 versions/ 自身与临时文件；game.json 由清单层管） */
function snapshotRevision(projectId: string, revision: number): void {
  if (workspaceUsesControlPlaneStore()) {
    saveProjectWorkspaceSnapshot(projectId, revision);
    return;
  }
  const target = path.join(versionsDir(projectId), String(revision));
  const projectDir = gameProjectDir(projectId);
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  for (const file of listProjectFiles(projectId)) {
    if (file.path === 'game.json' || file.path.startsWith('versions/')) continue;
    const dest = path.join(target, ...file.path.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(projectDir, ...file.path.split('/')), dest);
  }
}

function readSnapshot(projectId: string, revision: number): WorkspaceFileInput[] {
  if (workspaceUsesControlPlaneStore()) {
    return readProjectWorkspaceSnapshot(projectId, revision);
  }
  const dir = path.join(versionsDir(projectId), String(revision));
  if (!fs.existsSync(dir)) {
    throw new GameStoreError('NOT_FOUND', `版本快照不存在：revision ${revision}`);
  }
  const files: WorkspaceFileInput[] = [];
  const walk = (cur: string, rel: string): void => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, relPath);
      else if (entry.isFile()) files.push({ path: relPath, content: fs.readFileSync(full) });
    }
  };
  walk(dir, '');
  if (!files.length) {
    throw new GameStoreError('NOT_FOUND', `版本快照为空：revision ${revision}`);
  }
  return files;
}

export interface WriteProjectRevisionInput {
  projectId: string;
  expectedRevision: number;
  summary: string;
  files: WorkspaceFileInput[];
  requestId?: string | null;
  /** 仅受控工程导入：允许一次写入超过 100 个文件，仍走原子回滚与单文件大小校验。 */
  bulk?: boolean;
}

/**
 * 批量写入并产生不可变版本。
 * 失败语义：任何环节失败都把工作区还原到调用前状态（版本游标本就未推进）。
 */
export function writeProjectRevision(input: WriteProjectRevisionInput): { revision: GameProjectRevision; created: boolean } {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);

  // 幂等重试快速通道（必须在乐观锁预检之前）：request_id 已有版本 → 直接返回，
  // 不写文件也不因过期的 expectedRevision 误报冲突（重试场景 revision 必然"过期"）
  if (input.requestId) {
    const existing = findGameRevisionByRequestId(input.projectId, input.requestId);
    if (existing) return { revision: existing, created: false };
  }

  // 预检（乐观锁的第一道闸；真正的一致性由 commitGameRevision 事务保证）
  if (project.currentRevision !== input.expectedRevision) {
    throw new GameStoreError('VERSION_CONFLICT', `版本冲突：期望 ${input.expectedRevision}，当前 ${project.currentRevision}`, {
      details: { expected: input.expectedRevision, actual: project.currentRevision },
    });
  }

  // 常规路径：先写文件（原子批），再提交版本；提交失败回滚文件。
  // request_id 幂等由 commitGameRevision 事务内检查兜底并发下的重复请求。
  const prevFiles = new Map<string, Buffer | null>();
  for (const file of input.files) {
    prevFiles.set(
      file.path,
      projectFileExists(input.projectId, file.path) ? readProjectFile(input.projectId, file.path) : null,
    );
  }

  let nextRevision = project.currentRevision + 1;
  try {
    if (input.bulk) writeProjectFilesBulk(input.projectId, input.files);
    else writeProjectFiles(input.projectId, input.files);
    const committed = commitGameRevision({
      projectId: input.projectId,
      expectedRevision: input.expectedRevision,
      summary: input.summary,
      filesHash: computeFilesHash(input.files),
      requestId: input.requestId ?? null,
    });
    nextRevision = committed.revision.revision;
    snapshotRevision(input.projectId, nextRevision);
    return committed;
  } catch (error) {
    // 回滚工作区到调用前状态；快照与临时目录尽力清理
    for (const [relPath, previous] of prevFiles) {
      try {
        if (previous === null) {
          deleteProjectFile(input.projectId, relPath);
        } else {
          writeProjectFiles(input.projectId, [{ path: relPath, content: previous }]);
        }
      } catch { /* 回滚尽力而为 */ }
    }
    try {
      if (workspaceUsesControlPlaneStore()) deleteProjectWorkspaceSnapshot(input.projectId, nextRevision);
      else fs.rmSync(path.join(versionsDir(input.projectId), String(nextRevision)), { recursive: true, force: true });
    } catch { /* 尽力清理 */ }
    throw error;
  }
}

export interface RestoreProjectRevisionInput {
  projectId: string;
  expectedRevision: number;
  /** 要恢复的历史版本号 */
  revision: number;
  summary?: string;
  requestId?: string | null;
}

/** 恢复旧版本：以历史快照为内容创建新版本（历史不丢） */
export function restoreProjectRevision(input: RestoreProjectRevisionInput): { revision: GameProjectRevision; created: boolean } {
  const files = readSnapshot(input.projectId, input.revision);
  return writeProjectRevision({
    projectId: input.projectId,
    expectedRevision: input.expectedRevision,
    summary: input.summary || `恢复自 revision ${input.revision}`,
    files,
    requestId: input.requestId ?? null,
  });
}

export function getRevisionSnapshotFiles(projectId: string, revision: number): string[] {
  return readSnapshot(projectId, revision).map((f) => f.path).sort();
}
