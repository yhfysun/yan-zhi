import { describe, expect, it } from 'vitest';
import {
  buildMeshyPreviewPayload,
  buildMeshyRefinePayload,
} from '../src/services/drama-3d.js';

describe('Meshy Text to 3D contract', () => {
  it('builds a character preview task with A-pose and GLB output', () => {
    const payload = buildMeshyPreviewPayload({
      prompt: '二十八岁男性，短黑发，左眉浅疤，深灰旧夹克，全身 A-pose',
      targetKind: 'character',
      quality: 'standard',
    });

    expect(payload).toMatchObject({
      mode: 'preview',
      ai_model: 'meshy-7.1',
      geometry_resolution: 'standard',
      should_remesh: true,
      target_polycount: 30000,
      pose_mode: 'a-pose',
      auto_size: true,
      origin_at: 'bottom',
      target_formats: ['glb'],
    });
  });

  it('builds a PBR refine task from a successful preview', () => {
    const payload = buildMeshyRefinePayload({
      previewTaskId: '018a210d-8ba4-705c-b111-1f1776f7f578',
      quality: 'high',
    });

    expect(payload).toEqual(expect.objectContaining({
      mode: 'refine',
      preview_task_id: '018a210d-8ba4-705c-b111-1f1776f7f578',
      enable_pbr: true,
      texture_resolution: '4k',
      target_formats: ['glb'],
    }));
  });

  it('builds a reuse-oriented prop preview without forcing a character pose', () => {
    const payload = buildMeshyPreviewPayload({
      prompt: '一张有抽屉和木纹桌面的办公桌，影视场景可复用道具',
      targetKind: 'prop',
      quality: 'high',
    });
    expect(payload).toMatchObject({
      mode: 'preview',
      target_formats: ['glb'],
      geometry_resolution: '2k',
    });
    expect(payload).not.toHaveProperty('pose_mode');
  });
});
