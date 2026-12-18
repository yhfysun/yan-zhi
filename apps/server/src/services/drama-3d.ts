import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  CreateDrama3dJobInput,
  Drama3dJob,
  Drama3dJobStage,
  Drama3dJobStatus,
  Drama3dMode,
  Drama3dProvider,
  Drama3dQuality,
  Drama3dTargetKind,
  DramaRenderReference,
  DramaSceneComposition,
} from '@yan-zhi/shared';
import { db, decrypt, encrypt } from '../host-bridge.js';
import { resolveArtifactRoot } from './artifact-dir.js';
import { createLogger } from './logger.js';
import { fetchOutbound, readResponseBytesLimited } from './outbound-url.js';

const logger = createLogger('drama-3d');
const REPLICATE_API = 'https://api.replicate.com/v1';
const MESHY_API = 'https://api.meshy.ai/openapi/v2';
// 契约来源：
// - https://docs.meshy.ai/en/api/text-to-3d
// - https://replicate.com/docs/reference/http#predictions.create
// - https://replicate.com/docs/reference/http#predictions.get
// - https://replicate.com/firtoz/trellis
// - https://replicate.com/black-forest-labs/flux-schnell
const TRELLIS_VERSION = 'firtoz/trellis:e8f6c45206993f297372f5436b90350817bd9b4a0d52d2a76df50c1c8afa2b3c';
const FLUX_SCHNELL_VERSION = 'black-forest-labs/flux-schnell';
const MAX_REFERENCE_DATA_URL = 350 * 1024;
const MAX_MODEL_BYTES = 200 * 1024 * 1024;
const MAX_RENDER_BYTES = 80 * 1024 * 1024;
const ACTIVE = new Set<string>();

interface StoredDrama3dJob extends Drama3dJob {
  userId: string;
  referencePath?: string;
  vectorizedSource?: boolean;
}

interface StoredDramaRender {
  reference: DramaRenderReference;
  userId: string;
  projectId: string;
  shotId: string;
}

export interface SaveDramaRenderInput {
  projectId: string;
  shotId: string;
  kind: 'still' | 'previs';
  dataUrl: string;
  width: number;
  height: number;
  durationSec?: number;
  composition?: DramaSceneComposition;
}

export type {
  CreateDrama3dJobInput,
  Drama3dJob,
  Drama3dJobStage,
  Drama3dJobStatus,
  Drama3dMode,
  Drama3dQuality,
  Drama3dTargetKind,
};

interface ReplicatePrediction {
  id?: string;
  status?: string;
  output?: unknown;
  error?: string | null;
  logs?: string | null;
}

interface MeshyTask {
  id?: string;
  result?: string;
  type?: string;
  status?: 'PENDING' | 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED' | 'CANCELED';
  progress?: number;
  model_urls?: { glb?: string; fbx?: string; usdz?: string; obj?: string; stl?: string };
  thumbnail_url?: string;
  alpha_thumbnail_url?: string;
  task_error?: { message?: string; [key: string]: unknown } | null;
  consumed_credits?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function buildMeshyPreviewPayload(input: {
  prompt: string;
  targetKind: Drama3dTargetKind;
  quality: Drama3dQuality;
}): Record<string, unknown> {
  return {
    mode: 'preview',
    prompt: input.prompt.slice(0, 800),
    ai_model: 'meshy-7.1',
    geometry_resolution: input.quality === 'high' ? '2k' : 'standard',
    should_remesh: true,
    target_polycount: input.quality === 'high' ? 100000 : 30000,
    ...(input.targetKind === 'character' ? { pose_mode: 'a-pose' } : {}),
    auto_size: true,
    origin_at: 'bottom',
    target_formats: ['glb'],
    alpha_thumbnail: true,
    moderation: true,
  };
}

export function buildMeshyRefinePayload(input: {
  previewTaskId: string;
  quality: Drama3dQuality;
}): Record<string, unknown> {
  return {
    mode: 'refine',
    preview_task_id: input.previewTaskId,
    enable_pbr: true,
    texture_resolution: input.quality === 'high' ? '4k' : '2k',
    target_formats: ['glb'],
    alpha_thumbnail: true,
    moderation: true,
  };
}

function tokenConfigKey(userId: string): string {
  return `drama_3d_replicate_token:${userId || 'guest'}`;
}

function meshyTokenConfigKey(userId: string): string {
  return `drama_3d_meshy_token:${userId || 'guest'}`;
}

function safeUserKey(userId: string): string {
  return crypto.createHash('sha1').update(userId || 'guest').digest('hex').slice(0, 12);
}

function jobRoot(userId: string): string {
  return path.join(resolveArtifactRoot(), '.yan-zhi', 'drama-3d', safeUserKey(userId));
}

function renderRoot(userId: string): string {
  return path.join(jobRoot(userId), 'renders');
}

function renderMetaPath(userId: string, renderId: string): string {
  if (!/^dr_[A-Za-z0-9_-]{8,80}$/.test(renderId)) throw new Error('演播帧 id 无效');
  return path.join(renderRoot(userId), `${renderId}.json`);
}

function jobDir(userId: string, jobId: string): string {
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(jobId)) throw new Error('3D 任务 id 无效');
  return path.join(jobRoot(userId), jobId);
}

