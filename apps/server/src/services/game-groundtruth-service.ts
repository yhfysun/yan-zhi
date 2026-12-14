import { createHash } from 'node:crypto';
import type {
  GameEvidence,
  GameEvidenceDiagnostic,
  GameGroundTruthReport,
  GameGroundTruthRuleResult,
  GameKnowledgeMap,
  GameKnowledgeRule,
} from '@yan-zhi/shared';
import { getGameProject, GameStoreError, insertGameEvidence } from './game-project-store.js';
import { writeProjectFiles } from './game-workspace-store.js';
import {
  closeQaQuietly,
  qaDiagnosticCode,
  qaEvidenceStatus,
  realPlaywrightLauncher,
  withProjectQaLock,
  type PlaytestLauncher,
  type QaRun,
  type QaTimeouts,
} from './game-qa-service.js';
import { gamePreviewServer } from '../plugins/game-studio/preview.js';
import { readGameKnowledgeMap } from './game-knowledge-service.js';

const DEFAULT_SEEDS = [42, 143, 244] as const;
const MAX_STEPS = 600;
const MIN_GAP_RATIO = 0.05;

export interface RunGroundTruthInput {
  projectId: string;
  seed?: number;
  seeds?: number[];
  launcher?: PlaytestLauncher;
  /** 硬超时覆盖（测试与调用方按需收紧） */
  timeouts?: QaTimeouts;
}

interface HookSupport {
  hooks: boolean;
  nextAction: boolean;
  actionTags: boolean;
}

interface GroundTruthRun {
  score: number;
  status: string;
  tags: string[];
}

function normalizeSeeds(input: RunGroundTruthInput): number[] {
  const requested = Array.isArray(input.seeds) && input.seeds.length
    ? input.seeds
    : input.seed === undefined
      ? [...DEFAULT_SEEDS]
      : [input.seed, input.seed + 101, input.seed + 202];
  return [...new Set(requested
    .map((seed) => Math.floor(Number(seed)))
    .filter((seed) => Number.isFinite(seed) && seed >= 0))]
    .slice(0, 8);
}

function average(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort();
}

/** 归一化终局分类，只区分胜 / 负 / 其它，避免同义措辞被误判为“结局改变”。 */
function outcomeClass(status: string): string {
  const key = String(status || '').toLowerCase();
  if (key === 'won' || key === 'win' || key === 'success' || key === 'pass' || key === 'cleared') return 'won';
  if (key === 'lost' || key === 'lose' || key === 'fail' || key === 'failed' || key === 'dead' || key === 'gameover' || key === 'game_over') return 'lost';
  return key || 'unknown';
}

function policyScript(seed: number, strategy: 'informed' | 'misconception', ruleId?: string): string {
  return `
    (() => {
      const hooks = window.__yzGameTestHooks;
      hooks.reset(${seed});
      const tags = [];
      let state = hooks.getState?.() || null;
      for (let step = 0; step < ${MAX_STEPS}; step++) {
        if (state?.status && state.status !== 'playing') break;
        const action = hooks.nextAction({
          strategy: ${JSON.stringify(strategy)},
          ruleId: ${ruleId ? JSON.stringify(ruleId) : 'undefined'},
        });
        if (action == null) break;
        const actionTags = hooks.actionTags(action);
        if (Array.isArray(actionTags)) tags.push(...actionTags);
        hooks.step(action);
        state = hooks.getState?.() || null;
      }
      return {
        score: Number(state?.score ?? 0),
        status: String(state?.status || (state ? 'playing' : 'unknown')),
        tags,
      };
    })()
  `;
}

function failure(
  projectId: string,
  revision: number,
  inputHash: string,
  diagnostics: GameEvidenceDiagnostic[],
  status: GameEvidence['status'] = 'failed',
): GameEvidence {
  return insertGameEvidence({
    projectId,
    revision,
    kind: 'groundTruth',
    status,
    inputHash,
    diagnostics,
  });
}

