/**
 * 内置模型厂商目录（2026-10-17 方案 §2.3）—— **纯数据，前后端共用**。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ★ 设计判据：目录是「可添加清单」，**不是**「已有平台」。
 *   默认塞 16 个没有 Key 的平台 ⇒ 用户一进模型页就一片失效平台、模型下拉被污染。
 *   所以这里只提供"点一下 → 弹填 Key → 才建平台"的模板数据。
 *
 * ★ baseUrl 一律**不带版本段**（路径拼接收敛在 core 的 resolveUpstreamUrl：
 *   火山 /api/v3、智谱 /api/paas/v4、百炼 /compatible-mode/v1 都由 base 决定版本段，
 *   用户把 /v1 写进 base 也不会 404）。
 *
 * ★ defaultModelIds **仅作「建议添加」提示**，不做强绑定 —— 模型 ID 变动频繁，
 *   硬编码进库只会过期；真要拉模型走 /v1/models 实时拉取。
 *
 * ★ 协议切换联动（UI 侧）：同一厂商有多个兼容端点时，切协议只在该厂商
 *   `urlByProtocol` 里查默认值，且仅当用户没手改过 URL 时才改写。
 *
 * ★ AWS Bedrock **单列 P2/不做**（SigV4 签名，非 OpenAI 兼容，硬塞进来会变成假支持）。
 */

import type { Protocol } from './types/index.js';
import {
  CHATGPT_WEB_SESSION_DEFAULTS,
  CLAUDE_WEB_SESSION_DEFAULTS,
  DEEPSEEK_WEB_SESSION_DEFAULTS,
  DOUBAO_WEB_SESSION_DEFAULTS,
  GEMINI_WEB_SESSION_DEFAULTS,
  QWEN_WEB_SESSION_DEFAULTS,
  TIANCAI_WEB_SESSION_DEFAULTS,
  type WebSessionSelectors,
} from './web-session.js';

export interface ModelProviderPreset {
  /** 稳定键（落 platform.preset_key，便于「重置为默认」与统计） */
  key: string;
  /** 展示名 */
  name: string;
  /** 默认 baseUrl（不带版本段） */
  baseUrl: string;
  /** 首选协议 */
  protocol: Protocol;
  /** 同一厂商的其它兼容端点（协议切换时按此表改写 URL；缺省只此一个） */
  urlByProtocol?: Partial<Record<Protocol, string>>;
  /** 取 Key 的页面（填 Key 弹窗里给「去获取」链接） */
  keyUrl?: string;
  /** 品牌色（宫格卡片用） */
  brandColor: string;
  /** 图标文字（首字母/两字缩写；**不引入商标图片资产**） */
  iconText: string;
  /** 建议添加的模型 ID（仅提示，见文件头） */
  defaultModelIds?: string[];
  /** 备注（宫格卡片 tooltip / 详情页展示） */
  note?: string;
  /**
   * 官方免费额度标记（2026-12-31 多渠道接入方案 P0）。
   * ★ 只标「厂商官方免费 API」渠道（免费/赠送额度以官方页面为准）；
   *   订阅赠送、网页会话、第三方中转一律不标 —— 那类走 subscription / web-session 通道。
   */
  freeTier?: {
    note: string;
    verifiedAt: string;
    /** 每日额度刷新小时（0-23，服务器本地时区）；null/缺省 = 长期/滚动额度，不参与错峰调度 */
    resetHour?: number | null;
  };
  /** 网页会话平台的默认页面与选择器（protocol='web-session' 时使用） */
  webSessionDefaults?: {
    siteUrl: string;
    loginUrl: string;
    chatUrl: string;
    selectors: WebSessionSelectors;
    responseTimeoutMs: number;
    quota: { dailyLimit: number; hourlyLimit: number };
  };
}

