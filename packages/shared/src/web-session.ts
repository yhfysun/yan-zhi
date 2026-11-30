/**
 * 网页会话模型配置。
 *
 * 这类平台没有稳定的公开 API Key：登录态、短期防重放令牌和流式响应都依附在真实
 * 浏览器页面里。服务端用独立持久化浏览器配置目录保留 Cookie，每次调用通过页面
 * DOM 提交问题并读回回答；账号密码不进入本配置，单独加密保存。
 */

export type WebSessionPreset = 'generic' | 'tiancai';

export interface WebSessionSelectors {
  username: string;
  password: string;
  submit: string;
  input: string;
  send: string;
  assistant: string;
  stop: string;
  consent: string;
  newChat: string;
  enterApp: string;
}

export interface WebSessionConfig {
  version: 1;
  preset: WebSessionPreset;
  siteUrl: string;
  loginUrl: string;
  chatUrl: string;
  selectors: WebSessionSelectors;
  /** 单次发送后等待回答的最长时间（毫秒）。 */
  responseTimeoutMs: number;
}

export const DEFAULT_WEB_SESSION_SELECTORS: WebSessionSelectors = {
  username: 'input[name="username"], input[type="email"]',
  password: 'input[type="password"]',
  submit: 'button[type="submit"]',
  input: 'textarea[name="prompt-textarea"], textarea, [contenteditable="true"]',
  send: 'button[data-testid="send-button"], button[aria-label*="发送"], button[type="submit"]',
  assistant: '[data-message-author-role="assistant"]',
  stop: 'button[data-testid="stop-button"]',
  consent: '',
  newChat: '',
  enterApp: '',
};

export const TIANCAI_WEB_SESSION_SELECTORS: WebSessionSelectors = {
  username: 'input[name="username"]',
  password: 'input[name="password"]',
  submit: 'button[type="submit"]',
  input: 'textarea[name="prompt-textarea"], #prompt-textarea[contenteditable="true"]',
  send: '#composer-submit-button',
  assistant: '[data-message-author-role="assistant"]',
  stop: 'button[data-testid="stop-button"]',
  consent: '#confirmMirrorNotice',
  newChat: 'button:has-text("创建新聊天")',
  enterApp: 'button:has-text("立即使用")',
};

export const TIANCAI_WEB_SESSION_DEFAULTS = {
  siteUrl: 'https://vip.tiancaiai.cn',
  loginUrl: 'https://vip.tiancaiai.cn/login',
  chatUrl: 'https://vip.tiancaiai.cn/',
  selectors: TIANCAI_WEB_SESSION_SELECTORS,
  responseTimeoutMs: 180_000,
} as const;

export function isWebSessionProtocol(protocol: unknown): boolean {
  return String(protocol ?? '').trim() === 'web-session';
}

export function assertHttpsWebSessionUrl(value: unknown, label: string): string {
  const raw = String(value ?? '').trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label}不是有效的 URL`);
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1';
  if (url.protocol !== 'https:' && !loopback) {
    throw new Error(`${label}必须使用 HTTPS（本机调试地址除外）`);
  }
  if (url.username || url.password) {
    throw new Error(`${label}不能包含用户名或密码`);
  }
  return url.toString().replace(/\/$/, '');
}

export function normalizeWebSessionSelectors(
  raw: Partial<WebSessionSelectors> | null | undefined,
  fallback: WebSessionSelectors = DEFAULT_WEB_SESSION_SELECTORS,
): WebSessionSelectors {
  const source = raw && typeof raw === 'object' ? raw : {};
  const pick = (key: keyof WebSessionSelectors): string => {
    const value = (source as Record<string, unknown>)[key];
    return typeof value === 'string' ? value.trim().slice(0, 500) : fallback[key];
  };
  return {
    username: pick('username'),
    password: pick('password'),
    submit: pick('submit'),
    input: pick('input'),
    send: pick('send'),
    assistant: pick('assistant'),
    stop: pick('stop'),
    consent: pick('consent'),
    newChat: pick('newChat'),
    enterApp: pick('enterApp'),
  };
}
