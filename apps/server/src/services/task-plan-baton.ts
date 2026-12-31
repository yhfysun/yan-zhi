// 接力棒回注「体量裁剪」（2026-12-31，Agent 工程底盘优化 P1-1 残差②）。
//
// 背景：`conversation.task_plan_json` 的接力棒回注（llm-task-manager 构建系统上下文时）
// 此前把**全部步骤逐条展开**（含每步最近 5 条证据）。长计划（几十步）跑过半后，
// 已完成步骤的明细持续吃上下文 —— 它们对续跑已无行动价值（结论在空间记忆与产物文件里），
// 只剩「进度总数」有价值。
//
// 裁剪口径（只动注入的**步骤行组成**，不改任何提示词文案）：
//   - 未完成步骤（pending / running / failed）：全量保留 —— 这些才是续跑要干的活；
//   - 已完成步骤：只保留**最近 N 条**的完整行（收尾上下文/返工参考），更早的折叠成一行汇总；
//   - 头部进度行、下一步指示、「★ 用法」接力规则：原样不动。
//
// 纯函数、无 IO —— 按仓库惯例抽独立模块才可单测。
import type { TaskPlan, TaskPlanStep } from './task-plan-file.js';

/** 最近 N 条已完成步骤保留完整行（含证据）；更早的折叠为汇总行 */
export const BATON_DONE_DETAIL_KEEP = 3;
/** 每步证据最多注入条数（沿用原回注逻辑的 slice(-5) 口径） */
export const BATON_EVIDENCE_KEEP = 5;

/** 折叠汇总行（幂等判据之一：文本含「不逐条展开」） */
export function batonCollapsedLine(collapsedCount: number): string {
  return `…（另有 ${collapsedCount} 步已完成、不逐条展开 —— 结论可从空间记忆与产物文件获取；总数见上方进度行）`;
}

/**
 * 构建接力棒的步骤行（保持原步骤顺序与编号）。
 * 已完成步骤：只有「最近 N 条」展开完整行，其余跳过并在末尾补一行汇总。
 */
export function buildBatonPlanLines(plan: TaskPlan): string[] {
  const steps: TaskPlanStep[] = Array.isArray(plan?.steps) ? plan.steps : [];
  const doneIndexes = steps
    .map((s, i) => ({ s, i }))
    .filter((x) => x.s?.status === 'done')
    .map((x) => x.i);
  const recentDone = new Set(doneIndexes.slice(-BATON_DONE_DETAIL_KEEP));

  const lines: string[] = [];
  let collapsed = 0;
  steps.forEach((s, i) => {
    if (s?.status === 'done' && !recentDone.has(i)) { collapsed++; return; }
    const mark = s?.status === 'done' ? '[x]' : s?.status === 'running' ? '[~]' : '[ ]';
    const evidence = Array.isArray(s?.evidence) && s.evidence.length
      ? `\n   证据：${s.evidence.slice(-BATON_EVIDENCE_KEEP).map((e) => `${e.kind}:${e.summary}${e.ref ? `（${e.ref}）` : ''}`).join('；')}`
      : '';
    lines.push(`${i + 1}. ${mark} ${s.title}${s.note ? ` —— ${s.note}` : ''}${evidence}`);
  });
  if (collapsed > 0) lines.push(batonCollapsedLine(collapsed));
  return lines;
}
