/**
 * 带货视频「Video Agent」生产执行器（2026-12-23 P0）。
 *
 * 设计目标：把原来的 prompt 骨架/半成品工程升级为真实可播放成片，同时不造第二套渲染器：
 *   配音 api_tts_speak（实测时长）
 *   → 本地配乐 music_compose（免版权，可关）
 *   → 逐镜素材：免费档 Openverse/原商品图；AI 档 api_image_generate（可选 i2v）
 *   → ClipProject（clip-project.ts 唯一模型）
 *   → clip_project op=render（clip-render.ts 唯一渲染出口）
 *
 * 诚实边界：
 *   - 默认 `motionMode=static` 产出「AI 生图 + 静帧动效」成片，不冒充图生视频。
 *   - 只有用户显式选 i2v 才尝试 api_video_generate；模型不支持首帧/超时/时长不足时
 *     落回静帧并记录 downgradeReason，不返回占位图假装成功。
 *   - 生图失败时仅允许降级到真实原商品图/免版权素材，并保留降级原因；无可用素材即失败。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { executeApiTool, probeMedia } from '../mcp/api-tool-executor.js';
import { resolveFfmpeg } from '../mcp/ffmpeg-runtime.js';
import { runCmd } from './exec-cmd.js';
import { resolveArtifactDirFor } from '../host-bridge.js';
import { registerArtifactFile } from './artifact-hooks.js';
import { writeClipProjectOnSurface } from './clip-store.js';
import { searchOpenverseAssets } from './design-asset-openverse.js';
import { createLogger } from './logger.js';
import {
  DEFAULT_PIPELINE_CONFIG,
  buildAssetQuery,
  buildBgmSpec,
  buildClipProject,
  buildShotImagePrompt,
  computeTimedSegments,
  generateCopywriting,
  imageSizeForRatio,
  isProductShotForSegment,
  type GeneratedScript,
  type PipelineConfig,
  type ProductInput,
  type SellingMode,
} from './video-commerce-pipeline.js';

const logger = createLogger('video-commerce-director');
const BOOT_ID = randomUUID();
const COMMERCE_AGENT_ID = 'a_builtin_commerce_video_agent';

export type CommerceProjectStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type CommerceShotStatus = 'queued' | 'generating' | 'ready' | 'failed';
export type CommerceVariantKind = 'image' | 'video';

export interface CommerceShotVariant {
  id: string;
  kind: CommerceVariantKind;
  file: string;
  url: string;
  engine: string;
  model?: string;
  mode: string;
  note?: string;
  createdAt: number;
}

export interface CommerceShot {
  id: string;
  index: number;
  role: string;
  text: string;
  plannedDurationSec: number;
  productShot: boolean;
  prompt: string;
  status: CommerceShotStatus;
  variants: CommerceShotVariant[];
  selectedVariantId?: string;
  /** 实测语音时长与画面时长（秒） */
  speechDurationSec?: number;
  timelineDurationSec?: number;
  startSec?: number;
  audioFile?: string;
  audioUrl?: string;
  voice?: string;
  voiceEngine?: string;
  error?: string;
  downgradeReason?: string;
  forceRegenerate?: boolean;
  attempts: number;
  updatedAt: number;
}

export interface CommerceProjectProgress {
  stage: 'queued' | 'voice' | 'bgm' | 'shots' | 'assemble' | 'render' | 'done' | 'failed' | 'cancelled';
  current: number;
  total: number;
  percent: number;
  message: string;
}

export interface CommerceAssembly {
  clipProjectFile?: string;
  finalVideo?: {
    file: string;
    url: string;
    bytes: number;
    duration: number;
    cover?: string;
    coverUrl?: string;
  };
  bgm?: {
    file: string;
    url?: string;
    engine: string;
    note?: string;
  };
  note?: string;
}

