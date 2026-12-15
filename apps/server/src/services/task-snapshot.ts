/**
 * 任务断点快照落盘（2026-12-15「卡死预判」+ §4.4 断点续跑原语）。
 *
 * 复刻 background-jobs 的 checkpoint 思路，但面向聊天主循环：把"接到哪了"写成**人可读、
 * 重启后易定位**的快照文件，作为 SQLite(WAL) 之外的第二层兜底。
 *
 * 纯函数（buildTaskSnapshot）便于单测；写盘用 临时文件 + rename 原子替换，避免断电留下半截文件。
 */
import { writeFile, rename, open } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

/** 只用到 .pragma()，避免耦合 better-sqlite3 具体类型（WASM 驱动同样满足）。 */
interface Pragmable { pragma(sql: string): unknown }

export interface TaskSnapshotInput {
  taskId: string;
  conversationId: string;
  userId: string;
  status: string;
  step: number;
  totalTokens: number;
  /** 计划：title + 每步 {idx,status,title}（缺省则不写） */
  plan?: { title?: string; steps: Array<{ index: number; status: string; title: string }> };
  /** 最近若干工具动作回执摘要（可选） */
  recentCheckpoints?: Array<{ target: string; action: string; ok: boolean }>;
  capturedAt?: number;
}

export interface TaskSnapshot {
  v: 1;
  taskId: string;
  conversationId: string;
  userId: string;
  status: string;
  step: number;
  totalTokens: number;
  capturedAt: number;
  plan?: TaskSnapshotInput['plan'];
  recentCheckpoints?: TaskSnapshotInput['recentCheckpoints'];
}

/** 归一化为快照对象：固定字段序，保证同输入同输出（确定性，可测、可 diff）。 */
export function buildTaskSnapshot(input: TaskSnapshotInput): TaskSnapshot {
  const snap: TaskSnapshot = {
    v: 1,
    taskId: input.taskId,
    conversationId: input.conversationId,
    userId: input.userId,
    status: input.status,
    step: input.step | 0,
    totalTokens: input.totalTokens | 0,
    capturedAt: input.capturedAt ?? Date.now(),
  };
  if (input.plan) snap.plan = input.plan;
  if (input.recentCheckpoints) snap.recentCheckpoints = input.recentCheckpoints;
  return snap;
}

export const snapshotFileName = (taskId: string): string => `task-snapshot-${taskId}.json`;

/**
 * 原子写：写到同目录（不可写则 tmp）的 .tmp 再 rename 覆盖目标，尽量 fsync。
 * 失败抛错由调用方吞掉（旁路，不能拖垮主链路）。
 */
export async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  const json = JSON.stringify(data);
  const dir = dirname(filePath);
  let tmp: string;
  try {
    tmp = join(dir, `.tmp-${randomUUID()}.json`);
    const fh = await open(tmp, 'w');
    try { await fh.writeFile(json); try { await fh.sync(); } catch { /* fsync 尽力而为 */ } } finally { await fh.close(); }
    await rename(tmp, filePath);
  } catch {
    // 目标目录不可写 → 退回系统 tmp（仍能保住现场，供重启后人工找回）
    tmp = join(tmpdir(), `.tmp-${randomUUID()}.json`);
    await writeFile(tmp, json);
    await rename(tmp, join(tmpdir(), snapshotFileName(String((data as TaskSnapshot)?.taskId ?? randomUUID()))));
  }
}

/**
 * 收缩 WAL 到主库（把未刷稳的提交落盘），最小化断电/硬死机的丢失窗口。
 * sql.js(WASM) 无 WAL：该 PRAGMA 被静默忽略，无害。
 */
export function checkpointWal(db: Pragmable): void {
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* 非 WAL 模式 / 不支持：忽略 */ }
}
