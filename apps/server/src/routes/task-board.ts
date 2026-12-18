/**
 * 任务看板（议题层）HTTP 路由。
 *
 * 鉴权统一走 authMiddleware（Authorization 头或 `?token=`，SSE 只能用后者）。
 * 所有业务错误都是 BoardError，这里统一翻译成状态码 + 中文可读消息，不泄露堆栈。
 */
import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { requestExecutionProfile } from '../services/request-provenance.js';
import { db } from '../db.js';
import { getUserPermissions } from '../rbac.js';
import {
  BoardError,
  acceptIssue,
  addComment,
  addRelation,
  assignIssue,
  attachConversationFile,
  bindWorktree,
  claimIssue,
  countUnreadNotifications,
  createIssue,
  createProject,
  decideApproval,
  deleteProject,
  detachAttachment,
  exportProject,
  fillApprovalForm,
  getIssueDetail,
  importProject,
  listAssignableActors,
  listConversationFiles,
  listIssues,
  listNotifications,
  listProjects,
  markAllNotificationsRead,
  markNotificationRead,
  moveIssue,
  openIssueConversation,
  patchIssue,
  rejectToDev,
  remindApproval,
  requestApproval,
  resetApproval,
  submitForReview,
  taskBoardEvents,
  transferApproval,
  updateApprovalForm,
  addApprover,
  updateProject,
} from '../services/task-board.js';
import {
  AgentJobError,
  delegateIssueToAi,
  getIssueAiMarkers,
  getIssueAiLinks,
  sendAgentJobMessage,
} from '../services/agent-jobs.js';

const router = Router();
router.use(authMiddleware);

function userIdOf(req: Request): string {
  return (req as any).user?.id || (req as any).user?.userId || 'local';
}

function workspaceIdOf(req: Request): string | null {
  return (req as any).workspace?.workspace?.id || null;
}

function fail(res: Response, error: unknown): void {
  if (error instanceof BoardError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof AgentJobError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : '未知错误';
  console.error('[task-board] 处理失败：', error);
  res.status(500).json({ error: `看板服务出错：${message}` });
}

/** GET /api/task-board/stream —— SSE：项目/议题任何写入都会推一条 change，前端据此刷新 */
router.get('/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`data: ${JSON.stringify({ type: 'ready', at: Date.now() })}\n\n`);

  const onPing = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      /* 连接已断，close 事件会收尾 */
    }
  }, 15_000);
  const onChange = (payload: { projectId: string; issueId?: string }) => {
    try {
      res.write(`data: ${JSON.stringify({ type: 'change', ...payload, at: Date.now() })}\n\n`);
    } catch {
      /* ignore */
    }
  };
  taskBoardEvents.on('change', onChange);
  req.on('close', () => {
    clearInterval(onPing);
    taskBoardEvents.off('change', onChange);
  });
});

// ── 项目 ────────────────────────────────────────────────────────────────

