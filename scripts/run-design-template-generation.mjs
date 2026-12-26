/**
 * Scheduled runner for the local template Banana generation job.
 *
 * Each run resumes the idempotent generator, writes a small scheduler state file,
 * and honors the account-pool cooldown returned by the server. Generated images
 * are registered through the server API and become visible immediately through
 * /api/design/local-floorplans, so no frontend redeploy is needed.
 */

import { spawn } from 'node:child_process';
import { appendFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = process.env.YZ_DESIGN_TEMPLATE_OUTPUT_DIR
  || path.join(ROOT, '.tmp', 'design-template-generated');
const STATE_FILE = path.join(OUTPUT_DIR, 'scheduler-state.json');
const LOG_FILE = path.join(OUTPUT_DIR, 'scheduler.log');
const LOCK_FILE = path.join(OUTPUT_DIR, 'scheduler.lock');
const GENERATION_VERSION = 'v2';

function arg(name, fallback = '') {
  const prefix = `--${name}=`;
  const hit = process.argv.slice(2).find((item) => item.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

function flag(name) {
  return process.argv.slice(2).includes(`--${name}`);
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeState(state) {
  await writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

async function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  await appendFile(LOG_FILE, `${line}\n`, 'utf8');
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function acquireLock() {
  await mkdir(OUTPUT_DIR, { recursive: true });
  try {
    await writeFile(LOCK_FILE, JSON.stringify({ pid: process.pid, startedAt: Date.now() }), {
      encoding: 'utf8',
      flag: 'wx',
    });
    return true;
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }

  const existing = await readJson(LOCK_FILE, {});
  if (isProcessAlive(Number(existing.pid))) return false;
  try {
    const info = await stat(LOCK_FILE);
    if (Date.now() - info.mtimeMs < 5 * 60_000) return false;
  } catch {
    return false;
  }
  await rm(LOCK_FILE, { force: true });
  await writeFile(LOCK_FILE, JSON.stringify({ pid: process.pid, startedAt: Date.now() }), {
    encoding: 'utf8',
    flag: 'wx',
  });
  return true;
}

function runPnpmTsx(script, scriptArgs) {
  const pnpmArgs = [
    '--filter',
    '@yan-zhi/server',
    'exec',
    'tsx',
    `../../scripts/${script}`,
    ...scriptArgs,
  ];

  const command = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : 'pnpm';
  const commandArgs = process.platform === 'win32'
    ? ['/d', '/s', '/c', 'pnpm', ...pnpmArgs]
    : pnpmArgs;

  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, {
      cwd: ROOT,
      env: process.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const collect = (chunk, stream) => {
      const text = chunk.toString();
      output = `${output}${text}`.slice(-200_000);
      stream.write(chunk);
    };
    child.stdout.on('data', (chunk) => collect(chunk, process.stdout));
    child.stderr.on('data', (chunk) => collect(chunk, process.stderr));
    child.on('error', (error) => {
      output += `\n${error.stack || error.message}`;
      resolve({ code: 1, output });
    });
    child.on('close', (code) => resolve({ code: Number(code) || 0, output }));
  });
}

function runPromotion(baseUrl) {
  return runPnpmTsx('promote-reviewed-template-assets.ts', [`--base=${baseUrl}`]);
}

function runGenerator(baseUrl) {
  const model = arg('model', 'nano-banana');
  const width = arg('width', '12');
  const depth = arg('depth', '10');
  const delayMs = arg('delay-ms', '3000');
  return runPnpmTsx('generate-design-template-images.ts', [
    `--base=${baseUrl}`,
    `--model=${model}`,
    `--width=${width}`,
    `--depth=${depth}`,
    '--all-floors',
    '--limit=0',
    `--delay-ms=${delayMs}`,
    ...(flag('dry-run') ? ['--dry-run'] : []),
  ]);
}

async function main() {
  const acquired = await acquireLock();
  if (!acquired) {
    console.log('Template generation scheduler is already running; skipping this trigger.');
    return 0;
  }

  try {
    const now = Date.now();
    const force = flag('ignore-cooldown');
    const baseUrl = arg('base', 'https://vigorduovex.xyz').replace(/\/+$/, '');
    const recheckHours = Math.max(1, Math.floor(Number(arg('recheck-hours', '6')) || 6));
    const retryMinutes = Math.max(1, Math.floor(Number(arg('retry-minutes', '30')) || 30));
    if (!flag('dry-run')) {
      const promotion = await runPromotion(baseUrl);
      if (promotion.code !== 0) {
        await log(`Reviewed-asset promotion failed with exit code ${promotion.code}; generation will continue without deleting legacy assets.`);
      }
    }
    const state = await readJson(STATE_FILE, {});
    const sameGeneration = state.generationVersion === GENERATION_VERSION;
    const waitingForSameGeneration = sameGeneration && state.status !== 'rate_limited';
    const waitingForCooldown = state.status === 'rate_limited';
    if (!flag('dry-run') && !force && Number(state.nextAllowedAt) > now
      && (waitingForCooldown || waitingForSameGeneration)) {
      await log(`Skipping until ${new Date(Number(state.nextAllowedAt)).toISOString()} (${state.status || 'cooldown'}).`);
      return 0;
    }

    await log(`Starting template generation cycle ${GENERATION_VERSION} (model=${arg('model', 'nano-banana')}, width=${arg('width', '12')}, depth=${arg('depth', '10')}).`);
    const result = await runGenerator(baseUrl);
    const finishedAt = Date.now();

    if (result.code === 0) {
      await writeState({
        generationVersion: GENERATION_VERSION,
        status: 'completed',
        lastExitCode: 0,
        lastStartedAt: now,
        lastFinishedAt: finishedAt,
        nextAllowedAt: finishedAt + recheckHours * 60 * 60_000,
        recheckHours,
      });
      await log(`Cycle completed. Assets are already live through the template API; next catalog check is scheduled in ${recheckHours}h.`);
      return 0;
    }

    const rateLimit = result.output.match(/最早约\s*(\d+)\s*分钟后恢复/)
      || result.output.match(/(\d+)\s*分钟后恢复/);
    if (rateLimit) {
      const cooldownMinutes = Math.max(1, Number(rateLimit[1]) || 1);
      const nextAllowedAt = finishedAt + cooldownMinutes * 60_000;
      await writeState({
        generationVersion: GENERATION_VERSION,
        status: 'rate_limited',
        lastExitCode: result.code,
        lastStartedAt: now,
        lastFinishedAt: finishedAt,
        cooldownMinutes,
        nextAllowedAt,
      });
      await log(`Account pool is cooling down for about ${cooldownMinutes} minutes; next run allowed at ${new Date(nextAllowedAt).toISOString()}.`);
      return 0;
    }

    await writeState({
      generationVersion: GENERATION_VERSION,
      status: 'failed',
      lastExitCode: result.code,
      lastStartedAt: now,
      lastFinishedAt: finishedAt,
      nextAllowedAt: finishedAt + retryMinutes * 60_000,
      retryMinutes,
    });
    await log(`Generation failed with exit code ${result.code}; retry after ${retryMinutes} minutes.`);
    return 1;
  } finally {
    await rm(LOCK_FILE, { force: true });
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch(async (error) => {
    console.error(error instanceof Error ? error.stack || error.message : String(error));
    process.exitCode = 1;
  });
