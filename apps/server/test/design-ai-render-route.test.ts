/**
 * AI 效果图路由守门（2026-12-10）。
 *
 * POST /api/design/ai-render：线稿 dataURL → gpt-image-2 图生图。
 * 守三件事：① dataURL 校验（防 SSRF/本机路径外泄）；② stylePreset 拼进 prompt；
 * ③ 结果落盘返回 URL，且 service 拿到的是 dataURL 原样。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';

// mock auth：测试里 req.user 固定 guest
vi.mock('../src/auth.js', () => ({
  authMiddleware: (req: any, _res: any, next: any) => { req.user = { userId: 'guest' }; next(); },
}));

// mock service：记录入参、返回一张最小 PNG
const generateMock = vi.fn(async () => ({
  model: 'gpt-image-2',
  images: [{
    data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    mediaType: 'image/png' as const,
  }],
}));
vi.mock('../src/services/subscription-codex-tools.js', () => ({
  generateCodexSubscriptionImage: (...args: any[]) => generateMock(...args),
}));

import designAiRenderRoutes from '../src/routes/design-ai-render.js';

const realFetch = globalThis.fetch;
let server: Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '32mb' }));
  app.use('/api/design/ai-render', designAiRenderRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

function post(body: unknown): Promise<{ status: number; body: any }> {
  return realFetch(`${baseUrl}/api/design/ai-render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(async (res) => ({ status: res.status, body: await res.json() }));
}

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('POST /api/design/ai-render', () => {
  it('拒绝非 dataURL（防 SSRF / 本机路径外泄）', async () => {
    generateMock.mockClear();
    const res = await post({ imageDataUrl: 'https://evil.com/ref.png', prompt: '画一张图' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('AI_RENDER_IMAGE_INVALID');
    expect(generateMock).not.toHaveBeenCalled();
  });

  it('拒绝本机文件路径', async () => {
    const res = await post({ imageDataUrl: 'C:/Users/me/secret.png', prompt: '画一张图' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('AI_RENDER_IMAGE_INVALID');
  });

  it('拒绝未知 stylePreset', async () => {
    const res = await post({ imageDataUrl: PNG_DATA_URL, stylePreset: 'hallucinated' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('AI_RENDER_PRESET_INVALID');
  });

  it('★★★ 正常出图：stylePreset 拼进 prompt，dataURL 原样传给 service，返回落盘 URL', async () => {
    generateMock.mockClear();
    const res = await post({
      imageDataUrl: PNG_DATA_URL,
      stylePreset: 'chinese-courtyard',
      prompt: '加个泳池',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.model).toBe('gpt-image-2');
    expect(res.body.data.images[0].url).toContain('/api/generated/images/');
    expect(res.body.data.prompt).toContain('补充要求：加个泳池');
    const input = generateMock.mock.calls[0][0];
    expect(input.userId).toBe('guest');
    expect(input.images).toEqual([PNG_DATA_URL]);
    expect(input.prompt).toContain('严格保持');
  });

  it('无 preset 时用原始 prompt', async () => {
    generateMock.mockClear();
    const res = await post({ imageDataUrl: PNG_DATA_URL, prompt: '随手画' });
    expect(res.status).toBe(200);
    expect(generateMock.mock.calls[0][0].prompt).toBe('随手画');
  });

  it('prompt 和 preset 都没有时拒绝', async () => {
    const res = await post({ imageDataUrl: PNG_DATA_URL });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('AI_RENDER_PROMPT_REQUIRED');
  });

  it('拒绝非法 size', async () => {
    const res = await post({ imageDataUrl: PNG_DATA_URL, prompt: '画', size: '999x999' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('AI_RENDER_SIZE_INVALID');
  });

  it('★★★ 新提示词编译器：结构化配置在服务端重编译，实际发送与界面规则同源', async () => {
    generateMock.mockClear();
    const res = await post({
      imageDataUrl: PNG_DATA_URL,
      expressionKind: 'render-3d',
      promptConfig: {
        presetId: 'modern-living-room',
        sourceType: 'line-art',
        fidelity: 'strict',
        people: 'none',
        ratio: '16:9',
        requirement: '增加一盏落地灯',
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.expressionKind).toBe('render-3d');
    expect(res.body.data.promptConfig.schema).toBe('yanzhi.design.prompt.v1');
    expect(res.body.data.promptConfig.presetId).toBe('modern-living-room');
    expect(res.body.data.prompt).toContain('严格保真');
    expect(res.body.data.prompt).toContain('纯线稿');
    expect(res.body.data.prompt).toContain('增加一盏落地灯');
    expect(generateMock.mock.calls[0][0].prompt).toBe(res.body.data.prompt);
  });

  it('拒绝未知 promptConfig 预设和表达类型', async () => {
    const badPreset = await post({
      imageDataUrl: PNG_DATA_URL,
      promptConfig: { presetId: 'unknown' },
    });
    expect(badPreset.status).toBe(400);
    expect(badPreset.body.code).toBe('AI_RENDER_PRESET_INVALID');
    const badKind = await post({
      imageDataUrl: PNG_DATA_URL,
      expressionKind: 'line-art',
      promptConfig: { presetId: 'modern-villa' },
    });
    expect(badKind.status).toBe(400);
    expect(badKind.body.code).toBe('AI_RENDER_KIND_INVALID');
  });

  it('用户编辑最终提示词后，后端原样发送 override，同时保留结构化配置审阅', async () => {
    generateMock.mockClear();
    const res = await post({
      imageDataUrl: PNG_DATA_URL,
      expressionKind: 'render-3d',
      promptConfig: { presetId: 'modern-villa', fidelity: 'strict' },
      promptOverride: '用户手工修改后的最终提示词，必须逐字发送。',
    });
    expect(res.status).toBe(200);
    expect(generateMock.mock.calls[0][0].prompt).toBe('用户手工修改后的最终提示词，必须逐字发送。');
    expect(res.body.data.prompt).toBe('用户手工修改后的最终提示词，必须逐字发送。');
    expect(res.body.data.promptConfig.presetId).toBe('modern-villa');
  });
});
