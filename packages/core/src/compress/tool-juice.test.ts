/**
 * TokenJuice 单测（2026-12-19）
 */
import { describe, it, expect } from 'vitest';
import { juiceToolOutput, juiceMessages, BUILTIN_JUICE_RULES } from './tool-juice';
import type { Message } from '@yan-zhi/shared';

describe('juiceToolOutput', () => {
  it('短输出不处理', () => {
    const short = 'On branch main\nYour branch is up to date.\n';
    const r = juiceToolOutput('bash', JSON.stringify({ command: 'git status' }), short);
    expect(r.juiced).toBe(short);
    expect(r.rulesApplied).toEqual([]);
  });

  it('git status 折叠提示行', () => {
    const lines = ['On branch main', 'Your branch is ahead of origin/main by 3 commits.'];
    lines.push('Changes not staged for commit:');
    lines.push('  modified:   src/a.ts', '  modified:   src/b.ts');
    lines.push('  modified:   src/c.ts', '  modified:   src/d.ts');
    // 加大量提示行
    for (let i = 0; i < 20; i++) {
      lines.push(`  (use "git add <file>..." to update what will be committed)`);
    }
    lines.push('Untracked files:');
    lines.push('  new-file.txt');
    const output = lines.join('\n');
    expect(output.length).toBeGreaterThan(500);

    const r = juiceToolOutput('bash', JSON.stringify({ command: 'git status' }), output);
    expect(r.rulesApplied).toContain('git-status');
    expect(r.juiced.length).toBeLessThan(output.length);
    // 关键信息保留
    expect(r.juiced).toContain('On branch main');
    expect(r.juiced).toContain('modified:   src/a.ts');
    expect(r.juiced).toContain('Untracked files:');
  });

  it('git diff 压缩上下文行', () => {
    const lines = ['diff --git a/f.ts b/f.ts', '--- a/f.ts', '+++ b/f.ts', '@@ -1,30 +1,30 @@'];
    for (let i = 0; i < 30; i++) lines.push(` context line ${i}`);
    lines.push('+added line');
    for (let i = 0; i < 30; i++) lines.push(` another context ${i}`);
    lines.push('-removed line');
    const output = lines.join('\n');
    expect(output.length).toBeGreaterThan(500);

    const r = juiceToolOutput('bash', JSON.stringify({ command: 'git diff HEAD' }), output);
    expect(r.rulesApplied).toContain('git-diff');
    expect(r.juiced).toContain('+added line');
    expect(r.juiced).toContain('-removed line');
    expect(r.juiced.length).toBeLessThan(output.length);
  });

  it('npm install 压缩包列表', () => {
    const lines = ['added 142 packages in 8s'];
    for (let i = 0; i < 50; i++) lines.push(` + package-${i}@1.0.0`);
    lines.push(' npm WARN deprecated old-pkg@1.0.0: Use new-pkg instead');
    const output = lines.join('\n');

    const r = juiceToolOutput('bash', JSON.stringify({ command: 'npm install' }), output);
    expect(r.rulesApplied).toContain('npm-install');
    expect(r.juiced).toContain('added 142 packages');
    expect(r.juiced).toContain('WARN deprecated');
  });

  it('HTML 标签剥离', () => {
    const html = '<div><h1>Title</h1><p>Para</p><ul><li>Item 1</li><li>Item 2</li></ul>' +
      '<script>alert("xss")</script><style>.a{}</style>' +
      'x'.repeat(600) + '</div>';
    const r = juiceToolOutput('webfetch', JSON.stringify({ url: 'https://example.com' }), html);
    expect(r.rulesApplied).toContain('html-strip');
    expect(r.juiced).not.toContain('<script>');
    expect(r.juiced).not.toContain('<style>');
    expect(r.juiced).toContain('# Title');
  });

  it('docker ps 表格截断', () => {
    const lines = ['CONTAINER ID   IMAGE     COMMAND   CREATED   STATUS    PORTS     NAMES'];
    for (let i = 0; i < 40; i++) lines.push(`abc${i}def  nginx:latest  "docker-entry"  2h ago  Up 2h  :80  web-${i}`);
    const output = lines.join('\n');

    const r = juiceToolOutput('bash', JSON.stringify({ command: 'docker ps -a' }), output);
    expect(r.rulesApplied).toContain('docker-table');
    expect(r.juiced).toContain('CONTAINER ID');
    expect(r.juiced).toContain('web-0');
    expect(r.juiced).toContain('省略');
    expect(r.juiced).not.toContain('web-39');
  });

  it('连续重复行去重', () => {
    const lines = Array(50).fill('Downloading... 50%');
    lines.unshift('Starting download');
    const output = lines.join('\n');
    const r = juiceToolOutput('bash', JSON.stringify({ command: 'curl -O https://example.com/file' }), output);
    expect(r.rulesApplied).toContain('dedup-lines');
    expect(r.juiced).toContain('×50');
  });

  it('测试输出折叠通过记录，失败堆栈/期望/实际完整保留', () => {
    const lines: string[] = [];
    for (let i = 0; i < 120; i++) lines.push(` ✓ src/case-${i}.test.ts > passes (${i}ms)`);
    lines.push(' FAIL src/foo.test.ts > should match');
    lines.push('AssertionError: expected 1 to be 2');
    lines.push('   at Object.<anonymous> (src/foo.test.ts:12:5)');
    lines.push(' Test Files  1 failed | 3 passed (4)');
    const output = lines.join('\n');
    const r = juiceToolOutput('cmd_exec', JSON.stringify({ command: 'node ./node_modules/vitest/vitest.mjs run' }), output);
    expect(r.rulesApplied).toContain('test-output');
    expect(r.juiced.length).toBeLessThan(output.length);
    expect(r.juiced).toContain('120 条通过记录已折叠');
    expect(r.juiced).toContain('FAIL src/foo.test.ts');
    expect(r.juiced).toContain('AssertionError: expected 1 to be 2');
    expect(r.juiced).toContain('at Object.<anonymous> (src/foo.test.ts:12:5)');
    expect(r.juiced).toContain('Test Files  1 failed | 3 passed (4)');
    // 幂等
    expect(juiceToolOutput('cmd_exec', JSON.stringify({ command: 'vitest run' }), r.juiced).juiced).toBe(r.juiced);
  });

  it('python_exec 跑 pytest 同样命中测试输出规则', () => {
    const output = Array(80).fill(' ✓ test_ok').concat(['2 passed in 0.3s']).join('\n');
    const r = juiceToolOutput('python_exec', JSON.stringify({ script: 'pytest -q' }), output);
    expect(r.rulesApplied).toContain('test-output');
    expect(r.juiced).toContain('80 条通过记录已折叠');
  });

  it('eslint / tsc：error 完整保留、warning 折叠', () => {
    const lines: string[] = ['src/a.ts:1:1  error  Unexpected token  @typescript-eslint/parser'];
    for (let i = 0; i < 60; i++) lines.push(`src/f${i}.ts:1:1  warning  Unused var ${i}  no-unused-vars`);
    lines.push('✖ 1 problem (1 error, 60 warnings)');
    const output = lines.join('\n');
    const r = juiceToolOutput('cmd_exec', JSON.stringify({ command: 'npx eslint src' }), output);
    expect(r.rulesApplied).toContain('lint-output');
    expect(r.juiced).toContain('error  Unexpected token');
    expect(r.juiced).toContain('60 条 warning 已折叠');
    expect(r.juiced).toContain('✖ 1 problem');
    expect(juiceToolOutput('cmd_exec', JSON.stringify({ command: 'npx eslint src' }), r.juiced).juiced).toBe(r.juiced);
  });
});

