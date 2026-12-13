import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCENE = readFileSync(resolve(__dirname, 'DesignStudioScene.vue'), 'utf8');

function pbrMaterialBody(): string {
  const start = SCENE.indexOf('function pbrMaterial(');
  const end = SCENE.indexOf('\nfunction ', start + 10);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return SCENE.slice(start, end);
}

describe('DesignStudioScene PBR 材质', () => {
  it('does not bind the ARM texture to aoMap (BoxGeometry has no uv2 → black roof)', () => {
    const body = pbrMaterialBody();
    expect(body).toMatch(/material\.roughnessMap = arm/);
    expect(body).toMatch(/material\.metalnessMap = arm/);
    expect(body).not.toMatch(/material\.aoMap\s*=\s*arm/);
  });

  it('roof tile material keeps its real clay-tile textures', () => {
    const tile = SCENE.match(/tile:\s*pbrMaterial\(\{([\s\S]*?)\}\)/)?.[1];
    expect(tile).toBeTruthy();
    expect(tile).toContain('clay_roof_tiles_diff_2k.jpg');
    expect(tile).toContain('clay_roof_tiles_arm_2k.jpg');
    expect(tile).toContain('clay_roof_tiles_nor_gl_2k.jpg');
  });
});
