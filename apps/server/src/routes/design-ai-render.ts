// 智造设计 · AI 效果图路由。
//   POST /api/design/ai-render  纯线稿/视口/上传图 → 3D 效果图或风格化 2D（图生图）
//
// 生图后端：复用 design-prompt-image 的多模型通道（agnes / 平台 OpenAI / 内置网页会话 / Codex 订阅），
// 不再写死 Codex——只要「模型平台」里有任一可用生图模型即可出图。
//
// 复用：
//   · 提示词 = shared/design-prompt-compiler（界面预览与后端发送同源）
//   · 旧 stylePreset + prompt 参数保留兼容

import { Router, type Request, type Response } from 'express';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { authMiddleware } from '../auth.js';
import { generatePromptImage, listPromptImageOptions } from '../services/design-prompt-image.js';
import { recordDesignImageRequest } from '../services/design-image-request-log.js';
import { parseDesignGeometryPayload, summarizeDesignGeometryPayload } from '../services/design-geometry-payload.js';
import { mediaTarget } from '../mcp/api-tool-executor.js';
import {
  buildDesignPromptPack,
  buildDesignRenderPrompt,
  getDesignPromptPreset,
  type DesignGeometryPayload,
  type DesignPromptConfig,
} from '@yan-zhi/shared';

const router = Router();
router.use(authMiddleware);

const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 线稿截图上限（capturePng 通常 < 2MB）
const ALLOWED_PRESETS = new Set(['modern-villa', 'chinese-courtyard']);
const ALLOWED_EXPRESSION_KINDS = new Set(['render-3d', 'stylized-2d']);

