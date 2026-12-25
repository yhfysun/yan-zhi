// 智造设计 · 提示词 JSON 一键生图路由。
//   GET  /api/design/prompt-image/options  当前用户可用的生图模型
//   POST /api/design/prompt-image/generate 按最终 JSON/提示词生成图片

import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  generatePromptImage,
  listPromptImageOptions,
  type PromptImageGenerateResult,
  type PromptImageModelOption,
} from '../services/design-prompt-image.js';
import { recordDesignImageRequest } from '../services/design-image-request-log.js';

const router = Router();
router.use(authMiddleware);

async function safeGeneratePromptImage(
  input: Parameters<typeof generatePromptImage>[0],
): Promise<PromptImageGenerateResult> {
  try {
    return await generatePromptImage(input);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      status: 502,
      code: 'IMAGE_GENERATION_FAILED',
      error: `生图失败：${String(message || '未知错误').slice(0, 500)}`,
    };
  }
}

router.get('/options', (req: Request, res: Response) => {
  const userId = req.user?.userId || '';
  if (!userId) {
    res.status(401).json({ error: '未登录或登录已过期', code: 'UNAUTHENTICATED' });
    return;
  }
  const mode = String(req.query.mode || '') === 'image-to-image' ? 'image-to-image' : 'text-to-image';
  res.json({ data: listPromptImageOptions(userId, mode) });
});

router.post('/generate', async (req: Request, res: Response) => {
  const userId = req.user?.userId || '';
  if (!userId) {
    res.status(401).json({ error: '未登录或登录已过期', code: 'UNAUTHENTICATED' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const startedAt = Date.now();
  const prompt = typeof body.prompt === 'string' ? body.prompt : '';
  const referenceImageDataUrl = typeof body.referenceImageDataUrl === 'string'
    ? body.referenceImageDataUrl
    : '';
  const requestedSize = typeof body.size === 'string' ? body.size.trim() : '';
  const size = ['1024x1024', '1024x1536', '1536x1024'].includes(requestedSize)
    ? requestedSize
    : '1024x1024';
  const strictModel = body.strictModel === true || body.strictModel === 1 || body.strictModel === '1';
  let provider = '';
  let model = '';
  let optionId = typeof body.optionId === 'string' ? body.optionId.trim() : '';
  let resultUrl = '';
  let errorCode = '';
  let errorMessage = '';
  res.on('finish', () => {
    const ok = res.statusCode < 400;
    const base64Bytes = referenceImageDataUrl.includes(',')
      ? Math.floor(referenceImageDataUrl.slice(referenceImageDataUrl.indexOf(',') + 1).replace(/\s+/g, '').length * 0.75)
      : 0;
    recordDesignImageRequest({
      userId,
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      projectTitle: typeof body.projectTitle === 'string' ? body.projectTitle : undefined,
      route: '/api/design/prompt-image/generate',
      taskType: referenceImageDataUrl.trim() ? 'image-to-image' : 'text-to-image',
      prompt: prompt.trim(),
      optionId,
      provider,
      model,
      status: ok ? 'success' : 'failed',
      httpStatus: res.statusCode,
      errorCode,
      errorMessage,
      referenceCount: referenceImageDataUrl.trim() ? 1 : 0,
      referenceBytes: base64Bytes,
      referenceImages: referenceImageDataUrl.trim() ? [referenceImageDataUrl] : [],
      requestParams: { size, ...(strictModel ? { strictModel: true } : {}) },
      durationMs: Date.now() - startedAt,
      resultUrl,
    });
  });
  if (!prompt.trim()) {
    errorCode = 'PROMPT_REQUIRED';
    errorMessage = 'prompt 不能为空';
    res.status(400).json({ error: 'prompt 不能为空', code: 'PROMPT_REQUIRED' });
    return;
  }
  const requestedOptionId = typeof body.optionId === 'string' ? body.optionId.trim() : '';
  const options = listPromptImageOptions(userId, referenceImageDataUrl ? 'image-to-image' : 'text-to-image')
    || { models: [], needsToken: false, reason: '' };
  const compatible = options.models.filter((option) => (
    option.available !== false && (!referenceImageDataUrl || option.supportsReferenceImage)
  ));
  const selected = requestedOptionId
    ? compatible.find((option) => option.id === requestedOptionId)
    : compatible[0];
  const queue: PromptImageModelOption[] = [];
  if (selected) queue.push(selected);
  if (!strictModel && requestedOptionId && selected) {
    // 显式选择的模型优先；失败时仍允许降级到其他兼容模型。
    for (const option of compatible) {
      if (option.id !== selected.id) queue.push(option);
    }
  } else if (!strictModel && !requestedOptionId) {
    for (const option of compatible) {
      if (!queue.some((item) => item.id === option.id)) queue.push(option);
    }
  }
  const attempts: PromptImageGenerateResult[] = [];
  let result: PromptImageGenerateResult;
  const blockedPlatforms = new Set<string>();
  while (queue.length) {
    const option = queue.shift()!;
    if (option.protocol === 'web-session' && blockedPlatforms.has(option.platformId)) continue;
    result = await safeGeneratePromptImage({
      userId,
      prompt,
      optionId: option.id,
      size: typeof body.size === 'string' ? body.size.trim() : undefined,
      referenceImageDataUrl: referenceImageDataUrl || undefined,
    });
    attempts.push(result);
    if (result.ok) break;
    const retryable = result.code === 'IMAGE_RATE_LIMITED'
      || result.code === 'IMAGE_GENERATION_TIMEOUT'
      || result.code === 'IMAGE_SESSION_BUSY';
    if (!retryable) break;
    if (
      option.protocol === 'web-session'
      && (
        result.code === 'IMAGE_SESSION_BUSY'
        || result.code === 'IMAGE_GENERATION_TIMEOUT'
        || /网页会话(?:本小时|今日)额度已用尽/.test(result.error)
      )
    ) {
      blockedPlatforms.add(option.platformId);
    }
  }
  result = attempts[attempts.length - 1] || await safeGeneratePromptImage({
    userId,
    prompt,
    optionId: requestedOptionId || undefined,
    size: typeof body.size === 'string' ? body.size.trim() : undefined,
    referenceImageDataUrl: referenceImageDataUrl || undefined,
  });
  if (!result.ok) {
    if (result.option) {
      optionId = result.option.id;
      provider = result.option.provider;
      model = result.option.modelId;
    }
    errorCode = result.code;
    errorMessage = result.error;
    const detail = attempts.length > 1
      ? attempts
        .filter((item): item is Extract<PromptImageGenerateResult, { ok: false }> => !item.ok)
        .map((item) => `${item.option?.label || '生图模型'}: ${item.error}`)
        .join('；')
        .slice(0, 700)
      : result.error;
    res.status(result.status).json({
      error: attempts.length > 1 ? `生图未成功：${detail}` : result.error,
      code: result.code,
    });
    return;
  }
  optionId = result.option.id;
  provider = result.option.provider;
  model = result.option.modelId;
  resultUrl = result.image.url;
  res.json({
    data: {
      image: result.image,
      prompt: result.prompt,
      option: result.option,
    },
  });
});

export default router;
