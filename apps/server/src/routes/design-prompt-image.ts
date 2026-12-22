// 智造设计 · 提示词 JSON 一键生图路由。
//   GET  /api/design/prompt-image/options  当前用户可用的生图模型
//   POST /api/design/prompt-image/generate 按最终 JSON/提示词生成图片

import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  generatePromptImage,
  listPromptImageOptions,
} from '../services/design-prompt-image.js';
import { recordDesignImageRequest } from '../services/design-image-request-log.js';

const router = Router();
router.use(authMiddleware);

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
      requestParams: { size },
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
  const result = await generatePromptImage({
    userId,
    prompt,
    optionId: typeof body.optionId === 'string' ? body.optionId.trim() : undefined,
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
    res.status(result.status).json({ error: result.error, code: result.code });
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
