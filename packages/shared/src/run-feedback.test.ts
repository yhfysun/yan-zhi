import { describe, expect, it } from 'vitest';
import {
  buildFailureBrief,
  decideFeedbackAction,
  detectRepairIntegrityRisks,
  formatFailureRepairBrief,
  redactRunFeedbackText,
} from './run-feedback';

describe('run-feedback · 首错提取与分类', () => {
  it('提取 TypeScript 首错并在行号变化后保持指纹稳定', () => {
    const first = buildFailureBrief({
      recipeId: 'wc_demo:typecheck',
      command: ['pnpm', 'typecheck'],
      exitCode: 2,
      workspaceRoot: 'C:\\tmp\\workcell-a',
      output: [
        'src/feature.ts(12,7): error TS2322: Type \'string\' is not assignable to type \'number\'.',
        'src/other.ts(2,1): error TS1005: \';\' expected.',
      ].join('\n'),
    });
    const shifted = buildFailureBrief({
      recipeId: 'wc_demo:typecheck',
      command: ['pnpm', 'typecheck'],
      exitCode: 2,
      workspaceRoot: 'C:\\tmp\\workcell-a',
      output: 'src/feature.ts(28,11): error TS2322: Type \'string\' is not assignable to type \'number\'.',
    });
    expect(first.category).toBe('code');
    expect(first.confidence).toBe('high');
    expect(first.primary).toMatchObject({
      code: 'TS2322',
      file: 'src/feature.ts',
      line: 12,
      column: 7,
    });
    expect(first.fingerprint).toBe(shifted.fingerprint);
  });

  it('提取 Vitest 失败测试名与断言摘要', () => {
    const brief = buildFailureBrief({
      recipeId: 'verify:test',
      command: ['pnpm', 'test'],
      exitCode: 1,
      output: [
        ' FAIL  src/math.test.ts > add > handles negative values',
        'AssertionError: expected -1 to be 1',
        ' ❯ src/math.test.ts:18:20',
      ].join('\n'),
    });
    expect(brief.category).toBe('code');
    expect(brief.primary).toMatchObject({
      code: 'TEST_FAILURE',
      file: 'src/math.test.ts',
      testName: 'add > handles negative values',
    });
    expect(brief.primary.message).toContain('AssertionError');
  });

  it('提取 Node 运行栈并过滤 node_modules', () => {
    const brief = buildFailureBrief({
      recipeId: 'verify:start',
      command: ['node', 'dist/server.js'],
      exitCode: 1,
      workspaceRoot: '/srv/worktree',
      output: [
        'TypeError: Cannot read properties of undefined (reading id)',
        '    at handler (/srv/worktree/src/order.ts:44:18)',
        '    at Layer.handle (/srv/worktree/node_modules/express/lib/router/layer.js:95:5)',
      ].join('\n'),
    });
    expect(brief.category).toBe('code');
    expect(brief.primary).toMatchObject({
      file: 'src/order.ts',
      line: 44,
      column: 18,
    });
    expect(brief.relatedFiles).toEqual(['src/order.ts']);
  });

  it('区分缺失依赖与相对路径代码错误', () => {
    const dependency = buildFailureBrief({
      recipeId: 'verify:build',
      command: ['pnpm', 'build'],
      exitCode: 1,
      output: "Error: Cannot find module 'react-router-dom'",
    });
    const relative = buildFailureBrief({
      recipeId: 'verify:build',
      command: ['pnpm', 'build'],
      exitCode: 1,
      output: "src/app.ts(4,20): error TS2307: Cannot find module './missing'.",
    });
    expect(dependency.category).toBe('dependency');
    expect(dependency.retryable).toBe(false);
    expect(relative.category).toBe('code');
    expect(relative.retryable).toBe(true);
  });

  it('环境阻断不进入自动修复', () => {
    const port = buildFailureBrief({
      recipeId: 'verify:serve',
      command: ['node', 'server.js'],
      exitCode: 1,
      output: 'Error: listen EADDRINUSE: address already in use 127.0.0.1:4173',
    });
    const env = buildFailureBrief({
      recipeId: 'verify:build',
      command: ['pnpm', 'build'],
      exitCode: 1,
      output: 'Error: missing required environment variable DATABASE_URL',
    });
    expect(port.category).toBe('environment');
    expect(env.category).toBe('environment');
    expect(decideFeedbackAction({
      category: env.category,
      roundCount: 0,
      maxRounds: 2,
    })).toMatchObject({ action: 'stop', stopReason: 'environment' });
  });

  it('无明确错误信号时降级为 unknown，而不是武断归因', () => {
    const unknown = buildFailureBrief({
      recipeId: 'verify:custom',
      command: ['custom-check'],
      exitCode: 7,
      output: 'exit 7',
    });
    expect(unknown.category).toBe('unknown');
    expect(unknown.confidence).toBe('low');
    expect(unknown.primary.message).toContain('没有可解析');
  });
});

