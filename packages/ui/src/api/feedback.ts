import { API_BASE, api, getToken } from './client';

export type FeedbackCategory = 'bug' | 'suggestion' | 'account' | 'performance' | 'other';
export type FeedbackStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

export interface FeedbackImage {
  id: string;
  name: string;
  mime: string;
  size: number;
  url: string;
}

export interface FeedbackItem {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  category: FeedbackCategory;
  title: string;
  content: string;
  contact: string;
  pageUrl: string;
  clientVersion: string;
  status: FeedbackStatus;
  adminNote: string;
  images: FeedbackImage[];
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
}

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  bug: '功能异常',
  suggestion: '产品建议',
  account: '账号与登录',
  performance: '性能卡顿',
  other: '其他问题',
};

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  open: '待处理',
  in_progress: '处理中',
  resolved: '已解决',
  closed: '已关闭',
};

export function feedbackImageSrc(image: FeedbackImage): string {
  const token = getToken();
  const path = image.url.replace(/^\/api/, '');
  const base = API_BASE.replace(/\/+$/, '');
  return `${base}${path}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
}

export function submitFeedback(payload: {
  category: FeedbackCategory;
  title: string;
  content: string;
  contact?: string;
  pageUrl?: string;
  clientVersion?: string;
  images?: Array<{ name: string; mime: string; data: string }>;
}) {
  return api.post<{ item: FeedbackItem }>('/feedback', payload);
}

export function listMyFeedback() {
  return api.get<{ feedback: FeedbackItem[] }>('/feedback/mine');
}

export function listAdminFeedback(status = '') {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  return api.get<{ feedback: FeedbackItem[]; counts: Record<string, number> }>(`/feedback/admin/list${query}`);
}

export function updateAdminFeedback(id: string, body: { status?: FeedbackStatus; adminNote?: string }) {
  return api.patch<{ item: FeedbackItem }>(`/feedback/admin/${id}`, body);
}
