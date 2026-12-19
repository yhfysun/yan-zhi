/**
 * HappyWan 官方 Agent CLI 适配。
 *
 * 约束：
 * - 只调用官方 `happywan` 命令，不读取 Cookie / 登录态文件，不静默安装或登录。
 * - 所有命令使用 argv + execFile，不拼接 shell 字符串。
 * - 付费提交只在用户已确认后执行；`SUBMIT_OUTCOME_UNKNOWN` 不自动重试。
 * - 模型和参数能力优先从 `happywan models --json` 与命令帮助动态读取。
 */
import { mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type {
  DramaExternalEngineId,
  DramaReferenceRole,
  DramaVideoModelContract,
  LibtvVideoGenerateRequest,
} from '@yan-zhi/shared';
import {
  runCmd,
  lookupOnPath,
  type RunCmdOptions,
  type RunCmdResult,
} from './exec-cmd.js';
import { asRecord, extractLastJsonObject, isRecord } from './json-payload.js';

export const HAPPYWAN_CLI_ENGINE: DramaExternalEngineId = 'happywan';
export const HAPPYWAN_CLI_GUIDE_URL = 'https://www.happywan.cn/install-cli.md';

export interface HappyWanCommandRunner {
  run(file: string, args: string[], opts?: RunCmdOptions): Promise<RunCmdResult>;
  locate(file: string): Promise<string | null>;
}

const DEFAULT_RUNNER: HappyWanCommandRunner = {
  run: runCmd,
  locate: lookupOnPath,
};

export type HappyWanCliStatus = 'not_installed' | 'installed' | 'ready' | 'error';

export interface HappyWanCliState {
  engine: 'happywan';
  status: HappyWanCliStatus;
  installed: boolean;
  loggedIn: boolean;
  version?: string;
  activeRegion?: string;
  regions?: Record<string, { loggedIn: boolean }>;
  detail: string;
  guidance: string[];
}

export interface HappyWanCliDeps {
  runner?: HappyWanCommandRunner;
  executable?: string;
}

export class HappyWanCliError extends Error {
  readonly code: string;
  readonly stage?: string;
  readonly traceId?: string;
  readonly paywallUrl?: string;
  readonly outcomeUnknown: boolean;
  readonly recovery?: unknown;

  constructor(input: {
    message: string;
    code?: string;
    stage?: string;
    traceId?: string;
    paywallUrl?: string;
    outcomeUnknown?: boolean;
    recovery?: unknown;
  }) {
    super(
      input.paywallUrl && !input.message.includes(input.paywallUrl)
        ? `${input.message}。处理入口：${input.paywallUrl}`
        : input.message,
    );
    this.name = 'HappyWanCliError';
    this.code = input.code || 'HAPPYWAN_CLI_ERROR';
    this.stage = input.stage;
    this.traceId = input.traceId;
    this.paywallUrl = input.paywallUrl;
    this.outcomeUnknown = Boolean(input.outcomeUnknown);
    this.recovery = input.recovery;
  }
}

export interface HappyWanSubmitResult {
  ok: boolean;
  taskId?: string;
  status?: 'queued' | 'running' | 'review' | 'completed' | 'failed' | 'cancelled';
  outputUrls?: string[];
  traceId?: string;
  outcomeUnknown?: boolean;
  raw?: unknown;
}

export interface HappyWanTaskResult extends HappyWanSubmitResult {
  error?: string;
  actualCostCny?: number;
}

function stringValue(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function payloadOf(json: Record<string, unknown>): Record<string, unknown> {
  return isRecord(json.result) ? json.result : json;
}

function firstStringByKey(
  input: unknown,
  keys: string[],
  depth = 0,
): { key: string; value: string } | null {
  if (!isRecord(input) || depth > 8) return null;
  const wanted = new Set(keys.map((key) => key.toLowerCase()));
  for (const [key, value] of Object.entries(input)) {
    if (wanted.has(key.toLowerCase())) {
      const text = stringValue(value);
      if (text) return { key, value: text };
    }
  }
  for (const value of Object.values(input)) {
    if (isRecord(value)) {
      const hit = firstStringByKey(value, keys, depth + 1);
      if (hit) return hit;
    } else if (Array.isArray(value)) {
      for (const item of value) {
        const hit = firstStringByKey(item, keys, depth + 1);
        if (hit) return hit;
      }
    }
  }
  return null;
}

function collectMediaUrls(input: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > 8) return out;
  if (isRecord(input)) {
    for (const [key, value] of Object.entries(input)) {
      if (typeof value === 'string') {
        const text = value.trim();
        if (
          /^https?:\/\//i.test(text)
          && /(video|output|result|media|download|file|url|src|play)/i.test(key)
        ) {
          out.push(text);
        }
      } else {
        collectMediaUrls(value, depth + 1, out);
      }
    }
  } else if (Array.isArray(input)) {
    for (const item of input) collectMediaUrls(item, depth + 1, out);
  }
  return [...new Set(out)];
}

function collectFilePaths(input: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > 8) return out;
  if (isRecord(input)) {
    for (const [key, value] of Object.entries(input)) {
      if (typeof value === 'string') {
        const text = value.trim();
        if (
          text
          && !/^https?:\/\//i.test(text)
          && /(file|path|output|saved|download|target)/i.test(key)
        ) {
          out.push(text);
        }
      } else {
        collectFilePaths(value, depth + 1, out);
      }
    }
  } else if (Array.isArray(input)) {
    for (const item of input) collectFilePaths(item, depth + 1, out);
  }
  return [...new Set(out)];
}

