import type { Message, WebSessionConfig, WebSessionPreset, WebSessionSelectors } from '@yan-zhi/shared';
import {
  DEFAULT_WEB_SESSION_SELECTORS,
  TIANCAI_WEB_SESSION_DEFAULTS,
  TIANCAI_WEB_SESSION_SELECTORS,
  assertHttpsWebSessionUrl,
  normalizeWebSessionSelectors,
} from '@yan-zhi/shared';

export interface WebSessionConfigInput {
  preset?: unknown;
  siteUrl?: unknown;
  loginUrl?: unknown;
  chatUrl?: unknown;
  selectors?: Partial<WebSessionSelectors> | null;
  responseTimeoutMs?: unknown;
}

const DEFAULT_GENERIC_SELECTORS: WebSessionSelectors = { ...DEFAULT_WEB_SESSION_SELECTORS };

export function normalizeWebSessionConfig(input: WebSessionConfigInput): WebSessionConfig {
  const preset: WebSessionPreset = String(input.preset || 'generic') === 'tiancai' ? 'tiancai' : 'generic';
  const presetDefaults = preset === 'tiancai'
    ? {
        siteUrl: TIANCAI_WEB_SESSION_DEFAULTS.siteUrl,
        loginUrl: TIANCAI_WEB_SESSION_DEFAULTS.loginUrl,
        chatUrl: TIANCAI_WEB_SESSION_DEFAULTS.chatUrl,
        selectors: TIANCAI_WEB_SESSION_SELECTORS,
        responseTimeoutMs: 180_000,
      }
    : {
        siteUrl: '',
        loginUrl: '',
        chatUrl: '',
        selectors: DEFAULT_GENERIC_SELECTORS,
        responseTimeoutMs: 180_000,
      };
  const siteUrl = assertHttpsWebSessionUrl(input.siteUrl || presetDefaults.siteUrl, '站点地址');
  const loginUrl = assertHttpsWebSessionUrl(input.loginUrl || presetDefaults.loginUrl, '登录地址');
  const chatUrl = assertHttpsWebSessionUrl(input.chatUrl || presetDefaults.chatUrl || siteUrl, '聊天地址');
  const responseTimeoutMs = Math.min(
    600_000,
    Math.max(15_000, Number(input.responseTimeoutMs) || presetDefaults.responseTimeoutMs),
  );
  return {
    version: 1,
    preset,
    siteUrl,
    loginUrl,
    chatUrl,
    selectors: normalizeWebSessionSelectors(input.selectors, presetDefaults.selectors),
    responseTimeoutMs,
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
  const header = [
    '这是言智应用通过网页会话发来的请求。请直接完成下面的对话任务；不要复述本段说明。',
    system.length ? `\n【系统要求】\n${system.join('\n\n')}` : '',
    '\n【对话记录】',
  ].join('');
  const body = turns.join('\n\n');
  const full = `${header}\n${body}`;
  if (full.length <= maxChars) return full;
  const marker = '\n[较早内容已省略]\n';
  const tailBudget = Math.max(0, maxChars - header.length - marker.length);
  return `${header}${marker}${body.slice(-tailBudget)}`.slice(0, maxChars);
}
