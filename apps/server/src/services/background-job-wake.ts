import {
  createTask,
  emitConversationEvent,
  enqueueRuntimeContextUpdate,
  findRunningTaskId,
  getLatestTaskRowForConversation,
  getTaskRow,
} from '../llm-task-manager.js';
import type { RuntimeContextUpdateKind } from './runtime-context.js';
import type { BackgroundJob, BackgroundJobEvent } from './background-jobs.js';

export interface BackgroundJobWakeDeps {
  findRunningTaskId: (conversationId: string, userId: string) => string | null;
  /**
   * 运行中任务的唤醒通道（2026-12-31 改）：走**运行时上下文队列**（下一个模型步注入
   * system 消息），不再 injectUserMessage —— 后者会以用户气泡出现在聊天流里
   * （用户实报"后台任务还输出到用户交互里？？"）。
   */
  enqueueRuntimeContextUpdate: (
    conversationId: string,
    userId: string,
    input: { kind: RuntimeContextUpdateKind; content: string; label?: string; clientId?: string },
  ) => { status: 'queued' | 'no-task'; updateId?: string; duplicate?: boolean };
  emitConversationEvent: (conversationId: string, event: Record<string, unknown>) => void;
  getTaskRow: (taskId: string) => any;
  getLatestTaskRowForConversation?: (conversationId: string, userId?: string) => any;
  createTask: (params: Record<string, unknown>) => string;
}

