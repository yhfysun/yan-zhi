/**
 * 网页会话模型配置。
 *
 * 这类平台没有稳定的公开 API Key：登录态、短期防重放令牌和流式响应都依附在真实
 * 浏览器页面里。服务端用独立持久化浏览器配置目录保留 Cookie，每次调用通过页面
 * DOM 提交问题并读回回答；账号密码不进入本配置，单独加密保存。
 */

export type WebSessionPreset = 'generic' | 'tiancai' | 'doubao' | 'workbuddy' | 'qwen';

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
  modelTrigger: string;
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
  /**
   * 目标站点通常按问题计次。这里的额度在真正点击发送前原子扣减，
   * 平台下所有用户共享同一份额度。
   */
  quota: {
    dailyLimit: number;
    hourlyLimit: number;
  };
}

export interface WebSessionModelPreset {
  id: string;
  label: string;
  type: 'llm' | 'image' | 'video';
  group?: string;
  capabilities: string[];
  description?: string;
  default?: boolean;
}

export interface WebConnectorSelection {
  connectorId: string;
  connectorName: string;
  modelRowId: string;
  modelId: string;
  modelName: string;
  modelType: string;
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
  modelTrigger: '',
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
  newChat: 'a[data-testid="create-new-chat-button"], button:has-text("创建新聊天")',
  enterApp: 'button:has-text("立即使用")',
  modelTrigger: 'button.__composer-pill',
};

