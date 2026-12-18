import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { db } from '../src/db.js';
import {
  cancelAgentJob,
  ensureAgentJobSchema,
  setAgentRuntimeBinding,
} from '../src/services/agent-jobs.js';
import { createRuntimeNode } from '../src/enterprise/runtime.js';
import {
  allocateWorkcellRuntimeEnv,
  cleanupWorkcell,
  createWorkcellCheckpoint,
  materializeWorkcell,
  reserveWorkcell,
  runWorkcellVerification,
  runWorktreeSetup,
  startWorkcellService,
  stopWorkcellService,
  updateWorkcellStatus,
} from '../src/services/workcell-manager.js';
import {
  acceptAndMergeAgentWorkcell,
  createAgentWorkcellReviewComment,
  getAgentWorkcellDetail,
  getAgentWorkcellDiff,
  listAgentWorkcells,
  previewAgentWorkcellCleanup,
  resolveAgentWorkcellReviewComment,
  runAgentWorkcellCleanup,
  sendAgentWorkcellReviewBatch,
} from '../src/services/agent-workcells.js';

const USER = 'u_agent_workcells';
const OTHER = 'u_agent_workcells_other';
const JOB = 'job_agent_workcells';
const CELL = 'wc_agent_workcells';
const CONFIG_CELL = 'wc_agent_workcells_config';
const REVIEW_CELL = 'wc_agent_workcells_review';
const MERGE_CELL = 'wc_agent_workcells_merge';
const REVIEW_JOB = 'job_agent_workcells_review';
const MERGE_JOB = 'job_agent_workcells_merge';

let repo = '';

beforeAll(async () => {
  ensureAgentJobSchema();
  const now = Date.now();
  for (const [id, name] of [[USER, 'workcells_user'], [OTHER, 'workcells_other']]) {
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
    ).run(id, name, '!test-no-login', now);
  }
  repo = mkdtempSync(join(tmpdir(), 'yz-agent-workcells-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'test'], { cwd: repo });
  writeFileSync(join(repo, 'README.md'), '# test\n');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repo });

  db.prepare(
    `INSERT OR REPLACE INTO agent_job
      (id, user_id, title, instruction, acceptance_json, assignee_kind, assignee_id,
       status, workcell_id, pending_inputs_json, input_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, '[]', 'agent', 'a_placeholder', 'running', ?, '[]', '{}', ?, ?, ?)`,
  ).run(JOB, USER, '工作区接口测试', '验证工作区列表与检查点', CELL, USER, now, now);
});

afterAll(async () => {
  for (const id of [CELL, CONFIG_CELL, REVIEW_CELL, MERGE_CELL]) {
    try { await cleanupWorkcell(id, { force: true }); } catch { /* best effort */ }
  }
  try { rmSync(repo, { recursive: true, force: true }); } catch { /* best effort */ }
});