function statusFromText(raw: unknown): HappyWanSubmitResult['status'] {
  const text = String(raw || '').trim().toLowerCase();
  if (!text) return undefined;
  if (/(succ|complet|finish|done|ready)/.test(text)) return 'completed';
  if (/(fail|error|reject)/.test(text)) return 'failed';
  if (/(cancel|abort)/.test(text)) return 'cancelled';
  if (/(run|process|generat|execut)/.test(text)) return 'running';
  if (/(queue|pending|submit|accept|wait|creat)/.test(text)) return 'queued';
  return undefined;
}

function parseRegions(input: unknown): Record<string, { loggedIn: boolean }> | undefined {
  const regionsRaw = isRecord(input) ? asRecord(input.regions) : {};
  const entries = Object.entries(regionsRaw);
  if (!entries.length) return undefined;
  const out: Record<string, { loggedIn: boolean }> = {};
  for (const [key, value] of entries) {
    out[key] = { loggedIn: Boolean(asRecord(value).loggedIn) };
  }
  return out;
}

export function parseHappyWanWhoami(text: string): {
  loggedIn: boolean;
  activeRegion?: string;
  regions?: Record<string, { loggedIn: boolean }>;
} {
  const json = extractLastJsonObject(text);
  if (!json) return { loggedIn: false };
  const payload = payloadOf(json);
  const regions = parseRegions(payload) || parseRegions(json);
  const activeRegion = stringValue(payload.activeRegion) || stringValue(json.activeRegion) || undefined;
  const loggedIn = Boolean(regions && Object.values(regions).some((item) => item.loggedIn));
  return {
    loggedIn,
    ...(activeRegion ? { activeRegion } : {}),
    ...(regions ? { regions } : {}),
  };
}

interface ParsedHelpLimits {
  maxDurationSec: number;
  maxReferences: number;
  imageCount: number;
  videoCount: number;
  audioCount: number;
}

