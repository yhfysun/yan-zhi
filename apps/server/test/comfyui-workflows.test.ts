/**
 * 工作流纯函数测试（2026-12-20）：锚点钉唯一实现 buildT2IGraph / buildI2VGraph。
 * 断言节点-连线完整性、首帧注入正确节点、模型名来自参数而非硬编码。
 */
import { describe, expect, it } from 'vitest';
import { buildT2IGraph, buildI2VGraph, buildI2VGraphLtx, pickModels, type ComfyGraph } from '../src/services/comfyui-workflows.js';
import type { ComfyuiModels } from '../src/services/comfyui-client.js';

/** 断言所有连线 ["nodeId", slot] 指向存在的节点，且 slot 非负整数。 */
function assertLinksValid(graph: ComfyGraph) {
  for (const [nodeId, node] of Object.entries(graph)) {
    for (const [key, value] of Object.entries(node.inputs)) {
      const links = Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number'
        ? [value as [string, number]]
        : (Array.isArray(value) ? value.filter((v): v is [string, number] => Array.isArray(v) && typeof v[0] === 'string' && typeof v[1] === 'number') : []);
      for (const [targetId, slot] of links) {
        expect(graph[targetId], `${nodeId}.${key} → ${targetId} 必须存在`).toBeDefined();
        expect(slot).toBeGreaterThanOrEqual(0);
      }
    }
  }
}

describe('buildT2IGraph', () => {
  it('文生图：包含关键节点且连线完整', () => {
    const g = buildT2IGraph({ checkpoint: 'sd_xl.safetensors', prompt: 'a cat', width: 1024, height: 768 });
    expect(g['1'].inputs.ckpt_name).toBe('sd_xl.safetensors');
    expect(g['5'].class_type).toBe('EmptyLatentImage');
    expect(g['5'].inputs.width).toBe(1024);
    expect(g['9'].class_type).toBe('SaveImage');
    assertLinksValid(g);
  });

  it('图生图：initImage 注入 LoadImage 且走 VAEEncode 分支', () => {
    const g = buildT2IGraph({ checkpoint: 'sd_xl.safetensors', prompt: 'edit', initImage: 'ref.png' });
    expect(g['4'].class_type).toBe('LoadImage');
    expect(g['4'].inputs.image).toBe('ref.png');
    expect(g['5'].class_type).toBe('VAEEncode');
    expect(g['6'].inputs.denoise).toBe(0.6);
    assertLinksValid(g);
  });

  it('缺 checkpoint 抛错', () => {
    expect(() => buildT2IGraph({ checkpoint: '', prompt: 'x' })).toThrow(/checkpoint/);
  });
});

describe('buildI2VGraph', () => {
  it('图生视频：首帧注入 LoadImage，clipVision 正确，连线完整', () => {
    const g = buildI2VGraph({
      checkpoint: 'wan2.1_i2v_1.3b.safetensors',
      clipVision: 'clip_vision_h.safetensors',
      prompt: 'cat moves head',
      firstFrame: 'frame.png',
      frames: 81,
    });
    expect(g['1'].inputs.ckpt_name).toBe('wan2.1_i2v_1.3b.safetensors');
    expect(g['4'].inputs.image).toBe('frame.png');
    expect(g['5'].inputs.clip_vision_name).toBe('clip_vision_h.safetensors');
    expect(g['7'].class_type).toBe('WanImageToVideo');
    expect(g['7'].inputs.start_image).toEqual(['4', 0]);
    expect(g['7'].inputs.clip_vision_output).toEqual(['6', 0]);
    expect(g['7'].inputs.length).toBe(81);
    expect(g['11'].class_type).toBe('SaveWEBM');
    assertLinksValid(g);
  });

  it('独立 VAE：注入 VAELoader 节点', () => {
    const g = buildI2VGraph({
      checkpoint: 'wan.safetensors', clipVision: 'clip_vision_h.safetensors',
      prompt: 'x', firstFrame: 'f.png', vae: 'wan2.1_vae.safetensors',
    });
    expect(g['10'].class_type).toBe('VAELoader');
    expect(g['10'].inputs.vae_name).toBe('wan2.1_vae.safetensors');
    expect(g['7'].inputs.vae).toEqual(['10', 0]);
    assertLinksValid(g);
  });

  it('缺 firstFrame 抛错（图生视频必须有首帧）', () => {
    expect(() => buildI2VGraph({
      checkpoint: 'wan.safetensors', clipVision: 'clip_vision_h.safetensors', prompt: 'x', firstFrame: '',
    })).toThrow(/firstFrame/);
  });

  it('尺寸按 8 对齐', () => {
    const g = buildI2VGraph({
      checkpoint: 'wan.safetensors', clipVision: 'clip_vision_h.safetensors',
      prompt: 'x', firstFrame: 'f.png', width: 833, height: 481,
    });
    expect(g['7'].inputs.width).toBe(832);
    expect(g['7'].inputs.height).toBe(480);
  });
});

