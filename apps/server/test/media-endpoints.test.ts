import { describe, expect, it } from 'vitest';
import {
  declaresReferenceImageCapability,
  DEFAULT_MEDIA_GENERATION_TIMEOUT_MS,
  isKeylessLocalMediaUrl,
  isLocalLlmMediaGateway,
  isKnownTextOnlyImageModel,
  LOCAL_MEDIA_GENERATION_TIMEOUT_MS,
  mediaGenerationTimeoutMs,
  mediaImagesEndpoint,
} from '../src/services/media-endpoints.js';

describe('媒体模型端点解析', () => {
  it('OpenAI 兼容 base 不带版本段时补 /v1', () => {
    expect(mediaImagesEndpoint('https://api.openai.com', 'generations'))
      .toBe('https://api.openai.com/v1/images/generations');
    expect(mediaImagesEndpoint('https://api.openai.com', 'edits'))
      .toBe('https://api.openai.com/v1/images/edits');
  });

  it('本机 /local-llm/v1 不再重复拼版本段', () => {
    expect(mediaImagesEndpoint('https://vigorduovex.xyz/local-llm/v1', 'generations'))
      .toBe('https://vigorduovex.xyz/local-llm/v1/images/generations');
    expect(mediaImagesEndpoint('https://vigorduovex.xyz/local-llm/v1/', 'edits'))
      .toBe('https://vigorduovex.xyz/local-llm/v1/images/edits');
  });

  it('只把 /local-llm 与回环地址视为可免 Key 的本机媒体平台', () => {
    expect(isKeylessLocalMediaUrl('https://vigorduovex.xyz/local-llm/v1')).toBe(true);
    expect(isKeylessLocalMediaUrl('http://127.0.0.1:18099/v1')).toBe(true);
    expect(isKeylessLocalMediaUrl('http://localhost:18099/v1')).toBe(true);
    expect(isKeylessLocalMediaUrl('https://api.openai.com/v1')).toBe(false);
    expect(isKeylessLocalMediaUrl('https://example.com/local-llm-proxy')).toBe(false);
  });

  it('只有 /local-llm 家庭网关被视为已支持真实图生图', () => {
    expect(isLocalLlmMediaGateway('https://vigorduovex.xyz/local-llm/v1')).toBe(true);
    expect(isLocalLlmMediaGateway('http://127.0.0.1:18099/v1')).toBe(false);
    expect(isLocalLlmMediaGateway('https://example.com/local-llm-proxy')).toBe(false);
  });

  it('本机模型只有显式声明编辑能力时才允许图生图', () => {
    expect(declaresReferenceImageCapability('["image"]')).toBe(false);
    expect(declaresReferenceImageCapability('[]')).toBe(false);
    expect(declaresReferenceImageCapability('["image","image-to-image"]')).toBe(true);
    expect(declaresReferenceImageCapability('bad json')).toBe(false);
  });

  it('已知纯文生图模型不能进入图生图，显式 edit/img2img 模型除外', () => {
    expect(isKnownTextOnlyImageModel('z-image-turbo')).toBe(true);
    expect(isKnownTextOnlyImageModel('qwen-image-3.0-pro')).toBe(true);
    expect(isKnownTextOnlyImageModel('dall-e-3')).toBe(true);
    expect(isKnownTextOnlyImageModel('qwen-image-edit-plus')).toBe(false);
    expect(isKnownTextOnlyImageModel('gpt-image-2')).toBe(false);
  });

  it('本机模型给 10 分钟，云端模型保持 3 分钟，覆盖家庭电脑单张 5-6 分钟生成', () => {
    expect(LOCAL_MEDIA_GENERATION_TIMEOUT_MS).toBe(10 * 60 * 1000);
    expect(DEFAULT_MEDIA_GENERATION_TIMEOUT_MS).toBe(3 * 60 * 1000);
    expect(mediaGenerationTimeoutMs(true)).toBe(10 * 60 * 1000);
    expect(mediaGenerationTimeoutMs(false)).toBe(3 * 60 * 1000);
  });
});