function parseHelpLimits(modelId: string, helpText: string): ParsedHelpLimits {
  const id = modelId.toLowerCase();
  const text = String(helpText || '');
  const clauses: string[] = [];
  if (id === 'happywan' || id === 'happywan-prime') {
    clauses.push(
      ...(text.match(/HappyWan and HappyWan Prime:[^\n]+/gi) || []),
      ...(text.match(/HappyWan Prime:[^\n]+/gi) || []),
    );
  } else if (id === 'happyhorse1.1') {
    clauses.push(...(text.match(/Happy Horse 1\.1:[^\n]+/gi) || []));
  } else if (id === 'wan3.0') {
    clauses.push(...(text.match(/Wan 3\.0:[^\n]+/gi) || []));
  }
  const clause = clauses.join('\n');
  const duration = /(\d+)\s*[–-]\s*(\d+)\s*s/i.exec(clause);
  const images = /up to\s+(\d+)\s+(?:reference\s+)?images?/i.exec(clause);
  const videos = /(\d+)\s+(?:reference\s+)?videos?/i.exec(clause);
  const audios = /(\d+)\s+audio\s+clips?/i.exec(clause);
  const imageCount = images ? Number(images[1]) : 0;
  const videoCount = videos ? Number(videos[1]) : 0;
  const audioCount = audios ? Number(audios[1]) : 0;
  return {
    maxDurationSec: duration ? Number(duration[2]) : 0,
    imageCount,
    videoCount,
    audioCount,
    maxReferences: imageCount + videoCount + audioCount,
  };
}

function rolesForModel(id: string, commands: string[], limits: ParsedHelpLimits): DramaReferenceRole[] {
  const roles: DramaReferenceRole[] = [];
  const add = (role: DramaReferenceRole) => { if (!roles.includes(role)) roles.push(role); };
  if (commands.includes('omni2video') || commands.includes('videoedit')) {
    add('character-identity');
    add('character-outfit');
    add('character-action');
    add('scene');
    add('prop');
    add('style');
    if (limits.videoCount > 0) add('video-motion');
    if (limits.audioCount > 0) add('audio');
  }
  if (commands.includes('frame2video') || /first-frame|first frame/i.test(id)) {
    add('first-frame');
    add('last-frame');
  }
  return roles;
}

export function parseHappyWanModels(modelsText: string, helpText = ''): DramaVideoModelContract[] {
  const json = extractLastJsonObject(modelsText);
  if (!json) return [];
  const payload = payloadOf(json);
  const list = Array.isArray(payload.models)
    ? payload.models
    : Array.isArray(json.models)
      ? json.models
      : [];
  const out: DramaVideoModelContract[] = [];
  for (const item of list) {
    const raw = asRecord(item);
    const id = stringValue(raw.id) || stringValue(raw.model) || stringValue(raw.modelKey);
    if (!id) continue;
    const commands = Array.isArray(raw.commands) ? raw.commands.map(String) : [];
    const limits = parseHelpLimits(id, helpText);
    const hasOmni = commands.includes('omni2video');
    const hasEdit = commands.includes('videoedit');
    const hasFrame = commands.includes('frame2video');
    const inputKinds: DramaVideoModelContract['inputKinds'] = [];
    if (hasOmni || hasFrame) inputKinds.push('text', 'image');
    if (hasOmni || hasEdit) inputKinds.push('video', 'audio');
    const maxReferences = limits.maxReferences
      || (hasOmni ? 1 : hasFrame ? 2 : 0);
    out.push({
      modelKey: id,
      platformId: 'happywan',
      maxDurationSec: limits.maxDurationSec,
      maxReferences,
      supportedReferenceRoles: rolesForModel(id, commands, limits),
      nativeAudio: hasOmni || hasEdit,
      supportedLanguages: [],
      inputKinds: [...new Set(inputKinds)],
      supportsFirstFrame: hasFrame || hasOmni,
      contractSource: 'manual',
    });
  }
  return out;
}

