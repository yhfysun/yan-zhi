/**
 * 评测运行器（2026-12-12 · 评测体系 P0）
 *
 * ★ 职责边界很窄：拿轨迹 → 算指标 → 跑探针 → 算分 → 判回归。
 *   **不做**任何"智能"判断（不调模型、不打分评语）—— 评测一旦混入模型主观判断，
 *   就没法回归、没法在 CI 里跑、没法做 A/B 消融。
 *
 * ★ 评分口径：
 *   - 每个 rubric 内：探针通过率 = 通过数 / 总数
 *   - 用例得分 = Σ(维度通过率 × 权重) × 100
 *   - **outcome 层与 process 层分开报告**（不合并成一个数）——
 *     10-15 报告那句「completed 但过程质量崩了」说明这两个维度会背离，
 *     合并成一个加权分会把问题藏起来。
 */

import { computeMetrics, METRIC_LABELS, METRIC_HIGHER_IS_WORSE } from './metrics.js';
import { evaluateProbe } from './probes.js';
import type { EvalCase, CaseResult, Trajectory, ProcessMetrics } from './types.js';

/** 已知工具全集（用于识别幻觉工具）；replay 模式下可从用例 toolDefs 推 */
function knownToolsOf(c: EvalCase): Set<string> | null {
  if (!c.toolDefs) return null;
  return new Set(Object.keys(c.toolDefs));
}

/** 取轨迹：replay 优先走 replayRun，其次 fixture；live 模式由外部注入 */
function resolveTrajectory(c: EvalCase, injected?: Trajectory): Trajectory | null {
  if (injected) return injected;
  if (c.replayRun) return c.replayRun();
  if (c.fixture && typeof c.fixture === 'object') return c.fixture;
  return null;
}

export function runCase(c: EvalCase, injected?: Trajectory): CaseResult {
  let traj: Trajectory | null = null;
  try {
    traj = resolveTrajectory(c, injected);
  } catch (e) {
    return {
      caseId: c.id, group: c.group, title: c.title, score: 0,
      rubricResults: [], metrics: emptyMetrics(),
      regressed: false,
      error: `轨迹生成失败：${e instanceof Error ? e.message : String(e)}`,
    };
  }

  if (!traj) {
    return {
      caseId: c.id, group: c.group, title: c.title, score: 0,
      rubricResults: [], metrics: emptyMetrics(),
      regressed: false,
      error: '用例既无 replayRun 也无 fixture/注入轨迹（live 模式需外部驱动）',
    };
  }

  const metrics = computeMetrics(traj, knownToolsOf(c));

  const rubricResults = c.rubrics.map((r) => {
    const probes = r.probes.map((p) => {
      let res;
      try {
        res = evaluateProbe(p, traj!, metrics);
      } catch (e) {
        res = { pass: false, actual: `探针执行异常`, detail: e instanceof Error ? e.message : String(e) };
      }
      return { name: p.name, describe: p.describe, pass: res.pass, actual: res.actual, detail: res.detail };
    });
    const passed = probes.filter((p) => p.pass).length;
    return {
      name: r.name,
      layer: r.layer,
      weight: r.weight,
      ratio: probes.length ? passed / probes.length : 0,
      probes,
    };
  });

  const weightSum = c.rubrics.reduce((a, r) => a + r.weight, 0);
  const score = weightSum > 0
    ? (rubricResults.reduce((a, r) => a + r.ratio * r.weight, 0) / weightSum) * 100
    : 0;

  // ── 基线回归判定 ──
  let regressed = false;
  let regressNote: string | undefined;
  if (c.baseline?.metric) {
    const key = c.baseline.metric as keyof ProcessMetrics;
    const now = metrics[key];
    const base = c.baseline.value;
    if (typeof now === 'number' && typeof base === 'number') {
      // 「越大越差」的指标：超过基线即回归。forceStops 这类「越大越差」，
      // 但 C1 的基线是"事故时的 4 次硬停"——现在 0 次才是修好，
      // 所以只有当**现在比基线更差**才算回归。
      if (METRIC_HIGHER_IS_WORSE[key] && now > base) {
        regressed = true;
        regressNote = `${METRIC_LABELS[key]} ${now} 超过历史基线 ${base}（${c.baseline.observed}）`;
      }
    }
  }

  return {
    caseId: c.id, group: c.group, title: c.title,
    score: Number(score.toFixed(1)),
    rubricResults, metrics, regressed, regressNote,
  };
}

