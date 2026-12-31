/**
 * P0-3 任务边界隔离守门（2027-01-01）。
 *
 * 产品口径（对齐 Codex thread 模型）：
 *   - 会话 = thread = 一条 append-only 历史；llm_task 只是执行实例（续跑/接力/目标批次）。
 *   - 同会话里用户发新消息 = 下一 turn：共享历史，但**不继承**旧任务计划当接力棒。
 *   - 只有续跑（continuation / goal 批次 / 用户明确说「继续」）才继承计划。
 *
 * 钉四件事：
 *   ① 纯逻辑：只有显式续跑 / 目标批次 / 短「继续」指令才继承计划，长段落新问题不继承；
 *   ② buildSystemPromptForBackend 的接力棒注入必须被 opts.continuation 闸住；
 *   ③ runReActLoop 调用处必须按 shouldInheritTaskPlan 计算 continuation；
 *   ④ 断点自动续跑路径必须显式 continuation: true。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isContinuationIntent, shouldInheritTaskPlan } from '../src/services/task-continuation.js';

const SERVER_SRC = resolve(__dirname, '..');
const REPO = resolve(SERVER_SRC, '..', '..');
const LTM_RAW = readFileSync(resolve(REPO, 'apps/server/src/llm-task-manager.ts'), 'utf8');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const LTM = strip(LTM_RAW);

function anchor(code: string, needle: string, label: string): number {
  const i = code.indexOf(needle);
  expect(i, `★ 锚点失效（源码结构变了，测试需同步）：${label}`).toBeGreaterThan(-1);
  return i;
}

describe('① 继承旧计划判定（纯逻辑）', () => {
  it('新问题（普通消息）不继承旧计划', () => {
    expect(shouldInheritTaskPlan({ userContent: '帮我查一下服务器还剩多少磁盘' })).toBe(false);
    expect(shouldInheritTaskPlan({ userContent: '' })).toBe(false);
    expect(shouldInheritTaskPlan({})).toBe(false);
  });

  it('显式续跑 / 目标批次继承', () => {
    expect(shouldInheritTaskPlan({ continuation: true, userContent: '随便问问' })).toBe(true);
    expect(shouldInheritTaskPlan({ goalId: 'goal_1', userContent: '开始第二批' })).toBe(true);
  });

  it('用户明确说「继续」才按计划接力（短指令）', () => {
    for (const t of ['继续', '继续。', '接着做', '继续干吧', '继续刚才的任务', 'continue', 'go on', 'Resume']) {
      expect(isContinuationIntent(t), `应识别为续作指令：${t}`).toBe(true);
    }
    expect(shouldInheritTaskPlan({ userContent: '继续' })).toBe(true);
  });

  it('长段落 / 含新要求不算纯续作指令', () => {
    expect(isContinuationIntent('继续优化首页，顺便把登录页的按钮颜色改成蓝色，再补一套测试')).toBe(false);
    expect(isContinuationIntent('今天天气怎么样')).toBe(false);
    expect(isContinuationIntent(null)).toBe(false);
  });
});

describe('② 接力棒注入必须被 continuation 闸住', () => {
  it('★ buildSystemPromptForBackend 里 loadTaskPlan 回注位于 if (opts?.continuation) 块内', () => {
    const fn = anchor(LTM, 'function buildSystemPromptForBackend', '提示词构建函数');
    const body = LTM.slice(fn, fn + 40000);
    const gate = body.indexOf('if (opts?.continuation)');
    const load = body.indexOf('const plan = loadTaskPlan(');
    expect(gate, '★ 接力棒注入缺少 continuation 闸门 → 新任务仍继承旧计划').toBeGreaterThan(-1);
    expect(load, '★ loadTaskPlan 回注丢失').toBeGreaterThan(-1);
    expect(gate, '★ 闸门必须在 loadTaskPlan 之前').toBeLessThan(load);
    // 闸门与 loadTaskPlan 之间不能再出现裸的 loadTaskPlan 提前出现
    expect(body.slice(0, gate), '★ 闸门之前不应再有无条件 loadTaskPlan 回注').not.toMatch(/当前任务计划（接力棒/);
  });

  it('★ buildSystemPromptForBackend 选项必须声明 continuation', () => {
    const fn = anchor(LTM, 'function buildSystemPromptForBackend', '提示词构建函数');
    const head = LTM.slice(fn, fn + 2500);
    expect(head).toMatch(/continuation\?:\s*boolean/);
  });
});

describe('③ 主循环调用处必须按统一口径计算 continuation', () => {
  it('★ runReActLoop 调 buildSystemPromptForBackend 时传入 shouldInheritTaskPlan(...)', () => {
    const call = anchor(LTM, 'continuation: shouldInheritTaskPlan({', '提示词构建调用');
    const win = LTM.slice(call, call + 500);
    expect(win).toMatch(/params\.continuation/);
    expect(win).toMatch(/goalId/);
    expect(win).toMatch(/userContent/);
  });

  it('★ runReActLoop 参数类型必须声明 continuation', () => {
    const fn = anchor(LTM, 'async function runReActLoop(', 'runReActLoop');
    const head = LTM.slice(fn, fn + 3000);
    expect(head).toMatch(/continuation\?:\s*boolean/);
  });
});

describe('④ 续跑入口必须标记 continuation: true', () => {
  it('★ 自动续跑（autoResumeResumableTasks）createTask 带 continuation: true', () => {
    const fn = anchor(LTM, 'export function autoResumeResumableTasks', '自动续跑入口');
    const body = LTM.slice(fn, fn + 6000);
    expect(body).toMatch(/continuation:\s*true/);
  });
});
