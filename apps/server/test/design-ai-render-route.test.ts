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

import designAiRenderRoutes from '../src/routes/design-ai-render.js';
import { recordDesignImageRequest } from '../src/services/design-image-request-log.js';

const recordRequestMock = vi.mocked(recordDesignImageRequest);

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const I2I_MODEL = {
  id: 'tiancai::nano-banana',
  platformId: 'tiancai',
  modelId: 'nano-banana',
  label: 'nano-banana · 天材 AI',
  provider: '天材 AI',
  protocol: 'web-session',
  source: 'platform' as const,
  supportsTextToImage: true,
  supportsReferenceImage: true,
  available: true,
};
const T2I_MODEL = {
  id: 'text::only',
  platformId: 'text',
  modelId: 'text-only',
  label: 'Text Only',
  provider: '测试',
  protocol: 'web-session',
  source: 'platform' as const,
  supportsTextToImage: true,
  supportsReferenceImage: false,
  available: true,
};
const GEOMETRY_PAYLOAD = {
  schema: 'yanzhi.design.geometry',
  schemaVersion: 1,
  conditions: {
    schema: 'yanzhi.design.geometry',
    schemaVersion: 1,
    floor: 'floor1',
    floorLabel: '1F 首层',
    storey_count: 1,
    width_mm: 12240,
    depth_mm: 10240,
    rooms: [{
      id: 'room-living',
      roomId: 'living',
      name: '客厅',
      areaM2: 53.2,
      polygon: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]],
      center: [3000, 2000],
      maskColor: '#ff3b30',
    }],
    openings: [{
      id: 'window-1',
      code: 'C1',
      kind: 'window',
      wallId: 'w1',
      center: 1500,
      width: 1200,
      double: false,
      span: { a: [900, 0], b: [2100, 0] },
    }],
    furniture: [{
      id: 'f1',
      name: '沙发',
      kind: 'seating',
      shape: 'rect',
      x: 400,
      y: 400,
      w: 1800,
      h: 800,
      height: 750,
      rotation: 0,
      roomId: 'living',
      center: [1300, 800],
    }],
  },
  assets: {
    linework_svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path d="M0 0"/></svg>',
    plan_svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><text>客厅</text><rect/></svg>',
    wall_mask_png: PNG_DATA_URL,
    opening_mask_png: PNG_DATA_URL,
    room_mask_png: PNG_DATA_URL,
    contour_mask_png: PNG_DATA_URL,
    furniture_mask_png: PNG_DATA_URL,
    overlay_png: PNG_DATA_URL,
    room_mask_palette: { living: '#ff3b30' },
  },
};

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

