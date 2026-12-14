// 公平性（占优捷径）与新手可懂度检查 —— 对标 Game-Anything 六道验收的 fair / beginner 两项。
//
// 设计取舍：
// - 只用“基础钩子” window.__yzGameTestHooks{reset,step,getState}，因此对弹幕等数值输入模板通用；
//   钩子缺失时如实返回 pending，绝不冒充通过。
// - 不写 game_evidence 行（表 kind 有 SQL CHECK 约束，扩枚举需重建既有库），改为落报告/截图产物，
//   由聚合验收 readGameVerification 统一呈现。
import type { GameEvidenceDiagnostic } from '@yan-zhi/shared';
import { GameStoreError, getGameProject } from './game-project-store.js';
import { writeProjectFiles } from './game-workspace-store.js';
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

export type FairnessStatus = 'passed' | 'failed' | 'pending';

export interface FairnessResult {
  id: 'fair';
  status: FairnessStatus;
  /** 每个固定输入在各 seed 下归一化后的终局分类 */
  grid: Array<{ input: number; seed: number; outcome: string }>;
  diagnostics: GameEvidenceDiagnostic[];
  reportPath?: string;
}

export interface BeginnerResult {
  id: 'beginner';
  status: FairnessStatus;
  artifacts: string[];
  diagnostics: GameEvidenceDiagnostic[];
}

export interface CheckInput {
  projectId: string;
  seeds?: number[];
  inputs?: number[];
  launcher?: PlaytestLauncher;
  timeouts?: QaTimeouts;
}

/** 与 groundTruth 保持同一“胜负分类”口径，避免同义措辞误判。 */
function outcomeClass(state: Record<string, unknown> | null): string {
  if (!state) return 'unknown';
  const raw = String(state.status || state.outcome || '').toLowerCase();
  if (raw === 'won' || raw === 'win' || raw === 'success' || raw === 'pass' || raw === 'cleared') return 'won';
  if (raw === 'lost' || raw === 'lose' || raw === 'fail' || raw === 'failed' || raw === 'dead' || raw === 'gameover' || raw === 'game_over') return 'lost';
  if (typeof state.won === 'boolean') return state.won ? 'won' : 'lost';
  if (state.resolved === true) return 'resolved';
  return raw || 'unknown';
}

function normalizeList(values: number[] | undefined, fallback: number[]): number[] {
  const src = Array.isArray(values) && values.length ? values : fallback;
  return [...new Set(src.map((v) => Math.floor(Number(v))).filter((v) => Number.isFinite(v)))].slice(0, 8);
}

function fixedInputScript(seed: number, input: number): string {
  return `
    (() => {
      const h = window.__yzGameTestHooks;
      if (!h || typeof h.reset !== 'function' || typeof h.step !== 'function' || typeof h.getState !== 'function') {
        return { __unsupported: true };
      }
      h.reset(${seed});
      let st = h.getState();
      const term = (s) => {
        if (!s) return false;
        const k = String(s.status || s.outcome || '').toLowerCase();
        if (k && k !== 'playing' && k !== 'running') return true;
        return s.resolved === true || typeof s.won === 'boolean';
      };
      for (let i = 0; i < ${MAX_STEPS}; i++) {
        if (term(st)) break;
        h.step(${input});
        st = h.getState();
      }
      return st || {};
    })()
  `;
}

export function runFairnessCheck(input: CheckInput): Promise<FairnessResult> {
  return withProjectQaLock(input.projectId, 'fairness', (qa) => runFairnessLocked(input, qa), input.timeouts);
}

