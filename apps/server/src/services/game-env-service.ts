// 人机共用训练环境（对标 Game-Anything 的 ga.json + Gymnasium 环境契约 + ga arena）。
//
// 自研、免迁移：环境声明写在工程内 design/env.json（文件，非 DB），浏览器玩与无头训练走同一份
// __yzGameTestHooks 规则。runAgentArena 用同一规则跑 random / greedy / informed 三种策略，
// 在“留出难度档”上比较胜率，证明“这套规则真的在奖励知识”（informed 必须显著胜过随机/贪心），
// 并给出 informed 胜率落在 20–80% 的有效训练难度区间（ga window 等价）。
//
// 不写 game_evidence 行（kind 受 SQL CHECK 约束），报告落 evidence/arena/report.json 供审计。
import type {
  GameArenaPolicyResult,
  GameArenaReport,
  GameEnvManifest,
  GameEvidenceDiagnostic,
} from '@yan-zhi/shared';
import { GameStoreError, getGameProject } from './game-project-store.js';
import { readProjectTextFile, writeProjectFiles } from './game-workspace-store.js';
import { gamePreviewServer } from '../plugins/game-studio/preview.js';
import {
  closeQaQuietly,
  qaDiagnosticCode,
  realPlaywrightLauncher,
  withProjectQaLock,
  type PlaytestLauncher,
  type QaRun,
  type QaTimeouts,
} from './game-qa-service.js';

const MAX_STEPS = 600;
const MASTERY_MIN = 0.15; // informed 相对最强基线在留出集上的最小净胜率差
const WINDOW_LOW = 0.2;
const WINDOW_HIGH = 0.8;

export interface GameEnvParseResult {
  ok: boolean;
  manifest: GameEnvManifest | null;
  diagnostics: GameEvidenceDiagnostic[];
}

function asActionId(value: unknown): string | number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) return value.trim();
  return null;
}

