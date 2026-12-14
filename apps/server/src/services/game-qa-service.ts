// 游戏 QA 服务（tasks/game-studio-self-developed/plan.md Task 6.2 / 6.3 / 7.4 / 7.5）
//
// 无头试玩（playtest）：Playwright 无头 Chromium 加载隔离预览地址，
//   采集控制台错误 / 资源失败，按画幅设定视口并截图留证（evidence/playtest/）。
// 确定性仿真（simulate）：检测游戏暴露的测试钩子（window.__yzGameTestHooks），
//   有钩子按三档脚本驱动（reference 胜 / weak 弱 / idle 挂机败）并断言终局与确定性；
//   无钩子时如实返回"不支持仿真"（不冒充通过，plan.md §6 风险表约束）。
// 封面捕获（captureCover，Task 7.4）：从真实运行画面直接截取游戏 canvas，
//   不含浏览器边框/鼠标/调试面板；产物 assets/cover.png 绑定 revision 并登记素材许可。
// 预告片录制（recordTrailer，Task 7.5）：真实运行画面录制成视频段，
//   经 FFmpeg 转 H.264 MP4，ffprobe 验证可完整解码；产物 evidence/trailer/。
//
// Playwright 懒加载（与 browser.ts 同约定）；测试注入 mockLauncher/mockDeps 隔离真实浏览器。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GameEvidence } from '@yan-zhi/shared';
import { getGameProject, insertGameEvidence, GameStoreError, registerGameAsset } from './game-project-store.js';
import { writeProjectFiles } from './game-workspace-store.js';
import { gamePreviewServer } from '../plugins/game-studio/preview.js';

export interface PlaytestPage {
  goto(url: string): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
  evaluate<T = unknown>(expression: string): Promise<T>;
  consoleMessages(): Array<{ level: string; text: string }>;
  failedRequests(): Array<{ url: string; method: string }>;
  screenshot(): Promise<Buffer>;
  /** 直接截取页面主 canvas 元素（封面用，不含浏览器边框/鼠标）；无 canvas 返回 null */
  screenshotCanvas(): Promise<Buffer | null>;
  close(): Promise<void>;
}

export interface PlaytestLauncher {
  launch(): Promise<{
    newPage(viewport: { width: number; height: number }): Promise<PlaytestPage>;
    close(): Promise<void>;
  }>;
}

type PlaytestBrowser = Awaited<ReturnType<PlaytestLauncher['launch']>>;

/**
 * 无头浏览器启动（与 services/web-session-chat.ts 的系统浏览器回退策略一致）：
 * 优先 Playwright 自带 Chromium；用户机器常未执行 `playwright install chromium`，
 * 此时回退系统 Chrome / Edge channel。全部失败抛 BROWSER_MISSING（含安装指引），
 * 截图 / 预览 / 仿真 / 预告片录制共用。
 */
async function launchChromium(): Promise<import('playwright').Browser> {
  const { chromium } = await import('playwright');
  try {
    return await chromium.launch({ headless: true });
  } catch { /* Playwright Chromium 未安装 → 尝试系统浏览器 */ }
  for (const channel of ['chrome', 'msedge'] as const) {
    try {
      return await chromium.launch({ headless: true, channel });
    } catch { /* 换下一个 channel */ }
  }
  throw new GameStoreError(
    'BROWSER_MISSING',
    '无头浏览器不可用：请安装系统 Chrome/Edge，或在 apps/server 执行 `pnpm exec playwright install chromium`',
    { retryable: true },
  );
}

