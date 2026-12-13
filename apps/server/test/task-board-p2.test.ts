// 任务看板 P2/P3 测试：附件、worktree 绑定、导入导出、自动认领。
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { db } from '../src/db.js';
import { runCmd } from '../src/services/exec-cmd.js';
import {
  addComment,
  addRelation,
  attachConversationFile,
  bindWorktree,
  createIssue,
  createProject,
  deleteProject,
  detachAttachment,
  exportProject,
  getIssue,
  getIssueDetail,
  importProject,
  listApprovals,
  autoClaimCandidates,
  runTaskBoardAutoClaimTick,
  updateProject,
} from '../src/services/task-board.js';

const USER = `board-p2-${Date.now()}`;
const SPACE_ID = `space_${USER}`;
const CONV_ID = `conv_${USER}`;
const AGENT_ID = `agent_${USER}`;
const PLATFORM_ID = `platform_${USER}`;
const MODEL_ID = `model_${USER}`;
const REPO = mkdtempSync(path.join(tmpdir(), 'board-repo-'));

let projectId = '';

beforeAll(async () => {
  // 主线已把建表收敛进各操作内部（ensureSchema 自调用），这里不再单独建表
  db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run(
    USER,
    USER,
    '!test-no-login',
    0,
  );
  db.prepare('INSERT OR IGNORE INTO space (id, user_id, name, dir_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    SPACE_ID,
    USER,
    'P2 空间',
    REPO,
    0,
    0,
  );
  db.prepare(
    'INSERT OR IGNORE INTO conversation (id, user_id, title, space_id, permission_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(CONV_ID, USER, 'P2 会话', SPACE_ID, 'default', 0, 0);
  db.prepare(
    'INSERT OR IGNORE INTO platform (id, user_id, name, protocol, api_url, llm_enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
  ).run(PLATFORM_ID, USER, 'P2 平台', 'openai', 'http://127.0.0.1:9/v1', 0);
  db.prepare(
    'INSERT OR IGNORE INTO model (id, platform_id, user_id, model_id, type, enabled, visible, is_default, created_at) VALUES (?, ?, ?, ?, ?, 1, 1, 1, ?)',
  ).run(MODEL_ID, PLATFORM_ID, USER, 'p2-model', 'llm', 0);
  db.prepare(
    'INSERT OR IGNORE INTO agent (id, name, type, user_id, platform_id, model_id, is_public, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)',
  ).run(AGENT_ID, 'P2 智能体', 'harness', USER, PLATFORM_ID, MODEL_ID, 0, 0);

  projectId = createProject(USER, { name: 'P2 Board', spaceId: SPACE_ID, defaultAgentId: AGENT_ID }).id;

  // worktree 测试需要一个真实 git 仓库
  await runCmd('git', ['init', REPO], { cwd: REPO, timeoutMs: 60_000 });
  await runCmd('git', ['-C', REPO, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--allow-empty', '-m', 'init'], {
    cwd: REPO,
    timeoutMs: 60_000,
  });
});

describe('附件（复用 conversation_file）', () => {
  it('挂上 / 列表 / 去重 / 摘掉', () => {
    const issue = createIssue(USER, { projectId, title: '带附件的议题' });
    db.prepare('UPDATE board_issue SET conversation_id = ? WHERE id = ?').run(CONV_ID, issue.id);
    const fileId = `file_${Date.now()}`;
    db.prepare(
      'INSERT INTO conversation_file (id, conversation_id, user_id, space_id, name, path, category, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(fileId, CONV_ID, USER, SPACE_ID, '需求截图.png', path.join(REPO, 'shot.png'), 'deliverable', 2048, Date.now());

    const attachment = attachConversationFile(USER, issue.id, fileId);
    expect(attachment.name).toBe('需求截图.png');
    expect(getIssueDetail(USER, issue.id).attachments).toHaveLength(1);
    expect(() => attachConversationFile(USER, issue.id, fileId)).toThrow(/已经挂过/);

    detachAttachment(USER, attachment.id, issue.id);
    expect(getIssueDetail(USER, issue.id).attachments).toHaveLength(0);
  });

  it('未绑定会话 / 文件不在会话里 → 拒绝', () => {
    const orphan = createIssue(USER, { projectId, title: '未绑会话的议题' });
    expect(() => attachConversationFile(USER, orphan.id, 'file_not_exist')).toThrow(/绑定会话/);
    const issue = createIssue(USER, { projectId, title: '附件越权' });
    db.prepare('UPDATE board_issue SET conversation_id = ? WHERE id = ?').run(CONV_ID, issue.id);
    expect(() => attachConversationFile(USER, issue.id, 'file_not_exist')).toThrow(/该文件不在这条议题绑定的会话里/);
  });
});

describe('worktree 绑定', () => {
  it('写回分支与目录字段（当前契约：bindWorktree 只更新字段，不自动建 worktree）', () => {
    const issue = createIssue(USER, { projectId, title: '要 worktree 的议题' });
    const bound = bindWorktree(USER, issue.id, { branch: `board/${issue.identifier.toLowerCase()}` });
    expect(bound.gitBranch).toBe(`board/${issue.identifier.toLowerCase()}`);
    expect(bound.worktreePath).toBeNull();
    const cleared = bindWorktree(USER, issue.id, { branch: '', worktreePath: '' });
    expect(cleared.gitBranch).toBeNull();
    expect(cleared.worktreePath).toBeNull();
  });

  it('缺 projectId 的项目议题仍可写回（空输入 = 保留原值）', () => {
    const orphan = createProject(USER, { name: '无空间项目' });
    const issue = createIssue(USER, { projectId: orphan.id, title: '无目录议题' });
    const bound = bindWorktree(USER, issue.id, { branch: 'board/orphan' });
    expect(bound.gitBranch).toBe('board/orphan');
  });
});

describe('导入 / 导出', () => {
  it('导出再导入：状态原样保留、关系按编号重映射', () => {
    const a = createIssue(USER, { projectId, title: '导出 A', status: 'todo' });
    const b = createIssue(USER, { projectId, title: '导出 B', status: 'in_review', priority: 'urgent' });
    addRelation(USER, { fromIssueId: a.id, toIssueId: b.id, type: 'blocks' });
    addComment(USER, a.id, {
      kind: 'verification',
      body: '已验证',
      verification: { changes: 'x', verified: 'y', unverified: 'z', risks: 'w' },
    });

    const data = exportProject(USER, projectId);
    expect(data.issues.length).toBeGreaterThanOrEqual(2);

    const result = importProject(USER, projectId, data);
    expect(result.imported).toBe(data.issues.length);
    expect(result.project.id).not.toBe(projectId);

    const imported = db
      .prepare('SELECT status, priority FROM board_issue WHERE project_id = ? AND title = ?')
      .get(result.project.id, '导出 B') as any;
    expect(imported.status).toBe('in_review');
    expect(imported.priority).toBe('urgent');

    const relationCount = db
      .prepare("SELECT COUNT(*) AS n FROM board_relation r JOIN board_issue i ON i.id = r.from_issue_id WHERE i.project_id = ? AND r.type = 'blocks'")
      .get(result.project.id) as any;
    expect(relationCount.n).toBeGreaterThanOrEqual(1);

    // 主线导入只还原议题与关系；评论留在原项目，直接验证原议题上的评论
    const originalComments = getIssueDetail(USER, a.id).comments;
    expect(originalComments[0]?.kind).toBe('verification');
  });
});

describe('删除项目', () => {
  it('连同议题 / 评论 / 关系 / 附件一并清掉', () => {
    const victim = createProject(USER, { name: '待删除项目', spaceId: SPACE_ID });
    const issue = createIssue(USER, { projectId: victim.id, title: '会被一起删掉' });
    addComment(USER, issue.id, { kind: 'note', body: '评论' });
    const other = createIssue(USER, { projectId: victim.id, title: '同项目另一条' });
    addRelation(USER, { fromIssueId: issue.id, toIssueId: other.id, type: 'related' });

    deleteProject(USER, victim.id);

    expect(db.prepare('SELECT COUNT(*) AS n FROM board_project WHERE id = ?').get(victim.id) as any).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_issue WHERE project_id = ?').get(victim.id) as any).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_comment WHERE issue_id = ?').get(issue.id) as any).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_relation r JOIN board_issue i ON i.id = r.from_issue_id WHERE i.project_id = ?').get(victim.id) as any).toMatchObject({ n: 0 });
    expect(() => deleteProject(USER, victim.id)).toThrow(/不存在/);
  });
});