export function parseHappyWanSubmitResult(text: string): HappyWanSubmitResult {
  const json = extractLastJsonObject(text);
  if (!json) {
    return { ok: false, outcomeUnknown: true, raw: text };
  }
  const ok = json.ok !== false;
  if (!ok) {
    const err = asRecord(json.error);
    const code = stringValue(err.code) || 'HAPPYWAN_CLI_ERROR';
    const message = stringValue(err.message) || 'HappyWan CLI 命令失败';
    const recovery = json.recovery;
    const paywallUrl = stringValue(asRecord(recovery).paywallUrl) || undefined;
    const traceId = stringValue(json.traceId) || stringValue(err.traceId)
      || stringValue(firstStringByKey(json, ['traceId', 'trace_id'])?.value) || undefined;
    if (code === 'SUBMIT_OUTCOME_UNKNOWN') {
      return { ok: false, outcomeUnknown: true, traceId, raw: json };
    }
    throw new HappyWanCliError({
      message,
      code,
      stage: stringValue(json.stage) || undefined,
      traceId,
      paywallUrl,
      recovery,
    });
  }
  const payload = payloadOf(json);
  const taskHit = firstStringByKey(payload, ['taskId', 'task_id'])
    || firstStringByKey(json, ['taskId', 'task_id'])
    || firstStringByKey(payload, ['task']);
  const outputUrls = collectMediaUrls(payload);
  const status = statusFromText(
    firstStringByKey(payload, ['status', 'state', 'taskStatus', 'stage'])?.value,
  ) || (outputUrls.length ? 'completed' : 'queued');
  return {
    ok: true,
    ...(taskHit?.value ? { taskId: taskHit.value } : {}),
    status,
    ...(outputUrls.length ? { outputUrls } : {}),
    raw: json,
  };
}

export function parseHappyWanTaskResult(text: string): HappyWanTaskResult {
  const json = extractLastJsonObject(text);
  if (!json) return { ok: false, outcomeUnknown: true, raw: text };
  if (json.ok === false) return parseHappyWanSubmitResult(text);
  const payload = payloadOf(json);
  const taskId = firstStringByKey(payload, ['taskId', 'task_id'])?.value
    || firstStringByKey(json, ['taskId', 'task_id'])?.value;
  const statusRaw = firstStringByKey(payload, ['status', 'state', 'taskStatus', 'stage'])?.value;
  const outputUrls = collectMediaUrls(payload);
  const error = firstStringByKey(payload, ['error', 'errorMessage', 'message'])?.value || undefined;
  const costHit = firstStringByKey(payload, ['actualCostCny', 'actualCost', 'costCny']);
  const status = statusFromText(statusRaw) || (outputUrls.length ? 'completed' : 'queued');
  const numericCost = Number(costHit?.value);
  return {
    ok: status !== 'failed',
    ...(taskId ? { taskId } : {}),
    status,
    ...(outputUrls.length ? { outputUrls } : {}),
    ...(error && status === 'failed' ? { error } : {}),
    ...(Number.isFinite(numericCost) && numericCost >= 0 ? { actualCostCny: numericCost } : {}),
    raw: json,
  };
}

function sizeToCliParams(size?: string): { aspectRatio?: string; resolution?: string } {
  if (!size) return {};
  const value = size.trim().toLowerCase();
  const allowed = ['16:9', '9:16', '4:3', '3:4', '1:1', '21:9', '4:5', '5:4'];
  if (allowed.includes(value)) {
    return { aspectRatio: value };
  }
  if (/^480p$/.test(value)) return { resolution: '480p' };
  if (/^720p$/.test(value)) return { resolution: '720p' };
  if (/^(1080p|2k|4k)$/.test(value)) return { resolution: value };
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(value);
  if (!m) return {};
  const width = Number(m[1]);
  const height = Number(m[2]);
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);
  const ratio = width / height;
  const targets: Array<[string, number]> = [
    ['16:9', 16 / 9], ['9:16', 9 / 16], ['4:3', 4 / 3], ['3:4', 3 / 4],
    ['1:1', 1], ['21:9', 21 / 9], ['4:5', 4 / 5], ['5:4', 5 / 4],
  ];
  const closest = targets.reduce((best, item) => (
    Math.abs(item[1] - ratio) < Math.abs(best[1] - ratio) ? item : best
  ));
  const resolution = shortSide >= 1080 || longSide >= 1920
    ? '1080p'
    : shortSide >= 720 || longSide >= 1280
      ? '720p'
      : '480p';
  return { aspectRatio: closest[0], resolution };
}