/** 真实 Playwright 启动器（懒加载，仅在运行时使用） */
export const realPlaywrightLauncher: PlaytestLauncher = {
  async launch() {
    const browser = await launchChromium();
    return {
      async newPage(viewport: { width: number; height: number }): Promise<PlaytestPage> {
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        const consoleMessages: Array<{ level: string; text: string }> = [];
        const failedRequests: Array<{ url: string; method: string }> = [];
        page.on('console', (msg) => {
          if (msg.type() === 'error' || msg.type() === 'warning') {
            consoleMessages.push({ level: msg.type(), text: msg.text() });
          }
        });
        page.on('pageerror', (err) => consoleMessages.push({ level: 'error', text: err.message }));
        page.on('requestfailed', (req) => failedRequests.push({ url: req.url(), method: req.method() }));
        page.on('response', (res) => {
          if (res.status() >= 400) failedRequests.push({ url: res.url(), method: res.request().method() });
        });
        return {
          async goto(url: string) {
            await page.goto(url, { waitUntil: 'load' });
            await page.waitForTimeout(1500); // 首帧渲染 + 桥上报窗口
          },
          async waitForTimeout(ms: number) {
            await page.waitForTimeout(ms);
          },
          async evaluate<T = unknown>(expression: string): Promise<T> {
            return page.evaluate<T>(expression);
          },
          consoleMessages: () => consoleMessages,
          failedRequests: () => failedRequests,
          async screenshot() {
            return page.screenshot();
          },
          async screenshotCanvas(): Promise<Buffer | null> {
            const canvas = page.locator('canvas').first();
            if ((await canvas.count()) === 0) return null;
            try {
              return await canvas.screenshot();
            } catch {
              return null;
            }
          },
          async close() {
            await context.close();
          },
        };
      },
      async close() {
        await browser.close();
      },
    };
  },
};


// ===== 生产化约束（Task 10.1）：同工程同时只允许一个 QA 重任务 =====
// 无头 Chromium 与 FFmpeg 都是重资源；同一工程并发跑两个 QA 任务会导致预览/录制互相污染。
// 锁同时是 QA job 注册表：运行中的任务可查询、可取消，超时或取消后必须释放锁。

export type QaJobKind = 'playtest' | 'simulate' | 'groundTruth' | 'cover' | 'trailer' | 'fairness' | 'beginner' | 'arena';

/** 硬超时（毫秒）。浏览器启动、跳转、hook 探测、单次 evaluate 与整次任务都纳入。 */
export const QA_TIMEOUTS = {
  launch: 30_000,
  newPage: 15_000,
  goto: 30_000,
  evaluate: 20_000,
  close: 5_000,
  overall: 180_000,
} as const;

export type QaTimeouts = Partial<typeof QA_TIMEOUTS>;

export type QaStage =
  | 'browser-launch'
  | 'new-page'
  | 'goto'
  | 'stabilize'
  | 'hook-probe'
  | 'evaluate'
  | 'screenshot'
  | 'record'
  | 'transcode'
  | 'verify';

function defaultTimeoutFor(stage: QaStage, timeouts: typeof QA_TIMEOUTS): number {
  switch (stage) {
    case 'browser-launch':
      return timeouts.launch;
    case 'new-page':
      return timeouts.newPage;
    case 'goto':
    case 'stabilize':
    case 'screenshot':
      return timeouts.goto;
    case 'record':
    case 'transcode':
    case 'verify':
      return timeouts.overall;
    default:
      return timeouts.evaluate;
  }
}

export interface QaJobStatus {
  projectId: string;
  kind: QaJobKind;
  stage: string;
  startedAt: number;
}

export interface QaRun {
  readonly signal: AbortSignal;
  setStage(stage: string): void;
  /** 给单个操作套硬超时与取消；超时抛 QA_TIMEOUT，取消抛 QA_CANCELLED */
  guard<T>(stage: QaStage, promise: Promise<T>, timeoutMs?: number): Promise<T>;
}

interface QaJobEntry {
  kind: QaJobKind;
  stage: string;
  startedAt: number;
  controller: AbortController;
  overallTimer: ReturnType<typeof setTimeout>;
}

const QA_KIND_PREFIX: Record<QaJobKind, string> = {
  playtest: 'PLAYTEST',
  simulate: 'SIMULATE',
  groundTruth: 'GROUND_TRUTH',
  cover: 'COVER',
  trailer: 'TRAILER',
  fairness: 'FAIRNESS',
  beginner: 'BEGINNER',
  arena: 'ARENA',
};

const qaJobs = new Map<string, QaJobEntry>();

export function getQaJob(projectId: string): QaJobStatus | null {
  const job = qaJobs.get(projectId);
  return job
    ? { projectId, kind: job.kind, stage: job.stage, startedAt: job.startedAt }
    : null;
}

export function listQaJobs(): QaJobStatus[] {
  return [...qaJobs.entries()].map(([projectId, job]) => ({
    projectId,
    kind: job.kind,
    stage: job.stage,
    startedAt: job.startedAt,
  }));
}

