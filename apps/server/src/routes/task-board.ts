// 任务看板 HTTP API（议题层）。
//
// ★ 鉴权与归属：整路由挂 authMiddleware，所有读写都按 req.user!.userId 过滤；
//   归属校验在 services/task-board.ts 内部（requireProject / requireIssue），这里只做参数搬运与错误映射。
//
// ★ 乐观锁冲突统一转 409 + { code:'VERSION_CONFLICT', details:{expectedVersion, actualVersion} }
//   —— 前端据此提示「别人改过了」并重新拉取，而不是静默覆盖。
import { Router, type Request, type Response } from 'express';
import { v4 as uuid } from 'uuid';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import { sseStream } from '../services/sse.js';
import { normalizePermissionMode } from '../tool-permission.js';
import {
  acceptIssue,
  addComment,
  addRelation,
  bindIssueConversation,
  claimIssue,
  createIssue,
  createProject,
  ensureTaskBoardSchema,
  getIssue,
  getProject,
  getProjectReadme,
  listActivity,
  listComments,
  listIssues,
  listProjects,
  listRelations,
  moveIssue,
  removeRelation,
  subscribeBoardEvents,
  updateIssue,
  updateProject,
  attachFile,
  bindIssueWorktree,
  deleteProject,
  detachAttachment,
  exportProject,
  importProject,
  listAttachments,
  type BoardIssueStatus,
  type BoardIssuePriority,
  type BoardRelationType,
} from '../services/task-board.js';

const router = Router();
router.use(authMiddleware);

try {
  ensureTaskBoardSchema();
} catch (error) {
  console.warn('[task-board] 建表失败:', error);
}

function errorCode(message: string): string {
  return message.split(':', 1)[0] || 'BOARD_ERROR';
}

const NOT_FOUND_CODES = new Set([
  'BOARD_PROJECT_NOT_FOUND',
  'BOARD_ISSUE_NOT_FOUND',
  'BOARD_RELATION_NOT_FOUND',
  'BOARD_PROJECT_SPACE_NOT_FOUND',
  'BOARD_ISSUE_BINDING_CONVERSATION_NOT_FOUND',
  'BOARD_ATTACHMENT_NOT_FOUND',
  'BOARD_ATTACHMENT_FILE_NOT_FOUND',
]);

/** 把服务层 `CODE: 说明` 形式的错误映射成 HTTP 状态与响应体 */
function sendError(res: Response, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const code = errorCode(message);
  if (code === 'BOARD_ISSUE_VERSION_CONFLICT') {
    const expected = Number(/expected=(-?\d+)/.exec(message)?.[1] ?? NaN);
    const actual = Number(/current=(-?\d+)/.exec(message)?.[1] ?? NaN);
    res.status(409).json({
      code: 'VERSION_CONFLICT',
      message: '议题已被其它客户端修改，请重新读取后再试',
      details: { expectedVersion: expected, actualVersion: actual },
      error: message,
    });
    return;
  }
  if (NOT_FOUND_CODES.has(code)) {
    res.status(404).json({ error: message, code });
    return;
  }
  res.status(400).json({ error: message, code });
}

