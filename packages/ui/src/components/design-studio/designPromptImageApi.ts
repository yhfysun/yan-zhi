// 智造设计 · 提示词 JSON 一键生图客户端。

import { api } from '../../api/client';

export interface DesignPromptImageOption {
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

export interface DesignPromptImageOptions {
  models: DesignPromptImageOption[];
  needsToken: boolean;
  reason: string;
}

export interface DesignPromptImageResult {
  image: {
    url: string;
    file?: string;
    mediaType: string;
    model: string;
  };
  prompt: string;
  option: DesignPromptImageOption;
}

function errorOf(res: unknown, fallback: string): { ok: false; message: string; status?: number } {
  const error = res as { error?: string; status?: number };
  return {
    ok: false,
    message: error?.error || fallback,
    ...(typeof error?.status === 'number' ? { status: error.status } : {}),
  };
}

export async function listDesignPromptImageOptions(
  mode: 'text-to-image' | 'image-to-image' = 'text-to-image',
): Promise<
  { ok: true; data: DesignPromptImageOptions }
  | { ok: false; message: string; status?: number }
> {
  const query = mode === 'image-to-image' ? '?mode=image-to-image' : '';
  const res = await api.get<DesignPromptImageOptions>(`/design/prompt-image/options${query}`);
  if (res && typeof res === 'object' && 'data' in res) {
    return { ok: true, data: (res as { data: DesignPromptImageOptions }).data };
  }
  return errorOf(res, '读取生图模型失败');
}

export async function generateDesignPromptImage(payload: {
  prompt: string;
  optionId?: string;
  size?: '1024x1024' | '1024x1536' | '1536x1024';
  referenceImageDataUrl?: string;
  projectId?: string;
  projectTitle?: string;
}): Promise<
  { ok: true; data: DesignPromptImageResult }
  | { ok: false; message: string; status?: number }
> {
  const res = await api.post<DesignPromptImageResult>('/design/prompt-image/generate', payload);
  if (res && typeof res === 'object' && 'data' in res) {
    return { ok: true, data: (res as { data: DesignPromptImageResult }).data };
  }
  return errorOf(res, '一键生图失败');
}
