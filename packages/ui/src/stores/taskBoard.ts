// 任务看板 store（议题层）—— 服务端存储，UI 只做展示与触发。
//
// ★ 乐观锁：所有写操作都带 expectedVersion；服务端 409 时这里统一抛可读错误并**重新拉取**，
//   绝不拿旧 version 硬重试（否则等于绕过并发保护）。
// ★ 实时：订阅 /api/task-board/stream；收到 connected 帧（含断线重连）做一次全量刷新，
//   业务事件只做节流刷新 —— 断线期间漏掉的变更靠重连那次全量补齐。
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api, API_BASE, buildRequestHeaders } from '../api/client';
import { consumeSseStream, parseSseJson } from '../utils/sse';

export type BoardIssueStatus =
  | 'backlog'
  | 'todo'
  | 'in_progress'
  | 'in_review'
  | 'blocked'
  | 'done'
  | 'canceled';

export type BoardIssuePriority = 'low' | 'medium' | 'high' | 'urgent';
export type BoardRelationType = 'parent' | 'blocks' | 'related';
export type BoardCommentKind = 'note' | 'requirement' | 'verification';

/** 七列顺序即工作流顺序；标签与上游一致 */
export const BOARD_COLUMNS: Array<{ key: BoardIssueStatus; label: string }> = [
  { key: 'backlog', label: '待立项' },
  { key: 'todo', label: '等待认领' },
  { key: 'in_progress', label: '处理中' },
  { key: 'in_review', label: '等你确认' },
  { key: 'blocked', label: '遇到阻碍' },
  { key: 'done', label: '完成' },
  { key: 'canceled', label: '取消' },
];

export const BOARD_PRIORITY_LABELS: Record<BoardIssuePriority, string> = {
  low: '低',
  medium: '中',
  high: '高',
  urgent: '紧急',
};

