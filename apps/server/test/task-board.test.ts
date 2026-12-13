// 任务看板（议题层）测试。
//
// 分层（与 app-create-task.test.ts 同一取向）：
//   ① 行为测试 —— 真 DB：乐观锁、五个闸门、原子取号、关系环检测；
//   ② 源码守卫 —— 接线正确性（core 注册 / server 白名单 / 权限清单 / 覆盖清单 / 路由挂载），
//      本项目历史上因"漏一道"静默失效过多次。
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { db } from '../src/db.js';
import {
  acceptIssue,
  addComment,
  addRelation,
  claimIssue,
  createIssue,
  bindIssueConversation,
  buildBoardWorkflowPrompt,
  createProject,
  ensureTaskBoardSchema,
  getProjectReadme,
  updateIssue,
  updateProject,
  getIssue,
  listIssues,
  moveIssue,
  type BoardClaimBinding,
} from '../src/services/task-board.js';

const SERVER_SRC = resolve(__dirname, '..');
const REPO = resolve(SERVER_SRC, '..', '..');
const read = (p: string) => readFileSync(resolve(REPO, p), 'utf8');

const USER = `board-test-${Date.now()}`;
const SPACE_ID = `space_${USER}`;
const CONV_A = `conv_a_${USER}`;
const CONV_B = `conv_b_${USER}`;

const binding = (conversationId: string): BoardClaimBinding => ({
  conversationId,
  agentId: 'a_default_assistant',
  workspacePath: '/tmp/board-workspace',
  spaceId: SPACE_ID,
});

let projectId = '';

