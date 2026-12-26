/**
 * 知识工作台 API 封装（2026-12-05 · 三栏改造方案）
 * 统一走 /api/kb-workbench；错误统一抛出（调用方 ElMessage 提示）。
 */
import { api } from '../../../api/client';

export const kbWorkbenchApi = {
  capture: (input: { baseId: string; sourceKind: string; title: string; content: string; url?: string; sourcePath?: string }) =>
    unwrap('/capture', () => api.post('/kb-workbench/capture', input)),
  listInbox: (baseId: string, status?: string) =>
    unwrap(`/inbox?baseId=${encodeURIComponent(baseId)}${status ? `&status=${status}` : ''}`, () =>
      api.get(`/kb-workbench/inbox?baseId=${encodeURIComponent(baseId)}${status ? `&status=${encodeURIComponent(status)}` : ''}`)),
  archiveInbox: (id: string) =>
    unwrap(`/inbox/${id}/archive`, () => api.post(`/kb-workbench/inbox/${id}/archive`, {})),
  compile: (inboxId: string, proposalJson?: string) =>
    unwrap('/compile', () => api.post('/kb-workbench/compile', { inboxId, ...(proposalJson ? { proposalJson } : {}) })),
  listProposals: (baseId: string, status?: string) =>
    unwrap(`/proposals?baseId=${encodeURIComponent(baseId)}${status ? `&status=${status}` : ''}`, () =>
      api.get(`/kb-workbench/proposals?baseId=${encodeURIComponent(baseId)}${status ? `&status=${encodeURIComponent(status)}` : ''}`)),
  approve: (id: string) =>
    unwrap(`/proposals/${id}/approve`, () => api.post(`/kb-workbench/proposals/${id}/approve`, {})),
  reject: (id: string, reason?: string) =>
    unwrap(`/proposals/${id}/reject`, () => api.post(`/kb-workbench/proposals/${id}/reject`, { reason })),
  apply: (id: string, token: string) =>
    unwrap(`/proposals/${id}/apply`, () => api.post(`/kb-workbench/proposals/${id}/apply`, { token })),
  listPages: (baseId: string) =>
    unwrap(`/pages?baseId=${encodeURIComponent(baseId)}`, () =>
      api.get(`/kb-workbench/pages?baseId=${encodeURIComponent(baseId)}`)),
  getPage: (id: string) =>
    unwrap(`/pages/${id}`, () => api.get(`/kb-workbench/pages/${id}`)),
  editPage: (id: string, input: { title?: string; contentMd: string }) =>
    unwrap(`/pages/${id}`, () => api.put(`/kb-workbench/pages/${id}`, input)),
  runAudit: (baseId: string, scope = 'base') =>
    unwrap('/audit', () => api.post('/kb-workbench/audit', { baseId, scope })),
  listAuditReports: (baseId: string) =>
    unwrap(`/audit/reports?baseId=${encodeURIComponent(baseId)}`, () =>
      api.get(`/kb-workbench/audit/reports?baseId=${encodeURIComponent(baseId)}`)),
  getAuditReport: (id: string) =>
    unwrap(`/audit/reports/${id}`, () => api.get(`/kb-workbench/audit/reports/${id}`)),
  convertIssue: (id: string) =>
    unwrap(`/audit/issues/${id}/convert`, () => api.post(`/kb-workbench/audit/issues/${id}/convert`, {})),
};

async function unwrap<T = any>(path: string, call: () => Promise<any>): Promise<T> {
  const res = await call();
  if (res && typeof res === 'object' && 'error' in res) throw new Error(String((res as any).error));
  return ((res as any)?.data ?? res) as T;
}

export const INBOX_STATUS_LABEL: Record<string, string> = {
  pending: '待整理',
  compiling: '编译中',
  awaiting_review: '待审核',
  archived: '已归档',
  failed: '失败',
};

export interface InboxRowLite {
  id: string;
  base_id: string;
  source_kind: string;
  title: string;
  payload_json: string;
  doc_id: string | null;
  status: string;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

export interface ProposalLite {
  id: string;
  base_id: string;
  inbox_id: string | null;
  kind: string;
  proposal_json: string;
  validation_json: string;
  status: string;
  approved_token: string | null;
  applied_at: number | null;
  created_at: number;
  updated_at: number;
}

export const PROPOSAL_KIND_LABEL: Record<string, string> = {
  create_page: '新建页面',
  merge_page: '合并页面',
  add_conflict: '新增冲突',
  save_summary: '保存摘要',
  no_action: '不沉淀',
};

export const SEVERITY_LABEL: Record<string, string> = { P0: '致命', P1: '重要', P2: '一般' };
