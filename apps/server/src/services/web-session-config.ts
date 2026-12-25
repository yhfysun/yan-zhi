import type { Message, WebSessionConfig, WebSessionPreset, WebSessionSelectors } from '@yan-zhi/shared';
import {
  DEFAULT_WEB_SESSION_SELECTORS,
  TIANCAI_WEB_SESSION_SELECTORS,
  assertHttpsWebSessionUrl,
  findWebSessionTemplate,
  normalizeWebSessionSelectors,
} from '@yan-zhi/shared';

export interface WebSessionConfigInput {
  preset?: unknown;
  siteUrl?: unknown;
  loginUrl?: unknown;
  chatUrl?: unknown;
  selectors?: Partial<WebSessionSelectors> | null;
  responseTimeoutMs?: unknown;
  quota?: {
    dailyLimit?: unknown;
    hourlyLimit?: unknown;
  } | null;
}

const DEFAULT_GENERIC_SELECTORS: WebSessionSelectors = { ...DEFAULT_WEB_SESSION_SELECTORS };
const HOSTED_TIANCAI_URLS = {
  siteUrl: 'https://vip.tiancaiai.cn',
  loginUrl: 'https://vip.tiancaiai.cn/login',
  chatUrl: 'https://vip.tiancaiai.cn',
} as const;

/**
 * 云端网页会话只放行经过验证、地址和选择器都与内置模板一致的「天材 AI」。
 * 通用网页会话可指向任意站点，仍只能在绑定本机执行，不能借云端 Chromium 当任意代理。
 */
export function isHostedVerifiedTiancaiConfig(
  config: WebSessionConfig | null | undefined,
): boolean {
  if (!config || config.preset !== 'tiancai') return false;
  if (
    config.siteUrl.replace(/\/+$/, '') !== HOSTED_TIANCAI_URLS.siteUrl
    || config.loginUrl.replace(/\/+$/, '') !== HOSTED_TIANCAI_URLS.loginUrl
    || config.chatUrl.replace(/\/+$/, '') !== HOSTED_TIANCAI_URLS.chatUrl
  ) {
    return false;
  }
  return (Object.keys(TIANCAI_WEB_SESSION_SELECTORS) as Array<keyof WebSessionSelectors>)
    .every((key) => config.selectors[key] === TIANCAI_WEB_SESSION_SELECTORS[key]);
}

export function normalizeWebSessionConfig(input: WebSessionConfigInput): WebSessionConfig {
  const requested = String(input.preset || 'generic') as WebSessionPreset;
  const template = findWebSessionTemplate(requested);
  const preset: WebSessionPreset = template?.preset || 'generic';
  const presetDefaults = template
    ? {
        siteUrl: template.siteUrl,
        loginUrl: template.loginUrl,
        chatUrl: template.chatUrl,
        selectors: template.selectors,
        responseTimeoutMs: template.responseTimeoutMs,
        quota: template.quota,
      }
    : {
        siteUrl: '',
        loginUrl: '',
        chatUrl: '',
        selectors: DEFAULT_GENERIC_SELECTORS,
        responseTimeoutMs: 180_000,
        quota: { dailyLimit: 20, hourlyLimit: 5 },
      };
  const siteUrl = assertHttpsWebSessionUrl(input.siteUrl || presetDefaults.siteUrl, '站点地址');
  const loginUrl = assertHttpsWebSessionUrl(input.loginUrl || presetDefaults.loginUrl, '登录地址');
  const chatUrl = assertHttpsWebSessionUrl(input.chatUrl || presetDefaults.chatUrl || siteUrl, '聊天地址');
  const responseTimeoutMs = Math.min(
    600_000,
    Math.max(15_000, Number(input.responseTimeoutMs) || presetDefaults.responseTimeoutMs),
  );
  const dailyLimit = Math.min(500, Math.max(1, Number(input.quota?.dailyLimit) || presetDefaults.quota.dailyLimit));
  const hourlyLimit = Math.min(
    dailyLimit,
    Math.max(1, Number(input.quota?.hourlyLimit) || presetDefaults.quota.hourlyLimit),
  );
  return {
    version: 1,
    preset,
    siteUrl,
    loginUrl,
    chatUrl,
    selectors: normalizeWebSessionSelectors(input.selectors, presetDefaults.selectors),
    responseTimeoutMs,
    quota: { dailyLimit, hourlyLimit },
  };
}

export function parseStoredWebSessionConfig(headersJson: unknown): WebSessionConfig | null {
  try {
    const headers = typeof headersJson === 'string' ? JSON.parse(headersJson) : headersJson;
    const raw = headers && typeof headers === 'object'
      ? (headers as Record<string, unknown>).webSession
      : null;
    if (!raw || typeof raw !== 'object') return null;
    return normalizeWebSessionConfig(raw as WebSessionConfigInput);
  } catch {
    return null;
  }
}

/** 读取网页会话平台绑定的账号凭证 ID；兼容旧版单账号字段。 */
export function storedWebSessionCredentialIds(headersJson: unknown): string[] {
  try {
    const headers = typeof headersJson === 'string' ? JSON.parse(headersJson) : headersJson;
    if (!headers || typeof headers !== 'object') return [];
    const source = headers as Record<string, unknown>;
    const ids = Array.isArray(source.webSessionCredentialIds)
      ? source.webSessionCredentialIds
        .map((item) => String(item || '').trim())
        .filter(Boolean)
      : [];
    const legacy = String(source.webSessionCredentialId || '').trim();
    if (legacy) ids.push(legacy);
    return [...new Set(ids)];
  } catch {
    return [];
  }
}

export function messageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part: any) => {
      if (part?.type === 'text') return String(part.text || '');
      if (part?.type === 'image_url' || part?.type === 'image') return '[图片附件未发送：网页会话模型不支持图片输入]';
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * 网页会话每次开启一个新对话，因此把应用侧历史压成一个自包含提示词。
 * system 固定在顶部；历史过长时优先保留最近内容，避免把上下文窗口一次性打满。
 */
export function buildWebSessionPrompt(messages: Message[], maxChars = 120_000): string {
  const system: string[] = [];
  const turns: string[] = [];
  for (const message of messages || []) {
    const text = messageText(message.content).trim();
    if (!text) continue;
    if (message.role === 'system') {
      system.push(text);
      continue;
    }
    const role = message.role === 'assistant'
      ? '助手'
      : message.role === 'tool'
        ? '工具结果'
        : '用户';
    turns.push(`【${role}】\n${text}`);
  }
  const headerParts: string[] = [];
  if (system.length) headerParts.push(`【系统要求】\n${system.join('\n\n')}`);
  headerParts.push('【对话记录】');
  const header = `${headerParts.join('\n\n')}\n`;
  const body = turns.join('\n\n');
  const full = `${header}${body}`;
  if (full.length <= maxChars) return full;
  const marker = '\n[较早内容已省略]\n';
  const tailBudget = Math.max(0, maxChars - header.length - marker.length);
  return `${header}${marker}${body.slice(-tailBudget)}`.slice(0, maxChars);
}