export const MODEL_PROVIDER_PRESETS: ModelProviderPreset[] = [
  {
    key: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com',
    protocol: 'openai-responses',
    urlByProtocol: { openai: 'https://api.openai.com', 'openai-responses': 'https://api.openai.com' },
    keyUrl: 'https://platform.openai.com/api-keys',
    brandColor: '#111827',
    iconText: 'OA',
    note: '优先使用 Responses API，可切换 Chat Completions；模型以实时列表为准',
  },
  {
    key: 'anthropic',
    name: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com',
    protocol: 'anthropic',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    brandColor: '#D97757',
    iconText: 'Claude',
    note: 'Anthropic Messages 原生协议；支持工具调用与流式返回',
  },
  {
    key: 'xai',
    name: 'xAI',
    baseUrl: 'https://api.x.ai/v1',
    protocol: 'openai',
    keyUrl: 'https://console.x.ai/',
    brandColor: '#111827',
    iconText: 'xAI',
    note: 'OpenAI 兼容端点；模型以实时列表为准',
  },
  {
    key: 'mistral',
    name: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1',
    protocol: 'openai',
    keyUrl: 'https://console.mistral.ai/api-keys',
    brandColor: '#F97316',
    iconText: 'Mistral',
    note: 'OpenAI 兼容端点',
  },
  {
    key: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    protocol: 'openai',
    keyUrl: 'https://console.groq.com/keys',
    brandColor: '#F55036',
    iconText: 'Groq',
    note: 'OpenAI 兼容端点；强调低延迟推理',
  },
  {
    key: 'xfyun-maas',
    name: '讯飞星辰 MaaS',
    baseUrl: 'https://maas-api.cn-huabei-1.xf-yun.com/v2',
    protocol: 'openai',
    urlByProtocol: { openai: 'https://maas-api.cn-huabei-1.xf-yun.com/v2', anthropic: 'https://maas-api.cn-huabei-1.xf-yun.com/anthropic' },
    keyUrl: 'https://maas.xfyun.cn/modelSquare',
    brandColor: '#1B62E0',
    iconText: '讯飞',
    defaultModelIds: ['xopqwen36v35b', 'xopqwen35v35b'],
    note: 'OpenAI 兼容 /v2；Anthropic 端点 /anthropic。模型需在控制台「创建应用+开通」后才出现在列表；图像理解/生图/图像分类走独立协议，非本兼容端点',
    freeTier: { note: 'X2.6 等推理模型按控制台额度；推理模型 max_tokens 给够防截空', verifiedAt: '2026-12' },
  },
  {
    key: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    protocol: 'openai',
    urlByProtocol: { openai: 'https://api.deepseek.com', anthropic: 'https://api.deepseek.com/anthropic' },
    keyUrl: 'https://platform.deepseek.com/api_keys',
    brandColor: '#4D6BFE',
    iconText: 'DS',
    defaultModelIds: ['deepseek-v4-pro', 'deepseek-v4-flash'],
    note: 'V4 亦支持 Responses 格式；另有 Anthropic 兼容端点',
  },
  {
    key: 'google-gemini',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    protocol: 'gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    brandColor: '#4285F4',
    iconText: 'G',
    defaultModelIds: ['gemini-4-hydrogen', 'gemini-3.5-flash'],
    note: '原生 Gemini v1beta 协议；自动调用 /models 拉取当前 Key 可用模型',
  },
  {
    key: 'volces-ark',
    name: '火山引擎（方舟）',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    protocol: 'openai',
    keyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/endpoint',
    brandColor: '#325AB4',
    iconText: '火山',
    defaultModelIds: ['doubao-seed-2.0-pro', 'doubao-seed-2.0-lite'],
    note: '模型 ID 是「推理接入点 ID」或 doubao-*；支持 Responses',
    freeTier: { note: '新用户赠送体验额度；在火山引擎控制台开「安心体验」防超额', verifiedAt: '2026-12' },
  },
  {
    key: 'minimax-cn',
    name: 'MiniMax（国内）',
    baseUrl: 'https://api.minimaxi.com/v1',
    protocol: 'openai',
    urlByProtocol: { openai: 'https://api.minimaxi.com/v1', anthropic: 'https://api.minimaxi.com/anthropic' },
    keyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    brandColor: '#F54340',
    iconText: 'MM',
    defaultModelIds: ['minimax-m3'],
  },
  {
    key: 'minimax-global',
    name: 'MiniMax（Global）',
    baseUrl: 'https://api.minimax.io/v1',
    protocol: 'openai',
    urlByProtocol: { openai: 'https://api.minimax.io/v1', anthropic: 'https://api.minimax.io/anthropic' },
    keyUrl: 'https://www.minimax.io/platform/user-center/basic-information/interface-key',
    brandColor: '#F54340',
    iconText: 'MM',
    defaultModelIds: ['minimax-m3'],
  },
  {
    key: 'zhipu-bigmodel',
    name: '智谱 Bigmodel',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    protocol: 'openai',
    keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    brandColor: '#3E64FF',
    iconText: '智谱',
    defaultModelIds: ['glm-5.3-flash', 'glm-4.6'],
    freeTier: { note: 'GLM-Flash 系列长期免费；免费模型与付费同 BASE_URL 按 MODEL 区分', verifiedAt: '2026-12' },
  },
  {
    key: 'aliyun-bailian',
    name: '阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    protocol: 'openai',
    keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1',
    brandColor: '#FF6A00',
    iconText: '百炼',
    defaultModelIds: ['qwen3.6-flash', 'qwen-plus', 'qwen-max'],
    note: '生图走原生通道（已有特判）',
    freeTier: { note: '新用户各模型约 100 万 token，90 天有效；需在百炼控制台开启「用完即停」防超额', verifiedAt: '2026-12' },
  },
  {
    key: 'aliyun-bailian-intl',
    name: 'Alibaba Cloud Model Studio',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    protocol: 'openai',
    keyUrl: 'https://bailian.console.alibabacloud.com/?apiKey=1',
    brandColor: '#FF6A00',
    iconText: '阿里',
    note: '阿里云百炼国际站；OpenAI 兼容端点',
  },
  {
    key: 'baidu-qianfan',
    name: '百度千帆',
    baseUrl: 'https://qianfan.baidubce.com/v2',
    protocol: 'openai',
    keyUrl: 'https://console.bce.baidu.com/qianfan/ais/console/applicationConsole/application',
    brandColor: '#2932E1',
    iconText: '千帆',
    note: '千帆 v2 OpenAI 兼容端点；模型需先在控制台开通',
  },
  {
    key: 'modelscope',
    name: 'ModelScope 魔搭',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    protocol: 'openai',
    keyUrl: 'https://modelscope.cn/my/myaccesstoken',
    brandColor: '#6D5EF7',
    iconText: '魔搭',
    note: 'ModelScope Inference API；模型 ID 以实时列表为准',
    freeTier: { note: '绑定阿里云账号后每天 00:00 刷新约 2000 次免费调用', verifiedAt: '2026-12', resetHour: 0 },
  },
  {
    key: 'xiaomi-mimo',
    name: 'Xiaomi MiMo',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    protocol: 'openai',
    urlByProtocol: { openai: 'https://api.xiaomimimo.com/v1', anthropic: 'https://api.xiaomimimo.com/anthropic' },
    keyUrl: 'https://platform.xiaomimimo.com/#/console/api-keys',
    brandColor: '#FF6900',
    iconText: 'MiMo',
    defaultModelIds: ['mimo-v2.5'],
  },
  {
    key: 'siliconflow',
    name: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    protocol: 'openai',
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
    brandColor: '#4F46E5',
    iconText: '硅基',
    defaultModelIds: ['Qwen/Qwen3-235B-A22B', 'deepseek-ai/DeepSeek-V4-Pro'],
    note: '模型 ID 带厂商前缀（Qwen/...）',
  },
  {
    key: 'z-ai',
    name: 'Z.ai',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    protocol: 'openai',
    urlByProtocol: {
      openai: 'https://api.z.ai/api/paas/v4',
      anthropic: 'https://api.z.ai/api/anthropic',
    },
    keyUrl: 'https://z.ai/manage-apikey',
    brandColor: '#1F2937',
    iconText: 'Z.ai',
    defaultModelIds: ['glm-4.6'],
    note: '另有 Coding 端点 /api/coding/paas/v4',
  },
  {
    key: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    protocol: 'openai',
    keyUrl: 'https://openrouter.ai/keys',
    brandColor: '#6562FF',
    iconText: 'OR',
    defaultModelIds: ['deepseek/deepseek-chat'],
    note: '模型 ID 带前缀（deepseek/deepseek-chat）；美元计价',
  },
  {
    key: 'moonshot-cn',
    name: 'Kimi（国内）',
    baseUrl: 'https://api.moonshot.cn/v1',
    protocol: 'openai',
    urlByProtocol: { openai: 'https://api.moonshot.cn/v1', anthropic: 'https://api.moonshot.cn/anthropic' },
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    brandColor: '#00C2A8',
    iconText: 'Kimi',
    defaultModelIds: ['kimi-k3'],
  },
  {
    key: 'moonshot-global',
    name: 'Kimi（Global）',
    baseUrl: 'https://api.moonshot.ai/v1',
    protocol: 'openai',
    urlByProtocol: { openai: 'https://api.moonshot.ai/v1', anthropic: 'https://api.moonshot.ai/anthropic' },
    keyUrl: 'https://platform.moonshot.ai/console/api-keys',
    brandColor: '#00C2A8',
    iconText: 'Kimi',
    defaultModelIds: ['kimi-k3'],
  },
  {
    key: 'byteplus-ark',
    name: 'BytePlus ModelArk',
    baseUrl: 'https://ark.ap-southeast.bytepluses.com/api/v3',
    protocol: 'openai',
    keyUrl: 'https://console.byteplus.com/ark/region:byteplus+ap-southeast/endpoint',
    brandColor: '#1664FF',
    iconText: 'Byte+',
    defaultModelIds: ['doubao-seed-2.0-pro'],
    note: '支持 Responses / Anthropic；美元计价',
  },
  {
    key: 'hunyuan-cloud',
    name: '腾讯云混元',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    protocol: 'openai',
    keyUrl: 'https://console.cloud.tencent.com/hunyuan/api-key',
    brandColor: '#0052D9',
    iconText: '混元',
    defaultModelIds: ['hunyuan-turbos-latest'],
    note: '官方公告将迁移 TokenHub，接入前请确认文档',
    freeTier: { note: 'Hunyuan-Lite 长期免费；其它规格按量计费', verifiedAt: '2026-12' },
  },
  {
    key: 'moark',
    name: '模力方舟（Gitee AI）',
    baseUrl: 'https://api.moark.com/v1',
    protocol: 'openai',
    keyUrl: 'https://ai.moark.com/',
    brandColor: '#C71D23',
    iconText: 'MoArk',
    note: '兼容 OpenAI / Anthropic',
  },
  {
    key: 'tiancai-web',
    name: '天材 AI 网页版',
    baseUrl: 'https://vip.tiancaiai.cn',
    protocol: 'web-session',
    keyUrl: 'https://vip.tiancaiai.cn/login',
    brandColor: '#2563EB',
    iconText: '天材',
    defaultModelIds: ['tiancai-web'],
    note: '网页账号登录；服务端持久浏览器会话，按页面回答流式回传',
    webSessionDefaults: {
      ...TIANCAI_WEB_SESSION_DEFAULTS,
      selectors: { ...TIANCAI_WEB_SESSION_DEFAULTS.selectors },
    },
  },
  {
    key: 'doubao-web',
    name: '豆包网页版',
    baseUrl: DOUBAO_WEB_SESSION_DEFAULTS.siteUrl,
    protocol: 'web-session',
    keyUrl: DOUBAO_WEB_SESSION_DEFAULTS.loginUrl,
    brandColor: '#1664FF',
    iconText: '豆包',
    defaultModelIds: ['doubao-web-default'],
    note: '网页账号登录；当前为可配置模板，需按页面校准选择器',
    webSessionDefaults: {
      ...DOUBAO_WEB_SESSION_DEFAULTS,
      selectors: { ...DOUBAO_WEB_SESSION_DEFAULTS.selectors },
    },
  },
  {
    key: 'qwen-web',
    name: '千问网页版',
    baseUrl: QWEN_WEB_SESSION_DEFAULTS.siteUrl,
    protocol: 'web-session',
    keyUrl: QWEN_WEB_SESSION_DEFAULTS.loginUrl,
    brandColor: '#6B57FF',
    iconText: '千问',
    defaultModelIds: ['qwen-web-default'],
    note: '网页账号登录；当前为可配置模板，需按页面校准选择器',
    webSessionDefaults: {
      ...QWEN_WEB_SESSION_DEFAULTS,
      selectors: { ...QWEN_WEB_SESSION_DEFAULTS.selectors },
    },
  },
  {
    key: 'deepseek-web',
    name: 'DeepSeek 网页版',
    baseUrl: DEEPSEEK_WEB_SESSION_DEFAULTS.siteUrl,
    protocol: 'web-session',
    keyUrl: DEEPSEEK_WEB_SESSION_DEFAULTS.loginUrl,
    brandColor: '#4D6BFE',
    iconText: 'DS',
    defaultModelIds: ['deepseek-web-default'],
    note: '网页账号登录；当前为可配置模板，需按页面校准选择器',
    webSessionDefaults: {
      ...DEEPSEEK_WEB_SESSION_DEFAULTS,
      selectors: { ...DEEPSEEK_WEB_SESSION_DEFAULTS.selectors },
    },
  },
  {
    key: 'chatgpt-web',
    name: 'ChatGPT 网页版',
    baseUrl: CHATGPT_WEB_SESSION_DEFAULTS.siteUrl,
    protocol: 'web-session',
    keyUrl: CHATGPT_WEB_SESSION_DEFAULTS.loginUrl,
    brandColor: '#10A37F',
    iconText: 'GPT',
    defaultModelIds: ['chatgpt-web-default'],
    note: '网页账号或第三方登录；当前为可配置模板',
    webSessionDefaults: {
      ...CHATGPT_WEB_SESSION_DEFAULTS,
      selectors: { ...CHATGPT_WEB_SESSION_DEFAULTS.selectors },
    },
  },
  {
    key: 'claude-web',
    name: 'Claude 网页版',
    baseUrl: CLAUDE_WEB_SESSION_DEFAULTS.siteUrl,
    protocol: 'web-session',
    keyUrl: CLAUDE_WEB_SESSION_DEFAULTS.loginUrl,
    brandColor: '#D97757',
    iconText: 'Claude',
    defaultModelIds: ['claude-web-default'],
    note: '网页账号或第三方登录；当前为可配置模板',
    webSessionDefaults: {
      ...CLAUDE_WEB_SESSION_DEFAULTS,
      selectors: { ...CLAUDE_WEB_SESSION_DEFAULTS.selectors },
    },
  },
  {
    key: 'gemini-web',
    name: 'Gemini 网页版',
    baseUrl: GEMINI_WEB_SESSION_DEFAULTS.siteUrl,
    protocol: 'web-session',
    keyUrl: GEMINI_WEB_SESSION_DEFAULTS.loginUrl,
    brandColor: '#4285F4',
    iconText: 'G',
    defaultModelIds: ['gemini-web-default'],
    note: 'Google 账号登录；当前为可配置模板，首次使用通常需完成人工验证',
    webSessionDefaults: {
      ...GEMINI_WEB_SESSION_DEFAULTS,
      selectors: { ...GEMINI_WEB_SESSION_DEFAULTS.selectors },
    },
  },
];

