import { api } from './client';

export type AgentJobStatus = 'queued' | 'running' | 'awaiting_review' | 'completed' | 'failed' | 'canceled';
export type AgentRunStatus =
  | 'queued' | 'claimed' | 'preparing' | 'running' | 'waiting_input' | 'waiting_approval'
  | 'verifying' | 'succeeded' | 'failed' | 'canceled' | 'interrupted';

export interface AgentRuntimeBinding {
  agent_id: string;
  executor_kind: 'native' | 'cli';
  runtime_node_id: string | null;
  provider: string | null;
  model: string | null;
  command_name: string | null;
  fixed_args: string[];
  concurrency_limit: number;
  work_root: string | null;
  permission_mode: 'read-only' | 'workspace-write';
  enabled: boolean;
  updated_at: number;
}

export interface AgentRun {
  id: string;
  job_id: string;
  attempt: number;
  parent_run_id: string | null;
  executor_kind: 'native' | 'cli';
  agent_id: string;
  runtime_node_id: string | null;
  provider: string | null;
  model: string | null;
  llm_task_id: string | null;
  runtime_task_id: string | null;
  workcell_id: string | null;
  conversation_id: string | null;
  status: AgentRunStatus;
  failure_code: string | null;
  error_summary: string | null;
  summary: string | null;
  result: Record<string, unknown> | null;
  input: Record<string, unknown>;
  started_at: number | null;
  ended_at: number | null;
  created_at: number;
  updated_at: number;
  events?: Array<{ seq: number; kind: string; payload: Record<string, unknown>; createdAt: number }>;
}

export interface AgentJob {
  id: string;
  user_id: string;
  workspace_id: string | null;
  space_id: string | null;
  title: string;
  instruction: string;
  acceptance: string[];
  assignee_kind: string;
  assignee_id: string;
  source_kind: string | null;
  source_id: string | null;
  status: AgentJobStatus;
  workcell_id: string | null;
  pending_inputs: string[];
  input: Record<string, unknown>;
  accepted_by: string | null;
  accepted_at: number | null;
  error_summary: string | null;
  created_at: number;
  updated_at: number;
  latestRun?: AgentRun | null;
  sourceLabel?: string | null;
}

export interface AgentJobDetail {
  job: AgentJob;
  runs: AgentRun[];
  links: Array<{
    left_kind: string;
    left_id: string;
    right_kind: string;
    right_id: string;
    relation: string;
    created_at: number;
  }>;
}

export interface IssueAiLinks {
  activeJob: (AgentJob & { latestRun?: AgentRun | null }) | null;
  jobs: Array<AgentJob & { latestRun?: AgentRun | null }>;
  marker: string;
}

export interface AgentJobUsageSummary {
  byStatus: Record<string, number>;
  windows: Array<{ days: number; calls: number; tokens: number; costCny: number; unpricedCalls: number }>;
}

export const agentJobsApi = {
  list(status?: string) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return api.get<AgentJob[]>(`/agent-jobs${qs}`);
  },
  usageSummary() {
    return api.get<AgentJobUsageSummary>('/agent-jobs/usage/summary');
  },
  create(body: Record<string, unknown>) {
    return api.post<{ job: AgentJob; run: AgentRun; created: boolean }>('/agent-jobs', body);
  },
  detail(id: string) {
    return api.get<AgentJobDetail>(`/agent-jobs/${encodeURIComponent(id)}`);
  },
  requestChanges(id: string, feedback: string, retryOnly = false, freshWorktree = false) {
    return api.post<{ job: AgentJob; run: AgentRun }>(`/agent-jobs/${encodeURIComponent(id)}/runs`, {
      feedback,
      retryOnly,
      freshWorktree,
    });
  },
  sendMessage(id: string, content: string) {
    return api.post<{ mode: 'injected' | 'queued_next_run'; content: string }>(
      `/agent-jobs/${encodeURIComponent(id)}/messages`,
      { content },
    );
  },
  cancel(id: string) {
    return api.post<AgentJob>(`/agent-jobs/${encodeURIComponent(id)}/cancel`, {});
  },
  accept(id: string) {
    return api.post<AgentJob>(`/agent-jobs/${encodeURIComponent(id)}/accept`, {});
  },
  createHumanTask(id: string, body: Record<string, unknown>) {
    return api.post(`/agent-jobs/${encodeURIComponent(id)}/create-human-task`, body);
  },
  createSkillDraft(id: string) {
    return api.post<{ draftId: string; title: string; status: string; skillName: string }>(
      `/agent-jobs/${encodeURIComponent(id)}/skill-draft`,
      {},
    );
  },
  getBinding(agentId: string) {
    return api.get<AgentRuntimeBinding | null>(`/agent-jobs/bindings/${encodeURIComponent(agentId)}`);
  },
  setBinding(agentId: string, body: Record<string, unknown>) {
    return api.put<AgentRuntimeBinding>(`/agent-jobs/bindings/${encodeURIComponent(agentId)}`, body);
  },
  delegateIssue(issueId: string, body: Record<string, unknown>) {
    return api.post<{ job: AgentJob; run: AgentRun; created: boolean }>(
      `/task-board/issues/${encodeURIComponent(issueId)}/delegate-ai`,
      body,
    );
  },
  issueLinks(issueId: string) {
    return api.get<IssueAiLinks>(`/task-board/issues/${encodeURIComponent(issueId)}/ai-links`);
  },
  issueMarkers(issueIds: string[]) {
    return api.post<{ markers: Record<string, string> }>('/task-board/ai-markers', { issueIds });
  },
  issueFeedback(issueId: string, jobId: string, content: string) {
    return api.post<{ mode: 'injected' | 'queued_next_run'; content: string }>(
      `/task-board/issues/${encodeURIComponent(issueId)}/ai-feedback`,
      { jobId, content },
    );
  },
};
