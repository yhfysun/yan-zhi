import { resolveToolResult } from '../llm-task-manager.js';
import {
  cleanupImApprovals,
  type ImApprovalRecord,
} from './im-approval.js';

let timer: NodeJS.Timeout | null = null;

function resolveClosedApproval(approval: ImApprovalRecord, result: string): void {
  resolveToolResult(approval.taskId, approval.callId, result);
}

export function runImApprovalCleanup(): ReturnType<typeof cleanupImApprovals> {
  return cleanupImApprovals({ resolve: resolveClosedApproval });
}

export function startImApprovalMaintenance(intervalMs = 30_000): void {
  if (timer) return;
  runImApprovalCleanup();
  timer = setInterval(() => {
    try {
      runImApprovalCleanup();
    } catch {
      // 清理失败不能影响服务主链路；下一轮会继续尝试。
    }
  }, Math.max(intervalMs, 5_000));
  timer.unref?.();
}

export function stopImApprovalMaintenance(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
