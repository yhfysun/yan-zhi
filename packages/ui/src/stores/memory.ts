// 记忆管理 store —— 记忆库、治理候选、决策记录、恢复副本与自动化配置。
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api, API_BASE, buildRequestHeaders } from '../api/client';

export type MemoryDimension = 'profile' | 'agent' | 'session' | 'daily' | 'pet';
export type MemoryGovernanceMode = 'strict' | 'balanced' | 'effortless';
export type MemoryCandidateAction = 'add' | 'supersede' | 'merge' | 'promote' | 'delete' | 'archive';

export interface MemoryRow {
  id: string;
  user_id?: string;
  agent_id?: string | null;
  content: string;
  tags_json?: string | null;
  metadata_json?: string | null;
  created_at?: string | number;
  last_used_at?: string | number | null;
  type: string;
  kind?: string;
  status?: string;
  confidence?: number;
  source_json?: string | null;
  use_count?: number;
}

export interface MemoryListResult {
  rows: MemoryRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface MemoryCreateBody {
  content: string;
  type: string;
  agentId?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  kind?: string;
  confidence?: number;
  source?: Record<string, unknown>;
}

export interface MemoryUpdatePatch {
  content?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

export interface MemoryCandidateRow {
  id: string;
  user_id: string;
  agent_id: string | null;
  conversation_id: string | null;
  action: MemoryCandidateAction;
  memory_type: string;
  kind: string;
  scope_type: string;
  scope_id: string | null;
  title: string;
  content: string;
  target_ids_json: string;
  source_json: string;
  reasons_json: string;
  confidence: number;
  risk: 'low' | 'medium' | 'high';
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  created_at: number;
  reviewed_at: number | null;
  reviewed_by: string | null;
  decision_note: string | null;
}

export interface MemoryDecisionRow {
  id: string;
  user_id: string;
  candidate_id: string | null;
  action: string;
  actor_type: string;
  actor_id: string | null;
  before_json: string;
  after_json: string;
  undoable: number;
  created_at: number;
}

export interface MemoryDecisionOptions {
  page?: number;
  pageSize?: number;
  category?: 'all' | 'human' | 'automated' | 'manual' | 'rejected' | 'undo' | 'tool' | 'system';
  keyword?: string;
  days?: 0 | 7 | 30 | 90;
}

export interface MemoryTombstoneRow {
  id: string;
  user_id: string;
  memory_id: string;
  decision_id?: string | null;
  snapshot_json: string;
  deleted_at: number;
  restore_until: number;
  restored_at?: number | null;
}

export interface MemoryGovernanceStats {
  active: number;
  pending: number;
  autoThisWeek: number;
  restoreAvailable: number;
}

export interface MemoryGovernanceConfig {
  mode: MemoryGovernanceMode;
  notifyThreshold: number;
  candidateExpireDays: number;
  restoreDays: number;
}

export interface MemoryObservabilitySnapshot {
  generatedAt: number;
  windowDays: number;
  queue: {
    pending: number;
    running: number;
    completed: number;
    failed: number;
    due: number;
    oldestPendingAt: number | null;
    completed24h: number;
    failed24h: number;
    maxAttempts: number;
    failedJobs: Array<{
      id: string;
      conversation_id: string;
      agent_id: string | null;
      attempts: number;
      last_error: string | null;
      next_run_at: number;
      updated_at: number;
    }>;
  };
  vector: {
    enabled: boolean;
    dimension: number;
    embedded: number;
    indexed: number;
    missing: number;
    coverage: number;
  };
  recall: {
    total: number;
    withResults: number;
    zeroResults: number;
    resultRate: number;
    vectorCalls: number;
    fallbackCalls: number;
    fallbackRate: number;
    avgCandidates: number;
    avgDurationMs: number;
    p95DurationMs: number;
  };
  promptCache: {
    calls: number;
    cachedCalls: number;
    cachedCallRate: number;
    inputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    hitRate: number;
    costCny: number;
  };
  retention: {
    retentionDays: number;
    rows: number;
    oldestAt: number | null;
    lastPrunedAt: number | null;
    lastPrunedRows: number;
    nextPruneAt: number;
  };
  alerts: {
    status: 'ok' | 'ticket' | 'page';
    firing: Array<{
      id: string;
      title: string;
      severity: 'ticket' | 'page';
      firing: boolean;
      summary: string;
      runbook: string;
      value: string;
      threshold: string;
    }>;
    rules: Array<{
      id: string;
      title: string;
      severity: 'ticket' | 'page';
      firing: boolean;
      summary: string;
      runbook: string;
      value: string;
      threshold: string;
    }>;
  };
}

function readToken(): string | null {
  try {
    return localStorage.getItem('auth_token');
  } catch {
    return null;
  }
}

async function fetchJsonRaw(path: string): Promise<any> {
  const headers = buildRequestHeaders({ 'Content-Type': 'application/json' });
  if (!headers.Authorization) {
    const token = readToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(API_BASE + path, { headers });
  return res.json().catch(() => ({ error: `HTTP ${res.status}` }));
}

export const useMemoryStore = defineStore('memory', () => {
  const rows = ref<MemoryRow[]>([]);
  const total = ref(0);
  const loading = ref(false);
  const page = ref(1);
  const pageSize = ref(10);
  const dimension = ref<MemoryDimension>('profile');
  const agentId = ref<string>('');
  const keyword = ref<string>('');

  const governanceStats = ref<MemoryGovernanceStats>({
    active: 0,
    pending: 0,
    autoThisWeek: 0,
    restoreAvailable: 0,
  });
  const governanceConfig = ref<MemoryGovernanceConfig>({
    mode: 'balanced',
    notifyThreshold: 3,
    candidateExpireDays: 30,
    restoreDays: 30,
  });
  const candidates = ref<MemoryCandidateRow[]>([]);
  const candidateTotal = ref(0);
  const candidatesLoading = ref(false);
  const decisions = ref<MemoryDecisionRow[]>([]);
  const decisionTotal = ref(0);
  const decisionPage = ref(1);
  const decisionPageSize = ref(20);
  const decisionCategory = ref<MemoryDecisionOptions['category']>('all');
  const decisionKeyword = ref('');
  const decisionDays = ref<MemoryDecisionOptions['days']>(0);
  const tombstones = ref<MemoryTombstoneRow[]>([]);
  const governanceLoading = ref(false);
  const observability = ref<MemoryObservabilitySnapshot | null>(null);
  const observabilityLoading = ref(false);

  async function loadMemories(opts?: {
    dimension?: MemoryDimension;
    agentId?: string;
    keyword?: string;
    page?: number;
    pageSize?: number;
  }): Promise<MemoryListResult> {
    if (opts?.dimension !== undefined) dimension.value = opts.dimension;
    if (opts?.agentId !== undefined) agentId.value = opts.agentId;
    if (opts?.keyword !== undefined) keyword.value = opts.keyword;
    if (opts?.page !== undefined) page.value = opts.page;
    if (opts?.pageSize !== undefined) pageSize.value = opts.pageSize;

    loading.value = true;
    try {
      const params = new URLSearchParams();
      params.set('dimension', dimension.value);
      if (agentId.value) params.set('agentId', agentId.value);
      if (keyword.value.trim()) params.set('keyword', keyword.value.trim());
      params.set('page', String(page.value));
      params.set('pageSize', String(pageSize.value));
      const json = await fetchJsonRaw(`/memory/list?${params.toString()}`);
      if (json?.error) throw new Error(json.error);
      const raw = json?.data;
      rows.value = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
      total.value = Number(json?.total ?? raw?.total ?? 0);
      return { rows: rows.value, total: total.value, page: page.value, pageSize: pageSize.value };
    } finally {
      loading.value = false;
    }
  }

  async function updateMemory(id: string, patch: MemoryUpdatePatch): Promise<MemoryRow> {
    const r = await api.patch<MemoryRow>(`/memory/${id}`, patch);
    if ('error' in r) throw new Error(r.error);
    return r.data;
  }

  async function deleteMemory(id: string): Promise<{ id: string; deleted: boolean; decisionId?: string | null }> {
    const r = await api.delete<{ id: string; deleted: boolean; decisionId?: string | null }>(`/memory/${id}`);
    if ('error' in r) throw new Error(r.error);
    return r.data;
  }

  async function createMemory(body: MemoryCreateBody): Promise<MemoryRow> {
    const r = await api.post<MemoryRow>('/memory/create', body);
    if ('error' in r) throw new Error(r.error);
    return r.data;
  }

  async function loadGovernanceStats(): Promise<MemoryGovernanceStats> {
    const r = await api.get<MemoryGovernanceStats>('/memory/governance/stats');
    if ('error' in r) throw new Error(r.error);
    governanceStats.value = r.data;
    return r.data;
  }

  async function loadObservability(days = 7): Promise<MemoryObservabilitySnapshot> {
    observabilityLoading.value = true;
    try {
      const r = await api.get<MemoryObservabilitySnapshot>(`/memory/observability?days=${days}`);
      if ('error' in r) throw new Error(r.error);
      observability.value = r.data;
      return r.data;
    } finally {
      observabilityLoading.value = false;
    }
  }

  async function retryExtractJob(id: string): Promise<void> {
    const r = await api.post<{ retried: boolean; observability: MemoryObservabilitySnapshot }>(
      `/memory/extract-jobs/${id}/retry`,
      {},
    );
    if ('error' in r) throw new Error(r.error);
    observability.value = r.data.observability;
  }

  async function loadCandidates(opts: {
    status?: string;
    risk?: string;
    keyword?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<{ rows: MemoryCandidateRow[]; total: number }> {
    candidatesLoading.value = true;
    try {
      const params = new URLSearchParams();
      params.set('status', opts.status || 'pending');
      if (opts.risk) params.set('risk', opts.risk);
      if (opts.keyword?.trim()) params.set('keyword', opts.keyword.trim());
      params.set('page', String(opts.page || 1));
      params.set('limit', String(opts.limit || 50));
      const json = await fetchJsonRaw(`/memory/candidates?${params.toString()}`);
      if (json?.error) throw new Error(json.error);
      candidates.value = Array.isArray(json?.data) ? json.data : [];
      candidateTotal.value = Number(json?.total || 0);
      return { rows: candidates.value, total: candidateTotal.value };
    } finally {
      candidatesLoading.value = false;
    }
  }

  async function decideCandidate(
    id: string,
    decision: 'approve' | 'reject',
    opts: { content?: string; note?: string } = {},
  ): Promise<any> {
    const r = await api.post<any>(`/memory/candidates/${id}/decision`, { decision, ...opts });
    if ('error' in r) throw new Error(r.error);
    await Promise.all([loadCandidates(), loadGovernanceStats()]);
    return (r as any).data;
  }

  async function decideCandidates(ids: string[], decision: 'approve' | 'reject', note = ''): Promise<any> {
    const r = await api.post<any>('/memory/candidates/bulk-decision', { ids, decision, note });
    if ('error' in r) throw new Error(r.error);
    await Promise.all([loadCandidates(), loadGovernanceStats()]);
    return (r as any).data;
  }

  async function loadGovernanceConfig(): Promise<MemoryGovernanceConfig> {
    const r = await api.get<MemoryGovernanceConfig>('/memory/governance-config');
    if ('error' in r) throw new Error(r.error);
    governanceConfig.value = r.data;
    return r.data;
  }

  async function updateGovernanceConfig(patch: Partial<MemoryGovernanceConfig>): Promise<MemoryGovernanceConfig> {
    const r = await api.patch<MemoryGovernanceConfig>('/memory/governance-config', patch);
    if ('error' in r) throw new Error(r.error);
    governanceConfig.value = r.data;
    return r.data;
  }

  async function loadDecisions(opts: MemoryDecisionOptions = {}): Promise<void> {
    if (opts.page !== undefined) decisionPage.value = Math.max(opts.page, 1);
    if (opts.pageSize !== undefined) decisionPageSize.value = Math.min(Math.max(opts.pageSize, 1), 100);
    if (opts.category !== undefined) decisionCategory.value = opts.category;
    if (opts.keyword !== undefined) decisionKeyword.value = opts.keyword;
    if (opts.days !== undefined) decisionDays.value = opts.days;
    governanceLoading.value = true;
    try {
      const params = new URLSearchParams();
      params.set('page', String(decisionPage.value));
      params.set('pageSize', String(decisionPageSize.value));
      params.set('category', decisionCategory.value || 'all');
      if (decisionKeyword.value.trim()) params.set('keyword', decisionKeyword.value.trim());
      params.set('days', String(decisionDays.value || 0));
      const json = await fetchJsonRaw(`/memory/decisions?${params.toString()}`);
      if (json?.error) throw new Error(json.error);
      decisions.value = Array.isArray(json?.data) ? json.data : [];
      decisionTotal.value = Number(json?.total || 0);
    } finally {
      governanceLoading.value = false;
    }
  }

  async function undoDecision(id: string): Promise<void> {
    const r = await api.post<any>(`/memory/decisions/${id}/undo`, {});
    if ('error' in r) throw new Error(r.error);
    await Promise.all([loadDecisions(), loadGovernanceStats()]);
  }

  async function loadTombstones(): Promise<void> {
    const json = await fetchJsonRaw('/memory/tombstones');
    if (json?.error) throw new Error(json.error);
    tombstones.value = Array.isArray(json?.data) ? json.data : [];
  }

  async function restoreTombstone(id: string): Promise<void> {
    const r = await api.post<any>(`/memory/tombstones/${id}/restore`, {});
    if ('error' in r) throw new Error(r.error);
    await Promise.all([loadTombstones(), loadGovernanceStats(), loadMemories()]);
  }

  const dreamLog = ref<any[]>([]);
  const dreamTotal = ref(0);
  const dreamRunning = ref(false);
  const dreamConfig = ref<{ enabled: boolean; hour: number }>({ enabled: true, hour: 2.5 });

  async function runDreaming(): Promise<any> {
    dreamRunning.value = true;
    try {
      const r = await api.post<any>('/memory/dream-run', {});
      if ('error' in r) throw new Error((r as any).error);
      await Promise.all([loadCandidates(), loadGovernanceStats()]);
      return (r as any).data;
    } finally {
      dreamRunning.value = false;
    }
  }

  async function loadDreamLog(pageNo = 1, size = 10): Promise<void> {
    const json = await fetchJsonRaw(`/memory/dream-log?page=${pageNo}&pageSize=${size}`);
    if (json?.error) throw new Error(json.error);
    dreamLog.value = json?.data || [];
    dreamTotal.value = Number(json?.total ?? 0);
  }

  async function loadDreamConfig(): Promise<void> {
    const json = await fetchJsonRaw('/memory/dream-config');
    if (json?.error) throw new Error(json.error);
    if (json?.data) dreamConfig.value = json.data;
  }

  async function updateDreamConfig(patch: { enabled?: boolean; hour?: number }): Promise<void> {
    const r = await api.patch<{ enabled: boolean; hour: number }>('/memory/dream-config', patch);
    if ('error' in r) throw new Error(r.error);
    dreamConfig.value = (r as any).data;
  }

  return {
    rows,
    total,
    loading,
    page,
    pageSize,
    dimension,
    agentId,
    keyword,
    governanceStats,
    governanceConfig,
    candidates,
    candidateTotal,
    candidatesLoading,
    decisions,
    decisionTotal,
    decisionPage,
    decisionPageSize,
    decisionCategory,
    decisionKeyword,
    decisionDays,
    tombstones,
    governanceLoading,
    observability,
    observabilityLoading,
    loadMemories,
    updateMemory,
    deleteMemory,
    createMemory,
    loadGovernanceStats,
    loadObservability,
    retryExtractJob,
    loadCandidates,
    decideCandidate,
    decideCandidates,
    loadGovernanceConfig,
    updateGovernanceConfig,
    loadDecisions,
    undoDecision,
    loadTombstones,
    restoreTombstone,
    dreamLog,
    dreamTotal,
    dreamRunning,
    dreamConfig,
    runDreaming,
    loadDreamLog,
    loadDreamConfig,
    updateDreamConfig,
  };
});
