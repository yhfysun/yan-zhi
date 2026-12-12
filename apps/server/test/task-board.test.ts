import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  BoardError,
  acceptIssue,
  addComment,
  addRelation,
  assignIssue,
  autoClaimCandidates,
  claimIssue,
  countUnreadNotifications,
  createIssue,
  createProject,
  decideApproval,
  deleteProject,
  exportProject,
  fillApprovalForm,
  findIssueByRef,
  getFlowRound,
  getIssueDetail,
  importProject,
  listApprovals,
  listIssues,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  moveIssue,
  patchIssue,
  rejectToDev,
  remindApproval,
  requestApproval,
  resetApproval,
  runApprovalTimeoutTick,
  runTaskBoardAutoClaimTick,
  submitForReview,
  transferApproval,
  updateApprovalForm,
  addApprover,
  updateProject,
} from '../src/services/task-board.js';

const USER = 'u_task_board';
const OTHER = 'u_task_board_other';

beforeAll(() => {
  db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run(
    USER,
    'task_board_user',
    '!test-no-login',
    0,
  );
  db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run(
    OTHER,
    'task_board_other',
    '!test-no-login',
    0,
  );
});

function seedProject(name = '看板测试') {
  return createProject(USER, { name, readme: '约定：先出方案再动手' });
}

describe('任务看板 · 项目与议题', () => {
  it('建项目自动给 key，建议题自动编号并带 identifier', () => {
    const project = seedProject('Vision Board');
    expect(project.key).toBe('VIS');
    const first = createIssue(USER, { projectId: project.id, title: '第一个议题' });
    const second = createIssue(USER, { projectId: project.id, title: '第二个议题' });
    expect(first.identifier).toBe('VIS-1');
    expect(second.identifier).toBe('VIS-2');
    expect(first.status).toBe('todo');
    expect(first.priority).toBe('medium');
    expect(first.version).toBe(1);
    expect(listIssues(USER, project.id)).toHaveLength(2);
  });

  it('非法状态/优先级给中文错误，不写库', () => {
    const project = seedProject('Bad Input');
    expect(() => createIssue(USER, { projectId: project.id, title: 'x', status: 'nope' })).toThrowError(
      /议题状态不合法/,
    );
    expect(() => createIssue(USER, { projectId: project.id, title: 'x', priority: 'huge' })).toThrowError(
      /优先级不合法/,
    );
    expect(listIssues(USER, project.id)).toHaveLength(0);
  });

  it('乐观并发：旧版本号提交被拒（409），改完版本号递增', () => {
    const project = seedProject('Concurrency');
    const issue = createIssue(USER, { projectId: project.id, title: '并发' });
    const updated = patchIssue(USER, issue.id, { priority: 'high', version: issue.version });
    expect(updated.priority).toBe('high');
    expect(updated.version).toBe(issue.version + 1);
    let error: unknown;
    try {
      patchIssue(USER, issue.id, { priority: 'low', version: issue.version });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BoardError);
    expect((error as BoardError).status).toBe(409);
    expect((error as Error).message).toContain('已被其他人改过');
  });

  it('流转写活动记录；验收只允许从「等你确认」推进', () => {
    const project = seedProject('Flow');
    const issue = createIssue(USER, { projectId: project.id, title: '流转' });
    expect(() => acceptIssue(USER, issue.id, issue.version)).toThrowError(/只有「等你确认」的议题可以验收/);
    const moved = moveIssue(USER, issue.id, 'in_review', issue.version);
    expect(moved.status).toBe('in_review');
    const accepted = acceptIssue(USER, issue.id, moved.version);
    expect(accepted.status).toBe('done');
    const detail = getIssueDetail(USER, issue.id);
    const actions = detail.activity.map((a) => a.action);
    expect(actions).toContain('created');
    expect(actions).toContain('status');
    expect(actions).toContain('accepted');
  });

  it('项目归属隔离：别人的项目读不到、也改不了', () => {
    const project = seedProject('Private');
    const issue = createIssue(USER, { projectId: project.id, title: '私有' });
    expect(() => listIssues(OTHER, project.id)).toThrowError(/不存在或无权访问/);
    expect(() => patchIssue(OTHER, issue.id, { title: '偷改' })).toThrowError(/不存在或无权访问/);
  });

  it('删项目级联清掉议题/评论/关系/活动', () => {
    const project = seedProject('Cascade');
    const a = createIssue(USER, { projectId: project.id, title: 'A' });
    const b = createIssue(USER, { projectId: project.id, title: 'B' });
    addRelation(USER, { fromIssueId: a.id, toIssueId: b.id, type: 'blocks' });
    addComment(USER, a.id, { kind: 'note', body: '记一笔' });
    deleteProject(USER, project.id);
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_issue WHERE project_id = ?').get(project.id)).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_comment WHERE issue_id = ?').get(a.id)).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_relation WHERE from_issue_id = ?').get(a.id)).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_activity WHERE issue_id = ?').get(a.id)).toEqual({ n: 0 });
  });
});