describe('buildI2VGraphLtx', () => {
  it('LTX 图生视频：用 LTXVImgToVideo，strength=1.0 锁首帧，连线完整', () => {
    const g = buildI2VGraphLtx({
      checkpoint: 'ltx-video-2b-v0.9.5.safetensors',
      prompt: 'cat moves',
      firstFrame: 'frame.png',
      frames: 97,
    });
    expect(g['1'].inputs.ckpt_name).toContain('ltx');
    expect(g['4'].inputs.image).toBe('frame.png');
    expect(g['5'].class_type).toBe('LTXVImgToVideo');
    expect(g['5'].inputs.strength).toBe(1);
    expect(g['5'].inputs.length).toBe(97);
    assertLinksValid(g);
  });
  it('宽高按 32 对齐，length 为 8n+1', () => {
    const g = buildI2VGraphLtx({
      checkpoint: 'ltx.safetensors', prompt: 'x', firstFrame: 'f.png',
      width: 770, height: 513, frames: 80,
    });
    expect(g['5'].inputs.width).toBe(768);   // 770 → 768
    expect(g['5'].inputs.height).toBe(512);  // 513 → 512
    expect(g['5'].inputs.length).toBe(81);   // 80 → 81 (8n+1)
  });
  it('缺 checkpoint / firstFrame 抛错', () => {
    expect(() => buildI2VGraphLtx({ checkpoint: '', prompt: 'x', firstFrame: 'f.png' })).toThrow(/checkpoint/);
    expect(() => buildI2VGraphLtx({ checkpoint: 'ltx', prompt: 'x', firstFrame: '' })).toThrow(/firstFrame/);
  });
});

describe('pickModels', () => {
  const models: ComfyuiModels = {
    checkpoints: ['sd_xl_base.safetensors', 'wan2.1_i2v_1.3b_fp16.safetensors', 'ltx-video-2b-v0.9.5.safetensors'],
    vaes: ['wan2.1_vae.safetensors', 'sdxl_vae.safetensors'],
    clipVision: ['clip_vision_h.safetensors'],
    nodeTypes: [],
  };
  it('优先选 i2v/1.3b checkpoint', () => {
    expect(pickModels(models).checkpoint).toContain('i2v');
  });
  it('选 clip_vision_h', () => {
    expect(pickModels(models).clipVision).toContain('clip_vision_h');
  });
  it('选 wan vae', () => {
    expect(pickModels(models).vae).toContain('wan2.1_vae');
  });
  it('识别出 LTX checkpoint', () => {
    expect(pickModels(models).ltxCheckpoint).toContain('ltx');
  });
  it('没有 LTX checkpoint 时返回 undefined', () => {
    const picked = pickModels({ checkpoints: ['wan2.1_i2v.safetensors'], vaes: [], clipVision: [], nodeTypes: [] });
    expect(picked.ltxCheckpoint).toBeUndefined();
  });
  it('空清单返回 undefined（不硬编码兜底）', () => {
    const picked = pickModels({ checkpoints: [], vaes: [], clipVision: [], nodeTypes: [] });
    expect(picked.checkpoint).toBeUndefined();
    expect(picked.clipVision).toBeUndefined();
  });
});