export interface HappyWanGenerationFiles {
  firstFrame?: string;
  lastFrame?: string;
  images?: string[];
  videos?: string[];
  audios?: string[];
}

/** 构造官方 CLI 的生成命令；不传 --wait，提交后由独立 task 查询恢复。 */
export function buildHappyWanGenerationCommand(
  request: LibtvVideoGenerateRequest,
  files: HappyWanGenerationFiles = {},
): { command: 'omni2video' | 'frame2video'; args: string[] } {
  const model = (request.modelKey || 'happywan').trim() || 'happywan';
  const images = files.images || [];
  const videos = files.videos || [];
  const audios = files.audios || [];
  const useFrame = Boolean(files.firstFrame)
    && !images.length
    && !videos.length
    && !audios.length;
  const command = useFrame ? 'frame2video' : 'omni2video';
  const args: string[] = [command, '--model', model, '--prompt', request.prompt, '--duration', String(request.durationSec)];
  const params = sizeToCliParams(request.size);
  if (useFrame) {
    args.push('--first-frame', files.firstFrame!);
    if (files.lastFrame) args.push('--last-frame', files.lastFrame);
    if (params.resolution) args.push('--resolution', params.resolution);
  } else {
    if (params.aspectRatio) args.push('--aspect-ratio', params.aspectRatio);
    if (params.resolution) args.push('--resolution', params.resolution);
    const allImages = files.firstFrame && !images.includes(files.firstFrame)
      ? [files.firstFrame, ...images]
      : images;
    for (const image of allImages) args.push('--images', image);
    for (const video of videos) args.push('--videos', video);
    for (const audio of audios) args.push('--audios', audio);
  }
  args.push('--yes', '--json');
  return { command, args };
}

async function executablePath(opts: HappyWanCliDeps = {}): Promise<string | null> {
  if (opts.executable) return opts.executable;
  return await (opts.runner || DEFAULT_RUNNER).locate('happywan');
}

async function runHappyWan(
  args: string[],
  opts: HappyWanCliDeps = {},
  timeoutMs = 120000,
): Promise<{ bin: string; result: RunCmdResult }> {
  const bin = await executablePath(opts);
  if (!bin) {
    throw new HappyWanCliError({
      code: 'HAPPYWAN_CLI_NOT_INSTALLED',
      message: '未检测到 happywan CLI。请按官方指南安装后再试。',
    });
  }
  const runner = opts.runner || DEFAULT_RUNNER;
  const result = await runner.run(bin, args, { timeoutMs, maxBuffer: 16 * 1024 * 1024 });
  return { bin, result };
}