export interface CommerceProject {
  id: string;
  userId: string;
  title: string;
  product: ProductInput;
  config: PipelineConfig;
  script: GeneratedScript;
  scriptApproval: { approved: boolean; approvedAt: number; revision: number };
  status: CommerceProjectStatus;
  progress: CommerceProjectProgress;
  shots: CommerceShot[];
  assembly?: CommerceAssembly;
  copywriting?: { title: string; tags: string[]; description: string };
  warnings: string[];
  error?: string;
  cancelRequested?: boolean;
  workerBootId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface StartCommerceInput {
  product: ProductInput;
  script: GeneratedScript;
  config?: Partial<PipelineConfig>;
}

type JobMode = 'full' | 'resume' | 'shot' | 'assemble';
const activeJobs = new Map<string, Promise<void>>();

class CommerceCancelledError extends Error {
  constructor() { super('用户已取消生产'); this.name = 'CommerceCancelledError'; }
}

function normalizeConfig(input?: Partial<PipelineConfig>): PipelineConfig {
  const sellingMode = (input?.sellingMode || DEFAULT_PIPELINE_CONFIG.sellingMode) as SellingMode;
  return {
    ...DEFAULT_PIPELINE_CONFIG,
    ...input,
    sellingMode,
    composeTier: input?.composeTier === 'ai' ? 'ai' : 'free',
    aspectRatio: input?.aspectRatio === '1:1' || input?.aspectRatio === '16:9' ? input.aspectRatio : '9:16',
    bgm: input?.bgm !== false,
    motionMode: input?.motionMode === 'i2v' ? 'i2v' : 'static',
  };
}

function projectDir(projectId: string): string {
  return resolveArtifactDirFor({ conversationId: projectId, category: 'intermediate' }).dir;
}

function projectFile(projectId: string): string {
  return path.join(projectDir(projectId), 'commerce-project.json');
}

function assetDir(projectId: string): string {
  return path.join(projectDir(projectId), 'commerce-assets');
}

function safeFileNamePart(value: string): string {
  const cleaned = String(value || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/g, '');
  return (cleaned || '带货成片').slice(0, 40);
}

function mediaUrl(kind: 'images' | 'videos' | 'audios', projectId: string, file: string): string {
  return `/api/generated/${kind}/${projectId}/${encodeURIComponent(path.basename(file))}`;
}

function parseToolJson(result: { isError?: boolean; content?: Array<{ text?: string }> }): Record<string, any> {
  const text = String(result?.content?.[0]?.text || '').trim();
  if (result?.isError) {
    let message = text;
    try {
      const parsed = JSON.parse(text);
      message = String(parsed?.error || parsed?.message || parsed?.detail || text);
    } catch { /* keep raw text */ }
    throw new Error(message || '媒体工具执行失败');
  }
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, any>;
  } catch { /* fall through */ }
  throw new Error(`媒体工具返回非 JSON：${text.slice(0, 200)}`);
}

function ensureProjectConversation(project: CommerceProject): void {
  try {
    const now = Date.now();
    db.prepare(
      `INSERT OR IGNORE INTO conversation
        (id, user_id, title, agent_id, platform_id, model_id, mcp_servers_json, skill_ids_json, pinned, mode, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, NULL, '[]', '[]', 0, 'video-commerce', ?, ?)`,
    ).run(
      project.id,
      project.userId,
      `带货视频：${project.product.name || '未命名商品'}`.slice(0, 80),
      COMMERCE_AGENT_ID,
      now,
      now,
    );
  } catch (e) {
    logger.warn(`[commerce] 创建项目会话失败（产物仍可落盘，但文件登记可能不可用）：${e instanceof Error ? e.message : e}`);
  }
}