function jobMetaPath(userId: string, jobId: string): string {
  return path.join(jobDir(userId, jobId), 'job.json');
}

function publicJob(job: StoredDrama3dJob): Drama3dJob {
  const {
    userId: _userId,
    referencePath: _referencePath,
    vectorizedSource: _vectorizedSource,
    modelFile: _modelFile,
    referenceUrl: _referenceUrl,
    ...visible
  } = job;
  return visible;
}

function readJob(userId: string, jobId: string): StoredDrama3dJob | null {
  try {
    const raw = fs.readFileSync(jobMetaPath(userId, jobId), 'utf8');
    const parsed = JSON.parse(raw) as StoredDrama3dJob;
    if (!parsed || parsed.userId !== userId || parsed.id !== jobId) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeJob(job: StoredDrama3dJob): void {
  const dir = jobDir(job.userId, job.id);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, 'job.json');
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(job, null, 2), 'utf8');
  fs.renameSync(temp, target);
}

function getStoredToken(key: string): string {
  const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(key) as
    | { value?: string | null }
    | undefined;
  if (!row?.value) throw new Error('尚未配置 3D 生成服务 Token');
  return decrypt(row.value).trim();
}

function getToken(userId: string, provider: Drama3dProvider): string {
  const key = provider === 'meshy' ? meshyTokenConfigKey(userId) : tokenConfigKey(userId);
  try {
    return getStoredToken(key);
  } catch {
    throw new Error(`尚未配置 ${provider === 'meshy' ? 'Meshy' : 'Replicate'} API Token`);
  }
}

function tokenConfigured(userId: string, provider: Drama3dProvider): boolean {
  try {
    return !!getStoredToken(provider === 'meshy' ? meshyTokenConfigKey(userId) : tokenConfigKey(userId));
  } catch {
    return false;
  }
}

export function getDrama3dConfig(userId: string) {
  return {
    defaultTextProvider: 'meshy' as const,
    defaultImageProvider: 'replicate' as const,
    hasMeshyToken: tokenConfigured(userId, 'meshy'),
    hasReplicateToken: tokenConfigured(userId, 'replicate'),
    models: {
      textTo3d: 'meshy-7.1',
      textToImage: 'black-forest-labs/flux-schnell',
      imageTo3d: 'firtoz/trellis',
    },
    pricing: {
      currency: 'USD',
      trellisApproxPerRun: 0.038,
      note: '文字生成使用 Meshy preview + refine 两阶段；参考图生成使用 Replicate TRELLIS。实际费用以对应服务商账单为准。',
    },
  };
}