/** 取消运行中的 QA 任务；任务侧通过 guard 感知并落取消证据，锁在 finally 释放 */
export function cancelQaJob(projectId: string): boolean {
  const job = qaJobs.get(projectId);
  if (!job) return false;
  job.controller.abort(new GameStoreError('QA_CANCELLED', '质量任务已被取消', { retryable: false }));
  return true;
}

function qaAbortError(reason: unknown, stage: string): GameStoreError {
  if (reason instanceof GameStoreError) return reason;
  return new GameStoreError('QA_CANCELLED', `质量任务已取消（阶段：${stage}）`, { retryable: false });
}

export function qaErrorCode(error: unknown): 'QA_TIMEOUT' | 'QA_CANCELLED' | null {
  const code = (error as { code?: string } | null)?.code;
  return code === 'QA_TIMEOUT' || code === 'QA_CANCELLED' ? code : null;
}

/** 证据诊断码：超时/取消用独立 code，其余保持既有失败码 */
export function qaDiagnosticCode(kind: QaJobKind, error: unknown, fallback: string): string {
  const code = qaErrorCode(error);
  if (code === 'QA_TIMEOUT') return `${QA_KIND_PREFIX[kind]}_TIMEOUT`;
  if (code === 'QA_CANCELLED') return `${QA_KIND_PREFIX[kind]}_CANCELLED`;
  return fallback;
}

export function qaEvidenceStatus(error: unknown): 'failed' | 'cancelled' {
  return qaErrorCode(error) === 'QA_CANCELLED' ? 'cancelled' : 'failed';
}

/** 关闭页面/浏览器：本身也可能挂死，因此单独限时并吞掉错误 */
export async function closeQaQuietly(
  close: (() => Promise<unknown> | undefined) | undefined,
): Promise<void> {
  if (!close) return;
  try {
    await Promise.race([
      close(),
      new Promise((resolve) => setTimeout(resolve, QA_TIMEOUTS.close)),
    ]);
  } catch {
    // 关闭失败只影响资源回收，不影响已经落库的证据
  }
}

function guardQaOperation<T>(run: QaRun, stage: string, promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (run.signal.aborted) {
      reject(qaAbortError(run.signal.reason, stage));
      return;
    }
    run.setStage(stage);
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => finish(() => reject(qaAbortError(run.signal.reason, stage)));
    function finish(settle: () => void): void {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      run.signal.removeEventListener('abort', onAbort);
      settle();
    }
    timer = setTimeout(() => finish(() => reject(new GameStoreError(
      'QA_TIMEOUT',
      `阶段 ${stage} 超过 ${timeoutMs} ms 未返回，已判定失败`,
      { retryable: true },
    ))), timeoutMs);
    run.signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    );
  });
}

export async function withProjectQaLock<T>(
  projectId: string,
  kind: QaJobKind,
  fn: (run: QaRun) => Promise<T>,
  timeouts: QaTimeouts = {},
): Promise<T> {
  if (qaJobs.has(projectId)) {
    throw new GameStoreError('QA_TASK_BUSY', '该工程已有质量任务在运行，请等待完成后再试', { retryable: true });
  }
  const controller = new AbortController();
  const resolved = { ...QA_TIMEOUTS, ...timeouts };
  const overall = resolved.overall;
  const entry: QaJobEntry = {
    kind,
    stage: 'queued',
    startedAt: Date.now(),
    controller,
    overallTimer: setTimeout(() => controller.abort(new GameStoreError(
      'QA_TIMEOUT',
      `质量任务总时长超过 ${overall} ms，已判定失败`,
      { retryable: true },
    )), overall),
  };
  qaJobs.set(projectId, entry);
  const run: QaRun = {
    signal: controller.signal,
    setStage(stage: string) {
      entry.stage = stage;
    },
    guard<T>(stage: QaStage, promise: Promise<T>, timeoutMs?: number): Promise<T> {
      return guardQaOperation(run, stage, promise, timeoutMs ?? defaultTimeoutFor(stage, resolved));
    },
  };
  try {
    return await fn(run);
  } finally {
    clearTimeout(entry.overallTimer);
    qaJobs.delete(projectId);
  }
}

export interface RunPlaytestInput {
  projectId: string;
  /** 1-4 个并发客户端（plan.md Task 6.3 验收） */
  clients?: number;
  launcher?: PlaytestLauncher;
  timeouts?: QaTimeouts;
}

