import type { ChatChunk } from '@yan-zhi/shared';
import type { ResolvedGatewayModel } from './gateway-model-resolver.js';
import { recordModelFailure, recordModelSuccess } from './model-health.js';
import type { YzSqliteDb } from './sqlite-driver.js';

export interface GatewayCandidateResult<T> {
  value: T;
  candidate: ResolvedGatewayModel;
  failovers: number;
}

function gatewayErrorStatus(error: unknown): number | undefined {
  const status = Number(
    (error as any)?.status
      ?? (error as any)?.statusCode
      ?? (error as any)?.response?.status,
  );
  return Number.isFinite(status) && status > 0 ? status : undefined;
}

/**
 * 只有请求尚未成功产出时才会调用；用户主动取消不算模型故障，也不应触发换模。
 */
export function shouldFailoverGateway(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted || (error as any)?.name === 'AbortError') return false;
  const status = gatewayErrorStatus(error);
  if (status === undefined) return true;
  return status === 401
    || status === 402
    || status === 403
    || status === 408
    || status === 425
    || status === 429
    || status >= 500;
}

function markGatewayFailure(
  db: YzSqliteDb,
  userId: string,
  candidate: ResolvedGatewayModel,
  error: unknown,
): void {
  recordModelFailure(db, userId, candidate.platform.id, candidate.model.id, error);
}

function markGatewaySuccess(
  db: YzSqliteDb,
  userId: string,
  candidate: ResolvedGatewayModel,
): void {
  recordModelSuccess(db, userId, candidate.platform.id, candidate.model.id);
}

export async function runGatewayCandidate<T>(input: {
  db: YzSqliteDb;
  userId: string;
  candidates: readonly ResolvedGatewayModel[];
  signal?: AbortSignal;
  run: (candidate: ResolvedGatewayModel) => Promise<T>;
}): Promise<GatewayCandidateResult<T>> {
  let lastError: unknown;
  for (let index = 0; index < input.candidates.length; index += 1) {
    const candidate = input.candidates[index];
    try {
      const value = await input.run(candidate);
      markGatewaySuccess(input.db, input.userId, candidate);
      return { value, candidate, failovers: index };
    } catch (error) {
      lastError = error;
      const canFailover = shouldFailoverGateway(error, input.signal);
      if (canFailover) markGatewayFailure(input.db, input.userId, candidate, error);
      if (!canFailover || index >= input.candidates.length - 1) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('没有可用的模型候选');
}

function isMeaningfulGatewayChunk(chunk: ChatChunk): boolean {
  return Boolean(
    chunk.delta?.content
      || chunk.delta?.reasoningContent
      || chunk.delta?.toolCalls?.length
      || chunk.finishReason,
  );
}

async function closeIterator(iterator: AsyncIterator<ChatChunk> | undefined): Promise<void> {
  if (!iterator?.return) return;
  try {
    await iterator.return();
  } catch {
    // 上游流已损坏时只做尽力关闭。
  }
}

/**
 * 流式模型接力。
 *
 * 首个有效增量产出前不调用 onSelected，调用方因此可以延后提交 HTTP 头和协议起始事件；
 * 若候选在首包前报限额、鉴权、限流或网络错误，可直接切到下一个候选，前端不会看到 429。
 * 一旦已产出任意文本或工具调用，结局已无法无损回滚，此时错误按原流式错误返回。
 */
export async function* streamGatewayCandidates(input: {
  db: YzSqliteDb;
  userId: string;
  candidates: readonly ResolvedGatewayModel[];
  signal?: AbortSignal;
  run: (
    candidate: ResolvedGatewayModel,
    signal?: AbortSignal,
  ) => AsyncIterable<ChatChunk>;
  onSelected?: (candidate: ResolvedGatewayModel, failovers: number) => void;
}): AsyncIterable<ChatChunk> {
  let lastError: unknown;
  for (let index = 0; index < input.candidates.length; index += 1) {
    const candidate = input.candidates[index];
    const iterator = input.run(candidate, input.signal)[Symbol.asyncIterator]();
    const buffered: ChatChunk[] = [];
    let selected = false;
    let completed = false;
    try {
      while (true) {
        const step = await iterator.next();
        if (step.done) {
          if (!selected) {
            selected = true;
            input.onSelected?.(candidate, index);
          }
          for (const chunk of buffered) yield chunk;
          buffered.length = 0;
          markGatewaySuccess(input.db, input.userId, candidate);
          completed = true;
          return;
        }

        const chunk = step.value;
        if (!selected) {
          if (!isMeaningfulGatewayChunk(chunk)) {
            buffered.push(chunk);
            continue;
          }
          selected = true;
          input.onSelected?.(candidate, index);
          for (const pending of buffered) yield pending;
          buffered.length = 0;
        }
        yield chunk;
      }
    } catch (error) {
      lastError = error;
      const retryable = shouldFailoverGateway(error, input.signal);
      if (retryable) markGatewayFailure(input.db, input.userId, candidate, error);
      const canRetry = !selected && retryable;
      if (!canRetry || index >= input.candidates.length - 1) throw error;
    } finally {
      if (!completed) await closeIterator(iterator);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('没有可用的模型候选');
}
