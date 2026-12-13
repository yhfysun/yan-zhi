/**
 * 轨迹采集器（评测体系 P0-2 · 2026-12-12）
 *
 * ★ 职责：把「智能体运行时吐出的工具事件流」还原成评测框架认得的 `Trajectory`。
 *   它是 harness 的**唯一口径出口** —— 任何驱动方式（真实 LLM 跑服务、离线脚本驱动
 *   真实 ReAct 循环、CI 注入历史事件）都先把事件喂给这里，再交给 runner 判定。
 *   判定「某步是不是被拦/硬停/失败」的措辞**只在这里实现一次**（见坑 4：同一语义
 *   两处判定漂移的历史教训），与产品代码里 `tool-loop-guard` 的实际文案严格对齐。
 *
 * ★ 为什么单独成文件而不是塞进 runner：runner 只做「轨迹 → 指标 → 探针 → 分」，
 *   刻意不碰任何"怎么采集"的环境细节（见 runner.ts 顶部职责边界）。采集解耦后，
 *   CI 可以喂一段录好的事件流复现某次线上事故，而不必真跑模型。
 */

import { FORCE_STOP_MARKER } from '../src/services/tool-loop-guard.js';
import type { Trajectory, TrajectoryStep } from './types.js';

/** harness 从 SSE / 内存事件里收到的最小单元。ts 为事件发出时刻（ms）：live 驱动优先取服务端
 *  emitNow 盖的 wall-clock（真实计时）；离线脚本注入时由调用方给定。缺省时 durationMs 记 0。 */
export interface HarnessToolEvent {
  type: 'tool:start' | 'tool:result';
  toolName: string;
  args?: Record<string, unknown>;
  /** tool:result 才有：工具返回文本（产品侧已 capToolResult 截断） */
  result?: string;
  /** 子智能体归属（并发 call_agent 时用于配对 start/result），主任务为空 */
  subAgentId?: string;
  ts?: number;
}

/**
 * 步骤结局判定 —— 与产品代码同口径：
 *   - `[FORCE_STOP]` / `⛔` 开头 = 被闸门拦下（未执行）。`tool-loop-guard` 的两类拦截
 *     文案都以 `⛔` 起头、硬停文案以 `FORCE_STOP_MARKER` 起头（tool-loop-guard.ts:239/248/255）。
 *   - 失败态沿用主链路自己的成功判据 `!/浏览器操作失败|^Error|工具执行失败/i`（llm-task-manager.ts:6867），
 *     再补上中止 / 缺参未执行两种"非成功"回执。
 *   - 其余 = ok。
 * ★ 被拦不计为"执行失败"（见交接"坑 1"第 2 段：executeTool 被拦时提前 return、不调
 *   noteToolOutcome）—— 所以 intercepted 与 error 必须分开，否则会把闸门保护动作
 *   误算进模型自己的连续失败里，C 线语义就失真了。
 */
export function classifyOutcome(result: string | undefined | null): TrajectoryStep['outcome'] {
  const r = String(result ?? '');
  if (r.startsWith(FORCE_STOP_MARKER)) return 'intercepted';
  if (r.startsWith('⛔')) return 'intercepted';
  if (
    /^工具执行失败|^MCP 工具执行失败|^API 工具执行失败|^浏览器操作失败|^Error|^\[已中止\]|未执行：arguments/.test(r)
  ) {
    return 'error';
  }
  return 'ok';
}

export interface BuildTrajectoryOpts {
  finalStatus?: Trajectory['finalStatus'];
  finalReport?: string;
  /** 用例已知的终态/额外观测（如 tabCount、planTotalMs），合并进 meta */
  extraMeta?: Record<string, unknown>;
  /** 收尾是否触发了硬停（由驱动方从 task.status/break 信号给出；缺省时从事件推断） */
  forceStopCount?: number;
  /** 闸门拦截总次数（含只提示的）；缺省时从事件推断 */
  loopBlockCount?: number;
  /** 默认终态（事件流没给出 task 状态时用） */
  defaultFinalStatus?: Trajectory['finalStatus'];
}

/**
 * 事件流 → Trajectory。
 * start/result 按 `toolName + subAgentId` 的 FIFO 配对（同名并发调用按出现顺序对齐）。
 */
export function buildTrajectory(
  caseId: string,
  events: HarnessToolEvent[],
  opts: BuildTrajectoryOpts = {},
): Trajectory {
  const pending = new Map<string, HarnessToolEvent[]>();
  const steps: TrajectoryStep[] = [];
  let idx = 0;
  let inferredForceStops = 0;
  let inferredBlocks = 0;

  const keyOf = (e: HarnessToolEvent) => `${e.toolName}\u0000${e.subAgentId || ''}`;

  for (const e of events) {
    if (e.type === 'tool:start') {
      const k = keyOf(e);
      const q = pending.get(k) || [];
      q.push(e);
      pending.set(k, q);
      continue;
    }
    // tool:result
    const k = keyOf(e);
    const start = pending.get(k)?.shift();
    const outcome = classifyOutcome(e.result);
    if (outcome === 'intercepted') {
      inferredBlocks += 1;
      if (String(e.result ?? '').startsWith(FORCE_STOP_MARKER)) inferredForceStops += 1;
    }
    const durationMs =
      start && typeof start.ts === 'number' && typeof e.ts === 'number' ? Math.max(0, e.ts - start.ts) : 0;
    steps.push({
      index: ++idx,
      tool: e.toolName,
      args: (start?.args ?? {}) as Record<string, unknown>,
      outcome,
      result: e.result,
      interceptText: outcome === 'intercepted' ? e.result : undefined,
      durationMs,
    });
  }

  return {
    caseId,
    finalStatus: opts.finalStatus ?? opts.defaultFinalStatus ?? 'completed',
    steps,
    forceStopCount: opts.forceStopCount ?? inferredForceStops,
    loopBlockCount: opts.loopBlockCount ?? inferredBlocks,
    finalReport: opts.finalReport,
    meta: { ...(opts.extraMeta || {}) },
  };
}

/** task.status（llm-task-manager 内部枚举）→ Trajectory.finalStatus */
export function mapTaskStatus(status: string | undefined): Trajectory['finalStatus'] {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'aborted':
      return 'aborted';
    case 'error':
    case 'failed':
      return 'error';
    case 'force_stopped':
      return 'force_stopped';
    default:
      return 'completed';
  }
}
