import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  executeCliAgentTask,
  restoreCliWorktreeCheckpoint,
  runWorktreeVerifyOnNode,
} from '../scripts/agent-cli-runtime.mjs';
import {
  buildProviderLaunch,
  extractAssistantTextFromEvent,
  extractUsageFromEvent,
} from '../scripts/agent-cli-providers.mjs';

const roots: string[] = [];

function makeRoot(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of roots) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp cleanup */ }
  }
});

describe('Agent CLI provider 参数与事件', () => {
  it('Codex 默认工作区可写且使用结构化 JSONL，只读时切沙箱', () => {
    const write = buildProviderLaunch('codex', { prompt: 'do it', model: 'gpt-5', cwd: 'C:/repo' });
    expect(write.args).toContain('exec');
    expect(write.args).toContain('-C');
    expect(write.args).toContain('C:/repo');
    expect(write.args).toContain('workspace-write');
    expect(write.args).toContain('--json');
    expect(write.args).toContain('gpt-5');

    const read = buildProviderLaunch('codex', { prompt: 'inspect', permissionMode: 'read-only' });
    expect(read.args).toContain('read-only');
  });

  it('支持 custom runtime 的 fixed args 前置，不拼接 shell 字符串', () => {
    const launch = buildProviderLaunch('claude', {
      prompt: 'hello',
      fixedArgs: ['wrapper.mjs', '--compat'],
    });
    expect(launch.args.slice(0, 2)).toEqual(['wrapper.mjs', '--compat']);
    expect(launch.args).toContain('-p');
    expect(launch.args).toContain('stream-json');
  });

  it('从常见事件结构中提取 usage 与最终文本；无数据不伪造零值', () => {
    expect(extractUsageFromEvent({ message: { usage: { input_tokens: 10, output_tokens: 3 } } }))
      .toMatchObject({ inputTokens: 10, outputTokens: 3 });
    expect(extractUsageFromEvent({ type: 'message', text: 'ok' })).toBeNull();
    expect(extractAssistantTextFromEvent({ message: { content: [{ type: 'text', text: '完成' }] } }))
      .toBe('完成');
  });
});

