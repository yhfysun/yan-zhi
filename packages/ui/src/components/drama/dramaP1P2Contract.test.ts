import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(resolve(__dirname, name), 'utf8');

describe('AI 导演 P1/P2 接线契约', () => {
  it('SceneStudio embeds Skill, Camera and non-destructive image processing controls', () => {
    const source = read('DramaSceneStudio.vue');
    expect(source).toContain('<DramaSkillPicker');
    expect(source).toContain('<DramaCameraControl');
    expect(source).toContain('<DramaImageTools');
    expect(source).toContain('camera-spec-change');
    expect(source).toContain('image-derived');
    expect(source).toContain('session-skill-ids');
  });

  it('ProductionStudio owns skill scopes, camera sync and canvas toggling without replacing local project', () => {
    const source = read('DramaProductionStudio.vue');
    expect(source).toContain('@set-session-skills="setSessionSkills"');
    expect(source).toContain('@camera-spec-change="applyCameraSpec"');
    expect(source).toContain('@patch-canvas="applyCanvasState"');
    expect(source).toContain('@image-derived="applyImageDerived"');
    expect(source).toContain('创作画布');
    expect(source).toContain('制作台');
    expect(source).not.toContain('replaceServerProject');
    expect(source).not.toContain('@project-updated');
  });

  it('CreativeCanvas merges execution results incrementally and supports local image source resolution', () => {
    const source = read('DramaCreativeCanvas.vue');
    expect(source).toContain("emit('image-derived'");
    expect(source).toContain("emit('patch-shot'");
    expect(source).toContain('resolveNodeFile');
    expect(source).toContain('DramaCameraControl');
    expect(source).toContain("operation === 'erase-region'");
    expect(source).toContain('我确认有权处理该素材');
    expect(source).toContain("node.type === 'image-process' && node.status === 'done'");
    expect(source).not.toContain("emit('project-updated'");
    expect(source).not.toContain('...remoteShot');
  });

  it('image preview uses the standalone drama media route instead of requiring the clip plugin', () => {
    expect(read('DramaImageTools.vue')).toContain('/drama/image?path=');
    expect(read('DramaImageTools.vue')).not.toContain('/plugin/clip-mode/drama-image');
  });

  it('CreativeCanvas video node can run through api_video_generate with explicit first/last frame sources', () => {
    const source = read('DramaCreativeCanvas.vue');
    expect(source).toContain("op: 'video_generate'");
    expect(source).toContain('videoEngine');
    expect(source).toContain('firstFrameSource');
    expect(source).toContain('lastFrameSource');
    expect(source).toContain('通用视频模型 / 本机 ComfyUI');
    expect(source).toContain('未发现已配置的视频模型，将走默认 agnes 视频通道');
    expect(source).toContain('上游图片处理节点还没有产出图片');
  });

  it('CreativeCanvas supports one-sentence canvas building and same-shot draft→final lineage', () => {
    const source = read('DramaCreativeCanvas.vue');
    expect(source).toContain("op: 'canvas_build'");
    expect(source).toContain('AI 搭画布');
    expect(source).toContain('upgradeFromOutputId');
    expect(source).toContain('upgradeFromNodeId');
    expect(source).toContain('480P（样片）');
    expect(source).toContain('正片会追加为新产物，不覆盖样片');
  });

  it('CreativeCanvas and image tools expose voice input + region-based AI redraw', () => {
    const canvas = read('DramaCreativeCanvas.vue');
    const imageTools = read('DramaImageTools.vue');
    const picker = read('DramaRegionPicker.vue');
    expect(canvas).toContain('hold-key="Space"');
    expect(canvas).toContain('AI 局部重绘');
    expect(canvas).toContain('DramaRegionPicker');
    expect(imageTools).toContain('ai-region-edit');
    expect(imageTools).toContain('VoiceInputButton');
    expect(imageTools).toContain('DramaRegionPicker');
    expect(picker).toContain('pointerdown');
    expect(picker).toContain('update:modelValue');
  });
});