describe('run-feedback · 脱敏、预算与完整性', () => {
  it('日志进入简报前脱敏工作区路径与常见密钥', () => {
    const text = [
      'Authorization: Bearer abcdefghijklmnop',
      'api_key=sk-1234567890abcdefghijklmnop',
      'password=hunter2',
      'at C:\\Users\\me\\repo\\worktree\\src\\a.ts:3:4',
    ].join('\n');
    const redacted = redactRunFeedbackText(text, 'C:\\Users\\me\\repo\\worktree');
    expect(redacted).not.toContain('abcdefghijklmnop');
    expect(redacted).not.toContain('sk-1234567890');
    expect(redacted).not.toContain('hunter2');
    expect(redacted).toContain('<workspace>/src/a.ts');
  });

  it('预算判定：首轮修复、同指纹早停、轮数耗尽', () => {
    expect(decideFeedbackAction({
      category: 'code',
      roundCount: 0,
      maxRounds: 2,
      currentFingerprint: 'fp1',
    })).toEqual({ action: 'repair' });
    expect(decideFeedbackAction({
      category: 'code',
      roundCount: 1,
      maxRounds: 2,
      previousFingerprint: 'fp1',
      currentFingerprint: 'fp1',
    })).toMatchObject({ action: 'stop', loopStatus: 'needs_human', stopReason: 'no_progress' });
    expect(decideFeedbackAction({
      category: 'code',
      roundCount: 2,
      maxRounds: 2,
      previousFingerprint: 'fp1',
      currentFingerprint: 'fp2',
    })).toMatchObject({ action: 'stop', loopStatus: 'exhausted', stopReason: 'max_rounds' });
    expect(decideFeedbackAction({
      category: 'code',
      roundCount: 1,
      maxRounds: 2,
      previousFingerprint: 'fp1',
      currentFingerprint: 'fp2',
    })).toEqual({ action: 'repair' });
  });

  it('完整性护栏阻止修复轮改测试、锁文件或验证配方', () => {
    expect(detectRepairIntegrityRisks({ changedFiles: ['src/order.ts'] })).toEqual({
      risky: false,
      reasons: [],
    });
    const risky = detectRepairIntegrityRisks({
      changedFiles: ['src/order.test.ts', 'package.json', '.yan-zhi.worktree.json'],
      diff: '+test.skip("broken", () => {})',
    });
    expect(risky.risky).toBe(true);
    expect(risky.reasons.join('\n')).toContain('修改测试文件');
    expect(risky.reasons.join('\n')).toContain('验证/依赖配置');
    expect(risky.reasons.join('\n')).toContain('修改验证配方');
    expect(risky.reasons.join('\n')).toContain('疑似跳过或弱化验证');
  });

  it('给编码 Agent 的修复指令带首错与边界', () => {
    const brief = buildFailureBrief({
      loopId: 'loop_1',
      round: 1,
      attempt: 1,
      maxAttempts: 2,
      recipeId: 'verify:typecheck',
      command: ['pnpm', 'typecheck'],
      exitCode: 2,
      output: 'src/a.ts(4,1): error TS2322: bad type',
    });
    const text = formatFailureRepairBrief(brief);
    expect(text).toContain('第 1/2 轮');
    expect(text).toContain('src/a.ts:4:1');
    expect(text).toContain('TS2322');
    expect(text).toContain('不得修改验证配方');
  });
});