export function runPlaytest(input: RunPlaytestInput): Promise<GameEvidence> {
  return withProjectQaLock(
    input.projectId,
    'playtest',
    (run) => runPlaytestLocked(input, run),
    input.timeouts,
  );
}

async function runPlaytestLocked(input: RunPlaytestInput, run: QaRun): Promise<GameEvidence> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  const clients = Math.max(1, Math.min(Math.floor(input.clients ?? 1), 4));

  const preview = await gamePreviewServer.ensureRunning();
  const url = `${preview.origin}/p/${project.id}/?rev=${project.currentRevision}`;
  const viewport = project.orientation === 'portrait'
    ? { width: 390, height: 844 }
    : { width: 1280, height: 720 };

  // 浏览器启动也纳入 try：启动失败（如无任何可用浏览器）同样落失败证据，
  // 而不是在 HTTP 层抛 500 导致证据列表看不到原因。
  let browser: PlaytestBrowser | undefined;
  const diagnostics: Array<{ code: string; message: string }> = [];
  const artifacts: string[] = [];
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let failure: unknown = null;

  try {
    browser = await run.guard(
      'browser-launch',
      (input.launcher ?? realPlaywrightLauncher).launch(),
    );
    for (let i = 1; i <= clients; i++) {
      const page = await run.guard('new-page', browser.newPage(viewport));
      try {
        await run.guard('goto', page.goto(url));
        await run.guard('stabilize', page.waitForTimeout(2000)); // 稳定运行窗口
        for (const msg of page.consoleMessages().filter((m) => m.level === 'error')) {
          diagnostics.push({ code: 'CONSOLE_ERROR', message: i === 1 ? msg.text.slice(0, 500) : `client${i}: ${msg.text.slice(0, 480)}` });
        }
        for (const f of page.failedRequests()) {
          diagnostics.push({ code: 'REQUEST_FAILED', message: `${i === 1 ? '' : `client${i}: `}${f.method} ${f.url.slice(0, 300)}` });
        }
        const shot = await run.guard('screenshot', page.screenshot());
        const relPath = `evidence/playtest/${stamp}-client${i}.png`;
        writeProjectFiles(project.id, [{ path: relPath, content: shot }]);
        artifacts.push(relPath);
      } finally {
        await closeQaQuietly(() => page.close());
      }
    }
  } catch (error) {
    failure = error;
    diagnostics.push({
      code: qaDiagnosticCode('playtest', error, 'PLAYTEST_LAUNCH_FAILED'),
      message: `无头试玩执行失败：${(error as Error)?.message ?? String(error)}`.slice(0, 500),
    });
  } finally {
    await closeQaQuietly(() => browser?.close());
  }

  return insertGameEvidence({
    projectId: project.id,
    revision: project.currentRevision,
    kind: 'playtest',
    status: diagnostics.length === 0 ? 'passed' : qaEvidenceStatus(failure),
    inputHash: `${clients}:${viewport.width}x${viewport.height}:${url}`,
    artifacts,
    diagnostics,
  });
}

export interface RunSimulationInput {
  projectId: string;
  seed?: number;
  launcher?: PlaytestLauncher;
  timeouts?: QaTimeouts;
}

/**
 * 确定性仿真（Task 6.2）：三档驱动（reference 胜 / weak 弱 / idle 挂机），
 * 断言 reference 结束状态优于 idle、同种子结果一致。游戏必须暴露：
 *   window.__yzGameTestHooks = { reset(seed), step(input), getState() }
 * 无钩子 → status 'failed' + SIMULATE_UNSUPPORTED（明确不支持，不冒充通过）。
 */
export function runSimulation(input: RunSimulationInput): Promise<GameEvidence> {
  return withProjectQaLock(
    input.projectId,
    'simulate',
    (run) => runSimulationLocked(input, run),
    input.timeouts,
  );
}

