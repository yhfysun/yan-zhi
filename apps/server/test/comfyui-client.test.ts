/**
 * ComfyUI 对接层测试（2026-12-20）：mock fetch，不依赖真实 ComfyUI。
 */
import { describe, expect, it, vi } from 'vitest';
import {
  resolveComfyuiBaseUrl,
  probeComfyui,
  discoverComfyuiModels,
  submitWorkflow,
  pollWorkflow,
  fetchOutput,
  missingNodes,
} from '../src/services/comfyui-client.js';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    headers: { get: () => null },
  } as unknown as Response;
}

const OBJECT_INFO = {
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [['wan2.1_i2v_1.3b.safetensors', 'sd_xl_base.safetensors']] } } },
  VAELoader: { input: { required: { vae_name: [['wan2.1_vae.safetensors']] } } },
  CLIPVisionLoader: { input: { required: { clip_vision_name: [['clip_vision_h.safetensors']] } } },
  WanImageToVideo: { input: { required: {} } },
  KSampler: { input: { required: {} } },
  VAEDecode: { input: { required: {} } },
  SaveWEBM: { input: { required: {} } },
  CLIPVisionEncode: { input: { required: {} } },
  CLIPTextEncode: { input: { required: {} } },
  LoadImage: { input: { required: {} } },
};

describe('resolveComfyuiBaseUrl', () => {
  it('默认 loopback', () => {
    expect(resolveComfyuiBaseUrl()).toBe('http://127.0.0.1:8188');
  });
  it('去尾斜杠', () => {
    expect(resolveComfyuiBaseUrl('http://127.0.0.1:8188/')).toBe('http://127.0.0.1:8188');
  });
  it('非 loopback 且非显式配置 → 回落默认（防 SSRF）', () => {
    const saved = process.env.YZ_COMFYUI_URL;
    delete process.env.YZ_COMFYUI_URL;
    expect(resolveComfyuiBaseUrl('http://evil.example.com')).toBe('http://127.0.0.1:8188');
    if (saved) process.env.YZ_COMFYUI_URL = saved;
  });
  it('仅用户环境变量配置的远端允许（函数 override 不可打内网）', () => {
    const saved = process.env.YZ_COMFYUI_URL;
    process.env.YZ_COMFYUI_URL = 'http://192.168.1.9:8188';
    expect(resolveComfyuiBaseUrl()).toBe('http://192.168.1.9:8188');
    if (saved) process.env.YZ_COMFYUI_URL = saved; else delete process.env.YZ_COMFYUI_URL;
  });
});

describe('probeComfyui', () => {
  it('system_stats 200 → ready，带模型清单', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (String(url).includes('/system_stats')) return jsonResponse({ system: { comfyui_version: '0.3.48' } });
      if (String(url).includes('/object_info')) return jsonResponse(OBJECT_INFO);
      return jsonResponse({});
    }) as unknown as typeof fetch;
    const p = await probeComfyui(undefined, { fetchFn });
    expect(p.status).toBe('ready');
    expect(p.version).toBe('0.3.48');
    expect(p.models?.checkpoints).toContain('wan2.1_i2v_1.3b.safetensors');
  });

  it('连接失败 → not_connected + 引导', async () => {
    const fetchFn = vi.fn(async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
    const p = await probeComfyui(undefined, { fetchFn });
    expect(p.status).toBe('not_connected');
    expect(p.guidance.join('')).toContain('ComfyUI');
  });
});

describe('discoverComfyuiModels', () => {
  it('从 object_info 解析 checkpoint / vae / clipVision', async () => {
    const fetchFn = vi.fn(async () => jsonResponse(OBJECT_INFO)) as unknown as typeof fetch;
    const models = await discoverComfyuiModels(undefined, { fetchFn });
    expect(models.checkpoints.length).toBe(2);
    expect(models.vaes).toContain('wan2.1_vae.safetensors');
    expect(models.clipVision).toContain('clip_vision_h.safetensors');
  });
});

describe('submitWorkflow / pollWorkflow', () => {
  it('提交返回 prompt_id', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ prompt_id: 'abc-123', number: 1 })) as unknown as typeof fetch;
    const r = await submitWorkflow({ '1': { class_type: 'X', inputs: {} } }, undefined, { fetchFn });
    expect(r.promptId).toBe('abc-123');
  });

  it('提交失败抛错', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: 'bad node' }, 400)) as unknown as typeof fetch;
    await expect(submitWorkflow({}, undefined, { fetchFn })).rejects.toThrow();
  });

  it('history 有产物 → completed', async () => {
    const history = {
      'p1': {
        status: { status_str: 'success', messages: [] },
        outputs: { '9': { images: [{ filename: 'out.png', subfolder: 'yanzhi', type: 'output' }] } },
      },
    };
    const fetchFn = vi.fn(async () => jsonResponse(history)) as unknown as typeof fetch;
    const r = await pollWorkflow('p1', { intervalMs: 1 }, { fetchFn });
    expect(r.status).toBe('completed');
    expect(r.outputs?.[0].filename).toBe('out.png');
  });

  it('execution_error → failed', async () => {
    const history = {
      'p1': {
        status: { status_str: 'error', messages: [['execution_error', { exception_message: 'CUDA OOM' }]] },
      },
    };
    const fetchFn = vi.fn(async () => jsonResponse(history)) as unknown as typeof fetch;
    const r = await pollWorkflow('p1', { intervalMs: 1 }, { fetchFn });
    expect(r.status).toBe('failed');
    expect(r.error).toContain('CUDA OOM');
  });

  it('超时边界：deadline 到点返回 timeout', async () => {
    let t = 0;
    const r = await pollWorkflow('p1', { timeoutMs: 5, intervalMs: 1 }, {
      fetchFn: vi.fn(async () => jsonResponse({})) as unknown as typeof fetch,
      now: () => { t += 3; return t; },
    });
    expect(r.status).toBe('timeout');
  });
});

describe('fetchOutput', () => {
  it('取回字节', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({})) as unknown as typeof fetch;
    const buf = await fetchOutput({ filename: 'x.png' }, undefined, { fetchFn });
    expect(buf.length).toBeGreaterThan(0);
  });
});

describe('missingNodes', () => {
  it('图生视频缺节点时列出', () => {
    const missing = missingNodes(
      { checkpoints: [], vaes: [], clipVision: [], nodeTypes: ['CheckpointLoaderSimple', 'KSampler'] },
      'image-i2v-wan13b',
    );
    expect(missing).toContain('WanImageToVideo');
    expect(missing).toContain('SaveWEBM');
  });
  it('节点齐全返回空', () => {
    const nodeTypes = ['CheckpointLoaderSimple', 'CLIPTextEncode', 'CLIPVisionLoader', 'CLIPVisionEncode', 'LoadImage', 'WanImageToVideo', 'KSampler', 'VAEDecode', 'SaveWEBM'];
    expect(missingNodes({ checkpoints: [], vaes: [], clipVision: [], nodeTypes }, 'image-i2v-wan13b')).toEqual([]);
  });
});