beforeAll(() => {
  ensureTaskBoardSchema();
  db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run(
    USER,
    USER,
    '!test-no-login',
    0,
  );
  db.prepare('INSERT OR IGNORE INTO space (id, user_id, name, dir_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    SPACE_ID,
    USER,
    '看板测试空间',
    '/tmp/board-workspace',
    0,
    0,
  );
  for (const convId of [CONV_A, CONV_B]) {
    db.prepare(
      'INSERT OR IGNORE INTO conversation (id, user_id, title, space_id, permission_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(convId, USER, '看板测试会话', SPACE_ID, 'default', 0, 0);
  }
  projectId = createProject(USER, { name: 'YZ Board', spaceId: SPACE_ID }).id;
});

function newIssue(title: string, status: 'backlog' | 'todo' = 'todo') {
  return createIssue(USER, { projectId, title, status });
}

describe('议题基础与乐观锁', () => {
  it('编号按项目前缀原子自增，version 从 1 开始', () => {
    const a = newIssue('第一条');
    const b = newIssue('第二条');
    expect(a.identifier).toMatch(/^[A-Z0-9]{1,3}-1$/);
    expect(b.identifier).toMatch(/^[A-Z0-9]{1,3}-2$/);
    expect(a.version).toBe(1);
    expect(b.version).toBe(1);
  });

  it('写入必须带 expectedVersion', () => {
    const issue = newIssue('缺版本号');
    expect(() => moveIssue(USER, issue.id, 'in_progress', undefined)).toThrow(/BOARD_ISSUE_VERSION_REQUIRED/);
  });

  it('旧 version 写入 → 版本冲突且状态不变', () => {
    const issue = newIssue('并发冲突');
    moveIssue(USER, issue.id, 'in_progress', issue.version);
    expect(() => moveIssue(USER, issue.id, 'done', issue.version)).toThrow(/BOARD_ISSUE_VERSION_CONFLICT/);
    expect(getIssue(USER, issue.id)?.status).toBe('in_progress');
  });
});

describe('认领闸门', () => {
  it('闸门 1：待立项（backlog）不可认领', () => {
    const issue = newIssue('待立项的活', 'backlog');
    expect(() => claimIssue(USER, issue.id, issue.version, binding(CONV_A))).toThrow(/BOARD_ISSUE_NOT_CLAIMABLE/);
  });

  it('闸门 2：已被别的会话认领的不可抢占', () => {
    const issue = newIssue('抢占测试');
    claimIssue(USER, issue.id, issue.version, binding(CONV_A));
    const after = getIssue(USER, issue.id)!;
    expect(after.status).toBe('in_progress');
    expect(after.conversationId).toBe(CONV_A);
    expect(() => claimIssue(USER, issue.id, after.version, binding(CONV_B))).toThrow(/BOARD_ISSUE_CLAIMED_BY_OTHER/);
  });

  it('同一会话重复认领是幂等的', () => {
    const issue = newIssue('幂等认领');
    claimIssue(USER, issue.id, issue.version, binding(CONV_A));
    const after = getIssue(USER, issue.id)!;
    expect(claimIssue(USER, issue.id, after.version, binding(CONV_A)).id).toBe(issue.id);
  });

  it('闸门 3：前置议题未完成时不可认领', () => {
    const blocker = newIssue('前置活');
    const blocked = newIssue('被阻塞的活');
    addRelation(USER, blocker.id, blocked.id, 'blocks');
    expect(() => claimIssue(USER, blocked.id, blocked.version, binding(CONV_A))).toThrow(/BOARD_ISSUE_BLOCKED/);
    // 前置完成后即可认领
    moveIssue(USER, blocker.id, 'done', blocker.version);
    expect(claimIssue(USER, blocked.id, blocked.version, binding(CONV_A)).status).toBe('in_progress');
  });

  it('闸门 5：绑定字段缺失直接拒绝', () => {
    const issue = newIssue('绑定不全');
    expect(() =>
      claimIssue(USER, issue.id, issue.version, { conversationId: CONV_A, agentId: '', workspacePath: '', spaceId: null }),
    ).toThrow(/BOARD_ISSUE_BINDING_INCOMPLETE/);
  });
});

describe('验收闸门', () => {
  it('闸门 4：智能体不能置 done，只有用户验收能写', () => {
    const issue = newIssue('等你确认的活');
    claimIssue(USER, issue.id, issue.version, binding(CONV_A));
    const claimed = getIssue(USER, issue.id)!;
    expect(() => moveIssue(USER, issue.id, 'done', claimed.version, { kind: 'agent', conversationId: CONV_A })).toThrow(
      /BOARD_ISSUE_DONE_REQUIRES_USER/,
    );

    const moved = moveIssue(USER, issue.id, 'in_review', claimed.version, { kind: 'agent', conversationId: CONV_A });
    expect(moved.status).toBe('in_review');
    const accepted = acceptIssue(USER, issue.id, moved.version);
    expect(accepted.status).toBe('done');
  });

  it('未到「等你确认」的议题不能验收', () => {
    const issue = newIssue('还没到验收的活');
    expect(() => acceptIssue(USER, issue.id, issue.version)).toThrow(/BOARD_ISSUE_ACCEPT_REQUIRES_REVIEW/);
  });

  it('智能体不能从待立项直接开工', () => {
    const issue = newIssue('待立项不可开工', 'backlog');
    expect(() => moveIssue(USER, issue.id, 'in_progress', issue.version, { kind: 'agent', conversationId: CONV_A })).toThrow(
      /BOARD_ISSUE_NOT_CLAIMABLE/,
    );
  });
});

describe('关系与评论', () => {
  it('blocks 关系成环时拒绝', () => {
    const a = newIssue('环 A');
    const b = newIssue('环 B');
    addRelation(USER, a.id, b.id, 'blocks');
    expect(() => addRelation(USER, b.id, a.id, 'blocks')).toThrow(/BOARD_RELATION_CYCLE/);
  });

  it('一个议题只能有一个父议题', () => {
    const parentA = newIssue('父 A');
    const parentB = newIssue('父 B');
    const child = newIssue('子');
    addRelation(USER, parentA.id, child.id, 'parent');
    expect(() => addRelation(USER, parentB.id, child.id, 'parent')).toThrow(/BOARD_RELATION_PARENT_EXISTS/);
  });

  it('验证记录按结构落库', () => {
    const issue = newIssue('带验证记录');
    addComment(USER, issue.id, {
      kind: 'verification',
      body: '搜索与筛选已验',
      verification: { changes: '加了搜索框', verified: '搜 git 出 3 条', unverified: '手机宽度', risks: '无' },
    });
    const row = db
      .prepare('SELECT kind, verification_json FROM board_issue_comment WHERE issue_id = ?')
      .get(issue.id) as any;
    expect(row.kind).toBe('verification');
    expect(JSON.parse(row.verification_json).verified).toContain('3 条');
  });

  it('列表按项目过滤且不含归档', () => {
    const list = listIssues(USER, { projectId });
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((i) => i.projectId === projectId)).toBe(true);
  });
});