async function saveProject(project: CommerceProject): Promise<void> {
  project.updatedAt = Date.now();
  const dir = projectDir(project.id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(projectFile(project.id), JSON.stringify(project, null, 2), 'utf8');
}

async function loadProjectFromDisk(projectId: string): Promise<CommerceProject | null> {
  try {
    const raw = await fs.readFile(projectFile(projectId), 'utf8');
    const parsed = JSON.parse(raw) as CommerceProject;
    if (!parsed || typeof parsed !== 'object' || parsed.id !== projectId) return null;
    if (!Array.isArray(parsed.shots)) parsed.shots = [];
    if (!Array.isArray(parsed.warnings)) parsed.warnings = [];
    return parsed;
  } catch {
    return null;
  }
}

export async function getCommerceProject(userId: string, projectId: string): Promise<CommerceProject | null> {
  const project = await loadProjectFromDisk(projectId);
  if (!project) return null;
  if (project.userId !== userId) return null;
  if (
    (project.status === 'queued' || project.status === 'running')
    && !activeJobs.has(project.id)
    && project.workerBootId
    && project.workerBootId !== BOOT_ID
  ) {
    project.status = 'failed';
    project.error = '服务重启导致生产任务中断，可点击「继续生产」从未完成镜头恢复';
    project.progress = {
      stage: 'failed', current: project.shots.filter((s) => s.selectedVariantId).length,
      total: project.shots.length, percent: project.progress?.percent || 0, message: project.error,
    };
    await saveProject(project);
  }
  return project;
}

function makeShots(script: GeneratedScript, product: ProductInput, config: PipelineConfig): CommerceShot[] {
  const now = Date.now();
  return script.segments.map((seg, index) => ({
    id: seg.id,
    index,
    role: seg.role,
    text: seg.text,
    plannedDurationSec: seg.durationSec,
    productShot: isProductShotForSegment(seg, index, config, product),
    prompt: '',
    status: 'queued',
    variants: [],
    attempts: 0,
    updatedAt: now,
  }));
}

export async function startCommerceProduction(
  userId: string,
  input: StartCommerceInput,
): Promise<CommerceProject> {
  if (!userId) throw new Error('未登录，无法创建视频项目');
  const product: ProductInput = {
    name: String(input.product?.name || '').trim(),
    ...(input.product?.imageUrl ? { imageUrl: String(input.product.imageUrl) } : {}),
    ...(input.product?.category ? { category: String(input.product.category) } : {}),
    ...(input.product?.sellingPoints ? { sellingPoints: String(input.product.sellingPoints) } : {}),
    ...(input.product?.productLink ? { productLink: String(input.product.productLink) } : {}),
  };
  if (!product.name) throw new Error('商品名称必填');
  const script = input.script;
  if (!script || !Array.isArray(script.segments) || !script.segments.length) {
    throw new Error('缺少已确认的脚本，无法进入出片');
  }
  const config = normalizeConfig({
    sellingMode: script.sellingMode || input.config?.sellingMode,
    ...input.config,
  });
  const now = Date.now();
  const id = `vcp-${randomUUID().slice(0, 12)}`;
  const project: CommerceProject = {
    id,
    userId,
    title: script.title || `${product.name} 带货视频`,
    product,
    config,
    script: { ...script, sellingMode: config.sellingMode },
    scriptApproval: { approved: true, approvedAt: now, revision: 1 },
    status: 'queued',
    progress: { stage: 'queued', current: 0, total: script.segments.length, percent: 0, message: '已进入生产队列' },
    shots: makeShots({ ...script, sellingMode: config.sellingMode }, product, config),
    warnings: [],
    workerBootId: BOOT_ID,
    createdAt: now,
    updatedAt: now,
  };
  ensureProjectConversation(project);
  await saveProject(project);
  scheduleJob(project.id, 'full');
  return project;
}

export async function resumeCommerceProduction(userId: string, projectId: string): Promise<CommerceProject> {
  const project = await getCommerceProject(userId, projectId);
  if (!project) throw new Error('视频项目不存在');
  if (activeJobs.has(project.id)) return project;
  project.status = 'queued';
  project.error = undefined;
  project.cancelRequested = false;
  project.workerBootId = BOOT_ID;
  project.progress = {
    stage: 'queued', current: project.shots.filter((s) => !!s.selectedVariantId).length,
    total: project.shots.length, percent: project.progress?.percent || 0, message: '继续生产未完成镜头',
  };
  await saveProject(project);
  scheduleJob(project.id, 'resume');
  return project;
}

export async function retryCommerceShot(userId: string, projectId: string, shotId: string): Promise<CommerceProject> {
  const project = await getCommerceProject(userId, projectId);
  if (!project) throw new Error('视频项目不存在');
  if (activeJobs.has(project.id)) throw new Error('当前项目正在生产，请等待当前步骤结束后再重做镜头');
  const shot = project.shots.find((item) => item.id === shotId);
  if (!shot) throw new Error('镜头不存在');
  shot.forceRegenerate = true;
  shot.error = undefined;
  shot.downgradeReason = undefined;
  shot.status = 'queued';
  project.status = 'queued';
  project.error = undefined;
  project.cancelRequested = false;
  project.workerBootId = BOOT_ID;
  project.progress = {
    stage: 'queued', current: project.shots.filter((s) => !!s.selectedVariantId).length,
    total: project.shots.length, percent: project.progress?.percent || 0, message: `重做第 ${shot.index + 1} 镜`,
  };
  await saveProject(project);
  scheduleJob(project.id, 'shot');
  return project;
}

export async function selectCommerceShotVariant(
  userId: string,
  projectId: string,
  shotId: string,
  variantId: string,
): Promise<CommerceProject> {
  const project = await getCommerceProject(userId, projectId);
  if (!project) throw new Error('视频项目不存在');
  if (activeJobs.has(project.id)) throw new Error('当前项目正在生产，请等待完成后再切换候选');
  const shot = project.shots.find((item) => item.id === shotId);
  if (!shot) throw new Error('镜头不存在');
  const variant = shot.variants.find((item) => item.id === variantId);
  if (!variant) throw new Error('候选不存在');
  shot.selectedVariantId = variant.id;
  shot.status = 'ready';
  shot.error = undefined;
  project.status = 'queued';
  project.error = undefined;
  project.cancelRequested = false;
  project.workerBootId = BOOT_ID;
  project.progress = {
    stage: 'queued', current: project.shots.length, total: project.shots.length,
    percent: Math.max(80, project.progress?.percent || 0), message: `已切换第 ${shot.index + 1} 镜候选，正在重新合成`,
  };
  await saveProject(project);
  scheduleJob(project.id, 'assemble');
  return project;
}

export async function cancelCommerceProduction(userId: string, projectId: string): Promise<CommerceProject> {
  const project = await getCommerceProject(userId, projectId);
  if (!project) throw new Error('视频项目不存在');
  project.cancelRequested = true;
  if (!activeJobs.has(project.id)) {
    project.status = 'cancelled';
    project.progress = {
      stage: 'cancelled', current: project.progress?.current || 0, total: project.shots.length,
      percent: project.progress?.percent || 0, message: '已取消',
    };
    await saveProject(project);
  } else {
    await saveProject(project);
  }
  return project;
}

function scheduleJob(projectId: string, mode: JobMode): void {
  if (activeJobs.has(projectId)) return;
  const job = Promise.resolve()
    .then(() => runProductionJob(projectId, mode))
    .catch((e) => logger.error(`[commerce] 后台任务异常 ${projectId}:`, e))
    .finally(() => { activeJobs.delete(projectId); });
  activeJobs.set(projectId, job);
}

async function checkCancelled(projectId: string): Promise<void> {
  const current = await loadProjectFromDisk(projectId);
  if (current?.cancelRequested) throw new CommerceCancelledError();
}

function updateProgress(
  project: CommerceProject,
  patch: Partial<CommerceProjectProgress> & { stage: CommerceProjectProgress['stage']; message: string },
): void {
  project.progress = {
    current: patch.current ?? project.progress?.current ?? 0,
    total: patch.total ?? project.shots.length,
    percent: patch.percent ?? project.progress?.percent ?? 0,
    stage: patch.stage,
    message: patch.message,
  };
}

async function runProductionJob(projectId: string, mode: JobMode): Promise<void> {
  let project = await loadProjectFromDisk(projectId);
  if (!project) return;
  const modeLabel: Record<JobMode, string> = {
    full: '开始生产',
    resume: '继续生产',
    shot: '重做镜头并重新合成',
    assemble: '切换候选并重新合成',
  };
  project.status = 'running';
  project.error = undefined;
  project.workerBootId = BOOT_ID;
  updateProgress(project, { stage: 'voice', percent: 4, message: modeLabel[mode] });
  await saveProject(project);

  try {
    const ff = await resolveFfmpeg();
    if (!ff.ok) {
      throw new Error(`缺少 ffmpeg/ffprobe，无法配音测时长与渲染成片：${ff.error || '未找到可执行文件'}（可在设置中安装或配置，目录：${ff.installDir}）`);
    }
    await fs.mkdir(assetDir(project.id), { recursive: true });

    // 1) 商品原图落成本机文件（AI 参考图 / 兜底静帧 / 免费档素材都要本机绝对路径）
    let productFile = await materializeProductImage(project, project.product.imageUrl);
    if (project.product.imageUrl && !productFile) {
      addWarning(project, '商品图无法读取，已跳过原图兜底；将依赖模型生图或免版权素材');
    }
    if (productFile && !(await isDecodableImage(ff.ffmpeg, productFile))) {
      addWarning(project, '商品图无法被 ffmpeg 解码，已跳过原图兜底；请换一张有效图片后重试');
      productFile = '';
    }

    // 2) 组装/切换候选模式：跳过生成阶段，直接用已有选中素材重新渲染
    if (mode === 'assemble') {
      for (const shot of project.shots) {
        if (!shot.selectedVariantId) throw new Error(`第 ${shot.index + 1} 镜尚未选中任何候选，无法合成`);
      }
      await assembleAndRender(project);
      return;
    }

    // 3) 配音先行：真实时长决定每镜画面时长与字幕时间轴
    await checkCancelled(project.id);
    const pendingShots = project.shots.filter((shot) => !shot.selectedVariantId || shot.forceRegenerate);
    if (!pendingShots.length) {
      await assembleAndRender(project);
      return;
    }

    let voiceDone = 0;
    for (const shot of project.shots) {
      await checkCancelled(project.id);
      const needsThisVoice = !shot.audioFile || shot.forceRegenerate;
      if (needsThisVoice) {
        updateProgress(project, {
          stage: 'voice', current: voiceDone, percent: 6 + Math.round((voiceDone / Math.max(1, project.shots.length)) * 10),
          message: `生成第 ${shot.index + 1}/${project.shots.length} 镜配音并测量时长`,
        });
        shot.error = undefined;
        await saveProject(project);
        const voice = await synthesizeShotVoice(project, shot, ff.ffprobe);
        shot.audioFile = voice.file;
        shot.audioUrl = voice.url;
        shot.voice = voice.voice;
        shot.voiceEngine = voice.engine;
        shot.speechDurationSec = voice.durationSec;
        shot.timelineDurationSec = Number((voice.durationSec + 0.2).toFixed(3));
        voiceDone += 1;
        await saveProject(project);
      }
    }
    applyTimeline(project);

    // 4) 本地免版权 BGM（失败只告警，不拖垮已完成的配音/镜头生产）
    let bgmFile = project.assembly?.bgm?.file || '';
    if (project.config.bgm !== false && !bgmFile) {
      await checkCancelled(project.id);
      updateProgress(project, { stage: 'bgm', current: voiceDone, percent: 18, message: '本地合成免版权背景音乐' });
      await saveProject(project);
      try {
        const totalDur = project.shots.reduce((sum, shot) => sum + (shot.timelineDurationSec || 0), 0);
        const args = buildBgmSpec(project.config, totalDur) as unknown as Record<string, unknown>;
        const result = await executeApiTool('music_compose', args, project.userId, undefined, undefined, project.id);
        const data = parseToolJson(result);
        if (!data.file) throw new Error('配乐没有返回本机文件');
        project.assembly = {
          ...(project.assembly || {}),
          bgm: {
            file: String(data.file),
            ...(data.url ? { url: String(data.url) } : {}),
            engine: String(data.engine || 'local-synth'),
            ...(data.note ? { note: String(data.note) } : {}),
          },
        };
        bgmFile = String(data.file);
        await saveProject(project);
      } catch (e) {
        const reason = `BGM 生成失败，本片将无背景音乐：${e instanceof Error ? e.message : e}`;
        addWarning(project, reason);
        await saveProject(project);
      }
    }

    // 5) 逐镜生产
    const shotsToProduce = project.shots.filter((shot) => !shot.selectedVariantId || shot.forceRegenerate);
    let completed = project.shots.length - shotsToProduce.length;
    for (const shot of shotsToProduce) {
      await checkCancelled(project.id);
      shot.status = 'generating';
      shot.error = undefined;
      shot.downgradeReason = undefined;
      shot.attempts = (shot.attempts || 0) + 1;
      updateProgress(project, {
        stage: 'shots', current: completed, total: project.shots.length,
        percent: 20 + Math.round((completed / Math.max(1, project.shots.length)) * 60),
        message: `生产第 ${shot.index + 1}/${project.shots.length} 镜：${shot.role}`,
      });
      await saveProject(project);

      try {
        await produceShot(project, shot, productFile, ff.ffprobe);
        shot.status = 'ready';
        shot.forceRegenerate = false;
        completed += 1;
      } catch (e) {
        if (e instanceof CommerceCancelledError) throw e;
        shot.status = 'failed';
        shot.error = e instanceof Error ? e.message : String(e);
        throw new Error(`第 ${shot.index + 1} 镜（${shot.role}）生产失败：${shot.error}`);
      }
      await saveProject(project);
    }

    applyTimeline(project);
    await assembleAndRender(project);
  } catch (e) {
    if (e instanceof CommerceCancelledError) {
      project.status = 'cancelled';
      project.error = undefined;
      updateProgress(project, { stage: 'cancelled', message: '已取消生产；已完成镜头已保留' });
      await saveProject(project);
      return;
    }
    project.status = 'failed';
    project.error = e instanceof Error ? e.message : String(e);
    updateProgress(project, { stage: 'failed', message: project.error });
    await saveProject(project);
  }
}

function addWarning(project: CommerceProject, message: string): void {
  const trimmed = String(message || '').trim();
  if (!trimmed) return;
  if (!project.warnings.includes(trimmed)) project.warnings.push(trimmed);
}

function applyTimeline(project: CommerceProject): void {
  const timed = computeTimedSegments(project.shots.map((shot) => ({
    segId: shot.id,
    text: shot.text,
    speechDurationSec: shot.speechDurationSec || shot.plannedDurationSec || 4,
    gapSec: 0.2,
  })));
  for (const shot of project.shots) {
    const item = timed.find((x) => x.segId === shot.id);
    if (!item) continue;
    shot.startSec = item.start;
    shot.speechDurationSec = item.speechDurationSec;
    shot.timelineDurationSec = item.duration;
  }
}

async function materializeProductImage(project: CommerceProject, raw?: string): Promise<string> {
  const value = String(raw || '').trim();
  if (!value) return '';
  const dir = assetDir(project.id);
  try {
    await fs.mkdir(dir, { recursive: true });
    const dataMatch = value.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
    if (dataMatch) {
      const ext = dataMatch[1].toLowerCase().includes('jpeg') ? 'jpg' : (dataMatch[1].toLowerCase().replace(/[^a-z0-9]/g, '') || 'png');
      const file = path.join(dir, `product-source.${ext}`);
      await fs.writeFile(file, Buffer.from(dataMatch[2], 'base64'));
      return file;
    }
    if (/^https?:\/\//i.test(value)) {
      const resp = await fetch(value, { signal: AbortSignal.timeout(25000) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length < 32) throw new Error('下载内容为空');
      const type = String(resp.headers.get('content-type') || '').toLowerCase();
      const urlExt = path.extname(new URL(value).pathname).toLowerCase();
      const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : (urlExt === '.jpg' || urlExt === '.jpeg' ? 'jpg' : 'png');
      const file = path.join(dir, `product-source.${ext}`);
      await fs.writeFile(file, buf);
      return file;
    }
    const local = path.isAbsolute(value) ? value : path.resolve(value);
    const info = await fs.stat(local);
    return info.isFile() ? local : '';
  } catch (e) {
    logger.warn(`[commerce] 商品图读取失败：${e instanceof Error ? e.message : e}`);
    return '';
  }
}

async function isDecodableImage(ffmpeg: string, file: string): Promise<boolean> {
  try {
    const r = await runCmd(
      ffmpeg,
      ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'null', '-'],
      { timeoutMs: 15000, maxBuffer: 2 * 1024 * 1024 },
    );
    return r.ok;
  } catch {
    return false;
  }
}

async function synthesizeShotVoice(
  project: CommerceProject,
  shot: CommerceShot,
  ffprobe: string,
): Promise<{ file: string; url?: string; voice?: string; engine?: string; durationSec: number }> {
  const voice = project.config.voiceName?.trim()
    || (project.config.voiceGender === 'male' ? 'zh-CN-YunxiNeural' : 'zh-CN-XiaoxiaoNeural');
  const result = await executeApiTool(
    'api_tts_speak',
    { text: shot.text, voice },
    project.userId,
    undefined,
    undefined,
    project.id,
  );
  const data = parseToolJson(result);
  const file = String(data.file || '').trim();
  if (!file) throw new Error(`第 ${shot.index + 1} 镜配音没有返回本机音频文件`);
  const info = await probeMedia(ffprobe, file);
  if (!(info.durationSec > 0.05)) throw new Error(`第 ${shot.index + 1} 镜配音时长为 0，无法排时间线`);
  return {
    file,
    ...(data.url ? { url: String(data.url) } : {}),
    ...(data.voice ? { voice: String(data.voice) } : {}),
    ...(data.engine ? { engine: String(data.engine) } : {}),
    durationSec: Number(info.durationSec.toFixed(3)),
  };
}

async function produceShot(
  project: CommerceProject,
  shot: CommerceShot,
  productFile: string,
  ffprobe: string,
): Promise<void> {
  const seg = project.script.segments[shot.index];
  if (!seg) throw new Error('脚本分段不存在');
  shot.productShot = isProductShotForSegment(seg, shot.index, project.config, project.product);
  const prompt = buildShotImagePrompt(seg, shot.index, project.shots.length, project.product, project.config);
  shot.prompt = prompt;

  // 已有旧候选时，重做不覆盖旧候选；首次生产才清空。
  const priorVariants = shot.forceRegenerate ? [...shot.variants] : [];
  if (!shot.forceRegenerate) shot.variants = [];

  const imageVariant = project.config.composeTier === 'free'
    ? await produceFreeAsset(project, shot, productFile)
    : await produceAiStill(project, shot, productFile);
  if (!imageVariant) throw new Error('未能获得可用的本机画面素材');

  const variants = priorVariants.length ? priorVariants : shot.variants;
  if (!variants.some((v) => v.id === imageVariant.id)) variants.push(imageVariant);
  shot.variants = variants;
  shot.selectedVariantId = imageVariant.id;
  shot.downgradeReason = imageVariant.note && /降级|兜底|改用|失败/.test(imageVariant.note) ? imageVariant.note : undefined;

  // 可选图生视频：仅 AI 档显式选 i2v 才尝试；任何失败/时长不足都保留静帧为选中候选并写明原因。
  if (project.config.composeTier === 'ai' && project.config.motionMode === 'i2v') {
    await checkCancelled(project.id);
    const targetSec = Math.max(1, shot.timelineDurationSec || shot.plannedDurationSec || 4);
    try {
      const result = await executeApiTool(
        'api_video_generate',
        {
          prompt: `${prompt}. Subtle cinematic camera movement and natural motion; keep the product shape, label and packaging unchanged.`,
          firstFrame: imageVariant.file,
          seconds: String(Math.min(10, Math.max(5, Math.ceil(targetSec)))),
          size: project.config.aspectRatio === '16:9' ? '1080P' : '720P',
          waitMinutes: 8,
        },
        project.userId,
        undefined,
        undefined,
        project.id,
      );
      const data = parseToolJson(result);
      if (data.pending === true || data.ok === false) {
        throw new Error(String(data.note || '视频任务仍在处理中，暂未产出成片'));
      }
      const file = String(data.file || '').trim();
      if (!file) throw new Error('视频模型没有返回可用的本机视频文件');
      const info = await probeMedia(ffprobe, file);
      if (!(info.durationSec + 0.15 >= targetSec)) {
        const note = `图生视频时长 ${info.durationSec.toFixed(1)}s 小于该镜所需 ${targetSec.toFixed(1)}s，已改用静帧动效`;
        shot.downgradeReason = note;
        const shortVariant: CommerceShotVariant = {
          id: `var-${randomUUID().slice(0, 8)}`,
          kind: 'video',
          file,
          url: String(data.url || mediaUrl('videos', project.id, file)),
          engine: 'cloud-video',
          ...(data.model ? { model: String(data.model) } : {}),
          mode: 'image-to-video',
          note,
          createdAt: Date.now(),
        };
        shot.variants = [...shot.variants, shortVariant];
        return;
      }
      const videoVariant: CommerceShotVariant = {
        id: `var-${randomUUID().slice(0, 8)}`,
        kind: 'video',
        file,
        url: String(data.url || mediaUrl('videos', project.id, file)),
        engine: 'cloud-video',
        ...(data.model ? { model: String(data.model) } : {}),
        mode: 'image-to-video',
        createdAt: Date.now(),
      };
      shot.variants = [...shot.variants, videoVariant];
      shot.selectedVariantId = videoVariant.id;
      shot.downgradeReason = undefined;
    } catch (e) {
      shot.downgradeReason = `图生视频不可用，已改用静帧动效：${e instanceof Error ? e.message : e}`;
    }
  }
}

function variantFromFile(input: {
  kind: CommerceVariantKind;
  file: string;
  projectId: string;
  engine: string;
  mode: string;
  model?: string;
  note?: string;
}): CommerceShotVariant {
  return {
    id: `var-${randomUUID().slice(0, 8)}`,
    kind: input.kind,
    file: input.file,
    url: mediaUrl(input.kind === 'video' ? 'videos' : 'images', input.projectId, input.file),
    engine: input.engine,
    ...(input.model ? { model: input.model } : {}),
    mode: input.mode,
    ...(input.note ? { note: input.note } : {}),
    createdAt: Date.now(),
  };
}

async function produceFreeAsset(
  project: CommerceProject,
  shot: CommerceShot,
  productFile: string,
): Promise<CommerceShotVariant | null> {
  const firstProductStill = shot.index === 0 && !!productFile;
  if (firstProductStill) {
    return {
      ...variantFromFile({
        kind: 'image', file: productFile, projectId: project.id,
        engine: 'user-asset', mode: 'original-product',
      }),
    };
  }
  const stock = await downloadOpenverseAsset(project, shot.index);
  if (stock) {
    return variantFromFile({
      kind: 'image', file: stock, projectId: project.id,
      engine: 'openverse', mode: 'openverse-stock',
    });
  }
  if (productFile) {
    return variantFromFile({
      kind: 'image', file: productFile, projectId: project.id,
      engine: 'user-asset', mode: 'original-product-fallback',
      note: '免版权素材检索无结果，改用原商品图',
    });
  }
  return null;
}

async function produceAiStill(
  project: CommerceProject,
  shot: CommerceShot,
  productFile: string,
): Promise<CommerceShotVariant | null> {
  const args: Record<string, unknown> = {
    prompt: shot.prompt,
    size: imageSizeForRatio(project.config.aspectRatio),
  };
  // 商品镜头带参考图；模型不支持图生图时会走下面的真实原图兜底，绝不声称改过外观。
  if (shot.productShot && productFile) args.images = [productFile];

  let generationError = '';
  try {
    const result = await executeApiTool('api_image_generate', args, project.userId, undefined, undefined, project.id);
    const data = parseToolJson(result);
    let file = String(data.file || '').trim();
    if (!file && typeof data.url === 'string' && /^https?:\/\//i.test(data.url)) {
      file = await downloadToAssetDir(project, data.url, `shot-${shot.index + 1}-ai`) || '';
    }
    if (!file) throw new Error('生图返回没有可用的本机文件');
    const info = await fs.stat(file).catch(() => null);
    if (!info?.isFile() || info.size < 32) throw new Error('生图产物文件不存在或为空');
    return variantFromFile({
      kind: 'image',
      file,
      projectId: project.id,
      engine: 'cloud-image',
      ...(data.model ? { model: String(data.model) } : {}),
      mode: 'ai-image',
    });
  } catch (e) {
    generationError = e instanceof Error ? e.message : String(e);
    logger.warn(`[commerce] 第 ${shot.index + 1} 镜 AI 生图失败，尝试真实素材兜底：${generationError}`);
  }

  if (shot.productShot && productFile) {
    return variantFromFile({
      kind: 'image', file: productFile, projectId: project.id,
      engine: 'user-asset', mode: 'original-product-fallback',
      note: `AI 生图不可用，改用原商品图：${generationError}`,
    });
  }
  const stock = await downloadOpenverseAsset(project, shot.index);
  if (stock) {
    return variantFromFile({
      kind: 'image', file: stock, projectId: project.id,
      engine: 'openverse', mode: 'openverse-fallback',
      note: `AI 生图不可用，改用免版权素材：${generationError}`,
    });
  }
  throw new Error(`AI 生图失败且无可用兜底素材：${generationError}`);
}

async function downloadToAssetDir(project: CommerceProject, url: string, baseName: string): Promise<string> {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(25000) });
    if (!resp.ok) return '';
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 32) return '';
    const type = String(resp.headers.get('content-type') || '').toLowerCase();
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : (type.includes('jpeg') || type.includes('jpg') ? 'jpg' : 'jpg');
    const file = path.join(assetDir(project.id), `${safeFileNamePart(baseName)}-${Date.now()}.${ext}`);
    await fs.writeFile(file, buf);
    return file;
  } catch {
    return '';
  }
}

