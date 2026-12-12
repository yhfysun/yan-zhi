/**
 * 任务看板自动认领调度器：60s 一轮，只派「等待认领 + 无未完成阻塞 + 无 no-auto-claim 标签」的议题。
 * 与 scheduled-tasks 的调度器同风格：启动幂等、单例定时器、出错不抛出（不让一次失败拖垮进程）。
 */
import { runApprovalTimeoutTick, runTaskBoardAutoClaimTick } from './task-board.js';

let timer: NodeJS.Timeout | null = null;
let timeoutTimer: NodeJS.Timeout | null = null;

export function startTaskBoardAutoClaimScheduler(intervalMs = 60_000): void {
  if (timer) return;
  timer = setInterval(() => {
    try {
      runTaskBoardAutoClaimTick();
    } catch (error) {
      console.error('[task-board] 自动认领失败：', error);
    }
  }, intervalMs);
  timer.unref?.();
}

/** 审批超时调度器：每分钟扫一次到点的待审审批（提醒/自动通过/自动拒绝） */
export function startApprovalTimeoutScheduler(intervalMs = 60_000): void {
  if (timeoutTimer) return;
  timeoutTimer = setInterval(() => {
    try {
      runApprovalTimeoutTick();
    } catch (error) {
      console.error('[task-board] 审批超时处理失败：', error);
    }
  }, intervalMs);
  timeoutTimer.unref?.();
}

export function stopTaskBoardAutoClaimScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (timeoutTimer) {
    clearInterval(timeoutTimer);
    timeoutTimer = null;
  }
}
