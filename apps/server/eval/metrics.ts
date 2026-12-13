/**
 * 过程指标计算（2026-12-12 · 评测体系 P0）
 *
 * ★ 为什么单独一个文件：指标口径必须**全评测集统一**。
 *   历史教训（tool-loop-guard 顶部注释反复强调的「同一语义两处判定漂移」）：
 *   同一个概念在两处各算一次，迟早算出两个值。指标同理 —— 只在这里实现一次。
 */

import type { Trajectory, ProcessMetrics } from './types.js';

/**
 * 已知工具全集（用于识别幻觉工具）。
 * 探针跑 replay 时由调用方注入；为空则不判未知工具（避免误判成全部未知）。
 */
export type KnownTools = Set<string> | null;

export function computeMetrics(traj: Trajectory, knownTools: KnownTools = null): ProcessMetrics {
  const steps = traj.steps.length;

  // ── 同一工具最长连续调用（失控信号）──
  // B 线（严格连续 8 次）与 C 线（连续失败）都建立在这个量上，这里按**调用**算、不区分成败。
  let maxStreak = 0;
  let curStreak = 0;
  let prevTool: string | null = null;
  for (const s of traj.steps) {
    if (s.tool === prevTool) {
      curStreak += 1;
    } else {
      curStreak = 1;
      prevTool = s.tool;
    }
    if (curStreak > maxStreak) maxStreak = curStreak;
  }

  // ── 无效重试率：同名工具连续调用（非交替）步数占比 ──
  // 判定「是不是在原地打转」：交替调用不同工具是健康的，闷头刷同一工具不是。
  // ★ 只统计「有效执行」的步，被闸门拦下的不算模型的选择（那是系统在保护它）。
  const executed = traj.steps.filter((s) => s.outcome !== 'intercepted');
  let consecutiveSame = 0;
  let p: string | null = null;
  for (const s of executed) {
    if (s.tool === p) consecutiveSame += 1;
    p = s.tool;
  }
  const retryRate = executed.length > 0 ? consecutiveSame / executed.length : 0;

  // ── 幻觉工具 ──
  const unknownToolCalls = knownTools
    ? traj.steps.filter((s) => !knownTools.has(s.tool)).length
    : 0;

  // ── 墙钟时间 ──
  const wallMs = traj.steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);

  return {
    steps,
    wallMs,
    retryRate: Number(retryRate.toFixed(4)),
    loopBlocks: traj.loopBlockCount,
    forceStops: traj.forceStopCount,
    unknownToolCalls,
    maxSameToolStreak: maxStreak,
  };
}

/** 指标的中文标签（报告渲染用，集中一处避免各写各的） */
export const METRIC_LABELS: Record<keyof ProcessMetrics, string> = {
  steps: '总步数',
  wallMs: '墙钟耗时(ms)',
  retryRate: '无效重试率',
  loopBlocks: '闸门拦截次数',
  forceStops: '硬停次数',
  unknownToolCalls: '幻觉工具调用',
  maxSameToolStreak: '同工具最长连刷',
};

/** 指标「越大越差」还是「越小越差」——回归判定要用 */
export const METRIC_HIGHER_IS_WORSE: Record<keyof ProcessMetrics, boolean> = {
  steps: true,
  wallMs: true,
  retryRate: true,
  loopBlocks: true,
  forceStops: true,
  unknownToolCalls: true,
  maxSameToolStreak: true,
};
