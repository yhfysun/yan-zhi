// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_VISUAL_MODELS,
  formatLoadTime,
  formatModelBytes,
  measureGltfScene,
  qualityStatusLabel,
  visualModelQualityChecks,
} from './visualModelLibrary';

describe('visual model library', () => {
  it('ships two approved anatomy GLBs with complete audit metadata', () => {
    expect(BUILTIN_VISUAL_MODELS).toHaveLength(2);
    for (const model of BUILTIN_VISUAL_MODELS) {
      expect(model.origin).toBe('builtin');
      expect(model.qualityStatus).toBe('approved');
      expect(model.sourceUrl).toMatch(/^visual-learning\/models\/anatomy-(male|female)\.glb$/);
      expect(model.metrics.fileBytes).toBeGreaterThan(7_000_000);
      expect(model.metrics.triangleCount).toBeGreaterThan(1_000_000);
      expect(model.metrics.meshCount).toBeGreaterThan(120);
      expect(model.license).toBe('CC BY 4.0');
      expect(model.attribution).toContain('BodyParts3D');
    }
  });

  it('measures triangles, meshes, textures and load time from a loaded GLB scene', () => {
    const scene = new THREE.Group();
    const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const first = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({ map: texture }),
    );
    const second = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
    scene.add(first, second);

    const metrics = measureGltfScene(scene, 2048, 37);
    expect(metrics).toEqual({
      fileBytes: 2048,
      triangleCount: 14,
      meshCount: 2,
      textureCount: 1,
      loadTimeMs: 37,
    });
  });

  it('renders the required teaching usability checks and Chinese status labels', () => {
    const model = BUILTIN_VISUAL_MODELS[0];
    const checks = visualModelQualityChecks(model);
    expect(checks.map((check) => check.key)).toEqual(['parse', 'scale', 'structure', 'source']);
    expect(checks.every((check) => check.ok)).toBe(true);
    expect(qualityStatusLabel('approved')).toBe('已通过验收');
    expect(qualityStatusLabel('pending')).toBe('待验收');
    expect(qualityStatusLabel('rejected')).toBe('需修复');
  });

  it('formats model file sizes and load times for the acceptance card', () => {
    expect(formatModelBytes(7_614_076)).toBe('7.26 MB');
    expect(formatModelBytes(1024)).toBe('1.0 KB');
    expect(formatLoadTime(86)).toBe('86 ms');
    expect(formatLoadTime(null)).toBe('按需测量');
  });
});
