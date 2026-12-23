// image_analyze 内置工具 —— 图片识别/分析
// 实际执行由 chat.ts 的 dispatchToolCall 拦截：优先用多模态 vision 模型，
// 无 vision 模型时降级走服务端 Tesseract OCR。此类仅注册 schema 让大模型知道工具存在。
//
// ★ 路径说明（2026-09-30）：本类是**占位实现**，不读文件，所以**不需要**
//   `resolveToolPath` —— 真正解析 `args.path` 的是前端 dispatchToolCall
//   （`packages/ui/src/composables/chat/useChat.ts`）。
//   此处**刻意不加** ToolContext / resolveToolPath，避免留无用导入（曾误加后清理）。
import type { BuiltInTool } from '../types';
import type { McpCallResult } from '../../mcp/client';

export class ImageAnalyzeTool implements BuiltInTool {
  name = 'image_analyze';
  description = '分析图像文件。支持常见格式（png/jpg/jpeg/gif/webp/bmp）。默认 engine=auto：先用视觉模型理解画面、版式、颜色、物体和文字；当前模型看不了或失败时自动尝试其它可用视觉模型。普通“分析/看看/识别/描述图片”请求不要传 engine="ocr"。只有用户明确说“只要提取文字 / OCR / 转文字”时，才传 engine="ocr" 跳过视觉理解。可传 prompt 对图像提出具体问题。';

  inputSchema = {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: 'The absolute or relative path to the image file to analyze.',
      },
      prompt: {
        type: 'string',
        description: 'Question or instruction about the image, e.g. "图里有什么文字" / "描述这张图的内容". Defaults to a general description.',
      },
      platformId: {
        type: 'string',
        description: 'Optional: specify a platform whose vision model to use. If omitted, auto-selects any enabled model with vision capability, or the current conversation model if it supports vision.',
      },
      modelId: {
        type: 'string',
        description: 'Optional: specify a model id (with vision capability) to use. Must belong to the given platformId (or auto-resolved platform).',
      },
      engine: {
        type: 'string',
        enum: ['auto', 'ocr'],
        description: 'auto（默认且普通看图必须使用）= 视觉模型优先；ocr 仅限用户明确要求只提取文字、OCR 或逐字转写时使用。不要因为当前模型可能不支持视觉就主动传 ocr，image_analyze 会自动切换视觉候选。',
      },
    },
    required: ['path'],
  };

  async execute(args: Record<string, unknown>): Promise<McpCallResult> {
    // 实际执行由 chat.ts dispatchToolCall 拦截，此处仅为占位（正常不会走到）
    return {
      content: [{ type: 'text', text: `image_analyze intercepted by dispatch loop. path=${args.path}` }],
    };
  }
}