function emptyMetrics(): ProcessMetrics {
  return {
    steps: 0, wallMs: 0, retryRate: 0, loopBlocks: 0,
    forceStops: 0, unknownToolCalls: 0, maxSameToolStreak: 0,
  };
}

/** 跑一组用例 */
export function runSuite(cases: EvalCase[], injected?: Map<string, Trajectory>): CaseResult[] {
  return cases.map((c) => runCase(c, injected?.get(c.id)));
}

// ───────────────────────────────────────────────────────────────────────
// 报告渲染（文本，供 CLI 直接输出）
// ───────────────────────────────────────────────────────────────────────

export function renderReport(results: CaseResult[]): string {
  const lines: string[] = [];
  const ok = results.filter((r) => !r.error);
  const avg = ok.length ? ok.reduce((a, r) => a + r.score, 0) / ok.length : 0;

  lines.push('# 智能体评测报告');
  lines.push('');
  lines.push(`用例数 ${results.length} ｜ 平均得分 **${avg.toFixed(1)}** ｜ 回归告警 ${results.filter((r) => r.regressed).length} 条 ｜ 执行失败 ${results.filter((r) => r.error).length} 条`);
  lines.push('');

  // 分层汇总：outcome vs process 分开看（两者会背离，合并会藏问题）
  for (const layer of ['outcome', 'process'] as const) {
    const all = results.flatMap((r) => r.rubricResults.filter((x) => x.layer === layer));
    if (all.length === 0) continue;
    const pass = all.reduce((a, x) => a + x.ratio * x.weight, 0);
    const wsum = all.reduce((a, x) => a + x.weight, 0);
    const pct = wsum > 0 ? (pass / wsum) * 100 : 0;
    lines.push(`- **${layer === 'outcome' ? '结果判据' : '过程判据'}** 加权通过率：${pct.toFixed(1)}%（${all.length} 个维度）`);
  }
  lines.push('');

  for (const r of results) {
    const mark = r.error ? '⚠️' : r.regressed ? '🔴' : r.score >= 100 ? '✅' : r.score >= 60 ? '🟡' : '❌';
    lines.push(`## ${mark} ${r.caseId} · ${r.title}　${r.score} 分`);
    if (r.error) {
      lines.push('');
      lines.push(`> 执行失败：${r.error}`);
      lines.push('');
      continue;
    }
    if (r.regressed) lines.push('', `> 🔴 **回归**：${r.regressNote}`);
    lines.push('');

    const m = r.metrics;
    lines.push(
      `指标：步数 ${m.steps} ｜ 耗时 ${m.wallMs}ms ｜ 重试率 ${(m.retryRate * 100).toFixed(1)}% ｜ ` +
      `闸门拦截 ${m.loopBlocks} ｜ 硬停 ${m.forceStops} ｜ 同工具最长连刷 ${m.maxSameToolStreak}`,
    );
    lines.push('');

    for (const rub of r.rubricResults) {
      lines.push(`**${rub.name}**（${rub.layer === 'outcome' ? '结果' : '过程'}，权重 ${rub.weight}）　${(rub.ratio * 100).toFixed(0)}%`);
      for (const p of rub.probes) {
        lines.push(`- ${p.pass ? '✅' : '❌'} ${p.name} — ${p.actual}`);
        if (!p.pass) {
          lines.push(`  - 期望：${p.describe}`);
          if (p.detail) lines.push(`  - 详情：${p.detail}`);
        }
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}