async function runFairnessLocked(input: CheckInput, qa: QaRun): Promise<FairnessResult> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  const seeds = normalizeList(input.seeds, [42, 143]);
  const inputs = normalizeList(input.inputs, [0, 1, 2]);

  const preview = await gamePreviewServer.ensureRunning();
  const url = `${preview.origin}/p/${project.id}/?rev=${project.currentRevision}`;
  let browser: Awaited<ReturnType<PlaytestLauncher['launch']>> | undefined;
  const grid: FairnessResult['grid'] = [];
  const diagnostics: GameEvidenceDiagnostic[] = [];

  try {
    browser = await qa.guard('browser-launch', (input.launcher ?? realPlaywrightLauncher).launch());
    const page = await qa.guard(
      'new-page',
      browser.newPage(project.orientation === 'portrait' ? { width: 390, height: 844 } : { width: 1280, height: 720 }),
    );
    try {
      await qa.guard('goto', page.goto(url));
      for (const seed of seeds) {
        for (const inp of inputs) {
          const st = await qa.guard('evaluate', page.evaluate<Record<string, unknown>>(fixedInputScript(seed, inp)));
          if (st?.__unsupported) {
            return { id: 'fair', status: 'pending', grid: [], diagnostics: [
              { code: 'FAIRNESS_NO_HOOKS', message: '游戏未暴露基础测试钩子（reset/step/getState），无法自动判定占优捷径。' },
            ] };
          }
          grid.push({ input: inp, seed, outcome: outcomeClass(st) });
        }
      }
    } finally {
      await closeQaQuietly(() => page.close());
    }
  } catch (error) {
    diagnostics.push({
      code: qaDiagnosticCode('fairness', error, 'FAIRNESS_FAILED'),
      message: `公平性检查失败：${(error as Error)?.message ?? String(error)}`.slice(0, 500),
    });
    return { id: 'fair', status: 'pending', grid, diagnostics };
  } finally {
    await closeQaQuietly(() => browser?.close());
  }

  const classes = new Set(grid.map((cell) => cell.outcome));
  let status: FairnessStatus;
  if (classes.has('unknown') || classes.size === 0) {
    status = 'pending';
    diagnostics.push({ code: 'FAIRNESS_INCONCLUSIVE', message: '固定输入未能把游戏推进到明确终局，无法判定公平性（可能需要 nextAction/合法动作枚举钩子）。' });
  } else if (classes.size === 1 && classes.has('won')) {
    status = 'failed';
    diagnostics.push({ code: 'DOMINANT_STRATEGY', message: `所有固定输入都能获胜（${grid.map((c) => `${c.input}→${c.outcome}`).join(', ')}）：存在占优捷径，玩法缺乏真实决策空间。` });
  } else if (classes.size === 1) {
    status = 'failed';
    diagnostics.push({ code: 'NO_CLEAR_PATH', message: `所有固定输入结局一致（均为 ${[...classes][0]}），缺少“做对才赢”的可分辨路径。` });
  } else {
    status = 'passed';
  }

  const reportPath = 'evidence/fairness/report.json';
  writeProjectFiles(project.id, [{
    path: reportPath,
    content: `${JSON.stringify({ version: 1, projectId: project.id, revision: project.currentRevision, status, seeds, inputs, grid, diagnostics }, null, 2)}\n`,
  }]);
  return { id: 'fair', status, grid, diagnostics, reportPath };
}

const beginnerGuidanceScript = `
  (() => {
    const h = window.__yzGameTestHooks;
    const supports = Boolean(h && typeof h.reset === 'function' && typeof h.step === 'function' && typeof h.getState === 'function');
    let coldStartOk = false;
    if (supports) {
      try {
        h.reset(7);
        const before = JSON.stringify(h.getState());
        if (typeof h.nextAction === 'function') {
          const a = h.nextAction({ strategy: 'informed' });
          if (a != null) { h.step(a); coldStartOk = true; }
        } else {
          h.step(1);
          coldStartOk = JSON.stringify(h.getState()) !== before;
        }
      } catch { coldStartOk = false; }
    }
    return { supports, coldStartOk };
  })()
`;

export function runBeginnerCheck(input: CheckInput): Promise<BeginnerResult> {
  return withProjectQaLock(input.projectId, 'beginner', (qa) => runBeginnerLocked(input, qa), input.timeouts);
}

async function runBeginnerLocked(input: CheckInput, qa: QaRun): Promise<BeginnerResult> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  const preview = await gamePreviewServer.ensureRunning();
  const url = `${preview.origin}/p/${project.id}/?rev=${project.currentRevision}`;
  const diagnostics: GameEvidenceDiagnostic[] = [];
  const artifacts: string[] = [];
  let browser: Awaited<ReturnType<PlaytestLauncher['launch']>> | undefined;

  try {
    browser = await qa.guard('browser-launch', (input.launcher ?? realPlaywrightLauncher).launch());
    const page = await qa.guard(
      'new-page',
      browser.newPage(project.orientation === 'portrait' ? { width: 390, height: 844 } : { width: 1280, height: 720 }),
    );
    try {
      await qa.guard('goto', page.goto(url));
      await qa.guard('stabilize', page.waitForTimeout(1500));
      const firstLook = `evidence/beginner/${project.currentRevision}-first-look.png`;
      const shot = await qa.guard('screenshot', page.screenshot());
      writeProjectFiles(project.id, [{ path: firstLook, content: shot }]);
      artifacts.push(firstLook);

      const probe = await qa.guard('evaluate', page.evaluate<{ supports: boolean; coldStartOk: boolean }>(beginnerGuidanceScript));
      let status: FairnessStatus;
      if (!probe?.supports) {
        status = 'pending';
        diagnostics.push({ code: 'BEGINNER_NEEDS_REVIEW', message: '未暴露测试钩子，无法冷启动判定；已产出第一眼截图，交人工/视觉评审判断新手是否看得懂。' });
      } else if (probe.coldStartOk) {
        status = 'passed';
        diagnostics.push({ code: 'BEGINNER_COLD_START_OK', message: '冷启动即可由策略产出合法首步；仍建议用第一眼截图做人工确认。' });
      } else {
        status = 'pending';
        diagnostics.push({ code: 'BEGINNER_NEEDS_REVIEW', message: '冷启动首步无法确定，新手引导可能不足；见第一眼截图。' });
      }
      return { id: 'beginner', status, artifacts, diagnostics };
    } finally {
      await closeQaQuietly(() => page.close());
    }
  } catch (error) {
    diagnostics.push({
      code: qaDiagnosticCode('beginner', error, 'BEGINNER_FAILED'),
      message: `新手可懂度检查失败：${(error as Error)?.message ?? String(error)}`.slice(0, 500),
    });
    return { id: 'beginner', status: 'pending', artifacts, diagnostics };
  } finally {
    await closeQaQuietly(() => browser?.close());
  }
}
