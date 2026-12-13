// 任务看板（议题层）存储与闸门 —— 吸收 Codex Taskboard（dashi-taskboard）的议题模型。
//
// ★ 为什么单独一个模块而不是塞进 db.ts 的巨型 exec：
//   看板是**跨会话的项目层**，与会话表解耦；自带建表 + 自带闸门，
//   便于将来整体下线/迁移（与 services/page-assets.ts 同一范式）。
//
// ★ 为什么闸门必须写在服务端而不是提示词里：
//   「等你确认」是产品承诺 —— 智能体无论怎么"想"都不许把议题置为完成，
//   只有用户点验收（acceptIssue）能写 done。同理 backlog 不可认领、
//   不可抢占他人认领、前置未完成不可认领，全部在这里硬拦。
//
// ★ 乐观锁：每次写入都必须带 expectedVersion，不匹配抛
//   `BOARD_ISSUE_VERSION_CONFLICT: expected=.. current=..`
//   （与 services/page-assets.ts 的 PAGE_ASSET_VERSION_CONFLICT 同一风格，路由层转 409）。
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import path from 'node:path';
import { buildGitWorktreeArgs } from '@yan-zhi/core';
import { runCmd } from './exec-cmd.js';


// ───────────────────────── 常量与类型 ─────────────────────────

/** 七态议题状态机（与上游一致，中文名供 UI 展示） */
export const BOARD_STATUSES = [
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'blocked',
  'done',
  'canceled',
] as const;
export type BoardIssueStatus = (typeof BOARD_STATUSES)[number];

export const BOARD_STATUS_LABELS: Record<BoardIssueStatus, string> = {
  backlog: '待立项',
  todo: '等待认领',
  in_progress: '处理中',
  in_review: '等你确认',
  blocked: '遇到阻碍',
  done: '完成',
  canceled: '取消',
};

export const BOARD_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type BoardIssuePriority = (typeof BOARD_PRIORITIES)[number];

export type BoardRelationType = 'parent' | 'blocks' | 'related';
export type BoardActorKind = 'user' | 'agent';
export type BoardCommentKind = 'note' | 'requirement' | 'verification';

/** 建单时允许的初始状态：其余状态必须靠流转获得（避免"一出生就完成"） */
const CREATABLE_STATUSES: BoardIssueStatus[] = ['backlog', 'todo', 'in_progress'];

/** 智能体允许流转到的目标状态（done 永远不在其中 —— 只能用户验收） */
const AGENT_MOVE_TARGETS: BoardIssueStatus[] = ['in_progress', 'in_review', 'blocked', 'canceled'];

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
  userId: string;
  authorKind: BoardActorKind;
  kind: BoardCommentKind;
  body: string;
  verification: { changes?: string; verified?: string; unverified?: string; risks?: string } | null;
  conversationId: string | null;
  createdAt: number;
}

export interface BoardRelation {
  id: string;
  projectId: string;
  fromIssueId: string;
  toIssueId: string;
  type: BoardRelationType;
  createdAt: number;
}

export interface BoardActivity {
  id: string;
  issueId: string;
  actorKind: BoardActorKind;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  detail: Record<string, unknown>;
  createdAt: number;
}

/** 认领绑定：对应上游 threadBinding（会话 / 智能体 / 工作目录 / 空间） */
export interface BoardClaimBinding {
  conversationId: string;
  agentId: string;
  workspacePath: string;
  spaceId: string | null;
}

export interface BoardActor {
  kind: BoardActorKind;
  conversationId?: string | null;
}

// ───────────────────────── 实时事件（供 SSE） ─────────────────────────

export type BoardEvent = {
  type: 'project' | 'issue' | 'comment' | 'relation';
  action: string;
  projectId?: string;
  issueId?: string;
  at: number;
};

const subscribers = new Map<string, Set<(event: BoardEvent) => void>>();

/** 订阅某用户的看板变更；返回退订函数（路由层 sseStream 用） */
export function subscribeBoardEvents(userId: string, onEvent: (event: BoardEvent) => void): () => void {
  let set = subscribers.get(userId);
  if (!set) {
    set = new Set();
    subscribers.set(userId, set);
  }
  set.add(onEvent);
  return () => {
    const current = subscribers.get(userId);
    if (!current) return;
    current.delete(onEvent);
    if (current.size === 0) subscribers.delete(userId);
  };
}

function emit(userId: string, event: Omit<BoardEvent, 'at'>): void {
  const set = subscribers.get(userId);
  if (!set) return;
  const payload: BoardEvent = { ...event, at: Date.now() };
  for (const cb of [...set]) {
    try {
      cb(payload);
    } catch {
      // 单个订阅者写失败（连接已断）不能影响其它订阅者
    }
  }
}

// ───────────────────────── 建表 ─────────────────────────

let schemaReady = false;