const defaultDeps: BackgroundJobWakeDeps = {
  findRunningTaskId,
  enqueueRuntimeContextUpdate,
  emitConversationEvent: (conversationId, event) =>
    emitConversationEvent(conversationId, event as any),
  getTaskRow,
  getLatestTaskRowForConversation,
  createTask: (params) => createTask(params as any),
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function statusTitle(job: BackgroundJob): string {
  if (job.status === 'completed') return '后台任务完成';
  if (job.status === 'cancelled') return '后台任务已取消';
  if (job.status === 'stalled') return '后台任务已中断';
  return '后台任务失败';
}

export function buildBackgroundJobWakeText(job: BackgroundJob, event?: BackgroundJobEvent): string {
  const lines = [
    `[${statusTitle(job)}]`,
    `jobId: ${job.id}`,
    `类型: ${job.kind}`,
    `任务: ${job.title}`,
    `状态: ${job.status}`,
  ];
  if (job.artifactPaths.length) {
    lines.push('产物:');
    for (const artifact of job.artifactPaths.slice(0, 10)) lines.push(`- ${artifact}`);
  }
  if (job.bytesDone > 0 || job.bytesTotal) {
    lines.push(`大小: ${formatBytes(job.bytesDone)}${job.bytesTotal ? ` / ${formatBytes(job.bytesTotal)}` : ''}`);
  }
  if (job.error) lines.push(`错误: ${job.error}`);
  if (event?.type) lines.push(`事件: ${event.type}`);
  lines.push(
    '',
    job.status === 'completed'
      ? '请从原任务断点继续：先读取 artifactPaths，再完成后续处理。不要重新启动同一个后台任务。'
      : '请从原任务断点继续：先核实失败阶段和现有产物，再决定修复、重试或向用户说明阻塞。',
  );
  return lines.join('\n');
}

function parseTaskParams(row: any): Record<string, any> {
  try {
    const parsed = row?.params_json ? JSON.parse(String(row.params_json)) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function emitTerminal(job: BackgroundJob, event: BackgroundJobEvent, deps: BackgroundJobWakeDeps): void {
  try {
    deps.emitConversationEvent(job.conversationId, {
      type: 'background_job:terminal',
      job: {
        jobId: job.id,
        kind: job.kind,
        status: job.status,
        wakePolicy: job.wakePolicy,
        title: job.title,
        progress: job.progress,
        bytesDone: job.bytesDone,
        bytesTotal: job.bytesTotal,
        artifactPaths: job.artifactPaths,
        error: job.error,
        terminalAt: job.terminalAt,
        terminalVersion: job.terminalVersion,
      },
      eventId: event.id,
    });
  } catch {
    // UI notification is best-effort; the durable job row and event remain the source of truth.
  }
}

/**
 * 自动续跑任务的系统提示词附录：机器唤醒全文挂进**系统层**（不落消息表、聊天流零痕迹）。
 * 完成信息由智能体自己的响应带出来 —— 这是智能体的功能，不是系统往用户交互里灌文案
 * （2026-12-31 用户实报"用户这边不需要文案"）。
 */
function buildResumeAppendix(job: BackgroundJob, event: BackgroundJobEvent): string {
  return [
    '## 后台任务事件（系统通知，非用户发言）',
    '读取产物、继续收尾；不要重启同一任务，不要复述本段元数据。',
    '',
    buildBackgroundJobWakeText(job, event),
  ].join('\n');
}

function resumeInNewTask(
  job: BackgroundJob,
  event: BackgroundJobEvent,
  deps: BackgroundJobWakeDeps,
): void {
  const row = (job.taskId ? deps.getTaskRow(job.taskId) : null)
    || deps.getLatestTaskRowForConversation?.(job.conversationId, job.userId)
    || null;
  const params = parseTaskParams(row);
  const platformId = typeof params.platformId === 'string' ? params.platformId : '';
  const modelId = typeof params.modelId === 'string' ? params.modelId : '';
  // 无可继承模型配置 ⇒ 不自动续跑。用户侧**零文案**：后台任务面板（emitTerminal）已是通知面。
  if (!platformId || !modelId) return;
  deps.createTask({
    conversationId: job.conversationId,
    userId: job.userId,
    platformId,
    modelId,
    // ★ 不传 userContent ⇒ 不落用户消息、聊天流零痕迹；唤醒全文走系统提示词附录。
    systemPromptAppendix: buildResumeAppendix(job, event),
    agentId: params.agentId || null,
    origin: 'background_job',
    includeUiTools: true,
    workspaceDir: params.workspaceDir || undefined,
    pathGuard: params.pathGuard === 'strict' || params.pathGuard === 'off' ? params.pathGuard : undefined,
    modeFlags: params.modeFlags && typeof params.modeFlags === 'object' ? params.modeFlags : undefined,
    maxSteps: Number(params.maxSteps) > 0 ? Number(params.maxSteps) : undefined,
    ontologyIds: Array.isArray(params.ontologyIds) ? params.ontologyIds.map(String) : undefined,
    toolEnv: params.toolEnv && typeof params.toolEnv === 'object' ? params.toolEnv : undefined,
  });
}

export function wakeConversationForBackgroundJob(
  job: BackgroundJob,
  event: BackgroundJobEvent,
  deps: BackgroundJobWakeDeps = defaultDeps,
): void {
  emitTerminal(job, event, deps);
  const manual = event.type === 'job.manual_wake';
  // ★ 用户/智能体主动取消（2026-12-31 用户要求）：**不受 wakePolicy 限制**，必须让智能体知道
  //   它依赖的任务没了；但「无运行中任务」时绝不自动续跑一个已取消的任务。
  if (job.status === 'cancelled') {
    const activeTaskId = deps.findRunningTaskId(job.conversationId, job.userId);
    if (!activeTaskId) return;
    const queued = deps.enqueueRuntimeContextUpdate(
      job.conversationId,
      job.userId,
      {
        kind: 'background-job',
        content: buildBackgroundJobWakeText(job, event),
        label: statusTitle(job),
        clientId: `wake:${job.id}:${job.terminalVersion}`,
      },
    );
    if (queued.status === 'queued') return;
    return; // no-task 竞态：同样不 resume 已取消任务
  }
  if (!manual && job.wakePolicy === 'silent') return;
  // notify 档：**零聊天文案**（2026-12-31 用户实报）。用户侧通知面 = 「后台任务」面板
  // （emitTerminal 已发 background_job:terminal，面板会显示终态与产物）。
  if (!manual && job.wakePolicy === 'notify') return;

  const activeTaskId = deps.findRunningTaskId(job.conversationId, job.userId);
  if (activeTaskId) {
    // ★ 机器 → 模型走运行时上下文队列：下一个模型步以 system 消息注入，
    //   不落消息表、不发 message:added —— 聊天流里看不到（幂等键沿用终态版本号）。
    //   no-task（竞态：任务刚好结束）⇒ 落到 resumeInNewTask 兜底。
    const queued = deps.enqueueRuntimeContextUpdate(
      job.conversationId,
      job.userId,
      {
        kind: 'background-job',
        content: buildBackgroundJobWakeText(job, event),
        label: statusTitle(job),
        clientId: `wake:${job.id}:${job.terminalVersion}`,
      },
    );
    if (queued.status === 'queued') return;
  }
  resumeInNewTask(job, event, deps);
}
