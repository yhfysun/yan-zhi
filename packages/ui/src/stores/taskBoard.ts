// 任务看板 store —— 项目（看板）/ 议题（卡片）/ 评论 / 关系 / 附件 / 活动记录
// 服务端是唯一事实源：所有写操作走 /api/task-board/*，写完就地刷新「列表 + 当前详情」。
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { API_BASE, api, withMediaAuthQuery } from '../api/client';
import { agentJobsApi } from '../api/agent-jobs';

export type BoardIssueStatus = 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'done' | 'canceled';
export type BoardIssuePriority = 'low' | 'medium' | 'high' | 'urgent';
export type BoardRelationType = 'blocks' | 'parent' | 'related';
export type BoardCommentKind = 'note' | 'requirement' | 'verification' | 'agent_result';
export type BoardActorKind = 'user' | 'agent';

/** 看板列（顺序即泳道顺序）。canceled 是终态，不单独占一列，只在列表里可见。 */
export const BOARD_COLUMNS: Array<{ key: BoardIssueStatus; label: string }> = [
  { key: 'todo', label: '等待认领' },
  { key: 'in_progress', label: '处理中' },
  { key: 'in_review', label: '等你确认' },
  { key: 'blocked', label: '遇到阻碍' },
  { key: 'done', label: '完成' },
];

export const BOARD_PRIORITY_LABELS: Record<BoardIssuePriority, string> = {
  low: '低',
  medium: '中',
  high: '高',
  urgent: '紧急',
};

export const BOARD_STATUS_LABELS: Record<BoardIssueStatus, string> = {
  todo: '等待认领',
  in_progress: '处理中',
  in_review: '等你确认',
  blocked: '遇到阻碍',
  done: '完成',
  canceled: '已取消',
};

export const BOARD_COMMENT_KIND_LABELS: Record<BoardCommentKind, string> = {
  note: '备注',
  requirement: '补充需求',
  verification: '验证记录',
  agent_result: 'AI 结果',
};

export type BoardFormFieldType = 'text' | 'textarea' | 'number' | 'date' | 'select' | 'checkbox';

export interface BoardFormField {
  key: string;
  label: string;
  type: BoardFormFieldType;
  required?: boolean;
  options?: string[];
}

export interface BoardFormTemplate {
  id: string;
  name: string;
  fields: BoardFormField[];
}

export interface BoardAutoApprove {
  enabled: boolean;
  field: string;
  op: 'eq' | 'gt' | 'lt' | 'contains';
  value: string;
}

export type BoardNodeType = 'approver' | 'cc' | 'condition';
export type BoardApproverMode = 'any' | 'all' | 'sequential';
export type BoardNodeAuto = 'manual' | 'approve' | 'reject';

export interface BoardFlowNode {
  id: string;
  type: BoardNodeType;
  name: string;
  approvers: BoardAssignee[];
  mode: BoardApproverMode;
  auto: BoardNodeAuto;
  formId?: string;
  /** 条件节点：多分支（命中即跳转到 target 节点） */
  branches?: BoardFlowBranch[];
  /** 条件节点：全不命中时的兜底跳转 */
  elseTarget?: string;
  /** 驳回后：结束 or 重启整条流程（循环） */
  onReject?: 'end' | 'restart';
  /** 该节点可见表单字段（空 = 全部） */
  formReadFields?: string[];
  /** 该节点可编辑表单字段（空 = 只读） */
  formEditFields?: string[];
  /** 超时小时数（0/空 = 不限时） */
  timeoutHours?: number;
  /** 超时动作 */
  timeoutAction?: 'remind' | 'approve' | 'reject';
  condition?: { field: string; op: 'eq' | 'gt' | 'lt' | 'contains'; value: string };
  autoApprove?: BoardAutoApprove;
}

export interface BoardWorkflow {
  nodes: BoardFlowNode[];
  forms: BoardFormTemplate[];
  /** 驳回重启的最大轮次 */
  maxRounds: number;
}

