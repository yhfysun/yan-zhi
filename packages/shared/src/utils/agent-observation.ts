// 页面代理安全模型（2026-12-27，借鉴灵光 phone_web_observe/action/eval）：
// 观察快照 TTL/变更失效/消耗即失效、结果大小限制、错误脱敏、敏感页复查。
// 纯函数、零依赖，三端可用；浏览器工具与 pageAgent 共用同一口径。

export const OBSERVATION_TTL_MS = 120_000;
export const OBSERVATION_MAX_RESULT_CHARS = 32_768;
export const OBSERVATION_EVAL_TIMEOUT_MS = 3_000;

export interface ObservationSnapshot {
  id: string;
  generation: number;
  url: string;
  title: string;
  pageSignature: string;
  observedAt: number;
  expiresAt: number;
  consumed: boolean;
  /** 是否允许基于该观察做坐标点击；默认 false（网页代理只认语义定位） */
  allowCoordinateClick: boolean;
}

export interface ObservationCurrent {
  url?: string;
  title?: string;
  pageSignature?: string;
  now?: number;
}

export type ObservationStaleReason =
  | 'NO_OBSERVATION'
  | 'OBSERVATION_EXPIRED'
  | 'OBSERVATION_MISMATCH'
  | 'DOCUMENT_CHANGED'
  | 'CONSUMED'
  | 'COORDINATE_CLICK_DISABLED';

export interface ObservationCheckResult {
  ok: boolean;
  reason?: ObservationStaleReason;
}

export function createObservationSnapshot(input: {
  url?: string;
  title?: string;
  pageSignature?: string;
  now?: number;
  ttlMs?: number;
  id?: string;
  generation?: number;
  allowCoordinateClick?: boolean;
}): ObservationSnapshot {
  const now = Number.isFinite(Number(input.now)) ? Number(input.now) : Date.now();
  const ttl = Math.max(1_000, Math.min(OBSERVATION_TTL_MS, Number(input.ttlMs) || OBSERVATION_TTL_MS));
  return {
    id: String(input.id || `obs_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`),
    generation: Number(input.generation) || 1,
    url: String(input.url || ''),
    title: String(input.title || ''),
    pageSignature: String(input.pageSignature || ''),
    observedAt: now,
    expiresAt: now + ttl,
    consumed: false,
    allowCoordinateClick: input.allowCoordinateClick === true,
  };
}

/** 校验观察是否仍然有效：过期 / 页面变化 / 被消费均失效 */
export function validateObservation(snapshot: ObservationSnapshot | null | undefined, current: ObservationCurrent): ObservationCheckResult {
  if (!snapshot) return { ok: false, reason: 'NO_OBSERVATION' };
  if (snapshot.consumed) return { ok: false, reason: 'CONSUMED' };
  const now = Number.isFinite(Number(current.now)) ? Number(current.now) : Date.now();
  if (now >= snapshot.expiresAt || now - snapshot.observedAt >= OBSERVATION_TTL_MS) {
    return { ok: false, reason: 'OBSERVATION_EXPIRED' };
  }
  if (current.url !== undefined && String(current.url) !== snapshot.url) {
    return { ok: false, reason: 'DOCUMENT_CHANGED' };
  }
  if (current.title !== undefined && String(current.title) !== snapshot.title) {
    return { ok: false, reason: 'DOCUMENT_CHANGED' };
  }
  if (current.pageSignature !== undefined && String(current.pageSignature) !== snapshot.pageSignature) {
    return { ok: false, reason: 'OBSERVATION_MISMATCH' };
  }
  return { ok: true };
}

/** 观察被消费即失效（一次观察只允许驱动一次动作） */
export function consumeObservation(snapshot: ObservationSnapshot): void {
  snapshot.consumed = true;
}