export interface BoardProject {
  id: string;
  userId: string;
  spaceId: string | null;
  name: string;
  issuePrefix: string;
  issueSeq: number;
  readme: string;
  defaultAgentId: string | null;
  automation: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface BoardIssue {
  id: string;
  projectId: string;
  userId: string;
  identifier: string;
  title: string;
  description: string;
  status: BoardIssueStatus;
  priority: BoardIssuePriority;
  labels: string[];
  assigneeAgentId: string | null;
  startAt: number | null;
  dueAt: number | null;
  version: number;
  conversationId: string | null;
  agentId: string | null;
  workspacePath: string | null;
  gitBranch: string | null;
  worktreePath: string | null;
  claimedAt: number | null;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface BoardComment {
  id: string;
  issueId: string;
  authorKind: 'user' | 'agent';
  kind: BoardCommentKind;
  body: string;
  verification: { changes?: string; verified?: string; unverified?: string; risks?: string } | null;
  conversationId: string | null;
  createdAt: number;
}

export interface BoardActivity {
  id: string;
  issueId: string;
  actorKind: 'user' | 'agent';
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  detail: Record<string, unknown>;
  createdAt: number;
}

export interface BoardRelationsView {
  parent: BoardIssue[];
  children: BoardIssue[];
  blockedBy: BoardIssue[];
  blocks: BoardIssue[];
  related: BoardIssue[];
}

export interface BoardAttachment {
  id: string;
  issueId: string;
  fileId: string;
  name: string;
  path: string;
  category: string;
  mimeType: string | null;
  size: number;
  conversationId: string;
  createdAt: number;
}

export interface BoardIssueDetail {
  issue: BoardIssue;
  comments: BoardComment[];
  relations: BoardRelationsView;
  activity: BoardActivity[];
  attachments: BoardAttachment[];
}

export interface BoardExportData {
  version: number;
  exportedAt: number;
  project: { name: string; issuePrefix: string; readme: string; spaceId: string | null };
  issues: unknown[];
}

export interface BoardAutoClaimConfig {
  enabled: boolean;
  agentId?: string;
  platformId?: string;
  modelId?: string;
  permissionMode?: string;
  maxPerTick?: number;
  workspacePath?: string;
}

function isError(r: unknown): r is { error: string; status?: number } {
  return !!r && typeof r === 'object' && 'error' in (r as Record<string, unknown>);
}

/** 统一错误出口：409 = 版本冲突（并发），提示用户并刷新，不静默重试 */
async function unwrap<T>(r: unknown, fallback: string): Promise<T> {
  if (isError(r)) {
    if (r.status === 409) throw new Error('议题已被其它客户端修改，已重新读取，请再试一次');
    throw new Error(r.error || fallback);
  }
  return (r as { data: T }).data;
}

export const useTaskBoardStore = defineStore('taskBoard', () => {
  const projects = ref<BoardProject[]>([]);
  const issues = ref<BoardIssue[]>([]);
  const activeProjectId = ref<string>('');
  const detail = ref<BoardIssueDetail | null>(null);
  const loading = ref(false);
  const streaming = ref(false);

  let streamAbort: AbortController | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  const activeProject = computed(() => projects.value.find((p) => p.id === activeProjectId.value) || null);

  const columns = computed(() =>
    BOARD_COLUMNS.map((col) => ({
      ...col,
      issues: issues.value.filter((issue) => issue.status === col.key),
    })),
  );

  async function loadProjects(): Promise<void> {
    const r = await api.get<BoardProject[]>('/task-board/projects');
    projects.value = await unwrap<BoardProject[]>(r, '读取看板项目失败');
    if (!activeProjectId.value && projects.value.length) {
      activeProjectId.value = projects.value[0].id;
    }
  }

  async function createProject(input: { name: string; spaceId?: string | null; readme?: string }): Promise<BoardProject> {
    const r = await api.post<BoardProject>('/task-board/projects', input);
    const project = await unwrap<BoardProject>(r, '创建看板项目失败');
    projects.value.unshift(project);
    activeProjectId.value = project.id;
    return project;
  }

  async function updateProject(projectId: string, patch: Record<string, unknown>): Promise<BoardProject> {
    const r = await api.patch<BoardProject>(`/task-board/projects/${encodeURIComponent(projectId)}`, patch);
    const project = await unwrap<BoardProject>(r, '更新看板项目失败');
    const index = projects.value.findIndex((p) => p.id === project.id);
    if (index >= 0) projects.value[index] = project;
    return project;
  }

  async function loadIssues(): Promise<void> {
    loading.value = true;
    try {
      const query = activeProjectId.value ? `?projectId=${encodeURIComponent(activeProjectId.value)}` : '';
      const r = await api.get<BoardIssue[]>(`/task-board/issues${query}`);
      issues.value = await unwrap<BoardIssue[]>(r, '读取议题失败');
    } finally {
      loading.value = false;
    }
  }

  async function createIssue(input: {
    projectId: string;
    title: string;
    description?: string;
    status?: BoardIssueStatus;
    priority?: BoardIssuePriority;
    labels?: string[];
  }): Promise<BoardIssue> {
    const r = await api.post<BoardIssue>('/task-board/issues', input);
    const issue = await unwrap<BoardIssue>(r, '创建议题失败');
    issues.value.unshift(issue);
    return issue;
  }

  async function openIssue(id: string): Promise<BoardIssueDetail> {
    const [detailRes, attachmentsRes] = await Promise.all([
      api.get<Omit<BoardIssueDetail, 'attachments'>>(`/task-board/issues/${encodeURIComponent(id)}`),
      api.get<BoardAttachment[]>(`/task-board/issues/${encodeURIComponent(id)}/attachments`),
    ]);
    const base = await unwrap<Omit<BoardIssueDetail, 'attachments'>>(detailRes, '读取议题详情失败');
    const attachments = isError(attachmentsRes) ? [] : (attachmentsRes as { data: BoardAttachment[] }).data;
    detail.value = { ...base, attachments };
    return detail.value;
  }

  function closeIssue(): void {
    detail.value = null;
  }

  /** 写操作统一收口：成功后同步列表与详情；409 时重新拉取再抛错 */
  async function mutate<T>(run: () => Promise<T>, refreshDetailId?: string): Promise<T> {
    try {
      const result = await run();
      await loadIssues();
      if (refreshDetailId) await openIssue(refreshDetailId);
      return result;
    } catch (error) {
      await loadIssues().catch(() => { /* 刷新失败不覆盖原始错误 */ });
      if (refreshDetailId) await openIssue(refreshDetailId).catch(() => { /* 同上 */ });
      throw error;
    }
  }

  async function patchIssue(id: string, patch: Record<string, unknown>, expectedVersion: number): Promise<BoardIssue> {
    return mutate(async () => {
      const r = await api.patch<BoardIssue>(`/task-board/issues/${encodeURIComponent(id)}`, { ...patch, expectedVersion });
      return unwrap<BoardIssue>(r, '更新议题失败');
    }, id);
  }

  async function moveIssue(id: string, status: BoardIssueStatus, expectedVersion: number): Promise<BoardIssue> {
    return mutate(async () => {
      const r = await api.post<BoardIssue>(`/task-board/issues/${encodeURIComponent(id)}/move`, { status, expectedVersion });
      return unwrap<BoardIssue>(r, '流转议题失败');
    }, id);
  }

  /** 用户验收：唯一能置为完成的入口 */
  async function acceptIssue(id: string, expectedVersion: number, note?: string): Promise<BoardIssue> {
    return mutate(async () => {
      const r = await api.post<BoardIssue>(`/task-board/issues/${encodeURIComponent(id)}/accept`, { expectedVersion, note });
      return unwrap<BoardIssue>(r, '验收失败');
    }, id);
  }

  async function addComment(
    id: string,
    input: { kind?: BoardCommentKind; body: string; verification?: BoardComment['verification'] },
  ): Promise<BoardComment> {
    return mutate(async () => {
      const r = await api.post<BoardComment>(`/task-board/issues/${encodeURIComponent(id)}/comments`, input);
      return unwrap<BoardComment>(r, '评论失败');
    }, id);
  }

  async function addRelation(fromId: string, toId: string, type: BoardRelationType): Promise<void> {
    await mutate(async () => {
      const r = await api.post(`/task-board/issues/${encodeURIComponent(fromId)}/relations`, { toIssueId: toId, type });
      await unwrap(r, '建立关系失败');
    }, fromId);
  }

  async function removeRelation(relationId: string, refreshIssueId?: string): Promise<void> {
    await mutate(async () => {
      const r = await api.delete(`/task-board/relations/${encodeURIComponent(relationId)}`);
      await unwrap(r, '删除关系失败');
    }, refreshIssueId);
  }

  /** 附件：复用会话产物（conversation_file），看板只做关联 */
  async function attachFile(issueId: string, fileId: string): Promise<BoardAttachment> {
    return mutate(async () => {
      const r = await api.post<BoardAttachment>(`/task-board/issues/${encodeURIComponent(issueId)}/attachments`, {
        conversationFileId: fileId,
      });
      return unwrap<BoardAttachment>(r, '挂附件失败');
    }, issueId);
  }

  async function detachAttachment(attachmentId: string, issueId: string): Promise<void> {
    await mutate(async () => {
      const r = await api.delete(`/task-board/attachments/${encodeURIComponent(attachmentId)}`);
      await unwrap(r, '摘掉附件失败');
    }, issueId);
  }

  /** 议题绑定的会话里的产物文件（供"挂附件"下拉选） */
  async function listConversationFiles(conversationId: string): Promise<Array<{ id: string; name: string; path: string; size: number }>> {
    const r = await api.get<Array<{ id: string; name: string; path: string; size: number }>>(
      `/conversations/${encodeURIComponent(conversationId)}/files`,
    );
    if (isError(r)) return [];
    return (r as { data: Array<{ id: string; name: string; path: string; size: number }> }).data || [];
  }

  /** 为议题创建独立 worktree（接现有 git_worktree 能力），并把分支/目录写回议题 */
  async function bindWorktree(
    id: string,
    input: { repo?: string; branch?: string; base?: string; path?: string },
    expectedVersion?: number,
  ): Promise<BoardIssue> {
    return mutate(async () => {
      const r = await api.post<BoardIssue>(`/task-board/issues/${encodeURIComponent(id)}/bind-worktree`, {
        ...input,
        expectedVersion,
      });
      return unwrap<BoardIssue>(r, '绑定 worktree 失败');
    }, id);
  }

  async function exportProject(projectId: string): Promise<BoardExportData> {
    const r = await api.get<BoardExportData>(`/task-board/projects/${encodeURIComponent(projectId)}/export`);
    return unwrap<BoardExportData>(r, '导出失败');
  }

  async function importProject(projectId: string, data: unknown): Promise<{ project: BoardProject; imported: number }> {
    const r = await api.post<{ project: BoardProject; imported: number }>(
      `/task-board/projects/${encodeURIComponent(projectId)}/import`,
      { data },
    );
    const result = await unwrap<{ project: BoardProject; imported: number }>(r, '导入失败');
    await loadProjects();
    activeProjectId.value = result.project.id;
    await loadIssues();
    return result;
  }

  /** 「在新对话打开」：建会话并把议题绑上去（不改状态、不算认领） */
  async function openInNewConversation(
    id: string,
    opts: { agentId?: string; permissionMode?: string; mode?: string } = {},
  ): Promise<{ conversationId: string; issue: BoardIssue }> {
    const r = await api.post<{ conversationId: string; issue: BoardIssue }>(
      `/task-board/issues/${encodeURIComponent(id)}/open-conversation`,
      opts,
    );
    const data = await unwrap<{ conversationId: string; issue: BoardIssue }>(r, '打开新对话失败');
    await loadIssues();
    return data;
  }

  async function refreshAll(): Promise<void> {
    await loadProjects();
    await loadIssues();
    if (detail.value) await openIssue(detail.value.issue.id).catch(() => { /* 议题可能已被归档 */ });
  }

  function scheduleRefresh(): void {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void refreshAll().catch(() => { /* 下一次事件会再试 */ });
    }, 300);
  }

  /** 订阅看板变更流；断线后 3s 重连，重连时服务端先发 connected → 全量刷新 */
  function startStream(): void {
    if (streamAbort) return;
    streaming.value = true;
    const ac = new AbortController();
    streamAbort = ac;
    void (async () => {
      try {
        for (;;) {
          if (ac.signal.aborted) return;
          try {
            const resp = await fetch(`${API_BASE}/task-board/stream`, {
              headers: buildRequestHeaders(),
              signal: ac.signal,
            });
            if (!resp.ok || !resp.body) throw new Error('SSE 连接失败');
            await consumeSseStream(resp.body, (payload) => {
              const event = parseSseJson<{ type?: string }>(payload);
              if (!event) return;
              // connected = 握手或重连成功：断线期间可能漏事件，必须全量补齐
              if (event.type === 'connected') void refreshAll().catch(() => { /* 忽略 */ });
              else scheduleRefresh();
            });
          } catch {
            if (ac.signal.aborted) return;
          }
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      } finally {
        streaming.value = false;
      }
    })();
  }

  function stopStream(): void {
    streamAbort?.abort();
    streamAbort = null;
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
  }

  /** 删除看板项目（连同议题 / 评论 / 关系 / 附件） */
  async function deleteProject(projectId: string): Promise<void> {
    const r = await api.delete(`/task-board/projects/${encodeURIComponent(projectId)}`);
    await unwrap(r, '删除看板项目失败');
    projects.value = projects.value.filter((p) => p.id !== projectId);
    if (activeProjectId.value === projectId) {
      activeProjectId.value = projects.value[0]?.id || '';
      issues.value = [];
      closeIssue();
    }
  }

  return {
    projects,
    issues,
    activeProjectId,
    activeProject,
    detail,
    loading,
    streaming,
    columns,
    loadProjects,
    createProject,
    updateProject,
    deleteProject,
    loadIssues,
    createIssue,
    openIssue,
    closeIssue,
    patchIssue,
    moveIssue,
    acceptIssue,
    addComment,
    addRelation,
    removeRelation,
    attachFile,
    detachAttachment,
    listConversationFiles,
    bindWorktree,
    exportProject,
    importProject,
    openInNewConversation,
    refreshAll,
    startStream,
    stopStream,
  };
});