function num(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// ───────────────────────── 项目 ─────────────────────────

router.get('/projects', (req: Request, res: Response) => {
  try {
    res.json({ data: listProjects(req.user!.userId) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/projects', (req: Request, res: Response) => {
  try {
    const project = createProject(req.user!.userId, {
      name: req.body?.name,
      spaceId: req.body?.spaceId || null,
      issuePrefix: req.body?.issuePrefix,
      readme: req.body?.readme,
      defaultAgentId: req.body?.defaultAgentId || null,
    });
    res.status(201).json({ data: project });
  } catch (error) {
    sendError(res, error);
  }
});

router.patch('/projects/:id', (req: Request, res: Response) => {
  try {
    const project = updateProject(req.user!.userId, req.params.id, {
      name: req.body?.name,
      spaceId: req.body?.spaceId,
      readme: req.body?.readme,
      defaultAgentId: req.body?.defaultAgentId,
      automation: req.body?.automation,
    });
    res.json({ data: project });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/projects/:id/readme', (req: Request, res: Response) => {
  try {
    res.json({ data: { readme: getProjectReadme(req.user!.userId, req.params.id) } });
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/projects/:id/readme', (req: Request, res: Response) => {
  try {
    const project = updateProject(req.user!.userId, req.params.id, { readme: String(req.body?.readme ?? '') });
    res.json({ data: project });
  } catch (error) {
    sendError(res, error);
  }
});

// ───────────────────────── 议题 ─────────────────────────

router.get('/issues', (req: Request, res: Response) => {
  try {
    const issues = listIssues(req.user!.userId, {
      projectId: req.query.projectId ? String(req.query.projectId) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      priority: req.query.priority ? String(req.query.priority) : undefined,
      label: req.query.label ? String(req.query.label) : undefined,
      assigneeAgentId: req.query.assigneeAgentId ? String(req.query.assigneeAgentId) : undefined,
      query: req.query.q ? String(req.query.q) : undefined,
      includeArchived: String(req.query.includeArchived || '') === 'true',
    });
    res.json({ data: issues });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/issues', (req: Request, res: Response) => {
  try {
    const issue = createIssue(req.user!.userId, {
      projectId: String(req.body?.projectId || ''),
      title: String(req.body?.title || ''),
      description: req.body?.description,
      status: req.body?.status as BoardIssueStatus,
      priority: req.body?.priority as BoardIssuePriority,
      labels: Array.isArray(req.body?.labels) ? req.body.labels.map(String) : undefined,
      assigneeAgentId: req.body?.assigneeAgentId || null,
      startAt: num(req.body?.startAt),
      dueAt: num(req.body?.dueAt),
    });
    res.status(201).json({ data: issue });
  } catch (error) {
    sendError(res, error);
  }
});

/** 议题详情：一次带回评论 / 关系 / 活动，看板详情抽屉只需要一次往返 */
router.get('/issues/:id', (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const issue = getIssue(userId, req.params.id);
    if (!issue) {
      res.status(404).json({ error: `BOARD_ISSUE_NOT_FOUND: ${req.params.id}`, code: 'BOARD_ISSUE_NOT_FOUND' });
      return;
    }
    res.json({
      data: {
        issue,
        comments: listComments(userId, issue.id),
        relations: listRelations(userId, issue.id),
        activity: listActivity(userId, issue.id),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

router.patch('/issues/:id', (req: Request, res: Response) => {
  try {
    const issue = updateIssue(
      req.user!.userId,
      req.params.id,
      {
        title: req.body?.title,
        description: req.body?.description,
        priority: req.body?.priority,
        labels: Array.isArray(req.body?.labels) ? req.body.labels.map(String) : undefined,
        assigneeAgentId: req.body?.assigneeAgentId,
        startAt: req.body?.startAt === undefined ? undefined : num(req.body.startAt),
        dueAt: req.body?.dueAt === undefined ? undefined : num(req.body.dueAt),
        gitBranch: req.body?.gitBranch,
        worktreePath: req.body?.worktreePath,
        archived: req.body?.archived,
      },
      req.body?.expectedVersion,
    );
    res.json({ data: issue });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/issues/:id/move', (req: Request, res: Response) => {
  try {
    const issue = moveIssue(
      req.user!.userId,
      req.params.id,
      String(req.body?.status || '') as BoardIssueStatus,
      req.body?.expectedVersion,
      { kind: 'user' },
    );
    res.json({ data: issue });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/issues/:id/claim', (req: Request, res: Response) => {
  try {
    const issue = claimIssue(
      req.user!.userId,
      req.params.id,
      req.body?.expectedVersion,
      {
        conversationId: String(req.body?.conversationId || ''),
        agentId: String(req.body?.agentId || ''),
        workspacePath: String(req.body?.workspacePath || ''),
        spaceId: req.body?.spaceId ? String(req.body.spaceId) : null,
      },
      { kind: 'user', conversationId: String(req.body?.conversationId || '') || null },
    );
    res.json({ data: issue });
  } catch (error) {
    sendError(res, error);
  }
});

/** 用户验收：唯一能把议题置为完成的入口 */
router.post('/issues/:id/accept', (req: Request, res: Response) => {
  try {
    const issue = acceptIssue(req.user!.userId, req.params.id, req.body?.expectedVersion, req.body?.note);
    res.json({ data: issue });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/issues/:id/comments', (req: Request, res: Response) => {
  try {
    const issue = getIssue(req.user!.userId, req.params.id);
    if (!issue) {
      res.status(404).json({ error: `BOARD_ISSUE_NOT_FOUND: ${req.params.id}`, code: 'BOARD_ISSUE_NOT_FOUND' });
      return;
    }
    res.json({ data: listComments(req.user!.userId, issue.id) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/issues/:id/comments', (req: Request, res: Response) => {
  try {
    const comment = addComment(
      req.user!.userId,
      req.params.id,
      {
        kind: req.body?.kind,
        body: String(req.body?.body || ''),
        verification: req.body?.verification && typeof req.body.verification === 'object' ? req.body.verification : undefined,
      },
      { kind: 'user' },
    );
    res.status(201).json({ data: comment });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/issues/:id/relations', (req: Request, res: Response) => {
  try {
    res.json({ data: listRelations(req.user!.userId, req.params.id) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/issues/:id/relations', (req: Request, res: Response) => {
  try {
    const relation = addRelation(
      req.user!.userId,
      req.params.id,
      String(req.body?.toIssueId || ''),
      String(req.body?.type || '') as BoardRelationType,
    );
    res.status(201).json({ data: relation });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/relations/:relationId', (req: Request, res: Response) => {
  try {
    removeRelation(req.user!.userId, req.params.relationId);
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * 「在新对话打开」：建一条会话并把议题绑上去（不改状态、不算认领）。
 * ★ 权限模式默认 'default' 而不是 readonly：认领/流转/写验证记录都是写操作，
 *   只读会话里会被 tool-permission 拦掉，整条工作流走不通。
 */
router.post('/issues/:id/open-conversation', (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const issue = getIssue(userId, req.params.id);
    if (!issue) {
      res.status(404).json({ error: `BOARD_ISSUE_NOT_FOUND: ${req.params.id}`, code: 'BOARD_ISSUE_NOT_FOUND' });
      return;
    }
    const project = getProject(userId, issue.projectId);
    if (!project) {
      res.status(404).json({ error: `BOARD_PROJECT_NOT_FOUND: ${issue.projectId}`, code: 'BOARD_PROJECT_NOT_FOUND' });
      return;
    }

    const agentId = String(req.body?.agentId || issue.assigneeAgentId || project.defaultAgentId || '').trim() || null;
    const workspacePath = String(req.body?.workspacePath || '').trim()
      || (project.spaceId
        ? String((db.prepare('SELECT dir_path FROM space WHERE id = ? AND user_id = ?').get(project.spaceId, userId) as any)?.dir_path || '')
        : '')
      || null;

    const conversationId = uuid();
    const now = Date.now();
    // 与 routes/conversations.ts 的 POST / 保持同一列口径（新增列时两边一起改）。
    db.prepare(
      'INSERT INTO conversation (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json, skill_ids_json, pinned, permission_mode, mode, task_type, title_source, source, source_meta_json, ops_connection_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      conversationId,
      userId,
      `${issue.identifier} ${issue.title}`.slice(0, 120),
      agentId,
      null,
      null,
      project.spaceId || null,
      '[]',
      '[]',
      0,
      normalizePermissionMode(req.body?.permissionMode || 'default'),
      String(req.body?.mode || 'office'),
      null,
      // 标题由议题决定，不让 LLM 自动改名覆盖
      'user',
      null,
      null,
      null,
      now,
      now,
    );

    const bound = bindIssueConversation(
      userId,
      issue.id,
      conversationId,
      agentId,
      workspacePath,
      req.body?.expectedVersion,
    );
    res.status(201).json({ data: { conversationId, issue: bound } });
  } catch (error) {
    sendError(res, error);
  }
});


// ───────────────────────── 附件（复用 conversation_file） ─────────────────────────

router.get('/issues/:id/attachments', (req: Request, res: Response) => {
  try {
    res.json({ data: listAttachments(req.user!.userId, req.params.id) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/issues/:id/attachments', (req: Request, res: Response) => {
  try {
    const attachment = attachFile(req.user!.userId, req.params.id, String(req.body?.conversationFileId || ''));
    res.status(201).json({ data: attachment });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/attachments/:attachmentId', (req: Request, res: Response) => {
  try {
    detachAttachment(req.user!.userId, req.params.attachmentId);
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error);
  }
});

// ───────────────────────── 分支 / worktree 绑定 ─────────────────────────

router.post('/issues/:id/bind-worktree', async (req: Request, res: Response) => {
  try {
    const issue = await bindIssueWorktree(req.user!.userId, req.params.id, {
      repo: req.body?.repo,
      branch: req.body?.branch,
      base: req.body?.base,
      path: req.body?.path,
      expectedVersion: req.body?.expectedVersion,
    });
    res.json({ data: issue });
  } catch (error) {
    sendError(res, error);
  }
});

// ───────────────────────── 导入 / 导出 ─────────────────────────

router.get('/projects/:id/export', (req: Request, res: Response) => {
  try {
    res.json({ data: exportProject(req.user!.userId, req.params.id) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/projects/:id/import', (req: Request, res: Response) => {
  try {
    // 导入落到一个**新项目**（不覆盖当前看板），data 直接吃 export 的 JSON
    const result = importProject(req.user!.userId, req.body?.data ?? req.body);
    res.status(201).json({ data: result });
  } catch (error) {
    sendError(res, error);
  }
});


// ───────────────────────── 删除项目 ─────────────────────────

router.delete('/projects/:id', (req: Request, res: Response) => {
  try {
    deleteProject(req.user!.userId, req.params.id);
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error);
  }
});

// ───────────────────────── 实时（SSE） ─────────────────────────

/**
 * 看板变更流。前端收到 connected 帧后做一次全量刷新 —— 断线期间漏掉的变更
 * 靠这次全量补齐（与上游 Taskboard 的重连语义一致）。
 */
router.get('/stream', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  sseStream(req, res, {
    connected: { scope: 'task-board' },
    subscribe: (onEvent) => subscribeBoardEvents(userId, onEvent as (event: unknown) => void),
  });
});

export default router;
