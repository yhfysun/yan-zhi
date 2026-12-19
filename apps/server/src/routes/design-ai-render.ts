// 智造设计 · AI 效果图路由。
//   POST /api/design/ai-render  纯线稿/视口/上传图 → 3D 效果图或风格化 2D（gpt-image-2 图生图）
//
// 为什么不走 /api/tools/builtin/execute：那个端点硬上限 60s，生图要 1-5 分钟会被掐断。
// 这里直接调 service 层（generateCodexSubscriptionImage），无超时上限，落盘后返回 URL。
//
// 复用：
//   · 新链路提示词 = shared/design-prompt-compiler（界面预览与后端发送同源）
//   · 旧 stylePreset + prompt 参数保留兼容
//   · 落盘 = mcp/api-tool-executor 的 mediaTarget（产物目录唯一口径）
//   · 账号池 = subscription-codex-tools 的订阅账号池（429/5xx 自动切号）

import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { generateCodexSubscriptionImage } from '../services/subscription-codex-tools.js';
import { mediaTarget } from '../mcp/api-tool-executor.js';
import {
  buildDesignPromptPack,
  buildDesignRenderPrompt,
  getDesignPromptPreset,
  type DesignPromptConfig,
} from '@yan-zhi/shared';
import { currentDeviceExecution } from '../services/device-execution.js';
import {
  ensureArtifactDirOnExecutionSurface,
  mkdirAdapter,
  writeAdapterBase64,
} from '../services/platform-files.js';
import { joinAnyPath } from '../services/path-any.js';

const router = Router();
router.use(authMiddleware);

const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 线稿截图上限（capturePng 通常 < 2MB）
const ALLOWED_PRESETS = new Set(['modern-villa', 'chinese-courtyard']);
const ALLOWED_EXPRESSION_KINDS = new Set(['render-3d', 'stylized-2d']);

router.post('/', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
  const presetId = typeof body.stylePreset === 'string' ? body.stylePreset.trim() : '';
  const extraPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const size = typeof body.size === 'string' ? body.size.trim() : '';
  const expressionKind = typeof body.expressionKind === 'string' ? body.expressionKind.trim() : '';
  const rawPromptConfig = body.promptConfig && typeof body.promptConfig === 'object' && !Array.isArray(body.promptConfig)
    ? body.promptConfig as Partial<DesignPromptConfig>
    : null;
  const promptOverride = typeof body.promptOverride === 'string' ? body.promptOverride.trim() : '';

  // 只接受 dataURL 图片（前端 capturePng → canvas.toDataURL），避免 SSRF 和本机路径外泄
  const dataUrlMatch = /^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/.exec(imageDataUrl);
  if (!dataUrlMatch) {
    res.status(400).json({ error: 'imageDataUrl 必填，且只接受 PNG/JPEG/WebP 的 data URL', code: 'AI_RENDER_IMAGE_INVALID' });
    return;
  }
  const rawBytes = Buffer.from(dataUrlMatch[2].replace(/\s+/g, ''), 'base64');
  if (!rawBytes.length || rawBytes.length > MAX_IMAGE_BYTES) {
    res.status(400).json({ error: '参考图为空或超过 12MB', code: 'AI_RENDER_IMAGE_TOO_LARGE' });
    return;
  }
  if (expressionKind && !ALLOWED_EXPRESSION_KINDS.has(expressionKind)) {
    res.status(400).json({ error: `未知 expressionKind：${expressionKind}`, code: 'AI_RENDER_KIND_INVALID' });
    return;
  }
  if (promptOverride.length > 12000) {
    res.status(400).json({ error: 'promptOverride 不能超过 12000 字符', code: 'AI_RENDER_PROMPT_TOO_LONG' });
    return;
  }
  if (rawPromptConfig) {
    const configuredPreset = typeof rawPromptConfig.presetId === 'string' ? rawPromptConfig.presetId.trim() : '';
    if (!configuredPreset || !getDesignPromptPreset(configuredPreset)) {
      res.status(400).json({ error: `未知 promptConfig.presetId：${configuredPreset || '(empty)'}`, code: 'AI_RENDER_PRESET_INVALID' });
      return;
    }
  } else if (presetId && !ALLOWED_PRESETS.has(presetId)) {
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
    res.status(400).json({ error: 'prompt 或 stylePreset 至少填一个', code: 'AI_RENDER_PROMPT_REQUIRED' });
    return;
  }
  if (size && !['1024x1024', '1024x1536', '1536x1024', 'auto'].includes(size)) {
    res.status(400).json({ error: 'size 只支持 1024x1024 / 1024x1536 / 1536x1024 / auto', code: 'AI_RENDER_SIZE_INVALID' });
    return;
  }

  try {
    const result = await generateCodexSubscriptionImage({
      userId: req.user!.userId,
      prompt,
      images: [imageDataUrl],
      ...(size ? { size: size as '1024x1024' | '1024x1536' | '1536x1024' | 'auto' } : {}),
    });
    const device = currentDeviceExecution();
    const target = device?.capabilities.filesystem
      ? await ensureArtifactDirOnExecutionSurface({ category: 'deliverable' }).then((info) => ({
          dir: joinAnyPath(info.dir, 'ai-render'),
          urlBase: '',
        }))
      : mediaTarget({ kind: 'images' });
    await mkdirAdapter(target.dir);
    const created: Array<{ url: string; file: string; mediaType: string }> = [];
    for (const [index, image] of result.images.entries()) {
      const ext = image.mediaType === 'image/jpeg' ? 'jpg' : image.mediaType === 'image/webp' ? 'webp' : 'png';
      const fileName = `design-ai-render-${Date.now()}-${index}.${ext}`;
      const file = joinAnyPath(target.dir, fileName);
      await writeAdapterBase64(file, Buffer.from(image.data).toString('base64'));
      const url = device?.capabilities.filesystem
        ? `/api/workspace/file-stream?path=${encodeURIComponent(file)}`
        : `${target.urlBase}/${fileName}`;
      created.push({ url, file, mediaType: image.mediaType });
    }
    res.json({
      data: {
        images: created,
        model: result.model,
        prompt,
        ...(expressionKind ? { expressionKind } : {}),
        ...(compiledPrompt ? { promptConfig: compiledPrompt } : {}),
      },
    });
  } catch (error: any) {
    const status = Number(error?.status) === 429 ? 429 : 502;
    res.status(status).json({
      error: `AI 效果图生成失败：${error?.message || error}`,
      code: error?.code || 'AI_RENDER_FAILED',
    });
  }
});

export default router;
