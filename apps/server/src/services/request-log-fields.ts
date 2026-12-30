/**
 * 请求监控埋点字段的单一规范化口径（2026-12-29）。
 * usage_event 与 gateway_usage 共用，保证「首字 / 状态码 / 应用 / 总耗时」落库一致。
 * 全部可空：存量行或上游未回报时返回 null，UI 显示「—」，绝不伪造 0。
 */

export interface RequestMonitorMetaInput {
  firstTokenMs?: number | null;
  statusCode?: number | null;
  app?: string | null;
  latencyMs?: number | null;
}

export interface RequestMonitorMeta {
  firstTokenMs: number | null;
  statusCode: number | null;
  app: string | null;
  latencyMs: number | null;
}

function nullableNonNegativeInt(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

export function normalizeRequestMonitorFields(input: RequestMonitorMetaInput = {}): RequestMonitorMeta {
  const firstTokenMs = nullableNonNegativeInt(input.firstTokenMs);
  const statusCodeRaw = nullableNonNegativeInt(input.statusCode);
  const statusCode = statusCodeRaw !== null && statusCodeRaw >= 100 && statusCodeRaw <= 599
    ? statusCodeRaw
    : null;
  const appRaw = typeof input.app === 'string' ? input.app.trim() : '';
  return {
    firstTokenMs,
    statusCode,
    app: appRaw ? appRaw.slice(0, 100) : null,
    latencyMs: nullableNonNegativeInt(input.latencyMs),
  };
}

/** 输出 tokens 除以有效生成耗时（总耗时 - 首字延迟），返回 tok/s；无有效样本返回 null。 */
export function computeSpeedTps(input: {
  outputTokens?: number | null;
  latencyMs?: number | null;
  firstTokenMs?: number | null;
}): number | null {
  const out = Number(input.outputTokens);
  const total = Number(input.latencyMs);
  if (!Number.isFinite(out) || out <= 0 || !Number.isFinite(total) || total <= 0) return null;
  const first = input.firstTokenMs == null ? 0 : Number(input.firstTokenMs);
  const decodeMs = total - (Number.isFinite(first) ? Math.max(0, first) : 0);
  if (decodeMs <= 0) return null;
  return Math.round((out * 1000 / decodeMs) * 10) / 10;
}