export const TIANCAI_WEB_SESSION_MODELS: WebSessionModelPreset[] = [
  { id: 'gpt-6.2-sol-wm', label: 'GPT-6.2 Sol', type: 'llm', capabilities: ['reasoning'], description: 'GPT-6.2 Sol 旗舰模型' },
  { id: 'gpt-6.2-instant-wm', label: 'GPT-6.2 Instant', type: 'llm', capabilities: ['reasoning'], description: 'GPT-6.2 Instant 快速回复' },
  { id: 'gpt-6.3-astra-wm', label: 'GPT-6.3 Astra', type: 'llm', group: '更多模型', capabilities: ['reasoning'], description: 'GPT-6.3 Astra 最新旗舰模型' },
  { id: 'gpt-6.2-astra-wm', label: 'GPT-6.2 Astra', type: 'llm', group: '更多模型', capabilities: ['reasoning'] },
  { id: 'gpt-6.1-terra-wm', label: 'GPT-6.1 Terra', type: 'llm', group: '更多模型', capabilities: ['reasoning'] },
  { id: 'gpt-6-luna-wm', label: 'GPT-6 Luna', type: 'llm', group: '更多模型', capabilities: ['reasoning'] },
  { id: 'gpt-6-thinking', label: 'GPT-6', type: 'llm', group: '更多模型', capabilities: ['reasoning'], description: 'GPT-6 思考模型' },
  { id: 'gpt-6-instant', label: 'GPT-6 Instant', type: 'llm', group: '更多模型', capabilities: ['reasoning'], description: 'GPT-6 快速回复' },
  { id: 'deep-research', label: 'Deep Research', type: 'llm', group: '更多模型', capabilities: ['reasoning'] },
  { id: 'gpt-6-pro', label: 'GPT-6 Pro', type: 'llm', group: '更多模型', capabilities: ['reasoning'] },
  { id: 'gpt-5-6-pro', label: 'GPT-5.6 Pro', type: 'llm', group: '更多模型', capabilities: ['reasoning'] },
  { id: 'gpt-5-codex-high', label: 'gpt-5-codex-high', type: 'llm', group: 'GPT 经典模型', capabilities: ['reasoning'] },
  { id: 'gpt-5-3-codex', label: 'gpt-5-3-codex', type: 'llm', group: 'GPT 经典模型', capabilities: ['reasoning'] },
  { id: 'gpt-5-api', label: 'gpt-5-api', type: 'llm', group: 'GPT 经典模型', capabilities: ['reasoning'] },
  { id: 'gpt-5-thinking-api', label: 'gpt-5-thinking-api', type: 'llm', group: 'GPT 经典模型', capabilities: ['reasoning'] },
  { id: 'grok-4-2', label: 'grok-4-2', type: 'llm', group: '国外高级模型', capabilities: ['reasoning'] },
  { id: 'grok-4-5', label: 'grok-4-5', type: 'llm', group: '国外高级模型', capabilities: ['reasoning'] },
  { id: 'gemini-3-8-flash-plus', label: 'gemini-3-8-flash-plus', type: 'llm', group: '国外高级模型', capabilities: ['reasoning'] },
  { id: 'gemini-3-1-pro-plus', label: 'gemini-3-1-pro-plus', type: 'llm', group: '国外高级模型', capabilities: ['reasoning'] },
  { id: 'gemini-4-hydrogen-plus', label: 'gemini-4-hydrogen-plus', type: 'llm', group: '国外高级模型', capabilities: ['reasoning'] },
  { id: 'gemini-4-carbon-plus', label: 'gemini-4-carbon-plus', type: 'llm', group: '国外高级模型', capabilities: ['reasoning'] },
  { id: 'gemini-4-neon-plus', label: 'gemini-4-neon-plus', type: 'llm', group: '国外高级模型', capabilities: ['reasoning'] },
  { id: 'claude-5-5', label: 'claude-5-5', type: 'llm', group: '国外高级模型', capabilities: ['reasoning'] },
  { id: 'claude-5-5-plus', label: 'claude-5-5-plus', type: 'llm', group: '国外高级模型', capabilities: ['reasoning'] },
  { id: 'claude-opus-5-5-plus', label: 'claude-opus-5-5-plus', type: 'llm', group: '国外高级模型', capabilities: ['reasoning'] },
  { id: 'qwen-3-5-plus', label: 'qwen-3-5-plus', type: 'llm', group: '国内高级模型', capabilities: ['reasoning'] },
  { id: 'kimi-k2-6-plus', label: 'kimi-k2-6-plus', type: 'llm', group: '国内高级模型', capabilities: ['reasoning'] },
  { id: 'glm-5-1-plus', label: 'glm-5-1-plus', type: 'llm', group: '国内高级模型', capabilities: ['reasoning'] },
  { id: 'deepseek-v4-flash', label: 'deepseek-v4-flash', type: 'llm', group: '国内高级模型', capabilities: ['reasoning'] },
  { id: 'deepseek-v4-pro', label: 'deepseek-v4-pro', type: 'llm', group: '国内高级模型', capabilities: ['reasoning'] },
  { id: 'deepseek-v3', label: 'deepseek-v3', type: 'llm', group: '免费模型', capabilities: ['reasoning'] },
  { id: 'gpt-4-1-nano', label: 'gpt-4-1-nano', type: 'llm', group: '免费模型', capabilities: ['reasoning'] },
  { id: 'gpt-4o-mini', label: 'gpt-4o-mini', type: 'llm', group: '免费模型', capabilities: ['reasoning'] },
  { id: 'gemini-1-5-pro', label: 'gemini-1-5-pro', type: 'llm', group: '免费模型', capabilities: ['reasoning'] },
  { id: 'gpt-oss-20b', label: 'gpt-oss-20b', type: 'llm', group: '免费模型', capabilities: ['reasoning'] },
  { id: 'gpt-5-mini', label: 'gpt-5-mini', type: 'llm', group: '免费模型', capabilities: ['reasoning'], description: '免费快速问答模型', default: true },
  { id: 'xitongjiagou-huatu-plus', label: 'xitongjiagou-huatu-plus', type: 'llm', group: '智能体', capabilities: ['reasoning'] },
  { id: 'siweidaotu-ai', label: 'siweidaotu-ai', type: 'llm', group: '智能体', capabilities: ['reasoning'] },
  { id: 'liuchengtu-ai', label: 'liuchengtu-ai', type: 'llm', group: '智能体', capabilities: ['reasoning'] },
  { id: 'plantuml-ai', label: 'plantuml-ai', type: 'llm', group: '智能体', capabilities: ['reasoning'] },
  {
    id: 'nano-banana',
    label: 'nano-banana',
    type: 'image',
    group: '专业画图大模型',
    capabilities: ['image', 'text-to-image', 'image-to-image'],
    description: 'Nano Banana 2 绘图模型，支持文生图与参考图生图',
  },
  {
    id: 'nano-banana-pro',
    label: 'nano-banana-pro',
    type: 'image',
    group: '专业画图大模型',
    capabilities: ['image', 'text-to-image', 'image-to-image'],
    description: 'Nano Banana Pro 绘图模型，支持文生图与参考图生图',
  },
];