describe('任务工作区 · 开发模式列表接口', () => {
  it('只向所属用户列出工作区，并按仓库目录聚合', async () => {
    const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    reserveWorkcell({
      id: CELL,
      repoRoot: repo,
      userId: USER,
      taskId: JOB,
      agentJobId: JOB,
      branch: 'yz/job-agent-workcells',
      baseRevision: base,
      worktreePath: join(repo, '..', 'yz-agent-workcells-ready'),
    });
    await materializeWorkcell(CELL);

    const mine = listAgentWorkcells(USER, { dir: repo });
    expect(mine.repoRoot).toBe(repo);
    expect(mine.workcells).toContainEqual(expect.objectContaining({
      id: CELL,
      agentJobId: JOB,
      title: '工作区接口测试',
      status: 'ready',
    }));
    expect(listAgentWorkcells(OTHER, { dir: repo }).workcells).toHaveLength(0);

    writeFileSync(join(repo, 'untracked.txt'), 'local change\n');
    // 主仓库的改动不会自动进入 task worktree；检查点测试在独立工作区内创建文件。
    const cellRow = db.prepare('SELECT worktree_path FROM code_workcell WHERE id = ?').get(CELL) as any;
    writeFileSync(join(cellRow.worktree_path, 'inside.txt'), 'inside change\n');
    const checkpoint = await createWorkcellCheckpoint(CELL, { reason: 'manual', userId: USER });
    expect(checkpoint.commit_sha).toMatch(/^[0-9a-f]{40}$/);

    const detail = getAgentWorkcellDetail(USER, CELL);
    expect(detail.workcell.id).toBe(CELL);
    expect(detail.checkpoints).toContainEqual(expect.objectContaining({ id: checkpoint.id }));
  });

  it('按仓库配置带入忽略文件，并只在显式调用时运行 argv setup', async () => {
    writeFileSync(join(repo, '.gitignore'), '.env.local\ncache/\n');
    writeFileSync(join(repo, '.env.local'), 'SECRET=local-only\n');
    mkdirSync(join(repo, 'cache'));
    writeFileSync(join(repo, 'cache', 'seed.txt'), 'cache\n');
    writeFileSync(
      join(repo, '.yan-zhi.worktree.json'),
      JSON.stringify({
        version: 1,
        copy: ['.env.local'],
        share: ['cache'],
        setup: [[process.execPath, '-e', "require('fs').writeFileSync('setup.txt','ok')"]],
        verify: [[process.execPath, '-e', "require('fs').writeFileSync('verified.txt','ok')"]],
        services: [
          {
            name: 'web',
            portEnv: 'PORT',
            command: [
              process.execPath,
              '-e',
              "const http=require('http');http.createServer((q,s)=>s.end('ok')).listen(Number(process.env.PORT),'127.0.0.1')",
            ],
          },
          {
            name: 'api',
            command: [process.execPath, '-e', "setInterval(()=>{},1000)"],
          },
        ],
      }),
      'utf8',
    );
    execFileSync('git', ['add', '.gitignore', '.yan-zhi.worktree.json'], { cwd: repo });
    execFileSync('git', ['commit', '-m', 'add worktree config'], { cwd: repo });

    const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    reserveWorkcell({
      id: CONFIG_CELL,
      repoRoot: repo,
      userId: USER,
      taskId: JOB,
      agentJobId: JOB,
      branch: 'yz/job-agent-workcells-config',
      baseRevision: base,
      worktreePath: join(repo, '..', `yz-agent-workcells-config-${process.pid}`),
    });
    const materialized = await materializeWorkcell(CONFIG_CELL);
    expect(materialized.status).toBe('ready');
    expect(fsText(join(materialized.worktree_path, '.env.local'))).toBe('SECRET=local-only\n');
    expect(lstatSync(join(materialized.worktree_path, 'cache')).isSymbolicLink()).toBe(true);
    await expect(runWorktreeSetup(CONFIG_CELL)).resolves.toEqual({ ran: 1 });
    await expect(runWorktreeSetup(CONFIG_CELL)).resolves.toEqual({ ran: 0 });
    const runtimeEnv = allocateWorkcellRuntimeEnv(CONFIG_CELL);
    expect(runtimeEnv.ports.web).toBeGreaterThanOrEqual(32000);
    expect(runtimeEnv.ports.api).toBeGreaterThan(runtimeEnv.ports.web);
    expect(runtimeEnv.env.PORT).toBe(String(runtimeEnv.ports.web));
    expect(runtimeEnv.env.YZ_WORKSPACE_PORT_API).toBe(String(runtimeEnv.ports.api));
    expect(runtimeEnv.env.YZ_WORKSPACE_DATA_SCOPE).toBe(CONFIG_CELL);
    const verified = await runWorkcellVerification(CONFIG_CELL, USER);
    expect(verified).toMatchObject({ ran: 1, passed: 1, failed: 0 });
    expect(fsText(join(materialized.worktree_path, 'verified.txt'))).toBe('ok');
    expect(db.prepare(
      "SELECT COUNT(*) AS n FROM task_evidence WHERE workcell_id = ? AND kind = 'verify' AND status = 'passed'",
    ).get(CONFIG_CELL) as any).toMatchObject({ n: 1 });
    const started = await startWorkcellService(CONFIG_CELL, 'web');
    expect(started.status).toBe('running');
    const response = await fetch(`http://127.0.0.1:${started.port}/`);
    expect(await response.text()).toBe('ok');
    await expect(stopWorkcellService(CONFIG_CELL, 'web')).resolves.toEqual({ stopped: true });
    expect(fsText(join(materialized.worktree_path, 'setup.txt'))).toBe('ok');
    const evidence = db.prepare(
      "SELECT status FROM task_evidence WHERE workcell_id = ? AND kind = 'setup'",
    ).get(CONFIG_CELL) as any;
    expect(evidence.status).toBe('passed');

    try { rmdirSync(join(materialized.worktree_path, 'cache')); } catch { /* windows junction */ }
  });

  it('行级批注可解决、批量回传，并复用同一工作区创建下一轮执行', async () => {
    const now = Date.now();
    const agentId = 'a_agent_workcells_review';
    db.prepare(
      `INSERT OR IGNORE INTO agent
        (id, user_id, name, description, system_prompt, type, builtin_tool_ids, sub_agent_ids,
         skill_ids, is_default, is_public, is_builtin, created_at, updated_at)
       VALUES (?, ?, '审查修订 Agent', '', '', 'harness', '[]', '[]', '[]', 0, 1, 0, ?, ?)`,
    ).run(agentId, USER, now, now);
    const node = createRuntimeNode(USER, { name: '工作区批注节点', capabilities: ['agent_cli:codex'] });
    setAgentRuntimeBinding(USER, agentId, {
      executorKind: 'cli',
      runtimeNodeId: node.node.id,
      provider: 'codex',
    });
    const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    db.prepare(
      `INSERT OR REPLACE INTO agent_job
        (id, user_id, title, instruction, acceptance_json, assignee_kind, assignee_id,
         status, workcell_id, pending_inputs_json, input_json, created_by, created_at, updated_at)
       VALUES (?, ?, '批注修订', '按审查批注继续修改', '[]', 'agent', ?, 'awaiting_review', ?, '[]', ?, ?, ?, ?)`,
    ).run(REVIEW_JOB, USER, agentId, REVIEW_CELL, JSON.stringify({ runtimeNodeId: node.node.id, provider: 'codex' }), USER, now, now);
    reserveWorkcell({
      id: REVIEW_CELL,
      repoRoot: repo,
      userId: USER,
      taskId: REVIEW_JOB,
      agentJobId: REVIEW_JOB,
      branch: 'yz/job-agent-workcells-review',
      baseRevision: base,
      executorAgentId: agentId,
      runtimeNodeId: node.node.id,
      executionScope: 'remote',
    });

    const first = createAgentWorkcellReviewComment(USER, REVIEW_CELL, {
      filePath: 'README.md', side: 'new', startLine: 1, endLine: 1, body: '这里需要补充使用说明',
    });
    const second = createAgentWorkcellReviewComment(USER, REVIEW_CELL, {
      filePath: 'README.md', side: 'new', startLine: 1, endLine: 2, body: '同时补安装步骤',
    });
    resolveAgentWorkcellReviewComment(USER, REVIEW_CELL, first.id, true);
    const sent = sendAgentWorkcellReviewBatch(USER, REVIEW_CELL, { extraInstruction: '保持原结构简洁' });
    expect(sent.run.workcell_id).toBe(REVIEW_CELL);
    expect(sent.job.status).toBe('queued');
    expect(sent.batch.commentIds).toEqual([second.id]);
    expect(sent.comments.find((item: any) => item.id === second.id)?.batchId).toBe(sent.batch.id);
    expect(sent.comments.find((item: any) => item.id === first.id)?.status).toBe('resolved');
    const detail = getAgentWorkcellDetail(USER, REVIEW_CELL);
    expect(detail.comments).toHaveLength(2);
    expect(detail.batches).toHaveLength(1);
    cancelAgentJob(USER, REVIEW_JOB);
  });

  it('人工确认后先把任务改动提交到分支，再 ff-only 合入主仓库', async () => {
    const now = Date.now();
    db.prepare(
      `INSERT OR REPLACE INTO agent_job
        (id, user_id, title, instruction, acceptance_json, assignee_kind, assignee_id,
         status, workcell_id, pending_inputs_json, input_json, created_by, created_at, updated_at)
       VALUES (?, ?, '合入测试', '修改 README', '[]', 'agent', 'a_merge', 'awaiting_review', ?, '[]', '{}', ?, ?, ?)`,
    ).run(MERGE_JOB, USER, MERGE_CELL, USER, now, now);
    const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    const materialized = reserveWorkcell({
      id: MERGE_CELL,
      repoRoot: repo,
      userId: USER,
      taskId: MERGE_JOB,
      agentJobId: MERGE_JOB,
      branch: 'yz/job-agent-workcells-merge',
      baseRevision: base,
      worktreePath: join(repo, '..', `yz-agent-workcells-merge-${process.pid}`),
    });
    await materializeWorkcell(MERGE_CELL);
    writeFileSync(join(materialized.worktree_path, 'README.md'), '# merged from workcell\n');
    updateWorkcellStatus(MERGE_CELL, 'running');
    updateWorkcellStatus(MERGE_CELL, 'verifying');
    updateWorkcellStatus(MERGE_CELL, 'review_pending');

    const result = await acceptAndMergeAgentWorkcell(USER, MERGE_CELL);
    expect(result.merged).toBe(true);
    expect(result.job.status).toBe('completed');
    expect(fsText(join(repo, 'README.md')).replace(/\r\n/g, '\n')).toBe('# merged from workcell\n');
    const row = db.prepare('SELECT status FROM code_workcell WHERE id = ?').get(MERGE_CELL) as any;
    expect(row.status).toBe('merged');

    db.prepare('UPDATE code_workcell SET updated_at = ? WHERE id = ?')
      .run(Date.now() - 20 * 24 * 60 * 60 * 1000, MERGE_CELL);
    const preview = previewAgentWorkcellCleanup(USER, { olderThanDays: 14 });
    expect(preview.candidates).toContainEqual(expect.objectContaining({
      id: MERGE_CELL,
      keepBranch: false,
    }));
    const cleaned = await runAgentWorkcellCleanup(USER, { olderThanDays: 14 });
    expect(cleaned.removed).toBeGreaterThanOrEqual(1);
  });

  it('远程任务在人工确认后把完整补丁应用到本地仓库并提交', async () => {
    const localRepo = mkdtempSync(join(tmpdir(), 'yz-remote-merge-'));
    const cellId = 'wc_remote_merge_test';
    const jobId = 'job_remote_merge_test';
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: localRepo });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: localRepo });
      execFileSync('git', ['config', 'user.name', 'test'], { cwd: localRepo });
      writeFileSync(join(localRepo, 'README.md'), '# remote\n');
      execFileSync('git', ['add', '.'], { cwd: localRepo });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: localRepo });
      const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: localRepo, encoding: 'utf8' }).trim();
      const now = Date.now();
      db.prepare(
        `INSERT OR REPLACE INTO agent_job
          (id, user_id, title, instruction, acceptance_json, assignee_kind, assignee_id,
           status, workcell_id, pending_inputs_json, input_json, created_by, created_at, updated_at)
         VALUES (?, ?, '远程合入', '应用远程补丁', '[]', 'agent', 'a_remote', 'awaiting_review', ?, '[]', '{}', ?, ?, ?)`,
      ).run(jobId, USER, cellId, USER, now, now);
      const diff = [
        'diff --git a/remote.txt b/remote.txt',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/remote.txt',
        '@@ -0,0 +1 @@',
        '+from remote node',
        '',
      ].join('\n');
      db.prepare(
        `INSERT OR REPLACE INTO code_workcell
          (id, user_id, task_id, agent_job_id, repo_root, worktree_path, branch, base_revision,
           status, runtime_node_id, execution_scope, diff_summary_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '', 'yz/remote', ?, 'review_pending', 'remote-node', 'remote', ?, ?, ?)`,
      ).run(cellId, USER, jobId, jobId, localRepo, base, JSON.stringify({
        diff,
        changedFiles: ['remote.txt'],
        diffTruncated: false,
      }), now, now);

      const merged = await acceptAndMergeAgentWorkcell(USER, cellId);
      expect(merged.merged).toBe(true);
      expect(fsText(join(localRepo, 'remote.txt'))).toMatch(/from remote node/);
      expect(execFileSync('git', ['log', '-1', '--pretty=%s'], { cwd: localRepo, encoding: 'utf8' }).trim())
        .toContain('YanZhi remote workcell');
    } finally {
      rmSync(localRepo, { recursive: true, force: true });
    }
  });
});

function fsText(path: string): string {
  return readFileSync(path, 'utf8');
}
