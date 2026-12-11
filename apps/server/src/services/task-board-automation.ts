/**
 * 任务看板自动认领调度器：60s 一轮，只派「等待认领 + 无未完成阻塞 + 无 no-auto-claim 标签」的议题。
 * 与 scheduled-tasks 的调度器同风格：启动幂等、单例定时器、出错不抛出（不让一次失败拖垮进程）。
 */
import { runTaskBoardAutoClaimTick } from './task-board.js';

let timer: NodeJS.Timeout | null = null;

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

export function stopTaskBoardAutoClaimScheduler(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}
