/**
 * 用例集自检（2026-12-12）
 *
 * ★ 为什么需要它：live 模式用例在没有 LLM/浏览器环境时跑不起来，
 *   如果只靠「跑一遍」来发现定义错误，那些用例的错误会一直藏着。
 *   自检让用例集本身在任何环境下都能被验证 —— 权重和、探针字段、ID 唯一性、模式一致性。
 *
 * ★ 自检失败是**硬错误**（exit 1）：定义错的用例比没有用例更危险，
 *   因为它会给出看起来可信的假分数。
 */

import type { EvalCase, Probe } from './types.js';

export interface ValidationIssue {
  caseId: string;
  level: 'error' | 'warn';
  message: string;
}

/** 各探针 kind 必填字段 */
const REQUIRED_FIELDS: Record<Probe['kind'], Array<keyof Probe>> = {
  tool_call_count: ['tool', 'expected'],
  no_repeat: ['tool'],
  sequence: ['expected'],
  field_present: ['expected'],
  metric_threshold: ['expected', 'tool'],
  final_status: ['expected'],
  custom: ['check'],
};

const VALID_METRICS = new Set([
  'steps', 'wallMs', 'retryRate', 'loopBlocks', 'forceStops', 'unknownToolCalls', 'maxSameToolStreak',
]);

export function validateCases(cases: EvalCase[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();

  for (const c of cases) {
    // ── ID 唯一 ──
    if (seen.has(c.id)) issues.push({ caseId: c.id, level: 'error', message: `用例 ID 重复：${c.id}` });
    seen.add(c.id);

    // ── 必填字段 ──
    for (const f of ['title', 'source', 'failureMode'] as const) {
      if (!c[f] || !String(c[f]).trim()) {
        issues.push({ caseId: c.id, level: 'error', message: `缺必填字段 ${f}` });
      }
    }

    // ── 模式一致性 ──
    if (c.mode === 'replay' && !c.replayRun && !c.fixture) {
      issues.push({ caseId: c.id, level: 'error', message: 'replay 用例既无 replayRun 也无 fixture' });
    }
    if (c.mode === 'live' && !c.task) {
      issues.push({ caseId: c.id, level: 'error', message: 'live 用例缺 task 描述' });
    }
    if (c.mode === 'live' && !c.requires?.length) {
      issues.push({ caseId: c.id, level: 'warn', message: 'live 用例未声明 requires（无法判断环境是否齐备）' });
    }

    // ── 权重和 = 1 ──
    if (c.rubrics.length === 0) {
      issues.push({ caseId: c.id, level: 'error', message: '没有任何 rubric' });
    } else {
      const sum = c.rubrics.reduce((a, r) => a + r.weight, 0);
      if (Math.abs(sum - 1) > 0.001) {
        issues.push({ caseId: c.id, level: 'error', message: `rubric 权重和 = ${sum.toFixed(3)}，应为 1` });
      }
    }

    // ── 探针字段 ──
    for (const r of c.rubrics) {
      if (r.probes.length === 0) {
        issues.push({ caseId: c.id, level: 'error', message: `rubric「${r.name}」没有任何探针` });
      }
      for (const p of r.probes) {
        for (const f of REQUIRED_FIELDS[p.kind] ?? []) {
          if (p[f] === undefined || p[f] === null || p[f] === '') {
            issues.push({ caseId: c.id, level: 'error', message: `探针「${p.name}」(kind=${p.kind}) 缺字段 ${String(f)}` });
          }
        }
        if (!p.describe?.trim()) {
          issues.push({ caseId: c.id, level: 'warn', message: `探针「${p.name}」缺 describe（报告里会看不出期望）` });
        }
        // metric_threshold 的 expected 必须是合法指标名
        if (p.kind === 'metric_threshold' && !VALID_METRICS.has(String(p.expected))) {
          issues.push({
            caseId: c.id,
            level: 'error',
            message: `探针「${p.name}」的 expected="${String(p.expected)}" 不是合法指标名`,
          });
        }
      }
    }

    // ── 基线指标名合法 ──
    if (c.baseline?.metric && !VALID_METRICS.has(c.baseline.metric)) {
      issues.push({ caseId: c.id, level: 'error', message: `baseline.metric="${c.baseline.metric}" 不是合法指标名` });
    }
    if (c.baseline && !c.baseline.observed?.trim()) {
      issues.push({ caseId: c.id, level: 'warn', message: 'baseline 缺 observed 描述' });
    }
  }

  return issues;
}

/** 渲染自检结果 */
export function renderValidation(issues: ValidationIssue[], total: number): string {
  const errors = issues.filter((i) => i.level === 'error');
  const warns = issues.filter((i) => i.level === 'warn');
  const lines: string[] = [];
  lines.push(`# 用例集自检`);
  lines.push('');
  lines.push(`用例总数 ${total} ｜ 错误 ${errors.length} ｜ 警告 ${warns.length}`);
  lines.push('');
  if (errors.length) {
    lines.push('## ❌ 错误（必须修）');
    for (const e of errors) lines.push(`- **${e.caseId}**：${e.message}`);
    lines.push('');
  }
  if (warns.length) {
    lines.push('## ⚠️ 警告');
    for (const w of warns) lines.push(`- **${w.caseId}**：${w.message}`);
    lines.push('');
  }
  if (!errors.length && !warns.length) lines.push('✅ 全部通过');
  return lines.join('\n');
}
