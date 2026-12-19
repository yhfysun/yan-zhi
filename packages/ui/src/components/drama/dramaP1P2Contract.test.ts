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
});