export function ensureTaskBoardSchema(): void {
  if (schemaReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS board_project (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      space_id TEXT,
      name TEXT NOT NULL,
      issue_prefix TEXT NOT NULL,
      issue_seq INTEGER NOT NULL DEFAULT 0,
      readme TEXT DEFAULT '',
      default_agent_id TEXT,
      automation_json TEXT DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_project_user ON board_project(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS board_issue (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      identifier TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'medium',
      labels_json TEXT DEFAULT '[]',
      assignee_agent_id TEXT,
      start_at INTEGER,
      due_at INTEGER,
      version INTEGER NOT NULL DEFAULT 1,
      conversation_id TEXT,
      agent_id TEXT,
      workspace_path TEXT,
      git_branch TEXT,
      worktree_path TEXT,
      claimed_at INTEGER,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_issue_project ON board_issue(project_id, status);
    CREATE INDEX IF NOT EXISTS idx_board_issue_conv ON board_issue(conversation_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_board_issue_identifier ON board_issue(project_id, identifier);

    CREATE TABLE IF NOT EXISTS board_issue_comment (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      author_kind TEXT NOT NULL DEFAULT 'user',
      kind TEXT NOT NULL DEFAULT 'note',
      body TEXT NOT NULL,
      verification_json TEXT,
      conversation_id TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_comment_issue ON board_issue_comment(issue_id, created_at);

    CREATE TABLE IF NOT EXISTS board_issue_relation (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      from_issue_id TEXT NOT NULL,
      to_issue_id TEXT NOT NULL,
      type TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_relation_from ON board_issue_relation(from_issue_id);
    CREATE INDEX IF NOT EXISTS idx_board_relation_to ON board_issue_relation(to_issue_id);

    CREATE TABLE IF NOT EXISTS board_issue_activity (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL,
      actor_kind TEXT NOT NULL DEFAULT 'user',
      action TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      detail_json TEXT DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_activity_issue ON board_issue_activity(issue_id, created_at);
    CREATE TABLE IF NOT EXISTS board_issue_attachment (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      conversation_file_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_board_attachment_issue ON board_issue_attachment(issue_id, created_at);

  `);
  schemaReady = true;
}

// ───────────────────────── 行映射与小工具 ─────────────────────────

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToProject(row: any): BoardProject {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    spaceId: row.space_id == null ? null : String(row.space_id),
    name: String(row.name || ''),
    issuePrefix: String(row.issue_prefix || 'ISS'),
    issueSeq: Number(row.issue_seq || 0),
    readme: String(row.readme || ''),
    defaultAgentId: row.default_agent_id == null ? null : String(row.default_agent_id),
    automation: parseJson<Record<string, unknown>>(row.automation_json, {}),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function rowToIssue(row: any): BoardIssue {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    userId: String(row.user_id),
    identifier: String(row.identifier),
    title: String(row.title || ''),
    description: String(row.description || ''),
    status: (BOARD_STATUSES as readonly string[]).includes(String(row.status))
      ? (String(row.status) as BoardIssueStatus)
      : 'todo',
    priority: (BOARD_PRIORITIES as readonly string[]).includes(String(row.priority))
      ? (String(row.priority) as BoardIssuePriority)
      : 'medium',
    labels: parseJson<string[]>(row.labels_json, []),
    assigneeAgentId: row.assignee_agent_id == null ? null : String(row.assignee_agent_id),
    startAt: row.start_at == null ? null : Number(row.start_at),
    dueAt: row.due_at == null ? null : Number(row.due_at),
    version: Number(row.version || 1),
    conversationId: row.conversation_id == null ? null : String(row.conversation_id),
    agentId: row.agent_id == null ? null : String(row.agent_id),
    workspacePath: row.workspace_path == null ? null : String(row.workspace_path),
    gitBranch: row.git_branch == null ? null : String(row.git_branch),
    worktreePath: row.worktree_path == null ? null : String(row.worktree_path),
    claimedAt: row.claimed_at == null ? null : Number(row.claimed_at),
    archived: Number(row.archived ?? 0) !== 0,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function rowToComment(row: any): BoardComment {
  return {
    id: String(row.id),
    issueId: String(row.issue_id),
    userId: String(row.user_id),
    authorKind: String(row.author_kind) === 'agent' ? 'agent' : 'user',
    kind: (['note', 'requirement', 'verification'].includes(String(row.kind))
      ? String(row.kind)
      : 'note') as BoardCommentKind,
    body: String(row.body || ''),
    verification: parseJson<BoardComment['verification']>(row.verification_json, null),
    conversationId: row.conversation_id == null ? null : String(row.conversation_id),
    createdAt: Number(row.created_at || 0),
  };
}

function rowToRelation(row: any): BoardRelation {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    fromIssueId: String(row.from_issue_id),
    toIssueId: String(row.to_issue_id),
    type: String(row.type) as BoardRelationType,
    createdAt: Number(row.created_at || 0),
  };
}

function rowToActivity(row: any): BoardActivity {
  return {
    id: String(row.id),
    issueId: String(row.issue_id),
    actorKind: String(row.actor_kind) === 'agent' ? 'agent' : 'user',
    action: String(row.action || ''),
    fromStatus: row.from_status == null ? null : String(row.from_status),
    toStatus: row.to_status == null ? null : String(row.to_status),
    detail: parseJson<Record<string, unknown>>(row.detail_json, {}),
    createdAt: Number(row.created_at || 0),
  };
}

/** 由项目名派生议题前缀：取前 3 个字母数字并大写，兜底 ISS */
export function deriveIssuePrefix(name: string): string {
  const cleaned = String(name || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return cleaned.slice(0, 3) || 'ISS';
}

function logActivity(
  issueId: string,
  actor: BoardActor,
  action: string,
  fromStatus: string | null,
  toStatus: string | null,
  detail: Record<string, unknown> = {},
): void {
  db.prepare(
    'INSERT INTO board_issue_activity (id, issue_id, actor_kind, action, from_status, to_status, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(uuid(), issueId, actor.kind, action, fromStatus, toStatus, JSON.stringify(detail), Date.now());
}

/**
 * 乐观锁写入：只有 version 仍等于 expectedVersion 时才更新并 +1。
 * ★ 用 `UPDATE ... WHERE version = ?` 的 CAS 而不是"先读后写"，
 *   两个客户端同时改同一张卡片时只有一个能成功（与上游 --if-version 同语义）。
 */
function casUpdateIssue(issueId: string, userId: string, expectedVersion: number, sets: string[], values: unknown[]): void {
  const now = Date.now();
  const sql = `UPDATE board_issue SET ${sets.join(', ')}, version = version + 1, updated_at = ? WHERE id = ? AND user_id = ? AND version = ?`;
  const info = db.prepare(sql).run(...values, now, issueId, userId, expectedVersion);
  if (info.changes === 0) {
    const current = db.prepare('SELECT version FROM board_issue WHERE id = ? AND user_id = ?').get(issueId, userId) as any;
    if (!current) throw new Error(`BOARD_ISSUE_NOT_FOUND: ${issueId}`);
    throw new Error(`BOARD_ISSUE_VERSION_CONFLICT: expected=${expectedVersion} current=${current.version}`);
  }
}

function requireExpectedVersion(expectedVersion: unknown): number {
  const n = Number(expectedVersion);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error('BOARD_ISSUE_VERSION_REQUIRED: 写入必须带 expectedVersion（读取议题时返回的 version）');
  }
  return n;
}

// ───────────────────────── 项目 ─────────────────────────

export function listProjects(userId: string): BoardProject[] {
  ensureTaskBoardSchema();
  const rows = db.prepare('SELECT * FROM board_project WHERE user_id = ? ORDER BY updated_at DESC').all(userId);
  return rows.map(rowToProject);
}

export function getProject(userId: string, projectId: string): BoardProject | null {
  ensureTaskBoardSchema();
  const row = db.prepare('SELECT * FROM board_project WHERE id = ? AND user_id = ?').get(projectId, userId);
  return row ? rowToProject(row) : null;
}

function requireProject(userId: string, projectId: string): BoardProject {
  const project = getProject(userId, projectId);
  if (!project) throw new Error(`BOARD_PROJECT_NOT_FOUND: ${projectId}`);
  return project;
}

export function createProject(
  userId: string,
  input: { name: string; spaceId?: string | null; issuePrefix?: string; readme?: string; defaultAgentId?: string | null },
): BoardProject {
  ensureTaskBoardSchema();
  const name = String(input.name || '').trim();
  if (!name) throw new Error('BOARD_PROJECT_NAME_REQUIRED: 项目名不能为空');

  let spaceId: string | null = null;
  if (input.spaceId) {
    const space = db.prepare('SELECT id FROM space WHERE id = ? AND user_id = ?').get(input.spaceId, userId) as any;
    if (!space) throw new Error(`BOARD_PROJECT_SPACE_NOT_FOUND: ${input.spaceId}`);
    spaceId = String(space.id);
  }

  const prefix = String(input.issuePrefix || '').trim().toUpperCase() || deriveIssuePrefix(name);
  const now = Date.now();
  const id = uuid();
  db.prepare(
    'INSERT INTO board_project (id, user_id, space_id, name, issue_prefix, issue_seq, readme, default_agent_id, automation_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)',
  ).run(id, userId, spaceId, name, prefix, String(input.readme || ''), input.defaultAgentId || null, '{}', now, now);
  emit(userId, { type: 'project', action: 'created', projectId: id });
  return requireProject(userId, id);
}

export function updateProject(
  userId: string,
  projectId: string,
  patch: { name?: string; spaceId?: string | null; readme?: string; defaultAgentId?: string | null; automation?: Record<string, unknown> },
): BoardProject {
  ensureTaskBoardSchema();
  requireProject(userId, projectId);
  const sets: string[] = [];
  const values: unknown[] = [];
  if (patch.name !== undefined) {
    const name = String(patch.name).trim();
    if (!name) throw new Error('BOARD_PROJECT_NAME_REQUIRED: 项目名不能为空');
    sets.push('name = ?');
    values.push(name);
  }
  if (patch.spaceId !== undefined) {
    if (patch.spaceId) {
      const space = db.prepare('SELECT id FROM space WHERE id = ? AND user_id = ?').get(patch.spaceId, userId);
      if (!space) throw new Error(`BOARD_PROJECT_SPACE_NOT_FOUND: ${patch.spaceId}`);
    }
    sets.push('space_id = ?');
    values.push(patch.spaceId || null);
  }
  if (patch.readme !== undefined) {
    sets.push('readme = ?');
    values.push(String(patch.readme));
  }
  if (patch.defaultAgentId !== undefined) {
    sets.push('default_agent_id = ?');
    values.push(patch.defaultAgentId || null);
  }
  if (patch.automation !== undefined) {
    sets.push('automation_json = ?');
    values.push(JSON.stringify(patch.automation || {}));
  }
  if (!sets.length) return requireProject(userId, projectId);
  db.prepare(`UPDATE board_project SET ${sets.join(', ')}, updated_at = ? WHERE id = ? AND user_id = ?`).run(
    ...values,
    Date.now(),
    projectId,
    userId,
  );
  emit(userId, { type: 'project', action: 'updated', projectId });
  return requireProject(userId, projectId);
}

/** 项目 README：智能体规划复杂任务前必须先读（对应上游"项目文档"约定） */
export function getProjectReadme(userId: string, projectId: string): string {
  return requireProject(userId, projectId).readme;
}

/** 某空间下是否存在看板项目 —— 工具面条件暴露用（避免污染无关会话） */
export function listProjectsBySpace(userId: string, spaceId: string): BoardProject[] {
  ensureTaskBoardSchema();
  const rows = db
    .prepare('SELECT * FROM board_project WHERE user_id = ? AND space_id = ? ORDER BY updated_at DESC')
    .all(userId, spaceId);
  return rows.map(rowToProject);
}

// ───────────────────────── 议题 ─────────────────────────

export interface ListIssuesOptions {
  projectId?: string;
  status?: string;
  priority?: string;
  label?: string;
  assigneeAgentId?: string;
  query?: string;
  includeArchived?: boolean;
}

export function listIssues(userId: string, opts: ListIssuesOptions = {}): BoardIssue[] {
  ensureTaskBoardSchema();
  const where: string[] = ['user_id = ?'];
  const values: unknown[] = [userId];
  if (opts.projectId) {
    where.push('project_id = ?');
    values.push(opts.projectId);
  }
  if (opts.status) {
    where.push('status = ?');
    values.push(opts.status);
  }
  if (opts.priority) {
    where.push('priority = ?');
    values.push(opts.priority);
  }
  if (opts.assigneeAgentId) {
    where.push('assignee_agent_id = ?');
    values.push(opts.assigneeAgentId);
  }
  if (!opts.includeArchived) where.push('archived = 0');
  if (opts.query) {
    where.push('(title LIKE ? OR description LIKE ? OR identifier LIKE ?)');
    const like = `%${opts.query}%`;
    values.push(like, like, like);
  }
  const rows = db
    .prepare(`SELECT * FROM board_issue WHERE ${where.join(' AND ')} ORDER BY created_at DESC`)
    .all(...values);
  let issues = rows.map(rowToIssue);
  if (opts.label) issues = issues.filter((issue) => issue.labels.includes(String(opts.label)));
  return issues;
}

/** 按 id 或议题编号（YZ-1）取议题 —— 智能体侧一律用编号，UI 侧用 id */
export function getIssue(userId: string, idOrIdentifier: string): BoardIssue | null {
  ensureTaskBoardSchema();
  const row = db
    .prepare('SELECT * FROM board_issue WHERE user_id = ? AND (id = ? OR identifier = ?) ORDER BY created_at DESC LIMIT 1')
    .get(userId, idOrIdentifier, String(idOrIdentifier).toUpperCase());
  return row ? rowToIssue(row) : null;
}

function requireIssue(userId: string, idOrIdentifier: string): BoardIssue {
  const issue = getIssue(userId, idOrIdentifier);
  if (!issue) throw new Error(`BOARD_ISSUE_NOT_FOUND: ${idOrIdentifier}`);
  return issue;
}

/** 某会话绑定的议题（提示词注入 / 工具暴露 / 认领归属判定用） */
export function listIssuesByConversation(userId: string, conversationId: string): BoardIssue[] {
  ensureTaskBoardSchema();
  const rows = db
    .prepare('SELECT * FROM board_issue WHERE user_id = ? AND conversation_id = ? AND archived = 0 ORDER BY updated_at DESC')
    .all(userId, conversationId);
  return rows.map(rowToIssue);
}

/** 原子取号：UPDATE 自增 + 回读，避免两个客户端拿到同一个编号 */
function nextIdentifier(project: BoardProject): string {
  db.prepare('UPDATE board_project SET issue_seq = issue_seq + 1, updated_at = ? WHERE id = ?').run(Date.now(), project.id);
  const row = db.prepare('SELECT issue_seq, issue_prefix FROM board_project WHERE id = ?').get(project.id) as any;
  return `${row.issue_prefix}-${row.issue_seq}`;
}

export interface CreateIssueInput {
  projectId: string;
  title: string;
  description?: string;
  status?: BoardIssueStatus;
  priority?: BoardIssuePriority;
  labels?: string[];
  assigneeAgentId?: string | null;
  startAt?: number | null;
  dueAt?: number | null;
}

export function createIssue(userId: string, input: CreateIssueInput, actor: BoardActor = { kind: 'user' }): BoardIssue {
  ensureTaskBoardSchema();
  const project = requireProject(userId, input.projectId);
  const title = String(input.title || '').trim();
  if (!title) throw new Error('BOARD_ISSUE_TITLE_REQUIRED: 议题标题不能为空');

  const status = (input.status || 'todo') as BoardIssueStatus;
  if (!(BOARD_STATUSES as readonly string[]).includes(status)) {
    throw new Error(`BOARD_ISSUE_STATUS_INVALID: ${status}`);
  }
  if (!CREATABLE_STATUSES.includes(status)) {
    throw new Error(`BOARD_ISSUE_STATUS_NOT_CREATABLE: ${status}（建单只能是 backlog / todo / in_progress，其余靠流转）`);
  }
  const priority = (input.priority || 'medium') as BoardIssuePriority;
  if (!(BOARD_PRIORITIES as readonly string[]).includes(priority)) {
    throw new Error(`BOARD_ISSUE_PRIORITY_INVALID: ${priority}`);
  }

  const now = Date.now();
  const id = uuid();
  const identifier = nextIdentifier(project);
  db.prepare(
    `INSERT INTO board_issue (
      id, project_id, user_id, identifier, title, description, status, priority, labels_json,
      assignee_agent_id, start_at, due_at, version, archived, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`,
  ).run(
    id,
    project.id,
    userId,
    identifier,
    title,
    String(input.description || ''),
    status,
    priority,
    JSON.stringify(input.labels || []),
    input.assigneeAgentId || null,
    input.startAt ?? null,
    input.dueAt ?? null,
    now,
    now,
  );
  logActivity(id, actor, 'created', null, status, { identifier });
  emit(userId, { type: 'issue', action: 'created', projectId: project.id, issueId: id });
  return requireIssue(userId, id);
}

export interface UpdateIssuePatch {
  title?: string;
  description?: string;
  priority?: BoardIssuePriority;
  labels?: string[];
  assigneeAgentId?: string | null;
  startAt?: number | null;
  dueAt?: number | null;
  gitBranch?: string | null;
  worktreePath?: string | null;
  archived?: boolean;
}

export function updateIssue(
  userId: string,
  idOrIdentifier: string,
  patch: UpdateIssuePatch,
  expectedVersion: unknown,
  actor: BoardActor = { kind: 'user' },
): BoardIssue {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const version = requireExpectedVersion(expectedVersion);

  const sets: string[] = [];
  const values: unknown[] = [];
  if (patch.title !== undefined) {
    const title = String(patch.title).trim();
    if (!title) throw new Error('BOARD_ISSUE_TITLE_REQUIRED: 议题标题不能为空');
    sets.push('title = ?');
    values.push(title);
  }
  if (patch.description !== undefined) {
    sets.push('description = ?');
    values.push(String(patch.description));
  }
  if (patch.priority !== undefined) {
    if (!(BOARD_PRIORITIES as readonly string[]).includes(patch.priority)) {
      throw new Error(`BOARD_ISSUE_PRIORITY_INVALID: ${patch.priority}`);
    }
    sets.push('priority = ?');
    values.push(patch.priority);
  }
  if (patch.labels !== undefined) {
    sets.push('labels_json = ?');
    values.push(JSON.stringify(patch.labels || []));
  }
  if (patch.assigneeAgentId !== undefined) {
    sets.push('assignee_agent_id = ?');
    values.push(patch.assigneeAgentId || null);
  }
  if (patch.startAt !== undefined) {
    sets.push('start_at = ?');
    values.push(patch.startAt ?? null);
  }
  if (patch.dueAt !== undefined) {
    sets.push('due_at = ?');
    values.push(patch.dueAt ?? null);
  }
  if (patch.gitBranch !== undefined) {
    sets.push('git_branch = ?');
    values.push(patch.gitBranch || null);
  }
  if (patch.worktreePath !== undefined) {
    sets.push('worktree_path = ?');
    values.push(patch.worktreePath || null);
  }
  if (patch.archived !== undefined) {
    sets.push('archived = ?');
    values.push(patch.archived ? 1 : 0);
  }
  if (!sets.length) return issue;

  casUpdateIssue(issue.id, userId, version, sets, values);
  logActivity(issue.id, actor, 'updated', issue.status, issue.status, { fields: Object.keys(patch) });
  emit(userId, { type: 'issue', action: 'updated', projectId: issue.projectId, issueId: issue.id });
  return requireIssue(userId, issue.id);
}

/** 未完成的前置议题（blocks 关系：from 阻塞 to） */
export function listBlockingIssues(userId: string, issueId: string): BoardIssue[] {
  ensureTaskBoardSchema();
  const rows = db
    .prepare(
      `SELECT i.* FROM board_issue_relation r
       JOIN board_issue i ON i.id = r.from_issue_id
       WHERE r.to_issue_id = ? AND r.type = 'blocks' AND i.user_id = ? AND i.status != 'done' AND i.status != 'canceled'`,
    )
    .all(issueId, userId);
  return rows.map(rowToIssue);
}

export function moveIssue(
  userId: string,
  idOrIdentifier: string,
  toStatus: BoardIssueStatus,
  expectedVersion: unknown,
  actor: BoardActor = { kind: 'user' },
): BoardIssue {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const version = requireExpectedVersion(expectedVersion);

  if (!(BOARD_STATUSES as readonly string[]).includes(toStatus)) {
    throw new Error(`BOARD_ISSUE_STATUS_INVALID: ${toStatus}`);
  }
  if (actor.kind === 'agent') {
    // ★ 闸门 4：智能体永远不能置 done —— 只有用户验收（acceptIssue）能写。
    if (toStatus === 'done') {
      throw new Error('BOARD_ISSUE_DONE_REQUIRES_USER: 完成只能由用户验收（看板页点「验收通过」），智能体不得自行置为完成');
    }
    // ★ 闸门 1：backlog 未经用户批准不得开工。
    if (issue.status === 'backlog') {
      throw new Error('BOARD_ISSUE_NOT_CLAIMABLE: 议题仍在「待立项」，需用户先移到「等待认领」');
    }
    // ★ 闸门 2：不许抢占别的会话的认领。
    if (issue.conversationId && actor.conversationId && issue.conversationId !== actor.conversationId) {
      throw new Error(`BOARD_ISSUE_CLAIMED_BY_OTHER: ${issue.identifier} 已被另一个会话认领`);
    }
    if (!AGENT_MOVE_TARGETS.includes(toStatus)) {
      throw new Error(`BOARD_ISSUE_MOVE_FORBIDDEN: 智能体不能把议题移到 ${toStatus}`);
    }
  }

  casUpdateIssue(issue.id, userId, version, ['status = ?'], [toStatus]);
  logActivity(issue.id, actor, 'moved', issue.status, toStatus, {});
  emit(userId, { type: 'issue', action: 'moved', projectId: issue.projectId, issueId: issue.id });
  return requireIssue(userId, issue.id);
}

export function claimIssue(
  userId: string,
  idOrIdentifier: string,
  expectedVersion: unknown,
  binding: BoardClaimBinding,
  actor: BoardActor = { kind: 'agent' },
): BoardIssue {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const version = requireExpectedVersion(expectedVersion);

  // ★ 闸门 5：绑定字段必须齐全（对应上游 threadBinding，缺字段宁可拒绝也不写半截绑定）。
  const conversationId = String(binding?.conversationId || '').trim();
  const agentId = String(binding?.agentId || '').trim();
  const workspacePath = String(binding?.workspacePath || '').trim();
  if (!conversationId || !agentId || !workspacePath) {
    throw new Error('BOARD_ISSUE_BINDING_INCOMPLETE: 认领必须带全 conversationId / agentId / workspacePath');
  }
  const project = requireProject(userId, issue.projectId);
  const conv = db.prepare('SELECT id, space_id FROM conversation WHERE id = ? AND user_id = ?').get(conversationId, userId) as any;
  if (!conv) throw new Error(`BOARD_ISSUE_BINDING_CONVERSATION_NOT_FOUND: ${conversationId}`);
  const spaceId = binding.spaceId ?? (conv.space_id ? String(conv.space_id) : null);
  if (project.spaceId && spaceId !== project.spaceId) {
    throw new Error(`BOARD_ISSUE_BINDING_SPACE_MISMATCH: 议题属于空间 ${project.spaceId}，当前会话在 ${spaceId ?? '无空间'}`);
  }

  // ★ 闸门 1：backlog 不可认领。
  if (issue.status === 'backlog') {
    throw new Error('BOARD_ISSUE_NOT_CLAIMABLE: 议题仍在「待立项」，需用户先移到「等待认领」');
  }
  // ★ 闸门 2：已被别的会话认领的不可抢占；同一会话重复认领视为幂等。
  if (issue.conversationId && issue.conversationId !== conversationId) {
    throw new Error(`BOARD_ISSUE_CLAIMED_BY_OTHER: ${issue.identifier} 已被另一个会话认领`);
  }
  if (issue.status === 'in_progress' && issue.conversationId === conversationId) {
    return issue;
  }
  if (issue.status !== 'todo' && issue.status !== 'in_progress') {
    throw new Error(`BOARD_ISSUE_NOT_CLAIMABLE: 当前状态 ${issue.status} 不可认领（只有「等待认领」可认领）`);
  }
  // ★ 闸门 3：前置未完成不可开工。
  const blockers = listBlockingIssues(userId, issue.id);
  if (blockers.length) {
    throw new Error(
      `BOARD_ISSUE_BLOCKED: 前置议题未完成（${blockers.map((b) => b.identifier).join(', ')}），需等其完成后再认领`,
    );
  }

  casUpdateIssue(
    issue.id,
    userId,
    version,
    ['status = ?', 'conversation_id = ?', 'agent_id = ?', 'workspace_path = ?', 'claimed_at = ?'],
    ['in_progress', conversationId, agentId, workspacePath, Date.now()],
  );
  logActivity(issue.id, actor, 'claimed', issue.status, 'in_progress', { conversationId, agentId, workspacePath, spaceId });
  emit(userId, { type: 'issue', action: 'claimed', projectId: issue.projectId, issueId: issue.id });
  return requireIssue(userId, issue.id);
}

/** 用户验收：in_review → done（唯一能写 done 的入口） */
export function acceptIssue(
  userId: string,
  idOrIdentifier: string,
  expectedVersion: unknown,
  note?: string,
): BoardIssue {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const version = requireExpectedVersion(expectedVersion);
  if (issue.status !== 'in_review') {
    throw new Error(`BOARD_ISSUE_ACCEPT_REQUIRES_REVIEW: 只有「等你确认」的议题可以验收（当前 ${issue.status}）`);
  }
  casUpdateIssue(issue.id, userId, version, ['status = ?'], ['done']);
  logActivity(issue.id, { kind: 'user' }, 'accepted', 'in_review', 'done', { note: note || '' });
  emit(userId, { type: 'issue', action: 'accepted', projectId: issue.projectId, issueId: issue.id });
  return requireIssue(userId, issue.id);
}

/** 用户把议题绑定到某个会话（「在新对话打开」用；不算认领，不改状态） */
export function bindIssueConversation(
  userId: string,
  idOrIdentifier: string,
  conversationId: string,
  agentId: string | null,
  workspacePath: string | null,
  expectedVersion?: unknown,
): BoardIssue {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(conversationId, userId);
  if (!conv) throw new Error(`BOARD_ISSUE_BINDING_CONVERSATION_NOT_FOUND: ${conversationId}`);
  const version = expectedVersion === undefined ? issue.version : requireExpectedVersion(expectedVersion);
  casUpdateIssue(
    issue.id,
    userId,
    version,
    ['conversation_id = ?', 'agent_id = COALESCE(?, agent_id)', 'workspace_path = COALESCE(?, workspace_path)'],
    [conversationId, agentId, workspacePath],
  );
  logActivity(issue.id, { kind: 'user' }, 'bound', issue.status, issue.status, { conversationId });
  emit(userId, { type: 'issue', action: 'bound', projectId: issue.projectId, issueId: issue.id });
  return requireIssue(userId, issue.id);
}

// ───────────────────────── 评论 / 验证记录 ─────────────────────────

export function listComments(userId: string, issueId: string): BoardComment[] {
  ensureTaskBoardSchema();
  const rows = db
    .prepare('SELECT * FROM board_issue_comment WHERE issue_id = ? AND user_id = ? ORDER BY created_at ASC')
    .all(issueId, userId);
  return rows.map(rowToComment);
}

export interface AddCommentInput {
  kind?: BoardCommentKind;
  body: string;
  verification?: BoardComment['verification'];
  conversationId?: string | null;
}

export function addComment(
  userId: string,
  idOrIdentifier: string,
  input: AddCommentInput,
  actor: BoardActor = { kind: 'user' },
): BoardComment {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const body = String(input.body || '').trim();
  if (!body) throw new Error('BOARD_COMMENT_BODY_REQUIRED: 评论内容不能为空');
  const kind = (['note', 'requirement', 'verification'].includes(String(input.kind))
    ? String(input.kind)
    : 'note') as BoardCommentKind;
  const id = uuid();
  db.prepare(
    'INSERT INTO board_issue_comment (id, issue_id, user_id, author_kind, kind, body, verification_json, conversation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    id,
    issue.id,
    userId,
    actor.kind,
    kind,
    body,
    input.verification ? JSON.stringify(input.verification) : null,
    input.conversationId || actor.conversationId || null,
    Date.now(),
  );
  logActivity(issue.id, actor, 'commented', issue.status, issue.status, { kind });
  emit(userId, { type: 'comment', action: 'created', projectId: issue.projectId, issueId: issue.id });
  const row = db.prepare('SELECT * FROM board_issue_comment WHERE id = ?').get(id);
  return rowToComment(row);
}

// ───────────────────────── 关系 ─────────────────────────

/** 从 start 出发沿 type 边能否走到 target（用于环检测） */
function hasPath(fromIssueId: string, targetIssueId: string, type: BoardRelationType): boolean {
  const seen = new Set<string>([fromIssueId]);
  const queue = [fromIssueId];
  while (queue.length) {
    const current = queue.shift() as string;
    if (current === targetIssueId) return true;
    const rows = db
      .prepare('SELECT to_issue_id FROM board_issue_relation WHERE from_issue_id = ? AND type = ?')
      .all(current, type) as Array<{ to_issue_id: string }>;
    for (const row of rows) {
      const next = String(row.to_issue_id);
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

export function addRelation(
  userId: string,
  fromIdOrIdentifier: string,
  toIdOrIdentifier: string,
  type: BoardRelationType,
  actor: BoardActor = { kind: 'user' },
): BoardRelation {
  ensureTaskBoardSchema();
  if (!['parent', 'blocks', 'related'].includes(type)) {
    throw new Error(`BOARD_RELATION_TYPE_INVALID: ${type}`);
  }
  const from = requireIssue(userId, fromIdOrIdentifier);
  const to = requireIssue(userId, toIdOrIdentifier);
  if (from.id === to.id) throw new Error('BOARD_RELATION_SELF: 议题不能与自己建立关系');
  if (from.projectId !== to.projectId) throw new Error('BOARD_RELATION_CROSS_PROJECT: 关系只能建立在同一看板项目内');

  const dup = db
    .prepare('SELECT id FROM board_issue_relation WHERE from_issue_id = ? AND to_issue_id = ? AND type = ?')
    .get(from.id, to.id, type);
  if (dup) throw new Error('BOARD_RELATION_DUPLICATE: 关系已存在');

  if (type === 'parent') {
    const existingParent = db
      .prepare("SELECT id FROM board_issue_relation WHERE to_issue_id = ? AND type = 'parent'")
      .get(to.id);
    if (existingParent) throw new Error('BOARD_RELATION_PARENT_EXISTS: 一个议题只能有一个父议题');
  }
  if (type !== 'related' && hasPath(to.id, from.id, type)) {
    throw new Error('BOARD_RELATION_CYCLE: 该关系会形成环');
  }

  const id = uuid();
  db.prepare(
    'INSERT INTO board_issue_relation (id, project_id, from_issue_id, to_issue_id, type, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, from.projectId, from.id, to.id, type, Date.now());
  logActivity(from.id, actor, 'relation_added', from.status, from.status, { type, to: to.identifier });
  emit(userId, { type: 'relation', action: 'created', projectId: from.projectId, issueId: from.id });
  const row = db.prepare('SELECT * FROM board_issue_relation WHERE id = ?').get(id);
  return rowToRelation(row);
}

export function removeRelation(userId: string, relationId: string): void {
  ensureTaskBoardSchema();
  const row = db
    .prepare(
      'SELECT r.* FROM board_issue_relation r JOIN board_issue i ON i.id = r.from_issue_id WHERE r.id = ? AND i.user_id = ?',
    )
    .get(relationId, userId) as any;
  if (!row) throw new Error(`BOARD_RELATION_NOT_FOUND: ${relationId}`);
  db.prepare('DELETE FROM board_issue_relation WHERE id = ?').run(relationId);
  emit(userId, { type: 'relation', action: 'deleted', projectId: String(row.project_id), issueId: String(row.from_issue_id) });
}

/** 议题的关系全景：父 / 子 / 阻塞它的 / 它阻塞的 / 相关 */
export function listRelations(userId: string, idOrIdentifier: string) {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const issueOf = (id: string) => getIssue(userId, id);
  const rows = db
    .prepare('SELECT * FROM board_issue_relation WHERE from_issue_id = ? OR to_issue_id = ?')
    .all(issue.id, issue.id) as any[];

  const out = {
    parent: [] as BoardIssue[],
    children: [] as BoardIssue[],
    blockedBy: [] as BoardIssue[],
    blocks: [] as BoardIssue[],
    related: [] as BoardIssue[],
  };
  for (const row of rows) {
    const relation = rowToRelation(row);
    const otherId = relation.fromIssueId === issue.id ? relation.toIssueId : relation.fromIssueId;
    const other = issueOf(otherId);
    if (!other) continue;
    if (relation.type === 'parent') {
      if (relation.toIssueId === issue.id) out.parent.push(other);
      else out.children.push(other);
    } else if (relation.type === 'blocks') {
      if (relation.toIssueId === issue.id) out.blockedBy.push(other);
      else out.blocks.push(other);
    } else {
      out.related.push(other);
    }
  }
  return out;
}

export function listActivity(userId: string, idOrIdentifier: string): BoardActivity[] {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const rows = db
    .prepare('SELECT * FROM board_issue_activity WHERE issue_id = ? ORDER BY created_at DESC LIMIT 200')
    .all(issue.id);
  return rows.map(rowToActivity);
}

// ───────────────────────── 提示词注入（Skill 约定的对应物） ─────────────────────────

/**
 * 会话绑定议题时注入的「议题工作流」块。
 * ★ 只在绑定议题的会话注入：不改智能体全局提示词，也不给无关会话增加上下文。
 */
export function buildBoardWorkflowPrompt(userId: string, conversationId: string): string | null {
  ensureTaskBoardSchema();
  const issues = listIssuesByConversation(userId, conversationId);
  if (!issues.length) return null;
  const project = getProject(userId, issues[0].projectId);
  const lines: string[] = [];
  lines.push('## 议题工作流（任务看板）');
  lines.push(`当前会话绑定了议题：${issues.map((i) => `${i.identifier}「${i.title}」（${BOARD_STATUS_LABELS[i.status]}）`).join('；')}`);
  if (project) {
    lines.push(`所属看板项目：${project.name}（${project.id}）`);
    if (project.readme.trim()) {
      lines.push('项目约定（规划复杂任务前必须先读，完整内容用 api_board_project_readme_get 取）：');
      lines.push(project.readme.trim().slice(0, 1200));
    }
  }
  lines.push('必须按以下顺序工作，不要跳步：');
  lines.push('1. 先用 api_board_issue_get 读议题描述、评论与关系；评论里的新要求视为**当前需求**，若评论要求等待或暂不执行，就停下汇报，不要改状态。');
  lines.push('2. 确认可开工后用 api_board_issue_claim 认领（带 expectedVersion 与完整绑定）；认领成功前不要读代码、下载附件或动手实现。');
  lines.push('3. 只在议题绑定的工作目录/分支内执行被要求的工作。');
  lines.push('4. 验证被要求的操作路径，然后用 api_board_issue_comment 写一条 kind=verification 的验证记录：改动、已验项、未验项、剩余风险。');
  lines.push('5. 再用 api_board_issue_move 移到 in_review（等你确认）。**不许**把议题置为 done —— 完成只能由用户在看板页点「验收通过」。');
  lines.push('6. 遇到无法继续的情况移到 blocked（遇到阻碍），确定不再继续的移到 canceled（取消）。');
  lines.push('7. 「待立项」的议题不可认领；已被别的会话认领的议题不可抢占；前置议题未完成时不可认领。');
  return lines.join('\n');
}

// ───────────────────────── 附件（复用 conversation_file） ─────────────────────────
//
// ★ 为什么不另建一套附件存储：会话产物已经在 conversation_file 里（路径 / 分类 / 大小齐全），
//   看板只做「这条产物属于哪条议题」的关联，避免同一份文件两处落盘、两处漂移。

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

function rowToAttachment(row: any): BoardAttachment {
  return {
    id: String(row.attachment_id),
    issueId: String(row.issue_id),
    fileId: String(row.file_id),
    name: String(row.name || ''),
    path: String(row.path || ''),
    category: String(row.category || 'intermediate'),
    mimeType: row.mime_type == null ? null : String(row.mime_type),
    size: Number(row.size || 0),
    conversationId: String(row.conversation_id || ''),
    createdAt: Number(row.attached_at || 0),
  };
}

export function listAttachments(userId: string, idOrIdentifier: string): BoardAttachment[] {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const rows = db
    .prepare(
      `SELECT a.id AS attachment_id, a.issue_id, a.created_at AS attached_at,
              f.id AS file_id, f.name, f.path, f.category, f.mime_type, f.size, f.conversation_id
       FROM board_issue_attachment a
       JOIN conversation_file f ON f.id = a.conversation_file_id
       WHERE a.issue_id = ? AND a.user_id = ?
       ORDER BY a.created_at ASC`,
    )
    .all(issue.id, userId);
  return rows.map(rowToAttachment);
}

export function attachFile(userId: string, idOrIdentifier: string, conversationFileId: string): BoardAttachment {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const file = db
    .prepare('SELECT id FROM conversation_file WHERE id = ? AND user_id = ?')
    .get(conversationFileId, userId) as any;
  if (!file) throw new Error(`BOARD_ATTACHMENT_FILE_NOT_FOUND: ${conversationFileId}`);
  const dup = db
    .prepare('SELECT id FROM board_issue_attachment WHERE issue_id = ? AND conversation_file_id = ?')
    .get(issue.id, String(file.id));
  if (dup) throw new Error('BOARD_ATTACHMENT_DUPLICATE: 该文件已经挂在这条议题上');

  const id = uuid();
  db.prepare(
    'INSERT INTO board_issue_attachment (id, issue_id, user_id, conversation_file_id, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, issue.id, userId, String(file.id), Date.now());
  logActivity(issue.id, { kind: 'user' }, 'attachment_added', issue.status, issue.status, { fileId: String(file.id) });
  emit(userId, { type: 'issue', action: 'attachment_added', projectId: issue.projectId, issueId: issue.id });
  const found = listAttachments(userId, issue.id).find((a) => a.id === id);
  if (!found) throw new Error('BOARD_ATTACHMENT_NOT_FOUND: 附件写入后读回失败');
  return found;
}

export function detachAttachment(userId: string, attachmentId: string): void {
  ensureTaskBoardSchema();
  const row = db
    .prepare('SELECT id, issue_id FROM board_issue_attachment WHERE id = ? AND user_id = ?')
    .get(attachmentId, userId) as any;
  if (!row) throw new Error(`BOARD_ATTACHMENT_NOT_FOUND: ${attachmentId}`);
  db.prepare('DELETE FROM board_issue_attachment WHERE id = ?').run(attachmentId);
  const issue = getIssue(userId, String(row.issue_id));
  if (issue) {
    logActivity(issue.id, { kind: 'user' }, 'attachment_removed', issue.status, issue.status, { attachmentId });
    emit(userId, { type: 'issue', action: 'attachment_removed', projectId: issue.projectId, issueId: issue.id });
  }
}

// ───────────────────────── 分支 / worktree 绑定（接现有 git_worktree 能力） ─────────────────────────

export interface BindWorktreeInput {
  repo?: string;
  branch?: string;
  base?: string;
  path?: string;
  expectedVersion?: unknown;
}

/**
 * 为议题创建独立 worktree 并把分支/目录写回议题。
 * ★ 复用 core 的 buildGitWorktreeArgs（与 git_worktree 工具同一套参数与分支名校验），
 *   不在这里另写一份 git 命令拼装。
 */
export async function bindIssueWorktree(
  userId: string,
  idOrIdentifier: string,
  input: BindWorktreeInput = {},
): Promise<BoardIssue> {
  ensureTaskBoardSchema();
  const issue = requireIssue(userId, idOrIdentifier);
  const project = requireProject(userId, issue.projectId);
  const spaceDir = project.spaceId
    ? String((db.prepare('SELECT dir_path FROM space WHERE id = ? AND user_id = ?').get(project.spaceId, userId) as any)?.dir_path || '')
    : '';
  const repo = String(input.repo || issue.workspacePath || spaceDir || '').trim();
  if (!repo) {
    throw new Error('BOARD_WORKTREE_REPO_REQUIRED: 议题没有工作目录，无法创建 worktree（先绑定空间或传 repo）');
  }
  const branch = String(input.branch || '').trim() || `board/${issue.identifier.toLowerCase()}`;
  const target = String(input.path || '').trim()
    || path.join(path.dirname(repo), `${path.basename(repo)}-${issue.identifier.toLowerCase()}`);

  let plan: string[];
  try {
    plan = buildGitWorktreeArgs({ action: 'create', repo, path: target, branch, base: input.base ? String(input.base) : undefined });
  } catch (error) {
    throw new Error(`BOARD_WORKTREE_INVALID: ${error instanceof Error ? error.message : String(error)}`);
  }
  const result = await runCmd('git', plan, { cwd: repo, timeoutMs: 120_000 });
  if (!result.ok) {
    throw new Error(`BOARD_WORKTREE_FAILED: ${(result.stderr || result.error || `exit=${result.code}`).slice(0, 500)}`);
  }

  const version = input.expectedVersion === undefined ? issue.version : requireExpectedVersion(input.expectedVersion);
  casUpdateIssue(issue.id, userId, version, ['git_branch = ?', 'worktree_path = ?'], [branch, target]);
  logActivity(issue.id, { kind: 'user' }, 'worktree_bound', issue.status, issue.status, { branch, path: target });
  emit(userId, { type: 'issue', action: 'worktree_bound', projectId: issue.projectId, issueId: issue.id });
  return requireIssue(userId, issue.id);
}

// ───────────────────────── 自动认领候选 ─────────────────────────

/**
 * 自动认领候选：等待认领 + 未归档 + 还没绑会话 + 没有 no-auto-claim 标签 + 前置全部完成。
 * ★ 与上游 SSH 远程自动认领同口径：no-auto-claim 标签只挡自动认领，不影响人工认领。
 */
export function listAutoClaimCandidates(userId: string, projectId: string): BoardIssue[] {
  ensureTaskBoardSchema();
  const rows = db
    .prepare(
      "SELECT * FROM board_issue WHERE user_id = ? AND project_id = ? AND status = 'todo' AND archived = 0 AND conversation_id IS NULL ORDER BY created_at ASC",
    )
    .all(userId, projectId);
  return rows
    .map(rowToIssue)
    .filter((issue) => !issue.labels.includes('no-auto-claim') && listBlockingIssues(userId, issue.id).length === 0);
}

// ───────────────────────── 导入 / 导出 ─────────────────────────

export interface BoardExportIssue {
  identifier: string;
  title: string;
  description: string;
  status: BoardIssueStatus;
  priority: BoardIssuePriority;
  labels: string[];
  startAt: number | null;
  dueAt: number | null;
  comments: Array<{ kind: BoardCommentKind; authorKind: BoardActorKind; body: string; verification: BoardComment['verification']; createdAt: number }>;
  relations: Array<{ type: BoardRelationType; from: string; to: string }>;
}

export interface BoardExport {
  version: 1;
  exportedAt: number;
  project: { name: string; issuePrefix: string; readme: string; spaceId: string | null };
  issues: BoardExportIssue[];
}

export function exportProject(userId: string, projectId: string): BoardExport {
  ensureTaskBoardSchema();
  const project = requireProject(userId, projectId);
  const issues = listIssues(userId, { projectId, includeArchived: false });
  return {
    version: 1,
    exportedAt: Date.now(),
    project: {
      name: project.name,
      issuePrefix: project.issuePrefix,
      readme: project.readme,
      spaceId: project.spaceId,
    },
    issues: issues.map((issue) => {
      const relations = db
        .prepare('SELECT * FROM board_issue_relation WHERE from_issue_id = ? OR to_issue_id = ?')
        .all(issue.id, issue.id) as any[];
      return {
        identifier: issue.identifier,
        title: issue.title,
        description: issue.description,
        status: issue.status,
        priority: issue.priority,
        labels: issue.labels,
        startAt: issue.startAt,
        dueAt: issue.dueAt,
        comments: listComments(userId, issue.id).map((c) => ({
          kind: c.kind,
          authorKind: c.authorKind,
          body: c.body,
          verification: c.verification,
          createdAt: c.createdAt,
        })),
        relations: relations.map((row) => {
          const relation = rowToRelation(row);
          const from = getIssue(userId, relation.fromIssueId);
          const to = getIssue(userId, relation.toIssueId);
          return { type: relation.type, from: from?.identifier || '', to: to?.identifier || '' };
        }).filter((r) => r.from && r.to),
      };
    }),
  };
}

/**
 * 导入为一个**新项目**（不覆盖现有看板）：
 * ★ 状态原样保留（导入不是建单，不受"建单只能 backlog/todo/in_progress"限制），
 *   关系按编号重映射，编号对不上的关系直接跳过。
 */
export function importProject(userId: string, data: unknown): { project: BoardProject; imported: number } {
  ensureTaskBoardSchema();
  const payload = (data || {}) as Partial<BoardExport>;
  const issues = Array.isArray(payload.issues) ? payload.issues : [];
  const project = createProject(userId, {
    name: `${String(payload.project?.name || '导入的看板')}（导入）`,
    issuePrefix: payload.project?.issuePrefix,
    readme: String(payload.project?.readme || ''),
    spaceId: payload.project?.spaceId || null,
  });

  const idByIdentifier = new Map<string, string>();
  for (const item of issues) {
    const title = String(item?.title || '').trim();
    if (!title) continue;
    const id = uuid();
    const identifier = nextIdentifier(project);
    const now = Date.now();
    db.prepare(
      `INSERT INTO board_issue (
        id, project_id, user_id, identifier, title, description, status, priority, labels_json,
        start_at, due_at, version, archived, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`,
    ).run(
      id,
      project.id,
      userId,
      identifier,
      title,
      String(item.description || ''),
      (BOARD_STATUSES as readonly string[]).includes(String(item.status)) ? String(item.status) : 'todo',
      (BOARD_PRIORITIES as readonly string[]).includes(String(item.priority)) ? String(item.priority) : 'medium',
      JSON.stringify(Array.isArray(item.labels) ? item.labels.map(String) : []),
      item.startAt ?? null,
      item.dueAt ?? null,
      now,
      now,
    );
    idByIdentifier.set(String(item.identifier || identifier), id);
    logActivity(id, { kind: 'user' }, 'imported', null, String(item.status || 'todo'), { identifier });

    for (const comment of Array.isArray(item.comments) ? item.comments : []) {
      const body = String(comment?.body || '').trim();
      if (!body) continue;
      db.prepare(
        'INSERT INTO board_issue_comment (id, issue_id, user_id, author_kind, kind, body, verification_json, conversation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(
        uuid(),
        id,
        userId,
        comment.authorKind === 'agent' ? 'agent' : 'user',
        ['note', 'requirement', 'verification'].includes(String(comment.kind)) ? String(comment.kind) : 'note',
        body,
        comment.verification ? JSON.stringify(comment.verification) : null,
        null,
        Number(comment.createdAt || Date.now()),
      );
    }
  }

  for (const item of issues) {
    for (const relation of Array.isArray(item.relations) ? item.relations : []) {
      const fromId = idByIdentifier.get(String(relation?.from || ''));
      const toId = idByIdentifier.get(String(relation?.to || ''));
      if (!fromId || !toId || fromId === toId) continue;
      if (!['parent', 'blocks', 'related'].includes(String(relation?.type))) continue;
      const dup = db
        .prepare('SELECT id FROM board_issue_relation WHERE from_issue_id = ? AND to_issue_id = ? AND type = ?')
        .get(fromId, toId, String(relation.type));
      if (dup) continue;
      db.prepare(
        'INSERT INTO board_issue_relation (id, project_id, from_issue_id, to_issue_id, type, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(uuid(), project.id, fromId, toId, String(relation.type), Date.now());
    }
  }

  emit(userId, { type: 'project', action: 'imported', projectId: project.id });
  return { project: requireProject(userId, project.id), imported: idByIdentifier.size };
}

/** 删除看板项目及其全部议题 / 评论 / 关系 / 附件（议题层数据一并清掉，不留孤儿行） */
export function deleteProject(userId: string, projectId: string): void {
  ensureTaskBoardSchema();
  const project = requireProject(userId, projectId);
  const issueIds = (
    db.prepare('SELECT id FROM board_issue WHERE project_id = ? AND user_id = ?').all(project.id, userId) as Array<{ id: string }>
  ).map((row) => String(row.id));

  const tx = db.transaction(() => {
    for (const issueId of issueIds) {
      db.prepare('DELETE FROM board_issue_comment WHERE issue_id = ? AND user_id = ?').run(issueId, userId);
      db.prepare('DELETE FROM board_issue_activity WHERE issue_id = ?').run(issueId);
      db.prepare('DELETE FROM board_issue_attachment WHERE issue_id = ? AND user_id = ?').run(issueId, userId);
      db.prepare('DELETE FROM board_issue_relation WHERE from_issue_id = ? OR to_issue_id = ?').run(issueId, issueId);
      db.prepare('DELETE FROM board_issue WHERE id = ? AND user_id = ?').run(issueId, userId);
    }
    db.prepare('DELETE FROM board_project WHERE id = ? AND user_id = ?').run(project.id, userId);
  });
  tx();
  emit(userId, { type: 'project', action: 'deleted', projectId: project.id });
}