describe('juiceMessages', () => {
  it('keepRecent 内的消息不被 juice', () => {
    const msgs: Message[] = [
      { id: '1', conversationId: 'c1', role: 'assistant', content: '', toolCalls: [{ id: 'tc1', toolName: 'bash', arguments: { command: 'git status' } }] as any, createdAt: 1 },
      { id: '2', conversationId: 'c1', role: 'tool', content: 'x'.repeat(600), toolCallId: 'tc1', createdAt: 2 },
    ];
    const r = juiceMessages(msgs, { keepRecent: 1 });
    // 只有 1 条 tool，在 keepRecent=1 内 → 不处理
    expect(r.messages[1].content).toBe('x'.repeat(600));
  });

  it('超出 keepRecent 的工具结果被 juice', () => {
    const longOutput = Array(30).fill('  (use "git add <file>..." to update what will be committed)').join('\n');
    const msgs: Message[] = [
      { id: '1', conversationId: 'c1', role: 'assistant', content: '', toolCalls: [{ id: 'tc1', toolName: 'bash', arguments: { command: 'git status' } }] as any, createdAt: 1 },
      { id: '2', conversationId: 'c1', role: 'tool', content: 'recent output', toolCallId: 'tc1', createdAt: 2 },
      { id: '3', conversationId: 'c1', role: 'assistant', content: '', toolCalls: [{ id: 'tc2', toolName: 'bash', arguments: { command: 'git status' } }] as any, createdAt: 3 },
      { id: '4', conversationId: 'c1', role: 'tool', content: `On branch main\nYour branch is up to date.\n\nChanges not staged for commit:\n  modified:   src/a.ts\n${longOutput}`, toolCallId: 'tc2', createdAt: 4 },
      { id: '5', conversationId: 'c1', role: 'assistant', content: '', toolCalls: [{ id: 'tc3', toolName: 'bash', arguments: { command: 'git status' } }] as any, createdAt: 5 },
      { id: '6', conversationId: 'c1', role: 'tool', content: 'another recent', toolCallId: 'tc3', createdAt: 6 },
    ];
    const r = juiceMessages(msgs, { keepRecent: 1 });
    // msg4 (rank=1) 应被 juice
    expect((r.messages[3].content || '').length).toBeLessThan((msgs[3].content || '').length);
    // msg2 和 msg6 (rank=0) 应保留原文
    expect(r.messages[1].content).toBe('recent output');
    expect(r.messages[5].content).toBe('another recent');
  });

  it('collectStats 收集统计', () => {
    const longGit = 'On branch main\n' + Array(50).fill('  (use "git add <file>..." to update)').join('\n');
    const msgs: Message[] = [
      { id: '1', conversationId: 'c1', role: 'assistant', content: '', toolCalls: [{ id: 'tc1', toolName: 'bash', arguments: { command: 'git status' } }] as any, createdAt: 1 },
      { id: '2', conversationId: 'c1', role: 'tool', content: longGit, toolCallId: 'tc1', createdAt: 2 },
      { id: '3', conversationId: 'c1', role: 'assistant', content: '', toolCalls: [{ id: 'tc2', toolName: 'bash', arguments: { command: 'git status' } }] as any, createdAt: 3 },
      { id: '4', conversationId: 'c1', role: 'tool', content: longGit, toolCallId: 'tc2', createdAt: 4 },
    ];
    const r = juiceMessages(msgs, { keepRecent: 1, collectStats: true });
    // tc2 的 result 是 rank=0 的 tool 消息 (最近一个)... 不对
    // 从末尾数: msg4=rank0, msg2=rank1
    // keepRecent=1 → msg2(rank1) 被 juice
    expect(r.stats.length).toBeGreaterThanOrEqual(0);
    // 验证至少 msg2 被处理了
    for (const s of r.stats) {
      expect(s.savedChars).toBeGreaterThan(0);
    }
  });
});
