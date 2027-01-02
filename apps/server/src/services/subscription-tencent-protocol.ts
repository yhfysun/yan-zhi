/**
 * 腾讯系（CodeBuddy / WorkBuddy）官方协议常量。
 * 单独成文件（无 db / adapter 依赖），供设备码登录与 generic 聊天适配器共用，避免循环引用。
 */
export const TENCENT_BACKEND = 'https://copilot.tencent.com';
/** 聊天端点基址：官方 POST /v2/chat/completions（不是 {backend}/chat/completions，后者返回 HTML 首页） */
export const TENCENT_CHAT_BASE_URL = `${TENCENT_BACKEND}/v2`;
/**
 * 模型目录 UA：上游 /v3/config 按客户端身份裁剪配置，无版本标识会返回 12403
 * （check ua, get coding copilot version error）。此身份实测国内区个人账号返回完整模型清单。
 */
export const TENCENT_CONFIG_USER_AGENT = 'WorkBuddy/5.8.3 WorkBuddy/5.8.3 CLI/2.161.0';

export const TENCENT_SUBSCRIPTION_PRESET_KEYS = ['codebuddy-subscription', 'workbuddy-subscription'] as const;

export function isTencentSubscriptionPresetKey(key?: string | null): boolean {
  return !!key && (TENCENT_SUBSCRIPTION_PRESET_KEYS as readonly string[]).includes(key);
}
