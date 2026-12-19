import { api } from './client';

export type PromoRequestStatus = 'new' | 'contacted' | 'proposal' | 'closed';
export type PromoRequestIdentity = 'creator' | 'team' | 'enterprise' | 'developer' | 'other';
export type PromoRequestType = 'skill' | 'tool' | 'mcp' | 'agent' | 'consulting';
export type PromoRequestBudget = 'undecided' | 'under_5k' | '5k_20k' | '20k_50k' | '50k_plus';
export type PromoTimeline = 'flexible' | 'asap' | 'one_month' | 'three_months';
export type PromoSupportStatus = 'open' | 'contacted' | 'qualified' | 'closed';
export type PromoSupportAgentType = 'service' | 'sales';
export type PromoSupportSessionAgentType = PromoSupportAgentType | 'auto';

export interface PromoCustomRequest {
  id: string;
  referenceNo: string;
  name: string;
  identity: PromoRequestIdentity;
  email: string;
  phone: string;
  wechat: string;
  website: string;
  preferredContact: 'email' | 'phone' | 'wechat';
  requestTypes: PromoRequestType[];
  description: string;
  currentFlow: string;
  budget: PromoRequestBudget;
  timeline: PromoTimeline;
  status: PromoRequestStatus;
  adminNote: string;
  createdAt: number;
  updatedAt: number;
  contactedAt: number | null;
  closedAt: number | null;
}

export interface PromoSupportMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  agentType: PromoSupportAgentType | '';
  agentName: string;
  content: string;
  model: string;
  tokens: number;
  createdAt: number;
}

export interface PromoSupportSession {
  id: string;
  agentType: PromoSupportSessionAgentType;
  agentName: string;
  title: string;
  pageUrl: string;
  status: PromoSupportStatus;
  adminNote: string;
  model: string;
  summary: string;
  intentLevel: 'unknown' | 'low' | 'medium' | 'high';
  intentReason: string;
  nextAction: string;
  recommendedServices: string[];
  visitorIp: string;
  userAgent: string;
  messageCount: number;
  lastMessage: string;
  createdAt: number;
  updatedAt: number;
  contactedAt: number | null;
  closedAt: number | null;
}

export const PROMO_REQUEST_STATUS_LABELS: Record<PromoRequestStatus, string> = {
  new: '新需求',
  contacted: '已联系',
  proposal: '方案沟通',
  closed: '已结束',
};

export const PROMO_REQUEST_IDENTITY_LABELS: Record<PromoRequestIdentity, string> = {
  creator: '博主 / 创作者',
  team: '内容团队',
  enterprise: '企业',
  developer: '个人开发者',
  other: '其他',
};

export const PROMO_REQUEST_TYPE_LABELS: Record<PromoRequestType, string> = {
  skill: '专属 Skill',
  tool: '自定义工具',
  mcp: 'MCP 服务',
  agent: '智能体工作流',
  consulting: '咨询与评估',
};

export const PROMO_REQUEST_BUDGET_LABELS: Record<PromoRequestBudget, string> = {
  undecided: '还没确定',
  under_5k: '5,000 元以内',
  '5k_20k': '5,000 - 20,000 元',
  '20k_50k': '20,000 - 50,000 元',
  '50k_plus': '50,000 元以上',
};

export const PROMO_REQUEST_TIMELINE_LABELS: Record<PromoTimeline, string> = {
  flexible: '暂不着急',
  asap: '尽快沟通',
  one_month: '1 个月内',
  three_months: '1 - 3 个月',
};

export const PROMO_SUPPORT_STATUS_LABELS: Record<PromoSupportStatus, string> = {
  open: '新咨询',
  contacted: '已跟进',
  qualified: '有效线索',
  closed: '已结束',
};

export const PROMO_SUPPORT_AGENT_LABELS: Record<PromoSupportSessionAgentType, string> = {
  auto: '自动分流',
  service: '言智客服',
  sales: '销售智能体',
};

export function listAdminPromoRequests(status = '') {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  return api.get<{ requests: PromoCustomRequest[]; counts: Record<string, number> }>(
    `/promo/custom-requests/admin/list${query}`,
  );
}

export function updateAdminPromoRequest(
  id: string,
  body: { status?: PromoRequestStatus; adminNote?: string },
) {
  return api.patch<{ item: PromoCustomRequest }>(
    `/promo/custom-requests/admin/${encodeURIComponent(id)}`,
    body,
  );
}

export function listAdminPromoSupportSessions(status = '', agentType: PromoSupportAgentType | '' = '') {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (agentType) params.set('agentType', agentType);
  const suffix = params.toString() ? `?${params.toString()}` : '';
  return api.get<{
    sessions: PromoSupportSession[];
    counts: Record<string, number>;
    agentCounts: Record<'total' | PromoSupportSessionAgentType, number>;
  }>(
    `/promo/support/admin/list${suffix}`,
  );
}

export function getAdminPromoSupportSession(id: string) {
  return api.get<{ session: PromoSupportSession; messages: PromoSupportMessage[] }>(
    `/promo/support/admin/${encodeURIComponent(id)}`,
  );
}

export function updateAdminPromoSupportSession(
  id: string,
  body: { status?: PromoSupportStatus; adminNote?: string },
) {
  return api.patch<{ session: PromoSupportSession }>(
    `/promo/support/admin/${encodeURIComponent(id)}`,
    body,
  );
}