describe('Runtime Node · agent_run 隔离执行', () => {
  it('在独立 worktree 中运行 CLI，回传 diff、文件和用量', async () => {
    const root = makeRoot('yz-agent-runtime-');
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'README.md'), '# test\n', 'utf8');
    fs.writeFileSync(path.join(repo, '.gitignore'), '.env.local\n', 'utf8');
    fs.writeFileSync(path.join(repo, '.env.local'), 'SECRET=runtime-local\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, '.yan-zhi.worktree.json'),
      JSON.stringify({
        version: 1,
        copy: ['.env.local'],
        setup: [[process.execPath, '-e', "require('fs').writeFileSync('setup-ready.txt','ok')"]],
        verify: [[process.execPath, '-e', "require('fs').writeFileSync('node-verified.txt','ok')"]],
      }),
      'utf8',
    );
    execFileSync('git', ['add', 'README.md', '.gitignore', '.yan-zhi.worktree.json'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init'], {
      cwd: repo,
      stdio: 'ignore',
    });
    const script = path.join(root, 'fake-provider.cjs');
    fs.writeFileSync(
      script,
      [
        "const fs = require('fs');",
        "const path = require('path');",
        "let n = 0;",
        "try { n = Number(fs.readFileSync(path.join(__dirname, 'counter.txt'), 'utf8')) || 0; } catch {}",
        "n += 1;",
        "fs.writeFileSync(path.join(__dirname, 'counter.txt'), String(n), 'utf8');",
        "console.log(JSON.stringify({ result: '已完成真实文件修改', usage: { input_tokens: 21, output_tokens: 7 } }));",
        "fs.writeFileSync('changed.txt', `hello from fake cli ${n}\\n`, 'utf8');",
        "fs.writeFileSync('port.txt', String(process.env.YZ_WORKSPACE_PORT || ''), 'utf8');",
      ].join('\n'),
      'utf8',
    );
    const events: Array<{ kind: string; payload: any }> = [];
    const result = await executeCliAgentTask({
      id: 'runtime-task-test',
      payload: {
        agentRunId: 'run-test-1',
        provider: 'codex',
        commandName: process.execPath,
        fixedArgs: [script],
        permissionMode: 'workspace-write',
        title: '验证 CLI 隔离执行',
        instruction: '创建 changed.txt 并返回结果',
        acceptance: ['changed.txt 存在'],
        repoRoot: repo,
        workcellId: 'wc_runtime_reuse',
        runSetup: true,
        env: { YZ_WORKSPACE_PORT: '32123' },
      },
    }, {
      root: path.join(root, 'runtime-root'),
      emit: (kind: string, payload: any) => events.push({ kind, payload }),
    });

    expect(result.state).toBe('completed');
    expect(result.exitCode).toBe(0);
    expect(result.result.summary).toBe('已完成真实文件修改');
    expect(result.result.usage).toMatchObject({ inputTokens: 21, outputTokens: 7 });
    expect(result.result.worktree.changedFiles).toContain('changed.txt');
    expect(result.result.worktree.branch).toMatch(/^yz\/job-wc_runtime_reuse/);
    expect(result.result.worktree.checkpoint.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(result.result.worktree.reused).toBe(false);
    expect(fs.readFileSync(path.join(result.result.worktree.workdir, '.env.local'), 'utf8'))
      .toBe('SECRET=runtime-local\n');
    expect(fs.readFileSync(path.join(result.result.worktree.workdir, 'setup-ready.txt'), 'utf8')).toBe('ok');
    expect(fs.readFileSync(path.join(result.result.worktree.workdir, 'port.txt'), 'utf8')).toBe('32123');
    const verified = await runWorktreeVerifyOnNode({
      workdir: result.result.worktree.workdir,
      root: path.join(root, 'runtime-root'),
      env: { YZ_WORKSPACE_PORT: '32123' },
    });
    expect(verified).toMatchObject({ ran: 1, passed: 1, failed: 0 });
    expect(fs.readFileSync(path.join(result.result.worktree.workdir, 'node-verified.txt'), 'utf8')).toBe('ok');
    expect(fs.existsSync(result.result.worktree.workdir)).toBe(true);
    expect(events.some((event) => event.kind === 'run.started')).toBe(true);
    expect(events.some((event) => event.kind === 'usage.updated')).toBe(true);
    expect(events.some((event) => event.kind === 'run.completed')).toBe(true);

    const second = await executeCliAgentTask({
      id: 'runtime-task-test-2',
      payload: {
        agentRunId: 'run-test-2',
        workcellId: 'wc_runtime_reuse',
        attempt: 2,
        provider: 'codex',
        commandName: process.execPath,
        fixedArgs: [script],
        permissionMode: 'workspace-write',
        title: '继续修改同一工作区',
        instruction: '更新 changed.txt',
        acceptance: [],
        repoRoot: repo,
      },
    }, {
      root: path.join(root, 'runtime-root'),
      emit: () => {},
    });
    expect(second.state).toBe('completed');
    expect(second.result.worktree.workdir).toBe(result.result.worktree.workdir);
    expect(second.result.worktree.branch).toBe(result.result.worktree.branch);
    expect(second.result.worktree.checkpoint.commitSha).not.toBe(result.result.worktree.checkpoint.commitSha);
    expect(fs.readFileSync(path.join(second.result.worktree.workdir, 'changed.txt'), 'utf8'))
      .toContain('hello from fake cli 2');

    const restored = await restoreCliWorktreeCheckpoint({
      workdir: second.result.worktree.workdir,
      root: path.join(root, 'runtime-root'),
      commitSha: result.result.worktree.checkpoint.commitSha,
    });
    expect(restored.restored).toBe(true);
    expect(fs.existsSync(path.join(second.result.worktree.workdir, 'changed.txt'))).toBe(false);
    expect(fs.readFileSync(path.join(second.result.worktree.workdir, 'setup-ready.txt'), 'utf8')).toBe('ok');
  });
});