/** 坐标点击只允许在观察显式允许时使用（网页代理默认禁用坐标点击） */
export function assertObservationActionAllowed(
  snapshot: ObservationSnapshot | null | undefined,
  current: ObservationCurrent,
  action: { kind: string; x?: number; y?: number },
): ObservationCheckResult & { reason?: ObservationStaleReason | 'COORDINATE_CLICK_DISABLED' } {
  const check = validateObservation(snapshot, current);
  if (!check.ok) return check;
  const isCoordinate = action.x !== undefined || action.y !== undefined;
  if (isCoordinate && !snapshot?.allowCoordinateClick) {
    return { ok: false, reason: 'COORDINATE_CLICK_DISABLED' };
  }
  return { ok: true };
}

/** 敏感页识别：登录/密码/支付/银行/验证码/身份核验 */
const SENSITIVE_PAGE_RE = /(登录|登入|密码|验证码|支付|付款|收银|银行|身份验证|实名|人脸|sign\s*in|log\s*in|password|passcode|verify|verification|checkout|payment|bank|wallet)/i;

export function isSensitivePage(input: { url?: string; title?: string; text?: string }): boolean {
  const hay = `${input.url || ''} ${input.title || ''} ${input.text || ''}`;
  return SENSITIVE_PAGE_RE.test(hay);
}

/** 敏感页动作前必须重新观察/复查（返回 true 表示需要复查） */
export function requiresSensitiveRecheck(input: { url?: string; title?: string; text?: string }): boolean {
  return isSensitivePage(input);
}

/** 工具结果限长：超过上限截断并标注，避免把超大 DOM 塞进上下文 */
export function clampToolResult(text: string, maxChars = OBSERVATION_MAX_RESULT_CHARS): string {
  const s = String(text ?? '');
  const cap = Math.max(16, Math.floor(Number(maxChars) || OBSERVATION_MAX_RESULT_CHARS));
  if (s.length <= cap) return s;
  const marker = `\n…（已截断：${s.length}→${cap}）`;
  if (marker.length >= cap) return s.slice(0, cap);
  return (s.slice(0, cap - marker.length) + marker).slice(0, cap);
}

export interface SanitizedAgentError {
  errorCode: string;
  message: string;
}

/** 错误脱敏：不透传源码、堆栈、绝对路径、原始异常对象 */
export function sanitizeAgentError(error: unknown): SanitizedAgentError {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const msg = raw.split(/\r?\n/)[0].trim();
  let errorCode = 'RUNTIME';
  if (/syntax|unexpected token|unexpected end/i.test(msg)) errorCode = 'SCRIPT_SYNTAX_ERROR';
  else if (/timeout|timed out|超时/i.test(msg)) errorCode = 'TIMEOUT';
  else if (/promise|rejected/i.test(msg)) errorCode = 'PROMISE_REJECTED';
  else if (/null|undefined/i.test(msg)) errorCode = 'NULL_REFERENCE';
  else if (/not found|不存在|未找到/i.test(msg)) errorCode = 'NOT_FOUND';
  const safe = msg
    .replace(/([a-zA-Z]:)?[\\/][^\s"'`]+/g, '[path]')
    .replace(/https?:\/\/[^\s"'`]+/g, '[url]')
    .replace(/\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .slice(0, 256) || '执行失败';
  return { errorCode, message: safe };
}

/** 浏览器动作风险分级：供任务模板/审批策略使用 */
export function classifyBrowserActionRisk(action: string, args?: Record<string, unknown>): 'read' | 'reversible' | 'irreversible' {
  const a = String(action || '').toLowerCase();
  const text = JSON.stringify(args || {});
  if (/^(submit|publish|send|pay|checkout|delete|remove|confirm|logout)/.test(a)) return 'irreversible';
  if (/^(click|type|fill|select|check|uncheck|scroll|hover|press|navigate|go)/.test(a)) {
    if (/(支付|付款|提交订单|确认支付|删除|注销|退订|发送|发布|pay|checkout|submit|delete|unsubscribe|publish|send)/i.test(text)) {
      return 'irreversible';
    }
    return 'reversible';
  }
  return 'read';
}
