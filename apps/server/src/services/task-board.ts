/**
 * 任务看板（议题层）—— 跨会话的项目层：建单 → 智能体认领 → 写验证记录 → 等确认 → 验收完成。
 *
 * 设计约束（与仓库其它功能保持一致）：
 * - 只新增 `board_*` 六张表（项目 / 议题 / 评论 / 关系 / 附件 / 活动），不引入第二套任务体系；
 * - 一切写操作都经过 `writeActivity()`，活动记录不会漏；
 * - 乐观并发：`board_issue.version` 每次写 +1，调用方带 `expectedVersion`，冲突给可读中文错误；
 * - 建表在模块加载时 ensure 一次（不往 db.ts 的大建表块里塞，避免与并发会话的改动互相打架）。
 */
import { EventEmitter } from 'node:events';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { modelPriorityOrderSql } from './model-ranking.js';

export type BoardIssueStatus = 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'done' | 'canceled';
export type BoardIssuePriority = 'low' | 'medium' | 'high' | 'urgent';
export type BoardRelationType = 'blocks' | 'parent' | 'related';
export type BoardCommentKind = 'note' | 'requirement' | 'verification' | 'agent_result';
export type BoardActorKind = 'user' | 'agent';

export const BOARD_STATUSES: BoardIssueStatus[] = ['todo', 'in_progress', 'in_review', 'blocked', 'done', 'canceled'];
export const BOARD_PRIORITIES: BoardIssuePriority[] = ['low', 'medium', 'high', 'urgent'];
export const BOARD_RELATION_TYPES: BoardRelationType[] = ['blocks', 'parent', 'related'];
export const BOARD_COMMENT_KINDS: BoardCommentKind[] = ['note', 'requirement', 'verification', 'agent_result'];

/** 变更广播：路由层订阅后推 SSE，自动认领调度器也用它通知前端刷新 */
export const taskBoardEvents = new EventEmitter();
taskBoardEvents.setMaxListeners(200);

export class BoardError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'BoardError';
    this.status = status;
  }
}

/** 表单字段：审批环节可以绑一张表单，发起时填、审批人照着批 */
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

/** 自动审批规则：表单提交时若命中条件，该环节直接通过（decidedBy = system） */
export interface BoardAutoApprove {
  enabled: boolean;
  field: string;
  op: 'eq' | 'gt' | 'lt' | 'contains';
  value: string;
}

/** 流程节点类型（对齐钉钉 / 飞书的流程设计器） */
export type BoardNodeType = 'approver' | 'cc' | 'condition';
/** 多人审批方式：或签 / 会签 / 依次 */
export type BoardApproverMode = 'any' | 'all' | 'sequential';
/** 节点自动化：人工 / 自动通过 / 自动拒绝 */
export type BoardNodeAuto = 'manual' | 'approve' | 'reject';

/** 条件分支的一条分支：命中后跳到 target（节点 id）；都不命中就走 elseNode */
export interface BoardFlowBranch {
  id: string;
  name: string;
  field: string;
  op: 'eq' | 'gt' | 'lt' | 'contains';
  value: string;
  target: string;
}

export interface BoardFlowNode {
  id: string;
  type: BoardNodeType;
  name: string;
  /** 审批人 / 抄送人（condition 节点不用）；kind 支持 user / agent / role / org */
  approvers: BoardAssignee[];
  mode: BoardApproverMode;
  auto: BoardNodeAuto;
  /** 绑定表单模板 id（可空） */
  formId?: string;
  /** 条件节点：多分支（每条分支跳到一个目标节点） */
  branches?: BoardFlowBranch[];
  /** 条件节点的兜底跳转（全部不命中时去这里；空=继续往下走） */
  elseTarget?: string;
  /** 驳回策略：结束 or 重启整个流程（循环），配合 workflow.maxRounds */
  onReject?: 'end' | 'restart';
  /** 表单字段权限：该节点可见的字段（空 = 全部可见） */
  formReadFields?: string[];
  /** 表单字段权限：该节点可编辑的字段（空 = 只读） */
  formEditFields?: string[];
  /** 超时小时数（0/空 = 不限时） */
  timeoutHours?: number;
  /** 超时动作：提醒 / 自动通过 / 自动拒绝 */
  timeoutAction?: 'remind' | 'approve' | 'reject';
  /** 兼容旧字段：单条件（无分支时使用） */
  condition?: { field: string; op: 'eq' | 'gt' | 'lt' | 'contains'; value: string };
  /** 表单值自动通过规则：补填表单命中时该节点自动通过（对齐「小额免审」类场景） */
  autoApprove?: BoardAutoApprove;
}

/** 兼容旧结构：早期版本只有扁平的 approvalSteps */
export interface BoardWorkflowStep {
  name: string;
  approvers: BoardAssignee[];
  formId?: string;
  autoApprove?: BoardAutoApprove;
}

export interface BoardWorkflow {
  nodes: BoardFlowNode[];
  forms: BoardFormTemplate[];
  /** 驳回重启的最大轮次（循环审批的护栏） */
  maxRounds: number;
}

export interface BoardProject {
  id: string;
  name: string;
  key: string;
  readme: string;
  automation: Record<string, unknown>;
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
  /** 议题类型：普通任务 / 测试打回的缺陷 */
  issueType: 'task' | 'bug';
  /** 受派人（人或智能体，可多人） */
  assignees: BoardAssignee[];
  /** bug 来源议题（测试打回时自动填） */
  parentIssueId: string | null;
  createdAt: number;
  updatedAt: number;
}

/** 受派人：人 / 智能体 / 角色 / 组织 / 组织负责人 / 直属上级 / 连续多级上级 */
export interface BoardAssignee {
  id: string;
  kind: 'user' | 'agent' | 'role' | 'org' | 'orgLeader' | 'manager' | 'managerChain';
  name: string;
  /** managerChain 用：向上取几级（默认 2，上限 5） */
  levels?: number;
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
  /** 该节点可见的表单字段（空 = 全部） */
  readFields: string[];
  /** 该节点可编辑的表单字段（空 = 只读） */
  editFields: string[];
  /** 多人审批方式：或签 / 会签 / 依次 */
  mode: BoardApproverMode;
  /** 已表态的审批人 id（会签进度） */
  decided: string[];
  /** 超时时间戳（null = 不限时） */
  timeoutAt: number | null;
  /** 超时动作 */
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
  /** 由这条议题引出的缺陷单（测试打回生成） */
  bugs: BoardIssue[];
}

/** 站内信：分派 / 打回 / 审批的当事人通知 */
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

export interface ConversationFileBrief {
  id: string;
  name: string;
  path: string;
  size: number;
}

let schemaReady = false;