describe('议题字段更新与项目 readme', () => {
  it('updateIssue 改标题 / 优先级 / 标签 / 排期 / 归档，并推进 version', () => {
    const issue = newIssue('待更新的议题');
    const updated = updateIssue(
      USER,
      issue.id,
      {
        title: '改过的标题',
        description: '补了验收条件',
        priority: 'urgent',
        labels: ['mvp', 'no-auto-claim'],
        startAt: 1000,
        dueAt: 2000,
        gitBranch: 'board/x',
        worktreePath: '/tmp/wt',
        archived: true,
      },
      issue.version,
    );
    expect(updated.title).toBe('改过的标题');
    expect(updated.description).toBe('补了验收条件');
    expect(updated.priority).toBe('urgent');
    expect(updated.labels).toEqual(['mvp', 'no-auto-claim']);
    expect(updated.startAt).toBe(1000);
    expect(updated.dueAt).toBe(2000);
    expect(updated.gitBranch).toBe('board/x');
    expect(updated.worktreePath).toBe('/tmp/wt');
    expect(updated.archived).toBe(true);
    expect(updated.version).toBe(issue.version + 1);
  });

  it('updateIssue 用旧 version → 版本冲突且内容不变', () => {
    const issue = newIssue('并发更新');
    updateIssue(USER, issue.id, { title: '第一次改' }, issue.version);
    expect(() => updateIssue(USER, issue.id, { title: '第二次改' }, issue.version)).toThrow(/BOARD_ISSUE_VERSION_CONFLICT/);
    expect(getIssue(USER, issue.id)?.title).toBe('第一次改');
  });

  it('空标题被拒（不让议题变成空壳）', () => {
    const issue = newIssue('标题不能为空');
    expect(() => updateIssue(USER, issue.id, { title: '   ' }, issue.version)).toThrow(/BOARD_ISSUE_TITLE_REQUIRED/);
  });

  it('项目 readme 读写（智能体规划前要读的那份约定）', () => {
    const project = createProject(USER, { name: '带 README 的项目', readme: '初始约定' });
    expect(getProjectReadme(USER, project.id)).toBe('初始约定');
    updateProject(USER, project.id, { readme: '更新后的约定：所有议题必须写验证记录' });
    expect(getProjectReadme(USER, project.id)).toContain('验证记录');
    expect(() => getProjectReadme(USER, 'project_not_exist')).toThrow(/BOARD_PROJECT_NOT_FOUND/);
  });

  it('readme 会进议题工作流提示词（只有绑定议题的会话才注入）', () => {
    const project = createProject(USER, { name: '提示词项目', readme: '本项目禁止直接改 main 分支' });
    const issue = createIssue(USER, { projectId: project.id, title: '要被提示词覆盖的议题' });
    const convId = `conv_prompt_${Date.now()}`;
    db.prepare('INSERT INTO conversation (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
      convId,
      USER,
      '提示词测试会话',
      0,
      0,
    );
    bindIssueConversation(USER, issue.id, convId, 'a_default_assistant', '/tmp/ws', issue.version);

    const prompt = buildBoardWorkflowPrompt(USER, convId);
    expect(prompt).toBeTruthy();
    expect(prompt).toContain(issue.identifier);
    expect(prompt).toContain('禁止直接改 main 分支');
    expect(prompt).toContain('api_board_issue_claim');
    expect(buildBoardWorkflowPrompt(USER, `conv_unbound_${Date.now()}`)).toBeNull();
  });
});

describe('源码守卫：接线不能漏', () => {
  it('core 注册了 task-board 模块', () => {
    const registry = read('packages/core/src/tool/builtin/api-tools/index.ts');
    expect(registry).toContain("registerTaskBoardTools");
    expect(registry).toContain("'task-board'");
  });

  it('server 执行器白名单与 case 都在', () => {
    const executor = read('apps/server/src/mcp/api-tool-executor.ts');
    for (const name of [
      'api_board_issue_list',
      'api_board_issue_get',
      'api_board_issue_create',
      'api_board_issue_claim',
      'api_board_issue_move',
      'api_board_issue_comment',
      'api_board_project_readme_get',
    ]) {
      expect(executor).toContain(`case '${name}':`);
    }
    expect(executor).toContain("'api_board_issue_claim'");
  });

  it('只读会话拒写、读类放行', () => {
    const permission = read('apps/server/src/tool-permission.ts');
    expect(permission).toContain("'api_board_issue_claim'");
    expect(permission).toContain("'api_board_issue_move'");
    expect(permission).toContain("'api_board_issue_comment'");
    expect(permission).toContain("'api_board_issue_create'");
  });

  it('覆盖清单与路由挂载都在', () => {
    expect(read('apps/server/src/tool-coverage-manifest.ts')).toContain("'task-board'");
    const index = read('apps/server/src/index.ts');
    expect(index).toContain("import taskBoardRoutes from './routes/task-board.js'");
    expect(index).toContain("app.use('/api/task-board', taskBoardRoutes)");
  });

  it('工具面按会话条件暴露，不是全局常驻', () => {
    const manager = read('apps/server/src/llm-task-manager.ts');
    expect(manager).toContain('BOARD_ALWAYS_API_TOOLS');
    expect(manager).toContain('shouldExposeBoardTools');
    expect(manager).toContain('buildBoardWorkflowPrompt');
  });
});
