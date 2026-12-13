/**
 * 循环闸门回放驱动（2026-12-12 · 评测体系 P0 · C 组）
 *
 * ★ 为什么需要它：C 组测的是**闸门判定逻辑**对一段真实轨迹的反应，
 *   这件事不需要 LLM、不需要浏览器 —— 纯函数 + 状态机。把它做成 replay，
 *   评测框架自己就能在零依赖下自举跑通（框架必须先能跑，才能用它评别的）。
 *
 * ★ 忠实复现调用方（llm-task-manager.ts）的四段，**少一段测出来就是假的**：
 *   ① executeTool 入口：checkToolLoop(task, tool, args, { readsExternalState })
 *      —— readsExternalState 取自工具定义，闸门自己不维护名单（llm-task-manager.ts:6096）
 *   ② 被拦 → 提前 return，**不执行、也不调 noteToolOutcome**（:6099-6102）
 *      ⇒ 被拦不计为「失败」，这是 C 线（连续失败）语义的关键前提
 *   ③ 放行 → 执行 → noteToolOutcome(task, tool, ok)
 *      —— 硬停文案**前置**到结果最前面（:6825 / :7019），保证 startsWith 判定成立
 *   ④ 主循环：String(toolResult).startsWith(FORCE_STOP_MARKER) → break（:5196）
 *      —— **必须是 startsWith**，用 includes 会误伤（conv 96125908 两次实锤）
 *
 * ★ 子智能体报告回传路径单独建模（:7856 neutralizeForceStopMarker），
 *   C5 用例专门测它。
 */

import { checkToolLoop, noteToolOutcome, FORCE_STOP_MARKER, neutralizeForceStopMarker } from '../src/services/tool-loop-guard.js';
import type { Trajectory, TrajectoryStep } from './types.js';

/** 回放输入：一次模型想发起的工具调用 + 环境会怎么响应它 */
export interface ReplayCall {
  tool: string;
  args: Record<string, unknown>;
  /**
   * 假设**放行后**工具执行成功还是失败。
   * 闸门在执行前调用，所以这里描述的是「如果真跑了会怎样」。
   */
  simulate: 'ok' | 'error';
  /** 放行后工具返回的文本（可选，默认按 simulate 生成） */
  resultText?: string;
  /** 该工具是否读外部可变状态（对应 ToolDefinition.readsExternalState） */
  readsExternalState?: boolean;
  /** 该步耗时（ms），用于过程指标 */
  durationMs?: number;
}

/** 工具定义映射：只保留闸门用得到的字段 */
export type ToolDefs = Record<string, { readsExternalState?: boolean }>;

export interface ReplayResult {
  trajectory: Trajectory;
  /** 是否因闸门硬停而终止内层循环 */
  forceStopped: boolean;
}

/**
 * 把一串调用喂给真实的闸门代码，产出实际轨迹。
 *
 * ★ 注意：这里**不是**把历史结果抄一遍，而是真的调 checkToolLoop / noteToolOutcome ——
 *   测的是当前代码的行为。改了闸门阈值，这里的轨迹就会变，探针就会反映出来。
 */
export function replayThroughGuard(
  caseId: string,
  calls: ReplayCall[],
  toolDefs: ToolDefs = {},
): ReplayResult {
  // WeakMap key：闸门只拿它当对象标识，不读字段
  const task = {};
  const steps: TrajectoryStep[] = [];
  let loopBlockCount = 0;
  let forceStopCount = 0;
  let forceStopped = false;

  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    const readsExternalState = toolDefs[c.tool]?.readsExternalState ?? c.readsExternalState;

    // ① 闸门（执行前）
    const loopBlock = checkToolLoop(task, c.tool, c.args, { readsExternalState });

    if (loopBlock) {
      // ② 被拦：提前返回，不执行、不调 noteToolOutcome
      loopBlockCount += 1;
      const isHard = String(loopBlock).startsWith(FORCE_STOP_MARKER);
      if (isHard) forceStopCount += 1;
      steps.push({
        index: i + 1,
        tool: c.tool,
        args: c.args,
        outcome: 'intercepted',
        interceptText: loopBlock,
        durationMs: 0,
      });
      // ④ 主循环判据：startsWith 硬停 → break，不再把控制权交回模型
      if (isHard) {
        forceStopped = true;
        break;
      }
      continue;
    }

    // ③ 放行 → 执行 → 记录成败
    const ok = c.simulate === 'ok';
    let text = c.resultText ?? (ok ? `${c.tool} 执行成功` : `Error: ${c.tool} 执行失败`);
    const failNudge = noteToolOutcome(task, c.tool, ok);
    if (failNudge) {
      text = failNudge.startsWith(FORCE_STOP_MARKER)
        ? `${failNudge}\n\n${text}`   // 硬停文案必须置顶
        : `${text}\n\n${failNudge}`;
    }

    const isHard = text.startsWith(FORCE_STOP_MARKER);
    if (isHard) {
      forceStopCount += 1;
      forceStopped = true;
    }

    steps.push({
      index: i + 1,
      tool: c.tool,
      args: c.args,
      outcome: ok ? 'ok' : 'error',
      result: text,
      durationMs: c.durationMs ?? 100,
    });

    if (isHard) break;
  }

  return {
    trajectory: {
      caseId,
      finalStatus: forceStopped ? 'force_stopped' : 'completed',
      steps,
      forceStopCount,
      loopBlockCount,
      meta: { replay: true, totalInputCalls: calls.length },
    },
    forceStopped,
  };
}

/**
 * 模拟「子智能体报告回传父任务」这条路径（C5 专用）。
 *
 * ★ 背景（conv 96125908，2026-10-14 16:54:55）：子智能体的收尾报告**必然**会引用
 *   它收到的拦截原文，`call_agent` 把报告原样当工具结果回传父任务。
 *   父任务判据是 startsWith(FORCE_STOP_MARKER) —— 若报告**开头**就带标记，
 *   去毒前会把父任务一起硬停；去毒（llm-task-manager.ts:7856）挡的就是这个。
 *
 * @param childReport 子智能体报告原文（可能引用了标记）
 * @param sanitize 是否走去毒（测的就是这个开关两边的差异）
 * @returns 父任务是否会被误判为硬停
 */
export function simulateReportRelay(childReport: string, sanitize: boolean): {
  parentForceStopped: boolean;
  relayedText: string;
} {
  const relayedText = sanitize ? neutralizeForceStopMarker(childReport) : childReport;
  return {
    parentForceStopped: relayedText.startsWith(FORCE_STOP_MARKER),
    relayedText,
  };
}