beforeEach(() => {
  listOptionsMock.mockReset();
  generateMock.mockReset();
  recordRequestMock.mockReset();
  listOptionsMock.mockReturnValue({ models: [I2I_MODEL], needsToken: false, reason: '' });
  generateMock.mockResolvedValue({
    ok: true,
    image: { url: '/api/generated/images/result.png', mediaType: 'image/png', model: 'nano-banana' },
    option: I2I_MODEL,
    prompt: 'done',
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function post(body: unknown): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}/api/design/ai-render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

describe('POST /api/design/ai-render', () => {
  it('只把参考图请求路由给支持图生图的模型', async () => {
    listOptionsMock.mockReturnValue({ models: [T2I_MODEL, I2I_MODEL], needsToken: false, reason: '' });
    const response = await post({
      imageDataUrl: PNG_DATA_URL,
      stylePreset: 'modern-villa',
      expressionKind: 'render-3d',
      projectId: 'p1',
      projectTitle: '我家住宅',
    });
    expect(response.status).toBe(200);
    expect(generateMock).toHaveBeenCalledTimes(1);
    expect(generateMock).toHaveBeenCalledWith(expect.objectContaining({
      optionId: I2I_MODEL.id,
      referenceImageDataUrl: PNG_DATA_URL,
    }));
  });

  it('平面效果图把 size 与 strength 透传给本地图生图模型', async () => {
    const response = await post({
      imageDataUrl: PNG_DATA_URL,
      prompt: '按几何线稿渲染平面效果图',
      expressionKind: 'stylized-2d',
      size: '1024x1024',
      strength: 0.8,
    });
    expect(response.status).toBe(200);
    expect(generateMock).toHaveBeenCalledWith(expect.objectContaining({
      size: '1024x1024',
      strength: 0.8,
      referenceImageDataUrl: PNG_DATA_URL,
    }));
  });

  it('路径 B 结构化几何原样透传给生图服务', async () => {
    const response = await post({
      imageDataUrl: PNG_DATA_URL,
      prompt: '按输入线稿与结构化几何条件渲染写实俯视室内平面效果图',
      expressionKind: 'stylized-2d',
      size: '1024x1024',
      strength: 0.8,
      geometry: GEOMETRY_PAYLOAD,
    });
    expect(response.status).toBe(200);
    expect(generateMock).toHaveBeenCalledWith(expect.objectContaining({
      geometry: expect.objectContaining({
        schema: 'yanzhi.design.geometry',
        conditions: expect.objectContaining({
          storey_count: 1,
          rooms: [expect.objectContaining({ name: '客厅' })],
          openings: [expect.objectContaining({ code: 'C1' })],
          furniture: [expect.objectContaining({ center: [1300, 800] })],
        }),
        assets: expect.objectContaining({
          linework_svg: expect.stringContaining('<svg'),
          plan_svg: expect.stringContaining('<text>客厅</text>'),
          wall_mask_png: PNG_DATA_URL,
          opening_mask_png: PNG_DATA_URL,
          room_mask_png: PNG_DATA_URL,
        }),
      }),
    }));
  });

  it('路径 B 线稿带文字标注或缺少 mask 时直接拒绝', async () => {
    const withText = await post({
      imageDataUrl: PNG_DATA_URL,
      prompt: '生成平面效果图',
      geometry: {
        ...GEOMETRY_PAYLOAD,
        assets: { ...GEOMETRY_PAYLOAD.assets, linework_svg: '<svg><text>厨房</text></svg>' },
      },
    });
    expect(withText.status).toBe(400);
    expect(withText.body.code).toBe('AI_RENDER_GEOMETRY_INVALID');
    expect(withText.body.error).toContain('不能包含文字标注');

    const missingMask = await post({
      imageDataUrl: PNG_DATA_URL,
      prompt: '生成平面效果图',
      geometry: {
        ...GEOMETRY_PAYLOAD,
        assets: { ...GEOMETRY_PAYLOAD.assets, wall_mask_png: 'not-a-png' },
      },
    });
    expect(missingMask.status).toBe(400);
    expect(missingMask.body.code).toBe('AI_RENDER_GEOMETRY_INVALID');
    expect(generateMock).not.toHaveBeenCalled();
  });

  it('只有文生图模型时明确拒绝，不偷偷降级成通用生图', async () => {
    listOptionsMock.mockReturnValue({ models: [T2I_MODEL], needsToken: false, reason: '' });
    const response = await post({ imageDataUrl: PNG_DATA_URL, prompt: '生成线稿效果图' });
    expect(response.status).toBe(412);
    expect(response.body.code).toBe('IMAGE_TO_IMAGE_MODEL_NOT_CONFIGURED');
    expect(response.body.error).toContain('Text Only');
    expect(response.body.error).toContain('不支持参考图');
    expect(response.body.error).toContain('提示词');
    expect(generateMock).not.toHaveBeenCalled();
  });

  it('图生图模型额度用尽时直接说明原因，不再发起必然失败的调用', async () => {
    const unavailable = {
      ...I2I_MODEL,
      available: false,
      unavailableReason: '天材 AI 本小时网页会话额度已用尽（6/6），将在下一个整点自动恢复。',
    };
    listOptionsMock.mockReturnValue({
      models: [unavailable],
      needsToken: false,
      reason: unavailable.unavailableReason,
    });
    const response = await post({ imageDataUrl: PNG_DATA_URL, prompt: '生成效果图' });
    expect(response.status).toBe(429);
    expect(response.body.code).toBe('IMAGE_RATE_LIMITED');
    expect(response.body.error).toContain('本小时网页会话额度已用尽');
    expect(generateMock).not.toHaveBeenCalled();
  });

  it('图生图额度耗尽且本机文生图可用时，提示本机模型入口但不冒充图生图', async () => {
    const unavailable = {
      ...I2I_MODEL,
      available: false,
      unavailableReason: '天材 AI 本小时网页会话额度已用尽（6/6）。',
    };
    const local = {
      ...T2I_MODEL,
      id: 'local::z-image-turbo',
      platformId: 'local',
      modelId: 'z-image-turbo',
      label: '本机 Z-Image-Turbo · 本机模型（llm）',
      provider: '本机模型（llm）',
      protocol: 'openai',
    };
    listOptionsMock.mockReturnValue({
      models: [unavailable, local],
      needsToken: false,
      reason: unavailable.unavailableReason,
    });
    const response = await post({ imageDataUrl: PNG_DATA_URL, prompt: '生成效果图' });
    expect(response.status).toBe(429);
    expect(response.body.error).toContain('本机 Z-Image-Turbo');
    expect(response.body.error).toContain('不支持参考图');
    expect(generateMock).not.toHaveBeenCalled();
  });

  it('图生图模型之间失败才顺序降级', async () => {
    const second = { ...I2I_MODEL, id: 'codex::gpt-image-2', modelId: 'gpt-image-2', provider: 'Codex', source: 'codex' as const };
    listOptionsMock.mockReturnValue({ models: [I2I_MODEL, second], needsToken: false, reason: '' });
    generateMock
      .mockResolvedValueOnce({ ok: false, status: 429, code: 'IMAGE_RATE_LIMITED', error: '限频' })
      .mockResolvedValueOnce({
        ok: true,
        image: { url: '/api/generated/images/second.png', mediaType: 'image/png', model: 'gpt-image-2' },
        option: second,
        prompt: 'done',
      });
    const response = await post({ imageDataUrl: PNG_DATA_URL, prompt: '生成效果图' });
    expect(response.status).toBe(200);
    expect(generateMock).toHaveBeenCalledTimes(2);
  });

  it('生图服务同步抛异常时仍返回结构化错误，不让按钮永久生成中', async () => {
    generateMock.mockRejectedValueOnce(new Error('服务端落盘失败'));
    const response = await post({ imageDataUrl: PNG_DATA_URL, prompt: '生成效果图' });
    expect(response.status).toBe(502);
    expect(response.body.code).toBe('IMAGE_GENERATION_FAILED');
    expect(response.body.error).toContain('服务端落盘失败');
  });

  it('所有生图模型都受限时明确说未生成图片，不返回任何兜底图', async () => {
    const pro = {
      ...I2I_MODEL,
      id: 'tiancai::nano-banana-pro',
      modelId: 'nano-banana-pro',
      label: 'nano-banana-pro · 天材 AI',
    };
    listOptionsMock.mockReturnValue({ models: [I2I_MODEL, pro], needsToken: false, reason: '' });
    generateMock.mockResolvedValue({
      ok: false,
      status: 429,
      code: 'IMAGE_RATE_LIMITED',
      error: '触发使用频率限制，限制为 5 次',
    });
    const response = await post({ imageDataUrl: PNG_DATA_URL, prompt: '生成效果图' });
    expect(response.status).toBe(429);
    expect(response.body.code).toBe('IMAGE_RATE_LIMITED');
    expect(response.body.error).toContain('模型受限，本次未生成图片');
    expect(response.body.images).toBeUndefined();
  });

  it('天材网页会话超时后不重复尝试同平台第二个模型，并保留真实超时根因', async () => {
    const pro = {
      ...I2I_MODEL,
      id: 'tiancai::nano-banana-pro',
      modelId: 'nano-banana-pro',
      label: 'nano-banana-pro · 天材 AI',
    };
    listOptionsMock.mockReturnValue({ models: [I2I_MODEL, pro], needsToken: false, reason: '' });
    generateMock.mockResolvedValue({
      ok: false,
      status: 504,
      code: 'IMAGE_GENERATION_TIMEOUT',
      error: '网页会话等待图片生成超时：请检查页面是否出现验证码或登录失效',
    });
    const response = await post({ imageDataUrl: PNG_DATA_URL, prompt: '生成线稿效果图' });
    expect(response.status).toBe(504);
    expect(response.body.code).toBe('IMAGE_GENERATION_TIMEOUT');
    expect(response.body.error).toContain('网页会话等待图片生成超时');
    expect(response.body.error).not.toContain('agnes-image');
    expect(generateMock).toHaveBeenCalledTimes(1);
  });

  it('拒绝非 dataURL 或本机路径，避免 SSRF', async () => {
    const remote = await post({ imageDataUrl: 'https://evil.example/a.png', prompt: '画' });
    const local = await post({ imageDataUrl: 'C:/Users/me/secret.png', prompt: '画' });
    expect(remote.status).toBe(400);
    expect(local.status).toBe(400);
    expect(generateMock).not.toHaveBeenCalled();
  });

  it('拒绝未知预设、表达类型和空提示词', async () => {
    const preset = await post({ imageDataUrl: PNG_DATA_URL, stylePreset: 'unknown' });
    const kind = await post({ imageDataUrl: PNG_DATA_URL, expressionKind: 'line-art', prompt: '画' });
    const prompt = await post({ imageDataUrl: PNG_DATA_URL });
    expect(preset.body.code).toBe('AI_RENDER_PRESET_INVALID');
    expect(kind.body.code).toBe('AI_RENDER_KIND_INVALID');
    expect(prompt.body.code).toBe('AI_RENDER_PROMPT_REQUIRED');
  });

  it('结构化提示词由服务端重新编译并原样透传用户 override', async () => {
    const response = await post({
      imageDataUrl: PNG_DATA_URL,
      expressionKind: 'render-3d',
      promptConfig: { presetId: 'modern-villa', fidelity: 'strict' },
      promptOverride: '用户手工修改后的最终提示词',
    });
    expect(response.status).toBe(200);
    expect(generateMock.mock.calls[0][0].prompt).toBe('用户手工修改后的最终提示词');
    expect(generateMock.mock.calls[0][0].referenceImageDataUrl).toBe(PNG_DATA_URL);
  });

  it('后台记录包含实际发送的文字、参考图和生成参数', async () => {
    const response = await post({
      imageDataUrl: PNG_DATA_URL,
      expressionKind: 'render-3d',
      promptConfig: { presetId: 'modern-villa', fidelity: 'strict' },
      promptOverride: '发送给模型的完整提示词',
      size: '1536x1024',
    });
    expect(response.status).toBe(200);
    await vi.waitFor(() => expect(recordRequestMock).toHaveBeenCalled());
    expect(recordRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      prompt: '发送给模型的完整提示词',
      referenceCount: 1,
      referenceImages: [PNG_DATA_URL],
      requestParams: expect.objectContaining({
        size: '1536x1024',
        expressionKind: 'render-3d',
        presetId: 'modern-villa',
      }),
    }));
  });
});
