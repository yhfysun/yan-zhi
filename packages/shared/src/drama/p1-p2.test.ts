import { describe, expect, it } from 'vitest';
import {
  createDefaultDramaCanvas,
  normalizeDramaCreativeCanvas,
  topologicalDramaCanvasOrder,
} from './canvas';
import {
  describeDramaCameraSpec,
  dramaCameraLegacyFields,
  dramaCameraSnapshotFromSpec,
  dramaCameraSpecForShot,
  mergeDramaCameraSpecWithSnapshot,
  normalizeDramaCameraSpec,
} from './camera';
import { normalizeDramaImageDerivation } from './image-process';
import {
  buildDramaShotPrompt,
  createSeedDramaProjects,
  normalizeDramaProject,
} from './production';
import {
  DRAMA_SKILL_SCOPE_LABEL,
  normalizeDramaSkillBinding,
} from './skills';

describe('drama Skill binding', () => {
  it('deduplicates ids, trims whitespace, caps at 8 and falls back scope', () => {
    const binding = normalizeDramaSkillBinding({
      skillIds: [' s1 ', 's1', '', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9'],
      scope: 'invalid',
      updatedAt: 123,
    }, 'project');
    expect(binding).toEqual({
      skillIds: ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'],
      scope: 'project',
      updatedAt: 123,
    });
    expect(DRAMA_SKILL_SCOPE_LABEL).toEqual({ once: '本次', project: '本项目', session: '本会话' });
  });

  it('returns undefined for empty or malformed bindings', () => {
    expect(normalizeDramaSkillBinding(undefined)).toBeUndefined();
    expect(normalizeDramaSkillBinding({ skillIds: ['', '  '], scope: 'once' })).toBeUndefined();
  });
});

describe('drama structured camera spec', () => {
  it('normalizes legacy text fields and structured specs in both directions', () => {
    const fromLegacy = dramaCameraSpecForShot({
      shotSize: '近景',
      stage: { camera: { angle: '俯拍', movement: '缓慢推近', axis: '由左向右' } },
    });
    expect(fromLegacy.shotSize).toBe('close');
    expect(fromLegacy.angle).toBe('high');
    expect(fromLegacy.movement.type).toBe('push-in');
    expect(fromLegacy.axis).toBe('由左向右');

    const legacy = dramaCameraLegacyFields({
      shotSize: 'extreme-close',
      angle: 'low',
      movement: { type: 'orbit' },
      axis: '人物右侧',
    });
    expect(legacy).toEqual({
      shotSize: '特写',
      camera: { angle: '仰拍', movement: '环绕', axis: '人物右侧' },
    });
  });

  it('round-trips camera snapshots and exposes readable prompt description', () => {
    const spec = normalizeDramaCameraSpec({
      shotSize: 'close',
      angle: 'low',
      movement: { type: 'push-in' },
      azimuthDeg: 30,
      heightM: 2.1,
      distanceM: 5,
      fovDeg: 42,
      axis: '由左向右',
    });
    const snapshot = dramaCameraSnapshotFromSpec(spec);
    const merged = mergeDramaCameraSpecWithSnapshot(spec, snapshot);
    expect(merged.azimuthDeg).toBeCloseTo(30, 1);
    expect(merged.heightM).toBeCloseTo(2.1, 2);
    expect(merged.distanceM).toBeCloseTo(5, 2);
    expect(merged.fovDeg).toBeCloseTo(42, 2);
    const description = describeDramaCameraSpec(merged);
    expect(description).toContain('近景');
    expect(description).toContain('仰拍');
    expect(description).toContain('推');
    expect(description).toContain('FOV 42°');
    expect(description).toContain('轴线 由左向右');
  });

  it('feeds structured camera description into the existing shot prompt', () => {
    const project = createSeedDramaProjects()[0];
    const shot = project.episodes[0].shots[0];
    shot.cameraSpec = normalizeDramaCameraSpec({
      shotSize: 'extreme-close',
      angle: 'eye-level',
      movement: { type: 'static' },
      focalLengthMm: 85,
      axis: '产品位于画面中心',
    });
    const prompt = buildDramaShotPrompt(project, shot);
    expect(prompt).toContain('机位：特写，平视，定镜，85mm');
    expect(prompt).toContain('轴线 产品位于画面中心');
  });
});

describe('drama creative canvas model', () => {
  it('creates a default eight-node canvas with a valid executable order', () => {
    const canvas = createDefaultDramaCanvas('shot-1');
    expect(canvas.nodes).toHaveLength(8);
    expect(canvas.nodes.find((node) => node.id === 'review-1')?.config.shotId).toBe('shot-1');
    const order = topologicalDramaCanvasOrder(canvas).map((node) => node.id);
    expect(order.indexOf('input-1')).toBeLessThan(order.indexOf('script-1'));
    expect(order.indexOf('image-1')).toBeLessThan(order.indexOf('video-1'));
    expect(order.indexOf('video-1')).toBeLessThan(order.indexOf('review-1'));
    expect(order.indexOf('review-1')).toBeLessThan(order.indexOf('output-1'));
  });

  it('blocks cycles and drops dangling edges during normalization', () => {
    const canvas = createDefaultDramaCanvas();
    const cycle = {
      nodes: canvas.nodes.slice(0, 2),
      edges: [
        { id: 'e1', source: 'input-1', target: 'skill-1' },
        { id: 'e2', source: 'skill-1', target: 'input-1' },
      ],
    };
    expect(() => topologicalDramaCanvasOrder(cycle)).toThrow(/循环/);

    const normalized = normalizeDramaCreativeCanvas({
      nodes: canvas.nodes,
      edges: [
        ...canvas.edges,
        { id: 'bad-self', source: 'input-1', target: 'input-1' },
        { id: 'bad-missing', source: 'input-1', target: 'missing' },
      ],
      updatedAt: 99,
    });
    expect(normalized?.edges).toHaveLength(canvas.edges.length);
    expect(normalized?.updatedAt).toBe(99);
  });
});

describe('drama project P1/P2 normalization', () => {
  it('keeps skill binding, image derivation lineage and creative canvas across save/load', () => {
    const project = createSeedDramaProjects()[0];
    project.productionSkills = {
      skillIds: ['skill-film-1'],
      scope: 'project',
      updatedAt: 10,
    };
    project.imageDerivations = [{
      id: 'imgd-1',
      shotId: project.episodes[0].shots[0].id,
      sourceFile: 'C:/assets/shop.png',
      operation: 'remove-background',
      provider: 'local-model',
      modelKey: 'isnet',
      parameters: { modelId: 'isnet' },
      derivedFiles: [{
        id: 'imgd-1-foreground',
        role: 'foreground',
        label: '透明前景',
        file: 'C:/artifacts/foreground.png',
        mimeType: 'image/png',
      }],
      createdAt: 20,
    }];
    project.creativeCanvas = createDefaultDramaCanvas(project.episodes[0].shots[0].id);
    project.episodes[0].shots[0].skillBinding = {
      skillIds: ['skill-film-once'],
      scope: 'once',
      updatedAt: 30,
    };
    project.episodes[0].shots[0].cameraSpec = normalizeDramaCameraSpec({
      shotSize: 'wide',
      angle: 'high',
      movement: { type: 'crane' },
      distanceM: 12,
    });

    const normalized = normalizeDramaProject(JSON.parse(JSON.stringify(project)));
    expect(normalized?.productionSkills?.skillIds).toEqual(['skill-film-1']);
    expect(normalized?.imageDerivations?.[0]).toMatchObject({
      id: 'imgd-1',
      operation: 'remove-background',
      sourceFile: 'C:/assets/shop.png',
    });
    expect(normalized?.creativeCanvas?.nodes).toHaveLength(8);
    const shot = normalized?.episodes[0].shots[0];
    expect(shot?.skillBinding?.skillIds).toEqual(['skill-film-once']);
    expect(shot?.cameraSpec).toMatchObject({
      shotSize: 'wide',
      angle: 'high',
      movement: { type: 'crane' },
      distanceM: 12,
    });
  });

  it('rejects image derivations without derived files', () => {
    expect(normalizeDramaImageDerivation({
      id: 'bad',
      sourceFile: 'C:/assets/shop.png',
      operation: 'erase-region',
      derivedFiles: [],
    })).toBeUndefined();
  });
});
