/**
 * 接力棒回注「体量裁剪」单测（2026-12-31 P1-1 残差②）。
 *
 * 钉住 buildBatonPlanLines 的口径：
 *   ① 未完成步骤（pending/running/failed）全量保留且编号不变；
 *   ② 已完成只保留最近 3 条完整行，更早的折叠为一行汇总；
 *   ③ 证据沿用 slice(-5) 口径；④ 空计划/无步骤不炸；⑤ 裁剪确实省体量。
 */
import { describe, it, expect } from 'vitest';
import {
  buildBatonPlanLines,
  batonCollapsedLine,
  BATON_DONE_DETAIL_KEEP,
  BATON_EVIDENCE_KEEP,
} from '../src/services/task-plan-baton.js';
import type { TaskPlan, TaskPlanStep } from '../src/services/task-plan-file.js';

const step = (title: string, status?: string, evidenceCount = 0): TaskPlanStep => ({
  title,
  status,
  note: `note-of-${title}`,
  evidence: Array.from({ length: evidenceCount }, (_, k) => ({
    kind: 'file', summary: `ev-${title}-${k}`, ref: `/tmp/${title}/${k}`,
  })) as any,
});

const plan = (steps: TaskPlanStep[]): TaskPlan => ({ title: '长任务', steps });

describe('buildBatonPlanLines · 裁剪口径', () => {
  it('★★ 未完成步骤（pending/running/failed）全量保留，编号保持原始序号', () => {
    const p = plan([
      step('s1', 'done'), step('s2', 'done'), step('s3', 'done'), step('s4', 'done'), step('s5', 'done'),
      step('s6', 'running'), step('s7', 'pending'), step('s8', 'failed'),
    ]);
    const lines = buildBatonPlanLines(p);
    const body = lines.join('\n');
    for (const t of ['s6', 's7', 's8']) {
      expect(body, `★ 未完成步骤 ${t} 丢失`).toContain(`${t}`);
    }
    expect(body).toContain('[~] s6');
    expect(body).toContain('[ ] s7');
    expect(body).toContain('s8'); // failed 无专属标记则按 [ ] 呈现（与原逻辑一致）
  });

  it('★★ 已完成只保留最近 3 条完整行，更早的折叠成一行汇总', () => {
    const p = plan([
      step('old1', 'done'), step('old2', 'done'), step('old3', 'done'),
      step('new1', 'done'), step('new2', 'done'), step('new3', 'done'),
      step('todo', 'pending'),
    ]);
    const lines = buildBatonPlanLines(p);
    const body = lines.join('\n');
    // 早期 done 被折叠
    expect(body).not.toContain('old1 ——');
    expect(body).not.toContain('old2 ——');
    expect(body).not.toContain('old3 ——');
    // 最近 3 条 done 保留
    for (const t of ['new1', 'new2', 'new3']) expect(body).toContain(`${t} ——`);
    // 汇总行恰好一条，计数正确
    const collapsed = lines.filter((l) => l.includes('不逐条展开'));
    expect(collapsed.length).toBe(1);
    expect(collapsed[0]).toContain('3 步已完成');
    // 折叠行在末尾
    expect(lines[lines.length - 1]).toBe(batonCollapsedLine(3));
    // 折叠行不再计入后续编号：todo 仍是第 7 步
    expect(body).toContain('7. [ ] todo ——');
  });

  it('★★ done 总数 ≤ 3 时不折叠（原行为等价）', () => {
    const p = plan([step('a', 'done'), step('b', 'pending')]);
    const lines = buildBatonPlanLines(p);
    expect(lines.join('\n')).toContain('a ——');
    expect(lines.some((l) => l.includes('不逐条展开'))).toBe(false);
  });

  it('★★ 证据注入沿用每步最多 5 条口径', () => {
    const p = plan([step('s1', 'running', 8)]);
    const lines = buildBatonPlanLines(p);
    const body = lines.join('\n');
    expect(body).toContain('ev-s1-7'); // 最后一条保留
    expect(body).not.toContain('ev-s1-2'); // 第 6 条前的被裁（8 条取后 5：3..7）
    expect(body).not.toContain('ev-s1-0');
  });
});

describe('buildBatonPlanLines · 边界', () => {
  it('★ 空 steps / 缺 steps 不炸，返回空行表', () => {
    expect(buildBatonPlanLines(plan([]))).toEqual([]);
    expect(buildBatonPlanLines({} as TaskPlan)).toEqual([]);
  });

  it('★ 全部 done 时：最近 3 条保留 + 汇总行（数量正确）', () => {
    const p = plan([step('a', 'done'), step('b', 'done'), step('c', 'done'), step('d', 'done')]);
    const lines = buildBatonPlanLines(p);
    const collapsed = lines.filter((l) => l.includes('不逐条展开'));
    expect(collapsed.length).toBe(1);
    expect(collapsed[0]).toContain('1 步已完成');
    expect(lines.join('\n')).toContain('d ——'); // 最近一条保留
  });

  it('★ 钉参数默认值（模型升级消融锚点）', () => {
    expect(BATON_DONE_DETAIL_KEEP).toBe(3);
    expect(BATON_EVIDENCE_KEEP).toBe(5);
  });

  it('★ 裁剪确实省体量：20 done + 1 pending 场景', () => {
    const steps = Array.from({ length: 20 }, (_, i) => step(`done${i + 1}`, 'done', 5));
    steps.push(step('todo', 'pending'));
    const trimmed = buildBatonPlanLines(plan(steps)).join('\n');
    // 反事实：原全量展开（步骤行 + 每步 5 条证据，与旧回注逐字节同构）
    const full = steps.map((s, i) => {
      const mark = s.status === 'done' ? '[x]' : s.status === 'running' ? '[~]' : '[ ]';
      const evidence = `\n   证据：${s.evidence!.slice(-5).map((e) => `${e.kind}:${e.summary}`).join('；')}`;
      return `${i + 1}. ${mark} ${s.title}${s.note}${evidence}`;
    }).join('\n');
    expect(trimmed.length, '★ 裁剪后应明显小于全量').toBeLessThan(full.length);
    expect(trimmed).toContain('todo');
  });
});