export interface BoardProject {
  id: string;
  name: string;
  key: string;
  readme: string;
  automation: Record<string, unknown>;
  /** 项目级审批模板：议题转「等你确认」时自动挂上 */
  workflow: BoardWorkflow;
  createdAt: number;
  updatedAt: number;
}

export interface BoardIssue {
  id: string;
  projectId: string;
  number: number;
  identifier: string;
  title: string;
  description: string;
  status: BoardIssueStatus;
  priority: BoardIssuePriority;
  assigneeAgentId: string | null;
  labels: string[];
  startAt: number | null;
  dueAt: number | null;
  version: number;
  workspacePath: string | null;
  gitBranch: string | null;
  worktreePath: string | null;
  conversationId: string | null;
  /** 任务 / 缺陷（测试打回自动生成的 Bug 单） */
  issueType: 'task' | 'bug';
  /** 受派人：人 + 智能体，可多人 */
  assignees: BoardAssignee[];
  parentIssueId: string | null;
  createdAt: number;
  updatedAt: number;
}

export type BoardAssigneeKind = 'user' | 'agent' | 'role' | 'org' | 'orgLeader' | 'manager' | 'managerChain';

export interface BoardAssignee {
  id: string;
  kind: BoardAssigneeKind;
  name: string;
  /** 连续多级上级：向上取几级 */
  levels?: number;
}

export interface BoardFlowBranch {
  id: string;
  name: string;
  field: string;
  op: 'eq' | 'gt' | 'lt' | 'contains';
  value: string;
  target: string;
}

export interface BoardApproval {
  id: string;
  issueId: string;
  step: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedBy: string;
  approvers: BoardAssignee[];
  decidedBy: string;
  comment: string;
  /** 绑定的表单模板 id（可空） */
  formId: string | null;
  /** 发起人填的表单数据 */
  formData: Record<string, unknown> | null;
  /** 该节点可见字段（空 = 全部） */
  readFields: string[];
  /** 该节点可编辑字段（空 = 只读） */
  editFields: string[];
  /** 多人审批方式 */
  mode: BoardApproverMode;
  /** 已表态的审批人 id */
  decided: string[];
  /** 超时时间戳（null = 不限时） */
  timeoutAt: number | null;
  timeoutAction: 'remind' | 'approve' | 'reject' | null;
  createdAt: number;
  decidedAt: number | null;
}

export interface BoardComment {
  id: string;
  issueId: string;
  kind: BoardCommentKind;
  body: string;
  authorKind: BoardActorKind;
  verification: { changes?: string; verified?: string; unverified?: string; risks?: string } | null;
  createdAt: number;
}

export interface BoardAttachment {
  id: string;
  issueId: string;
  fileId: string;
  name: string;
  path: string;
  createdAt: number;
}

export interface BoardActivity {
  id: string;
  issueId: string;
  actorKind: BoardActorKind;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  createdAt: number;
}

export interface BoardIssueDetail {
  issue: BoardIssue;
  relations: { blockedBy: BoardIssue[]; parent: BoardIssue[] };
  attachments: BoardAttachment[];
  comments: BoardComment[];
  activity: BoardActivity[];
  approvals: BoardApproval[];
  /** 由这条议题引出的缺陷单 */
  bugs: BoardIssue[];
}

export interface BoardNotification {
  id: string;
  issueId: string | null;
  kind: 'assigned' | 'review' | 'rejected' | 'approval' | 'approval_result' | 'claimed' | 'bug' | 'cc'
    | 'ai_review' | 'ai_blocked' | 'ai_failed';
  title: string;
  body: string;
  readAt: number | null;
  createdAt: number;
}

export interface BoardExportData {
  version: number;
  exportedAt: number;
  project: { name: string; key: string; readme: string; automation: Record<string, unknown> };
  issues: Array<BoardIssue & { comments?: BoardComment[]; blockedBy?: string[]; parent?: string[] }>;
}

