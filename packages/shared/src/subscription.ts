/**
 * 订阅账号模型来源的跨端契约。
 *
 * 订阅 token、OAuth verifier 和上游原始响应只留在服务端；本文件只定义前端可见的
 * 脱敏状态，避免 UI 无意中依赖凭据字段。
 */

export type SubscriptionProviderId = 'codex';

export type SubscriptionAccountStatus = 'connected' | 'expired' | 'error';

export interface SubscriptionAccountView {
  id: string;
  platformId: string;
  provider: SubscriptionProviderId;
  accountKey: string;
  displayName?: string;
  email?: string;
  planType?: string;
  status: SubscriptionAccountStatus;
  expiresAt?: number;
  usage?: SubscriptionUsageView;
  createdAt: number;
  updatedAt: number;
}

export interface SubscriptionLoginStart {
  attemptId: string;
  authUrl: string;
  platformId: string;
}

export type SubscriptionLoginStatus =
  | { status: 'pending' }
  | { status: 'success'; account: SubscriptionAccountView; modelCount: number }
  | { status: 'error'; error: string };

export interface SubscriptionUsageWindowView {
  kind: 'session' | 'weekly' | 'other';
  usedPercent: number;
  resetsAt?: number;
}

export interface SubscriptionUsageView {
  windows: SubscriptionUsageWindowView[];
  credits?: {
    balance?: number;
    unlimited?: boolean;
    hasCredits?: boolean;
  };
  refreshedAt: number;
}

export interface SubscriptionModelView {
  id: string;
  name: string;
  description?: string;
  contextWindow?: number;
  reasoningEfforts?: string[];
  defaultReasoningEffort?: string;
  fastTier?: boolean;
}

export interface SubscriptionPlatformStatus {
  platformId: string;
  accounts: SubscriptionAccountView[];
  models: SubscriptionModelView[];
  usage?: SubscriptionUsageView;
}

export function isSubscriptionProtocol(value: unknown): boolean {
  return String(value ?? '').trim() === 'subscription';
}