async function downloadOpenverseAsset(project: CommerceProject, shotIndex: number): Promise<string> {
  try {
    const limit = Math.max(project.shots.length, 4);
    const search = await searchOpenverseAssets(buildAssetQuery(project.product), limit);
    if (!search.ok || !search.results.length) return '';
    const asset = search.results[shotIndex % search.results.length];
    if (!asset?.url) return '';
    const file = await downloadToAssetDir(project, asset.url, `openverse-${shotIndex + 1}`);
    return file;
  } catch (e) {
    logger.warn(`[commerce] Openverse 素材获取失败：${e instanceof Error ? e.message : e}`);
    return '';
  }
}

async function assembleAndRender(project: CommerceProject): Promise<void> {
  await checkCancelled(project.id);
  applyTimeline(project);
  const missing = project.shots.filter((shot) => {
    const variant = shot.variants.find((item) => item.id === shot.selectedVariantId);
    return !variant || !shot.audioFile;
  });
  if (missing.length) {
    throw new Error(`还有 ${missing.length} 个镜头缺少画面或配音：第 ${missing.map((s) => s.index + 1).join('、')} 镜`);
  }

  updateProgress(project, { stage: 'assemble', current: project.shots.length, percent: 84, message: '组装多镜时间线、字幕与配音' });
  await saveProject(project);

  const timed = computeTimedSegments(project.shots.map((shot) => ({
    segId: shot.id,
    text: shot.text,
    speechDurationSec: shot.speechDurationSec || shot.plannedDurationSec || 4,
    gapSec: 0.2,
  })));
  const clips: Array<Record<string, unknown>> = [];
  const timeline: Array<{ segId: string; start: number; duration: number; text: string; mediaFile: string }> = [];
  const audioLayers: Array<{ file: string; start: number; end: number; volume?: number }> = [];

  for (let i = 0; i < project.shots.length; i++) {
    const shot = project.shots[i];
    const item = timed[i];
    const variant = shot.variants.find((v) => v.id === shot.selectedVariantId)!;
    const stat = await fs.stat(variant.file).catch(() => null);
    if (!stat?.isFile() || stat.size < 16) {
      throw new Error(`第 ${shot.index + 1} 镜选中的素材文件不存在或为空：${variant.file}`);
    }
    const duration = Math.max(0.8, item.duration);
    const common: Record<string, unknown> = {
      file: variant.file,
      label: `${shot.role}-${shot.index + 1}`,
      keepOriginalAudio: false,
      fadeIn: 0.15,
      fadeOut: 0.12,
    };
    if (variant.kind === 'image') {
      common.kenburns = { direction: i % 2 === 0 ? 'in' : 'out', duration };
    } else {
      common.trimStart = 0;
      common.trimEnd = Number(duration.toFixed(3));
    }
    clips.push(common);
    timeline.push({
      segId: shot.id,
      start: item.start,
      duration: Math.max(0.6, Number((item.speechEnd - item.start).toFixed(3))),
      text: shot.text,
      mediaFile: variant.file,
    });
    audioLayers.push({
      file: shot.audioFile!,
      start: item.start,
      end: item.speechEnd,
      volume: 1,
    });
  }

  const bgmFile = project.config.bgm !== false ? project.assembly?.bgm?.file : undefined;
  const clipProject = buildClipProject(project.script, project.config, clips, timeline, {
    audioLayers,
    ...(bgmFile ? { bgmFile } : {}),
  });
  const clipFile = await writeClipProjectOnSurface(project.id, clipProject);
  project.assembly = {
    ...(project.assembly || {}),
    clipProjectFile: clipFile,
  };
  await saveProject(project);

  updateProgress(project, { stage: 'render', current: project.shots.length, percent: 92, message: 'ffmpeg 渲染成片与封面' });
  await saveProject(project);
  const renderResult = await executeApiTool(
    'clip_project',
    { op: 'render', output: `commerce-${project.id}.mp4`, quality: 'std' },
    project.userId,
    undefined,
    undefined,
    project.id,
  );
  const rendered = parseToolJson(renderResult);
  const finalFile = String(rendered.file || '').trim();
  if (!finalFile) throw new Error('渲染完成但没有返回成片文件路径');
  const stat = await fs.stat(finalFile).catch(() => null);
  if (!stat?.isFile() || stat.size < 1024) throw new Error('渲染结果文件不存在或异常偏小');

  const cover = String(rendered.cover || '').trim();
  const coverUrl = cover ? mediaUrl('images', project.id, cover) : undefined;
  project.assembly = {
    ...(project.assembly || {}),
    finalVideo: {
      file: finalFile,
      url: String(rendered.url || mediaUrl('videos', project.id, finalFile)),
      bytes: Number(rendered.bytes || stat.size),
      duration: Number(rendered.duration || project.shots.reduce((s, x) => s + (x.timelineDurationSec || 0), 0)),
      ...(cover ? { cover } : {}),
      ...(coverUrl ? { coverUrl } : {}),
    },
    note: String(rendered.note || '成片已生成'),
  };

  await registerArtifactFile({
    conversationId: project.id,
    userId: project.userId,
    filePath: finalFile,
    name: `${safeFileNamePart(project.product.name)}-带货成片.mp4`,
    category: 'deliverable',
  });
  if (cover) {
    await registerArtifactFile({
      conversationId: project.id,
      userId: project.userId,
      filePath: cover,
      name: `${safeFileNamePart(project.product.name)}-封面.jpg`,
      category: 'deliverable',
    });
  }
  for (const shot of project.shots) {
    const variant = shot.variants.find((v) => v.id === shot.selectedVariantId);
    if (variant) {
      await registerArtifactFile({
        conversationId: project.id,
        userId: project.userId,
        filePath: variant.file,
        category: 'intermediate',
      });
    }
  }

  try {
    project.copywriting = await generateCopywriting(project.userId, project.script, project.product);
  } catch (e) {
    addWarning(project, `配套文案生成失败：${e instanceof Error ? e.message : e}`);
  }
  project.status = 'completed';
  project.error = undefined;
  project.cancelRequested = false;
  const finalDuration = project.assembly.finalVideo?.duration || 0;
  updateProgress(project, {
    stage: 'done', current: project.shots.length, total: project.shots.length, percent: 100,
    message: `成片已完成（${project.shots.length} 镜 / ${Math.round(finalDuration)} 秒）`,
  });
  await saveProject(project);
}
