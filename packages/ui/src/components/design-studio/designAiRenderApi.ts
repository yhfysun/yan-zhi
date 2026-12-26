// 智造设计 · AI 效果图前端客户端（纯线稿/当前视口/上传图 → gpt-image-2 图生图）。
// 失败返回可读 message，不抛异常，不静默降级。

import type { DesignGeometryPayload, DesignPromptConfig } from '@yan-zhi/shared';
import { api } from '../../api/client';

export interface DesignAiRenderImage {
  url: string;
  file: string;
  mediaType: string;
}

export interface DesignAiRenderResult {
  images: DesignAiRenderImage[];
  model: string;
  prompt: string;
  expressionKind?: 'render-3d' | 'stylized-2d';
}

function unwrap<T>(res: unknown, fallbackMessage: string): { ok: true; data: T } | { ok: false; message: string } {
  if (res && typeof res === 'object' && 'data' in res) {
    return { ok: true, data: (res as { data: T }).data };
  }
  const error = res as { error?: string };
  return { ok: false, message: error?.error || fallbackMessage };
}

/**
 * promptConfig 走共享提示词编译器，界面预览与后端实际发送同源。
 * 保留 stylePreset + prompt 旧参数，兼容 2026-12-10 的旧调用方。
 */
export async function renderDesignImage(payload: {
  imageDataUrl: string;
  stylePreset?: 'modern-villa' | 'chinese-courtyard';
  prompt?: string;
  size?: '1024x1024' | '1024x1536' | '1536x1024' | 'auto';
  strength?: number;
  expressionKind?: 'render-3d' | 'stylized-2d';
  promptConfig?: DesignPromptConfig;
  /** 用户在最终提示词框手工修改后的完整文本；传入时后端原样发送。 */
  promptOverride?: string;
  /** 路径 B：应用导出的纯墙线/门窗 SVG、类别 mask PNG 与结构化条件。 */
  geometry?: DesignGeometryPayload;
  projectId?: string;
  projectTitle?: string;
}): Promise<{ ok: true; data: DesignAiRenderResult } | { ok: false; message: string }> {
  const res = await api.post<DesignAiRenderResult>('/design/ai-render', payload);
  return unwrap<DesignAiRenderResult>(res, 'AI 效果图生成失败');
}

/** 保存应用侧 mask 合成后的最终图片，返回站内可预览的 generated/images 地址。 */
export async function saveDesignCompositeImage(
  imageDataUrl: string,
): Promise<{ ok: true; data: { url: string; file: string; bytes: number } } | { ok: false; message: string }> {
  const res = await api.post<{ url: string; file: string; bytes: number }>(
    '/design/ai-render/save-image',
    { imageDataUrl },
  );
  return unwrap<{ url: string; file: string; bytes: number }>(res, '保存几何合成图失败');
}
