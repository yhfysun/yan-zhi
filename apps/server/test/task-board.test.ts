import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  BoardError,
  acceptIssue,
  addComment,
  addRelation,
  autoClaimCandidates,
  createIssue,
  createProject,
  deleteProject,
  exportProject,
  getIssueDetail,
  importProject,
  listIssues,
  moveIssue,
  patchIssue,
  runTaskBoardAutoClaimTick,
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
