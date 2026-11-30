import { describe, expect, it } from 'vitest';
import {
  auditDramaEpisode,
  buildDramaEpisodePromptPack,
  buildDramaEpisodeProductionPlan,
  buildDramaShotPrompt,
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
