/**
 * 网页会话模型配置。
 *
 * 这类平台没有稳定的公开 API Key：登录态、短期防重放令牌和流式响应都依附在真实
 * 浏览器页面里。服务端用独立持久化浏览器配置目录保留 Cookie，每次调用通过页面
 * DOM 提交问题并读回回答；账号密码不进入本配置，单独加密保存。
 */

export type WebSessionPreset =
  | 'generic'
  | 'tiancai'
  | 'afs'
  | 'doubao'
  | 'qwen'
  | 'deepseek'
  | 'workbuddy'
  | 'chatgpt'
  | 'claude'
  | 'gemini';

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

export const AFS_WEB_SESSION_SELECTORS: WebSessionSelectors = {
  ...DEFAULT_WEB_SESSION_SELECTORS,
};

export const DOUBAO_WEB_SESSION_SELECTORS: WebSessionSelectors = {
  ...DEFAULT_WEB_SESSION_SELECTORS,
  input: 'textarea, [contenteditable="true"]',
  send: 'button[aria-label*="发送"], button[aria-label*="Send"], button[type="submit"]',
  assistant: '[data-testid="message_text_content"], [data-testid="MessageContent"], [data-message-author-role="assistant"], .markdown-body',
  stop: 'button[aria-label*="停止"], button[aria-label*="Stop"], button[data-testid="stop_button"]',
};

export const QWEN_WEB_SESSION_SELECTORS: WebSessionSelectors = {
  ...DEFAULT_WEB_SESSION_SELECTORS,
  input: 'textarea, [contenteditable="true"]',
  send: 'button[aria-label*="发送"], button[aria-label*="Send"], button[type="submit"]',
  assistant: '[data-message-author-role="assistant"], .markdown-body, [class*="answer-content"]',
  stop: 'button[aria-label*="停止"], button[aria-label*="Stop"]',
};

export const DEEPSEEK_WEB_SESSION_SELECTORS: WebSessionSelectors = {
  ...DEFAULT_WEB_SESSION_SELECTORS,
  input: 'textarea, [contenteditable="true"]',
  send: 'button[aria-label*="发送"], button[aria-label*="Send"], button[type="submit"]',
  assistant: '.ds-markdown, [data-message-author-role="assistant"], [class*="markdown"]',
  stop: 'button[aria-label*="停止"], button[aria-label*="Stop"]',
};

export const CHATGPT_WEB_SESSION_SELECTORS: WebSessionSelectors = {
  ...DEFAULT_WEB_SESSION_SELECTORS,
  send: 'button[data-testid="send-button"], button[aria-label*="发送"], button[aria-label*="Send"]',
  stop: 'button[data-testid="stop-button"], button[aria-label*="停止"], button[aria-label*="Stop"]',
  newChat: 'a[data-testid="create-new-chat-button"], a[href="/"]',
};

export const CLAUDE_WEB_SESSION_SELECTORS: WebSessionSelectors = {
  username: 'input[name="email"], input[type="email"], input[name="username"]',
  password: 'input[type="password"]',
  submit: 'button[type="submit"]',
  input: 'div[contenteditable="true"].ProseMirror, [contenteditable="true"], textarea',
  send: 'button[aria-label*="Send"], button[aria-label*="发送"]',
  assistant: '[data-testid="assistant-message"], .font-claude-message',
  stop: 'button[aria-label*="Stop"], button[aria-label*="停止"]',
  consent: '',
  newChat: 'a[href="/new"], button[aria-label*="New chat"]',
  enterApp: '',
  modelTrigger: 'button[data-testid="model-selector-dropdown"], button[aria-haspopup="menu"]',
};