/**
 * apiFetch 的错误是「带 error 字段的结果对象」而不是抛异常（见 api/client.ts），
 * 这里统一拆包：有 error 就抛出可读中文，视图层 catch 后直接 ElMessage.error(e.message)。
 */
async function unwrap<T>(request: Promise<{ data: T } | { error?: string }>): Promise<T> {
  const result = await request;
  if (result && typeof result === 'object' && 'error' in result && !('data' in result)) {
    throw new Error((result as { error?: string }).error || '看板请求失败');
  }
  return (result as { data: T }).data;
}

let stream: EventSource | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

export const useTaskBoardStore = defineStore('taskBoard', () => {
  const projects = ref<BoardProject[]>([]);
  const issues = ref<BoardIssue[]>([]);
  const aiMarkers = ref<Record<string, string>>({});
  const activeProjectId = ref('');
  const detail = ref<BoardIssueDetail | null>(null);
  const loading = ref(false);
  const streaming = ref(false);

  const activeProject = computed(() => projects.value.find((p) => p.id === activeProjectId.value) || null);

  async function loadProjects(): Promise<void> {
    projects.value = await unwrap(api.get<BoardProject[]>('/task-board/projects'));
    if (!activeProjectId.value || !projects.value.some((p) => p.id === activeProjectId.value)) {
      activeProjectId.value = projects.value[0]?.id || '';
    }
  }

  async function loadIssues(): Promise<void> {
    if (!activeProjectId.value) {
      issues.value = [];
      aiMarkers.value = {};
      return;
    }
    issues.value = await unwrap(api.get<BoardIssue[]>(`/task-board/projects/${activeProjectId.value}/issues`));
    try {
      const result = await agentJobsApi.issueMarkers(issues.value.map((issue) => issue.id));
      aiMarkers.value = result && typeof result === 'object' && 'data' in result
        ? result.data?.markers || {}
        : {};
    } catch {
      aiMarkers.value = {};
    }
  }

  async function refreshAll(): Promise<void> {
    loading.value = true;
    try {
      await loadProjects();
      await loadIssues();
      if (detail.value && activeProjectId.value && detail.value.issue.projectId !== activeProjectId.value) {
        detail.value = null;
      }
    } finally {
      loading.value = false;
    }
  }

  async function openIssue(issueId: string): Promise<void> {
    detail.value = await unwrap(api.get<BoardIssueDetail>(`/task-board/issues/${issueId}`));
  }

  function closeIssue(): void {
    detail.value = null;
  }

  async function createProject(input: { name: string; readme?: string }): Promise<BoardProject> {
    const project = await unwrap(api.post<BoardProject>('/task-board/projects', input));
    await loadProjects();
    activeProjectId.value = project.id;
    await loadIssues();
    return project;
  }

  async function updateProject(
    projectId: string,
    patch: { name?: string; readme?: string; automation?: Record<string, unknown>; workflow?: BoardWorkflow },
  ): Promise<BoardProject> {
    const project = await unwrap(api.patch<BoardProject>(`/task-board/projects/${projectId}`, patch));
    await loadProjects();
    return project;
  }

  async function deleteProject(projectId: string): Promise<void> {
    await unwrap(api.delete(`/task-board/projects/${projectId}`));
    detail.value = null;
    await loadProjects();
    await loadIssues();
  }

  async function createIssue(input: {
    projectId: string;
    title: string;
    description?: string;
    status?: BoardIssueStatus;
    priority?: BoardIssuePriority;
    labels?: string[];
    startAt?: number | null;
    dueAt?: number | null;
  }): Promise<BoardIssue> {
    const issue = await unwrap(api.post<BoardIssue>('/task-board/issues', input));
    await loadIssues();
    return issue;
  }

  async function patchDetail(issue: BoardIssue): Promise<void> {
    if (detail.value?.issue.id === issue.id) await openIssue(issue.id);
    await loadIssues();
  }

  async function patchIssue(issueId: string, patch: Record<string, unknown>, version?: number): Promise<BoardIssue> {
    const issue = await unwrap(api.patch<BoardIssue>(`/task-board/issues/${issueId}`, { ...patch, version }));
    await patchDetail(issue);
    return issue;
  }

  /** 认领：人工入口（工具面走 api_board_issue_claim，同一套闸门） */
  async function claimIssue(
    issueId: string,
    input: {
      agentId?: string;
      conversationId?: string;
      workspacePath?: string;
      version?: number;
      assignee?: { id: string; kind: 'user' | 'agent'; name?: string };
    },
  ): Promise<BoardIssue> {
    const issue = await unwrap(api.post<BoardIssue>(`/task-board/issues/${issueId}/claim`, input));
    await patchDetail(issue);
    return issue;
  }

  async function moveIssue(issueId: string, status: BoardIssueStatus, version?: number): Promise<BoardIssue> {
    const issue = await unwrap(api.post<BoardIssue>(`/task-board/issues/${issueId}/move`, { status, version }));
    await patchDetail(issue);
    return issue;
  }

  async function acceptIssue(issueId: string, version?: number): Promise<BoardIssue> {
    const issue = await unwrap(api.post<BoardIssue>(`/task-board/issues/${issueId}/accept`, { version }));
    await patchDetail(issue);
    return issue;
  }

  async function addComment(
    issueId: string,
    input: { kind: BoardCommentKind; body: string; verification?: BoardComment['verification'] },
  ): Promise<BoardComment> {
    const comment = await unwrap(api.post<BoardComment>(`/task-board/issues/${issueId}/comments`, input));
    if (detail.value?.issue.id === issueId) await openIssue(issueId);
    return comment;
  }

  async function addRelation(fromIssueId: string, toIssueId: string, type: BoardRelationType): Promise<void> {
    await unwrap(api.post('/task-board/relations', { fromIssueId, toIssueId, type }));
    if (detail.value) await openIssue(detail.value.issue.id);
  }

  async function attachFile(issueId: string, fileId: string): Promise<BoardAttachment> {
    const attachment = await unwrap(
      api.post<BoardAttachment>(`/task-board/issues/${issueId}/attachments`, { fileId }),
    );
    if (detail.value?.issue.id === issueId) await openIssue(issueId);
    return attachment;
  }

  async function detachAttachment(attachmentId: string, issueId: string): Promise<void> {
    await unwrap(api.delete(`/task-board/issues/${issueId}/attachments/${attachmentId}`));
    if (detail.value?.issue.id === issueId) await openIssue(issueId);
  }

  async function bindWorktree(
    issueId: string,
    input: { branch?: string; worktreePath?: string; workspacePath?: string },
    version?: number,
  ): Promise<BoardIssue> {
    const issue = await unwrap(
      api.post<BoardIssue>(`/task-board/issues/${issueId}/worktree`, { ...input, version }),
    );
    await patchDetail(issue);
    return issue;
  }

  async function listConversationFiles(
    conversationId: string,
  ): Promise<Array<{ id: string; name: string; path: string; size: number }>> {
    return unwrap(api.get(`/task-board/conversations/${conversationId}/files`));
  }

  async function openInNewConversation(issueId: string): Promise<{ conversationId: string }> {
    const result = await unwrap(
      api.post<{ conversationId: string }>(`/task-board/issues/${issueId}/conversation`),
    );
    await loadIssues();
    return result;
  }

  async function exportProject(projectId: string): Promise<BoardExportData> {
    return unwrap(api.get<BoardExportData>(`/task-board/projects/${projectId}/export`));
  }

  async function importProject(
    projectId: string,
    data: unknown,
  ): Promise<{ imported: number; project: BoardProject }> {
    const result = await unwrap(
      api.post<{ imported: number; project: BoardProject }>(`/task-board/projects/${projectId}/import`, { data }),
    );
    await loadProjects();
    activeProjectId.value = result.project.id;
    await loadIssues();
    return result;
  }

  // ── 任务分派 / 转测试 / 打回 / 审批 ──

  async function loadAssignableActors(): Promise<{
    users: BoardAssignee[];
    agents: BoardAssignee[];
    roles: BoardAssignee[];
    orgs: BoardAssignee[];
  }> {
    return unwrap(api.get('/task-board/assignable'));
  }

  async function assignIssue(
    issueId: string,
    assignees: BoardAssignee[],
    version?: number,
  ): Promise<BoardIssue> {
    const issue = await unwrap(
      api.post<BoardIssue>(`/task-board/issues/${issueId}/assign`, { assignees, version }),
    );
    await patchDetail(issue);
    return issue;
  }

  async function submitForReview(
    issueId: string,
    reviewer?: BoardAssignee,
    version?: number,
  ): Promise<BoardIssue> {
    const issue = await unwrap(
      api.post<BoardIssue>(`/task-board/issues/${issueId}/review`, { reviewer, version }),
    );
    await patchDetail(issue);
    return issue;
  }

  async function rejectToDev(
    issueId: string,
    input: { reason: string; dev?: BoardAssignee; createBug?: boolean; version?: number },
  ): Promise<{ issue: BoardIssue; bug: BoardIssue | null }> {
    const result = await unwrap<{ issue: BoardIssue; bug: BoardIssue | null }>(
      api.post(`/task-board/issues/${issueId}/reject`, input),
    );
    await patchDetail(result.issue);
    await loadIssues();
    return result;
  }

  async function requestApproval(
    issueId: string,
    input: { step: string; approvers: BoardAssignee[]; comment?: string },
  ): Promise<BoardApproval> {
    const approval = await unwrap<BoardApproval>(
      api.post(`/task-board/issues/${issueId}/approvals`, input),
    );
    if (detail.value?.issue.id === issueId) await openIssue(issueId);
    return approval;
  }

  async function decideApproval(
    approvalId: string,
    input: { approve: boolean; comment?: string },
  ): Promise<BoardApproval> {
    const approval = await unwrap<BoardApproval>(api.post(`/task-board/approvals/${approvalId}/decide`, input));
    if (detail.value) await openIssue(detail.value.issue.id);
    return approval;
  }

  /** 给已挂上的审批单补填表单（命中自动通过规则时服务端会直接置为通过） */
  async function fillApprovalForm(
    approvalId: string,
    formData: Record<string, unknown>,
  ): Promise<BoardApproval> {
    const approval = await unwrap<BoardApproval>(api.post(`/task-board/approvals/${approvalId}/form`, { formData }));
    if (detail.value) await openIssue(detail.value.issue.id);
    return approval;
  }

  /** 转交：把待审的审批换人 */
  async function transferApproval(
    approvalId: string,
    assignees: BoardAssignee[],
    comment?: string,
  ): Promise<BoardApproval> {
    const approval = await unwrap<BoardApproval>(
      api.post(`/task-board/approvals/${approvalId}/transfer`, { assignees, comment }),
    );
    if (detail.value) await openIssue(detail.value.issue.id);
    return approval;
  }

  /** 催办：再通知一次当前审批人 */
  async function remindApproval(approvalId: string): Promise<number> {
    const r = await unwrap<{ sent: number }>(api.post(`/task-board/approvals/${approvalId}/remind`));
    return r.sent;
  }

  /** 加签：在待审审批上追加审批人 */
  async function addApprover(
    approvalId: string,
    assignees: BoardAssignee[],
    comment?: string,
  ): Promise<BoardApproval> {
    const approval = await unwrap<BoardApproval>(
      api.post(`/task-board/approvals/${approvalId}/add-signer`, { assignees, comment }),
    );
    if (detail.value) await openIssue(detail.value.issue.id);
    return approval;
  }

  /** 审批人按节点「可编辑字段」改表单 */
  async function updateApprovalForm(
    approvalId: string,
    formData: Record<string, unknown>,
  ): Promise<BoardApproval> {
    const approval = await unwrap<BoardApproval>(
      api.patch(`/task-board/approvals/${approvalId}/form`, { formData }),
    );
    if (detail.value) await openIssue(detail.value.issue.id);
    return approval;
  }

  /** 重开节点：清掉已表态记录回到待审 */
  async function resetApproval(approvalId: string): Promise<BoardApproval> {
    const approval = await unwrap<BoardApproval>(api.post(`/task-board/approvals/${approvalId}/reset`));
    if (detail.value) await openIssue(detail.value.issue.id);
    return approval;
  }

  // ── 站内信 ──
  const notifications = ref<BoardNotification[]>([]);
  const unreadCount = ref(0);

  async function loadNotifications(): Promise<void> {
    notifications.value = await unwrap(api.get<BoardNotification[]>('/task-board/notifications'));
    await loadUnreadCount();
  }

  async function loadUnreadCount(): Promise<void> {
    const r = await unwrap<{ count: number }>(api.get('/task-board/notifications/unread-count'));
    unreadCount.value = r.count;
  }

  async function markNotificationRead(id: string): Promise<void> {
    const r = await unwrap<{ count: number }>(api.post(`/task-board/notifications/${id}/read`));
    unreadCount.value = r.count;
    const hit = notifications.value.find((n) => n.id === id);
    if (hit) hit.readAt = Date.now();
  }

  async function markAllNotificationsRead(): Promise<void> {
    await unwrap(api.post('/task-board/notifications/read-all'));
    await loadNotifications();
  }

  /** SSE：服务端任何写入都会推 change，这里去抖后刷新列表（详情一并刷新） */
  function startStream(): void {
    if (stream) return;
    try {
      stream = new EventSource(withMediaAuthQuery(`${API_BASE}/task-board/stream`));
    } catch {
      streaming.value = false;
      return;
    }
    stream.onopen = () => {
      streaming.value = true;
    };
    stream.onerror = () => {
      streaming.value = false;
    };
    stream.onmessage = (event: MessageEvent<string>) => {
      let payload: { type?: string };
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (payload.type !== 'change' && payload.type !== 'ready') return;
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void (async () => {
          try {
            await loadProjects();
            await loadIssues();
            await loadUnreadCount();
            if (detail.value) await openIssue(detail.value.issue.id);
          } catch {
            /* 断线重连期间静默，下一轮事件会补上 */
          }
        })();
      }, 200);
    };
  }

  function stopStream(): void {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    stream?.close();
    stream = null;
    streaming.value = false;
  }

  return {
    projects,
    issues,
    aiMarkers,
    activeProjectId,
    activeProject,
    detail,
    loading,
    streaming,
    loadProjects,
    loadIssues,
    refreshAll,
    openIssue,
    closeIssue,
    createProject,
    updateProject,
    deleteProject,
    createIssue,
    patchIssue,
    claimIssue,
    moveIssue,
    acceptIssue,
    addComment,
    addRelation,
    attachFile,
    detachAttachment,
    bindWorktree,
    listConversationFiles,
    openInNewConversation,
    exportProject,
    importProject,
    loadAssignableActors,
    assignIssue,
    submitForReview,
    rejectToDev,
    requestApproval,
    decideApproval,
    fillApprovalForm,
    transferApproval,
    remindApproval,
    addApprover,
    updateApprovalForm,
    resetApproval,
    notifications,
    unreadCount,
    loadNotifications,
    loadUnreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    startStream,
    stopStream,
  };
});