export function runGroundTruth(input: RunGroundTruthInput): Promise<GameEvidence> {
  return withProjectQaLock(
    input.projectId,
    'groundTruth',
    (qa) => runGroundTruthLocked(input, qa),
    input.timeouts,
  );
}

async function runGroundTruthLocked(input: RunGroundTruthInput, qa: QaRun): Promise<GameEvidence> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);

  const seeds = normalizeSeeds(input);
  let knowledge: GameKnowledgeMap;
  try {
    knowledge = readGameKnowledgeMap(project.id);
  } catch (error) {
    const typed = error as GameStoreError;
    return failure(
      project.id,
      project.currentRevision,
      `knowledge-missing:${project.currentRevision}`,
      [{
        code: typed.code || 'GROUND_TRUTH_KNOWLEDGE_INVALID',
        message: typed.message || '知识规则表不可用',
      }],
    );
  }

  const skillRules = knowledge.rules.filter((rule) => rule.kind === 'skill');
  if (!skillRules.length) {
    return failure(
      project.id,
      project.currentRevision,
      `knowledge-no-skill:${project.currentRevision}`,
      [{ code: 'GROUND_TRUTH_SKILL_RULE_REQUIRED', message: '知识规则表没有 skill 规则，无法验证游戏中的判断' }],
    );
  }

  const diagnostics: GameEvidenceDiagnostic[] = [];
  const reportRules: GameGroundTruthRuleResult[] = [];
  const preview = await gamePreviewServer.ensureRunning();
  const url = `${preview.origin}/p/${project.id}/?rev=${project.currentRevision}`;
  let browser: Awaited<ReturnType<PlaytestLauncher['launch']>> | undefined;

  try {
    browser = await qa.guard(
      'browser-launch',
      (input.launcher ?? realPlaywrightLauncher).launch(),
    );
    const page = await qa.guard(
      'new-page',
      browser.newPage(
        project.orientation === 'portrait' ? { width: 390, height: 844 } : { width: 1280, height: 720 },
      ),
    );
    try {
      await qa.guard('goto', page.goto(url));
      const support = await qa.guard<HookSupport>('hook-probe', page.evaluate<HookSupport>(`
        (() => {
          const hooks = window.__yzGameTestHooks;
          return {
            hooks: Boolean(hooks),
            nextAction: typeof hooks?.nextAction === 'function',
            actionTags: typeof hooks?.actionTags === 'function',
          };
        })()
      `));
      if (!support.hooks || !support.nextAction || !support.actionTags) {
        return failure(
          project.id,
          project.currentRevision,
          `ground-truth-unsupported:${project.currentRevision}`,
          [{
            code: 'GROUND_TRUTH_UNSUPPORTED',
            message: '游戏未暴露 groundTruth 所需钩子：nextAction({strategy,ruleId}) 与 actionTags(action)',
          }],
        );
      }

      const informedBySeed = new Map<number, GroundTruthRun>();
      for (const seed of seeds) {
        informedBySeed.set(seed, await qa.guard(
          'evaluate',
          page.evaluate<GroundTruthRun>(policyScript(seed, 'informed')),
        ));
      }

      for (const rule of skillRules) {
        const misconceptionRuns: GroundTruthRun[] = [];
        for (const seed of seeds) {
          misconceptionRuns.push(await qa.guard(
            'evaluate',
            page.evaluate<GroundTruthRun>(policyScript(seed, 'misconception', rule.id)),
          ));
        }
        const informedRuns = seeds.map((seed) => informedBySeed.get(seed)!);
        const informedScore = average(informedRuns.map((run) => Number(run.score) || 0));
        const misconceptionScore = average(misconceptionRuns.map((run) => Number(run.score) || 0));
        const gapRatio = (informedScore - misconceptionScore) / Math.max(1, Math.abs(informedScore));
        const informedTags = unique(informedRuns.flatMap((run) => run.tags || []));
        const misconceptionTags = unique(misconceptionRuns.flatMap((run) => run.tags || []));
        const informedStatuses = informedRuns.map((run) => String(run.status || 'unknown'));
        const misconceptionStatuses = misconceptionRuns.map((run) => String(run.status || 'unknown'));
        // “决定性”要求违反规则的结局与遵守时不同（对齐 Game-Anything：删掉决定性规则，结局必须变）。
        // 用胜负分类比较，避免同一结局的措辞差异被误判。
        const decisive = informedStatuses.some((status, index) =>
          outcomeClass(status) !== outcomeClass(misconceptionStatuses[index] ?? 'unknown'),
        );
        const coverageMissing = !informedTags.includes(`${rule.id}:follow`)
          || !misconceptionTags.includes(`${rule.id}:violate`);
        const gapOk = gapRatio >= MIN_GAP_RATIO;
        const ruleDiagnostics: string[] = [];

        if (!informedTags.includes(`${rule.id}:follow`)) {
          ruleDiagnostics.push(`正确策略没有执行 ${rule.id}:follow`);
        }
        if (!misconceptionTags.includes(`${rule.id}:violate`)) {
          ruleDiagnostics.push(`误区策略没有执行 ${rule.id}:violate`);
        }
        if (!gapOk) {
          ruleDiagnostics.push(
            `误区策略得分 ${misconceptionScore.toFixed(1)}，正确策略 ${informedScore.toFixed(1)}，差距不足 ${Math.round(MIN_GAP_RATIO * 100)}%`,
          );
        } else if (!decisive) {
          ruleDiagnostics.push(
            `违反该规则后胜负结局没有改变（informed=${informedStatuses.join('/') || '—'} vs 误区=${misconceptionStatuses.join('/') || '—'}），该规则只是装饰`,
          );
        }
        const ruleOk = ruleDiagnostics.length === 0;
        if (!ruleOk) {
          const code = coverageMissing
            ? 'GROUND_TRUTH_COVERAGE_MISSING'
            : !gapOk
              ? 'GROUND_TRUTH_NO_ADVANTAGE'
              : 'GROUND_TRUTH_RULE_NOT_DECISIVE';
          diagnostics.push({ code, message: `${rule.id}：${ruleDiagnostics.join('；')}` });
        }
        reportRules.push({
          ruleId: rule.id,
          status: ruleOk ? 'passed' : 'failed',
          seeds,
          informedScore,
          misconceptionScore,
          gapRatio,
          informedTags,
          misconceptionTags,
          informedStatuses,
          misconceptionStatuses,
          decisive,
          diagnostics: ruleDiagnostics,
        });
      }

      const generatedAt = Date.now();
      const report: GameGroundTruthReport = {
        version: 1,
        projectId: project.id,
        revision: project.currentRevision,
        seed: seeds[0] || 42,
        generatedAt,
        ok: diagnostics.length === 0,
        rules: reportRules,
      };
      const reportPath = 'evidence/ground-truth/report.json';
      writeProjectFiles(project.id, [{
        path: reportPath,
        content: `${JSON.stringify(report, null, 2)}\n`,
      }]);
      return insertGameEvidence({
        projectId: project.id,
        revision: project.currentRevision,
        kind: 'groundTruth',
        status: report.ok ? 'passed' : 'failed',
        inputHash: createHash('sha256')
          .update(JSON.stringify({ revision: project.currentRevision, seeds, rules: knowledge.rules }))
          .digest('hex'),
        artifacts: [reportPath],
        diagnostics,
      });
    } finally {
      await closeQaQuietly(() => page.close());
    }
  } catch (error) {
    return failure(
      project.id,
      project.currentRevision,
      `ground-truth-failed:${project.currentRevision}`,
      [{
        code: qaDiagnosticCode('groundTruth', error, 'GROUND_TRUTH_FAILED'),
        message: `知识规则验证失败：${(error as Error)?.message ?? String(error)}`.slice(0, 800),
      }],
      qaEvidenceStatus(error),
    );
  } finally {
    await closeQaQuietly(() => browser?.close());
  }
}