function ensureSchema(): void {
  if (schemaReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS board_project (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      key TEXT NOT NULL,
      readme TEXT NOT NULL DEFAULT '',
      automation_json TEXT NOT NULL DEFAULT '{}',
      workflow_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_project_user ON board_project(user_id);

    CREATE TABLE IF NOT EXISTS board_issue (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      identifier TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'medium',
      assignee_agent_id TEXT,
      labels_json TEXT NOT NULL DEFAULT '[]',
      start_at INTEGER,
      due_at INTEGER,
      version INTEGER NOT NULL DEFAULT 1,
      workspace_path TEXT,
      git_branch TEXT,
      worktree_path TEXT,
      conversation_id TEXT,
      issue_type TEXT NOT NULL DEFAULT 'task',
      assignees_json TEXT NOT NULL DEFAULT '[]',
      parent_issue_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_issue_project ON board_issue(project_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_board_issue_number ON board_issue(project_id, number);

    -- 审批单（OA 地基）：一条议题可挂多步审批，每步多人会签；先把「谁批的、什么时候、什么意见」落住
    CREATE TABLE IF NOT EXISTS board_approval (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL,
      step TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      requested_by TEXT,
      approvers_json TEXT NOT NULL DEFAULT '[]',
      decided_by TEXT,
      comment TEXT,
      form_id TEXT,
      form_data_json TEXT,
      read_fields_json TEXT,
      edit_fields_json TEXT,
      timeout_at INTEGER,
      timeout_action TEXT,
      timeout_done INTEGER NOT NULL DEFAULT 0,
      mode TEXT NOT NULL DEFAULT 'any',
      decided_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      decided_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_board_approval_issue ON board_approval(issue_id);

    -- 站内信（任务看板）：分派/打回/审批落到当事人头上，详情页铃铛看
    CREATE TABLE IF NOT EXISTS board_notification (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      issue_id TEXT,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT,
      read_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_notification_user ON board_notification(user_id, created_at DESC);

    -- 流程轮次（循环审批的护栏）：驳回重启时 +1，超过 workflow.maxRounds 就终止
    CREATE TABLE IF NOT EXISTS board_flow_state (
      issue_id TEXT PRIMARY KEY,
      round INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS board_comment (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'note',
      body TEXT NOT NULL,
      author_kind TEXT NOT NULL DEFAULT 'user',
      verification_json TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_comment_issue ON board_comment(issue_id);

    CREATE TABLE IF NOT EXISTS board_relation (
      id TEXT PRIMARY KEY,
      from_issue_id TEXT NOT NULL,
      to_issue_id TEXT NOT NULL,
      type TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_relation_to ON board_relation(to_issue_id, type);
    CREATE INDEX IF NOT EXISTS idx_board_relation_from ON board_relation(from_issue_id, type);

    CREATE TABLE IF NOT EXISTS board_attachment (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL,
      file_id TEXT NOT NULL,
      name TEXT NOT NULL,
      path TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_attachment_issue ON board_attachment(issue_id);

    CREATE TABLE IF NOT EXISTS board_activity (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL,
      actor_kind TEXT NOT NULL DEFAULT 'user',
      action TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_activity_issue ON board_activity(issue_id);
  `);
  // 老库补列（CREATE TABLE IF NOT EXISTS 不会给已存在的表加列）；失败=列已存在，忽略
  for (const sql of [
    "ALTER TABLE board_issue ADD COLUMN issue_type TEXT NOT NULL DEFAULT 'task'",
    "ALTER TABLE board_issue ADD COLUMN assignees_json TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE board_issue ADD COLUMN parent_issue_id TEXT",
    "ALTER TABLE board_project ADD COLUMN workflow_json TEXT NOT NULL DEFAULT '{}'",
    'ALTER TABLE board_approval ADD COLUMN form_id TEXT',
    'ALTER TABLE board_approval ADD COLUMN form_data_json TEXT',
    'ALTER TABLE board_approval ADD COLUMN read_fields_json TEXT',
    'ALTER TABLE board_approval ADD COLUMN edit_fields_json TEXT',
    'ALTER TABLE board_approval ADD COLUMN timeout_at INTEGER',
    'ALTER TABLE board_approval ADD COLUMN timeout_action TEXT',
    'ALTER TABLE board_approval ADD COLUMN timeout_done INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE board_approval ADD COLUMN mode TEXT NOT NULL DEFAULT 'any'",
    "ALTER TABLE board_approval ADD COLUMN decided_json TEXT NOT NULL DEFAULT '[]'",
  ]) {
    try {
      db.exec(sql);
    } catch {
      /* 列已存在 */
    }
  }
  schemaReady = true;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function rowToProject(r: any): BoardProject {
  return {
    id: r.id,
    name: r.name,
    key: r.key,
    readme: r.readme ?? '',
    automation: parseJson<Record<string, unknown>>(r.automation_json, {}),
    workflow: normalizeWorkflow(parseJson<unknown>(r.workflow_json, {})),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** 规整审批模板：丢掉没有名字或没有审批人的环节，approvers 复用受派人规整 */
function normalizeWorkflow(input: unknown): BoardWorkflow {
  const empty: BoardWorkflow = { nodes: [], forms: [], maxRounds: 2 };
  if (!input || typeof input !== 'object') return empty;
  const source = input as Record<string, unknown>;
  const rawMaxRounds = Number(source.maxRounds);
  const maxRounds = Number.isFinite(rawMaxRounds) && rawMaxRounds > 0 ? Math.min(rawMaxRounds, 10) : 2;
  const forms = normalizeForms(source.forms);
  const formIds = new Set(forms.map((f) => f.id));
  const nodes: BoardFlowNode[] = [];
  const pushNode = (node: BoardFlowNode) => {
    if (node.formId && !formIds.has(node.formId)) delete node.formId;
    nodes.push(node);
  };

  // 新结构：nodes（审批 / 抄送 / 条件分支）
  if (Array.isArray(source.nodes)) {
    for (const item of source.nodes) {
      if (!item || typeof item !== 'object') continue;
      const raw = item as Record<string, unknown>;
      const type: BoardNodeType = ['approver', 'cc', 'condition'].includes(str(raw.type))
        ? (str(raw.type) as BoardNodeType)
        : 'approver';
      const name = str(raw.name).trim();
      const approvers = normalizeAssignees(raw.approvers);
      const mode: BoardApproverMode = ['any', 'all', 'sequential'].includes(str(raw.mode))
        ? (str(raw.mode) as BoardApproverMode)
        : 'any';
      const auto: BoardNodeAuto = ['approve', 'reject'].includes(str(raw.auto))
        ? (str(raw.auto) as BoardNodeAuto)
        : 'manual';
      const cond = raw.condition as Record<string, unknown> | undefined;
      const autoRule = raw.autoApprove as Record<string, unknown> | undefined;
      const condition =
        type === 'condition' && cond && str(cond.field)
          ? {
              field: str(cond.field),
              op: (['eq', 'gt', 'lt', 'contains'].includes(str(cond.op)) ? str(cond.op) : 'eq') as
                | 'eq'
                | 'gt'
                | 'lt'
                | 'contains',
              value: str(cond.value),
            }
          : undefined;
      // 条件节点不需要人；审批/抄送节点必须有人（自动通过除外）
      if (!name) continue;
      if (type !== 'condition' && !approvers.length && auto === 'manual') continue;
      if (type === 'condition' && !condition && !(Array.isArray(raw.branches) && raw.branches.length)) continue;
      const node: BoardFlowNode = {
        id: str(raw.id) || uuid(),
        type,
        name,
        approvers: type === 'condition' ? [] : approvers,
        mode,
        auto,
        ...(str(raw.formId) ? { formId: str(raw.formId) } : {}),
        ...(condition ? { condition } : {}),
        ...(Array.isArray(raw.branches) && raw.branches.length
          ? {
              branches: (raw.branches as any[])
                .filter((b) => b && typeof b === 'object' && str(b.field) && str(b.target))
                .map((b) => ({
                  id: str(b.id) || uuid(),
                  name: str(b.name) || str(b.field),
                  field: str(b.field),
                  op: (['eq', 'gt', 'lt', 'contains'].includes(str(b.op)) ? str(b.op) : 'eq') as
                    | 'eq'
                    | 'gt'
                    | 'lt'
                    | 'contains',
                  value: str(b.value),
                  target: str(b.target),
                })),
            }
          : {}),
        ...(str(raw.elseTarget) ? { elseTarget: str(raw.elseTarget) } : {}),
        ...(Array.isArray(raw.formReadFields) && raw.formReadFields.length
          ? { formReadFields: (raw.formReadFields as unknown[]).map(String).filter(Boolean) }
          : {}),
        ...(Array.isArray(raw.formEditFields) && raw.formEditFields.length
          ? { formEditFields: (raw.formEditFields as unknown[]).map(String).filter(Boolean) }
          : {}),
        ...(Number(raw.timeoutHours) > 0
          ? {
              timeoutHours: Math.min(Number(raw.timeoutHours), 720),
              timeoutAction: (['remind', 'approve', 'reject'].includes(str(raw.timeoutAction))
                ? str(raw.timeoutAction)
                : 'remind') as 'remind' | 'approve' | 'reject',
            }
          : {}),
        ...(type === 'approver' && str(raw.onReject) === 'restart' ? { onReject: 'restart' as const } : {}),
        ...(autoRule && autoRule.enabled === true
          ? {
              autoApprove: {
                enabled: true,
                field: str(autoRule.field),
                op: (['eq', 'gt', 'lt', 'contains'].includes(str(autoRule.op))
                  ? str(autoRule.op)
                  : 'eq') as BoardAutoApprove['op'],
                value: str(autoRule.value),
              },
            }
          : {}),
      };
      pushNode(node);
    }
    return { nodes, forms, maxRounds };
  }

  // 兼容旧结构：approvalSteps → 审批节点
  if (Array.isArray(source.approvalSteps)) {
    for (const item of source.approvalSteps) {
      if (!item || typeof item !== 'object') continue;
      const step = item as Record<string, unknown>;
      const name = str(step.name).trim();
      const approvers = normalizeAssignees(step.approvers);
      if (!name || !approvers.length) continue;
      const auto = step.autoApprove as Record<string, unknown> | undefined;
      pushNode({
        id: uuid(),
        type: 'approver',
        name,
        approvers,
        mode: 'any',
        auto: 'manual',
        ...(str(step.formId) ? { formId: str(step.formId) } : {}),
        ...(auto && auto.enabled === true
          ? {
              autoApprove: {
                enabled: true,
                field: str(auto.field),
                op: (['eq', 'gt', 'lt', 'contains'].includes(str(auto.op))
                  ? str(auto.op)
                  : 'eq') as BoardAutoApprove['op'],
                value: str(auto.value),
              },
            }
          : {}),
      });
    }
  }
  return { nodes, forms, maxRounds };
}

/** 表单模板规整：字段必须有 key/label，select 至少一个选项；key 冲突自动加后缀 */
function normalizeForms(input: unknown): BoardFormTemplate[] {
  if (!Array.isArray(input)) return [];
  const out: BoardFormTemplate[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const name = str(raw.name).trim();
    if (!name) continue;
    const fields: BoardFormField[] = [];
    const used = new Set<string>();
    for (const f of Array.isArray(raw.fields) ? raw.fields : []) {
      if (!f || typeof f !== 'object') continue;
      const field = f as Record<string, unknown>;
      const label = str(field.label).trim();
      if (!label) continue;
      let key = (str(field.key).trim() || label).replace(/\s+/g, '_');
      while (used.has(key)) key = `${key}_2`;
      used.add(key);
      const type = (['text', 'textarea', 'number', 'date', 'select', 'checkbox'] as const).includes(
        str(field.type) as BoardFormFieldType,
      )
        ? (str(field.type) as BoardFormFieldType)
        : 'text';
      const options = Array.isArray(field.options)
        ? field.options.map((o) => String(o).trim()).filter(Boolean)
        : str(field.options)
            .split(',')
            .map((o) => o.trim())
            .filter(Boolean);
      fields.push({
        key,
        label,
        type,
        ...(field.required === true ? { required: true } : {}),
        ...(type === 'select' && options.length ? { options } : {}),
      });
    }
    if (!fields.length) continue;
    out.push({ id: str(raw.id).trim() || uuid(), name, fields });
  }
  return out;
}

function rowToIssue(r: any): BoardIssue {
  return {
    id: r.id,
    projectId: r.project_id,
    number: r.number,
    identifier: r.identifier,
    title: r.title,
    description: r.description ?? '',
    status: r.status as BoardIssueStatus,
    priority: r.priority as BoardIssuePriority,
    assigneeAgentId: r.assignee_agent_id ?? null,
    labels: parseJson<string[]>(r.labels_json, []),
    startAt: r.start_at ?? null,
    dueAt: r.due_at ?? null,
    version: r.version,
    workspacePath: r.workspace_path ?? null,
    gitBranch: r.git_branch ?? null,
    worktreePath: r.worktree_path ?? null,
    conversationId: r.conversation_id ?? null,
    issueType: r.issue_type === 'bug' ? 'bug' : 'task',
    assignees: parseJson<BoardAssignee[]>(r.assignees_json, []),
    parentIssueId: r.parent_issue_id ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToComment(r: any): BoardComment {
  return {
    id: r.id,
    issueId: r.issue_id,
    kind: r.kind as BoardCommentKind,
    body: r.body,
    authorKind: r.author_kind as BoardActorKind,
    verification: parseJson<BoardComment['verification']>(r.verification_json, null),
    createdAt: r.created_at,
  };
}

function rowToActivity(r: any): BoardActivity {
  return {
    id: r.id,
    issueId: r.issue_id,
    actorKind: r.actor_kind as BoardActorKind,
    action: r.action,
    fromStatus: r.from_status ?? null,
    toStatus: r.to_status ?? null,
    createdAt: r.created_at,
  };
}

function assertStatus(status: unknown): BoardIssueStatus {
  if (!BOARD_STATUSES.includes(status as BoardIssueStatus)) {
    throw new BoardError(`议题状态不合法：${String(status)}`);
  }
  return status as BoardIssueStatus;
}

function assertPriority(priority: unknown): BoardIssuePriority {
  if (!BOARD_PRIORITIES.includes(priority as BoardIssuePriority)) {
    throw new BoardError(`优先级不合法：${String(priority)}`);
  }
  return priority as BoardIssuePriority;
}

/** 项目 key：取名字里的字母数字，前 3 位大写；全中文等取不到时回落 BOARD */
function projectKey(name: string): string {
  const key = name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase();
  return key || 'BOARD';
}

function writeActivity(
  issueId: string,
  action: string,
  opts: { actorKind?: BoardActorKind; fromStatus?: string | null; toStatus?: string | null } = {},
): void {
  db.prepare(
    'INSERT INTO board_activity (id, issue_id, actor_kind, action, from_status, to_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    uuid(),
    issueId,
    opts.actorKind || 'user',
    action,
    opts.fromStatus ?? null,
    opts.toStatus ?? null,
    Date.now(),
  );
}

function publish(projectId: string, issueId?: string): void {
  taskBoardEvents.emit('change', { projectId, issueId });
}

// ── 项目 ────────────────────────────────────────────────────────────────

export function listProjects(userId: string): BoardProject[] {
  ensureSchema();
  return db
    .prepare('SELECT * FROM board_project WHERE user_id = ? ORDER BY created_at ASC')
    .all(userId)
    .map(rowToProject);
}

function requireProject(userId: string, projectId: string): BoardProject {
  const row = db.prepare('SELECT * FROM board_project WHERE id = ? AND user_id = ?').get(projectId, userId);
  if (!row) throw new BoardError('看板项目不存在或无权访问', 404);
  return rowToProject(row);
}

export function createProject(userId: string, input: { name?: unknown; readme?: unknown }): BoardProject {
  ensureSchema();
  const name = str(input.name).trim();
  if (!name) throw new BoardError('项目名不能为空');
  const now = Date.now();
  const id = uuid();
  db.prepare(
    'INSERT INTO board_project (id, user_id, name, key, readme, automation_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, name, projectKey(name), str(input.readme), '{}', now, now);
  publish(id);
  return requireProject(userId, id);
}

export function updateProject(
  userId: string,
  projectId: string,
  patch: { name?: unknown; readme?: unknown; automation?: unknown; workflow?: unknown },
): BoardProject {
  ensureSchema();
  const project = requireProject(userId, projectId);
  const name = patch.name === undefined ? project.name : str(patch.name).trim();
  if (!name) throw new BoardError('项目名不能为空');
  const readme = patch.readme === undefined ? project.readme : str(patch.readme);
  const automation =
    patch.automation === undefined ? project.automation : (patch.automation as Record<string, unknown>) || {};
  const workflow = patch.workflow === undefined ? project.workflow : normalizeWorkflow(patch.workflow);
  db.prepare(
    'UPDATE board_project SET name = ?, key = ?, readme = ?, automation_json = ?, workflow_json = ?, updated_at = ? WHERE id = ?',
  ).run(
    name,
    patch.name === undefined ? project.key : projectKey(name),
    readme,
    JSON.stringify(automation),
    JSON.stringify(workflow),
    Date.now(),
    projectId,
  );
  publish(projectId);
  return requireProject(userId, projectId);
}

export function deleteProject(userId: string, projectId: string): void {
  ensureSchema();
  requireProject(userId, projectId);
  const issues = db.prepare('SELECT id FROM board_issue WHERE project_id = ?').all(projectId) as Array<{ id: string }>;
  const tx = db.transaction(() => {
    for (const issue of issues) {
      db.prepare('DELETE FROM board_comment WHERE issue_id = ?').run(issue.id);
      db.prepare('DELETE FROM board_attachment WHERE issue_id = ?').run(issue.id);
      db.prepare('DELETE FROM board_activity WHERE issue_id = ?').run(issue.id);
      db.prepare('DELETE FROM board_relation WHERE from_issue_id = ? OR to_issue_id = ?').run(issue.id, issue.id);
      // 审批单 / 站内信 / 流程轮次：不清理会留孤儿行（铃铛点进去 404）
      db.prepare('DELETE FROM board_approval WHERE issue_id = ?').run(issue.id);
      db.prepare('DELETE FROM board_notification WHERE issue_id = ?').run(issue.id);
      db.prepare('DELETE FROM board_flow_state WHERE issue_id = ?').run(issue.id);
    }
    db.prepare('DELETE FROM board_issue WHERE project_id = ?').run(projectId);
    db.prepare('DELETE FROM board_project WHERE id = ?').run(projectId);
  });
  tx();
  publish(projectId);
}

// ── 议题 ────────────────────────────────────────────────────────────────

export function listIssues(userId: string, projectId: string): BoardIssue[] {
  ensureSchema();
  requireProject(userId, projectId);
  return db
    .prepare('SELECT * FROM board_issue WHERE project_id = ? ORDER BY number ASC')
    .all(projectId)
    .map(rowToIssue);
}

function requireIssue(userId: string, issueId: string): BoardIssue {
  const row = db.prepare('SELECT * FROM board_issue WHERE id = ?').get(issueId);
  if (!row) throw new BoardError('议题不存在', 404);
  requireProject(userId, row.project_id);
  return rowToIssue(row);
}

export function createIssue(
  userId: string,
  input: {
    projectId?: unknown;
    title?: unknown;
    description?: unknown;
    status?: unknown;
    priority?: unknown;
    labels?: unknown;
    startAt?: unknown;
    dueAt?: unknown;
    issueType?: unknown;
    assignees?: unknown;
    parentIssueId?: unknown;
  },
): BoardIssue {
  ensureSchema();
  const projectId = str(input.projectId);
  if (!projectId) throw new BoardError('缺少 projectId');
  requireProject(userId, projectId);
  const title = str(input.title).trim();
  if (!title) throw new BoardError('标题不能为空');
  const status = input.status === undefined ? 'todo' : assertStatus(input.status);
  const priority = input.priority === undefined ? 'medium' : assertPriority(input.priority);
  const labels = Array.isArray(input.labels) ? input.labels.map((l) => String(l)).filter(Boolean) : [];
  const now = Date.now();
  const id = uuid();
  const number = (db.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM board_issue WHERE project_id = ?').get(projectId) as any).n + 1;
  const project = requireProject(userId, projectId);
  db.prepare(
    `INSERT INTO board_issue (id, project_id, number, identifier, title, description, status, priority, assignee_agent_id,
      labels_json, start_at, due_at, version, workspace_path, git_branch, worktree_path, conversation_id,
      issue_type, assignees_json, parent_issue_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    projectId,
    number,
    `${project.key}-${number}`,
    title,
    str(input.description),
    status,
    priority,
    JSON.stringify(labels),
    numOrNull(input.startAt),
    numOrNull(input.dueAt),
    input.issueType === 'bug' ? 'bug' : 'task',
    JSON.stringify(Array.isArray(input.assignees) ? input.assignees : []),
    str(input.parentIssueId) || null,
    now,
    now,
  );
  writeActivity(id, 'created', { fromStatus: null, toStatus: status });
  publish(projectId, id);
  return requireIssue(userId, id);
}

function assertVersion(issue: BoardIssue, expected: unknown): void {
  if (expected === undefined || expected === null) return;
  if (Number(expected) !== issue.version) {
    throw new BoardError(
      `议题已被其他人改过（当前版本 v${issue.version}，你基于 v${String(expected)}），请刷新后重试`,
      409,
    );
  }
}

const PATCH_FIELDS: Array<{ key: keyof BoardIssue; column: string }> = [
  { key: 'title', column: 'title' },
  { key: 'description', column: 'description' },
  { key: 'priority', column: 'priority' },
  { key: 'assigneeAgentId', column: 'assignee_agent_id' },
  { key: 'startAt', column: 'start_at' },
  { key: 'dueAt', column: 'due_at' },
  { key: 'labels', column: 'labels_json' },
];

export function patchIssue(userId: string, issueId: string, patch: Record<string, unknown>): BoardIssue {
  ensureSchema();
  const issue = requireIssue(userId, issueId);
  assertVersion(issue, patch.version);
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const field of PATCH_FIELDS) {
    if (!(field.key in patch)) continue;
    const raw = patch[field.key as string];
    let value: unknown;
    if (field.key === 'title') {
      const title = str(raw).trim();
      if (!title) throw new BoardError('标题不能为空');
      value = title;
    } else if (field.key === 'description') {
      value = str(raw);
    } else if (field.key === 'priority') {
      value = assertPriority(raw);
    } else if (field.key === 'labels') {
      value = JSON.stringify(Array.isArray(raw) ? raw.map((l) => String(l)).filter(Boolean) : []);
    } else if (field.key === 'startAt' || field.key === 'dueAt') {
      value = numOrNull(raw);
    } else {
      value = raw === null || raw === undefined || raw === '' ? null : String(raw);
    }
    sets.push(`${field.column} = ?`);
    values.push(value);
  }
  if (!sets.length) return issue;
  sets.push('version = version + 1', 'updated_at = ?');
  values.push(Date.now(), issueId);
  db.prepare(`UPDATE board_issue SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  const action = 'assigneeAgentId' in patch ? 'assigned' : 'updated';
  writeActivity(issueId, action);
  publish(issue.projectId, issueId);
  return requireIssue(userId, issueId);
}

function setStatus(userId: string, issueId: string, next: BoardIssueStatus, expected?: unknown, action = 'status'): BoardIssue {
  const issue = requireIssue(userId, issueId);
  assertVersion(issue, expected);
  if (issue.status === next) return issue;
  db.prepare('UPDATE board_issue SET status = ?, version = version + 1, updated_at = ? WHERE id = ?').run(
    next,
    Date.now(),
    issueId,
  );
  writeActivity(issueId, action, { fromStatus: issue.status, toStatus: next });
  publish(issue.projectId, issueId);
  return requireIssue(userId, issueId);
}

export function moveIssue(userId: string, issueId: string, status: unknown, expected?: unknown): BoardIssue {
  ensureSchema();
  return setStatus(userId, issueId, assertStatus(status), expected, 'status');
}

/** 验收：只允许从「等你确认」推进到完成，避免误点把处理中的单直接关掉 */
export function acceptIssue(userId: string, issueId: string, expected?: unknown): BoardIssue {
  ensureSchema();
  const issue = requireIssue(userId, issueId);
  if (issue.status !== 'in_review') {
    throw new BoardError(`只有「等你确认」的议题可以验收（当前状态：${issue.status}）`);
  }
  // 审批是验收的前置：pending 要处理完，被驳回的更要先重开/重走流程
  const approvalList = listApprovals(issueId);
  const rejected = approvalList.filter((a) => a.status === 'rejected');
  if (rejected.length) {
    throw new BoardError(
      `有审批被驳回（${rejected.map((a) => a.step).join('、')}），先「重开」该节点或重新走流程再验收`,
    );
  }
  const pending = approvalList.filter((a) => a.status === 'pending');
  if (pending.length) {
    throw new BoardError(`还有 ${pending.length} 条审批未处理（${pending.map((a) => a.step).join('、')}），不能验收`);
  }
  return setStatus(userId, issueId, 'done', expected, 'accepted');
}

export function bindWorktree(
  userId: string,
  issueId: string,
  input: { branch?: unknown; worktreePath?: unknown; workspacePath?: unknown },
  expected?: unknown,
): BoardIssue {
  ensureSchema();
  const issue = requireIssue(userId, issueId);
  assertVersion(issue, expected);
  const branch = input.branch === undefined ? issue.gitBranch : str(input.branch) || null;
  const worktreePath = input.worktreePath === undefined ? issue.worktreePath : str(input.worktreePath) || null;
  const workspacePath = input.workspacePath === undefined ? issue.workspacePath : str(input.workspacePath) || null;
  db.prepare(
    'UPDATE board_issue SET git_branch = ?, worktree_path = ?, workspace_path = ?, version = version + 1, updated_at = ? WHERE id = ?',
  ).run(branch, worktreePath, workspacePath, Date.now(), issueId);
  writeActivity(issueId, 'worktree');
  publish(issue.projectId, issueId);
  return requireIssue(userId, issueId);
}

// ── 评论 / 关系 / 附件 / 活动 ───────────────────────────────────────────

export function addComment(
  userId: string,
  issueId: string,
  input: { kind?: unknown; body?: unknown; verification?: unknown; authorKind?: unknown },
): BoardComment {
  ensureSchema();
  const issue = requireIssue(userId, issueId);
  const body = str(input.body).trim();
  if (!body) throw new BoardError('评论内容不能为空');
  const kind = (input.kind === undefined ? 'note' : input.kind) as BoardCommentKind;
  if (!BOARD_COMMENT_KINDS.includes(kind)) throw new BoardError(`评论类型不合法：${String(input.kind)}`);
  const verification =
    kind === 'verification' && input.verification && typeof input.verification === 'object'
      ? (input.verification as Record<string, unknown>)
      : null;
  const id = uuid();
  const now = Date.now();
  db.prepare(
    'INSERT INTO board_comment (id, issue_id, kind, body, author_kind, verification_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    id,
    issueId,
    kind,
    body,
    input.authorKind === 'agent' ? 'agent' : 'user',
    verification ? JSON.stringify(verification) : null,
    now,
  );
  writeActivity(issueId, kind === 'verification' ? 'verified' : 'commented');
  publish(issue.projectId, issueId);
  return rowToComment(db.prepare('SELECT * FROM board_comment WHERE id = ?').get(id));
}

export function addRelation(
  userId: string,
  input: { fromIssueId?: unknown; toIssueId?: unknown; type?: unknown },
): { id: string; fromIssueId: string; toIssueId: string; type: BoardRelationType } {
  ensureSchema();
  const fromIssueId = str(input.fromIssueId);
  const toIssueId = str(input.toIssueId);
  const type = input.type as BoardRelationType;
  if (!fromIssueId || !toIssueId) throw new BoardError('缺少议题 id');
  if (!BOARD_RELATION_TYPES.includes(type)) throw new BoardError(`关系类型不合法：${String(input.type)}`);
  if (fromIssueId === toIssueId) throw new BoardError('不能和自己建立关系');
  const from = requireIssue(userId, fromIssueId);
  requireIssue(userId, toIssueId);
  const exists = db
    .prepare('SELECT id FROM board_relation WHERE from_issue_id = ? AND to_issue_id = ? AND type = ?')
    .get(fromIssueId, toIssueId, type);
  if (exists) throw new BoardError('这条关系已经存在');
  const id = uuid();
  db.prepare('INSERT INTO board_relation (id, from_issue_id, to_issue_id, type, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    fromIssueId,
    toIssueId,
    type,
    Date.now(),
  );
  writeActivity(toIssueId, type === 'parent' ? 'parented' : type === 'blocks' ? 'blocked' : 'related');
  publish(from.projectId, toIssueId);
  return { id, fromIssueId, toIssueId, type };
}

export function attachConversationFile(userId: string, issueId: string, fileId: string): BoardAttachment {
  ensureSchema();
  const issue = requireIssue(userId, issueId);
  if (!issue.conversationId) throw new BoardError('议题还没绑定会话，先「在新对话中执行」或手动绑定会话');
  const file = db
    .prepare('SELECT id, name, path FROM conversation_file WHERE id = ? AND conversation_id = ?')
    .get(fileId, issue.conversationId) as { id: string; name: string; path: string } | undefined;
  if (!file) throw new BoardError('该文件不在这条议题绑定的会话里', 404);
  const exists = db.prepare('SELECT id FROM board_attachment WHERE issue_id = ? AND file_id = ?').get(issueId, fileId);
  if (exists) throw new BoardError('这个产物已经挂过了');
  const id = uuid();
  db.prepare('INSERT INTO board_attachment (id, issue_id, file_id, name, path, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    issueId,
    file.id,
    file.name,
    file.path,
    Date.now(),
  );
  writeActivity(issueId, 'attached');
  publish(issue.projectId, issueId);
  return { id, issueId, fileId: file.id, name: file.name, path: file.path, createdAt: Date.now() };
}

export function detachAttachment(userId: string, attachmentId: string, issueId: string): void {
  ensureSchema();
  const issue = requireIssue(userId, issueId);
  const row = db.prepare('SELECT id FROM board_attachment WHERE id = ? AND issue_id = ?').get(attachmentId, issueId);
  if (!row) throw new BoardError('附件不存在', 404);
  db.prepare('DELETE FROM board_attachment WHERE id = ?').run(attachmentId);
  writeActivity(issueId, 'detached');
  publish(issue.projectId, issueId);
}

export function getIssueDetail(userId: string, issueId: string): BoardIssueDetail {
  ensureSchema();
  const issue = requireIssue(userId, issueId);
  const blockedBy = (
    db
      .prepare(
        `SELECT i.* FROM board_relation r JOIN board_issue i ON i.id = r.from_issue_id
         WHERE r.to_issue_id = ? AND r.type = 'blocks' ORDER BY i.number ASC`,
      )
      .all(issueId) as any[]
  ).map(rowToIssue);
  const parent = (
    db
      .prepare(
        `SELECT i.* FROM board_relation r JOIN board_issue i ON i.id = r.from_issue_id
         WHERE r.to_issue_id = ? AND r.type = 'parent' ORDER BY i.number ASC`,
      )
      .all(issueId) as any[]
  ).map(rowToIssue);
  const attachments = db
    .prepare('SELECT * FROM board_attachment WHERE issue_id = ? ORDER BY created_at ASC')
    .all(issueId) as any[];  const comments = (db
    .prepare('SELECT * FROM board_comment WHERE issue_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(issueId) as any[]).map(rowToComment);
  const activity = (db
    .prepare('SELECT * FROM board_activity WHERE issue_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50')
    .all(issueId) as any[]).map(rowToActivity);
  return {
    issue,
    relations: { blockedBy, parent },
    attachments: attachments.map((r) => ({
      id: r.id,
      issueId: r.issue_id,
      fileId: r.file_id,
      name: r.name,
      path: r.path,
      createdAt: r.created_at,
    })),
    comments,
    activity,
    approvals: listApprovals(issueId),
    bugs: (db
      .prepare('SELECT * FROM board_issue WHERE parent_issue_id = ? ORDER BY number ASC')
      .all(issueId) as any[]).map(rowToIssue),
  };
}

// ── 站内信 ──────────────────────────────────────────────────────────────

const NOTIFY_KIND_LABEL: Record<BoardNotification['kind'], string> = {
  assigned: '分派',
  review: '待测试',
  rejected: '打回',
  approval: '待审批',
  approval_result: '审批结果',
  claimed: '认领',
  bug: '缺陷',
  cc: '抄送',
  ai_review: 'AI 待验收',
  ai_blocked: 'AI 待处理',
  ai_failed: 'AI 失败',
};

/** 通知一组人（只发人，智能体没有收件箱）；返回实际写入条数 */
function notifyAssignees(
  recipients: BoardAssignee[],
  payload: { issueId: string; kind: BoardNotification['kind']; title: string; body?: string },
): number {
  const seen = new Set<string>();
  let count = 0;
  for (const person of recipients) {
    if (person.kind !== 'user' || !person.id || seen.has(person.id)) continue;
    seen.add(person.id);
    db.prepare(
      'INSERT INTO board_notification (id, user_id, issue_id, kind, title, body, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)',
    ).run(uuid(), person.id, payload.issueId, payload.kind, payload.title, payload.body || '', Date.now());
    count += 1;
  }
  if (count) taskBoardEvents.emit('change', { projectId: '', issueId: payload.issueId });
  return count;
}

export function listNotifications(
  userId: string,
  opts: { unreadOnly?: boolean; limit?: number } = {},
): BoardNotification[] {
  ensureSchema();
  const limit = Number(opts.limit) > 0 ? Math.min(Number(opts.limit), 100) : 30;
  const rows = db
    .prepare(
      `SELECT * FROM board_notification WHERE user_id = ?${opts.unreadOnly ? ' AND read_at IS NULL' : ''}
       ORDER BY created_at DESC LIMIT ?`,
    )
    .all(userId, limit) as any[];
  return rows.map((r) => ({
    id: r.id,
    issueId: r.issue_id ?? null,
    kind: r.kind,
    title: r.title,
    body: r.body ?? '',
    readAt: r.read_at ?? null,
    createdAt: r.created_at,
  }));
}

export function countUnreadNotifications(userId: string): number {
  ensureSchema();
  return (
    db.prepare('SELECT COUNT(*) AS n FROM board_notification WHERE user_id = ? AND read_at IS NULL').get(userId) as any
  ).n;
}

export function markNotificationRead(userId: string, notificationId: string): void {
  ensureSchema();
  db.prepare('UPDATE board_notification SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL').run(
    Date.now(),
    notificationId,
    userId,
  );
}

export function markAllNotificationsRead(userId: string): number {
  ensureSchema();
  const result = db
    .prepare('UPDATE board_notification SET read_at = ? WHERE user_id = ? AND read_at IS NULL')
    .run(Date.now(), userId);
  return result.changes;
}

// ── 会话对接 ────────────────────────────────────────────────────────────

export function listConversationFiles(userId: string, conversationId: string): ConversationFileBrief[] {
  ensureSchema();
  return (db
    .prepare(
      `SELECT id, name, path, size FROM conversation_file
       WHERE conversation_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 200`,
    )
    .all(conversationId, userId) as any[]).map((r) => ({
    id: r.id,
    name: r.name,
    path: r.path,
    size: r.size ?? 0,
  }));
}

/** 给议题开一条新会话（与 POST /api/conversations 同构；模型取该用户的默认模型） */
export function openIssueConversation(userId: string, issueId: string): { conversationId: string } {
  ensureSchema();
  const issue = requireIssue(userId, issueId);
  if (issue.conversationId) return { conversationId: issue.conversationId };
  const model = db
    .prepare(`SELECT id, platform_id FROM model WHERE user_id = ? AND enabled = 1 ORDER BY ${modelPriorityOrderSql()}, is_default DESC, created_at ASC LIMIT 1`)
    .get(userId) as { id: string; platform_id: string } | undefined;
  if (!model) throw new BoardError('没有可用模型，请先在「设置 → 模型平台」配置并启用模型');
  const conversationId = uuid();
  const now = Date.now();
  db.prepare(
    `INSERT INTO conversation (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json, skill_ids_json, pinned, permission_mode, mode, task_type, title_source, source, source_meta_json, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?, NULL, '[]', '[]', 0, 'readonly', 'office', NULL, 'auto', NULL, ?, ?, ?)`,
  ).run(
    conversationId,
    userId,
    `${issue.identifier} ${issue.title}`.slice(0, 80),
    model.platform_id,
    model.id,
    JSON.stringify({ source: 'task-board', issueId }),
    now,
    now,
  );
  db.prepare(
    'UPDATE board_issue SET conversation_id = ?, workspace_path = COALESCE(workspace_path, ?), version = version + 1, updated_at = ? WHERE id = ?',
  ).run(conversationId, null, now, issueId);
  writeActivity(issueId, 'conversation');
  publish(issue.projectId, issueId);
  return { conversationId };
}

// ── 导出 / 导入 ─────────────────────────────────────────────────────────

export interface BoardExport {
  version: 1;
  exportedAt: number;
  project: { name: string; key: string; readme: string; automation: Record<string, unknown> };
  issues: Array<BoardIssue & { comments: BoardComment[]; blockedBy: string[]; parent: string[] }>;
}

export function exportProject(userId: string, projectId: string): BoardExport {
  ensureSchema();
  const project = requireProject(userId, projectId);
  const issues = listIssues(userId, projectId);
  const byId = new Map(issues.map((i) => [i.id, i]));
  return {
    version: 1,
    exportedAt: Date.now(),
    project: { name: project.name, key: project.key, readme: project.readme, automation: project.automation },
    issues: issues.map((issue) => {
      const relations = db
        .prepare('SELECT from_issue_id, to_issue_id, type FROM board_relation WHERE to_issue_id = ? OR from_issue_id = ?')
        .all(issue.id, issue.id) as Array<{ from_issue_id: string; to_issue_id: string; type: string }>;
      const comments = (db
        .prepare('SELECT * FROM board_comment WHERE issue_id = ? ORDER BY created_at ASC')
        .all(issue.id) as any[]).map(rowToComment);
      return {
        ...issue,
        comments,
        blockedBy: relations
          .filter((r) => r.type === 'blocks' && r.to_issue_id === issue.id && byId.has(r.from_issue_id))
          .map((r) => byId.get(r.from_issue_id)!.identifier),
        parent: relations
          .filter((r) => r.type === 'parent' && r.to_issue_id === issue.id && byId.has(r.from_issue_id))
          .map((r) => byId.get(r.from_issue_id)!.identifier),
      };
    }),
  };
}

/** 导入：新建一个项目再灌议题（不污染当前项目），关系按 identifier 还原 */
export function importProject(
  userId: string,
  _targetProjectId: string,
  data: unknown,
): { imported: number; project: BoardProject } {
  ensureSchema();
  if (!data || typeof data !== 'object') throw new BoardError('导入内容不是合法的 JSON 对象');
  const payload = data as Partial<BoardExport>;
  const issues = Array.isArray(payload.issues) ? payload.issues : [];
  if (!issues.length) throw new BoardError('导入内容里没有议题');
  const baseName = payload.project && typeof payload.project.name === 'string' ? payload.project.name : '导入的看板';
  const project = createProject(userId, {
    name: `${baseName}（导入 ${new Date().toLocaleDateString('zh-CN')}）`,
    readme: payload.project?.readme ?? '',
  });
  const identifierToId = new Map<string, string>();
  const created: Array<{ issue: BoardIssue; blockedBy: string[]; parent: string[] }> = [];
  for (const raw of issues) {
    const issue = createIssue(userId, {
      projectId: project.id,
      title: raw.title,
      description: raw.description,
      status: BOARD_STATUSES.includes(raw.status as BoardIssueStatus) ? raw.status : 'todo',
      priority: BOARD_PRIORITIES.includes(raw.priority as BoardIssuePriority) ? raw.priority : 'medium',
      labels: Array.isArray(raw.labels) ? raw.labels : [],
      startAt: raw.startAt ?? null,
      dueAt: raw.dueAt ?? null,
    });
    if (raw.identifier) identifierToId.set(String(raw.identifier), issue.id);
    created.push({
      issue,
      blockedBy: Array.isArray((raw as any).blockedBy) ? (raw as any).blockedBy.map((x: unknown) => String(x)) : [],
      parent: Array.isArray((raw as any).parent) ? (raw as any).parent.map((x: unknown) => String(x)) : [],
    });
  }
  for (const entry of created) {
    for (const blocker of entry.blockedBy) {
      const from = identifierToId.get(blocker);
      if (from) addRelation(userId, { fromIssueId: from, toIssueId: entry.issue.id, type: 'blocks' });
    }
    for (const parent of entry.parent) {
      const from = identifierToId.get(parent);
      if (from) addRelation(userId, { fromIssueId: from, toIssueId: entry.issue.id, type: 'parent' });
    }
  }
  return { imported: created.length, project };
}

// ── 自动认领 ────────────────────────────────────────────────────────────

// ── 智能体工具面（api_board_*）────────────────────────────────────────────
//
// 语义约束刻意放在这一层而不是 executor：认领/流转/评论的闸门（状态、阻塞、会话独占）
// 是**业务规则**，REST 与工具两条入口必须同一套，不能各写一份。

/** 按 id 或编号（YZ-3 / yz-3）查找议题；找不到返回 null（工具层要给可读提示） */
export function findIssueByRef(userId: string, ref: string): BoardIssue | null {
  ensureSchema();
  const raw = str(ref).trim();
  if (!raw) return null;
  const byId = db.prepare('SELECT * FROM board_issue WHERE id = ?').get(raw) as any;
  if (byId) {
    requireProject(userId, byId.project_id);
    return rowToIssue(byId);
  }
  const byIdentifier = db
    .prepare('SELECT * FROM board_issue WHERE UPPER(identifier) = ?')
    .get(raw.toUpperCase()) as any;
  if (!byIdentifier) return null;
  requireProject(userId, byIdentifier.project_id);
  return rowToIssue(byIdentifier);
}

export interface BoardIssueFilter {
  projectId?: string;
  status?: string;
  priority?: string;
  label?: string;
  query?: string;
  limit?: number;
}

/** 跨项目列议题（工具层用）：带过滤，按项目 + 编号排序 */
export function listIssuesForUser(userId: string, filter: BoardIssueFilter = {}): BoardIssue[] {
  ensureSchema();
  const projects = filter.projectId
    ? [requireProject(userId, filter.projectId)]
    : listProjects(userId);
  const limit = Number(filter.limit) > 0 ? Math.min(Number(filter.limit), 200) : 100;
  const out: BoardIssue[] = [];
  for (const project of projects) {
    for (const issue of listIssues(userId, project.id)) {
      if (filter.status && issue.status !== filter.status) continue;
      if (filter.priority && issue.priority !== filter.priority) continue;
      if (filter.label && !issue.labels.includes(filter.label)) continue;
      if (filter.query) {
        const q = filter.query.toLowerCase();
        const hit =
          issue.title.toLowerCase().includes(q) ||
          issue.description.toLowerCase().includes(q) ||
          issue.identifier.toLowerCase().includes(q);
        if (!hit) continue;
      }
      out.push(issue);
    }
  }
  return out.slice(0, limit);
}

/** 读项目约定（智能体规划前先读它）；不传 projectId 时返回当前用户第一个项目 */
export function getProjectReadme(userId: string, projectId?: string): { id: string; name: string; readme: string } {
  ensureSchema();
  const projects = listProjects(userId);
  const project = projectId ? requireProject(userId, projectId) : projects[0];
  if (!project) throw new BoardError('还没有看板项目，先在「任务看板」新建一个', 404);
  return { id: project.id, name: project.name, readme: project.readme };
}

export interface ClaimIssueInput {
  agentId?: string;
  conversationId?: string;
  workspacePath?: string;
  expectedVersion?: number;
  /** 人工认领：把是谁认领的记进受派人 */
  assignee?: { id: string; kind: 'user' | 'agent'; name?: string };
}

/**
 * 认领议题：todo → in_progress，并把「哪个会话/哪个智能体/哪个目录在干」记下来。
 *
 * 三条硬闸（用户拍板）：
 *   ① 只有「等待认领」能认领，处理中/已完成的不许抢占；
 *   ② 前置议题没完成（blocks 关系）不许开工；
 *   ③ 一条议题同时只归一个会话，换个会话必须先放手。
 */
export function claimIssue(userId: string, issueRef: string, input: ClaimIssueInput = {}): BoardIssue {
  ensureSchema();
  const issue = findIssueByRef(userId, issueRef);
  if (!issue) throw new BoardError(`议题不存在：${issueRef}（先用 api_board_issue_list 查编号）`, 404);
  assertVersion(issue, input.expectedVersion);
  if (issue.status !== 'todo') {
    throw new BoardError(`只有「等待认领」的议题可以认领（当前状态：${issue.status}）`);
  }
  const blockers = db
    .prepare(
      `SELECT i.identifier, i.status FROM board_relation r JOIN board_issue i ON i.id = r.from_issue_id
       WHERE r.to_issue_id = ? AND r.type = 'blocks' AND i.status NOT IN ('done', 'canceled')`,
    )
    .all(issue.id) as Array<{ identifier: string; status: string }>;
  if (blockers.length) {
    throw new BoardError(
      `前置议题未完成，暂不能认领：${blockers.map((b) => `${b.identifier}(${b.status})`).join('、')}`,
    );
  }
  // 认领必须带「谁在干」：智能体 / 会话 / 认领人至少一个，否则认领等于没落地
  if (!input.agentId && !input.conversationId && !input.assignee?.id) {
    throw new BoardError('认领需要指明智能体（agentId）、会话（conversationId）或认领人（assignee）');
  }
  // 会话独占：已绑死在别的会话上时，即使调用方没传 conversationId 也不许抢
  if (issue.conversationId && issue.conversationId !== (input.conversationId ? String(input.conversationId) : null)) {
    throw new BoardError('这条议题已经绑在别的会话上，先让那个会话放手');
  }
  const now = Date.now();
  // CAS：版本号作为乐观锁写进 WHERE，避免两次认领之间的竞态把状态覆盖掉
  const result = db.prepare(
    `UPDATE board_issue SET status = 'in_progress',
       assignee_agent_id = COALESCE(?, assignee_agent_id),
       conversation_id = COALESCE(?, conversation_id),
       workspace_path = COALESCE(?, workspace_path),
       version = version + 1, updated_at = ?
     WHERE id = ? AND version = ?`,
  ).run(
    input.agentId ? String(input.agentId) : null,
    input.conversationId ? String(input.conversationId) : null,
    input.workspacePath ? String(input.workspacePath) : null,
    now,
    issue.id,
    issue.version,
  );
  if (result.changes === 0) {
    throw new BoardError('议题已被其他人改过，请刷新后重试', 409);
  }
  writeActivity(issue.id, 'claimed', {
    actorKind: 'agent',
    fromStatus: issue.status,
    toStatus: 'in_progress',
  });
  // 认领即「我是受派人之一」：详情页的受派人清单要能看见是谁在干
  const claimer = input.assignee?.id
    ? { id: String(input.assignee.id), kind: input.assignee.kind === 'agent' ? ('agent' as const) : ('user' as const), name: input.assignee.name || String(input.assignee.id) }
    : input.agentId
      ? { id: String(input.agentId), kind: 'agent' as const, name: String(input.agentId) }
      : null;
  if (claimer) {
    const current = requireIssue(userId, issue.id).assignees;
    if (!current.some((a) => a.id === claimer.id && a.kind === claimer.kind)) {
      db.prepare('UPDATE board_issue SET assignees_json = ? WHERE id = ?').run(
        JSON.stringify([...current, claimer]),
        issue.id,
      );
    }
  }
  publish(issue.projectId, issue.id);
  return requireIssue(userId, issue.id);
}

/** 自动认领候选：等待认领 + 没有被未完成的阻塞关系挡住 + 没打 no-auto-claim 标签 */
export function autoClaimCandidates(projectId: string, limit: number): BoardIssue[] {
  ensureSchema();
  const rows = db
    .prepare(
      `SELECT i.* FROM board_issue i
       WHERE i.project_id = ? AND i.status = 'todo'
         AND NOT EXISTS (
           SELECT 1 FROM board_relation r JOIN board_issue b ON b.id = r.from_issue_id
           WHERE r.to_issue_id = i.id AND r.type = 'blocks' AND b.status NOT IN ('done', 'canceled')
         )
       ORDER BY CASE i.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, i.number ASC
       LIMIT ?`,
    )
    .all(projectId, Math.max(1, limit)) as any[];
  return rows.map(rowToIssue).filter((issue) => !issue.labels.includes('no-auto-claim'));
}

/** 跑一轮自动认领，返回本轮认领的议题数（调度器 60s 调一次） */
export function runTaskBoardAutoClaimTick(now = Date.now()): number {
  ensureSchema();
  const projects = db.prepare('SELECT * FROM board_project').all() as any[];
  let claimedCount = 0;
  for (const rawProject of projects) {
    const automation = parseJson<Record<string, any>>(rawProject.automation_json, {});
    const cfg = automation.autoClaim;
    if (!cfg || cfg.enabled !== true) continue;
    const limit = Number(cfg.maxPerTick) > 0 ? Number(cfg.maxPerTick) : 1;
    for (const issue of autoClaimCandidates(rawProject.id, limit)) {
      db.prepare(
        `UPDATE board_issue SET status = 'in_progress', assignee_agent_id = COALESCE(?, assignee_agent_id),
         version = version + 1, updated_at = ? WHERE id = ?`,
      ).run(cfg.agentId ? String(cfg.agentId) : null, now, issue.id);
      writeActivity(issue.id, 'claimed', { actorKind: 'agent', fromStatus: issue.status, toStatus: 'in_progress' });
      publish(rawProject.id, issue.id);
      claimedCount += 1;
    }
  }
  return claimedCount;
}

// ── 任务分派 / 转测试 / 打回缺陷 / 审批（OA 地基）──────────────────────────
//
// 用户要的流程：建单 → 分给一个人或一批人 → 认领做完 → 交给测试 →
// 测试通过 / 打回（打回自动生成缺陷单派回开发）→ 需要时走审批。
// 这一层只做**状态与指派的事实记录**，不假装会通知人（通知留给后续 OA 批次）。

export interface AssignableActor {
  id: string;
  kind: 'user' | 'agent' | 'role' | 'org';
  name: string;
}

/** 可分派的对象：人 / 智能体 / 角色 / 组织（组织与角色挂审批时展开成具体的人） */
export function listAssignableActors(): {
  users: AssignableActor[];
  agents: AssignableActor[];
  roles: AssignableActor[];
  orgs: AssignableActor[];
} {
  ensureSchema();
  const users = (db.prepare("SELECT id, username AS name FROM user ORDER BY created_at ASC LIMIT 200").all() as any[]).map(
    (r) => ({ id: r.id, kind: 'user' as const, name: r.name || r.id }),
  );
  const agents = (db.prepare('SELECT id, name FROM agent ORDER BY created_at ASC LIMIT 200').all() as any[]).map((r) => ({
    id: r.id,
    kind: 'agent' as const,
    name: r.name || r.id,
  }));
  let roles: AssignableActor[] = [];
  let orgs: AssignableActor[] = [];
  try {
    roles = (db.prepare('SELECT id, name FROM role ORDER BY name ASC LIMIT 200').all() as any[]).map((r) => ({
      id: r.id,
      kind: 'role' as const,
      name: r.name || r.id,
    }));
    orgs = (db.prepare('SELECT id, name FROM org ORDER BY sort_order ASC, created_at ASC LIMIT 200').all() as any[]).map(
      (r) => ({ id: r.id, kind: 'org' as const, name: r.name || r.id }),
    );
  } catch {
    /* 老库没有 org/role 表时给空 */
  }
  return { users, agents, roles, orgs };
}

/** 把角色 / 组织展开成具体的人（user_role ∪ org_role，再取 user_org 成员）；agent 原样保留 */
export function resolveApprovers(assignees: BoardAssignee[]): BoardAssignee[] {
  const out = new Map<string, BoardAssignee>();
  const addUser = (id: string, name: string) => out.set(`user:${id}`, { id, kind: 'user', name });
  for (const actor of assignees) {
    if (actor.kind === 'agent') {
      out.set(`agent:${actor.id}`, actor);
      continue;
    }
    if (actor.kind === 'user') {
      addUser(actor.id, actor.name);
      continue;
    }
    try {
      if (actor.kind === 'role') {
        const rows = db
          .prepare(
            `SELECT DISTINCT u.id, u.username FROM user_role ur JOIN user u ON u.id = ur.user_id WHERE ur.role_id = ?
             UNION
             SELECT DISTINCT u.id, u.username FROM org_role orl JOIN user_org uo ON uo.org_id = orl.org_id
               JOIN user u ON u.id = uo.user_id WHERE orl.role_id = ?`,
          )
          .all(actor.id, actor.id) as any[];
        for (const row of rows) addUser(row.id, row.username || row.id);
      } else if (actor.kind === 'orgLeader') {
        // 组织负责人：本组织没配负责人就沿父组织往上找（对齐「部门负责人」的直觉）
        let cursor: string | null = actor.id;
        const seen = new Set<string>();
        while (cursor && !seen.has(cursor)) {
          seen.add(cursor);
          const row = db.prepare('SELECT leader_id, parent_id FROM org WHERE id = ?').get(cursor) as any;
          if (!row) break;
          if (row.leader_id) {
            const u = db.prepare('SELECT id, username FROM user WHERE id = ?').get(row.leader_id) as any;
            if (u) addUser(u.id, u.username || u.id);
            break;
          }
          cursor = row.parent_id ?? null;
        }
      } else if (actor.kind === 'managerChain') {
        // 连续多级上级：沿 manager_id 逐级往上取，最多 levels 级（对齐飞书「连续多级上级」）
        const levels = Math.min(Math.max(Number(actor.levels) || 2, 1), 5);
        let cursor: string = actor.id;
        const seen = new Set<string>();
        for (let i = 0; i < levels; i += 1) {
          const row = db.prepare('SELECT manager_id FROM user WHERE id = ?').get(cursor) as any;
          const next = row?.manager_id as string | null;
          if (!next || seen.has(next)) break;
          seen.add(next);
          const u = db.prepare('SELECT id, username FROM user WHERE id = ?').get(next) as any;
          if (u) addUser(u.id, u.username || u.id);
          cursor = next;
        }
      } else if (actor.kind === 'manager') {
        // 直属上级：沿 manager_id 往上找一级（找不到就没人，由调用方跳过该节点）
        const row = db.prepare('SELECT manager_id FROM user WHERE id = ?').get(actor.id) as any;
        if (row?.manager_id) {
          const u = db.prepare('SELECT id, username FROM user WHERE id = ?').get(row.manager_id) as any;
          if (u) addUser(u.id, u.username || u.id);
        }
      } else if (actor.kind === 'org') {
        const collect = (orgId: string) => {
          const rows = db
            .prepare('SELECT u.id, u.username FROM user_org uo JOIN user u ON u.id = uo.user_id WHERE uo.org_id = ?')
            .all(orgId) as any[];
          for (const row of rows) addUser(row.id, row.username || row.id);
        };
        collect(actor.id);
        for (const child of db.prepare('SELECT id FROM org WHERE parent_id = ?').all(actor.id) as Array<{ id: string }>) {
          collect(child.id);
        }
      }
    } catch {
      /* 表缺失时忽略 */
    }
  }
  return [...out.values()];
}

/** 规整受派人入参：丢掉空 id，kind 只认四种来源，同来源同名去重 */
function normalizeAssignees(input: unknown): BoardAssignee[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: BoardAssignee[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = str(item.id).trim();
    if (!id) continue;
    const kind: BoardAssignee['kind'] =
      item.kind === 'agent'
        ? 'agent'
        : item.kind === 'role'
          ? 'role'
          : item.kind === 'org'
            ? 'org'
            : item.kind === 'orgLeader'
              ? 'orgLeader'
              : item.kind === 'manager'
                ? 'manager'
                : item.kind === 'managerChain'
                  ? 'managerChain'
                  : 'user';
    const key = `${kind}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id,
      kind,
      name: str(item.name) || id,
      ...(kind === 'managerChain' ? { levels: Math.min(Math.max(Number(item.levels) || 2, 1), 5) } : {}),
    });
  }
  return out;
}

/** 分派：整体替换受派人清单（可多人、人机混合） */
export function assignIssue(
  userId: string,
  issueRef: string,
  assignees: unknown,
  expectedVersion?: unknown,
): BoardIssue {
  ensureSchema();
  const issue = findIssueByRef(userId, issueRef);
  if (!issue) throw new BoardError(`议题不存在：${issueRef}`, 404);
  assertVersion(issue, expectedVersion);
  const list = normalizeAssignees(assignees);
  const firstAgent = list.find((a) => a.kind === 'agent') || null;
  db.prepare(
    'UPDATE board_issue SET assignees_json = ?, assignee_agent_id = ?, version = version + 1, updated_at = ? WHERE id = ?',
  ).run(JSON.stringify(list), firstAgent ? firstAgent.id : null, Date.now(), issue.id);
  writeActivity(issue.id, list.length ? 'assigned' : 'unassigned');
  if (list.length) {
    notifyAssignees(list, {
      issueId: issue.id,
      kind: 'assigned',
      title: `【${issue.identifier}】分派给你`,
      body: issue.title,
    });
  }
  publish(issue.projectId, issue.id);
  return requireIssue(userId, issue.id);
}

/** 移交测试：in_progress → in_review，可同时把测试人挂上 */
export function submitForReview(
  userId: string,
  issueRef: string,
  input: { reviewer?: unknown; expectedVersion?: unknown } = {},
): BoardIssue {
  ensureSchema();
  const issue = findIssueByRef(userId, issueRef);
  if (!issue) throw new BoardError(`议题不存在：${issueRef}`, 404);
  assertVersion(issue, input.expectedVersion);
  if (issue.status !== 'in_progress') {
    throw new BoardError(`只有「处理中」的议题能转测试（当前：${issue.status}）`);
  }
  const reviewer = normalizeAssignees(input.reviewer ? [input.reviewer] : [])[0];
  const assignees = reviewer && !issue.assignees.some((a) => a.id === reviewer.id && a.kind === reviewer.kind)
    ? [...issue.assignees, reviewer]
    : issue.assignees;
  db.prepare(
    "UPDATE board_issue SET status = 'in_review', assignees_json = ?, version = version + 1, updated_at = ? WHERE id = ?",
  ).run(JSON.stringify(assignees), Date.now(), issue.id);
  writeActivity(issue.id, 'submitted_for_review', { fromStatus: issue.status, toStatus: 'in_review' });
  if (reviewer) {
    notifyAssignees([reviewer], {
      issueId: issue.id,
      kind: 'review',
      title: `【${issue.identifier}】等你测试`,
      body: issue.title,
    });
  }
  // 项目里配了审批模板就自动挂上（同一环节已有未驳回的审批单则跳过，避免重复挂）
  const project = requireProject(userId, issue.projectId);
  const mounted = mountWorkflowApprovals(issue.id, project.workflow);
  if (mounted) writeActivity(issue.id, 'approval_requested');
  publish(issue.projectId, issue.id);
  return requireIssue(userId, issue.id);
}

/** 按项目审批模板生成审批单，返回新挂了几条（抄送节点只发通知，不建单） */
export function mountWorkflowApprovals(issueId: string, workflow: BoardWorkflow): number {
  const existing = new Set(
    listApprovals(issueId)
      .filter((a) => a.status !== 'rejected')
      .map((a) => a.step),
  );
  let mounted = 0;
  const issueRow = db.prepare('SELECT identifier, title, priority, issue_type FROM board_issue WHERE id = ?').get(issueId) as any;
  const label = issueRow?.identifier || '议题';
  const nodes = workflow.nodes;
  const indexById = new Map(nodes.map((node, index) => [node.id, index]));

  // 线性的节点表 + 条件分支跳转：条件节点命中分支就跳到目标节点（可以往前跳 = 循环）
  let active = true;
  let cursor = 0;
  let guard = 0;
  while (cursor >= 0 && cursor < nodes.length && guard < 500) {
    guard += 1;
    const node = nodes[cursor];
    if (node.type === 'condition') {
      if (node.branches?.length) {
        const hit = node.branches.find((branch) => matchesIssueCondition(branch, issueRow));
        const target = hit?.target || node.elseTarget;
        const next = target ? indexById.get(target) : undefined;
        if (next !== undefined && next !== cursor) {
          cursor = next;
          continue;
        }
        cursor += 1;
        continue;
      }
      // 旧式单条件门控：不命中就跳过后续节点，直到下一个条件节点重新判定
      active = matchesIssueCondition(node.condition, issueRow);
      cursor += 1;
      continue;
    }
    if (!active) {
      cursor += 1;
      continue;
    }
    if (node.type === 'cc') {
      notifyAssignees(resolveApprovers(node.approvers), {
        issueId,
        kind: 'cc',
        title: `【${label}】抄送给你：${node.name}`,
        body: issueRow?.title || '',
      });
      cursor += 1;
      continue;
    }
    if (node.type !== 'approver') {
      cursor += 1;
      continue;
    }
    if (existing.has(node.name)) {
      cursor += 1;
      continue;
    }

    const resolved = resolveApprovers(node.approvers);
    // 角色/组织展开后一个人都没有：配置错误必须显性报错，不能静默跳过让闸门消失
    if (!resolved.length && node.auto === 'manual') {
      throw new BoardError(
        `审批节点「${node.name}」没有解析出任何审批人（角色/组织可能没有成员），请先补人或改节点配置`,
      );
    }
    const autoApproved = node.auto === 'approve';
    const autoRejected = node.auto === 'reject';
    db.prepare(
      `INSERT INTO board_approval (id, issue_id, step, status, requested_by, approvers_json, decided_by, comment,
        form_id, mode, read_fields_json, edit_fields_json, timeout_at, timeout_action, decided_json, created_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
    ).run(
      uuid(),
      issueId,
      node.name,
      autoApproved ? 'approved' : autoRejected ? 'rejected' : 'pending',
      '',
      JSON.stringify(resolved),
      autoApproved || autoRejected ? 'system' : '',
      autoApproved ? '节点配置为自动通过' : autoRejected ? '节点配置为自动拒绝' : '',
      node.formId || null,
      node.mode,
      JSON.stringify(node.formReadFields || []),
      JSON.stringify(node.formEditFields || []),
      node.timeoutHours ? Date.now() + node.timeoutHours * 3600_000 : null,
      node.timeoutAction || null,
      Date.now(),
      autoApproved || autoRejected ? Date.now() : null,
    );
    if (!autoApproved && !autoRejected) {
      notifyAssignees(resolved, {
        issueId,
        kind: 'approval',
        title: `【${label}】待审批：${node.name}`,
        body: issueRow?.title || '',
      });
    }
    mounted += 1;
    cursor += 1;
  }
  return mounted;
}

// ── 循环审批的轮次 ──────────────────────────────────────────────────────

export function getFlowRound(issueId: string): number {
  ensureSchema();
  const row = db.prepare('SELECT round FROM board_flow_state WHERE issue_id = ?').get(issueId) as any;
  return row?.round ?? 0;
}

function setFlowRound(issueId: string, round: number): void {
  db.prepare(
    'INSERT INTO board_flow_state (issue_id, round, updated_at) VALUES (?, ?, ?) ON CONFLICT(issue_id) DO UPDATE SET round = ?, updated_at = ?',
  ).run(issueId, round, Date.now(), round, Date.now());
}

/** 重置整条流程（循环重启）：已批的也回到待审，轮次 +1 */
function restartFlow(userId: string, issue: BoardIssue, workflow: BoardWorkflow): void {
  db.prepare('UPDATE board_approval SET status = ?, decided_by = ?, decided_json = ?, decided_at = NULL WHERE issue_id = ?').run(
    'pending',
    '',
    '[]',
    issue.id,
  );
  const round = getFlowRound(issue.id) + 1;
  setFlowRound(issue.id, round);
  mountWorkflowApprovals(issue.id, workflow);
  const people = resolveApprovers(
    workflow.nodes.filter((node) => node.type === 'approver').flatMap((node) => node.approvers),
  );
  notifyAssignees(people, {
    issueId: issue.id,
    kind: 'approval',
    title: `【${issue.identifier}】被驳回，流程重开（第 ${round} 轮）`,
    body: issue.title,
  });
  writeActivity(issue.id, 'flow_restarted');
  publish(issue.projectId, issue.id);
}

/** 条件分支判据：支持议题的 priority / issueType / title（eq、contains、gt、lt） */
function matchesIssueCondition(
  condition: BoardFlowNode['condition'] | undefined,
  issueRow: any,
): boolean {
  if (!condition || !condition.field) return true;
  const map: Record<string, string> = {
    priority: String(issueRow?.priority ?? ''),
    issueType: String(issueRow?.issue_type ?? ''),
    title: String(issueRow?.title ?? ''),
    identifier: String(issueRow?.identifier ?? ''),
  };
  const raw = map[condition.field];
  if (raw === undefined) return false;
  if (condition.op === 'contains') return raw.includes(condition.value);
  if (condition.op === 'eq') return raw === condition.value;
  const left = Number(raw);
  const right = Number(condition.value);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
  return condition.op === 'gt' ? left > right : left < right;
}

export interface RejectResult {
  issue: BoardIssue;
  bug: BoardIssue | null;
}

/**
 * 测试打回：in_review → in_progress，并（默认）自动开一张缺陷单派回开发。
 * 缺陷单挂在同一个项目下，标题带 [Bug]，parentIssueId 指回原单，方便追「这个 bug 是哪条需求引出的」。
 */
export function rejectToDev(
  userId: string,
  issueRef: string,
  input: { reason?: unknown; dev?: unknown; createBug?: unknown; expectedVersion?: unknown } = {},
): RejectResult {
  ensureSchema();
  const issue = findIssueByRef(userId, issueRef);
  if (!issue) throw new BoardError(`议题不存在：${issueRef}`, 404);
  assertVersion(issue, input.expectedVersion);
  if (issue.status !== 'in_review') {
    throw new BoardError(`只有「等你确认」的议题能打回（当前：${issue.status}）`);
  }
  const reason = str(input.reason).trim();
  if (!reason) throw new BoardError('打回必须写原因（测试看到了什么、期望是什么）');
  const dev = normalizeAssignees(input.dev ? [input.dev] : [])[0] || issue.assignees.find((a) => a.kind === 'user') || null;

  db.prepare(
    "UPDATE board_issue SET status = 'in_progress', assignees_json = ?, version = version + 1, updated_at = ? WHERE id = ?",
  ).run(
    JSON.stringify(dev && !issue.assignees.some((a) => a.id === dev.id && a.kind === dev.kind)
      ? [...issue.assignees, dev]
      : issue.assignees),
    Date.now(),
    issue.id,
  );
  writeActivity(issue.id, 'rejected_to_dev', { fromStatus: issue.status, toStatus: 'in_progress' });
  addComment(userId, issue.id, { kind: 'requirement', body: `**测试打回**：${reason}`, authorKind: 'user' });
  if (dev) {
    notifyAssignees([dev], {
      issueId: issue.id,
      kind: 'rejected',
      title: `【${issue.identifier}】被测试打回`,
      body: reason,
    });
  }

  let bug: BoardIssue | null = null;
  if (input.createBug !== false) {
    bug = createIssue(userId, {
      projectId: issue.projectId,
      title: `[Bug] ${issue.title}`,
      description: `来源议题：${issue.identifier}\n\n${reason}`,
      status: 'todo',
      priority: 'high',
      issueType: 'bug',
      parentIssueId: issue.id,
      assignees: dev ? [dev] : [],
      labels: ['bug'],
    });
    writeActivity(issue.id, 'bug_created');
  }
  publish(issue.projectId, issue.id);
  return { issue: requireIssue(userId, issue.id), bug };
}

export function listApprovals(issueId: string): BoardApproval[] {
  ensureSchema();
  return (db.prepare('SELECT * FROM board_approval WHERE issue_id = ? ORDER BY created_at ASC').all(issueId) as any[]).map(
    (r) => ({
      id: r.id,
      issueId: r.issue_id,
      step: r.step,
      status: r.status,
      requestedBy: r.requested_by ?? '',
      approvers: parseJson<BoardAssignee[]>(r.approvers_json, []),
      decidedBy: r.decided_by ?? '',
      comment: r.comment ?? '',
      formId: r.form_id ?? null,
      formData: parseJson<Record<string, unknown> | null>(r.form_data_json, null),
      readFields: parseJson<string[]>(r.read_fields_json, []),
      editFields: parseJson<string[]>(r.edit_fields_json, []),
      timeoutAt: r.timeout_at ?? null,
      timeoutAction: r.timeout_action ?? null,
      mode: (r.mode === 'all' || r.mode === 'sequential' ? r.mode : 'any') as BoardApproverMode,
      decided: parseJson<string[]>(r.decided_json, []),
      createdAt: r.created_at,
      decidedAt: r.decided_at ?? null,
    }),
  );
}

/** 按表单模板校验并裁剪提交数据：必填没填就报可读错误，没在模板里的键丢掉 */
function collectFormData(
  form: BoardFormTemplate | undefined,
  input: unknown,
): Record<string, unknown> | null {
  if (!form) {
    if (input && typeof input === 'object') return input as Record<string, unknown>;
    return null;
  }
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const data: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const field of form.fields) {
    const value = raw[field.key];
    const empty =
      value === undefined ||
      value === null ||
      (typeof value === 'string' && !value.trim()) ||
      (Array.isArray(value) && !value.length);
    if (empty) {
      if (field.required) missing.push(field.label);
      continue;
    }
    if (field.type === 'number') {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new BoardError(`表单字段「${field.label}」必须是数字`);
      data[field.key] = n;
    } else if (field.type === 'checkbox') {
      data[field.key] = value === true || value === 'true' || value === 1;
    } else {
      data[field.key] = String(value);
    }
  }
  if (missing.length) throw new BoardError(`必填表单项未填：${missing.join('、')}`);
  return Object.keys(data).length ? data : null;
}

/** 自动通过规则：值相等 / 大于 / 小于 / 包含 */
function matchesAutoApprove(rule: BoardAutoApprove, data: Record<string, unknown> | null): boolean {
  if (!rule.enabled || !data) return false;
  const raw = data[rule.field];
  if (raw === undefined || raw === null) return false;
  if (rule.op === 'contains') return String(raw).includes(rule.value);
  if (rule.op === 'eq') return String(raw) === rule.value;
  const left = Number(raw);
  const right = Number(rule.value);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
  return rule.op === 'gt' ? left > right : left < right;
}

/**
 * 发起审批：一条议题可挂多步，每步指定审批人（人/智能体都行）。
 * 若该环节绑了表单：按模板校验必填并落库；若环节配了自动通过规则且命中，
 * 直接记为 approved（decidedBy = system），不必人再点一次。
 */
export function requestApproval(
  userId: string,
  issueRef: string,
  input: {
    step?: unknown;
    approvers?: unknown;
    comment?: unknown;
    requestedBy?: unknown;
    formId?: unknown;
    formData?: unknown;
  } = {},
): BoardApproval {
  ensureSchema();
  const issue = findIssueByRef(userId, issueRef);
  if (!issue) throw new BoardError(`议题不存在：${issueRef}`, 404);
  const approvers = normalizeAssignees(input.approvers);
  if (!approvers.length) throw new BoardError('审批至少要指定一个审批人');
  const step = str(input.step).trim() || '审批';
  const project = requireProject(userId, issue.projectId);
  const stepConfig = project.workflow.nodes.find((n) => n.type === 'approver' && n.name === step);
  const formId = str(input.formId).trim() || stepConfig?.formId || '';
  const form = formId ? project.workflow.forms.find((f) => f.id === formId) : undefined;
  const formData = collectFormData(form, input.formData);
  const auto = stepConfig?.autoApprove;
  const autoApproved = auto ? matchesAutoApprove(auto, formData) : false;
  const autoComment = auto
    ? `命中自动通过规则：${auto.field} ${auto.op} ${auto.value}`
    : '';
  const id = uuid();
  const now = Date.now();
  db.prepare(
    `INSERT INTO board_approval (id, issue_id, step, status, requested_by, approvers_json, decided_by, comment,
      form_id, form_data_json, mode, read_fields_json, edit_fields_json, timeout_at, timeout_action, decided_json, created_at, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
  ).run(
    id,
    issue.id,
    step,
    autoApproved ? 'approved' : 'pending',
    str(input.requestedBy) || '',
    JSON.stringify(approvers),
    autoApproved ? 'system' : '',
    autoApproved ? autoComment : str(input.comment),
    form ? form.id : null,
    formData ? JSON.stringify(formData) : null,
    stepConfig?.mode || 'any',
    JSON.stringify(stepConfig?.formReadFields || []),
    JSON.stringify(stepConfig?.formEditFields || []),
    stepConfig?.timeoutHours ? now + stepConfig.timeoutHours * 3600_000 : null,
    stepConfig?.timeoutAction || null,
    now,
    autoApproved ? now : null,
  );
  writeActivity(issue.id, autoApproved ? 'approval_auto' : 'approval_requested');
  if (!autoApproved) {
    notifyAssignees(approvers, {
      issueId: issue.id,
      kind: 'approval',
      title: `【${issue.identifier}】待审批：${step}`,
      body: issue.title,
    });
  }
  publish(issue.projectId, issue.id);
  return listApprovals(issue.id).find((a) => a.id === id)!;
}

/**
 * 给已挂上的审批单补填表单（模板自动挂载时表单是空的）。
 * 填完如果命中该环节的自动通过规则，直接置为 approved（decidedBy=system）。
 */
export function fillApprovalForm(
  userId: string,
  approvalId: string,
  formData: unknown,
): BoardApproval {
  ensureSchema();
  const row = db.prepare('SELECT * FROM board_approval WHERE id = ?').get(approvalId) as any;
  if (!row) throw new BoardError('审批单不存在', 404);
  const issue = requireIssue(userId, row.issue_id);
  if (row.status !== 'pending') throw new BoardError(`这条审批已经处理过（${row.status}）`);
  const project = requireProject(userId, issue.projectId);
  const form = row.form_id ? project.workflow.forms.find((f) => f.id === row.form_id) : undefined;
  if (!form) throw new BoardError('这条审批没有绑定表单');
  const data = collectFormData(form, formData);
  const stepConfig = project.workflow.nodes.find((n) => n.type === 'approver' && n.name === row.step);
  const auto = stepConfig?.autoApprove;
  const autoApproved = auto ? matchesAutoApprove(auto, data) : false;
  const now = Date.now();
  db.prepare(
    'UPDATE board_approval SET form_data_json = ?, status = ?, decided_by = ?, comment = ?, decided_at = ? WHERE id = ?',
  ).run(
    data ? JSON.stringify(data) : null,
    autoApproved ? 'approved' : 'pending',
    autoApproved ? 'system' : '',
    autoApproved && auto ? `命中自动通过规则：${auto.field} ${auto.op} ${auto.value}` : (row.comment ?? ''),
    autoApproved ? now : null,
    approvalId,
  );
  writeActivity(issue.id, autoApproved ? 'approval_auto' : 'approval_form_filled');
  publish(issue.projectId, issue.id);
  return listApprovals(issue.id).find((a) => a.id === approvalId)!;
}

// ── 审批超时 ────────────────────────────────────────────────────────────

/**
 * 超时处理：到点后按节点配置执行 提醒 / 自动通过 / 自动拒绝。
 * 提醒只发一次（timeout_done 置 1），自动裁决直接改状态并记活动；
 * 由调度器每分钟调一次（与自动认领同一个 automation 模块）。
 */
export function runApprovalTimeoutTick(now = Date.now()): number {
  ensureSchema();
  const rows = db.prepare(
    `SELECT * FROM board_approval
      WHERE status = 'pending' AND timeout_at IS NOT NULL AND timeout_at <= ? AND timeout_done = 0`,
  ).all(now) as any[];
  let handled = 0;
  for (const row of rows) {
    const issue = db.prepare('SELECT * FROM board_issue WHERE id = ?').get(row.issue_id) as any;
    if (!issue) continue;
    const approvers = parseJson<BoardAssignee[]>(row.approvers_json, []);
    const action = (row.timeout_action as 'remind' | 'approve' | 'reject') || 'remind';
    if (action === 'remind') {
      notifyAssignees(approvers, {
        issueId: row.issue_id,
        kind: 'approval',
        title: `【${issue.identifier}】审批超时提醒：${row.step}`,
        body: '这条审批已经到了约定的处理时限',
      });
      db.prepare('UPDATE board_approval SET timeout_done = 1 WHERE id = ?').run(row.id);
      writeActivity(row.issue_id, 'approval_timeout_reminded');
    } else {
      const approved = action === 'approve';
      db.prepare(
        'UPDATE board_approval SET status = ?, decided_by = ?, comment = ?, decided_at = ?, timeout_done = 1 WHERE id = ?',
      ).run(
        approved ? 'approved' : 'rejected',
        'system',
        `超时自动${approved ? '通过' : '拒绝'}`,
        now,
        row.id,
      );
      writeActivity(row.issue_id, approved ? 'approval_timeout_approved' : 'approval_timeout_rejected');
      const issueAssignees = parseJson<BoardAssignee[]>(issue.assignees_json, []);
      notifyAssignees(issueAssignees, {
        issueId: row.issue_id,
        kind: 'approval_result',
        title: `【${issue.identifier}】审批超时自动${approved ? '通过' : '拒绝'}：${row.step}`,
        body: issue.title || '',
      });
      publish(issue.project_id, row.issue_id);
    }
    handled += 1;
  }
  return handled;
}

/**
 * 加签：在待审的审批上追加审批人（会签/依次场景下，新加的人也要表态）。
 * 与「转交」的区别：转交是换人（清空原表态），加签是加人（保留已表态记录）。
 */
export function addApprover(
  userId: string,
  approvalId: string,
  assignees: unknown,
  comment?: unknown,
): BoardApproval {
  ensureSchema();
  const row = db.prepare('SELECT * FROM board_approval WHERE id = ?').get(approvalId) as any;
  if (!row) throw new BoardError('审批单不存在', 404);
  const issue = requireIssue(userId, row.issue_id);
  if (row.status !== 'pending') throw new BoardError(`只有待审的审批能加签（当前：${row.status}）`);
  const resolved = resolveApprovers(normalizeAssignees(assignees));
  if (!resolved.length) throw new BoardError('加签至少要指定一个审批人');
  const existing = parseJson<BoardAssignee[]>(row.approvers_json, []);
  const merged = [...existing];
  const known = new Set(existing.map((a) => `${a.kind}:${a.id}`));
  const added: BoardAssignee[] = [];
  for (const actor of resolved) {
    const key = `${actor.kind}:${actor.id}`;
    if (known.has(key)) continue;
    known.add(key);
    merged.push(actor);
    added.push(actor);
  }
  if (!added.length) throw new BoardError('这些人已经在审批人里了');
  db.prepare('UPDATE board_approval SET approvers_json = ? WHERE id = ?').run(JSON.stringify(merged), approvalId);
  writeActivity(issue.id, 'approval_added_signer');
  notifyAssignees(added, {
    issueId: issue.id,
    kind: 'approval',
    title: `【${issue.identifier}】加签给你：${row.step}`,
    body: str(comment) || issue.title,
  });
  publish(issue.projectId, issue.id);
  return listApprovals(issue.id).find((a) => a.id === approvalId)!;
}

/**
 * 审批人改表单：只允许改节点配置为「可编辑」的字段（formEditFields）；
 * 没配可编辑字段 = 只读，直接报错。
 */
export function updateApprovalForm(
  userId: string,
  approvalId: string,
  patch: unknown,
): BoardApproval {
  ensureSchema();
  const row = db.prepare('SELECT * FROM board_approval WHERE id = ?').get(approvalId) as any;
  if (!row) throw new BoardError('审批单不存在', 404);
  const issue = requireIssue(userId, row.issue_id);
  if (row.status !== 'pending') throw new BoardError('这条审批已经处理过，不能再改表单');
  const project = requireProject(userId, issue.projectId);
  const form = row.form_id ? project.workflow.forms.find((f) => f.id === row.form_id) : undefined;
  if (!form) throw new BoardError('这条审批没有绑定表单');
  const editFields = parseJson<string[]>(row.edit_fields_json, []);
  if (!editFields.length) throw new BoardError('该节点表单为只读，不能修改');
  const incoming = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...(parseJson<Record<string, unknown>>(row.form_data_json, {}) || {}) };
  for (const key of editFields) {
    if (key in incoming) merged[key] = incoming[key];
  }
  const data = collectFormData(form, merged);
  db.prepare('UPDATE board_approval SET form_data_json = ? WHERE id = ?').run(
    data ? JSON.stringify(data) : null,
    approvalId,
  );
  writeActivity(issue.id, 'approval_form_updated');
  publish(issue.projectId, issue.id);
  return listApprovals(issue.id).find((a) => a.id === approvalId)!;
}

/**
 * 转交：把一条待审的审批换人（角色/组织会展开成人）。已批过的人不计入新一轮。
 */
export function transferApproval(
  userId: string,
  approvalId: string,
  assignees: unknown,
  comment?: unknown,
): BoardApproval {
  ensureSchema();
  const row = db.prepare('SELECT * FROM board_approval WHERE id = ?').get(approvalId) as any;
  if (!row) throw new BoardError('审批单不存在', 404);
  const issue = requireIssue(userId, row.issue_id);
  if (row.status !== 'pending') throw new BoardError(`只有待审的审批能转交（当前：${row.status}）`);
  const resolved = resolveApprovers(normalizeAssignees(assignees));
  if (!resolved.length) throw new BoardError('转交至少要指定一个审批人');
  db.prepare('UPDATE board_approval SET approvers_json = ?, decided_json = ?, decided_by = ? WHERE id = ?').run(
    JSON.stringify(resolved),
    '[]',
    str(comment) || '',
    approvalId,
  );
  writeActivity(issue.id, 'approval_transferred');
  notifyAssignees(resolved, {
    issueId: issue.id,
    kind: 'approval',
    title: `【${issue.identifier}】转交给你的审批：${row.step}`,
    body: str(comment) || issue.title,
  });
  publish(issue.projectId, issue.id);
  return listApprovals(issue.id).find((a) => a.id === approvalId)!;
}

/** 催办：再给当前审批人发一次通知 */
export function remindApproval(userId: string, approvalId: string): number {
  ensureSchema();
  const row = db.prepare('SELECT * FROM board_approval WHERE id = ?').get(approvalId) as any;
  if (!row) throw new BoardError('审批单不存在', 404);
  const issue = requireIssue(userId, row.issue_id);
  if (row.status !== 'pending') throw new BoardError('这条审批已经处理过，无需催办');
  const approvers = parseJson<BoardAssignee[]>(row.approvers_json, []);
  const sent = notifyAssignees(approvers, {
    issueId: issue.id,
    kind: 'approval',
    title: `【${issue.identifier}】催办：${row.step}`,
    body: '这条审批还在等你处理',
  });
  writeActivity(issue.id, 'approval_reminded');
  return sent;
}

/** 重开节点（回退到该节点）：清掉已表态记录，回到待审 */
export function resetApproval(userId: string, approvalId: string): BoardApproval {
  ensureSchema();
  const row = db.prepare('SELECT * FROM board_approval WHERE id = ?').get(approvalId) as any;
  if (!row) throw new BoardError('审批单不存在', 404);
  const issue = requireIssue(userId, row.issue_id);
  db.prepare('UPDATE board_approval SET status = ?, decided_by = ?, comment = ?, decided_json = ?, decided_at = NULL WHERE id = ?').run(
    'pending',
    '',
    '',
    '[]',
    approvalId,
  );
  writeActivity(issue.id, 'approval_reopened');
  notifyAssignees(parseJson<BoardAssignee[]>(row.approvers_json, []), {
    issueId: issue.id,
    kind: 'approval',
    title: `【${issue.identifier}】审批被退回重开：${row.step}`,
    body: issue.title,
  });
  publish(issue.projectId, issue.id);
  return listApprovals(issue.id).find((a) => a.id === approvalId)!;
}

/** 审批决定：通过 / 驳回。
 * 会签 / 依次审批：每次通过只记一个人，全部审批人都通过后才置为 approved；
 * 任何一人驳回即整节点 rejected（与钉钉/飞书口径一致）。
 */
export function decideApproval(
  userId: string,
  approvalId: string,
  input: { approve?: unknown; comment?: unknown; decidedBy?: unknown } = {},
): BoardApproval {
  ensureSchema();
  const row = db.prepare('SELECT * FROM board_approval WHERE id = ?').get(approvalId) as any;
  if (!row) throw new BoardError('审批单不存在', 404);
  const issue = requireIssue(userId, row.issue_id);
  if (row.status !== 'pending') throw new BoardError(`这条审批已经处理过（${row.status}）`);

  const approvers = parseJson<BoardAssignee[]>(row.approvers_json, []);
  const decided = parseJson<string[]>(row.decided_json, []);
  const who = str(input.decidedBy) || 'user';
  // 只允许清单内的人表态：会签不能被一个人连点伪造，也不接受外部 id 冒充
  if (!approvers.some((a) => a.id === who)) {
    throw new BoardError('你不在这次审批的审批人清单里，不能替别人表态');
  }
  if (decided.includes(who)) {
    throw new BoardError('你已经表过态了');
  }
  const mode = row.mode === 'all' || row.mode === 'sequential' ? row.mode : 'any';
  if (mode === 'sequential') {
    // 依次审批：只能由「还没表态的第一个人」操作，顺序不能跳
    const next = approvers.find((a) => !decided.includes(a.id));
    if (next && next.id !== who) {
      throw new BoardError(`按顺序审批，当前应由 ${next.name || next.id} 处理`);
    }
  }
  const approve = input.approve === true;
  const now = Date.now();
  const comment = str(input.comment);

  if (!approve) {
    const next = [...new Set([...decided, who])];
    db.prepare(
      'UPDATE board_approval SET status = ?, decided_by = ?, comment = ?, decided_json = ?, decided_at = ? WHERE id = ?',
    ).run('rejected', who, comment, JSON.stringify(next), now, approvalId);
    writeActivity(row.issue_id, 'approval_rejected');
    notifyAssignees(issue.assignees, {
      issueId: issue.id,
      kind: 'approval_result',
      title: `【${issue.identifier}】审批被驳回：${row.step}`,
      body: comment || issue.title,
    });
    // 循环审批：该节点配了「驳回重启」且没超过轮次上限 → 整条流程回到起点重来
    const project = requireProject(userId, issue.projectId);
    const nodeCfg = project.workflow.nodes.find((node) => node.type === 'approver' && node.name === row.step);
    if (nodeCfg?.onReject === 'restart' && getFlowRound(issue.id) < project.workflow.maxRounds) {
      restartFlow(userId, issue, project.workflow);
    }
  } else {
    const next = [...new Set([...decided, who])];
    const done = mode === 'any' || approvers.every((a) => next.includes(a.id));
    db.prepare(
      'UPDATE board_approval SET status = ?, decided_by = ?, comment = ?, decided_json = ?, decided_at = ? WHERE id = ?',
    ).run(done ? 'approved' : 'pending', who, comment, JSON.stringify(next), done ? now : null, approvalId);
    if (done) {
      writeActivity(row.issue_id, 'approval_approved');
      notifyAssignees(issue.assignees, {
        issueId: issue.id,
        kind: 'approval_result',
        title: `【${issue.identifier}】审批通过：${row.step}`,
        body: comment || issue.title,
      });
    }
  }
  publish(issue.projectId, issue.id);
  return listApprovals(row.issue_id).find((a) => a.id === approvalId)!;
}