describe('任务看板 · 评论 / 关系 / 自动化 / 导入导出', () => {
  it('验证记录按四段结构化落库', () => {
    const project = seedProject('Verify');
    const issue = createIssue(USER, { projectId: project.id, title: '验证' });
    const comment = addComment(USER, issue.id, {
      kind: 'verification',
      body: '改完跑过测试',
      verification: { changes: '改了 A', verified: '单测 12 绿', unverified: '真机未验', risks: '低' },
    });
    expect(comment.kind).toBe('verification');
    const detail = getIssueDetail(USER, issue.id);
    expect(detail.comments[0].verification?.verified).toBe('单测 12 绿');
    expect(detail.activity[0].action).toBe('verified');
  });

  it('blocks 关系进入 blockedBy，且被阻塞的议题不会被自动认领', () => {
    const project = seedProject('Blocking');
    const blocker = createIssue(USER, { projectId: project.id, title: '挡路的' });
    const dependent = createIssue(USER, { projectId: project.id, title: '被挡的' });
    expect(() => addRelation(USER, { fromIssueId: blocker.id, toIssueId: blocker.id, type: 'blocks' })).toThrowError(
      /不能和自己建立关系/,
    );
    addRelation(USER, { fromIssueId: blocker.id, toIssueId: dependent.id, type: 'blocks' });
    expect(() => addRelation(USER, { fromIssueId: blocker.id, toIssueId: dependent.id, type: 'blocks' })).toThrowError(
      /已经存在/,
    );
    const detail = getIssueDetail(USER, dependent.id);
    expect(detail.relations.blockedBy.map((i) => i.id)).toEqual([blocker.id]);
    const candidates = autoClaimCandidates(project.id, 10).map((i) => i.id);
    expect(candidates).toContain(blocker.id);
    expect(candidates).not.toContain(dependent.id);
  });

  it('no-auto-claim 标签的议题不进候选', () => {
    const project = seedProject('Manual Only');
    const issue = createIssue(USER, { projectId: project.id, title: '手动派', labels: ['no-auto-claim'] });
    expect(autoClaimCandidates(project.id, 10).map((i) => i.id)).not.toContain(issue.id);
  });

  it('自动认领：开启后把等待认领的议题推成处理中并记活动', () => {
    const project = seedProject('Auto Claim');
    updateProject(USER, project.id, {
      automation: { autoClaim: { enabled: true, agentId: 'agent_x', maxPerTick: 2 } },
    });
    const issue = createIssue(USER, { projectId: project.id, title: '自动派' });
    const claimed = runTaskBoardAutoClaimTick();
    expect(claimed).toBeGreaterThanOrEqual(1);
    const after = getIssueDetail(USER, issue.id).issue;
    expect(after.status).toBe('in_progress');
    expect(after.assigneeAgentId).toBe('agent_x');
    expect(getIssueDetail(USER, issue.id).activity.some((a) => a.action === 'claimed')).toBe(true);
  });

  it('导出再导入：议题数一致、阻塞关系按 identifier 还原', () => {
    const project = seedProject('Round Trip');
    const a = createIssue(USER, { projectId: project.id, title: '前置' });
    const b = createIssue(USER, { projectId: project.id, title: '后续', priority: 'high' });
    addRelation(USER, { fromIssueId: a.id, toIssueId: b.id, type: 'blocks' });
    addComment(USER, a.id, { kind: 'note', body: '导出注释' });

    const payload = exportProject(USER, project.id);
    expect(payload.issues).toHaveLength(2);
    const blockedEntry = payload.issues.find((i) => i.title === '后续');
    expect(blockedEntry?.blockedBy).toEqual([a.identifier]);

    const imported = importProject(USER, project.id, payload);
    expect(imported.imported).toBe(2);
    expect(imported.project.id).not.toBe(project.id);
    const importedIssues = listIssues(USER, imported.project.id);
    const importedBlocker = importedIssues.find((i) => i.title === '前置')!;
    const importedDependent = importedIssues.find((i) => i.title === '后续')!;
    expect(getIssueDetail(USER, importedDependent.id).relations.blockedBy.map((i) => i.id)).toEqual([
      importedBlocker.id,
    ]);
  });

  it('导入空数据给可读中文错误', () => {
    const project = seedProject('Bad Import');
    expect(() => importProject(USER, project.id, { issues: [] })).toThrowError(/没有议题/);
    expect(() => importProject(USER, project.id, null)).toThrowError(/不是合法的 JSON 对象/);
  });
});

describe('任务看板 · 智能体认领（api_board_issue_claim 的业务闸门）', () => {
  it('按编号或 id 都能查到议题', () => {
    const project = seedProject('Ref Lookup');
    const issue = createIssue(USER, { projectId: project.id, title: '按编号查' });
    expect(findIssueByRef(USER, issue.identifier)?.id).toBe(issue.id);
    expect(findIssueByRef(USER, issue.identifier.toLowerCase())?.id).toBe(issue.id);
    expect(findIssueByRef(USER, issue.id)?.id).toBe(issue.id);
    expect(findIssueByRef(USER, 'NOPE-9')).toBeNull();
  });

  it('认领：todo → in_progress，绑定智能体/会话/目录并记活动', () => {
    const project = seedProject('Claim');
    const issue = createIssue(USER, { projectId: project.id, title: '认领我' });
    const claimed = claimIssue(USER, issue.identifier, {
      agentId: 'agent_dev',
      conversationId: 'conv_1',
      workspacePath: 'C:/work/repo',
    });
    expect(claimed.status).toBe('in_progress');
    expect(claimed.assigneeAgentId).toBe('agent_dev');
    expect(claimed.conversationId).toBe('conv_1');
    expect(claimed.workspacePath).toBe('C:/work/repo');
    expect(claimed.version).toBe(issue.version + 1);
    expect(getIssueDetail(USER, issue.id).activity.some((a) => a.action === 'claimed' && a.actorKind === 'agent')).toBe(true);
  });

  it('认领：已被认领的不能再认领；别的会话也不能抢', () => {
    const project = seedProject('Claim Guard');
    const issue = createIssue(USER, { projectId: project.id, title: '别抢' });
    claimIssue(USER, issue.id, { conversationId: 'conv_a' });
    expect(() => claimIssue(USER, issue.id, { conversationId: 'conv_b' })).toThrowError(/只有「等待认领」/);
  });

  it('认领：前置议题未完成时被拒，完成后可以认领', () => {
    const project = seedProject('Claim Blocked');
    const blocker = createIssue(USER, { projectId: project.id, title: '前面' });
    const dependent = createIssue(USER, { projectId: project.id, title: '后面' });
    addRelation(USER, { fromIssueId: blocker.id, toIssueId: dependent.id, type: 'blocks' });
    expect(() => claimIssue(USER, dependent.id, {})).toThrowError(/前置议题未完成/);
    const moved = moveIssue(USER, blocker.id, 'done', blocker.version);
    expect(moved.status).toBe('done');
    expect(claimIssue(USER, dependent.id, { conversationId: 'conv_blocked_ok' }).status).toBe('in_progress');
  });

  it('认领：版本号过期给 409，避免覆盖别人的改动', () => {
    const project = seedProject('Claim Version');
    const issue = createIssue(USER, { projectId: project.id, title: '版本' });
    patchIssue(USER, issue.id, { title: '被别人改了' }, issue.version);
    let error: unknown;
    try {
      claimIssue(USER, issue.id, { expectedVersion: issue.version });
    } catch (caught) {
      error = caught;
    }
    expect((error as BoardError).status).toBe(409);
  });
});

