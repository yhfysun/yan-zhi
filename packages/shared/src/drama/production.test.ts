import { describe, expect, it } from 'vitest';
import {
  auditDramaEpisode,
  buildDramaEpisodePromptPack,
  buildDramaEpisodeProductionPlan,
  buildDramaShotPrompt,
  buildDramaShotPromptPack,
  createSeedDramaProjects,
  decideDramaShotRenderMode,
  dramaPostProcessPlan,
  dramaProjectProgress,
  moveStageActor,
  normalizeDramaProject,
} from './production';

describe('drama production model', () => {
  it('seed project contains a complete series, assets and production stages', () => {
    const project = createSeedDramaProjects()[0];
    expect(project.episodes.length).toBeGreaterThanOrEqual(3);
    expect(project.characters.length).toBeGreaterThanOrEqual(2);
    expect(project.scenes.length).toBeGreaterThanOrEqual(2);
    expect(project.proposals).toHaveLength(3);
    expect(project.episodes[0].shots.some((shot) => shot.stage.actors.length > 0)).toBe(true);
    expect(project.characters[0].modelAsset).toMatchObject({
      kind: 'none',
      status: 'unbound',
      assetId: '',
    });
    expect(project.characters[0].modelAsset?.basis).toContain('VRM');
  });

  it('normalizes actor coordinates and keeps selection inside existing data', () => {
    const project = createSeedDramaProjects()[0];
    const raw = JSON.parse(JSON.stringify(project));
    raw.selectedEpisodeId = 'missing';
    raw.selectedShotId = 'missing';
    raw.episodes[0].shots[0].stage.actors = [{ characterId: 'wuyin-char-shen', x: 3, y: -1, facing: 'bad' }];
    const normalized = normalizeDramaProject(raw);
    expect(normalized).not.toBeNull();
    expect(normalized!.selectedEpisodeId).toBe(project.episodes[0].id);
    expect(normalized!.episodes[0].shots[0].stage.actors[0].x).toBe(1);
    expect(normalized!.episodes[0].shots[0].stage.actors[0].y).toBe(0);
    expect(normalized!.episodes[0].shots[0].stage.actors[0].facing).toBe('right');
  });

  it('keeps modeling evidence and 3D proxy bindings across normalization', () => {
    const project = createSeedDramaProjects()[0];
    const raw = JSON.parse(JSON.stringify(project));
    raw.characters[0].modelAsset = {
      kind: 'vrm',
      status: 'proxy',
      assetId: 'sakurada',
      label: '沈砚 · 备用站位替身',
      basis: '短黑发、左眉浅疤、深灰旧夹克、身高约 180cm',
      source: 'builtin',
      format: 'vrm',
      updatedAt: 1234,
    };
    const normalized = normalizeDramaProject(raw);
    expect(normalized?.characters[0].modelAsset).toEqual(expect.objectContaining({
      kind: 'vrm',
      status: 'proxy',
      assetId: 'sakurada',
      source: 'builtin',
      basis: expect.stringContaining('左眉浅疤'),
    }));
  });

  it('keeps imported character and scene meshes distinct from built-in proxies', () => {
    const project = createSeedDramaProjects()[0];
    const raw = JSON.parse(JSON.stringify(project));
    raw.characters[0].modelAsset = {
      kind: 'mesh',
      status: 'ready',
      assetId: 'drama3d-character-1',
      label: '沈砚 · 真实 GLB 模型',
      basis: '按角色三视图生成并人工修模',
      source: 'local',
      format: 'glb',
      fileName: 'shen-yan.glb',
      size: 1024,
    };
    raw.scenes[0].modelAsset = {
      kind: 'mesh',
      status: 'ready',
      assetId: 'drama3d-scene-1',
      label: '末班车车厢 · 真实 GLB 模型',
      format: 'glb',
      fileName: 'bus-interior.glb',
      size: 2048,
    };

    const normalized = normalizeDramaProject(raw);
    expect(normalized?.characters[0].modelAsset).toMatchObject({
      kind: 'mesh',
      source: 'local',
      format: 'glb',
      fileName: 'shen-yan.glb',
    });
    expect(normalized?.scenes[0].modelAsset).toMatchObject({
      kind: 'mesh',
      status: 'ready',
      format: 'glb',
      fileName: 'bus-interior.glb',
    });
  });

  it('keeps 3D scene previs frames and composition as first-class shot references', () => {
    const project = createSeedDramaProjects()[0];
    const raw = JSON.parse(JSON.stringify(project));
    raw.episodes[0].shots[0].renderReferences = [{
      id: 'dr_test12345678',
      kind: 'still',
      file: 'C:\\data\\drama-3d\\renders\\frame.png',
      mimeType: 'image/png',
      width: 1080,
      height: 1920,
      createdAt: 123456,
      composition: {
        lightPreset: 'carriage-lantern',
        environmentPreset: 'night',
        spacePreset: 'carriage',
        stylePreset: 'anime',
        effectPreset: 'rain',
        outfitPresetId: 'old-jacket',
        props: [{ id: 'p1', kind: 'lantern', label: '煤油灯', x: 1, y: 0, z: 2, rotationY: 0, scale: 1 }],
      },
    }];
    raw.episodes[0].shots[0].sceneComposition = raw.episodes[0].shots[0].renderReferences[0].composition;
    const normalized = normalizeDramaProject(raw);
    const shot = normalized!.episodes[0].shots[0];
    expect(shot.renderReferences).toHaveLength(1);
    expect(shot.renderReferences?.[0]).toMatchObject({
      kind: 'still',
      width: 1080,
      height: 1920,
      composition: {
        lightPreset: 'carriage-lantern',
        spacePreset: 'carriage',
        stylePreset: 'anime',
        effectPreset: 'rain',
        outfitPresetId: 'old-jacket',
      },
    });
    expect(buildDramaShotPrompt(normalized!, shot)).toContain('3D 场景预演首帧');
  });

  it('keeps user custom model and texture references inside reusable scene props', () => {
    const project = createSeedDramaProjects()[0];
    const raw = JSON.parse(JSON.stringify(project));
    raw.episodes[0].shots[0].sceneComposition = {
      lightPreset: 'warm-interior',
      environmentPreset: 'studio',
      spacePreset: 'room',
      stylePreset: 'cinematic',
      effectPreset: 'dust',
      outfitPresetId: 'original',
      props: [{
        id: 'custom-prop-1',
        kind: 'custom-model',
        label: '自制办公桌',
        x: 0,
        y: 0,
        z: 0,
        rotationY: 0,
        scale: 1,
        assetId: 'drama3d-custom-1',
        assetName: 'my-desk.glb',
        textureAssetId: 'dramatex-custom-1',
        textureName: 'oak-albedo.png',
      }],
    };
    const normalized = normalizeDramaProject(raw);
    const prop = normalized?.episodes[0].shots[0].sceneComposition?.props[0];
    expect(prop).toMatchObject({
      kind: 'custom-model',
      assetId: 'drama3d-custom-1',
      textureAssetId: 'dramatex-custom-1',
    });
    expect(normalized?.episodes[0].shots[0].sceneComposition).toMatchObject({
      stylePreset: 'cinematic',
      effectPreset: 'dust',
    });
  });

  it('normalizes drag-driven character and prop keyframe animation tracks', () => {
    const project = createSeedDramaProjects()[0];
    const raw = JSON.parse(JSON.stringify(project));
    raw.episodes[0].shots[0].sceneComposition = {
      lightPreset: 'night-city',
      environmentPreset: 'night',
      spacePreset: 'alley',
      stylePreset: 'anime',
      effectPreset: 'rain',
      outfitPresetId: 'original',
      props: [],
      animation: {
        duration: 8,
        fps: 30,
        loop: true,
        tracks: [
          {
            targetKind: 'character',
            targetId: 'wuyin-char-shen',
            keyframes: [
              { id: 'kf-2', time: 6, x: 1.8, y: 0, z: -1, rotationY: 1.2, scale: 1, action: 'wave' },
              { id: 'kf-1', time: 0, x: -0.4, y: 0, z: 1.2, rotationY: 0, scale: 1, action: 'walk' },
            ],
          },
        ],
      },
    };
    const animation = normalizeDramaProject(raw)?.episodes[0].shots[0].sceneComposition?.animation;
    expect(animation?.duration).toBe(8);
    expect(animation?.tracks[0].keyframes.map((item) => item.id)).toEqual(['kf-1', 'kf-2']);
    expect(animation?.tracks[0].keyframes[1].action).toBe('wave');
  });

  it('keeps tabletop props attached to their parent surface and drops invalid parents', () => {
    const project = createSeedDramaProjects()[0];
    const raw = JSON.parse(JSON.stringify(project));
    raw.episodes[0].shots[0].sceneComposition = {
      lightPreset: 'warm-interior',
      environmentPreset: 'studio',
      spacePreset: 'room',
      stylePreset: 'cinematic',
      effectPreset: 'none',
      outfitPresetId: 'original',
      props: [
        { id: 'desk-1', kind: 'desk', label: '办公桌', x: 0, y: 0, z: 0, rotationY: 0, scale: 1 },
        { id: 'mug-1', kind: 'mug', label: '马克杯', x: 0.2, y: 0.84, z: 0, rotationY: 0, scale: 1, parentId: 'desk-1' },
        { id: 'book-1', kind: 'book-stack', label: '书堆', x: 0.1, y: 0.84, z: 0, rotationY: 0, scale: 1, parentId: 'missing' },
      ],
    };
    const props = normalizeDramaProject(raw)?.episodes[0].shots[0].sceneComposition?.props;
    expect(props?.find((prop) => prop.id === 'mug-1')?.parentId).toBe('desk-1');
    expect(props?.find((prop) => prop.id === 'book-1')?.parentId).toBeUndefined();
  });

  it('allows larger grid-built scenes instead of truncating at furniture-scale prop counts', () => {
    const project = createSeedDramaProjects()[0];
    const raw = JSON.parse(JSON.stringify(project));
    raw.episodes[0].shots[0].sceneComposition = {
      lightPreset: 'daylight',
      environmentPreset: 'sunset',
      spacePreset: 'none',
      stylePreset: 'cinematic',
      effectPreset: 'none',
      outfitPresetId: 'original',
      props: Array.from({ length: 60 }, (_, index) => ({
        id: `floor-${index}`,
        kind: 'floor-panel',
        label: '地面板',
        x: index % 10,
        y: 0,
        z: Math.floor(index / 10),
        rotationY: 0,
        scale: 1,
      })),
    };
    expect(normalizeDramaProject(raw)?.episodes[0].shots[0].sceneComposition?.props).toHaveLength(60);
  });

  it('builds a single-shot video handoff that uses the previs frame as firstFrame', () => {
    const project = createSeedDramaProjects()[0];
    const shot = JSON.parse(JSON.stringify(project.episodes[0].shots[0]));
    shot.renderReferences = [{
      id: 'dr_test12345678',
      kind: 'still',
      file: '/tmp/drama-render.png',
      mimeType: 'image/png',
      width: 1080,
      height: 1920,
      createdAt: 123456,
    }];
    const pack = JSON.parse(buildDramaShotPromptPack(project, shot, 'balanced'));
    expect(pack.format).toBe('yan-zhi-drama-shot-prompt-pack');
    expect(pack.targetShotId).toBe(shot.id);
    expect(pack.videoGeneration.preferredMode).toBe('image-to-video');
    expect(pack.videoGeneration.firstFrameFile).toBe('/tmp/drama-render.png');
    expect(pack.videoGeneration.rules.join(' ')).toContain('firstFrame');
    expect(pack.videoGeneration.rules.join(' ')).toContain('不得重做');
  });

  it('computes approved-shot progress instead of treating generated shots as complete', () => {
    const project = createSeedDramaProjects()[0];
    const total = project.episodes.flatMap((episode) => episode.shots).length;
    const approved = project.episodes.flatMap((episode) => episode.shots).filter((shot) => shot.status === 'approved').length;
    expect(dramaProjectProgress(project)).toBeCloseTo(approved / total);
  });

  it('clamps moved actors and composes character, stage, scene and camera anchors', () => {
    const project = createSeedDramaProjects()[0];
    const shot = project.episodes[0].shots[1];
    const moved = moveStageActor(shot.stage, 'wuyin-char-shen', 1.4, -0.2);
    expect(moved.actors[0]).toMatchObject({ x: 1, y: 0 });
    const prompt = buildDramaShotPrompt(project, shot);
    expect(prompt).toContain('沈砚');
    expect(prompt).toContain('深灰旧夹克');
    expect(prompt).toContain('导演站位');
    expect(prompt).toContain('末班车车厢');
    expect(prompt).toContain('平视');
  });

  it('plans a 3-minute episode with shot-based duration instead of a speed-up then slow-down hack', () => {
    const project = createSeedDramaProjects()[0];
    const episode = project.episodes[0];
    episode.targetDurationSec = 180;
    const plan = buildDramaEpisodeProductionPlan(project, episode, 'balanced');
    expect(plan.targetDurationSec).toBe(180);
    expect(plan.durationStrategy.speedHack).toBe(false);
    expect(plan.durationStrategy.maxSingleGenerationSec).toBe(8);
    expect(plan.durationStrategy.explanation).toContain('不能靠');
    expect(plan.recommendedShotCount).toBeGreaterThan(episode.shots.length);
  });

  it('routes low-motion dialogue shots to still image motion and reserves video calls for real movement', () => {
    const project = createSeedDramaProjects()[0];
    const dialogueShot = project.episodes[0].shots[1];
    const actionShot = {
      ...dialogueShot,
      action: '沈砚冲过走廊并撞开尽头的门。',
      stage: {
        ...dialogueShot.stage,
        camera: { ...dialogueShot.stage.camera, movement: '跟拍' },
      },
    };
    expect(decideDramaShotRenderMode(dialogueShot).mode).toBe('still-motion');
    expect(decideDramaShotRenderMode(actionShot).mode).toBe('image-to-video');
    const plan = buildDramaEpisodeProductionPlan(project, project.episodes[0], 'balanced');
    expect(plan.stillMotionShots).toBeGreaterThan(0);
    expect(plan.videoCalls).toBeLessThan(project.episodes[0].shots.length);
  });

  it('audits storyboard density, hook, stage data and long single generations', () => {
    const project = createSeedDramaProjects()[0];
    const episode = JSON.parse(JSON.stringify(project.episodes[0]));
    episode.hook = '';
    episode.shots[0].duration = 12;
    episode.shots[1].stage.actors = [];
    const audit = auditDramaEpisode(project, episode);
    expect(audit.score).toBeLessThan(100);
    expect(audit.issues.some((issue) => issue.id === 'missing-hook')).toBe(true);
    expect(audit.issues.some((issue) => issue.id === `long-shot-${episode.shots[0].id}`)).toBe(true);
    expect(audit.issues.some((issue) => issue.id === `missing-stage-${episode.shots[1].id}`)).toBe(true);
  });

  it('exports one episode prompt pack with model-call plan and honest post-process limits', () => {
    const project = createSeedDramaProjects()[0];
    const packText = buildDramaEpisodePromptPack(project, project.episodes[0], 'quality');
    const pack = JSON.parse(packText);
    expect(pack.format).toBe('yan-zhi-drama-prompt-pack');
    expect(pack.project.id).toBe(project.id);
    expect(pack.episode.id).toBe(project.episodes[0].id);
    expect(pack.assets.characters[0].modelAsset.assetId).toBe('');
    expect(pack.productionPlan.totalModelCalls).toBeGreaterThan(0);
    expect(pack.generationRules.join(' ')).toContain('2x2');
    expect(pack.productionPlan.postProcess.recoveryLimit).toContain('无法');
    const process = dramaPostProcessPlan(project, 'quality');
    expect(process.steps.map((step) => step.id)).toEqual(['denoise', 'scale', 'sharpen', 'interpolate', 'grain']);
  });

  it('keeps a hard quality floor: cost tiers cannot downgrade hero shots or final resolution', () => {
    const project = createSeedDramaProjects()[0];
    const plan = buildDramaEpisodeProductionPlan(project, project.episodes[0], 'fast');
    expect(plan.qualityGuard.minShortSide).toBe(1080);
    expect(plan.qualityGuard.allowQualityDowngrade).toBe(false);
    expect(plan.qualityGuard.budgetFallback).toBe('reduce-batch-scope');
    expect(plan.qualityGuard.protectedShotIds.length).toBeGreaterThan(0);
    expect(plan.qualityGuard.rules.join(' ')).toContain('不降低关键镜头质量');
    const heroStill = plan.decisions.find((decision) => decision.quality === 'hero' && decision.mode === 'still-motion');
    expect(heroStill?.imageCalls).toBe(1);
    expect(heroStill?.localOperations).toContain('高质量关键帧');
    expect(buildDramaEpisodePromptPack(project, project.episodes[0], 'fast')).toContain('禁止塞进 2x2 拼图');
  });
});