router.post('/', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const startedAt = Date.now();
  const userId = req.user!.userId;
  let provider = '';
  let model = '';
  let optionId = '';
  let resultUrl = '';
  let errorCode = '';
  let errorMessage = '';
  let loggedPrompt = '';
  let geometryPayload: DesignGeometryPayload | undefined;
  const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
  const presetId = typeof body.stylePreset === 'string' ? body.stylePreset.trim() : '';
  const extraPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const size = typeof body.size === 'string' ? body.size.trim() : '';
  // 尺寸交给生图模型自己决定：只有调用方显式传了受支持的值才透传，否则不限制。
  const genSize = ['1024x1024', '1024x1536', '1536x1024'].includes(size) ? size : '';
  const rawStrength = Number(body.strength);
  const genStrength = Number.isFinite(rawStrength) && rawStrength > 0 && rawStrength <= 1
    ? Math.round(rawStrength * 100) / 100
    : undefined;
  const expressionKind = typeof body.expressionKind === 'string' ? body.expressionKind.trim() : '';
  const rawPromptConfig = body.promptConfig && typeof body.promptConfig === 'object' && !Array.isArray(body.promptConfig)
    ? body.promptConfig as Partial<DesignPromptConfig>
    : null;
  const promptOverride = typeof body.promptOverride === 'string' ? body.promptOverride.trim() : '';
  if (body.geometry !== undefined && body.geometry !== null) {
    const parsedGeometry = parseDesignGeometryPayload(body.geometry);
    if (!parsedGeometry.ok) {
      errorCode = 'AI_RENDER_GEOMETRY_INVALID';
      errorMessage = parsedGeometry.error;
      res.status(400).json({ error: parsedGeometry.error, code: 'AI_RENDER_GEOMETRY_INVALID' });
      return;
    }
    geometryPayload = parsedGeometry.value;
  }
  res.on('finish', () => {
    const ok = res.statusCode < 400;
    const base64Bytes = imageDataUrl.includes(',')
      ? Math.floor(imageDataUrl.slice(imageDataUrl.indexOf(',') + 1).replace(/\s+/g, '').length * 0.75)
      : 0;
    recordDesignImageRequest({
      userId,
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      projectTitle: typeof body.projectTitle === 'string' ? body.projectTitle : undefined,
      route: '/api/design/ai-render',
      taskType: 'image-to-image',
      prompt: loggedPrompt || promptOverride || extraPrompt,
      optionId,
      provider,
      model,
      status: ok ? 'success' : 'failed',
      httpStatus: res.statusCode,
      errorCode,
      errorMessage,
      referenceCount: imageDataUrl ? 1 : 0,
      referenceBytes: base64Bytes,
      referenceImages: imageDataUrl ? [imageDataUrl] : [],
      requestParams: {
        size: genSize || '1024x1024',
        strength: genStrength,
        expressionKind: expressionKind || undefined,
        presetId: (rawPromptConfig?.presetId || presetId) || undefined,
        geometry: geometryPayload ? summarizeDesignGeometryPayload(geometryPayload) : undefined,
      },
      durationMs: Date.now() - startedAt,
      resultUrl,
    });
  });

  // 只接受 dataURL 图片（前端 capturePng / 线稿导出 → canvas.toDataURL），避免 SSRF 和本机路径外泄
  const dataUrlMatch = /^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/.exec(imageDataUrl);
  if (!dataUrlMatch) {
    errorCode = 'AI_RENDER_IMAGE_INVALID';
    errorMessage = 'imageDataUrl 必填，且只接受 PNG/JPEG/WebP 的 data URL';
    res.status(400).json({ error: 'imageDataUrl 必填，且只接受 PNG/JPEG/WebP 的 data URL', code: 'AI_RENDER_IMAGE_INVALID' });
    return;
  }
  const rawBytes = Buffer.from(dataUrlMatch[2].replace(/\s+/g, ''), 'base64');
  if (!rawBytes.length || rawBytes.length > MAX_IMAGE_BYTES) {
    errorCode = 'AI_RENDER_IMAGE_TOO_LARGE';
    errorMessage = '参考图为空或超过 12MB';
    res.status(400).json({ error: '参考图为空或超过 12MB', code: 'AI_RENDER_IMAGE_TOO_LARGE' });
    return;
  }
  if (expressionKind && !ALLOWED_EXPRESSION_KINDS.has(expressionKind)) {
    errorCode = 'AI_RENDER_KIND_INVALID';
    errorMessage = `未知 expressionKind：${expressionKind}`;
    res.status(400).json({ error: `未知 expressionKind：${expressionKind}`, code: 'AI_RENDER_KIND_INVALID' });
    return;
  }
  if (promptOverride.length > 12000) {
    errorCode = 'AI_RENDER_PROMPT_TOO_LONG';
    errorMessage = 'promptOverride 不能超过 12000 字符';
    res.status(400).json({ error: 'promptOverride 不能超过 12000 字符', code: 'AI_RENDER_PROMPT_TOO_LONG' });
    return;
  }
  if (rawPromptConfig) {
    const configuredPreset = typeof rawPromptConfig.presetId === 'string' ? rawPromptConfig.presetId.trim() : '';
    if (!configuredPreset || !getDesignPromptPreset(configuredPreset)) {
      errorCode = 'AI_RENDER_PRESET_INVALID';
      errorMessage = `未知 promptConfig.presetId：${configuredPreset || '(empty)'}`;
      res.status(400).json({ error: `未知 promptConfig.presetId：${configuredPreset || '(empty)'}`, code: 'AI_RENDER_PRESET_INVALID' });
      return;
    }
  } else if (presetId && !ALLOWED_PRESETS.has(presetId)) {
    errorCode = 'AI_RENDER_PRESET_INVALID';
    errorMessage = `未知 stylePreset：${presetId}`;
    res.status(400).json({ error: `未知 stylePreset：${presetId}`, code: 'AI_RENDER_PRESET_INVALID' });
    return;
  }
  let prompt = '';
  let compiledPrompt: unknown;
  if (rawPromptConfig) {
    const compiled = buildDesignPromptPack({
      ...rawPromptConfig,
      presetId: String(rawPromptConfig.presetId),
      task: expressionKind === 'stylized-2d' ? 'stylized-2d' : 'render-3d',
      requirement: typeof rawPromptConfig.requirement === 'string' && rawPromptConfig.requirement.trim()
        ? rawPromptConfig.requirement
        : extraPrompt,
      targetModel: 'gpt-image-2',
      language: 'zh',
    });
    prompt = promptOverride || compiled.zh;
    compiledPrompt = compiled.structured;
  } else {
    prompt = presetId ? buildDesignRenderPrompt(presetId, extraPrompt) : extraPrompt;
  }
  if (!prompt) {
    errorCode = 'AI_RENDER_PROMPT_REQUIRED';
    errorMessage = 'prompt 或 stylePreset 至少填一个';
    res.status(400).json({ error: 'prompt 或 stylePreset 至少填一个', code: 'AI_RENDER_PROMPT_REQUIRED' });
    return;
  }
  loggedPrompt = prompt;

  // 这是图生图任务：先按能力筛选，只在支持参考图的模型间降级。
  // 纯文生图模型不能拿来冒充“按线稿生成”，否则房间、门窗和布局约束会全部丢失。
  const options = listPromptImageOptions(req.user!.userId, 'image-to-image');
  if (!options.models.length) {
    errorCode = 'IMAGE_MODEL_NOT_CONFIGURED';
    errorMessage = options.reason || '没有可用的生图模型，请在「模型平台」添加生图模型或登录 Codex 订阅';
    res.status(412).json({ error: options.reason || '没有可用的生图模型，请在「模型平台」添加生图模型或登录 Codex 订阅', code: 'IMAGE_MODEL_NOT_CONFIGURED' });
    return;
  }
  const compatibleOptions = options.models.filter((option) => option.supportsReferenceImage);
  if (!compatibleOptions.length) {
    const textOnlyAvailable = options.models.filter((option) => (
      !option.supportsReferenceImage && option.available !== false
    ));
    const textOnlyHint = textOnlyAvailable.length
      ? `；当前可用的纯文生图模型：${textOnlyAvailable.slice(0, 4).map((item) => item.label).join('、')}（不支持参考图，可在「提示词」中按文字生成）`
      : '';
    errorCode = 'IMAGE_TO_IMAGE_MODEL_NOT_CONFIGURED';
    errorMessage = `当前账号没有支持参考图的图生图模型。请在天材 AI 中使用 nano-banana / nano-banana-pro，或配置其他支持图生图的模型${textOnlyHint}。`;
    res.status(412).json({
      error: errorMessage,
      code: 'IMAGE_TO_IMAGE_MODEL_NOT_CONFIGURED',
    });
    return;
  }
  const compatibleModels = compatibleOptions.filter((option) => option.available !== false);
  if (!compatibleModels.length) {
    const textOnlyAvailable = options.models.filter((option) => (
      !option.supportsReferenceImage && option.available !== false
    ));
    const textOnlyHint = textOnlyAvailable.length
      ? `；当前可用的纯文生图模型：${textOnlyAvailable.slice(0, 4).map((item) => item.label).join('、')}（不支持参考图，可在「提示词」中按文字生成）`
      : '';
    const unavailableReason = (compatibleOptions.find((option) => option.unavailableReason)?.unavailableReason
      || options.reason
      || '当前图生图模型均暂不可用，请稍后重试或配置其他支持参考图的模型。') + textOnlyHint;
    errorCode = 'IMAGE_RATE_LIMITED';
    errorMessage = unavailableReason;
    res.status(429).json({ error: unavailableReason, code: 'IMAGE_RATE_LIMITED' });
    return;
  }
  let lastError = { status: 502, code: 'IMAGE_GENERATION_FAILED', error: 'AI 效果图生成失败' };
  const blockedPlatforms = new Set<string>();
  const attempts: Array<{ label: string; status: number; code: string; error: string }> = [];
  for (const option of compatibleModels) {
    if (option.protocol === 'web-session' && blockedPlatforms.has(option.platformId)) continue;
    provider = option.provider;
    model = option.modelId;
    optionId = option.id;
    let gen: Awaited<ReturnType<typeof generatePromptImage>>;
    try {
      gen = await generatePromptImage({
        userId,
        prompt,
        optionId: option.id,
        ...(genSize ? { size: genSize } : {}),
        ...(genStrength ? { strength: genStrength } : {}),
        referenceImageDataUrl: imageDataUrl,
        ...(geometryPayload ? { geometry: geometryPayload } : {}),
      });
    } catch (error) {
      gen = {
        ok: false,
        status: 502,
        code: 'IMAGE_GENERATION_FAILED',
        error: `生图失败：${error instanceof Error ? error.message : String(error)}`.slice(0, 600),
        option,
      };
    }
    if (gen.ok) {
      provider = gen.option.provider;
      model = gen.option.modelId;
      optionId = gen.option.id;
      resultUrl = gen.image.url;
      res.json({
        data: {
          images: [{ url: gen.image.url, file: gen.image.file ?? '', mediaType: gen.image.mediaType }],
          model: gen.image.model,
          prompt,
          option: gen.option.label,
          ...(expressionKind ? { expressionKind } : {}),
          ...(compiledPrompt ? { promptConfig: compiledPrompt } : {}),
        },
      });
      return;
    }
    attempts.push({ label: option.label, status: gen.status, code: gen.code, error: gen.error });
    // 同站会话超时、占用或共享额度耗尽时，再换同站模型只会继续失败并浪费额度。
    if (
      gen.code === 'IMAGE_GENERATION_TIMEOUT'
      || gen.code === 'IMAGE_SESSION_BUSY'
      || /网页会话(?:本小时|今日)额度已用尽/.test(gen.error)
    ) {
      blockedPlatforms.add(option.platformId);
    }
    lastError = { status: gen.status, code: gen.code, error: gen.error };
  }
  const allRateLimited = attempts.length > 0 && attempts.every((item) => (
    item.status === 429
    || /频率限制|次数.*(?:限制|上限|用完)|额度.*(?:用尽|不足)/i.test(item.error)
  ));
  if (allRateLimited) {
    const detail = attempts
      .map((item) => `${item.label}: ${item.error}`)
      .join('；')
      .slice(0, 1100);
    lastError = {
      status: 429,
      code: 'IMAGE_RATE_LIMITED',
      error: `模型受限，本次未生成图片。${detail}`,
    };
  } else if (attempts.length > 1) {
    const detail = attempts
      .map((item) => `${item.label}: ${item.error}`)
      .join('；')
      .slice(0, 1100);
    lastError = {
      status: attempts[0].status,
      code: attempts[0].code,
      error: `图生图未成功：${detail}`,
    };
  }
  errorCode = lastError.code;
  errorMessage = lastError.error;
  res.status(lastError.status).json({ error: lastError.error, code: lastError.code });
});