/** 天材 GPT 对话模型也可作为图像生成后备通道，继承 Nano Banana 限流时的降级路径。 */
export const TIANCAI_GPT_IMAGE_MODEL_IDS = ['gpt-6.2-sol-wm', 'gpt-5-6-pro'] as const;

export function isTiancaiGptImageModel(id: string): boolean {
  return (TIANCAI_GPT_IMAGE_MODEL_IDS as readonly string[]).includes(String(id || '').trim());
}

export const TIANCAI_WEB_SESSION_DEFAULTS = {
  siteUrl: 'https://vip.tiancaiai.cn',
  loginUrl: 'https://vip.tiancaiai.cn/login',
  chatUrl: 'https://vip.tiancaiai.cn/',
  selectors: TIANCAI_WEB_SESSION_SELECTORS,
  responseTimeoutMs: 180_000,
  quota: {
    dailyLimit: 30,
    hourlyLimit: 6,
  },
} as const;

export interface WebSessionProviderTemplate {
  preset: WebSessionPreset;
  name: string;
  siteUrl: string;
  loginUrl: string;
  chatUrl: string;
  selectors: WebSessionSelectors;
  responseTimeoutMs: number;
  quota: { dailyLimit: number; hourlyLimit: number };
  verified: boolean;
  note: string;
}

export const WEB_SESSION_PROVIDER_TEMPLATES: WebSessionProviderTemplate[] = [
  {
    preset: 'tiancai',
    name: '天材 AI 网页版',
    ...TIANCAI_WEB_SESSION_DEFAULTS,
    selectors: { ...TIANCAI_WEB_SESSION_SELECTORS },
    verified: true,
    note: '已验证：账号登录、模型切换、nano-banana 生图',
  },
  {
    preset: 'doubao',
    name: '豆包网页版',
    siteUrl: 'https://www.doubao.com',
    loginUrl: 'https://www.doubao.com/chat/',
    chatUrl: 'https://www.doubao.com/chat/',
    selectors: { ...DEFAULT_WEB_SESSION_SELECTORS },
    responseTimeoutMs: 180_000,
    quota: { dailyLimit: 20, hourlyLimit: 5 },
    verified: false,
    note: '模板：登录方式可能为手机号/扫码；创建后需按实际页面校准选择器',
  },
  {
    preset: 'qwen',
    name: '千问网页版',
    siteUrl: 'https://www.qianwen.com',
    loginUrl: 'https://www.qianwen.com/',
    chatUrl: 'https://www.qianwen.com/',
    selectors: { ...DEFAULT_WEB_SESSION_SELECTORS },
    responseTimeoutMs: 180_000,
    quota: { dailyLimit: 20, hourlyLimit: 5 },
    verified: false,
    note: '模板：登录方式可能为手机号/扫码；创建后需按实际页面校准选择器',
  },
  {
    preset: 'workbuddy',
    name: 'WorkBuddy 网页版',
    siteUrl: 'https://www.workbuddy.ai',
    loginUrl: 'https://www.workbuddy.ai/',
    chatUrl: 'https://www.workbuddy.ai/',
    selectors: { ...DEFAULT_WEB_SESSION_SELECTORS },
    responseTimeoutMs: 240_000,
    quota: { dailyLimit: 20, hourlyLimit: 5 },
    verified: false,
    note: '模板：支持账号或第三方登录时可直接使用；需按实际页面校准选择器',
  },
];

export function isWebSessionProtocol(protocol: unknown): boolean {
  return String(protocol ?? '').trim() === 'web-session';
}

export function findTiancaiWebSessionModel(id: string): WebSessionModelPreset | undefined {
  return TIANCAI_WEB_SESSION_MODELS.find((model) => model.id === id);
}

export function findWebSessionTemplate(preset: unknown): WebSessionProviderTemplate | undefined {
  const key = String(preset ?? '').trim();
  return WEB_SESSION_PROVIDER_TEMPLATES.find((template) => template.preset === key);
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
    modelTrigger: pick('modelTrigger'),
  };
}