export async function saveDrama3dToken(
  userId: string,
  provider: Drama3dProvider,
  apiToken: string | null,
): Promise<void> {
  const key = provider === 'meshy' ? meshyTokenConfigKey(userId) : tokenConfigKey(userId);
  if (!apiToken) {
    db.prepare('DELETE FROM app_config WHERE key = ?').run(key);
    return;
  }
  const token = apiToken.trim();
  if (token.length < 20 || token.length > 500) {
    throw new Error(`${provider === 'meshy' ? 'Meshy' : 'Replicate'} API Token 格式不正确`);
  }
  if (provider === 'meshy') {
    await meshyRequest(token, '/text-to-3d?page_size=1');
  } else {
    await replicateFetch(token, '/account');
  }
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run(key, encrypt(token), Date.now());
}

async function replicateFetch<T>(
  token: string,
  endpoint: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetchOutbound(
    `${REPLICATE_API}${endpoint}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
      signal: init.signal || AbortSignal.timeout(65000),
    },
    { label: 'Replicate API 地址' },
  );
  const text = (await readResponseBytesLimited(response, 4 * 1024 * 1024)).toString('utf8');
  if (!response.ok) {
    let detail = text.slice(0, 1200);
    try {
      const parsed = JSON.parse(text) as { detail?: unknown; error?: unknown; title?: unknown };
      detail = String(parsed.detail || parsed.error || parsed.title || detail);
    } catch {
      // 保留原始文本
    }
    throw new Error(`Replicate ${response.status}: ${detail}`);
  }
  return JSON.parse(text) as T;
}

async function meshyRequest<T>(token: string, endpoint: string, init: RequestInit = {}): Promise<T> {
  const response = await fetchOutbound(
    `${MESHY_API}${endpoint}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
      signal: init.signal || AbortSignal.timeout(65000),
    },
    { label: 'Meshy API 地址' },
  );
  const text = (await readResponseBytesLimited(response, 4 * 1024 * 1024)).toString('utf8');
  if (!response.ok) {
    let detail = text.slice(0, 1200);
    try {
      const parsed = JSON.parse(text) as { message?: unknown; error?: unknown; detail?: unknown };
      detail = String(parsed.message || parsed.error || parsed.detail || detail);
    } catch {
      // 保留原始文本
    }
    throw new Error(`Meshy ${response.status}: ${detail}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

async function createPrediction(token: string, version: string, input: Record<string, unknown>): Promise<ReplicatePrediction> {
  return replicateFetch<ReplicatePrediction>(token, '/predictions', {
    method: 'POST',
    headers: { Prefer: 'wait=60' },
    body: JSON.stringify({ version, input }),
  });
}

async function getPrediction(token: string, id: string): Promise<ReplicatePrediction> {
  return replicateFetch<ReplicatePrediction>(token, `/predictions/${encodeURIComponent(id)}`);
}

function predictionError(prediction: ReplicatePrediction): string {
  return String(prediction.error || '').trim() || 'Replicate 任务失败';
}

function referenceUrlOf(prediction: ReplicatePrediction): string {
  if (typeof prediction.output === 'string') return prediction.output;
  if (Array.isArray(prediction.output) && typeof prediction.output[0] === 'string') return prediction.output[0];
  throw new Error('文生图任务没有返回可用图片');
}

function modelFileOf(prediction: ReplicatePrediction): string {
  const output = prediction.output as Record<string, unknown> | null;
  const url = output && typeof output.model_file === 'string' ? output.model_file : '';
  if (!url) throw new Error('3D 生成任务没有返回 GLB 文件');
  return url;
}

async function waitForPrediction(
  token: string,
  id: string,
  onUpdate: (prediction: ReplicatePrediction) => void,
  timeoutMs = 300000,
): Promise<ReplicatePrediction> {
  const deadline = Date.now() + timeoutMs;
  let current = await getPrediction(token, id);
  onUpdate(current);
  while (current.status !== 'succeeded') {
    if (current.status === 'failed' || current.status === 'canceled') throw new Error(predictionError(current));
    if (Date.now() >= deadline) throw new Error('3D 生成超时，请稍后重试');
    await sleep(2500);
    current = await getPrediction(token, id);
    onUpdate(current);
  }
  return current;
}

async function downloadReplicateAsset(token: string, url: string, target: string, maxBytes: number): Promise<number> {
  const response = await fetchOutbound(
    url,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(120000),
    },
    { label: '3D 模型下载地址' },
  );
  if (!response.ok) throw new Error(`模型下载失败（HTTP ${response.status}）`);
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error('生成模型超过 200MB，拒绝下载');
  const buffer = await readResponseBytesLimited(response, maxBytes);
  if (buffer.length <= 0) throw new Error('生成模型文件为空');
  if (buffer.length > maxBytes) throw new Error('生成模型超过 200MB，拒绝下载');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  return buffer.length;
}

function parseReferenceDataUrl(dataUrl: string): { mime: string; buffer: Buffer } {
  const raw = String(dataUrl || '');
  if (!raw.startsWith('data:image/')) throw new Error('参考图必须是图片 Data URL');
  if (raw.length > MAX_REFERENCE_DATA_URL) throw new Error('参考图压缩后仍超过 256KB');
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(raw);
  if (!match) throw new Error('参考图 Data URL 格式无效');
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_REFERENCE_DATA_URL * 0.75) throw new Error('参考图大小无效');
  return { mime: match[1], buffer };
}

export function decodeDramaRenderDataUrl(
  dataUrl: string,
  kind: 'still' | 'previs',
): { mime: string; extension: '.png' | '.jpg' | '.webm'; buffer: Buffer } {
  const raw = String(dataUrl || '');
  const allowed = kind === 'still'
    ? /^data:(image\/png|image\/jpeg);base64,([A-Za-z0-9+/=\r\n]+)$/
    : /^data:(video\/webm)(?:;codecs=[^;,]+)?;base64,([A-Za-z0-9+/=\r\n]+)$/;
  const match = allowed.exec(raw);
  if (!match) {
    throw new Error(kind === 'still' ? '演播帧必须是 PNG/JPEG Data URL' : '预演视频必须是 WebM Data URL');
  }
  if (raw.length > Math.ceil(MAX_RENDER_BYTES * 1.4)) throw new Error('3D 演播产物超过 80MB，拒绝保存');
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length || buffer.length > MAX_RENDER_BYTES) throw new Error('3D 演播产物大小无效');
  if (kind === 'still' && match[1] === 'image/png') {
    if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('演播帧不是有效 PNG');
    return { mime: 'image/png', extension: '.png', buffer };
  }
  if (kind === 'still') {
    if (buffer[0] !== 0xFF || buffer[1] !== 0xD8) throw new Error('演播帧不是有效 JPEG');
    return { mime: 'image/jpeg', extension: '.jpg', buffer };
  }
  if (buffer.subarray(0, 4).toString('hex') !== '1a45dfa3') throw new Error('预演视频不是有效 WebM');
  return { mime: 'video/webm', extension: '.webm', buffer };
}

function safePathSegment(value: string): string {
  return crypto.createHash('sha1').update(String(value || '')).digest('hex').slice(0, 16);
}

export function saveDrama3dRender(userId: string, input: SaveDramaRenderInput): DramaRenderReference {
  const decoded = decodeDramaRenderDataUrl(input.dataUrl, input.kind);
  const projectId = String(input.projectId || '').trim();
  const shotId = String(input.shotId || '').trim();
  if (!projectId || !shotId) throw new Error('projectId 与 shotId 必填');
  const width = Math.max(1, Math.min(8192, Math.round(Number(input.width) || 1)));
  const height = Math.max(1, Math.min(8192, Math.round(Number(input.height) || 1)));
  const durationSec = input.kind === 'previs'
    ? Math.max(0.1, Math.min(60, Number(input.durationSec) || 4))
    : undefined;
  const id = `dr_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
  const dir = path.join(renderRoot(userId), safePathSegment(projectId), safePathSegment(shotId));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}${decoded.extension}`);
  fs.writeFileSync(file, decoded.buffer);
  const now = Date.now();
  const reference: DramaRenderReference = {
    id,
    kind: input.kind,
    file,
    url: `/plugin/clip-mode/3d/renders/${id}`,
    mimeType: decoded.mime,
    width,
    height,
    ...(durationSec ? { durationSec } : {}),
    ...(input.composition ? { composition: input.composition } : {}),
    createdAt: now,
  };
  const stored: StoredDramaRender = {
    reference,
    userId,
    projectId,
    shotId,
  };
  const meta = renderMetaPath(userId, id);
  const temp = `${meta}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(stored, null, 2), 'utf8');
  fs.renameSync(temp, meta);
  return reference;
}

