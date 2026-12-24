import { fetchOutbound } from '../../outbound-url.js';

export interface PublishHttpRequest {
  url: string;
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: BodyInit | null;
  timeoutMs?: number;
}

export interface PublishHttpResponse {
  status: number;
  text: string;
  json?: Record<string, unknown>;
}

export type PublishHttp = (request: PublishHttpRequest) => Promise<PublishHttpResponse>;

export class PublishHttpError extends Error {
  readonly network: boolean;
  readonly retryable: boolean;

  constructor(message: string, opts: { network?: boolean; retryable?: boolean } = {}) {
    super(message);
    this.name = 'PublishHttpError';
    this.network = opts.network === true;
    this.retryable = opts.retryable !== false;
  }
}

export const defaultPublishHttp: PublishHttp = async (request) => {
  const timeoutMs = request.timeoutMs ?? 30_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchOutbound(
      request.url,
      {
        method: request.method,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'YanZhi-Publish/1.0',
          ...(request.headers || {}),
        },
        body: request.body ?? undefined,
        redirect: 'error',
        signal: controller.signal,
      },
      { label: '平台发布接口' },
    );
    const text = await res.text();
    if (text.length > 4 * 1024 * 1024) {
      throw new PublishHttpError('平台发布接口响应超过 4MB 限制', { retryable: false });
    }
    let json: Record<string, unknown> | undefined;
    if (text.trim()) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          json = parsed as Record<string, unknown>;
        }
      } catch {
        // 非 JSON 响应保留原文，由适配器明确报错。
      }
    }
    return { status: res.status, text, json };
  } catch (error: any) {
    if (error instanceof PublishHttpError) throw error;
    const timeout = error?.name === 'AbortError';
    throw new PublishHttpError(
      timeout ? `平台发布接口超时（${Math.round(timeoutMs / 1000)}s）` : `平台发布接口网络错误：${error?.message || error}`,
      { network: true, retryable: true },
    );
  } finally {
    clearTimeout(timer);
  }
};
