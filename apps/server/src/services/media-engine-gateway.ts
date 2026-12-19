/**
 * 统一外部媒体引擎网关。
 *
 * 业务层只认 DramaEngineId / DramaVideoGenerateRequest，不直接依赖 LibTV MCP 或
 * HappyWan CLI。两个适配器共享任务、费用、恢复与失败语义。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type {
  DramaExternalEngineId,
  DramaMediaReference,
  DramaVideoModelContract,
  LibtvVideoGenerateRequest,
} from '@yan-zhi/shared';
import { resolveArtifactDirFor } from '../host-bridge.js';
import {
  createLibtvMediaAdapter,
  type LibtvAdapterDeps,
  type LibtvProviderResult,
  type LibtvSubmitContext,
} from './libtv-media-adapter.js';
import {
  discoverHappyWanModels,
  downloadHappyWanTask,
  pollHappyWanTask,
  probeHappyWanCli,
  submitHappyWanVideo,
  type HappyWanCliDeps,
  type HappyWanGenerationFiles,
} from './happywan-cli.js';

export type MediaEngineProbeStatus =
  | 'not_installed'
  | 'not_connected'
  | 'needs_auth'
  | 'installed'
  | 'ready'
  | 'error';

export interface MediaEngineProbe {
  engine: DramaExternalEngineId;
  status: MediaEngineProbeStatus;
  detail: string;
  guidance: string[];
  version?: string;
  serverId?: string;
  loggedIn?: boolean;
}

export interface MediaEngineTaskRef {
  taskId?: string;
  nodeId?: string;
  projectId?: string;
}

export interface MediaEngineProviderResult extends LibtvProviderResult {
  ok: boolean;
}

export interface MediaEngineSubmitInput {
  userId?: string | null;
  engine: DramaExternalEngineId;
  request: LibtvVideoGenerateRequest;
  references?: DramaMediaReference[];
  context?: LibtvSubmitContext;
}

export interface MediaEngineAdapter {
  id: DramaExternalEngineId;
  probe(userId?: string | null): Promise<MediaEngineProbe>;
  discoverModels(userId?: string | null, opts?: { available?: boolean }): Promise<DramaVideoModelContract[]>;
  submit(
    userId: string | null | undefined,
    request: LibtvVideoGenerateRequest,
    references: DramaMediaReference[],
    context?: LibtvSubmitContext,
  ): Promise<MediaEngineProviderResult>;
  poll(
    userId: string | null | undefined,
    taskRef: MediaEngineTaskRef,
  ): Promise<MediaEngineProviderResult>;
}

export type MediaEngineRegistry = Record<DramaExternalEngineId, MediaEngineAdapter>;

const MAX_REFERENCE_BYTES = 500 * 1024 * 1024;

function safeSegment(value: string): string {
  return String(value || 'unknown').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) || 'unknown';
}

async function downloadReference(url: string, dir: string, hint: string): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('HappyWan 参考素材地址必须是 HTTP/HTTPS');
  }
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HappyWan 参考素材下载失败：HTTP ${res.status}`);
  const length = Number(res.headers.get('content-length') || 0);
  if (length > MAX_REFERENCE_BYTES) throw new Error('HappyWan 参考素材超过 500MB 安全上限');
  const ext = path.extname(parsed.pathname).slice(0, 10) || '.bin';
  const file = path.join(dir, `${safeSegment(hint)}${ext}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_REFERENCE_BYTES) throw new Error('HappyWan 参考素材超过 500MB 安全上限');
  await writeFile(file, bytes);
  return file;
}

function happywanOutputDir(userId: string | null | undefined, taskId: string): string {
  const root = resolveArtifactDirFor({ category: 'intermediate' }).dir;
  return path.join(
    root,
    'drama-external-media',
    'happywan',
    safeSegment(String(userId || 'guest')),
    safeSegment(taskId),
  );
}

export function createHappywanMediaAdapter(deps: HappyWanCliDeps = {}): MediaEngineAdapter {
  return {
    id: 'happywan',
    async probe(): Promise<MediaEngineProbe> {
      const state = await probeHappyWanCli(deps);
      return {
        engine: 'happywan',
        status: state.status === 'installed' ? 'needs_auth' : state.status,
        detail: state.detail,
        guidance: state.guidance,
        ...(state.version ? { version: state.version } : {}),
        loggedIn: state.loggedIn,
      };
    },
    async discoverModels(_userId, opts): Promise<DramaVideoModelContract[]> {
      return await discoverHappyWanModels({ ...deps, available: opts?.available });
    },
    async submit(userId, request, references): Promise<MediaEngineProviderResult> {
      const tempDir = await mkdtemp(path.join(tmpdir(), 'yz-happywan-refs-'));
      try {
        const files: HappyWanGenerationFiles = {
          images: [],
          videos: [],
          audios: [],
        };
        const materialize = async (reference: DramaMediaReference): Promise<string> => {
          if (reference.file) return reference.file;
          if (reference.url) return await downloadReference(reference.url, tempDir, reference.id || reference.label);
          throw new Error(`参考「${reference.label}」缺少文件或地址`);
        };
        for (const reference of references) {
          const file = await materialize(reference);
          if (reference.role === 'first-frame') files.firstFrame = file;
          else if (reference.role === 'last-frame') files.lastFrame = file;
          else if (reference.role === 'audio') files.audios!.push(file);
          else if (reference.role === 'video-motion') files.videos!.push(file);
          else files.images!.push(file);
        }
        if (request.firstFrameFile && !files.firstFrame) files.firstFrame = request.firstFrameFile;
        const submitted = await submitHappyWanVideo(request, files, deps);
        return {
          ok: submitted.ok,
          ...(submitted.taskId ? { taskId: submitted.taskId } : {}),
          ...(submitted.status ? { status: submitted.status } : {}),
          ...(submitted.outputUrls?.length ? { outputUrls: submitted.outputUrls } : {}),
          ...(submitted.traceId ? { traceId: submitted.traceId } : {}),
          ...(submitted.outcomeUnknown ? { outcomeUnknown: true } : {}),
          raw: submitted.raw,
        };
      } finally {
        try { await rm(tempDir, { recursive: true, force: true }); } catch {}
      }
    },
    async poll(userId, taskRef): Promise<MediaEngineProviderResult> {
      if (!taskRef.taskId) {
        return {
          ok: false,
          status: 'failed',
          error: 'HappyWan 任务缺少 taskId，无法恢复查询。',
        };
      }
      const task = await pollHappyWanTask(taskRef.taskId, deps);
      if (task.status !== 'completed') {
        return {
          ok: task.ok,
          taskId: taskRef.taskId,
          ...(task.status ? { status: task.status } : {}),
          ...(task.error ? { error: task.error } : {}),
          ...(task.actualCostCny !== undefined ? { actualCostCny: task.actualCostCny } : {}),
          raw: task.raw,
        };
      }
      try {
        const dir = happywanOutputDir(userId, taskRef.taskId);
        const downloaded = await downloadHappyWanTask(taskRef.taskId, dir, deps);
        return {
          ok: Boolean(downloaded.file),
          taskId: taskRef.taskId,
          status: downloaded.file ? 'completed' : 'review',
          ...(downloaded.file ? { outputFile: downloaded.file } : {}),
          ...(downloaded.file ? {} : { error: '任务已完成，但未找到可下载的视频产物。' }),
          ...(task.actualCostCny !== undefined ? { actualCostCny: task.actualCostCny } : {}),
          raw: task.raw,
        };
      } catch (error) {
        return {
          ok: false,
          taskId: taskRef.taskId,
          status: 'review',
          error: error instanceof Error ? error.message : String(error),
          raw: task.raw,
        };
      }
    },
  };
}

const libtvAdapter = createLibtvMediaAdapter();
const happywanAdapter = createHappywanMediaAdapter();

export function getMediaEngineAdapter(
  engine: DramaExternalEngineId,
  overrides: Partial<Record<DramaExternalEngineId, MediaEngineAdapter>> = {},
): MediaEngineAdapter {
  if (overrides[engine]) return overrides[engine]!;
  return engine === 'happywan' ? happywanAdapter : libtvAdapter;
}

export function createMediaEngineRegistry(input: {
  libtv?: LibtvAdapterDeps;
  happywan?: HappyWanCliDeps;
  override?: Partial<Record<DramaExternalEngineId, MediaEngineAdapter>>;
} = {}): MediaEngineRegistry {
  const libtv = input.libtv
    ? createLibtvMediaAdapter(input.libtv)
    : libtvAdapter;
  const happywan = input.happywan
    ? createHappywanMediaAdapter(input.happywan)
    : happywanAdapter;
  return {
    libtv: input.override?.libtv || libtv,
    happywan: input.override?.happywan || happywan,
  };
}

export async function probeMediaEngine(
  engine: DramaExternalEngineId,
  userId?: string | null,
  registry: MediaEngineRegistry = createMediaEngineRegistry(),
): Promise<MediaEngineProbe> {
  return await registry[engine].probe(userId);
}

export async function discoverMediaEngineModels(
  engine: DramaExternalEngineId,
  userId?: string | null,
  opts: { available?: boolean } = {},
  registry: MediaEngineRegistry = createMediaEngineRegistry(),
): Promise<DramaVideoModelContract[]> {
  return await registry[engine].discoverModels(userId, opts);
}

export async function submitMediaEngineRequest(
  input: MediaEngineSubmitInput,
  registry: MediaEngineRegistry = createMediaEngineRegistry(),
): Promise<MediaEngineProviderResult> {
  return await registry[input.engine].submit(
    input.userId,
    input.request,
    input.references || [],
    input.context || {},
  );
}

export async function pollMediaEngineTask(
  input: {
    userId?: string | null;
    engine: DramaExternalEngineId;
    taskId?: string;
    nodeId?: string;
    projectId?: string;
  },
  registry: MediaEngineRegistry = createMediaEngineRegistry(),
): Promise<MediaEngineProviderResult> {
  return await registry[input.engine].poll(input.userId, input);
}
