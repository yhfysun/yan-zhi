import { joinUpstreamPath } from '@yan-zhi/core';

export type MediaImageOperation = 'generations' | 'edits';

export const DEFAULT_MEDIA_GENERATION_TIMEOUT_MS = 3 * 60 * 1000;
export const LOCAL_MEDIA_GENERATION_TIMEOUT_MS = 10 * 60 * 1000;

/** 本机模型要切显存/排队，2-3 分钟属于正常，给 6 分钟；云端模型保持 3 分钟。 */
export function mediaGenerationTimeoutMs(isLocal: boolean): number {
  return isLocal ? LOCAL_MEDIA_GENERATION_TIMEOUT_MS : DEFAULT_MEDIA_GENERATION_TIMEOUT_MS;
}

/**
 * OpenAI-compatible media endpoint. Version segment comes from the platform base URL,
 * matching chat/messages proxy behavior (for example /local-llm/v1 must not become /v1/v1).
 */
export function mediaImagesEndpoint(baseUrl: string, operation: MediaImageOperation): string {
  return joinUpstreamPath(baseUrl, operation === 'edits' ? 'images/edits' : 'images/generations');
}

/** Local model gateways usually sit behind /local-llm or a loopback address and accept no API key. */
export function isKeylessLocalMediaUrl(apiUrl: string): boolean {
  const raw = String(apiUrl || '').trim();
  if (!raw) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost'
    || host === '127.0.0.1'
    || host === '::1'
    || host === '0.0.0.0'
    || host === 'host.docker.internal'
  ) {
    return true;
  }
  return /(?:^|\/)local-llm(?:\/|$)/i.test(url.pathname);
}

/** 家庭电脑 /local-llm 网关：已实现真正的图生图 /images/edits，能力由网关 /v1/models 声明。 */
export function isLocalLlmMediaGateway(apiUrl: string): boolean {
  const raw = String(apiUrl || '').trim();
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return /(?:^|\/)local-llm(?:\/|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

/** Future local gateways can opt into image editing explicitly via model capabilities. */
export function declaresReferenceImageCapability(capabilitiesJson: string | null | undefined): boolean {
  try {
    const capabilities = JSON.parse(String(capabilitiesJson || '[]'));
    if (!Array.isArray(capabilities)) return false;
    return capabilities.some((item) => (
      /^(?:image-to-image|image-edit|image-editing|reference-image|img2img)$/i.test(String(item).trim())
    ));
  } catch {
    return false;
  }
}

/**
 * 明确只支持文生图的已知模型。
 *
 * 这类模型即使挂在多模态生图端点（例如百炼的 multimodal-generation）上，
 * 也不会把输入图片当作几何参考，结果会只按文字重新编一张图。
 * 因此参考图链路默认排除它们，除非模型能力里显式声明了图生图/编辑能力。
 */
export function isKnownTextOnlyImageModel(modelId: string): boolean {
  const id = String(modelId || '').trim().toLowerCase();
  if (!id) return false;
  if (/^z-image(?:$|[-_.])/.test(id)) return true;
  if (/^qwen-image(?:$|[-_.])/.test(id) && !/(?:edit|img2img|i2i|reference)/.test(id)) return true;
  if (/^dall-e-3(?:$|[-_.])/.test(id)) return true;
  return false;
}