async function runSimulationLocked(input: RunSimulationInput, run: QaRun): Promise<GameEvidence> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  const seed = Math.floor(Number(input.seed ?? 42));

  const preview = await gamePreviewServer.ensureRunning();
  const url = `${preview.origin}/p/${project.id}/?rev=${project.currentRevision}`;
  const diagnostics: Array<{ code: string; message: string }> = [];

  // 启动纳入 try：无可用浏览器时同样落 SIMULATE_LAUNCH_FAILED 证据而非 HTTP 500
  let browser: PlaytestBrowser | undefined;
  let failure: unknown = null;
  try {
    browser = await run.guard(
      'browser-launch',
      (input.launcher ?? realPlaywrightLauncher).launch(),
    );
    const page = await run.guard(
      'new-page',
      browser.newPage(
        project.orientation === 'portrait' ? { width: 390, height: 844 } : { width: 1280, height: 720 },
      ),
    );
    try {
      await run.guard('goto', page.goto(url));
      const hasHooks = await run.guard('hook-probe', page.evaluate<boolean>('Boolean(window.__yzGameTestHooks)'));
      if (!hasHooks) {
        return insertGameEvidence({
          projectId: project.id,
          revision: project.currentRevision,
          kind: 'simulate',
          status: 'failed',
          inputHash: `seed:${seed}`,
          diagnostics: [{
            code: 'SIMULATE_UNSUPPORTED',
            message: '游戏未暴露测试钩子 window.__yzGameTestHooks（reset/step/getState），无法确定性仿真。可在源码中接入钩子后重试。',
          }],
        });
      }

      const runScript = (steps: number, input: number, withSeed: number): string => `
        (async () => {
          const hooks = window.__yzGameTestHooks;
          hooks.reset(${withSeed});
          for (let i = 0; i < ${steps}; i++) hooks.step(${input});
          return hooks.getState();
        })()
      `;
      const reference = await run.guard('evaluate', page.evaluate<{ score?: number }>(runScript(300, 1, seed)));
      const idle = await run.guard('evaluate', page.evaluate<{ score?: number }>(runScript(600, 0, seed)));
      const repeat = await run.guard('evaluate', page.evaluate<{ score?: number }>(runScript(300, 1, seed)));

      const refScore = Number(reference?.score ?? 0);
      const idleScore = Number(idle?.score ?? 0);
      const repeatScore = Number(repeat?.score ?? 0);
      if (refScore < idleScore) {
        diagnostics.push({ code: 'SIMULATE_CONTRACT_BROKEN', message: `reference 得分（${refScore}）不应低于 idle 挂机（${idleScore}）` });
      }
      if (repeatScore !== refScore) {
        diagnostics.push({ code: 'SIMULATE_NONDETERMINISTIC', message: `同种子两次运行结果不同（${refScore} vs ${repeatScore}）` });
      }
    } finally {
      await closeQaQuietly(() => page.close());
    }
  } catch (error) {
    failure = error;
    diagnostics.push({
      code: qaDiagnosticCode('simulate', error, 'SIMULATE_LAUNCH_FAILED'),
      message: `仿真执行失败：${(error as Error)?.message ?? String(error)}`.slice(0, 500),
    });
  } finally {
    await closeQaQuietly(() => browser?.close());
  }

  return insertGameEvidence({
    projectId: project.id,
    revision: project.currentRevision,
    kind: 'simulate',
    status: diagnostics.length === 0 ? 'passed' : qaEvidenceStatus(failure),
    inputHash: `seed:${seed}`,
    diagnostics,
  });
}

// ===== 封面捕获（Task 7.4）=====

export interface CaptureCoverInput {
  projectId: string;
  launcher?: PlaytestLauncher;
  timeouts?: QaTimeouts;
}

/**
 * 从真实运行画面捕获封面：截取页面主 canvas 元素（不含浏览器边框/鼠标/调试面板），
 * 产物写入 assets/cover.png（工程源码树，随版本管理），并在素材库登记来源"generated:cover"。
 * 捕获期间的控制台错误也会记入证据，避免"截到的是报错画面还标通过"。
 */
export function captureCover(input: CaptureCoverInput): Promise<GameEvidence> {
  return withProjectQaLock(
    input.projectId,
    'cover',
    (run) => captureCoverLocked(input, run),
    input.timeouts,
  );
}

