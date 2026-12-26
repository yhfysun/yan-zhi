import { api } from './client';
import type { AgentJob, AgentRun } from './agent-jobs';

export interface AgentWorkcellCheckpoint {
  id: string;
  workcell_id?: string;
  run_id?: string | null;
  commit_sha?: string;
  commitSha?: string;
  reason: string;
  created_at?: number;
  createdAt?: number;
}

export interface AgentWorkcellItem {
  id: string;
  agentJobId: string | null;
  title: string;
  repoRoot: string;
  worktreePath: string;
  branch: string | null;
  baseRevision: string | null;
  headRevision: string | null;
  executorAgentId: string | null;
  status: string;
  executionScope: 'local' | 'remote';
  runtimeNodeId: string | null;
  lastError: string | null;
  runtimeEnv?: {
    env?: Record<string, string>;
    ports?: Record<string, number>;
  };
  jobStatus: string;
  jobError: string | null;
  sourceKind: string | null;
  sourceId: string | null;
  createdAt: number;
  updatedAt: number;
  checkpointCount: number;
  latestCheckpoint: {
    id: string;
    commitSha: string;
    reason: string;
    createdAt: number;
  } | null;
  latestRun: {
    id: string;
    attempt: number;
    status: string;
    executorKind: 'native' | 'cli';
    provider: string | null;
    model: string | null;
    conversationId: string | null;
    errorSummary: string | null;
    startedAt: number | null;
    endedAt: number | null;
    changedFiles: string[];
  } | null;
}

export interface AgentWorkcellList {
  repoRoot: string;
  workcells: AgentWorkcellItem[];
}

export interface WorkcellReviewComment {
  id: string;
  workcellId: string;
  runId: string | null;
  batchId: string | null;
  filePath: string;
  side: 'new' | 'old';
  startLine: number;
  endLine: number;
  hunkHeader: string | null;
  anchorContext: string | null;
  body: string;
  status: 'open' | 'resolved';
  createdBy: string;
  createdAt: number;
  resolvedBy: string | null;
  resolvedAt: number | null;
}