/**
 * 保存应用侧 mask 合成后的最终图（PNG/JPEG/WebP data URL）。
 * 只负责落盘到既有 generated/images 交付目录，不接触外部模型或线上数据。
 */
router.post('/save-image', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const dataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
  const match = /^data:(image\/(png|jpeg|webp));base64,([\s\S]+)$/i.exec(dataUrl);
  if (!match) {
    res.status(400).json({ error: 'imageDataUrl 必填，且只接受 PNG/JPEG/WebP 的 data URL' });
    return;
  }
  const buffer = Buffer.from(match[3].replace(/\s+/g, ''), 'base64');
  if (!buffer.length || buffer.length > 12 * 1024 * 1024) {
    res.status(400).json({ error: '合成图为空或超过 12MB' });
    return;
  }
  const ext = match[2].toLowerCase() === 'jpeg' ? 'jpg' : match[2].toLowerCase();
  try {
    const target = mediaTarget({ kind: 'images' });
    await mkdir(target.dir, { recursive: true });
    const fileName = `design-locked-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const file = path.join(target.dir, fileName);
    await writeFile(file, buffer);
    res.json({ data: { url: `${target.urlBase}/${fileName}`, file, bytes: buffer.length } });
  } catch (error) {
    res.status(500).json({ error: `保存几何合成图失败：${error instanceof Error ? error.message : String(error)}` });
  }
});

export default router;
