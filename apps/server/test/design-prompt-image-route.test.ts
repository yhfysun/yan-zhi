import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';

vi.mock('../src/auth.js', () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.user = { userId: 'user-1' };
    next();
  },
}));

const listOptionsMock = vi.fn();
const generateMock = vi.fn();
vi.mock('../src/services/design-prompt-image.js', () => ({
  listPromptImageOptions: (...args: any[]) => listOptionsMock(...args),
  generatePromptImage: (...args: any[]) => generateMock(...args),
}));
vi.mock('../src/services/design-image-request-log.js', () => ({
  recordDesignImageRequest: vi.fn(),
}));

import designPromptImageRoutes from '../src/routes/design-prompt-image.js';
import { recordDesignImageRequest } from '../src/services/design-image-request-log.js';

const recordRequestMock = vi.mocked(recordDesignImageRequest);
const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use('/api/design/prompt-image', designPromptImageRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve();
    });
  });
});

beforeEach(() => {
  listOptionsMock.mockReset();
  generateMock.mockReset();
  recordRequestMock.mockReset();
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('/api/design/prompt-image', () => {
  it('返回当前用户可用模型；没有可用模型时明确 needsToken', async () => {
    listOptionsMock.mockReturnValueOnce({
      models: [{ id: 'p1::img', platformId: 'p1', modelId: 'img', label: 'Image', provider: 'P', protocol: 'openai', source: 'platform', supportsReferenceImage: true }],
      needsToken: false,
      reason: '',
    });
    const ok = await fetch(`${baseUrl}/api/design/prompt-image/options`);
    const okBody = await ok.json();
    expect(ok.status).toBe(200);
    expect(okBody.data.models[0].id).toBe('p1::img');
    expect(listOptionsMock).toHaveBeenCalledWith('user-1', 'text-to-image');

    listOptionsMock.mockReturnValueOnce({ models: [], needsToken: true, reason: '请填写 API Token' });
    const empty = await fetch(`${baseUrl}/api/design/prompt-image/options`);
    const emptyBody = await empty.json();
    expect(empty.status).toBe(200);
    expect(emptyBody.data.needsToken).toBe(true);
    expect(emptyBody.data.reason).toContain('Token');
  });

  it('空提示词拒绝；成功时返回图片、模型与最终提示词', async () => {
    const empty = await fetch(`${baseUrl}/api/design/prompt-image/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '   ' }),
    });
    expect(empty.status).toBe(400);
    expect((await empty.json()).code).toBe('PROMPT_REQUIRED');
    expect(generateMock).not.toHaveBeenCalled();

    generateMock.mockResolvedValue({
      ok: true,
      image: { url: '/api/generated/images/x.png', mediaType: 'image/png', model: 'img' },
      prompt: '建筑效果图',
      option: { id: 'p1::img', platformId: 'p1', modelId: 'img' },
    });
    const res = await fetch(`${baseUrl}/api/design/prompt-image/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '建筑效果图', optionId: 'p1::img', size: '1024x1024' }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.image.url).toBe('/api/generated/images/x.png');
    expect(body.data.option.id).toBe('p1::img');
    expect(generateMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      prompt: '建筑效果图',
      optionId: 'p1::img',
    }));
  });

  it('没有 Token / 无模型时透传 412 与可操作错误', async () => {
    generateMock.mockResolvedValue({
      ok: false,
      status: 412,
      code: 'IMAGE_MODEL_NOT_CONFIGURED',
      error: '当前账号没有可用的生图模型，请填写 API Token',
    });
    const res = await fetch(`${baseUrl}/api/design/prompt-image/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '画一张图' }),
    });
    const body = await res.json();
    expect(res.status).toBe(412);
    expect(body.code).toBe('IMAGE_MODEL_NOT_CONFIGURED');
    expect(body.error).toContain('API Token');
  });

  it('底层生图抛异常时返回结构化 502，不留下悬挂请求让前端永久转圈', async () => {
    const option = {
      id: 'p1::img',
      platformId: 'p1',
      modelId: 'img',
      label: 'Image',
      provider: 'P',
      protocol: 'openai',
      source: 'platform' as const,
      supportsTextToImage: true,
      supportsReferenceImage: true,
      available: true,
    };
    listOptionsMock.mockReturnValue({ models: [option], needsToken: false, reason: '' });
    generateMock.mockRejectedValueOnce(new Error('落盘目录不可写'));
    const res = await fetch(`${baseUrl}/api/design/prompt-image/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '画一张图', optionId: option.id }),
    });
    const body = await res.json();
    expect(res.status).toBe(502);
    expect(body.code).toBe('IMAGE_GENERATION_FAILED');
    expect(body.error).toContain('落盘目录不可写');
  });

  it('默认模型限频时自动降级到下一个可用兼容模型', async () => {
    const banana = {
      id: 'p1::nano-banana',
      platformId: 'p1',
      modelId: 'nano-banana',
      label: 'nano-banana · 天材 AI',
      provider: '天材 AI',
      protocol: 'web-session',
      source: 'platform' as const,
      supportsTextToImage: true,
      supportsReferenceImage: true,
      available: true,
    };
    const pro = {
      ...banana,
      id: 'p1::nano-banana-pro',
      modelId: 'nano-banana-pro',
      label: 'nano-banana-pro · 天材 AI',
    };
    listOptionsMock.mockReturnValue({ models: [banana, pro], needsToken: false, reason: '' });
    generateMock
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        code: 'IMAGE_RATE_LIMITED',
        error: 'nano-banana 模型已触发天材 AI 使用频率限制',
        option: banana,
      })
      .mockResolvedValueOnce({
        ok: true,
        image: { url: '/api/generated/images/pro.png', mediaType: 'image/png', model: 'nano-banana-pro' },
        prompt: '建筑效果图',
        option: pro,
      });
    const res = await fetch(`${baseUrl}/api/design/prompt-image/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '建筑效果图', optionId: banana.id }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.option.modelId).toBe('nano-banana-pro');
    expect(generateMock.mock.calls.map(([input]) => input.optionId)).toEqual([banana.id, pro.id]);
  });

  it('strictModel=true 时固定指定模型，失败后不降级到其他平台', async () => {
    const banana = {
      id: 'p1::nano-banana',
      platformId: 'p1',
      modelId: 'nano-banana',
      label: 'nano-banana · 天材 AI',
      provider: '天材 AI',
      protocol: 'web-session',
      source: 'platform' as const,
      supportsTextToImage: true,
      supportsReferenceImage: true,
      available: true,
    };
    const local = {
      ...banana,
      id: 'local::z-image-turbo',
      platformId: 'local',
      modelId: 'z-image-turbo',
      provider: '本机模型',
      protocol: 'openai',
    };
    listOptionsMock.mockReturnValue({ models: [banana, local], needsToken: false, reason: '' });
    generateMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      code: 'IMAGE_RATE_LIMITED',
      error: 'nano-banana 模型已触发天材 AI 使用频率限制',
      option: banana,
    });
    const res = await fetch(`${baseUrl}/api/design/prompt-image/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: '建筑效果图',
        optionId: banana.id,
        strictModel: true,
      }),
    });
    const body = await res.json();
    expect(res.status).toBe(429);
    expect(body.error).toContain('nano-banana');
    expect(generateMock).toHaveBeenCalledTimes(1);
    expect(generateMock.mock.calls[0][0].optionId).toBe(banana.id);
  });

  it('同站会话占用后不继续尝试同站其他模型', async () => {
    const banana = {
      id: 'p1::nano-banana',
      platformId: 'p1',
      modelId: 'nano-banana',
      label: 'nano-banana · 天材 AI',
      provider: '天材 AI',
      protocol: 'web-session',
      source: 'platform' as const,
      supportsTextToImage: true,
      supportsReferenceImage: true,
      available: true,
    };
    const pro = { ...banana, id: 'p1::nano-banana-pro', modelId: 'nano-banana-pro' };
    listOptionsMock.mockReturnValue({ models: [banana, pro], needsToken: false, reason: '' });
    generateMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      code: 'IMAGE_SESSION_BUSY',
      error: '天材 AI 会话仍在处理上一张图片，请稍等片刻再试。',
      option: banana,
    });
    const res = await fetch(`${baseUrl}/api/design/prompt-image/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '建筑效果图', optionId: banana.id }),
    });
    expect(res.status).toBe(429);
    expect(generateMock).toHaveBeenCalledTimes(1);
  });

  it('后台记录包含去掉首尾空格的提示词、参考图和尺寸', async () => {
    generateMock.mockResolvedValue({
      ok: true,
      image: { url: '/api/generated/images/ref.png', mediaType: 'image/png', model: 'img' },
      prompt: '图生图提示词',
      option: { id: 'p1::img', platformId: 'p1', modelId: 'img', provider: 'P', label: 'Image' },
    });
    const res = await fetch(`${baseUrl}/api/design/prompt-image/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: '  图生图提示词  ',
        referenceImageDataUrl: PNG_DATA_URL,
        size: '1024x1536',
      }),
    });
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(recordRequestMock).toHaveBeenCalled());
    expect(recordRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      taskType: 'image-to-image',
      prompt: '图生图提示词',
      referenceCount: 1,
      referenceImages: [PNG_DATA_URL],
      requestParams: { size: '1024x1536' },
    }));
  });
});