async function captureCoverLocked(input: CaptureCoverInput, run: QaRun): Promise<GameEvidence> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);

  const preview = await gamePreviewServer.ensureRunning();
  const url = `${preview.origin}/p/${project.id}/?rev=${project.currentRevision}`;
  const diagnostics: Array<{ code: string; message: string }> = [];

  // 启动纳入 try：无可用浏览器时同样落 COVER_CAPTURE_FAILED 证据而非 HTTP 500
  let browser: PlaytestBrowser | undefined;
  try {
    browser = await run.guard(
      'browser-launch',
      (input.launcher ?? realPlaywrightLauncher).launch(),
    );
    const page = await run.guard(
      'new-page',
      browser.newPage({ width: 1280, height: 720 }),
    );
    try {
      await run.guard('goto', page.goto(url));
      await run.guard('stabilize', page.waitForTimeout(2500)); // 等首帧稳定
      for (const msg of page.consoleMessages().filter((m) => m.level === 'error')) {
        diagnostics.push({ code: 'CONSOLE_ERROR', message: msg.text.slice(0, 500) });
      }
      const shot = await run.guard('screenshot', page.screenshotCanvas());
      if (!shot || shot.byteLength < 100) {
        diagnostics.push({ code: 'COVER_CAPTURE_EMPTY', message: '页面没有可截取的 canvas 或画面为空' });
        return insertGameEvidence({
          projectId: project.id, revision: project.currentRevision, kind: 'cover',
          status: 'failed', inputHash: '', artifacts: [], diagnostics,
        });
      }
      writeProjectFiles(project.id, [{ path: 'assets/cover.png', content: shot }]);
      registerGameAsset({
        projectId: project.id,
        path: 'assets/cover.png',
        kind: 'image',
        size: shot.byteLength,
        provenance: { source: 'generated:cover', license: 'original', author: '言智生成（真实运行画面截取）' },
      });
      return insertGameEvidence({
        projectId: project.id, revision: project.currentRevision, kind: 'cover',
        status: diagnostics.length === 0 ? 'passed' : 'failed',
        inputHash: `cover:${project.currentRevision}`,
        artifacts: ['assets/cover.png'],
        diagnostics,
      });
    } finally {
      await closeQaQuietly(() => page.close());
    }
  } catch (error) {
    return insertGameEvidence({
      projectId: project.id, revision: project.currentRevision, kind: 'cover',
      status: qaEvidenceStatus(error), inputHash: '', artifacts: [],
      diagnostics: [{
        code: qaDiagnosticCode('cover', error, 'COVER_CAPTURE_FAILED'),
        message: `封面捕获失败：${(error as Error)?.message ?? String(error)}`.slice(0, 500),
      }],
    });
  } finally {
    await closeQaQuietly(() => browser?.close());
  }
}

// ===== 预告片录制（Task 7.5）=====

export interface TrailerDeps {
  launcher?: PlaytestLauncher;
  /** 视频转换：输入 webm → 输出 mp4（默认 FFmpeg H.264 + faststart） */
  transcode?(webmPath: string, mp4Path: string): Promise<void>;
  /** 产物验证：默认 ffprobe 完整解码校验 */
  verify?(mp4Path: string): Promise<void>;
  /** 真实录制：返回 webm 临时文件路径（默认 Playwright recordVideo） */
  record?(projectId: string, viewport: { width: number; height: number }, url: string, seconds: number): Promise<string>;
}

function runFfmpeg(args: string[], timeoutMs = 120000): Promise<void> {
  return new Promise((resolve, reject) => {
    import('../mcp/ffmpeg-runtime.js')
      .then(({ resolveFfmpeg }) => resolveFfmpeg())
      .then((status) => {
        const bin = (status as { available?: boolean; ffmpeg?: string }).ffmpeg;
        if (!(status as { available?: boolean }).available || !bin) {
          reject(new Error('FFmpeg 未安装：请先在剪辑/媒体工具中安装 FFmpeg 后重试预告片录制'));
          return;
        }
        const child = spawn(bin, args, { windowsHide: true });
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error('FFmpeg 转码超时'));
        }, timeoutMs);
        child.on('exit', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error(`FFmpeg 退出码 ${code}`));
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      })
      .catch(reject);
  });
}