/** 解析并校验 design/env.json：任何字段非法都记诊断，绝不返回半合法 manifest。 */
export function parseGameEnvManifest(content: string): GameEnvParseResult {
  const diagnostics: GameEvidenceDiagnostic[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (error) {
    return { ok: false, manifest: null, diagnostics: [{ code: 'ENV_INVALID_JSON', message: `design/env.json 不是合法 JSON：${(error as Error).message}` }] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, manifest: null, diagnostics: [{ code: 'ENV_OBJECT_REQUIRED', message: '环境声明必须是 JSON 对象' }] };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) diagnostics.push({ code: 'ENV_VERSION_UNSUPPORTED', message: 'design/env.json version 必须为 1' });
  const goal = typeof obj.goal === 'string' ? obj.goal.trim() : '';
  if (!goal) diagnostics.push({ code: 'ENV_GOAL_REQUIRED', message: '环境声明必须包含 goal' });

  const actionSpace: GameEnvManifest['actionSpace'] = [];
  if (!Array.isArray(obj.actionSpace) || obj.actionSpace.length === 0) {
    diagnostics.push({ code: 'ENV_ACTION_SPACE_REQUIRED', message: '必须声明至少一个 actionSpace 动作' });
  } else {
    (obj.actionSpace as unknown[]).forEach((entry, index) => {
      const rec = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
      const id = asActionId(rec.id ?? entry);
      if (id === null) {
        diagnostics.push({ code: 'ENV_ACTION_ID_INVALID', message: `actionSpace[${index}] 缺少合法 id` });
        return;
      }
      actionSpace.push({ id, label: typeof rec.label === 'string' ? rec.label : undefined });
    });
  }

  const difficultyTiers: GameEnvManifest['difficultyTiers'] = [];
  if (!Array.isArray(obj.difficultyTiers) || obj.difficultyTiers.length === 0) {
    diagnostics.push({ code: 'ENV_TIERS_REQUIRED', message: '必须声明至少一个 difficultyTiers 难度档（带 seeds）' });
  } else {
    const seen = new Set<string>();
    (obj.difficultyTiers as unknown[]).forEach((entry, index) => {
      const rec = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
      const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : '';
      if (!id) {
        diagnostics.push({ code: 'ENV_TIER_ID_REQUIRED', message: `difficultyTiers[${index}] 缺少 id` });
        return;
      }
      if (seen.has(id)) diagnostics.push({ code: 'ENV_TIER_ID_DUPLICATE', message: `难度档 id 重复：${id}` });
      seen.add(id);
      const seeds = Array.isArray(rec.seeds)
        ? [...new Set((rec.seeds as unknown[]).map((s) => Math.floor(Number(s))).filter((s) => Number.isFinite(s) && s >= 0))]
        : [];
      if (!seeds.length) diagnostics.push({ code: 'ENV_TIER_SEEDS_REQUIRED', message: `难度档 ${id} 必须声明至少一个 seed` });
      difficultyTiers.push({ id, seeds });
    });
  }

  let split: GameEnvManifest['split'];
  if (obj.split && typeof obj.split === 'object') {
    const sp = obj.split as Record<string, unknown>;
    const train = Array.isArray(sp.train) ? sp.train.filter((x): x is string => typeof x === 'string') : [];
    const heldout = Array.isArray(sp.heldout) ? sp.heldout.filter((x): x is string => typeof x === 'string') : [];
    split = { train, heldout };
    const tierIds = new Set(difficultyTiers.map((t) => t.id));
    for (const tid of [...train, ...heldout]) {
      if (!tierIds.has(tid)) diagnostics.push({ code: 'ENV_SPLIT_UNKNOWN_TIER', message: `split 引用了未声明的难度档：${tid}` });
    }
  }

  const observationFields = Array.isArray(obj.observationFields)
    ? obj.observationFields.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : undefined;

  const manifest: GameEnvManifest = {
    version: 1,
    goal,
    actionSpace,
    observationFields,
    difficultyTiers,
    split,
    deterministic: typeof obj.deterministic === 'boolean' ? obj.deterministic : true,
  };
  return { ok: diagnostics.length === 0, manifest: diagnostics.length === 0 ? manifest : null, diagnostics };
}

export function readGameEnvManifest(projectId: string): GameEnvManifest {
  let content: string;
  try {
    content = readProjectTextFile(projectId, 'design/env.json');
  } catch {
    throw new GameStoreError('ENV_MANIFEST_MISSING', '工程缺少 design/env.json，无法作为训练环境运行 Agent 擂台');
  }
  const parsed = parseGameEnvManifest(content);
  if (!parsed.manifest || !parsed.ok) {
    throw new GameStoreError('ENV_MANIFEST_INVALID', parsed.diagnostics.map((d) => d.message).join('；'), { details: { diagnostics: parsed.diagnostics } });
  }
  return parsed.manifest;
}

function episodeScript(strategy: 'random' | 'greedy' | 'informed', actionValues: Array<string | number>, seed: number): string {
  return `
    (() => {
      const h = window.__yzGameTestHooks;
      if (!h || typeof h.reset !== 'function' || typeof h.step !== 'function' || typeof h.getState !== 'function') return { __unsupported: true };
      const ACT = ${JSON.stringify(actionValues)};
      const term = (s) => {
        if (!s) return false;
        const k = String(s.status || s.outcome || '').toLowerCase();
        if (k && k !== 'playing' && k !== 'running') return true;
        return s.resolved === true || typeof s.won === 'boolean';
      };
      const cls = (s) => {
        if (!s) return 'unknown';
        const k = String(s.status || s.outcome || '').toLowerCase();
        if (['won','win','success','pass','cleared'].includes(k) || s.won === true) return 'won';
        if (['lost','lose','fail','failed','dead','gameover','game_over'].includes(k) || s.won === false) return 'lost';
        return k || 'unknown';
      };
      let r = (${seed} ^ 0x9e3779b9) >>> 0; if (!r) r = 1;
      const rand = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
      h.reset(${seed});
      let st = h.getState();
      let noInformed = false;
      for (let i = 0; i < ${MAX_STEPS}; i++) {
        if (term(st)) break;
        let a;
        if (${JSON.stringify(strategy)} === 'informed') {
          if (typeof h.nextAction !== 'function') { noInformed = true; break; }
          a = h.nextAction({ strategy: 'informed' });
        } else if (${JSON.stringify(strategy)} === 'greedy') {
          a = ACT[0];
        } else {
          a = ACT[Math.floor(rand() * ACT.length)];
        }
        if (a == null) break;
        h.step(a);
        st = h.getState();
      }
      return noInformed ? { __noInformed: true } : { outcome: cls(st) };
    })()
  `;
}

export interface RunArenaInput {
  projectId: string;
  launcher?: PlaytestLauncher;
  timeouts?: QaTimeouts;
}

function tierSeeds(manifest: GameEnvManifest, ids: string[]): number[] {
  const out: number[] = [];
  for (const id of ids) {
    const tier = manifest.difficultyTiers.find((t) => t.id === id);
    if (tier) out.push(...tier.seeds);
  }
  return out;
}

function winRate(outcomes: string[]): number {
  return outcomes.length ? outcomes.filter((o) => o === 'won').length / outcomes.length : 0;
}

export function runAgentArena(input: RunArenaInput): Promise<GameArenaReport> {
  return withProjectQaLock(input.projectId, 'arena', (qa) => runArenaLocked(input, qa), input.timeouts);
}

async function runArenaLocked(input: RunArenaInput, qa: QaRun): Promise<GameArenaReport> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);

  const pending = (code: string, message: string): GameArenaReport => ({
    version: 1, projectId: project.id, revision: project.currentRevision, generatedAt: Date.now(),
    status: 'pending', mastery: 0, masteryConfirmed: false, difficultyWindow: [], policies: [],
    diagnostics: [{ code, message }],
  });

  let manifest: GameEnvManifest;
  try {
    manifest = readGameEnvManifest(project.id);
  } catch (error) {
    const typed = error as GameStoreError;
    return pending(typed.code || 'ENV_MANIFEST_INVALID', typed.message || '环境声明不可用');
  }

  const actionValues = manifest.actionSpace.map((a) => a.id);
  const split = manifest.split ?? { train: manifest.difficultyTiers.map((t) => t.id), heldout: [] };
  const trainSeeds = tierSeeds(manifest, split.train);
  const heldoutSeeds = tierSeeds(manifest, split.heldout);
  if (!trainSeeds.length) return pending('ENV_NO_TRAIN_SEEDS', '训练难度档未声明任何 seed，无法运行擂台。');

  const preview = await gamePreviewServer.ensureRunning();
  const url = `${preview.origin}/p/${project.id}/?rev=${project.currentRevision}`;
  const diagnostics: GameEvidenceDiagnostic[] = [];
  let browser: Awaited<ReturnType<PlaytestLauncher['launch']>> | undefined;

  const runPolicy = async (strategy: 'random' | 'greedy' | 'informed', seeds: number[]): Promise<{ outcomes: string[]; unsupported: boolean; noInformed: boolean }> => {
    const outcomes: string[] = [];
    let unsupported = false;
    let noInformed = false;
    for (const seed of seeds) {
      const res = await qa.guard('evaluate', page!.evaluate<{ outcome?: string; __unsupported?: boolean; __noInformed?: boolean }>(episodeScript(strategy, actionValues, seed)));
      if (res?.__unsupported) { unsupported = true; break; }
      if (res?.__noInformed) { noInformed = true; break; }
      outcomes.push(String(res?.outcome || 'unknown'));
    }
    return { outcomes, unsupported, noInformed };
  };

  let page: Awaited<ReturnType<NonNullable<typeof browser>['newPage']>> | undefined;
  let policies: GameArenaPolicyResult[] = [];
  let informedHeld = 0;
  let baselineHeld = 0;
  let informedUnavailable = false;
  let windowTiers: string[] = [];

  try {
    browser = await qa.guard('browser-launch', (input.launcher ?? realPlaywrightLauncher).launch());
    page = await qa.guard(
      'new-page',
      browser.newPage(project.orientation === 'portrait' ? { width: 390, height: 844 } : { width: 1280, height: 720 }),
    );
    await qa.guard('goto', page.goto(url));

    for (const strategy of ['random', 'greedy', 'informed'] as const) {
      const train = await runPolicy(strategy, trainSeeds);
      if (train.unsupported) {
        diagnostics.push({ code: 'ENV_HOOKS_MISSING', message: '游戏未暴露基础测试钩子（reset/step/getState），无法作为训练环境运行。' });
        return { ...pending('ENV_HOOKS_MISSING', '游戏未暴露基础测试钩子，无法运行擂台。'), revision: project.currentRevision };
      }
      const held = heldoutSeeds.length ? await runPolicy(strategy, heldoutSeeds) : { outcomes: [] as string[], unsupported: false, noInformed: false };
      const informedBlocked = strategy === 'informed' && (train.noInformed || held.noInformed);
      if (informedBlocked) { informedUnavailable = true; continue; }
      policies.push({
        policy: strategy,
        trainWinRate: winRate(train.outcomes),
        heldoutWinRate: winRate(held.outcomes),
        episodes: train.outcomes.length + held.outcomes.length,
      });
      if (strategy === 'informed') informedHeld = winRate(held.outcomes);
      else baselineHeld = Math.max(baselineHeld, winRate(held.outcomes));
    }

    // ga window 等价：informed（缺则 greedy）在各训练档的胜率落在有效区间的档
    const windowPolicy: 'random' | 'greedy' | 'informed' = informedUnavailable ? 'greedy' : 'informed';
    for (const tierId of (split.train.length ? split.train : manifest.difficultyTiers.map((t) => t.id))) {
      const tierSeedList = tierSeeds(manifest, [tierId]);
      if (!tierSeedList.length) continue;
      const r = await runPolicy(windowPolicy, tierSeedList);
      if (r.unsupported || r.noInformed) continue;
      const rate = winRate(r.outcomes);
      if (rate >= WINDOW_LOW && rate <= WINDOW_HIGH) windowTiers.push(tierId);
    }
  } catch (error) {
    diagnostics.push({ code: qaDiagnosticCode('arena', error, 'ARENA_FAILED'), message: `擂台运行失败：${(error as Error)?.message ?? String(error)}`.slice(0, 500) });
    if (page) await closeQaQuietly(() => page!.close());
    await closeQaQuietly(() => browser?.close());
    return { version: 1, projectId: project.id, revision: project.currentRevision, generatedAt: Date.now(), status: 'pending', mastery: 0, masteryConfirmed: false, difficultyWindow: [], policies, diagnostics };
  }
  if (page) await closeQaQuietly(() => page.close());
  await closeQaQuietly(() => browser?.close());

  const mastery = Number((informedHeld - baselineHeld).toFixed(4));
  let status: GameArenaReport['status'];
  if (informedUnavailable) {
    status = 'pending';
    diagnostics.push({ code: 'ARENA_NEEDS_NEXTACTION', message: '游戏未提供 informed 策略（nextAction），只能给出基线胜率，无法判定可训练性。' });
  } else if (!heldoutSeeds.length) {
    status = 'pending';
    diagnostics.push({ code: 'ARENA_NO_HELDOUT', message: '未声明 heldout 留出难度档，无法测泛化（mastery）；只跑换种子不足以证明学会。' });
  } else if (mastery >= MASTERY_MIN) {
    status = 'passed';
  } else {
    status = 'failed';
    diagnostics.push({ code: 'ARENA_NOT_TRAINABLE', message: `留出集上 informed 胜率 ${informedHeld.toFixed(2)} 未明显胜过最强基线 ${baselineHeld.toFixed(2)}（净差需 ≥ ${MASTERY_MIN}）：规则可能没有奖励知识。` });
  }

  const report: GameArenaReport = {
    version: 1,
    projectId: project.id,
    revision: project.currentRevision,
    generatedAt: Date.now(),
    status,
    mastery,
    masteryConfirmed: status === 'passed',
    difficultyWindow: windowTiers,
    policies,
    diagnostics,
  };
  writeProjectFiles(project.id, [{ path: 'evidence/arena/report.json', content: `${JSON.stringify(report, null, 2)}\n` }]);
  return report;
}
