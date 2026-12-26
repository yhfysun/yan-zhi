import type { DramaOutput, DramaProject } from '@yan-zhi/shared';
import { getDramaProject, recordDramaOutput } from './drama-store.js';

export interface DramaVideoGenerateRequest {
  userId?: string | null;
  conversationId?: string;
  projectId: string;
  shotId: string;
  prompt: string;
  engine?: 'cloud' | 'comfyui';
  model?: string;
  platformId?: string;
  seconds?: string;
  size?: string;
  firstFrame?: string;
  lastFrame?: string;
  upgradeFromOutputId?: string;
  videoModel?: string;
  videoStrength?: number;
  videoCfg?: number;
  videoSteps?: number;
  waitMinutes?: number;
}

export interface DramaMediaToolLikeResult {
  content?: Array<{ text?: string }>;
  isError?: boolean;
}

export interface DramaVideoGenerateResult {
  video: Record<string, unknown>;
  project?: DramaProject;
  recorded: boolean;
  note?: string;
  outputId?: string;
}

function nonEmpty(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function finiteNumber(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * 创作画布/工具层的通用视频生成入口。
 *
 * 只做三件事：校验作品与镜头、把参数透传给 api_video_generate、把真实产物写回镜头。
 * 不在这里复制各家视频平台协议，也不在失败时伪造文件或成功状态。
 */
export async function generateDramaVideo(
  input: DramaVideoGenerateRequest,
  generate: (args: Record<string, unknown>) => Promise<DramaMediaToolLikeResult>,
): Promise<DramaVideoGenerateResult> {
  const projectId = nonEmpty(input.projectId);
  const shotId = nonEmpty(input.shotId);
  const prompt = nonEmpty(input.prompt);
  if (!projectId) throw new Error('video_generate 需要 projectId');
  if (!shotId) throw new Error('video_generate 需要 shotId');
  if (!prompt) throw new Error('video_generate 的 prompt 为必填项');

  const current = getDramaProject(input.userId, projectId);
  if (!current) throw new Error(`剧集项目不存在: ${projectId}`);
  const shot = current.episodes
    .flatMap((episode) => episode.shots)
    .find((item) => item.id === shotId);
  if (!shot) throw new Error(`镜头不存在: ${shotId}`);
  const upgradeFromOutputId = nonEmpty(input.upgradeFromOutputId);
  const upgradeSource = upgradeFromOutputId
    ? (shot.outputs || []).find((item) => item.id === upgradeFromOutputId)
    : undefined;
  if (upgradeFromOutputId) {
    if (!upgradeSource) throw new Error(`升级来源产物不存在于当前镜头: ${upgradeFromOutputId}`);
    if (upgradeSource.kind !== 'video' && upgradeSource.kind !== 'final') {
      throw new Error('升级来源必须是当前镜头的视频产物');
    }
  }

  const generationArgs: Record<string, unknown> = { prompt };
  if (input.engine === 'cloud' || input.engine === 'comfyui') {
    generationArgs.engine = input.engine;
  }
  for (const [key, value] of [
    ['model', input.model],
    ['platformId', input.platformId],
    ['seconds', input.seconds],
    ['size', input.size],
    ['firstFrame', input.firstFrame],
    ['lastFrame', input.lastFrame],
    ['videoModel', input.videoModel],
  ] as const) {
    const text = nonEmpty(value);
    if (text) generationArgs[key] = text;
  }
  for (const [key, value] of [
    ['videoStrength', finiteNumber(input.videoStrength)],
    ['videoCfg', finiteNumber(input.videoCfg)],
    ['videoSteps', finiteNumber(input.videoSteps)],
    ['waitMinutes', finiteNumber(input.waitMinutes)],
  ] as const) {
    if (value !== undefined) generationArgs[key] = value;
  }

  const raw = await generate(generationArgs);
  const text = (raw.content || [])
    .map((item) => String(item?.text || ''))
    .filter(Boolean)
    .join('\n')
    .trim();
  if (raw.isError) throw new Error(text || '视频生成失败');
  if (!text) throw new Error('视频生成返回为空');

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(text);
    payload = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : { value: parsed };
  } catch {
    throw new Error(text);
  }
  if (payload.ok === false) {
    const reason = nonEmpty(payload.note)
      || nonEmpty(payload.error)
      || nonEmpty(payload.hint)
      || '视频生成未完成';
    const taskId = nonEmpty(payload.taskId);
    throw new Error(taskId && !reason.includes(taskId) ? `${reason}（taskId=${taskId}）` : reason);
  }

  const file = nonEmpty(payload.file);
  if (!file) {
    return {
      video: payload,
      recorded: false,
      note: '视频已生成但未落盘，未写入镜头产物；请检查本地输出目录或重试。',
    };
  }

  const url = nonEmpty(payload.url);
  const model = nonEmpty(payload.model);
  const now = Date.now();
  const meta: Record<string, unknown> = {
    ...(input.engine ? { engine: input.engine } : {}),
    ...(nonEmpty(input.size) ? { resolution: nonEmpty(input.size) } : {}),
    ...(nonEmpty(input.seconds) ? { seconds: nonEmpty(input.seconds) } : {}),
    ...(nonEmpty(input.firstFrame) ? { firstFrame: nonEmpty(input.firstFrame) } : {}),
    ...(nonEmpty(input.lastFrame) ? { lastFrame: nonEmpty(input.lastFrame) } : {}),
    ...(upgradeFromOutputId ? {
      upgradedFrom: upgradeFromOutputId,
      ...(upgradeSource?.meta?.resolution ? { upgradedFromResolution: upgradeSource.meta.resolution } : {}),
    } : {}),
  };
  const baseNote = (nonEmpty(payload.description) || prompt).slice(0, 500);
  const output: DramaOutput = {
    id: `out-${now}`,
    kind: 'video',
    file,
    ...(url ? { url } : {}),
    ...(model ? { model } : {}),
    note: upgradeFromOutputId ? `升级自 ${upgradeFromOutputId} · ${baseNote}`.slice(0, 500) : baseNote,
    ...(Object.keys(meta).length ? { meta } : {}),
    createdAt: now,
  };
  const project = recordDramaOutput(input.userId, {
    projectId,
    shotId,
    ...(input.conversationId ? { clipProjectId: input.conversationId } : {}),
    output,
  });
  return { video: payload, project, recorded: true, outputId: output.id };
}