export async function probeHappyWanCli(opts: HappyWanCliDeps = {}): Promise<HappyWanCliState> {
  const guidance = [
    `官方接入说明：${HAPPYWAN_CLI_GUIDE_URL}`,
    '安装后在终端运行 happywan login 完成授权',
    '可用 happywan whoami --json 核对登录状态',
    '刚完成安装但仍显示未安装时，请重启言智以刷新系统 PATH',
  ];
  const bin = await executablePath(opts);
  if (!bin) {
    return {
      engine: 'happywan',
      status: 'not_installed',
      installed: false,
      loggedIn: false,
      detail: '未检测到 HappyWan CLI。安装与登录需由用户在终端显式完成。',
      guidance,
    };
  }
  const runner = opts.runner || DEFAULT_RUNNER;
  let version = '';
  const versionJsonRun = await runner.run(bin, ['--version', '--json'], { timeoutMs: 10000, maxBuffer: 1024 * 1024 });
  if (versionJsonRun.ok) {
    const parsed = extractLastJsonObject(versionJsonRun.stdout);
    version = stringValue(parsed?.version) || stringValue(parsed?.result);
  }
  if (!version) {
    const versionRun = await runner.run(bin, ['--version'], { timeoutMs: 10000, maxBuffer: 1024 * 1024 });
    version = versionRun.ok ? versionRun.stdout.trim() : '';
  }
  if (!version) {
    return {
      engine: 'happywan',
      status: 'error',
      installed: true,
      loggedIn: false,
      detail: '检测到 happywan，但版本探测失败，请检查 CLI 安装是否完整。',
      guidance,
    };
  }
  const who = await runner.run(bin, ['whoami', '--json'], { timeoutMs: 15000, maxBuffer: 2 * 1024 * 1024 });
  const login = who.ok ? parseHappyWanWhoami(who.stdout) : { loggedIn: false };
  if (login.loggedIn) {
    return {
      engine: 'happywan',
      status: 'ready',
      installed: true,
      loggedIn: true,
      version,
      ...(login.activeRegion ? { activeRegion: login.activeRegion } : {}),
      ...(login.regions ? { regions: login.regions } : {}),
      detail: `HappyWan CLI ${version} 已登录${login.activeRegion ? `（${login.activeRegion}）` : ''}，模型能力运行时发现。`,
      guidance,
    };
  }
  return {
    engine: 'happywan',
    status: 'installed',
    installed: true,
    loggedIn: false,
    version,
    ...(login.regions ? { regions: login.regions } : {}),
    detail: `已检测到 HappyWan CLI ${version}，但尚未登录。请在终端运行 happywan login 后重新检测。`,
    guidance,
  };
}

