// 智造设计 · 提示词 JSON 一键生图。
//
// 选模与执行复用现有媒体能力：
//   · 标准 OpenAI / 百炼 / 内置网页会话：mcp/api-tool-executor 的 api_image_generate 同源通道
//   · ChatGPT/Codex 订阅：subscription-codex-tools 的 gpt-image-2
// 本服务只负责“当前用户有哪些真正可用的生图模型”和把结果归一成可预览 URL。

import { db } from '../db.js';
import {
  getAvailableTokenCount,
  hasTokenPool,
  TOKEN_DEAD_PLATFORM_IDS_SQL,
} from './token-pool.js';
import { listCodexAccounts } from './subscription-store.js';
import { generateCodexSubscriptionImage } from './subscription-codex-tools.js';
import { generateImageForUser, mediaTarget } from '../mcp/api-tool-executor.js';
import {
  type DesignGeometryPayload,
  findTiancaiWebSessionModel,
  isTiancaiGptImageModel,
  TIANCAI_GPT_IMAGE_MODEL_IDS,
} from '@yan-zhi/shared';
import { getDesignStudioModelConfig, resolveDesignModelOwnerId } from './design-model-config.js';
import {
  mkdirAdapter,
  writeAdapterBase64,
} from './platform-files.js';
import { joinAnyPath } from './path-any.js';
import { parseStoredWebSessionConfig } from './web-session-config.js';
import { getWebSessionQuotaUsage } from './web-session-chat.js';
import {
  declaresReferenceImageCapability,
  isLocalLlmMediaGateway,
  isKnownTextOnlyImageModel,
  isKeylessLocalMediaUrl,
  LOCAL_MEDIA_GENERATION_TIMEOUT_MS,
} from './media-endpoints.js';
import { comparePriorityValues } from './model-ranking.js';

export interface PromptImageModelOption {
  id: string;
  platformId: string;
  modelId: string;
  label: string;
  provider: string;
  protocol: string;
  source: 'codex' | 'platform';
  supportsTextToImage: boolean;
  supportsReferenceImage: boolean;
  available?: boolean;
  unavailableReason?: string;
  quota?: {
    dailyUsed: number;
    dailyLimit: number;
    hourlyUsed: number;
    hourlyLimit: number;
  };
}

export interface PromptImageOptionsResult {
  models: PromptImageModelOption[];
  needsToken: boolean;
  reason: string;
}

export type PromptImageGenerateResult =
  | {
      ok: true;
      image: {
        url: string;
        file?: string;
        mediaType: string;
        model: string;
      };
      prompt: string;
      option: PromptImageModelOption;
    }
  | {
      ok: false;
      status: number;
      code: string;
      error: string;
      option?: PromptImageModelOption;
    };

interface ImageModelRow {
  model_row_id: string;
  user_id: string;
  platform_id: string;
  model_id: string;
  alias: string | null;
  priority: number | null;
  platform_name: string;
  protocol: string;
  api_url: string;
  api_key_enc: string | null;
  preset_key: string | null;
  is_builtin: number;
  is_public: number;
  user_id_platform: string;
  headers_json: string | null;
  capabilities_json: string | null;
}

function platformHasCredential(row: ImageModelRow): boolean {
  if (row.protocol === 'web-session') return true;
  if (isKeylessLocalMediaUrl(row.api_url)) return true;
  if (getAvailableTokenCount(row.platform_id) > 0) return true;
  if (!hasTokenPool(row.platform_id) && String(row.api_key_enc || '').trim()) return true;
  if (/agnes-ai\.com/i.test(row.api_url) && String(process.env.AGNES_API_KEY || '').trim()) return true;
  return false;
}

function displayModelName(row: ImageModelRow): string {
  const model = row.alias?.trim() || row.model_id;
  return `${model} · ${row.platform_name}`;
}

function isAgnesImageEndpoint(row: ImageModelRow): boolean {
  return /agnes-ai\.com/i.test(String(row.api_url || ''))
    && /^agnes-image-/i.test(String(row.model_id || ''));
}

