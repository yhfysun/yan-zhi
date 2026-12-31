import { randomUUID } from 'node:crypto';

export type RuntimeContextUpdateKind =
  | 'append-skill'
  | 'emphasize-skill'
  | 'emphasize-memory'
  | 'emphasize-text'
  /** 系统后台任务事件（2026-12-31）：机器 → 模型的唤醒通知，**不进聊天流**；HTTP 面不暴露 */
  | 'background-job';

export interface RuntimeContextUpdate {
  id: string;
  kind: RuntimeContextUpdateKind;
  label?: string;
  content: string;
  createdAt: number;
}

export interface RuntimeContextQueueResult {
  status: 'queued' | 'no-task';
  updateId?: string;
  duplicate?: boolean;
}

export interface RuntimeContextInput {
  kind: RuntimeContextUpdateKind;
  content: string;
  label?: string;
  clientId?: string;
}

export interface RuntimeContextQueueState {
  updates: RuntimeContextUpdate[];
  keys: Set<string>;
}

export function pushRuntimeContextUpdate(
  state: RuntimeContextQueueState,
  input: RuntimeContextInput,
  options: { now?: number; id?: string; maxQueued?: number } = {},
): { result: RuntimeContextQueueResult; update?: RuntimeContextUpdate } {
  const content = String(input.content || '').trim().slice(0, 4000);
  if (!content) return { result: { status: 'no-task' } };
  const clientKey = String(input.clientId || '').trim().slice(0, 180);
  if (clientKey && state.keys.has(clientKey)) {
    return { result: { status: 'queued', duplicate: true } };
  }
  if (!clientKey && state.updates.some((item) => item.kind === input.kind && item.content === content)) {
    return { result: { status: 'queued', duplicate: true } };
  }
  const update: RuntimeContextUpdate = {
    id: options.id || `ctx_${randomUUID().slice(0, 8)}`,
    kind: input.kind,
    label: input.label ? String(input.label).slice(0, 120) : undefined,
    content,
    createdAt: options.now ?? Date.now(),
  };
  state.updates.push(update);
  const maxQueued = options.maxQueued ?? 12;
  if (state.updates.length > maxQueued) {
    state.updates.splice(0, state.updates.length - maxQueued);
  }
  if (clientKey) state.keys.add(clientKey);
  return { result: { status: 'queued', updateId: update.id }, update };
}

export function drainRuntimeContextUpdates(state: RuntimeContextQueueState): RuntimeContextUpdate[] {
  return state.updates.splice(0);
}

export function formatRuntimeContextUpdate(update: RuntimeContextUpdate): string {
  const label = update.label ? `：${update.label}` : '';
  const heading = update.kind === 'append-skill'
    ? `【运行时 Skill 追加${label}】`
    : update.kind === 'emphasize-skill'
      ? `【运行时 Skill 强调${label}】`
      : update.kind === 'emphasize-memory'
        ? `【运行时记忆强调${label}】`
        : update.kind === 'background-job'
          ? `【后台任务事件${label}】`
          : `【运行时约束强调${label}】`;
  const body = update.kind === 'background-job'
    ? '系统后台任务终态通知（非用户发言）：读取产物、继续收尾；不要重启同一任务，也不要复述本段元数据。'
    : '用户要求在接下来的执行中立即重新采用以下内容，并据此校正后续步骤；不要停掉当前任务，也不要把这段系统补充当作新的用户聊天消息。';
  return `${heading}\n${body}\n\n${update.content.trim()}`;
}

export function formatRuntimeContextUpdates(updates: RuntimeContextUpdate[]): string {
  if (!updates.length) return '';
  return [
    '# 运行时上下文更新',
    '这些内容由用户在任务运行中明确追加或强调。请在后续决策中按用户最新要求执行；若与旧上下文冲突，以这里的最新要求为准。',
    ...updates.map(formatRuntimeContextUpdate),
  ].join('\n\n');
}