export async function discoverHappyWanModels(
  opts: HappyWanCliDeps & { available?: boolean } = {},
): Promise<DramaVideoModelContract[]> {
  const bin = await executablePath(opts);
  if (!bin) return [];
  const runner = opts.runner || DEFAULT_RUNNER;
  let modelsRun: RunCmdResult;
  if (opts.available) {
    modelsRun = await runner.run(bin, ['models', '--available', '--json'], {
      timeoutMs: 30000,
      maxBuffer: 4 * 1024 * 1024,
    });
    if (!modelsRun.ok) {
      modelsRun = await runner.run(bin, ['models', '--json'], {
        timeoutMs: 15000,
        maxBuffer: 4 * 1024 * 1024,
      });
    }
  } else {
    modelsRun = await runner.run(bin, ['models', '--json'], {
      timeoutMs: 15000,
      maxBuffer: 4 * 1024 * 1024,
    });
  }
  if (!modelsRun.ok) return [];
  const helpRun = await runner.run(bin, ['omni2video', '--help'], {
    timeoutMs: 15000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const helpText = helpRun.ok ? helpRun.stdout : '';
  return parseHappyWanModels(modelsRun.stdout, helpText);
}

export async function submitHappyWanVideo(
  request: LibtvVideoGenerateRequest,
  files: HappyWanGenerationFiles,
  opts: HappyWanCliDeps = {},
): Promise<HappyWanSubmitResult> {
  const built = buildHappyWanGenerationCommand(request, files);
  // 官方 Agent 指南要求付费提交前先做本地 dry-run 校验；dry-run 不联网、不扣费。
  const dryArgs = [...built.args.filter((arg) => arg !== '--yes' && arg !== '--json'), '--dry-run', '--json'];
  const dryRun = await runHappyWan(dryArgs, opts, 120000);
  const dryText = [dryRun.result.stdout, dryRun.result.stderr].filter(Boolean).join('\n');
  const dryJson = extractLastJsonObject(dryText);
  if (!dryRun.result.ok || dryJson?.ok === false) {
    const dryError = asRecord(dryJson?.error);
    throw new HappyWanCliError({
      code: stringValue(dryError.code) || 'HAPPYWAN_VALIDATION_FAILED',
      message: stringValue(dryError.message) || dryRun.result.error || dryRun.result.stderr || 'HappyWan 参数或本地素材校验失败',
      stage: stringValue(dryJson?.stage) || 'validated',
    });
  }
  const { result } = await runHappyWan(built.args, opts, 10 * 60 * 1000);
  const text = [result.stdout, result.stderr].filter(Boolean).join('\n');
  if (!result.ok && !extractLastJsonObject(text)) {
    const outcomeUnknown = result.timedOut || !result.code;
    throw new HappyWanCliError({
      code: outcomeUnknown ? 'SUBMIT_OUTCOME_UNKNOWN' : 'HAPPYWAN_CLI_FAILED',
      message: result.error || result.stderr || `happywan ${built.command} 执行失败`,
      outcomeUnknown,
    });
  }
  const parsed = parseHappyWanSubmitResult(text);
  if (!parsed.ok && parsed.outcomeUnknown) {
    throw new HappyWanCliError({
      code: 'SUBMIT_OUTCOME_UNKNOWN',
      message: 'HappyWan 提交结果未知，可能已扣费或已进入任务中心。请先在 HappyWan 任务中心核对，不要自动重试。',
      outcomeUnknown: true,
      traceId: parsed.traceId,
    });
  }
  if (!parsed.taskId && !parsed.outputUrls?.length) {
    throw new HappyWanCliError({
      code: 'HAPPYWAN_NO_TASK_ID',
      message: 'HappyWan CLI 未返回任务 ID，已停止等待以避免重复提交。',
      outcomeUnknown: true,
    });
  }
  return parsed;
}

export async function pollHappyWanTask(
  taskId: string,
  opts: HappyWanCliDeps = {},
): Promise<HappyWanTaskResult> {
  const { result } = await runHappyWan(['task', taskId, '--json'], opts, 30000);
  const text = [result.stdout, result.stderr].filter(Boolean).join('\n');
  if (!result.ok && !extractLastJsonObject(text)) {
    throw new HappyWanCliError({
      code: 'HAPPYWAN_TASK_QUERY_FAILED',
      message: result.error || result.stderr || 'HappyWan 任务查询失败',
    });
  }
  return parseHappyWanTaskResult(text);
}

async function newestVideoInDir(dir: string): Promise<string | null> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    const files: Array<{ file: string; mtime: number }> = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const file = path.join(dir, entry.name);
      const info = await stat(file);
      if (info.isFile() && /\.(mp4|mov|webm|mkv)$/i.test(entry.name)) {
        files.push({ file, mtime: info.mtimeMs });
      }
    }
    files.sort((a, b) => b.mtime - a.mtime);
    return files[0]?.file || null;
  } catch {
    return null;
  }
}

export async function downloadHappyWanTask(
  taskId: string,
  outputDir: string,
  opts: HappyWanCliDeps = {},
): Promise<{ file?: string; files: string[]; raw?: unknown }> {
  await mkdir(outputDir, { recursive: true });
  const { result } = await runHappyWan(
    ['download', taskId, '--output-dir', outputDir, '--if-exists', 'skip', '--json'],
    opts,
    10 * 60 * 1000,
  );
  const text = [result.stdout, result.stderr].filter(Boolean).join('\n');
  const json = extractLastJsonObject(text);
  if (json?.ok === false) {
    const err = asRecord(json.error);
    throw new HappyWanCliError({
      code: stringValue(err.code) || 'HAPPYWAN_DOWNLOAD_FAILED',
      message: stringValue(err.message) || 'HappyWan 产物下载失败',
      stage: stringValue(json.stage) || undefined,
    });
  }
  const files = collectFilePaths(payloadOf(json || {}));
  const existing = files.filter((file) => path.isAbsolute(file));
  if (!existing.length) {
    const fallback = await newestVideoInDir(outputDir);
    if (fallback) existing.push(fallback);
  }
  return {
    ...(existing[0] ? { file: existing[0] } : {}),
    files: existing,
    raw: json || text,
  };
}