export const GEMINI_WEB_SESSION_SELECTORS: WebSessionSelectors = {
  username: 'input[type="email"]',
  password: 'input[type="password"]',
  submit: 'button[type="submit"]',
  input: 'rich-textarea [contenteditable="true"], [contenteditable="true"], textarea',
  send: 'button[aria-label*="Send"], button[aria-label*="发送"]',
  assistant: 'message-content, model-response, [data-message-author-role="assistant"]',
  stop: 'button[aria-label*="Stop"], button[aria-label*="停止"]',
  consent: 'button:has-text("我同意"), button:has-text("I agree")',
  newChat: 'button[aria-label*="New chat"], a[href*="/app"]',
  enterApp: '',
  modelTrigger: 'button[aria-label*="model"], button[data-test-id="model-selector"]',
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

function singleDefaultModel(
  id: string,
  label: string,
  description: string,
): WebSessionModelPreset[] {
  return [{
    id,
    label,
    type: 'llm',
    capabilities: ['reasoning'],
    description,
    default: true,
  }];
}

const WEB_SESSION_MODEL_CATALOG: Record<WebSessionPreset, WebSessionModelPreset[]> = {
  generic: singleDefaultModel('web-session', '网页默认模型', '通用网页会话默认模型'),
  tiancai: TIANCAI_WEB_SESSION_MODELS,
  afs: singleDefaultModel('afs-web-default', 'AFS 默认模型', '使用 AFS 页面当前选择的默认模型'),
  doubao: singleDefaultModel('doubao-web-default', '豆包默认模型', '使用豆包网页当前选择的默认模型'),
  qwen: singleDefaultModel('qwen-web-default', '千问默认模型', '使用千问网页当前选择的默认模型'),
  deepseek: singleDefaultModel('deepseek-web-default', 'DeepSeek 默认模型', '使用 DeepSeek 网页当前选择的默认模型'),
  workbuddy: singleDefaultModel('workbuddy-web-default', 'WorkBuddy 默认模型', '使用 WorkBuddy 网页当前选择的默认模型'),
  chatgpt: singleDefaultModel('chatgpt-web-default', 'ChatGPT 默认模型', '使用 ChatGPT 网页当前选择的默认模型'),
  claude: singleDefaultModel('claude-web-default', 'Claude 默认模型', '使用 Claude 网页当前选择的默认模型'),
  gemini: singleDefaultModel('gemini-web-default', 'Gemini 默认模型', '使用 Gemini 网页当前选择的默认模型'),
};

export const TIANCAI_WEB_SESSION_DEFAULTS = {
  siteUrl: 'https://vip.tiancaiai.cn',
  loginUrl: 'https://vip.tiancaiai.cn/login',
  chatUrl: 'https://vip.tiancaiai.cn/',
  selectors: TIANCAI_WEB_SESSION_SELECTORS,
  responseTimeoutMs: 300_000,
  quota: {
    dailyLimit: 30,
    hourlyLimit: 6,
  },
} as const;

export const AFS_WEB_SESSION_DEFAULTS = {
  siteUrl: '',
  loginUrl: '',
  chatUrl: '',
  selectors: AFS_WEB_SESSION_SELECTORS,
  responseTimeoutMs: 180_000,
  quota: { dailyLimit: 20, hourlyLimit: 5 },
} as const;

export const DOUBAO_WEB_SESSION_DEFAULTS = {
  siteUrl: 'https://www.doubao.com',
  loginUrl: 'https://www.doubao.com/chat/',
  chatUrl: 'https://www.doubao.com/chat/',
  selectors: DOUBAO_WEB_SESSION_SELECTORS,
  responseTimeoutMs: 180_000,
  quota: { dailyLimit: 20, hourlyLimit: 5 },
} as const;

export const QWEN_WEB_SESSION_DEFAULTS = {
  siteUrl: 'https://www.qianwen.com',
  loginUrl: 'https://www.qianwen.com/',
  chatUrl: 'https://www.qianwen.com/',
  selectors: QWEN_WEB_SESSION_SELECTORS,
  responseTimeoutMs: 180_000,
  quota: { dailyLimit: 20, hourlyLimit: 5 },
} as const;

export const DEEPSEEK_WEB_SESSION_DEFAULTS = {
  siteUrl: 'https://chat.deepseek.com',
  loginUrl: 'https://chat.deepseek.com/sign_in',
  chatUrl: 'https://chat.deepseek.com/',
  selectors: DEEPSEEK_WEB_SESSION_SELECTORS,
  responseTimeoutMs: 180_000,
  quota: { dailyLimit: 20, hourlyLimit: 5 },
} as const;

export const CHATGPT_WEB_SESSION_DEFAULTS = {
  siteUrl: 'https://chatgpt.com',
  loginUrl: 'https://chatgpt.com/auth/login',
  chatUrl: 'https://chatgpt.com/',
  selectors: CHATGPT_WEB_SESSION_SELECTORS,
  responseTimeoutMs: 240_000,
  quota: { dailyLimit: 20, hourlyLimit: 5 },
} as const;

export const CLAUDE_WEB_SESSION_DEFAULTS = {
  siteUrl: 'https://claude.ai',
  loginUrl: 'https://claude.ai/login',
  chatUrl: 'https://claude.ai/new',
  selectors: CLAUDE_WEB_SESSION_SELECTORS,
  responseTimeoutMs: 240_000,
  quota: { dailyLimit: 20, hourlyLimit: 5 },
} as const;

export const GEMINI_WEB_SESSION_DEFAULTS = {
  siteUrl: 'https://gemini.google.com',
  loginUrl: 'https://gemini.google.com/app',
  chatUrl: 'https://gemini.google.com/app',
  selectors: GEMINI_WEB_SESSION_SELECTORS,
  responseTimeoutMs: 240_000,
  quota: { dailyLimit: 20, hourlyLimit: 5 },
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
    preset: 'afs',
    name: 'AFS 网页版',
    ...AFS_WEB_SESSION_DEFAULTS,
    selectors: { ...AFS_WEB_SESSION_SELECTORS },
    verified: false,
    note: '请填写 AFS 的实际站点、登录和聊天地址；首次接入需按页面校准选择器',
  },
  {
    preset: 'doubao',
    name: '豆包网页版',
    ...DOUBAO_WEB_SESSION_DEFAULTS,
    selectors: { ...DOUBAO_WEB_SESSION_SELECTORS },
    verified: false,
    note: '模板：登录方式可能为手机号/扫码；需按当前页面校准选择器后才能量产使用',
  },
  {
    preset: 'qwen',
    name: '千问网页版',
    ...QWEN_WEB_SESSION_DEFAULTS,
    selectors: { ...QWEN_WEB_SESSION_SELECTORS },
    verified: false,
    note: '模板：登录方式可能为手机号/扫码；需按当前页面校准选择器后才能量产使用',
  },
  {
    preset: 'deepseek',
    name: 'DeepSeek 网页版',
    ...DEEPSEEK_WEB_SESSION_DEFAULTS,
    selectors: { ...DEEPSEEK_WEB_SESSION_SELECTORS },
    verified: false,
    note: '模板：支持账号密码登录时可直接尝试；登录风控与选择器需按实际页面校准',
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
  {
    preset: 'chatgpt',
    name: 'ChatGPT 网页版',
    ...CHATGPT_WEB_SESSION_DEFAULTS,
    selectors: { ...CHATGPT_WEB_SESSION_SELECTORS },
    verified: false,
    note: '模板：主要使用邮箱/第三方登录，纯账号密码自动登录通常不可用；可先用持久浏览器会话',
  },
  {
    preset: 'claude',
    name: 'Claude 网页版',
    ...CLAUDE_WEB_SESSION_DEFAULTS,
    selectors: { ...CLAUDE_WEB_SESSION_SELECTORS },
    verified: false,
    note: '模板：登录可能含邮箱验证码或第三方登录；需按当前页面校准选择器',
  },
  {
    preset: 'gemini',
    name: 'Gemini 网页版',
    ...GEMINI_WEB_SESSION_DEFAULTS,
    selectors: { ...GEMINI_WEB_SESSION_SELECTORS },
    verified: false,
    note: '模板：Google 登录通常需分步验证；需先完成持久会话并按当前页面校准选择器',
  },
];

const WEB_SESSION_PROVIDER_PRESET_KEYS: Partial<Record<WebSessionPreset, string>> = {
  tiancai: 'tiancai-web',
  afs: 'afs-web',
  doubao: 'doubao-web',
  qwen: 'qwen-web',
  deepseek: 'deepseek-web',
  chatgpt: 'chatgpt-web',
  claude: 'claude-web',
  gemini: 'gemini-web',
};

export function isWebSessionProtocol(protocol: unknown): boolean {
  return String(protocol ?? '').trim() === 'web-session';
}

export function findTiancaiWebSessionModel(id: string): WebSessionModelPreset | undefined {
  return findWebSessionModel('tiancai', id);
}

export function webSessionModelsForPreset(preset: unknown): WebSessionModelPreset[] {
  const key = String(preset ?? '').trim() as WebSessionPreset;
  return WEB_SESSION_MODEL_CATALOG[key] || WEB_SESSION_MODEL_CATALOG.generic;
}

export function findWebSessionModel(
  preset: unknown,
  id: string,
): WebSessionModelPreset | undefined {
  return webSessionModelsForPreset(preset).find((model) => model.id === id);
}

export function providerPresetKeyForWebSession(preset: unknown): string | null {
  const key = String(preset ?? '').trim() as WebSessionPreset;
  return WEB_SESSION_PROVIDER_PRESET_KEYS[key] || null;
}

export function webSessionPresetFromProviderPresetKey(key: unknown): WebSessionPreset | null {
  const normalized = String(key ?? '').trim();
  const match = Object.entries(WEB_SESSION_PROVIDER_PRESET_KEYS)
    .find(([, providerKey]) => providerKey === normalized);
  return (match?.[0] as WebSessionPreset | undefined) || null;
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