async function defaultTranscode(webmPath: string, mp4Path: string): Promise<void> {
  await runFfmpeg(['-y', '-i', webmPath, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-movflags', '+faststart', mp4Path]);
}

async function defaultVerify(mp4Path: string): Promise<void> {
  const { resolveFfmpeg } = await import('../mcp/ffmpeg-runtime.js');
  const status = await resolveFfmpeg();
  const ffprobe = (status as { ffprobe?: string }).ffprobe;
  if (!(status as { available?: boolean }).available || !ffprobe) {
    throw new Error('FFprobe 未安装，无法验证预告片产物');
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffprobe, ['-v', 'error', '-selectstreams', 'v:0', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', mp4Path], { windowsHide: true });
    let out = '';
    child.stdout?.on('data', (d: Buffer) => { out += d.toString(); });
    child.on('exit', (code) => {
      const frames = Number(out.trim());
      if (code === 0 && Number.isFinite(frames) && frames > 10) resolve();
      else reject(new Error(`预告片验证失败（可解码帧数 ${out.trim() || '未知'}）`));
    });
    child.on('error', reject);
  });
}

async function defaultRecord(projectId: string, viewport: { width: number; height: number }, url: string, seconds: number): Promise<string> {
  const videoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-trailer-'));
  const browser = await launchChromium(); // 与试玩共用系统浏览器回退
  try {
    const context = await browser.newContext({ viewport, recordVideo: { dir: videoDir, size: viewport } });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForTimeout(seconds * 1000);
    await context.close(); // 关闭后才落盘视频文件
    const files = fs.readdirSync(videoDir).filter((f) => f.endsWith('.webm'));
    if (!files.length) throw new Error('录制未产出视频文件');
    return path.join(videoDir, files[0]);
  } finally {
    await browser.close();
  }
}

export interface RecordTrailerInput {
  projectId: string;
  /** 录制秒数（默认 12s，经 FFmpeg 成片约 12s 的可编辑 MP4） */
  durationSec?: number;
  deps?: TrailerDeps;
  timeouts?: QaTimeouts;
}

export function recordTrailer(input: RecordTrailerInput): Promise<GameEvidence> {
  return withProjectQaLock(
    input.projectId,
    'trailer',
    (run) => recordTrailerLocked(input, run),
    input.timeouts,
  );
}

async function recordTrailerLocked(input: RecordTrailerInput, run: QaRun): Promise<GameEvidence> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  const seconds = Math.max(3, Math.min(Math.floor(input.durationSec ?? 12), 30));

  const preview = await gamePreviewServer.ensureRunning();
  const url = `${preview.origin}/p/${project.id}/?rev=${project.currentRevision}`;
  const deps = input.deps ?? {};
  const diagnostics: Array<{ code: string; message: string }> = [];
  const artifacts: string[] = [];
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const relPath = `evidence/trailer/${stamp}.mp4`;
  let failure: unknown = null;

  try {
    // 1. 真实录制（隔离 origin 画面）
    const webmPath = await run.guard('record', (deps.record ?? defaultRecord)(
      project.id,
      project.orientation === 'portrait' ? { width: 390, height: 844 } : { width: 1280, height: 720 },
      url,
      seconds,
    ));
    // 2. 转码 MP4（可编辑规格）
    const mp4Tmp = path.join(os.tmpdir(), `yz-trailer-${stamp}.mp4`);
    await run.guard('transcode', (deps.transcode ?? defaultTranscode)(webmPath, mp4Tmp));
    // 3. 验证（完整解码）
    await run.guard('verify', (deps.verify ?? defaultVerify)(mp4Tmp));
    // 4. 落盘工程证据目录
    writeProjectFiles(project.id, [{ path: relPath, content: fs.readFileSync(mp4Tmp) }]);
    artifacts.push(relPath);
    try { fs.rmSync(mp4Tmp, { force: true }); } catch { /* 尽力清理 */ }
    try { fs.rmSync(path.dirname(webmPath), { recursive: true, force: true }); } catch { /* 尽力清理 */ }
  } catch (error) {
    failure = error;
    diagnostics.push({
      code: qaDiagnosticCode('trailer', error, 'TRAILER_FAILED'),
      message: `预告片录制失败：${(error as Error)?.message ?? String(error)}`.slice(0, 500),
    });
  }

  return insertGameEvidence({
    projectId: project.id,
    revision: project.currentRevision,
    kind: 'trailer',
    status: artifacts.length > 0 ? 'passed' : qaEvidenceStatus(failure),
    inputHash: `trailer:${seconds}s:rev${project.currentRevision}`,
    artifacts,
    diagnostics,
  });
}
