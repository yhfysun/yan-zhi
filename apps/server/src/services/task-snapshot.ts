/**
 * 任务断点快照落盘（2026-12-15「卡死预判」+ §4.4 断点续跑原语）。
 *
 * 复刻 background-jobs 的 checkpoint 思路，但面向聊天主循环：把"接到哪了"写成**人可读、
 * 重启后易定位**的快照文件，作为 SQLite(WAL) 之外的第二层兜底。
 *
 * 纯函数（buildTaskSnapshot）便于单测；写盘用 临时文件 + rename 原子替换，避免断电留下半截文件。
 */
import { writeFile, rename, open, mkdir as mkdirAsync } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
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
  /** 当前执行阶段：step_start / llm_committed / tool_before / tool_after 等。 */
  phase?: string;
  /** 当前执行作用域：main 或 sub:<agentId>。 */
  scope?: string;
  /** 子智能体自己的步号；主任务的 step 仍以 step 为准。 */
  scopeStep?: number;
  /** 单调递增序号，便于判断磁盘上是否写入了更晚的状态。 */
  checkpointSeq?: number;
  /** 正在执行的工具名（不落参数，避免把凭据写进旁路文件）。 */
  activeTools?: string[];
  /** 等待前端/用户响应的工具，重启后可据此提示卡在哪里。 */
  pendingTools?: Array<{ callId?: string; toolName: string; requestedAt?: number }>;
  /** 本轮助手消息 id；用于和 SQLite 中已提交的消息对齐。 */
  currentAssistantMessageId?: string;
  workspaceDir?: string;
  /** 触发本次检查点时的系统压力。 */
  pressure?: {
    level: string;
    memFreeRatio: number;
    cpuPct: number;
  };
  /** 计划：title + 每步 {idx,status,title}（缺省则不写） */
  plan?: { title?: string; steps: Array<{ index: number; status: string; title: string }> };
  /** 最近若干工具动作回执摘要（可选） */
  recentCheckpoints?: Array<{ target: string; action: string; ok: boolean }>;
  capturedAt?: number;
}

export interface TaskSnapshot {
  v: 2;
  taskId: string;
  conversationId: string;
  userId: string;
  status: string;
  step: number;
  totalTokens: number;
  capturedAt: number;
  phase?: string;
  scope?: string;
  scopeStep?: number;
  checkpointSeq?: number;
  activeTools?: string[];
  pendingTools?: TaskSnapshotInput['pendingTools'];
  currentAssistantMessageId?: string;
  workspaceDir?: string;
  pressure?: TaskSnapshotInput['pressure'];
  plan?: TaskSnapshotInput['plan'];
  recentCheckpoints?: TaskSnapshotInput['recentCheckpoints'];
}

/** 归一化为快照对象：固定字段序，保证同输入同输出（确定性，可测、可 diff）。 */
export function buildTaskSnapshot(input: TaskSnapshotInput): TaskSnapshot {
  const snap: TaskSnapshot = {
    v: 2,
    taskId: input.taskId,
    conversationId: input.conversationId,
    userId: input.userId,
    status: input.status,
    step: input.step | 0,
    totalTokens: input.totalTokens | 0,
    capturedAt: input.capturedAt ?? Date.now(),
  };
  if (input.phase) snap.phase = input.phase;
  if (input.scope) snap.scope = input.scope;
  if (Number.isFinite(input.scopeStep)) snap.scopeStep = Math.max(0, Math.floor(input.scopeStep!));
  if (Number.isFinite(input.checkpointSeq)) snap.checkpointSeq = Math.max(0, Math.floor(input.checkpointSeq!));
  if (input.activeTools?.length) snap.activeTools = input.activeTools.slice(0, 32);
  if (input.pendingTools?.length) snap.pendingTools = input.pendingTools.slice(0, 32);
  if (input.currentAssistantMessageId) snap.currentAssistantMessageId = input.currentAssistantMessageId;
  if (input.workspaceDir) snap.workspaceDir = input.workspaceDir;
  if (input.pressure) snap.pressure = {
    level: input.pressure.level,
    memFreeRatio: input.pressure.memFreeRatio,
    cpuPct: input.pressure.cpuPct,
  };
  if (input.plan) snap.plan = input.plan;
  if (input.recentCheckpoints) snap.recentCheckpoints = input.recentCheckpoints;
  return snap;
}

export const snapshotFileName = (taskId: string): string => `task-snapshot-${taskId}.json`;

/** 读取并校验快照；文件缺失、截断或不是本任务时返回 null。 */
export function readTaskSnapshotFileSync(filePath: string, expectedTaskId?: string): TaskSnapshot | null {
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    if (!raw.taskId || typeof raw.taskId !== 'string') return null;
    if (expectedTaskId && raw.taskId !== expectedTaskId) return null;
    const step = Number(raw.step);
    if (!Number.isFinite(step)) return null;
    return raw as TaskSnapshot;
  } catch {
    return null;
  }
}

export function readTaskSnapshotSync(dir: string, taskId: string): TaskSnapshot | null {
  return readTaskSnapshotFileSync(join(dir, snapshotFileName(taskId)), taskId);
}

/**
 * 原子写：写到同目录（不可写则 tmp）的 .tmp 再 rename 覆盖目标，尽量 fsync。
 * 失败抛错由调用方吞掉（旁路，不能拖垮主链路）。
 */
export async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  const json = JSON.stringify(data);
  const dir = dirname(filePath);
  let tmp: string;
  try {
    await mkdirAsync(dir, { recursive: true });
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
