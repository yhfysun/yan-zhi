/**
 * 任务级网络恢复探测。
 *
 * 单次 LLM 请求内部已有短重试；这里负责“重试用尽后”的恢复：任务进入暂停态，
 * 周期性探测模型接口是否重新可达，连通后由任务循环继续当前步骤。
 */

const NETWORK_CODES = new Set([
  'econnrefused',
  'econnreset',
  'enotfound',
  'etimedout',
  'eai_again',
  'enetunreach',
  'ehostunreach',
  'epipe',
  'und_err_connect_timeout',
  'und_err_headers_timeout',
  'und_err_body_timeout',
  'und_err_socket',
]);

function errorChainText(error: unknown): { code: string; message: string } {
  const parts: string[] = [];
  const codes: string[] = [];
  let current: any = error;
  for (let depth = 0; current && depth < 4; depth++) {
    if (typeof current.code === 'string') codes.push(current.code.toLowerCase());
    if (typeof current.errno === 'string') codes.push(current.errno.toLowerCase());
    if (typeof current.message === 'string') parts.push(current.message);
    current = current.cause;
  }
  return { code: codes.join(' '), message: parts.join(' ').toLowerCase() };
}

/** 是否为“请求没有拿到 HTTP 响应”的网络层异常。上游 429/5xx 明确不算。 */
export function isNetworkFailure(error: unknown): boolean {
  const err = error as any;
  const status = Number(err?.status);
  if (Number.isFinite(status) && status > 0) return false;
  const { code, message } = errorChainText(error);
  if (code.split(/\s+/).some((c) => NETWORK_CODES.has(c))) return true;
  return /fetch failed|network error|network is unreachable|network unavailable|proxy|socket hang up|econnrefused|econnreset|enotfound|etimedout|eai_again|enetunreach|ehostunreach|timed out|timeout|terminated|连接失败|网络不通|代理或网络|上游流.*无数据/.test(message);
}

export function resolveNetworkProbeUrl(apiUrl: string | null | undefined): string | null {
  const raw = String(apiUrl || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** 任意 HTTP 响应（包括 401/404/5xx）都说明网络链路已恢复；只有 fetch 抛错才算不可达。 */
export async function probeNetworkReachable(
  apiUrl: string | null | undefined,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<boolean> {
  const url = resolveNetworkProbeUrl(apiUrl);
  if (!url) return false;
  const fetchImpl = opts.fetchImpl || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, opts.timeoutMs ?? 4000));
  timer.unref?.();
  const onAbort = () => controller.abort();
  if (opts.signal?.aborted) controller.abort();
  else opts.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

export function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