export interface WorkcellEvidence {
  id: string;
  kind: string;
  label: string;
  status: string;
  ref: string | null;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface WorkcellReview {
  id: string;
  status: string;
  revision: string | null;
  reviewerAgentId: string | null;
  findings: Record<string, unknown>;
  createdAt: number;
}

export interface WorkcellReviewBatch {
  id: string;
  workcellId: string;
  agentJobId: string | null;
  agentRunId: string | null;
  commentIds: string[];
  feedback: string;
  createdBy: string;
  createdAt: number;
}

export interface AgentWorkcellService {
  name: string;
  portEnv: string;
  port: number | null;
  command: string[];
  cwd: string;
  healthPath: string;
  status: 'running' | 'stopped' | 'failed' | string;
  pid: number | null;
  proxyUrl: string | null;
}

export interface AgentWorkcellDetail {
  workcell: AgentWorkcellItem;
  job: {
    id: string;
    title: string;
    instruction: string;
    acceptance: string[];
    status: string;
    errorSummary: string | null;
    workcellId: string | null;
    acceptedBy: string | null;
    acceptedAt: number | null;
    updatedAt: number;
  } | null;
  checkpoints: AgentWorkcellCheckpoint[];
  comments: WorkcellReviewComment[];
  batches: WorkcellReviewBatch[];
  evidence: WorkcellEvidence[];
  reviews: WorkcellReview[];
  services: AgentWorkcellService[];
}

export interface WorkcellFeedbackRound {
  id: string;
  loopId: string;
  workcellId: string;
  roundNo: number;
  beforeHead: string | null;
  afterHead: string | null;
  beforeSnapshot: string | null;
  afterSnapshot: string | null;
  category: string | null;
  fingerprint: string | null;
  summary: Record<string, unknown>;
  evidenceIds: string[];
  agentRunId: string | null;
  status: string;
  createdAt: number;
  updatedAt: number;
}

export interface WorkcellFeedbackLoop {
  id: string;
  userId: string;
  workspaceId: string | null;
  workcellId: string;
  agentJobId: string;
  mode: 'manual' | 'auto_on_failure';
  status: 'verifying' | 'repairing' | 'reverifying' | 'succeeded' | 'exhausted' | 'needs_human' | 'cancelled' | string;
  roundCount: number;
  maxRounds: number;
  recipeDigest: string | null;
  passingHead: string | null;
  passingSnapshot: string | null;
  stopReason: string | null;
  errorSummary: string | null;
  createdBy: string;
  startedAt: number | null;
  endedAt: number | null;
  createdAt: number;
  updatedAt: number;
  rounds: WorkcellFeedbackRound[];
}

export interface AgentWorkcellDiff {
  diff: string;
  changedFiles: string[];
  diffTruncated: boolean;
  headRevision: string | null;
  latestRunDiff: string;
  latestRunChangedFiles: string[];
  latestRunDiffTruncated: boolean;
  latestRunCheckpointId: string | null;
  metrics: WorkcellEvidenceMetrics;
  latestRunMetrics: WorkcellEvidenceMetrics;
}

export interface WorkcellEvidenceMetrics {
  changedFiles: number;
  addedLines: number;
  removedLines: number;
  newFiles: number;
  existingFilesChanged: number;
  shortcutDebts: number;
  evidenceCount: number;
  passedEvidence: number;
  failedEvidence: number;
  unknownEvidence: number;
  staleEvidence: number;
  reviewCount: number;
  latestReviewStatus: string;
  latestReviewBlockers: number;
}

export interface AgentWorkcellCleanupItem {
  id: string;
  title: string;
  status: string;
  branch: string | null;
  updatedAt: number;
  checkpointCount: number;
  keepBranch: boolean;
  reason: string;
}

export const workcellsApi = {
  list(dir?: string) {
    const qs = dir ? `?dir=${encodeURIComponent(dir)}` : '';
    return api.get<AgentWorkcellList>(`/workcells${qs}`);
  },
  detail(id: string) {
    return api.get<AgentWorkcellDetail>(`/workcells/${encodeURIComponent(id)}`);
  },
  diff(id: string) {
    return api.get<AgentWorkcellDiff>(`/workcells/${encodeURIComponent(id)}/diff`);
  },
  createComment(id: string, body: Record<string, unknown>) {
    return api.post<WorkcellReviewComment>(`/workcells/${encodeURIComponent(id)}/comments`, body);
  },
  resolveComment(id: string, commentId: string, resolved = true) {
    return api.post<WorkcellReviewComment>(
      `/workcells/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}/resolve`,
      { resolved },
    );
  },
  sendReviewBatch(id: string, body: Record<string, unknown>) {
    return api.post<{
      batch: WorkcellReviewBatch;
      job: AgentJob;
      run: AgentRun;
      comments: WorkcellReviewComment[];
    }>(`/workcells/${encodeURIComponent(id)}/review-batches`, body);
  },
  acceptAndMerge(id: string) {
    return api.post<{
      merged: boolean;
      merge: { decision: { action: string; reason: string }; commit?: string };
    }>(`/workcells/${encodeURIComponent(id)}/accept-merge`, {});
  },
  startService(id: string, name: string) {
    return api.post<{
      queued: boolean;
      name: string;
      port: number | null;
      status: string;
      proxyUrl?: string | null;
    }>(`/workcells/${encodeURIComponent(id)}/services/${encodeURIComponent(name)}/start`, {});
  },
  stopService(id: string, name: string) {
    return api.post<{ queued: boolean; name: string; port: number | null; stopped?: boolean }>(
      `/workcells/${encodeURIComponent(id)}/services/${encodeURIComponent(name)}/stop`,
      {},
    );
  },
  verify(id: string) {
    return api.post<{
      queued?: boolean;
      ran?: number;
      passed?: number;
      failed?: number;
      results?: Array<{ command: string[]; passed: boolean; exitCode: number; output: string; evidenceId?: string }>;
      evidenceIds?: string[];
      recipeDigest?: string;
      headRevision?: string | null;
      snapshotCommit?: string | null;
    }>(`/workcells/${encodeURIComponent(id)}/verify`, {});
  },
  latestFeedback(id: string) {
    return api.get<WorkcellFeedbackLoop | null>(
      `/workcells/${encodeURIComponent(id)}/feedback-loops/latest`,
    );
  },
  startFeedback(id: string, body: { mode?: 'manual' | 'auto_on_failure'; maxRounds?: number } = {}) {
    return api.post<WorkcellFeedbackLoop>(
      `/workcells/${encodeURIComponent(id)}/feedback-loops`,
      { mode: body.mode || 'manual', maxRounds: body.maxRounds || 2 },
    );
  },
  cancelFeedback(id: string, loopId: string) {
    return api.post<WorkcellFeedbackLoop>(
      `/workcells/${encodeURIComponent(id)}/feedback-loops/${encodeURIComponent(loopId)}/cancel`,
      {},
    );
  },
  continueFeedback(id: string, loopId: string) {
    return api.post<WorkcellFeedbackLoop>(
      `/workcells/${encodeURIComponent(id)}/feedback-loops/${encodeURIComponent(loopId)}/continue`,
      {},
    );
  },
  cleanupPreview(days = 14) {
    return api.get<{ cutoff: number; olderThanDays: number; candidates: AgentWorkcellCleanupItem[] }>(
      `/workcells/cleanup/preview?days=${encodeURIComponent(String(days))}`,
    );
  },
  cleanupRun(days = 14) {
    return api.post<{
      olderThanDays: number;
      candidates: AgentWorkcellCleanupItem[];
      removed: number;
      results: Array<{ id: string; removed: boolean; keepBranch: boolean; reason?: string }>;
    }>('/workcells/cleanup/run', { days });
  },
  checkpoint(id: string) {
    return api.post<AgentWorkcellCheckpoint>(`/workcells/${encodeURIComponent(id)}/checkpoints`, {});
  },
  restoreCheckpoint(id: string, checkpointId: string) {
    return api.post<{
      queued?: boolean;
      remote?: boolean;
      runtimeTaskId?: string;
      checkpoint: AgentWorkcellCheckpoint;
      safetyCheckpoint?: AgentWorkcellCheckpoint | null;
    }>(
      `/workcells/${encodeURIComponent(id)}/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
      {},
    );
  },
};
