// Workcell 领域核心的守门测试（2026-12-05 · Selune-Agent工程机制接入方案 §5.1 / §7.1）
//
// ★ 这个文件守的是**安全边界**，不是功能正确性。
//   Workcell 的目录守卫一旦失效，后果是"多 Agent 互相覆盖用户文件"或"写到用户任意路径"，
//   而且这类失效**不报错** —— 目录真的建出来了，只是建在了不该建的地方。
//   所以判据必须钉在「越界一定被拒」，而不是「正常路径能跑通」。
//
// ★ 第二条命门：状态机是**判定集合**。
//   同一个语义在多处各判一次，必然漏。所以这里钉的是"唯一实现 + 非法迁移抛错"。

import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  assertInsideWorkcellRoot,
  assertSafeWorkcellBranch,
  buildWorkcellPath,
  canAutoReject,
  canTransition,
  defaultWorkcellRoot,
  evaluateMergeEligibility,
  isExclusiveWorkcellStatus,
  isInsideRoot,
  isTerminalWorkcellStatus,
  MAX_AUTO_REJECT_ROUNDS,
  needsHumanWorkcellStatus,
  nextWorkcellStatus,
  resolveWorkcellRoot,
} from '../src/services/workcell-core.js';

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'yz-workcell-test-'));
}