export function listPromptImageOptions(
  userId: string,
  mode: 'text-to-image' | 'image-to-image' = 'text-to-image',
): PromptImageOptionsResult {
  const actorUserId = resolveDesignModelOwnerId(userId);
  const models: PromptImageModelOption[] = [];
  const scored: Array<{
    option: PromptImageModelOption;
    configured: boolean;
    priority: number;
    policyScore: number;
    order: number;
  }> = [];
  const quotaByPlatform = new Map<string, { available: boolean; reason?: string; quota?: PromptImageModelOption['quota'] }>();
  const webSessionAvailability = (
    row: ImageModelRow,
  ): { available: boolean; reason?: string; quota?: PromptImageModelOption['quota'] } | null => {
    if (row.protocol !== 'web-session' || row.preset_key !== 'tiancai-web') return null;
    if (quotaByPlatform.has(row.platform_id)) return quotaByPlatform.get(row.platform_id)!;
    const config = parseStoredWebSessionConfig(row.headers_json);
    if (!config) {
      const state: { available: boolean; reason?: string; quota?: PromptImageModelOption['quota'] } = { available: true };
      quotaByPlatform.set(row.platform_id, state);
      return state;
    }
    const quota = getWebSessionQuotaUsage(row.platform_id, config);
    let reason = '';
    if (quota.available === false && quota.unavailableReason) {
      reason = quota.unavailableReason;
    } else if (quota.hourlyLimit > 0 && quota.hourlyUsed >= quota.hourlyLimit) {
      reason = `天材 AI 本小时网页会话额度已用尽（${quota.hourlyUsed}/${quota.hourlyLimit}），将在下一个整点自动恢复。`;
    } else if (quota.dailyLimit > 0 && quota.dailyUsed >= quota.dailyLimit) {
      reason = `天材 AI 今日网页会话额度已用尽（${quota.dailyUsed}/${quota.dailyLimit}），请等待次日额度刷新或配置其他生图模型。`;
    }
    const state: { available: boolean; reason?: string; quota?: PromptImageModelOption['quota'] } = {
      available: !reason,
      ...(reason ? { reason } : {}),
      quota,
    };
    quotaByPlatform.set(row.platform_id, state);
    return state;
  };
  const config = getDesignStudioModelConfig();
  const configuredImageId = mode === 'image-to-image'
    ? config.imageToImageModelId
    : config.textToImageModelId;
  const configuredModelId = configuredImageId
    ? (() => {
        try {
          return (db.prepare('SELECT model_id FROM model WHERE id = ?').get(configuredImageId) as { model_id?: string } | undefined)?.model_id || '';
        } catch {
          return '';
        }
      })()
    : '';
  let order = 0;
  try {
    if (listCodexAccounts(actorUserId).length > 0) {
      const option: PromptImageModelOption = {
        id: 'codex-subscription::gpt-image-2',
        platformId: 'codex-subscription',
        modelId: 'gpt-image-2',
        label: 'GPT Image 2 · Codex 订阅',
        provider: 'Codex 订阅',
        protocol: 'subscription',
        source: 'codex',
        supportsTextToImage: true,
        supportsReferenceImage: true,
      };
      models.push(option);
      // GPT Image 2 原生支持参考图编辑；只要已连接 Codex 订阅账号，就优先于网页会话模型。
      scored.push({ option, configured: false, priority: 0, policyScore: -2_000, order: order++ });
    }
  } catch { /* 订阅表不可用时只走普通平台 */ }

  let rows: ImageModelRow[] = [];
  try {
    rows = db.prepare(
      `SELECT
         m.id AS model_row_id, m.user_id, m.platform_id, m.model_id, m.alias,
         m.priority,
         p.name AS platform_name, p.protocol, p.api_url, p.api_key_enc,
         p.is_builtin, p.is_public, p.preset_key, p.user_id AS user_id_platform,
           p.headers_json, m.capabilities_json
       FROM model m
       JOIN platform p ON p.id = m.platform_id
       WHERE m.enabled = 1 AND m.visible = 1 AND m.type = 'image' AND p.llm_enabled = 1
         AND (
           m.user_id = ?
           OR (m.is_public = 1 AND (p.user_id = ? OR p.is_public = 1))
           OR (p.protocol = 'web-session' AND p.preset_key = 'tiancai-web' AND p.is_builtin = 1)
         )
         AND p.id NOT IN (${TOKEN_DEAD_PLATFORM_IDS_SQL})
       ORDER BY
         CASE
           WHEN p.api_url LIKE '%agnes-ai.com%' THEN 0
           WHEN p.protocol = 'openai' THEN 1
           WHEN p.protocol = 'web-session' THEN 2
           ELSE 3
         END,
         m.is_default DESC,
         m.created_at ASC`,
    ).all(actorUserId, actorUserId) as ImageModelRow[];
  } catch {
    rows = [];
  }

  const seen = new Set(models.map((item) => item.id));
  for (const row of rows) {
    if (!platformHasCredential(row)) continue;
    const id = `${row.platform_id}::${row.model_id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const webSessionPreset = row.protocol === 'web-session'
      && row.preset_key === 'tiancai-web'
      ? findTiancaiWebSessionModel(row.model_id)
      : null;
    const webSessionImageTasks = new Set(webSessionPreset?.capabilities || []);
    const tiancaiGptImage = row.protocol === 'web-session'
      && row.preset_key === 'tiancai-web'
      && isTiancaiGptImageModel(row.model_id);
    // Agnes 的 agnes-image-* 在 /v1/images/edits 会直接返回 400（要求改用 generations）；
    // 百炼 z-image / qwen-image 文本系列与无编辑能力的本机网关会静默忽略参考图，
    // 结果只按文字重新编图。除非模型能力显式声明图生图/编辑，否则不能进入图生图候选。
    const explicitReferenceCapability = declaresReferenceImageCapability(row.capabilities_json);
    const localLlmGateway = isLocalLlmMediaGateway(row.api_url);
    const supportsReferenceImage = row.protocol === 'web-session'
      ? webSessionImageTasks.has('image-to-image') || tiancaiGptImage
      : localLlmGateway
        ? true
      : explicitReferenceCapability
        ? true
        : isAgnesImageEndpoint(row)
          || isKnownTextOnlyImageModel(row.model_id)
          || isKeylessLocalMediaUrl(row.api_url)
          ? false
          : true;
    const availability = webSessionAvailability(row);
    models.push({
      id,
      platformId: row.platform_id,
      modelId: row.model_id,
      label: displayModelName(row),
      provider: row.platform_name,
      protocol: row.protocol,
      source: 'platform',
      supportsTextToImage: true,
      supportsReferenceImage,
      available: availability?.available ?? true,
      ...(availability?.reason ? { unavailableReason: availability.reason } : {}),
      ...(availability?.quota ? { quota: availability.quota } : {}),
    });
    let policyScore = 0;
    if (row.protocol === 'web-session' && row.preset_key === 'tiancai-web') {
      if (row.model_id === 'nano-banana') policyScore = -1_000;
      else if (row.model_id === 'nano-banana-pro') policyScore = -990;
      else policyScore = -900;
    }
    scored.push({
      option: models[models.length - 1],
      configured: Boolean(configuredImageId && row.model_row_id === configuredImageId),
      priority: Number(row.priority) || 0,
      policyScore,
      order: order++,
    });
  }

  // 天材 GPT 本体是 llm 行，但同样具备出图能力；作为虚拟生图候选项进入降级队列，
  // 不复制 DB 行，避免破坏 (platform_id, model_id) 唯一约束。
  const tiancaiPlatform = rows.find((row) => (
    row.protocol === 'web-session' && row.preset_key === 'tiancai-web'
  ));
  if (tiancaiPlatform) {
    for (const modelId of TIANCAI_GPT_IMAGE_MODEL_IDS) {
      // GPT-6.2 Sol 是天材当前默认模型，作为 Nano Banana 受限后的自动后备；
      // 其余 GPT 仅由管理员在后台显式选择，避免未经验证的模型拖长等待。
      if (modelId !== 'gpt-6.2-sol-wm' && configuredModelId !== modelId) continue;
      const preset = findTiancaiWebSessionModel(modelId);
      if (!preset) continue;
      const availability = webSessionAvailability(tiancaiPlatform);
      const option: PromptImageModelOption = {
        id: `${tiancaiPlatform.platform_id}::${modelId}`,
        platformId: tiancaiPlatform.platform_id,
        modelId,
        label: `${preset.label} · 天材 AI（内置）`,
        provider: tiancaiPlatform.platform_name,
        protocol: 'web-session',
        source: 'platform',
        supportsTextToImage: true,
        supportsReferenceImage: true,
        available: availability?.available ?? true,
        ...(availability?.reason ? { unavailableReason: availability.reason } : {}),
        ...(availability?.quota ? { quota: availability.quota } : {}),
      };
      if (seen.has(option.id)) continue;
      seen.add(option.id);
      models.push(option);
      scored.push({
        option,
        configured: configuredModelId === modelId,
        priority: 0,
        policyScore: configuredModelId === modelId ? -10_000 : -900,
        order: order++,
      });
    }
  }

  if (!scored.length) {
    return {
      models: [],
      needsToken: true,
      reason: '当前账号没有可用的生图模型。请在「模型平台」添加生图模型并填写 API Token，或登录 Codex 订阅账号后再试。',
    };
  }
  scored.sort((a, b) => {
    const aUnavailable = a.option.available === false ? 1 : 0;
    const bUnavailable = b.option.available === false ? 1 : 0;
    if (aUnavailable !== bUnavailable) return aUnavailable - bUnavailable;
    if (a.configured !== b.configured) return a.configured ? -1 : 1;
    const priority = comparePriorityValues(a.priority, b.priority);
    if (priority !== 0) return priority;
    if (a.policyScore !== b.policyScore) return a.policyScore - b.policyScore;
    return a.order - b.order;
  });
  const sortedModels = scored.map((item) => item.option);
  const firstUnavailable = sortedModels.find((item) => item.available === false);
  return {
    models: sortedModels,
    needsToken: false,
    reason: sortedModels.some((item) => item.available !== false)
      ? ''
      : firstUnavailable?.unavailableReason || '当前没有立即可用的生图模型，请稍后重试或配置其他模型。',
  };
}

function cleanPrompt(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 12_000) : '';
}

function parseDataUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (!/^data:image\/(?:png|jpeg|webp);base64,[\s\S]+$/i.test(trimmed)) {
    throw new Error('参考图只接受 PNG / JPEG / WebP 的 data URL');
  }
  const size = Buffer.byteLength(trimmed, 'utf8');
  if (size > 16 * 1024 * 1024) throw new Error('参考图不能超过 16MB');
  return trimmed;
}

async function saveCodexImages(
  images: Array<{ data: Buffer; mediaType: string }>,
): Promise<Array<{ url: string; file: string; mediaType: string }>> {
  const target = mediaTarget({ kind: 'images' });
  await mkdirAdapter(target.dir);
  const created: Array<{ url: string; file: string; mediaType: string }> = [];
  for (const [index, image] of images.entries()) {
    const ext = image.mediaType === 'image/jpeg' ? 'jpg' : image.mediaType === 'image/webp' ? 'webp' : 'png';
    const fileName = `design-prompt-image-${Date.now()}-${index}.${ext}`;
    const file = joinAnyPath(target.dir, fileName);
    await writeAdapterBase64(file, image.data.toString('base64'));
    created.push({
      url: `${target.urlBase}/${fileName}`,
      file,
      mediaType: image.mediaType,
    });
  }
  return created;
}

export function friendlyGenerationError(raw: string, hasCodex: boolean): { status: number; code: string; error: string } {
  const text = String(raw || '生图失败').replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/is an image model[^。\n]*\/v1\/images\/generations/i.test(text)) {
    return {
      status: 400,
      code: 'REFERENCE_IMAGE_UNSUPPORTED',
      error: '当前 Agnes 图片模型不支持参考图编辑通道，请改用天材 nano-banana / nano-banana-pro 或其他支持图生图的模型。',
    };
  }
  const localQuota = /网页会话(本小时|今日)额度已用尽（(\d+)\/(\d+)）/.exec(text);
  if (localQuota) {
    const windowLabel = localQuota[1] === '本小时' ? '本小时' : '今日';
    const recovery = localQuota[1] === '本小时'
      ? '将在下一个整点自动恢复'
      : '请等待次日额度刷新';
    return {
      status: 429,
      code: 'IMAGE_RATE_LIMITED',
      error: `天材 AI ${windowLabel}网页会话额度已用尽（${localQuota[2]}/${localQuota[3]}），${recovery}；也可在模型平台调整额度或配置其他生图模型。`,
    };
  }
  if (/正在处理上一条问题/.test(text)) {
    return {
      status: 429,
      code: 'IMAGE_SESSION_BUSY',
      error: '天材 AI 会话仍在处理上一张图片，请稍等片刻再试。',
    };
  }
  const upstreamLimit = /您已经触发使用频率限制[^。]*?【([^】]+)】模型的限制为\s*(\d+)\s*次[^。]*?请等待\s*([^，。；]+?)\s*后再试/.exec(text);
  if (upstreamLimit) {
    return {
      status: 429,
      code: 'IMAGE_RATE_LIMITED',
      error: `${upstreamLimit[1]} 模型已触发天材 AI 使用频率限制（${upstreamLimit[2]} 次），请等待 ${upstreamLimit[3]} 后再试或切换其他可用模型。`,
    };
  }
  if (/限频|429|额度|quota|rate|频率限制|使用频率|次数.*(?:限制|上限|用完)|请等待.*(?:小时|分钟).*后再试/i.test(text)) {
    const short = text.slice(0, 220);
    return {
      status: 429,
      code: 'IMAGE_RATE_LIMITED',
      error: `生图模型当前受限：${short}${text.length > 220 ? '…' : ''}`,
    };
  }
  if (/本机生图模型响应超时/.test(text)) {
    return {
      status: 504,
      code: 'IMAGE_GENERATION_TIMEOUT',
      error: `本机生图模型超过 ${Math.round(LOCAL_MEDIA_GENERATION_TIMEOUT_MS / 60_000)} 分钟未完成，已中止；请检查家里电脑的模型服务、显存占用或稍后重试。`,
    };
  }
  if (/等待图片生成超时|网页会话.*超时|timeout|ETIMEDOUT/i.test(text)) {
    return {
      status: 504,
      code: 'IMAGE_GENERATION_TIMEOUT',
      error: '网页会话等待图片生成超时，请稍后重试；若持续失败，请在模型平台检查验证码或登录状态。',
    };
  }
  if (/登录.*(?:失效|过期)|请先登录|会话.*登录/i.test(text)) {
    return {
      status: 412,
      code: 'IMAGE_SESSION_AUTH_FAILED',
      error: 'AI 生图网页会话登录已失效，请在模型平台重新登录或检测连接。',
    };
  }
  if (/Key 均不可用|API Key|Token|token|fetch failed|无效|鉴权|认证|401|403/i.test(text)) {
    return {
      status: 412,
      code: 'IMAGE_TOKEN_REQUIRED',
      error: `${text}。请在「模型平台」检查或更换生图模型的 API Token${hasCodex ? '' : '，或登录 Codex 订阅账号'}。`,
    };
  }
  if (/没有可用|未配置|未找到对应/i.test(text)) {
    return {
      status: 412,
      code: 'IMAGE_MODEL_NOT_CONFIGURED',
      error: `${text}。请在「模型平台」为生图模型填写可用 API Token${hasCodex ? '' : '，或登录 Codex 订阅账号'}。`,
    };
  }
  const localRuntimeMatch = /生图请求失败 HTTP 500:\s*(\{[\s\S]*\})/.exec(text);
  if (localRuntimeMatch) {
    let runtimeReason = localRuntimeMatch[1];
    try {
      const payload = JSON.parse(localRuntimeMatch[1]) as { error?: { message?: unknown }; message?: unknown };
      const parsed = payload.error?.message ?? payload.message;
      if (typeof parsed === 'string' && parsed.trim()) runtimeReason = parsed.trim();
    } catch { /* keep compact raw detail */ }
    if (/image generation error|KeyError|AttributeError/i.test(runtimeReason)) {
      return {
        status: 502,
        code: 'IMAGE_LOCAL_MODEL_FAILED',
        error: `本机生图模型运行失败：${runtimeReason.slice(0, 260)}。请检查本机模型权重与推理服务是否已正确加载。`,
      };
    }
  }
  const concise = text.replace(/^网页会话生图失败：/, '').replace(/^天材图片生成失败：/, '').slice(0, 320);
  return { status: 502, code: 'IMAGE_GENERATION_FAILED', error: concise || '生图失败' };
}

export async function generatePromptImage(input: {
  userId: string;
  prompt: string;
  optionId?: string;
  size?: string;
  strength?: number;
  referenceImageDataUrl?: string;
  geometry?: DesignGeometryPayload;
}): Promise<PromptImageGenerateResult> {
  const actorUserId = resolveDesignModelOwnerId(input.userId);
  const prompt = cleanPrompt(input.prompt);
  if (!prompt) {
    return { ok: false, status: 400, code: 'PROMPT_REQUIRED', error: '当前提示词为空，无法生图' };
  }
  const wantsReferenceImage = typeof input.referenceImageDataUrl === 'string'
    && input.referenceImageDataUrl.trim().length > 0;
  const options = listPromptImageOptions(
    actorUserId,
    wantsReferenceImage ? 'image-to-image' : 'text-to-image',
  );
  const compatible = wantsReferenceImage
    ? options.models.filter((item) => item.supportsReferenceImage)
    : options.models;
  const requestedOption = input.optionId
    ? options.models.find((item) => item.id === input.optionId)
    : undefined;
  const option = requestedOption
    || compatible.find((item) => item.available !== false)
    || compatible.find((item) => item.unavailableReason)
    || compatible[0];
  if (!option) {
    return {
      ok: false,
      status: 412,
      code: 'IMAGE_MODEL_NOT_CONFIGURED',
      error: wantsReferenceImage && options.models.length
        ? '当前没有支持参考图的图生图模型，请配置支持图生图的模型'
        : options.reason || '没有可用的生图模型，请先在模型平台配置 API Token',
    };
  }
  if (option.available === false) {
    return {
      ok: false,
      status: 429,
      code: 'IMAGE_RATE_LIMITED',
      error: option.unavailableReason || options.reason || '当前生图模型暂不可用，请稍后重试',
      option,
    };
  }
  const size = ['1024x1024', '1024x1536', '1536x1024'].includes(String(input.size || ''))
    ? String(input.size)
    : '1024x1024';
  const rawStrength = Number(input.strength);
  const strength = Number.isFinite(rawStrength) && rawStrength > 0 && rawStrength <= 1
    ? Math.round(rawStrength * 100) / 100
    : 0;

  let referenceImage = '';
  try {
    referenceImage = parseDataUrl(input.referenceImageDataUrl);
  } catch (error) {
    return {
      ok: false,
      status: 400,
      code: 'REFERENCE_IMAGE_INVALID',
      error: error instanceof Error ? error.message : '参考图格式错误',
      option,
    };
  }

  if (option.source === 'codex') {
    try {
      const result = await generateCodexSubscriptionImage({
        userId: actorUserId,
        prompt,
        size: size as '1024x1024' | '1024x1536' | '1536x1024',
        ...(referenceImage ? { images: [referenceImage] } : {}),
      });
      const created = await saveCodexImages(result.images);
      const first = created[0];
      if (!first) {
        return { ok: false, status: 502, code: 'IMAGE_GENERATION_EMPTY', error: '生图没有返回图片', option };
      }
      return {
        ok: true,
        image: {
          url: first.url,
          file: first.file,
          mediaType: first.mediaType,
          model: result.model,
        },
        prompt,
        option,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, ...friendlyGenerationError(message, true), option };
    }
  }

  if (referenceImage && !option.supportsReferenceImage) {
    return {
      ok: false,
      status: 400,
      code: 'REFERENCE_IMAGE_UNSUPPORTED',
      error: '当前模型只支持文生图，不支持参考图；请换用支持图生图的模型',
      option,
    };
  }

  let result: Awaited<ReturnType<typeof generateImageForUser>>;
  try {
    result = await generateImageForUser({
      userId: actorUserId,
      prompt,
      platformId: option.platformId,
      model: option.modelId,
      size,
      ...(strength ? { strength } : {}),
      ...(referenceImage ? { images: [referenceImage] } : {}),
      ...(input.geometry ? { geometry: input.geometry } : {}),
    });
  } catch (error) {
    // 路由是 async handler；若底层模型/落盘抛异常必须转成结构化失败，
    // 否则 Express 4 不会自动接住 Promise rejection，前端会永久停在“生成中”。
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      ...friendlyGenerationError(message, options.models.some((item) => item.source === 'codex')),
      option,
    };
  }
  if (!result.ok) {
    return {
      ok: false,
      ...friendlyGenerationError(result.error, options.models.some((item) => item.source === 'codex')),
      option,
    };
  }
  return {
    ok: true,
    image: {
      url: result.url,
      ...(result.file ? { file: result.file } : {}),
      mediaType: 'image/png',
      model: result.model,
    },
    prompt: result.description || prompt,
    option,
  };
}
