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
    };

interface ImageModelRow {
  model_row_id: string;
  user_id: string;
  platform_id: string;
  model_id: string;
  alias: string | null;
  platform_name: string;
  protocol: string;
  api_url: string;
  api_key_enc: string | null;
  preset_key: string | null;
  is_builtin: number;
  is_public: number;
  user_id_platform: string;
}

function platformHasCredential(row: ImageModelRow): boolean {
  if (row.protocol === 'web-session') return true;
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
  const scored: Array<{ option: PromptImageModelOption; score: number; order: number }> = [];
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
      scored.push({ option, score: -2_000, order: order++ });
    }
  } catch { /* 订阅表不可用时只走普通平台 */ }

  let rows: ImageModelRow[] = [];
  try {
    rows = db.prepare(
      `SELECT
         m.id AS model_row_id, m.user_id, m.platform_id, m.model_id, m.alias,
         p.name AS platform_name, p.protocol, p.api_url, p.api_key_enc,
           p.is_builtin, p.is_public, p.preset_key, p.user_id AS user_id_platform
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
    // Agnes 的 agnes-image-* 在 /v1/images/edits 会直接返回 400
    // （要求改用 /v1/images/generations），不能把编辑能力误报给图生图流程。
    const supportsReferenceImage = row.protocol === 'web-session'
      ? webSessionImageTasks.has('image-to-image') || tiancaiGptImage
      : !isAgnesImageEndpoint(row);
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
    });
    let score = 0;
    if (configuredImageId && row.model_row_id === configuredImageId) score = -10_000;
    else if (row.protocol === 'web-session' && row.preset_key === 'tiancai-web') {
      if (row.model_id === 'nano-banana') score = -1_000;
      else if (row.model_id === 'nano-banana-pro') score = -990;
      else score = -900;
    }
    scored.push({ option: models[models.length - 1], score, order: order++ });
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
      };
      if (seen.has(option.id)) continue;
      seen.add(option.id);
      models.push(option);
      scored.push({
        option,
        score: configuredModelId === modelId ? -10_000 : -900,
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
  scored.sort((a, b) => a.score - b.score || a.order - b.order);
  return { models: scored.map((item) => item.option), needsToken: false, reason: '' };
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

function friendlyGenerationError(raw: string, hasCodex: boolean): { status: number; code: string; error: string } {
  const text = raw || '生图失败';
  if (/is an image model[^。\n]*\/v1\/images\/generations/i.test(text)) {
    return {
      status: 400,
      code: 'REFERENCE_IMAGE_UNSUPPORTED',
      error: '当前 Agnes 图片模型不支持参考图编辑通道，请改用天材 nano-banana / nano-banana-pro 或其他支持图生图的模型。',
    };
  }
  if (/等待图片生成超时|网页会话.*超时|timeout|ETIMEDOUT/i.test(text)) {
    return { status: 504, code: 'IMAGE_GENERATION_TIMEOUT', error: text };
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
  if (/限频|429|额度|quota|rate|频率限制|使用频率|次数.*(?:限制|上限|用完)|请等待.*(?:小时|分钟).*后再试/i.test(text)) {
    return { status: 429, code: 'IMAGE_RATE_LIMITED', error: text };
  }
  return { status: 502, code: 'IMAGE_GENERATION_FAILED', error: text };
}

export async function generatePromptImage(input: {
  userId: string;
  prompt: string;
  optionId?: string;
  size?: string;
  referenceImageDataUrl?: string;
}): Promise<PromptImageGenerateResult> {
  const actorUserId = resolveDesignModelOwnerId(input.userId);
  const prompt = cleanPrompt(input.prompt);
  if (!prompt) {
    return { ok: false, status: 400, code: 'PROMPT_REQUIRED', error: '当前提示词为空，无法生图' };
  }
  const options = listPromptImageOptions(
    actorUserId,
    input.referenceImageDataUrl ? 'image-to-image' : 'text-to-image',
  );
  const option = input.optionId
    ? options.models.find((item) => item.id === input.optionId)
    : options.models[0];
  if (!option) {
    return {
      ok: false,
      status: 412,
      code: 'IMAGE_MODEL_NOT_CONFIGURED',
      error: options.reason || '没有可用的生图模型，请先在模型平台配置 API Token',
    };
  }
  const size = ['1024x1024', '1024x1536', '1536x1024'].includes(String(input.size || ''))
    ? String(input.size)
    : '1024x1024';

  let referenceImage = '';
  try {
    referenceImage = parseDataUrl(input.referenceImageDataUrl);
  } catch (error) {
    return {
      ok: false,
      status: 400,
      code: 'REFERENCE_IMAGE_INVALID',
      error: error instanceof Error ? error.message : '参考图格式错误',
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
        return { ok: false, status: 502, code: 'IMAGE_GENERATION_EMPTY', error: '生图没有返回图片' };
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
      return { ok: false, ...friendlyGenerationError(message, true) };
    }
  }

  if (referenceImage && !option.supportsReferenceImage) {
    return {
      ok: false,
      status: 400,
      code: 'REFERENCE_IMAGE_UNSUPPORTED',
      error: '当前模型只支持文生图，不支持参考图；请换用支持图生图的模型',
    };
  }

  const result = await generateImageForUser({
    userId: actorUserId,
    prompt,
    platformId: option.platformId,
    model: option.modelId,
    size,
    ...(referenceImage ? { images: [referenceImage] } : {}),
  });
  if (!result.ok) {
    return { ok: false, ...friendlyGenerationError(result.error, options.models.some((item) => item.source === 'codex')) };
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