export function drama3dRenderArtifact(
  userId: string,
  renderId: string,
): { file: string; mimeType: string } | null {
  try {
    const raw = fs.readFileSync(renderMetaPath(userId, renderId), 'utf8');
    const stored = JSON.parse(raw) as StoredDramaRender;
    if (stored.userId !== userId || stored.reference.id !== renderId) return null;
    const file = stored.reference.file;
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    return { file, mimeType: stored.reference.mimeType };
  } catch {
    return null;
  }
}

export function createDrama3dJob(userId: string, input: CreateDrama3dJobInput): Drama3dJob {
  const provider: Drama3dProvider = input.mode === 'text' ? 'meshy' : 'replicate';
  if (!tokenConfigured(userId, provider)) {
    throw new Error(`请先配置 ${provider === 'meshy' ? 'Meshy' : 'Replicate'} API Token`);
  }
  const prompt = String(input.prompt || '').trim();
  if (input.mode === 'text' && prompt.length < 6) throw new Error('文字生成需要至少 6 个字符的描述');
  if (input.mode === 'image') parseReferenceDataUrl(String(input.sourceImageDataUrl || ''));
  if (!input.projectId || !input.targetId || !input.targetName) throw new Error('缺少作品或目标资产信息');
  if (input.targetKind !== 'character' && input.targetKind !== 'scene' && input.targetKind !== 'prop') {
    throw new Error('目标类型无效');
  }

  const now = Date.now();
  const id = `d3d_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
  const job: StoredDrama3dJob = {
    id,
    userId,
    projectId: String(input.projectId),
    targetKind: input.targetKind,
    targetId: String(input.targetId),
    targetName: String(input.targetName).slice(0, 120),
    mode: input.mode,
    quality: input.quality === 'high' ? 'high' : 'standard',
    prompt: prompt.slice(0, 4000),
    status: 'queued',
    stage: 'queued',
    progress: 3,
    provider,
    model: provider === 'meshy' ? 'meshy-7.1' : 'firtoz/trellis',
    createdAt: now,
    updatedAt: now,
  };
  writeJob(job);

  if (input.mode === 'image') {
    const source = parseReferenceDataUrl(String(input.sourceImageDataUrl || ''));
    const extension = source.mime.includes('png') ? 'png' : source.mime.includes('webp') ? 'webp' : 'jpg';
    const referencePath = path.join(jobDir(userId, id), `reference.${extension}`);
    fs.writeFileSync(referencePath, source.buffer);
    job.referencePath = referencePath;
    job.referenceReady = true;
    writeJob(job);
  }
  return publicJob(job);
}

export function getDrama3dJob(userId: string, jobId: string): Drama3dJob | null {
  const job = readJob(userId, jobId);
  if (!job) return null;
  if (!['succeeded', 'failed', 'canceled'].includes(job.status)) resumeDrama3dJob(userId, jobId);
  return publicJob(job);
}

export function drama3dArtifact(userId: string, jobId: string, kind: 'model' | 'reference'): string | null {
  const job = readJob(userId, jobId);
  if (!job) return null;
  const file = kind === 'model' ? job.modelFile : job.referencePath;
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  return file;
}

export async function cancelDrama3dJob(userId: string, jobId: string): Promise<boolean> {
  const job = readJob(userId, jobId);
  if (!job) return false;
  if (['succeeded', 'failed', 'canceled'].includes(job.status)) return true;
  const predictionId = job.meshPredictionId || job.referencePredictionId;
  if (predictionId) {
    try {
      const token = getToken(userId, 'replicate');
      await replicateFetch(token, `/predictions/${encodeURIComponent(predictionId)}/cancel`, { method: 'POST' });
    } catch (error) {
      logger.warn('取消 Replicate 任务失败', error);
    }
  }
  job.status = 'canceled';
  job.stage = 'canceled';
  job.progress = 0;
  job.updatedAt = Date.now();
  writeJob(job);
  return true;
}

export function resumeDrama3dJob(userId: string, jobId: string): void {
  const key = `${userId}:${jobId}`;
  if (ACTIVE.has(key)) return;
  ACTIVE.add(key);
  void processDrama3dJob(userId, jobId).finally(() => ACTIVE.delete(key));
}

async function processDrama3dJob(userId: string, jobId: string): Promise<void> {
  const job = readJob(userId, jobId);
  if (!job) return;
  if (job.provider === 'meshy') {
    await processMeshyDrama3dJob(userId, jobId);
  } else {
    await processReplicateDrama3dJob(userId, jobId);
  }
}

function meshyTaskError(task: MeshyTask): string {
  return String(task.task_error?.message || '').trim() || 'Meshy 3D 任务失败';
}

async function waitForMeshyTask(
  token: string,
  id: string,
  onUpdate: (task: MeshyTask) => void,
  timeoutMs = 600000,
): Promise<MeshyTask> {
  const deadline = Date.now() + timeoutMs;
  let task = await meshyRequest<MeshyTask>(token, `/text-to-3d/${encodeURIComponent(id)}`);
  onUpdate(task);
  while (task.status !== 'SUCCEEDED') {
    if (task.status === 'FAILED' || task.status === 'CANCELED') throw new Error(meshyTaskError(task));
    if (Date.now() >= deadline) throw new Error('Meshy 3D 生成超时，请稍后重试');
    await sleep(2500);
    task = await meshyRequest<MeshyTask>(token, `/text-to-3d/${encodeURIComponent(id)}`);
    onUpdate(task);
  }
  return task;
}

async function downloadPublicAsset(url: string, target: string, maxBytes: number): Promise<number> {
  const response = await fetchOutbound(
    url,
    { signal: AbortSignal.timeout(120000) },
    { label: '3D 模型下载地址' },
  );
  if (!response.ok) throw new Error(`模型下载失败（HTTP ${response.status}）`);
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error('生成模型超过 200MB，拒绝下载');
  const buffer = await readResponseBytesLimited(response, maxBytes);
  if (!buffer.length) throw new Error('生成模型文件为空');
  if (buffer.length > maxBytes) throw new Error('生成模型超过 200MB，拒绝下载');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  return buffer.length;
}

async function processMeshyDrama3dJob(userId: string, jobId: string): Promise<void> {
  const initial = readJob(userId, jobId);
  if (!initial || ['succeeded', 'failed', 'canceled'].includes(initial.status)) return;
  let job = initial;
  const update = (patch: Partial<StoredDrama3dJob>) => {
    job = { ...job, ...patch, updatedAt: Date.now() };
    writeJob(job);
  };

  try {
    const token = getToken(userId, 'meshy');
    update({ status: 'running', stage: 'reference', progress: Math.max(5, job.progress), error: undefined });

    let previewTask: MeshyTask;
    if (job.previewTaskId) {
      previewTask = await waitForMeshyTask(token, job.previewTaskId, (task) => {
        update({
          status: 'running',
          stage: 'reference',
          progress: Math.max(job.progress, Math.round((Number(task.progress) || 0) * 0.46)),
        });
      });
    } else {
      const created = await meshyRequest<MeshyTask>(token, '/text-to-3d', {
        method: 'POST',
        body: JSON.stringify(buildMeshyPreviewPayload(job)),
      });
      if (!created.result) throw new Error('Meshy 未返回 preview 任务 id');
      update({ previewTaskId: created.result, stage: 'reference', progress: 8 });
      previewTask = await waitForMeshyTask(token, created.result, (task) => {
        update({
          status: 'running',
          stage: 'reference',
          progress: Math.max(job.progress, Math.round((Number(task.progress) || 0) * 0.46)),
        });
      });
    }

    const thumbnailUrl = previewTask.alpha_thumbnail_url || previewTask.thumbnail_url || '';
    if (thumbnailUrl) {
      const referencePath = path.join(jobDir(userId, jobId), 'reference.png');
      await downloadPublicAsset(thumbnailUrl, referencePath, 20 * 1024 * 1024);
      update({ referenceReady: true, referencePath, referenceUrl: thumbnailUrl });
    }

    let refineTask: MeshyTask;
    if (job.refineTaskId) {
      refineTask = await waitForMeshyTask(token, job.refineTaskId, (task) => {
        update({
          status: 'running',
          stage: 'mesh',
          progress: Math.max(50, 50 + Math.round((Number(task.progress) || 0) * 0.4)),
        });
      });
    } else {
      if (!job.previewTaskId) throw new Error('Meshy preview 任务 id 缺失');
      const created = await meshyRequest<MeshyTask>(token, '/text-to-3d', {
        method: 'POST',
        body: JSON.stringify(buildMeshyRefinePayload({
          previewTaskId: job.previewTaskId,
          quality: job.quality,
        })),
      });
      if (!created.result) throw new Error('Meshy 未返回 refine 任务 id');
      update({ refineTaskId: created.result, stage: 'mesh', progress: 52 });
      refineTask = await waitForMeshyTask(token, created.result, (task) => {
        update({
          status: 'running',
          stage: 'mesh',
          progress: Math.max(52, 50 + Math.round((Number(task.progress) || 0) * 0.4)),
        });
      });
    }

    const modelUrl = refineTask.model_urls?.glb;
    if (!modelUrl) throw new Error('Meshy 任务成功，但没有返回 GLB 下载地址');
    update({ stage: 'download', progress: 92 });
    const fileName = `${job.targetName.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60) || 'meshy-asset'}-${job.id.slice(-8)}.glb`;
    const modelFile = path.join(jobDir(userId, jobId), fileName);
    const fileSize = await downloadPublicAsset(modelUrl, modelFile, MAX_MODEL_BYTES);
    const fd = fs.openSync(modelFile, 'r');
    const magic = Buffer.alloc(4);
    fs.readSync(fd, magic, 0, 4, 0);
    fs.closeSync(fd);
    if (magic.toString('ascii') !== 'glTF') throw new Error('Meshy 下载结果不是有效 GLB 文件');
    update({
      status: 'succeeded',
      stage: 'done',
      progress: 100,
      modelFile,
      fileName,
      fileSize,
      error: undefined,
    });
  } catch (error) {
    const current = readJob(userId, jobId);
    if (current?.status === 'canceled') return;
    const message = error instanceof Error ? error.message : String(error);
    logger.warn(`Meshy 3D 任务 ${jobId} 失败`, error);
    update({ status: 'failed', stage: 'failed', progress: 0, error: message });
  }
}

async function processReplicateDrama3dJob(userId: string, jobId: string): Promise<void> {
  const initial = readJob(userId, jobId);
  if (!initial || ['succeeded', 'failed', 'canceled'].includes(initial.status)) return;
  let job = initial;
  const update = (patch: Partial<StoredDrama3dJob>) => {
    job = { ...job, ...patch, updatedAt: Date.now() };
    writeJob(job);
  };
  const onPrediction = (prediction: ReplicatePrediction) => {
    const logs = String(prediction.logs || '').slice(-5000);
    const progress = prediction.status === 'processing'
      ? Math.min(88, Math.max(job.progress, 40))
      : prediction.status === 'starting'
        ? Math.max(job.progress, 24)
        : job.progress;
    update({ status: 'running', progress, ...(logs ? { logs } : {}) });
  };

  try {
    const token = getToken(userId, 'replicate');
    update({ status: 'running', stage: job.referenceReady ? 'mesh' : 'reference', progress: Math.max(8, job.progress), error: undefined });

    let trellisImage: string;
    if (job.referenceReady && job.referenceUrl) {
      trellisImage = job.referenceUrl;
    } else if (job.referenceReady && job.referencePath) {
      const buffer = fs.readFileSync(job.referencePath);
      const ext = path.extname(job.referencePath).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      trellisImage = `data:${mime};base64,${buffer.toString('base64')}`;
    } else {
      let referencePrediction: ReplicatePrediction;
      if (job.referencePredictionId) {
        referencePrediction = await waitForPrediction(token, job.referencePredictionId, onPrediction);
      } else {
        const created = await createPrediction(token, FLUX_SCHNELL_VERSION, {
          prompt: [
            job.targetKind === 'character'
              ? 'Full body character turnaround reference image'
              : job.targetKind === 'prop'
                ? 'Single isolated everyday prop reference image, studio product photography'
                : '3D environment asset reference image',
            job.prompt,
            'single isolated subject, centered, neutral background, no text, no watermark, no collage, no extra characters',
          ].join(', '),
          aspect_ratio: '1:1',
          output_format: 'png',
          output_quality: 95,
          num_outputs: 1,
        });
        if (!created.id) throw new Error('Replicate 未返回文生图任务 id');
        update({ referencePredictionId: created.id, stage: 'reference', progress: 16 });
        referencePrediction = created.status === 'succeeded'
          ? created
          : await waitForPrediction(token, created.id, onPrediction);
      }
      const referenceUrl = referenceUrlOf(referencePrediction);
      const referencePath = path.join(jobDir(userId, jobId), 'reference.png');
      await downloadReplicateAsset(token, referenceUrl, referencePath, 20 * 1024 * 1024);
      update({ referenceReady: true, referencePath, referenceUrl, stage: 'mesh', progress: 35 });
      trellisImage = referenceUrl;
    }

    let meshPrediction: ReplicatePrediction;
    if (job.meshPredictionId) {
      meshPrediction = await waitForPrediction(token, job.meshPredictionId, onPrediction);
    } else {
      const created = await createPrediction(token, TRELLIS_VERSION, {
        images: [trellisImage],
        generate_model: true,
        generate_color: true,
        generate_normal: false,
        save_gaussian_ply: false,
        return_no_background: false,
        texture_size: job.quality === 'high' ? 2048 : 1024,
        mesh_simplify: job.quality === 'high' ? 0.98 : 0.95,
        ss_sampling_steps: 12,
        slat_sampling_steps: 12,
      });
      if (!created.id) throw new Error('Replicate 未返回 3D 任务 id');
      update({ meshPredictionId: created.id, stage: 'mesh', progress: 42 });
      meshPrediction = created.status === 'succeeded'
        ? created
        : await waitForPrediction(token, created.id, onPrediction);
    }

    const modelUrl = modelFileOf(meshPrediction);
    update({ stage: 'download', progress: 91 });
    const fileName = `${job.targetName.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60) || 'drama-asset'}-${job.id.slice(-8)}.glb`;
    const modelFile = path.join(jobDir(userId, jobId), fileName);
    const fileSize = await downloadReplicateAsset(token, modelUrl, modelFile, MAX_MODEL_BYTES);
    const fd = fs.openSync(modelFile, 'r');
    const magic = Buffer.alloc(4);
    fs.readSync(fd, magic, 0, 4, 0);
    fs.closeSync(fd);
    if (magic.toString('ascii') !== 'glTF') throw new Error('下载结果不是有效 GLB 文件');
    update({
      status: 'succeeded',
      stage: 'done',
      progress: 100,
      modelFile,
      fileName,
      fileSize,
      error: undefined,
    });
  } catch (error) {
    if (job.status === 'canceled') return;
    const message = error instanceof Error ? error.message : String(error);
    logger.warn(`3D 任务 ${jobId} 失败`, error);
    update({ status: 'failed', stage: 'failed', progress: 0, error: message });
  }
}
