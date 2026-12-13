/**
 * 评测 CLI 入口（2026-12-12）
 *
 * 用法：
 *   npx tsx apps/server/eval/run.ts              # 跑全部可执行用例（replay）
 *   npx tsx apps/server/eval/run.ts C            # 只跑 C 组
 *   npx tsx apps/server/eval/run.ts --validate   # 只做用例集自检（不需要任何环境）
 *   npx tsx apps/server/eval/run.ts --list       # 列出全部用例
 *   npx tsx apps/server/eval/run.ts C --json     # 输出 JSON（CI 消费）
 *
 * ★ 关于 live 模式：A/B/D/E/F/G 组需要 LLM 与浏览器环境，本 CLI **不驱动**它们，
 *   只做定义自检 + 报告"需外部驱动"。真实驱动由独立的 harness 负责
 *   （采集轨迹 → 注入 runner）。这样评测逻辑与环境解耦，CI 里也能跑自检。
 *
 * ★ 退出码：自检有 error / 用例回归 / 执行失败 → exit 1（可直接接 CI 门禁）。
 */

import { buildGroupA } from './cases/group-a.js';
import { buildGroupB } from './cases/group-b.js';
import { buildGroupC } from './cases/group-c.js';
import { buildGroupD } from './cases/group-d.js';
import { buildGroupE } from './cases/group-e.js';
import { buildGroupF } from './cases/group-f.js';
import { buildGroupG } from './cases/group-g.js';
import { runSuite, renderReport } from './runner.js';
import { validateCases, renderValidation } from './validate.js';
import { readLiveConfigFromEnv, collectLiveSuite } from './live-harness.js';
import type { EvalCase } from './types.js';

const BUILDERS: Record<string, () => EvalCase[]> = {
  A: buildGroupA,
  B: buildGroupB,
  C: buildGroupC,
  D: buildGroupD,
  E: buildGroupE,
  F: buildGroupF,
  G: buildGroupG,
};

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const groupArg = args.find((a) => !a.startsWith('--')) ?? '';
const tokens = groupArg ? groupArg.toUpperCase().split(',') : [];
const caseIds = new Set(tokens.filter((t) => /^[A-Z]\d+$/.test(t))); // 允许精确选例（A1,A4…），便于慢用例分批跑
const groupLetters = tokens.filter((t) => /^[A-Z]$/.test(t));

const cases: EvalCase[] = [];
if (caseIds.size) {
  for (const key of Object.keys(BUILDERS)) for (const cc of BUILDERS[key]()) if (caseIds.has(cc.id)) cases.push(cc);
} else {
  const groups = groupLetters.length ? groupLetters : Object.keys(BUILDERS);
  for (const g of groups) {
    const b = BUILDERS[g];
    if (!b) {
      console.error(`未知分组 ${g}（已实现：${Object.keys(BUILDERS).join(', ')}）`);
      process.exit(2);
    }
    cases.push(...b());
  }
}

// ── --list：列用例 ──
if (flags.has('--list')) {
  for (const c of cases) {
    console.log(`${c.id}\t${c.mode}\t${c.title}`);
  }
  process.exit(0);
}

// ── 自检（默认每次都跑，定义错误优先暴露）──
const issues = validateCases(cases);
const errors = issues.filter((i) => i.level === 'error');

if (flags.has('--validate')) {
  console.log(renderValidation(issues, cases.length));
  process.exit(errors.length ? 1 : 0);
}

if (errors.length) {
  console.error(renderValidation(issues, cases.length));
  console.error('\n用例定义有错误，先修再跑。');
  process.exit(1);
}

// ── 只跑 replay（live 需要外部驱动）──
const replayable = cases.filter((c) => c.mode === 'replay');
const liveOnly = cases.filter((c) => c.mode === 'live');

const results = runSuite(replayable);

// ── --live：真实驱动服务端智能体采集轨迹后判定（见 live-harness.ts 顶部的配额/污染红线）──
let liveResults: typeof results = [];
let liveNote: string | undefined;
if (flags.has('--live') && liveOnly.length) {
  const cfg = readLiveConfigFromEnv();
  if ('error' in cfg) {
    liveNote = `live 跳过：${cfg.error}`;
  } else if (!cfg.confirm) {
    liveNote = `live 跳过：未确认（YZ_EVAL_CONFIRM=1）。live 评测会向账号写入真实会话/消息并消耗上游 LLM 配额，须显式授权后再跑。`;
  } else {
    try {
      const injected = await collectLiveSuite(cfg, liveOnly);
      liveResults = runSuite(liveOnly, injected);
    } catch (e) {
      liveNote = `live 执行失败：${e instanceof Error ? e.message : String(e)}`;
    }
  }
}
const allResults = [...results, ...liveResults];

if (flags.has('--json')) {
  console.log(JSON.stringify({ results: allResults, liveSkipped: liveNote ? liveOnly.map((c) => c.id) : [], liveNote }, null, 2));
} else {
  console.log(renderReport(results));
  if (liveResults.length) console.log('\n' + renderReport(liveResults));
  if (liveNote) console.log(`\nℹ️ ${liveNote}`);
  else if (liveOnly.length && !flags.has('--live')) {
    console.log(`\n---\n⏭️ 跳过 ${liveOnly.length} 条 live 用例（需 --live 且配置真实模型）：${liveOnly.map((c) => c.id).join(', ')}`);
  }
  if (issues.length) {
    console.log(`\n⚠️ 用例集自检警告 ${issues.length} 条（无错误）`);
  }
}

const failed = allResults.some((r) => r.error || r.regressed);
process.exit(failed ? 1 : 0);