describe('★★ 路径守卫：越界必须被程序性拒绝', () => {
  it('根内的正常路径通过', () => {
    const root = tempRoot();
    try {
      const inside = join(root, 'repo-cell_1');
      expect(() => assertInsideWorkcellRoot(root, inside)).not.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('`..` 逃逸被拒（绝对路径形式）', () => {
    const root = tempRoot();
    try {
      expect(() => assertInsideWorkcellRoot(root, resolve(root, '..', 'escape'))).toThrow(/越界/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('`..` 逃逸被拒（未规范化形式）—— 守卫必须先规范化再判定', () => {
    const root = tempRoot();
    try {
      // 注意：resolve() 会消掉 `..`，所以这里传的是**拼接后的原始路径**，
      // 判定逻辑内部也 resolve 一次，两者一致 ⇒ 必须判越界。
      const sneaky = join(root, 'a', '..', '..', 'escape');
      expect(() => assertInsideWorkcellRoot(root, sneaky)).toThrow(/越界/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('兄弟目录（前缀相同但不在其内）被拒 —— startsWith 会漏掉，relative 不会', () => {
    const root = tempRoot();
    try {
      // /tmp/yz-xxx 与 /tmp/yz-xxx-evil 是「前缀相同」但**不是父子关系**
      const evil = `${root}-evil`;
      expect(isInsideRoot(root, evil)).toBe(false);
      expect(() => assertInsideWorkcellRoot(root, evil)).toThrow(/越界/);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(`${root}-evil`, { recursive: true, force: true });
    }
  });

  it('根目录自身允许（创建根目录的第一次调用不能被自己拒掉）', () => {
    const root = tempRoot();
    try {
      expect(() => assertInsideWorkcellRoot(root, root)).not.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('符号链接指向根外被拒（根里放软链指向别处）', () => {
    const root = tempRoot();
    const outside = tempRoot();
    try {
      const link = join(root, 'sneaky');
      symlinkSync(outside, link, 'junction');
      expect(() => assertInsideWorkcellRoot(root, link)).toThrow(/越界/);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('符号链接指向根内允许（别把合法的软链也堵死）', () => {
    const root = tempRoot();
    try {
      const real = join(root, 'real');
      mkdirSync(real);
      writeFileSync(join(real, 'f.txt'), 'x');
      const link = join(root, 'link');
      symlinkSync(real, link, 'junction');
      expect(() => assertInsideWorkcellRoot(root, link)).not.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('Workcell 路径与分支名生成', () => {
  it('buildWorkcellPath 生成根内路径且带仓库标识', () => {
    const root = tempRoot();
    try {
      const p = buildWorkcellPath(root, 'cell_1', 'yan-zhi');
      expect(p.startsWith(resolve(root))).toBe(true);
      expect(p).toContain('yan-zhi');
      expect(p).toContain('cell_1');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('ID 里的路径分隔符被清洗（防止用 id 拼出越界路径）', () => {
    const root = tempRoot();
    try {
      const p = buildWorkcellPath(root, '../../evil');
      expect(() => assertInsideWorkcellRoot(root, p)).not.toThrow();
      expect(p).not.toContain('..');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('空 ID 报错', () => {
    const root = tempRoot();
    try {
      expect(() => buildWorkcellPath(root, '')).toThrow(/不能为空/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('分支名：拒绝 - 开头、.. 与非法字符', () => {
    expect(() => assertSafeWorkcellBranch('-danger')).toThrow(/不能以 - 开头/);
    expect(() => assertSafeWorkcellBranch('a..b')).toThrow(/不能包含 \.\./);
    expect(() => assertSafeWorkcellBranch('bad branch')).toThrow(/非法分支名/);
    expect(() => assertSafeWorkcellBranch('')).toThrow(/不能为空/);
    expect(assertSafeWorkcellBranch('codex/task-1')).toBe('codex/task-1');
  });
});

describe('★★ 生命周期状态机：非法迁移必须抛错', () => {
  it('正常主链路可走通', () => {
    expect(canTransition('requested', 'creating')).toBe(true);
    expect(canTransition('creating', 'ready')).toBe(true);
    expect(canTransition('ready', 'running')).toBe(true);
    expect(canTransition('running', 'verifying')).toBe(true);
    expect(canTransition('verifying', 'review_pending')).toBe(true);
    expect(canTransition('review_pending', 'merge_pending')).toBe(true);
    expect(canTransition('merge_pending', 'merged')).toBe(true);
    expect(canTransition('merged', 'cleaned')).toBe(true);
  });

  it('不能跳过验证直接合并（断言存在≠生效：必须真跑状态机）', () => {
    expect(canTransition('running', 'merge_pending')).toBe(false);
    expect(() => nextWorkcellStatus('running', 'merge_pending')).toThrow(/非法 Workcell 状态迁移/);
  });

  it('终态不可再流转', () => {
    expect(isTerminalWorkcellStatus('merged')).toBe(true);
    expect(isTerminalWorkcellStatus('cleaned')).toBe(true);
    expect(isTerminalWorkcellStatus('unknown')).toBe(true);
    expect(isTerminalWorkcellStatus('failed')).toBe(false);
    expect(canTransition('merged', 'running')).toBe(false);
    expect(canTransition('cleaned', 'running')).toBe(false);
  });

  it('同一任务工作区可从待审查或失败恢复，继续下一轮修订', () => {
    expect(canTransition('review_pending', 'running')).toBe(true);
    expect(canTransition('failed', 'running')).toBe(true);
    expect(canTransition('failed', 'creating')).toBe(true);
  });

  it('执行窗口（互斥生效区间）判定正确', () => {
    expect(isExclusiveWorkcellStatus('creating')).toBe(true);
    expect(isExclusiveWorkcellStatus('running')).toBe(true);
    expect(isExclusiveWorkcellStatus('verifying')).toBe(true);
    // 审查与待合并阶段不占写入锁（审查者只读）
    expect(isExclusiveWorkcellStatus('review_pending')).toBe(false);
    expect(isExclusiveWorkcellStatus('merge_pending')).toBe(false);
  });

  it('需要人工介入的状态', () => {
    expect(needsHumanWorkcellStatus('rejected')).toBe(true);
    expect(needsHumanWorkcellStatus('failed')).toBe(true);
    expect(needsHumanWorkcellStatus('unknown')).toBe(true);
    expect(needsHumanWorkcellStatus('running')).toBe(false);
  });

  it('同状态自转是幂等的（不抛错）', () => {
    expect(nextWorkcellStatus('running', 'running')).toBe('running');
  });
});

describe('★★ 合并队列：默认关闭自动合并', () => {
  const base = { status: 'merge_pending' as const, hasBlockingFindings: false, baseUnchanged: true };

  it('默认关闭时仍然放行到「待合并队列」，但不自动合入', () => {
    const d = evaluateMergeEligibility({ ...base, autoMergeEnabled: false });
    expect(d.action).toBe('merge');
    expect(d.reason).toContain('待合并队列');
  });

  it('有阻断问题时一律不许合（哪怕自动合并开着）', () => {
    const d = evaluateMergeEligibility({ ...base, hasBlockingFindings: true, autoMergeEnabled: true });
    expect(d.action).toBe('blocked');
  });

  it('base 变化时要求先变基，不自动合', () => {
    const d = evaluateMergeEligibility({ ...base, baseUnchanged: false, autoMergeEnabled: true });
    expect(d.action).toBe('needs_rebase');
  });

  it('状态不到位时阻断', () => {
    const d = evaluateMergeEligibility({ ...base, status: 'running', autoMergeEnabled: true });
    expect(d.action).toBe('blocked');
  });
});

describe('自动打回轮次上限', () => {
  it('同一轮最多自动打回 2 次，超过转人工', () => {
    expect(MAX_AUTO_REJECT_ROUNDS).toBe(2);
    expect(canAutoReject(0)).toBe(true);
    expect(canAutoReject(1)).toBe(true);
    expect(canAutoReject(2)).toBe(false);
    expect(canAutoReject(3)).toBe(false);
  });
});

describe('根目录解析', () => {
  it('默认落在系统临时目录下（不进用户仓库）', () => {
    expect(defaultWorkcellRoot()).toContain('yan-zhi');
    expect(defaultWorkcellRoot().startsWith(tmpdir())).toBe(true);
  });

  it('显式值 > 环境变量 > 默认值', () => {
    const prev = process.env.YANZHI_WORKCELL_ROOT;
    try {
      process.env.YANZHI_WORKCELL_ROOT = join(tmpdir(), 'from-env');
      expect(resolveWorkcellRoot()).toContain('from-env');
      expect(resolveWorkcellRoot(join(tmpdir(), 'explicit'))).toContain('explicit');
    } finally {
      if (prev === undefined) delete process.env.YANZHI_WORKCELL_ROOT;
      else process.env.YANZHI_WORKCELL_ROOT = prev;
    }
  });
});
