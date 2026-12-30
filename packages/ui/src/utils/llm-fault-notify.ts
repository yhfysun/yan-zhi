/**
 * 模型平台级故障 → 桌面系统通知（去重节流）。
 *
 * 范围固定四类：404（URL 不可用）/ 5xx（上游异常）/ 429（限频）/ 额度耗尽。
 * 400 参数错误、401 Key 无效、网络断开等不在此列，避免把普通调用错误当成平台故障刷屏。
 * 通知正文只给可行动的短提示，不堆上游 HTML / 日志原文。
 */
export type LlmFaultKind = 'platform_unavailable' | 'upstream_5xx' | 'rate_limited' | 'quota_exhausted';

export interface LlmFaultNotice {
  kind: LlmFaultKind;
  signature: string;
  title: string;
  body: string;
}

export const LLM_FAULT_NOTIFY_WINDOW_MS = 60_000;

const FAULT_COPY: Record<LlmFaultKind, { title: string; hint: string }> = {
  platform_unavailable: {
    title: '模型平台故障 · 地址不可用',
    hint: '请检查平台 API URL，或切换至其他模型继续使用',
  },
  upstream_5xx: {
    title: '模型平台故障 · 上游异常',
    hint: '上游服务暂时不可用，请稍后重试或切换至其他模型',
  },
  rate_limited: {
    title: '模型平台故障 · 触发限频',
    hint: '请稍后重试或切换至其他模型',
  },
  quota_exhausted: {
    title: '模型平台故障 · 额度不足',
    hint: '请更换平台/模型，或检查账号额度',
  },
};

export function classifyLlmFault(reason: string, platformName = ''): LlmFaultNotice | null {
  const text = String(reason || '');
  const status = /LLM 请求失败:\s*(\d{3})/.exec(text)?.[1] || '';
  let kind: LlmFaultKind | null = null;
  if (status === '404') kind = 'platform_unavailable';
  else if (/^5\d\d$/.test(status)) kind = 'upstream_5xx';
  else if (status === '429' || /使用频率限制|rate.?limit|too many requests/i.test(text)) kind = 'rate_limited';
  else if (status === '403' || /额度|配额|insufficient_user_quota|insufficient_quota|余额不足|欠费/i.test(text)) {
    kind = 'quota_exhausted';
  }
  if (!kind) return null;

  const copy = FAULT_COPY[kind];
  const urlMatch = /当前请求:\s*([^\s）)]+)/.exec(text);
  const scope = platformName || urlMatch?.[1] || status || kind;
  return {
    kind,
    signature: `${kind}:${scope}`,
    title: copy.title,
    body: `${platformName ? `${platformName} · ` : ''}${copy.hint}`,
  };
}

const lastNotified = new Map<string, number>();

export function shouldNotifyLlmFault(notice: LlmFaultNotice, now = Date.now()): boolean {
  const last = lastNotified.get(notice.signature);
  if (last !== undefined && now - last < LLM_FAULT_NOTIFY_WINDOW_MS) return false;
  lastNotified.set(notice.signature, now);
  return true;
}

export function resetLlmFaultNotifyThrottle(): void {
  lastNotified.clear();
}

export type LlmFaultSender = (title: string, body: string) => void | Promise<unknown>;

function defaultSender(title: string, body: string): void | Promise<unknown> {
  const api = (window as any).electronAPI;
  if (api?.rcNotify) return api.rcNotify(title, body);
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    new Notification(title, { body });
    return;
  }
}

export async function notifyLlmFault(
  reason: string,
  platformName = '',
  sender?: LlmFaultSender,
  now = Date.now(),
): Promise<boolean> {
  const notice = classifyLlmFault(reason, platformName);
  if (!notice || !shouldNotifyLlmFault(notice, now)) return false;
  try {
    await (sender || defaultSender)(notice.title, notice.body);
    return true;
  } catch {
    return false;
  }
}