router.get('/projects', (req, res) => {
  try {
    res.json(listProjects(userIdOf(req)));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/projects', (req, res) => {
  try {
    res.json(createProject(userIdOf(req), req.body || {}));
  } catch (error) {
    fail(res, error);
  }
});

router.patch('/projects/:id', (req, res) => {
  try {
    res.json(updateProject(userIdOf(req), req.params.id, req.body || {}));
  } catch (error) {
    fail(res, error);
  }
});

router.delete('/projects/:id', (req, res) => {
  try {
    deleteProject(userIdOf(req), req.params.id);
    res.json({ ok: true });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/projects/:id/issues', (req, res) => {
  try {
    res.json(listIssues(userIdOf(req), req.params.id));
  } catch (error) {
    fail(res, error);
  }
});

router.get('/projects/:id/export', (req, res) => {
  try {
    res.json(exportProject(userIdOf(req), req.params.id));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/projects/:id/import', (req, res) => {
  try {
    const payload = (req.body && (req.body.data ?? req.body)) || null;
    res.json(importProject(userIdOf(req), req.params.id, payload));
  } catch (error) {
    fail(res, error);
  }
});

// ── 议题 ────────────────────────────────────────────────────────────────

router.post('/issues', (req, res) => {
  try {
    res.json(createIssue(userIdOf(req), req.body || {}));
  } catch (error) {
    fail(res, error);
  }
});

router.get('/issues/:id', (req, res) => {
  try {
    res.json(getIssueDetail(userIdOf(req), req.params.id));
  } catch (error) {
    fail(res, error);
  }
});

router.patch('/issues/:id', (req, res) => {
  try {
    res.json(patchIssue(userIdOf(req), req.params.id, req.body || {}));
  } catch (error) {
    fail(res, error);
  }
});

/** 认领：人工入口（工具面走 api_board_issue_claim，这里是同一套闸门） */
router.post('/issues/:id/claim', (req, res) => {
  try {
    res.json(
      claimIssue(userIdOf(req), req.params.id, {
        agentId: req.body?.agentId,
        conversationId: req.body?.conversationId,
        workspacePath: req.body?.workspacePath,
        expectedVersion: req.body?.version,
        assignee: req.body?.assignee,
      }),
    );
  } catch (error) {
    fail(res, error);
  }
});

router.post('/issues/:id/move', (req, res) => {
  try {
    res.json(moveIssue(userIdOf(req), req.params.id, req.body?.status, req.body?.version));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/issues/:id/accept', (req, res) => {
  try {
    res.json(acceptIssue(userIdOf(req), req.params.id, req.body?.version));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/issues/:id/comments', (req, res) => {
  try {
    res.json(addComment(userIdOf(req), req.params.id, req.body || {}));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/issues/:id/attachments', (req, res) => {
  try {
    const fileId = String(req.body?.fileId || '');
    if (!fileId) throw new BoardError('缺少 fileId');
    res.json(attachConversationFile(userIdOf(req), req.params.id, fileId));
  } catch (error) {
    fail(res, error);
  }
});

router.delete('/issues/:id/attachments/:attachmentId', (req, res) => {
  try {
    detachAttachment(userIdOf(req), req.params.attachmentId, req.params.id);
    res.json({ ok: true });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/issues/:id/worktree', (req, res) => {
  try {
    res.json(bindWorktree(userIdOf(req), req.params.id, req.body || {}, req.body?.version));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/issues/:id/conversation', (req, res) => {
  try {
    res.json(openIssueConversation(userIdOf(req), req.params.id));
  } catch (error) {
    fail(res, error);
  }
});

// ── 人员任务 → AI 工作单（结果只回挂，不改人员任务状态机） ────────────────

router.post('/issues/:id/delegate-ai', (req, res) => {
  try {
    res.json({
      data: delegateIssueToAi(userIdOf(req), req.params.id, {
        ...(req.body || {}),
        workspaceId: workspaceIdOf(req),
        executionProfile: requestExecutionProfile(req),
      }),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/issues/:id/ai-links', (req, res) => {
  try {
    res.json({ data: getIssueAiLinks(userIdOf(req), req.params.id) });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/ai-markers', (req, res) => {
  try {
    const issueIds = Array.isArray(req.body?.issueIds) ? req.body.issueIds : [];
    res.json({
      data: {
        markers: getIssueAiMarkers(userIdOf(req), issueIds, workspaceIdOf(req)),
      },
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/issues/:id/ai-feedback', async (req, res) => {
  try {
    const jobId = String(req.body?.jobId || req.body?.agentJobId || '').trim();
    if (!jobId) throw new BoardError('缺少 jobId');
    const result = await sendAgentJobMessage(
      userIdOf(req),
      jobId,
      String(req.body?.content || req.body?.message || ''),
      workspaceIdOf(req),
    );
    res.json({ data: result });
  } catch (error) {
    fail(res, error);
  }
});

// ── 站内信 ──────────────────────────────────────────────────────────────

router.get('/notifications', (req, res) => {
  try {
    res.json(listNotifications(userIdOf(req), { unreadOnly: req.query.unread === '1' }));
  } catch (error) {
    fail(res, error);
  }
});

router.get('/notifications/unread-count', (req, res) => {
  try {
    res.json({ count: countUnreadNotifications(userIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/notifications/:id/read', (req, res) => {
  try {
    markNotificationRead(userIdOf(req), req.params.id);
    res.json({ ok: true, count: countUnreadNotifications(userIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/notifications/read-all', (req, res) => {
  try {
    res.json({ read: markAllNotificationsRead(userIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

// ── 关系 / 会话产物 ─────────────────────────────────────────────────────

/** 可分派的人与智能体（详情页选择器）——非管理员只看到同组织的人，避免枚举全站账号 */
router.get('/assignable', (req, res) => {
  try {
    const uid = userIdOf(req);
    const all = listAssignableActors();
    let permissions: string[] = [];
    try {
      permissions = getUserPermissions(uid);
    } catch {
      permissions = [];
    }
    if (permissions.includes('admin') || permissions.includes('admin.user.manage')) {
      res.json(all);
      return;
    }
    const myOrgs = (db.prepare('SELECT org_id FROM user_org WHERE user_id = ?').all(uid) as any[]).map(
      (row) => row.org_id as string,
    );
    const peers = new Set<string>([uid]);
    if (myOrgs.length) {
      const marks = myOrgs.map(() => '?').join(',');
      const rows = db
        .prepare(`SELECT user_id FROM user_org WHERE org_id IN (${marks})`)
        .all(...myOrgs) as any[];
      for (const row of rows) peers.add(row.user_id);
    }
    res.json({
      users: all.users.filter((u) => peers.has(u.id)),
      agents: all.agents,
      roles: all.roles,
      orgs: all.orgs.filter((o) => myOrgs.includes(o.id)),
    });
  } catch (error) {
    fail(res, error);
  }
});

/** 分派 / 转测试 / 测试打回：任务流转的三个动作，语义全在服务层 */
router.post('/issues/:id/assign', (req, res) => {
  try {
    res.json(assignIssue(userIdOf(req), req.params.id, req.body?.assignees, req.body?.version));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/issues/:id/review', (req, res) => {
  try {
    res.json(
      submitForReview(userIdOf(req), req.params.id, {
        reviewer: req.body?.reviewer,
        expectedVersion: req.body?.version,
      }),
    );
  } catch (error) {
    fail(res, error);
  }
});

router.post('/issues/:id/reject', (req, res) => {
  try {
    res.json(
      rejectToDev(userIdOf(req), req.params.id, {
        reason: req.body?.reason,
        dev: req.body?.dev,
        createBug: req.body?.createBug,
        expectedVersion: req.body?.version,
      }),
    );
  } catch (error) {
    fail(res, error);
  }
});

// ── 审批（OA 地基）──────────────────────────────────────────────────────

router.post('/issues/:id/approvals', (req, res) => {
  try {
    res.json(
      requestApproval(userIdOf(req), req.params.id, {
        step: req.body?.step,
        approvers: req.body?.approvers,
        comment: req.body?.comment,
        formId: req.body?.formId,
        formData: req.body?.formData,
        requestedBy: userIdOf(req),
      }),
    );
  } catch (error) {
    fail(res, error);
  }
});

router.post('/approvals/:id/form', (req, res) => {
  try {
    res.json(fillApprovalForm(userIdOf(req), req.params.id, req.body?.formData || req.body));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/approvals/:id/remind', (req, res) => {
  try {
    res.json({ sent: remindApproval(userIdOf(req), req.params.id) });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/approvals/:id/transfer', (req, res) => {
  try {
    res.json(transferApproval(userIdOf(req), req.params.id, req.body?.assignees, req.body?.comment));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/approvals/:id/reset', (req, res) => {
  try {
    res.json(resetApproval(userIdOf(req), req.params.id));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/approvals/:id/add-signer', (req, res) => {
  try {
    res.json(addApprover(userIdOf(req), req.params.id, req.body?.assignees, req.body?.comment));
  } catch (error) {
    fail(res, error);
  }
});

router.patch('/approvals/:id/form', (req, res) => {
  try {
    res.json(updateApprovalForm(userIdOf(req), req.params.id, req.body?.formData || req.body));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/approvals/:id/decide', (req, res) => {  try {
    res.json(
      decideApproval(userIdOf(req), req.params.id, {
        approve: req.body?.approve,
        comment: req.body?.comment,
        decidedBy: userIdOf(req),
      }),
    );
  } catch (error) {
    fail(res, error);
  }
});

router.post('/relations', (req, res) => {
  try {
    res.json(addRelation(userIdOf(req), req.body || {}));
  } catch (error) {
    fail(res, error);
  }
});

router.get('/conversations/:id/files', (req, res) => {
  try {
    res.json(listConversationFiles(userIdOf(req), req.params.id));
  } catch (error) {
    fail(res, error);
  }
});

export default router;