/** AWS Bedrock（P2/不做）：SigV4 签名，非 OpenAI 兼容 —— 硬塞进来会变成假支持 */
export const BEDROCK_P2_NOTE = 'AWS Bedrock 暂不支持（SigV4 签名，非 OpenAI 兼容协议）';

/** 按 key 取预设（目录页/服务端共用） */
export function findProviderPreset(key: string): ModelProviderPreset | undefined {
  return MODEL_PROVIDER_PRESETS.find((p) => p.key === key);
}

/** 官方免费额度渠道（目录宫格「免费」标 & P0 免费专区的唯一数据源） */
export const FREE_TIER_PROVIDER_KEYS: ReadonlySet<string> = new Set(
  MODEL_PROVIDER_PRESETS.filter((p) => p.freeTier).map((p) => p.key),
);

/** 免费额度统一免责口径（UI 必须带，见 2026-12-31 方案 §5） */
export const FREE_TIER_DISCLAIMER = '免费额度规则以厂商官方页面为准，可能随时调整；标注日期见各卡片核验时间。';

/**
 * 协议切换时的 URL 联动判据（UI 与服务端共用，**纯函数**）：
 * 只有「当前 URL 仍等于旧协议在该厂商的默认值」时才允许改写成新协议的默认值
 * —— 用户手改过（走自定义中转）就绝不动他的 URL（防止覆盖）。
 */
export function resolveProtocolUrl(preset: ModelProviderPreset, from: Protocol, to: Protocol, currentUrl: string): string {
  const fromDefault = preset.urlByProtocol?.[from] ?? preset.baseUrl;
  const toDefault = preset.urlByProtocol?.[to] ?? preset.baseUrl;
  const cur = (currentUrl || '').trim().replace(/\/+$/, '');
  if (cur !== fromDefault.replace(/\/+$/, '')) return cur; // 用户改过 ⇒ 保持
  return toDefault;
}