describe('任务看板 · 站内信与缺陷回挂', () => {
  it('分派 / 打回 / 审批都会给当事人发站内信', () => {
    const project = seedProject('Notify');
    const issue = createIssue(USER, { projectId: project.id, title: '通知我' });
    const assigned = assignIssue(USER, issue.id, [{ id: 'u_notify_dev', kind: 'user', name: '张开发' }]);
    expect(listNotifications('u_notify_dev', { unreadOnly: true }).some((n) => n.kind === 'assigned')).toBe(true);
    expect(countUnreadNotifications('u_notify_dev')).toBeGreaterThan(0);

    moveIssue(USER, issue.id, 'in_progress', assigned.version);
    submitForReview(USER, issue.id, { reviewer: { id: 'u_notify_qa', kind: 'user', name: '李测试' } });
    expect(listNotifications('u_notify_qa', { unreadOnly: true }).some((n) => n.kind === 'review')).toBe(true);

    rejectToDev(USER, issue.id, {
      reason: '点了没反应',
      dev: { id: 'u_notify_dev', kind: 'user', name: '张开发' },
      createBug: false,
    });
    expect(listNotifications('u_notify_dev').some((n) => n.kind === 'rejected')).toBe(true);

    const unread = listNotifications('u_notify_dev', { unreadOnly: true });
    markNotificationRead('u_notify_dev', unread[0].id);
    expect(listNotifications('u_notify_dev', { unreadOnly: true }).length).toBe(unread.length - 1);
    markAllNotificationsRead('u_notify_dev');
    expect(countUnreadNotifications('u_notify_dev')).toBe(0);
  });

  it('缺陷回挂：原单详情能列出由它引出的缺陷单', () => {
    const project = seedProject('Bug Backlink');
    const issue = createIssue(USER, { projectId: project.id, title: '原需求' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const result = rejectToDev(USER, issue.id, { reason: '边界没处理', createBug: true });
    expect(result.bug).not.toBeNull();
    const detail = getIssueDetail(USER, issue.id);
    expect(detail.bugs.map((b) => b.id)).toEqual([result.bug!.id]);
    expect(detail.bugs[0].issueType).toBe('bug');
  });
});

describe('任务看板 · 流程节点（参考钉钉/飞书流程设计器）', () => {
  it('会签：两人都通过才 approved，先通过只算进度', () => {
    const project = seedProject('All Sign');
    updateProject(USER, project.id, {
      workflow: {
        nodes: [
          {
            id: 'n_all',
            type: 'approver',
            name: '双人复核',
            approvers: [
              { id: 'u_a', kind: 'user', name: '甲' },
              { id: 'u_b', kind: 'user', name: '乙' },
            ],
            mode: 'all',
            auto: 'manual',
          },
        ],
        forms: [],
      },
    });
    const issue = createIssue(USER, { projectId: project.id, title: '会签' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const [approval] = listApprovals(issue.id);
    expect(approval.mode).toBe('all');

    const first = decideApproval(USER, approval.id, { approve: true, decidedBy: 'u_a' });
    expect(first.status).toBe('pending');
    expect(first.decided).toEqual(['u_a']);

    const second = decideApproval(USER, approval.id, { approve: true, decidedBy: 'u_b' });
    expect(second.status).toBe('approved');
    expect(second.decided.sort()).toEqual(['u_a', 'u_b']);
  });

  it('或签：任意一人通过即 approved', () => {
    const project = seedProject('Any Sign');
    updateProject(USER, project.id, {
      workflow: {
        nodes: [
          {
            id: 'n_any',
            type: 'approver',
            name: '任一人',
            approvers: [
              { id: 'u_a', kind: 'user', name: '甲' },
              { id: 'u_b', kind: 'user', name: '乙' },
            ],
            mode: 'any',
            auto: 'manual',
          },
        ],
        forms: [],
      },
    });
    const issue = createIssue(USER, { projectId: project.id, title: '或签' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const [approval] = listApprovals(issue.id);
    expect(decideApproval(USER, approval.id, { approve: true, decidedBy: 'u_a' }).status).toBe('approved');
  });

  it('条件节点：不满足条件整条跳过，满足才挂审批；抄送节点只发通知不建单', () => {
    const project = seedProject('Condition');
    updateProject(USER, project.id, {
      workflow: {
        nodes: [
          {
            id: 'n_cond',
            type: 'condition',
            name: '只有紧急才审',
            approvers: [],
            mode: 'any',
            auto: 'manual',
            condition: { field: 'priority', op: 'eq', value: 'urgent' },
          },
          {
            id: 'n_appr',
            type: 'approver',
            name: '紧急审批',
            approvers: [{ id: 'u_boss2', kind: 'user', name: '老板' }],
            mode: 'any',
            auto: 'manual',
          },
          {
            id: 'n_cc',
            type: 'cc',
            name: '抄送行政',
            approvers: [{ id: 'u_cc', kind: 'user', name: '行政' }],
            mode: 'any',
            auto: 'manual',
          },
        ],
        forms: [],
      },
    });

    const low = createIssue(USER, { projectId: project.id, title: '普通', priority: 'low' });
    moveIssue(USER, low.id, 'in_progress', low.version);
    submitForReview(USER, low.id, {});
    // 条件不满足 → 后面的审批与抄送整段跳过
    expect(listApprovals(low.id)).toHaveLength(0);
    expect(listNotifications('u_cc').some((n) => n.kind === 'cc')).toBe(false);

    const urgent = createIssue(USER, { projectId: project.id, title: '紧急', priority: 'urgent' });
    moveIssue(USER, urgent.id, 'in_progress', urgent.version);
    submitForReview(USER, urgent.id, {});
    expect(listApprovals(urgent.id)).toHaveLength(1);
    expect(listNotifications('u_cc').some((n) => n.kind === 'cc')).toBe(true);
  });
});

describe('任务看板 · 多分支 / 循环 / 审批动作', () => {
  it('分支跳转：命中分支会跳过中间节点', () => {
    const project = seedProject('Branch Jump');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [],
        nodes: [
          { id: 'a', type: 'approver', name: '第一步', approvers: [{ id: 'u_1', kind: 'user', name: '一' }], mode: 'any', auto: 'manual' },
          {
            id: 'cond',
            type: 'condition',
            name: '紧急直接找老板',
            approvers: [],
            mode: 'any',
            auto: 'manual',
            branches: [{ id: 'b1', name: '紧急', field: 'priority', op: 'eq', value: 'urgent', target: 'c' }],
            elseTarget: 'b',
          },
          { id: 'b', type: 'approver', name: '中间步骤', approvers: [{ id: 'u_2', kind: 'user', name: '二' }], mode: 'any', auto: 'manual' },
          { id: 'c', type: 'approver', name: '老板', approvers: [{ id: 'u_3', kind: 'user', name: '三' }], mode: 'any', auto: 'manual' },
        ],
      } as any,
    });

    const urgent = createIssue(USER, { projectId: project.id, title: '紧急', priority: 'urgent' });
    moveIssue(USER, urgent.id, 'in_progress', urgent.version);
    submitForReview(USER, urgent.id, {});
    expect(listApprovals(urgent.id).map((a) => a.step)).toEqual(['第一步', '老板']);

    const normal = createIssue(USER, { projectId: project.id, title: '普通', priority: 'low' });
    moveIssue(USER, normal.id, 'in_progress', normal.version);
    submitForReview(USER, normal.id, {});
    expect(listApprovals(normal.id).map((a) => a.step)).toEqual(['第一步', '中间步骤', '老板']);
  });

  it('循环：驳回重启回到全部待审（轮次 +1），超过上限后不再重启', () => {
    const project = seedProject('Loop');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 1,
        forms: [],
        nodes: [
          {
            id: 'n1',
            type: 'approver',
            name: '复核',
            approvers: [{ id: 'u_loop', kind: 'user', name: '复核人' }],
            mode: 'any',
            auto: 'manual',
            onReject: 'restart',
          },
        ],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '循环' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const [first] = listApprovals(issue.id);

    const rejected = decideApproval(USER, first.id, { approve: false, comment: '再改改', decidedBy: 'u_loop' });
    expect(rejected.status).toBe('pending'); // 重启回到待审
    expect(getFlowRound(issue.id)).toBe(1);

    // 第二轮再驳回：超过 maxRounds=1 → 保持 rejected，不再重启
    const afterRestart = listApprovals(issue.id)[0];
    const rejected2 = decideApproval(USER, afterRestart.id, { approve: false, comment: '还是不行', decidedBy: 'u_loop' });
    expect(rejected2.status).toBe('rejected');
    expect(getFlowRound(issue.id)).toBe(1);
  });

  it('动作：转交换人、催办发通知、重开节点回到待审', () => {
    const project = seedProject('Actions');
    const issue = createIssue(USER, { projectId: project.id, title: '动作' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const approval = requestApproval(USER, issue.id, {
      step: '人工审批',
      approvers: [{ id: 'u_old', kind: 'user', name: '原审批人' }],
    });

    const transferred = transferApproval(USER, approval.id, [{ id: 'u_new', kind: 'user', name: '新审批人' }]);
    expect(transferred.approvers.map((a) => a.id)).toEqual(['u_new']);
    expect(listNotifications('u_new').some((n) => n.title.includes('转交'))).toBe(true);

    const sent = remindApproval(USER, approval.id);
    expect(sent).toBe(1);
    expect(listNotifications('u_new').some((n) => n.title.includes('催办'))).toBe(true);

    const reset = resetApproval(USER, approval.id);
    expect(reset.status).toBe('pending');
    expect(reset.decided).toEqual([]);
  });
});

describe('任务看板 · 组织与角色审批人', () => {
  it('角色展开成人：user_role 里的人都会成为审批人', async () => {
    const rbac = await import('../src/rbac.js');
    void rbac;
    db.prepare('INSERT OR IGNORE INTO role (id, name, created_at) VALUES (?, ?, ?)').run('r_qa', '测试组', Date.now());
    db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run(
      'u_role_in',
      '角色成员',
      '!test-no-login',
      Date.now(),
    );
    db.prepare('INSERT OR IGNORE INTO user_role (user_id, role_id, created_at) VALUES (?, ?, ?)').run(
      'u_role_in',
      'r_qa',
      Date.now(),
    );
    const project = seedProject('Role Approver');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [],
        nodes: [
          {
            id: 'r1',
            type: 'approver',
            name: '测试组审批',
            approvers: [{ id: 'r_qa', kind: 'role', name: '测试组' }],
            mode: 'any',
            auto: 'manual',
          },
        ],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '角色' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const [approval] = listApprovals(issue.id);
    expect(approval.approvers.map((a) => a.id)).toContain('u_role_in');
    expect(approval.approvers.every((a) => a.kind === 'user')).toBe(true);
  });
});

describe('任务看板 · 组织负责人 / 直属上级作为审批人', () => {
  it('组织负责人与直属上级都会展开成具体的人', async () => {
    await import('../src/rbac.js');
    const now = Date.now();
    for (const [id, name] of [['u_leader', '部门负责人'], ['u_staff', '小兵'], ['u_boss9', '大老板']] as const) {
      db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?,?,?,?)').run(id, name, '!test', now);
    }
    db.prepare('INSERT OR IGNORE INTO org (id, name, parent_id, sort_order, leader_id, created_at) VALUES (?,?,?,?,?,?)').run(
      'org_leader_test', '研发一部', null, 0, 'u_leader', now,
    );
    db.prepare('UPDATE user SET manager_id = ? WHERE id = ?').run('u_boss9', 'u_staff');

    const project = seedProject('Org Leader');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [],
        nodes: [
          {
            id: 'l1',
            type: 'approver',
            name: '部门负责人审批',
            approvers: [{ id: 'org_leader_test', kind: 'orgLeader', name: '研发一部' }],
            mode: 'any',
            auto: 'manual',
          },
          {
            id: 'l2',
            type: 'approver',
            name: '上级审批',
            approvers: [{ id: 'u_staff', kind: 'manager', name: '小兵的上级' }],
            mode: 'any',
            auto: 'manual',
          },
        ],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '组织审批人' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const approvals = listApprovals(issue.id);
    expect(approvals.map((a) => a.step)).toEqual(['部门负责人审批', '上级审批']);
    expect(approvals[0].approvers.map((a) => a.id)).toEqual(['u_leader']);
    expect(approvals[1].approvers.map((a) => a.id)).toEqual(['u_boss9']);
  });
});

describe('任务看板 · 加签 / 表单字段权限 / 连续多级上级', () => {
  it('加签：追加审批人且保留已表态记录；重复加签被拒', () => {
    const project = seedProject('Add Signer');
    const issue = createIssue(USER, { projectId: project.id, title: '加签' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const approval = requestApproval(USER, issue.id, {
      step: '复核',
      approvers: [
        { id: 'u_s1', kind: 'user', name: '甲' },
        { id: 'u_s2', kind: 'user', name: '乙' },
      ],
    });
    const added = addApprover(USER, approval.id, [{ id: 'u_s3', kind: 'user', name: '丙' }]);
    expect(added.approvers.map((a) => a.id)).toEqual(['u_s1', 'u_s2', 'u_s3']);
    expect(listNotifications('u_s3').some((n) => n.title.includes('加签'))).toBe(true);
    expect(() => addApprover(USER, approval.id, [{ id: 'u_s3', kind: 'user', name: '丙' }])).toThrowError(/已经在审批人里/);
  });

  it('表单字段权限：只能改节点配置为可编辑的字段，只读节点直接拒绝', () => {
    const project = seedProject('Field Perms');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [
          {
            id: 'f_perm',
            name: '变更单',
            fields: [
              { key: 'risk', label: '风险', type: 'text', required: true },
              { key: 'amount', label: '变更量', type: 'number' },
            ],
          },
        ],
        nodes: [
          {
            id: 'p1',
            type: 'approver',
            name: '可编辑节点',
            approvers: [{ id: 'u_p', kind: 'user', name: '审批人' }],
            mode: 'any',
            auto: 'manual',
            formId: 'f_perm',
            formEditFields: ['amount'],
          },
          {
            id: 'p2',
            type: 'approver',
            name: '只读节点',
            approvers: [{ id: 'u_q', kind: 'user', name: '只读审批人' }],
            mode: 'any',
            auto: 'manual',
            formId: 'f_perm',
          },
        ],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '字段权限' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const approvals = listApprovals(issue.id);
    const editable = approvals.find((a) => a.step === '可编辑节点')!;
    const readonly = approvals.find((a) => a.step === '只读节点')!;
    expect(editable.editFields).toEqual(['amount']);

    fillApprovalForm(USER, editable.id, { risk: '中', amount: 1 });
    const updated = updateApprovalForm(USER, editable.id, { risk: '高', amount: 9 });
    expect(updated.formData).toEqual({ risk: '中', amount: 9 });
    expect(() => updateApprovalForm(USER, readonly.id, { amount: 2 })).toThrowError(/只读/);
  });

  it('连续多级上级：按 levels 逐级向上取人', async () => {
    await import('../src/rbac.js');
    const now = Date.now();
    for (const [id, name] of [['u_c1', '一级'], ['u_c2', '二级'], ['u_c3', '三级']] as const) {
      db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?,?,?,?)').run(id, name, '!test', now);
    }
    db.prepare('UPDATE user SET manager_id = ? WHERE id = ?').run('u_c2', 'u_c1');
    db.prepare('UPDATE user SET manager_id = ? WHERE id = ?').run('u_c3', 'u_c2');

    const project = seedProject('Manager Chain');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [],
        nodes: [
          {
            id: 'mc',
            type: 'approver',
            name: '连续两级上级',
            approvers: [{ id: 'u_c1', kind: 'managerChain', name: '上级链', levels: 2 }],
            mode: 'sequential',
            auto: 'manual',
          },
        ],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '上级链' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const [approval] = listApprovals(issue.id);
    expect(approval.approvers.map((a) => a.id)).toEqual(['u_c2', 'u_c3']);
  });
});

describe('任务看板 · 审批超时处理', () => {
  it('超时自动通过 / 自动拒绝：到点由系统裁决并记活动', () => {
    const project = seedProject('Timeout Auto');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [],
        nodes: [
          {
            id: 't1',
            type: 'approver',
            name: '超时自动过',
            approvers: [{ id: 'u_t', kind: 'user', name: '超时审批人' }],
            mode: 'any',
            auto: 'manual',
            timeoutHours: 1,
            timeoutAction: 'approve',
          },
        ],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '超时' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const approval = listApprovals(issue.id)[0];
    expect(approval.timeoutAt).toBeGreaterThan(0);
    // 把到点时间拨到过去，再跑一轮超时扫描
    db.prepare('UPDATE board_approval SET timeout_at = ? WHERE id = ?').run(Date.now() - 1000, approval.id);
    const handled = runApprovalTimeoutTick();
    expect(handled).toBeGreaterThanOrEqual(1);
    const after = listApprovals(issue.id)[0];
    expect(after.status).toBe('approved');
    expect(after.decidedBy).toBe('system');
    expect(getIssueDetail(USER, issue.id).activity.some((a) => a.action === 'approval_timeout_approved')).toBe(true);
  });

  it('超时仅提醒：只发一次通知，不改变审批状态', () => {
    const project = seedProject('Timeout Remind');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [],
        nodes: [
          {
            id: 't2',
            type: 'approver',
            name: '超时提醒',
            approvers: [{ id: 'u_t2', kind: 'user', name: '被提醒人' }],
            mode: 'any',
            auto: 'manual',
            timeoutHours: 2,
            timeoutAction: 'remind',
          },
        ],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '提醒' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const approval = listApprovals(issue.id)[0];
    db.prepare('UPDATE board_approval SET timeout_at = ? WHERE id = ?').run(Date.now() - 1000, approval.id);
    const before = listNotifications('u_t2').filter((n) => n.title.includes('超时提醒')).length;
    runApprovalTimeoutTick();
    const afterFirst = listNotifications('u_t2').filter((n) => n.title.includes('超时提醒')).length;
    expect(afterFirst).toBe(before + 1);
    expect(listApprovals(issue.id)[0].status).toBe('pending');
    runApprovalTimeoutTick();
    expect(listNotifications('u_t2').filter((n) => n.title.includes('超时提醒')).length).toBe(afterFirst);
  });
});

describe('任务看板 · 认领与审批的闸门（Qoder 评审修复）', () => {
  it('认领：已绑别的会话时，不传 conversationId 也抢不走；必须带智能体或会话', () => {
    const project = seedProject('Claim Guard 2');
    const issue = createIssue(USER, { projectId: project.id, title: '独占' });
    claimIssue(USER, issue.id, { conversationId: 'conv_owner', agentId: 'agent_a' });
    expect(() => claimIssue(USER, issue.id, { agentId: 'agent_b' })).toThrowError(/只有「等待认领」|已经绑在别的会话/);
    const fresh = createIssue(USER, { projectId: project.id, title: '没绑定' });
    expect(() => claimIssue(USER, fresh.id, {})).toThrowError(/需要指明智能体/);
  });

  it('验收：被驳回的审批挡住验收（自动拒绝节点也算）', () => {
    const project = seedProject('Reject Guard');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [],
        nodes: [
          { id: 'r0', type: 'approver', name: '自动拒绝节点', approvers: [{ id: 'u_r0', kind: 'user', name: '甲' }], mode: 'any', auto: 'reject' },
        ],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '被拒' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    expect(() => acceptIssue(USER, issue.id)).toThrowError(/有审批被驳回/);
  });

  it('审批表态：不在清单 / 重复表态 / 依次跳人都会被拒', () => {
    const project = seedProject('Vote Guard');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [],
        nodes: [
          {
            id: 'v1',
            type: 'approver',
            name: '依次审批',
            approvers: [
              { id: 'u_v1', kind: 'user', name: '甲' },
              { id: 'u_v2', kind: 'user', name: '乙' },
            ],
            mode: 'sequential',
            auto: 'manual',
          },
        ],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '依次' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const [approval] = listApprovals(issue.id);
    expect(() => decideApproval(USER, approval.id, { approve: true, decidedBy: 'u_stranger' })).toThrowError(/不在这次审批/);
    expect(() => decideApproval(USER, approval.id, { approve: true, decidedBy: 'u_v2' })).toThrowError(/按顺序审批/);
    decideApproval(USER, approval.id, { approve: true, decidedBy: 'u_v1' });
    expect(() => decideApproval(USER, approval.id, { approve: true, decidedBy: 'u_v1' })).toThrowError(/已经表过态/);
  });

  it('审批人解析成空：配置错误显性报错，不静默跳过', async () => {
    await import('../src/rbac.js');
    db.prepare('INSERT OR IGNORE INTO role (id, name, created_at) VALUES (?, ?, ?)').run('r_empty', '空角色', Date.now());
    const project = seedProject('Empty Resolver');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [],
        nodes: [
          { id: 'e1', type: 'approver', name: '空角色审批', approvers: [{ id: 'r_empty', kind: 'role', name: '空角色' }], mode: 'any', auto: 'manual' },
        ],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '空审批人' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    expect(() => submitForReview(USER, issue.id, {})).toThrowError(/没有解析出任何审批人/);
  });

  it('删项目：审批单 / 站内信 / 流程轮次一起清掉，不留孤儿行', () => {
    const project = seedProject('Cleanup');
    updateProject(USER, project.id, {
      workflow: {
        maxRounds: 2,
        forms: [],
        nodes: [{ id: 'c1', type: 'approver', name: '复核', approvers: [{ id: 'u_cu', kind: 'user', name: '审批人' }], mode: 'any', auto: 'manual' }],
      } as any,
    });
    const issue = createIssue(USER, { projectId: project.id, title: '清理' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    expect(listApprovals(issue.id)).toHaveLength(1);
    deleteProject(USER, project.id);
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_approval WHERE issue_id = ?').get(issue.id)).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_notification WHERE issue_id = ?').get(issue.id)).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_flow_state WHERE issue_id = ?').get(issue.id)).toEqual({ n: 0 });
  });
});

describe('任务看板 · 分派 / 转测试 / 打回 / 审批（任务分配流程）', () => {
  it('分派：可多人、人机混合；智能体顺手写进兼容字段', () => {
    const project = seedProject('Assign');
    const issue = createIssue(USER, { projectId: project.id, title: '分派' });
    const assigned = assignIssue(USER, issue.id, [
      { id: 'u_dev', kind: 'user', name: '张开发' },
      { id: 'agent_qa', kind: 'agent', name: '测试助手' },
      { id: 'u_dev', kind: 'user', name: '张开发' },
    ]);
    expect(assigned.assignees.map((a) => `${a.kind}:${a.id}`)).toEqual(['user:u_dev', 'agent:agent_qa']);
    expect(assigned.assigneeAgentId).toBe('agent_qa');
    expect(assigned.version).toBe(issue.version + 1);
    expect(getIssueDetail(USER, issue.id).activity.some((a) => a.action === 'assigned')).toBe(true);
  });

  it('转测试：只有处理中能转，转完状态为等你确认并可带上测试人', () => {
    const project = seedProject('Review Flow');
    const issue = createIssue(USER, { projectId: project.id, title: '转测' });
    expect(() => submitForReview(USER, issue.id, {})).toThrowError(/只有「处理中」/);
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    const reviewed = submitForReview(USER, issue.id, {
      reviewer: { id: 'u_qa', kind: 'user', name: '李测试' },
    });
    expect(reviewed.status).toBe('in_review');
    expect(reviewed.assignees.some((a) => a.id === 'u_qa')).toBe(true);
  });

  it('测试打回：回到处理中、留打回原因，并自动开一张挂回原单的缺陷单', () => {
    const project = seedProject('Reject Flow');
    const issue = createIssue(USER, { projectId: project.id, title: '会被打回的需求' });
    const assigned = assignIssue(USER, issue.id, [{ id: 'u_dev', kind: 'user', name: '张开发' }]);
    moveIssue(USER, issue.id, 'in_progress', assigned.version);
    const inReview = submitForReview(USER, issue.id, {});
    const result = rejectToDev(USER, issue.id, {
      reason: '边界值 0 时会崩，期望给出提示',
      dev: { id: 'u_dev', kind: 'user', name: '张开发' },
    });
    expect(result.issue.status).toBe('in_progress');
    expect(result.bug?.issueType).toBe('bug');
    expect(result.bug?.parentIssueId).toBe(issue.id);
    expect(result.bug?.title).toBe('[Bug] 会被打回的需求');
    expect(result.bug?.assignees.map((a) => a.id)).toEqual(['u_dev']);
    expect(getIssueDetail(USER, issue.id).comments.some((c) => c.body.includes('测试打回'))).toBe(true);
    expect(inReview.status).toBe('in_review');
  });

  it('打回必须写原因', () => {
    const project = seedProject('Reject Reason');
    const issue = createIssue(USER, { projectId: project.id, title: '没原因' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    expect(() => rejectToDev(USER, issue.id, { reason: '  ' })).toThrowError(/必须写原因/);
  });

  it('审批：pending 挡住验收；通过后可验收；重复处理被拒', () => {
    const project = seedProject('Approval');
    const issue = createIssue(USER, { projectId: project.id, title: '要审批' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    const reviewed = submitForReview(USER, issue.id, {});
    const approval = requestApproval(USER, issue.id, {
      step: '上线审批',
      approvers: [{ id: 'u_boss', kind: 'user', name: '王老板' }],
      comment: '涉及线上配置',
    });
    expect(approval.status).toBe('pending');
    expect(() => acceptIssue(USER, issue.id, reviewed.version)).toThrowError(/还有 1 条审批未处理/);
    expect(listApprovals(issue.id)).toHaveLength(1);

    const decided = decideApproval(USER, approval.id, { approve: true, comment: '同意', decidedBy: 'u_boss' });
    expect(decided.status).toBe('approved');
    expect(() => decideApproval(USER, approval.id, { approve: false })).toThrowError(/已经处理过/);

    const accepted = acceptIssue(USER, issue.id, reviewed.version);
    expect(accepted.status).toBe('done');
  });

  it('审批：没指定审批人被拒', () => {
    const project = seedProject('Approval Guard');
    const issue = createIssue(USER, { projectId: project.id, title: '没审批人' });
    expect(() => requestApproval(USER, issue.id, { step: '审核', approvers: [] })).toThrowError(/至少要指定一个审批人/);
  });

  it('项目审批模板：转测试时自动挂审批单，pending 挡住验收，通过后可验收', () => {
    const project = seedProject('Workflow Template');
    const updated = updateProject(USER, project.id, {
      workflow: {
        approvalSteps: [{ name: '上线审批', approvers: [{ id: 'u_boss', kind: 'user', name: '王老板' }] }],
      },
    });
    expect(updated.workflow.nodes.map((n) => n.name)).toEqual(['上线审批']);

    const issue = createIssue(USER, { projectId: project.id, title: '走模板' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    const reviewed = submitForReview(USER, issue.id, {});
    const approvals = listApprovals(issue.id);
    expect(approvals).toHaveLength(1);
    expect(approvals[0].step).toBe('上线审批');
    expect(approvals[0].approvers[0].name).toBe('王老板');
    expect(() => acceptIssue(USER, issue.id, reviewed.version)).toThrowError(/还有 1 条审批未处理/);

    decideApproval(USER, approvals[0].id, { approve: true, decidedBy: 'u_boss' });
    expect(acceptIssue(USER, issue.id, reviewed.version).status).toBe('done');
  });

  it('表单绑定：自动挂载的审批带 formId，补填时校验必填并落库', () => {    const project = seedProject('Form Bind');
    const updated = updateProject(USER, project.id, {
      workflow: {
        forms: [
          {
            id: 'f_release',
            name: '上线单',
            fields: [
              { key: 'risk', label: '风险等级', type: 'select', options: ['低', '中', '高'], required: true },
              { key: 'amount', label: '变更量', type: 'number' },
            ],
          },
        ],
        approvalSteps: [
          { name: '上线审批', approvers: [{ id: 'u_boss', kind: 'user', name: '王老板' }], formId: 'f_release' },
        ],
      },
    });
    expect(updated.workflow.forms[0].fields.map((f) => f.key)).toEqual(['risk', 'amount']);

    const issue = createIssue(USER, { projectId: project.id, title: '带表单' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const [approval] = listApprovals(issue.id);
    expect(approval.formId).toBe('f_release');
    expect(approval.formData).toBeNull();

    expect(() => fillApprovalForm(USER, approval.id, { amount: 5 })).toThrowError(/必填表单项未填：风险等级/);
    const filled = fillApprovalForm(USER, approval.id, { risk: '中', amount: 5 });
    expect(filled.formData).toEqual({ risk: '中', amount: 5 });
    expect(filled.status).toBe('pending');
  });

  it('自动通过：命中规则直接 approved（system），字段不匹配则留 pending', () => {
    const project = seedProject('Auto Approve');
    updateProject(USER, project.id, {
      workflow: {
        forms: [
          {
            id: 'f_small',
            name: '小额变更单',
            fields: [{ key: 'amount', label: '变更量', type: 'number', required: true }],
          },
        ],
        approvalSteps: [
          {
            name: '变更审批',
            approvers: [{ id: 'u_boss', kind: 'user', name: '王老板' }],
            formId: 'f_small',
            autoApprove: { enabled: true, field: 'amount', op: 'lt', value: '100' },
          },
        ],
      },
    });
    const issue = createIssue(USER, { projectId: project.id, title: '小额免审' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    const [approval] = listApprovals(issue.id);

    const auto = fillApprovalForm(USER, approval.id, { amount: 50 });
    expect(auto.status).toBe('approved');
    expect(auto.decidedBy).toBe('system');
    expect(auto.comment).toContain('命中自动通过规则');

    // 另一条：金额超阈值 → 仍然 pending，等人批
    const issue2 = createIssue(USER, { projectId: project.id, title: '大额要批' });
    moveIssue(USER, issue2.id, 'in_progress', issue2.version);
    submitForReview(USER, issue2.id, {});
    const [approval2] = listApprovals(issue2.id);
    const pending = fillApprovalForm(USER, approval2.id, { amount: 500 });
    expect(pending.status).toBe('pending');
  });

  it('模板里没有审批人的环节被丢弃；重新转测试不会重复挂同一环节', () => {    const project = seedProject('Workflow Guard');
    const updated = updateProject(USER, project.id, {
      workflow: {
        approvalSteps: [
          { name: '空环节', approvers: [] },
          { name: '有效环节', approvers: [{ id: 'u_x', kind: 'user', name: 'X' }] },
        ],
      },
    });
    expect(updated.workflow.nodes.map((n) => n.name)).toEqual(['有效环节']);

    const issue = createIssue(USER, { projectId: project.id, title: '不重复' });
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    submitForReview(USER, issue.id, {});
    expect(listApprovals(issue.id)).toHaveLength(1);
    // 打回再转测试：同一环节已存在（未驳回），不重复挂
    rejectToDev(USER, issue.id, { reason: '再改一版', createBug: false });
    submitForReview(USER, issue.id, {});
    expect(listApprovals(issue.id)).toHaveLength(1);
  });
});