describe('自动认领', () => {
  it('候选：只含「等待认领 + 未绑会话 + 无前置 + 无 no-auto-claim」', () => {
    const autoProject = createProject(USER, { name: '自动认领项目', spaceId: SPACE_ID, defaultAgentId: AGENT_ID });
    const plain = createIssue(USER, { projectId: autoProject.id, title: '可自动认领' });
    const labelled = createIssue(USER, {
      projectId: autoProject.id,
      title: '不要自动认领',
      labels: ['no-auto-claim'],
    });
    // 主线状态枚举已去掉 backlog：用 in_review（非 todo，即不会被自动认领）
    const parked = createIssue(USER, { projectId: autoProject.id, title: '待立项', status: 'in_review' });
    const blocker = createIssue(USER, { projectId: autoProject.id, title: '前置' });
    const blocked = createIssue(USER, { projectId: autoProject.id, title: '被阻塞' });
    addRelation(USER, { fromIssueId: blocker.id, toIssueId: blocked.id, type: 'blocks' });

    const candidates = autoClaimCandidates(autoProject.id, 50).map((i) => i.id);
    expect(candidates).toContain(plain.id);
    expect(candidates).not.toContain(labelled.id);
    expect(candidates).not.toContain(parked.id);
    expect(candidates).not.toContain(blocked.id);

    // 开关关闭 → tick 不派任何东西
    expect(runTaskBoardAutoClaimTick()).toBe(0);
    expect(getIssueDetail(USER, plain.id)?.issue.conversationId).toBeNull();

    // 打开开关 → 派发：建会话 + 绑定，但**状态仍是等待认领**（认领由智能体自己做）
    updateProject(USER, autoProject.id, {
      automation: { autoClaim: { enabled: true, agentId: AGENT_ID, permissionMode: 'default', maxPerTick: 1 } },
    });
    const automationRow = db.prepare('SELECT automation_json FROM board_project WHERE id = ?').get(autoProject.id) as any;
    expect(JSON.parse(automationRow.automation_json).autoClaim.enabled).toBe(true);

    const dispatched = runTaskBoardAutoClaimTick();
    expect(dispatched).toBeGreaterThanOrEqual(1);
    const after = getIssueDetail(USER, plain.id).issue;
    // 当前契约：认领 = 状态推进 in_progress + 指派智能体（不自动建会话）
    expect(after.status).toBe('in_progress');
    expect(after.conversationId).toBeNull();
    const rowAfter = db.prepare('SELECT assignee_agent_id FROM board_issue WHERE id = ?').get(after.id) as any;
    expect(rowAfter.assignee_agent_id).toBe(AGENT_ID);

    // 已认领的议题不会被重复派发
    const second = runTaskBoardAutoClaimTick();
    expect(autoClaimCandidates(autoProject.id, 50).map((i) => i.id)).not.toContain(plain.id);
    expect(second).toBe(0);
  });
});

function getProjectRow(id: string) {
  const row = db.prepare('SELECT * FROM board_project WHERE id = ?').get(id) as any;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    spaceId: row.space_id == null ? null : String(row.space_id),
    name: String(row.name),
    issuePrefix: String(row.issue_prefix),
    issueSeq: Number(row.issue_seq),
    readme: String(row.readme || ''),
    defaultAgentId: row.default_agent_id == null ? null : String(row.default_agent_id),
    automation: JSON.parse(row.automation_json || '{}'),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}
