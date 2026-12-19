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

function materialBlock(name: string): string {
  return SCENE.match(new RegExp(`${name}:\\s*(?:pbrMaterial|new THREE\\.MeshStandardMaterial)\\(\\{([\\s\\S]*?)\\}`))?.[1] || '';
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

  it('核心木作、地毯、楼板与金属使用真实 PBR 纹理，不再只靠纯色', () => {
    expect(materialBlock('oak')).toContain('rectangular_parquet_diff_1k.jpg');
    expect(materialBlock('oakDark')).toContain('wood_floor_nor_gl_1k.jpg');
    expect(materialBlock('rug')).toContain('poly_wool_herringbone_diff_1k.jpg');
    expect(materialBlock('slab')).toContain('brushed_concrete_04_arm_1k.jpg');
    expect(materialBlock('dark')).toContain('metal_plate_02_nor_gl_1k.jpg');
  });

  it('建筑与场地大面全量 PBR：墙、地、屋面、瓦、瓷砖、水泥、草地、泥土都有实拍映射', () => {
    expect(materialBlock('wall')).toContain('beige_wall_001_diff_1k.jpg');
    expect(materialBlock('cement')).toContain('concrete_wall_001_diff_2k.jpg');
    expect(materialBlock('entryDoorRed')).toContain('metal_plate_02_diff_1k.jpg');
    expect(materialBlock('clayPlaster')).toContain('clay_plaster_diff_1k.jpg');
    expect(materialBlock('roof')).toContain('grey_roof_01_diff_1k.jpg');
    expect(materialBlock('greyTile')).toContain('grey_roof_tiles_02_diff_1k.jpg');
    expect(materialBlock('ceramicRoof')).toContain('ceramic_roof_01_diff_1k.jpg');
    expect(materialBlock('tile')).toContain('clay_roof_tiles_diff_2k.jpg');
    expect(materialBlock('whiteTile')).toContain('long_white_tiles_diff_2k.jpg');
    expect(materialBlock('concrete')).toContain('anti_slip_concrete_diff_1k.jpg');
    expect(materialBlock('concreteTile')).toContain('concrete_tiles_02_diff_1k.jpg');
    expect(materialBlock('meadow')).toContain('grass_ground_diff_1k.jpg');
    expect(materialBlock('grassPath')).toContain('grass_path_2_diff_1k.jpg');
    expect(materialBlock('soil')).toContain('farm_soil_diff_1k.jpg');
    expect(materialBlock('soilDark')).toContain('brown_mud_02_diff_1k.jpg');
    expect(materialBlock('mud')).toContain('brown_mud_diff_1k.jpg');
    expect(SCENE).not.toContain('sage: new THREE.MeshStandardMaterial');
    expect(SCENE).not.toContain('concrete: new THREE.MeshStandardMaterial');
    expect(SCENE).not.toContain('roof: new THREE.MeshStandardMaterial');
  });

  it('场地分区把菜园接泥土、前院接铺装、农具区接水泥，并把草地土路用于树池', () => {
    const site = SCENE.slice(SCENE.indexOf('function buildSite('), SCENE.indexOf('\nfunction addWindow('));
    expect(site).toContain("zone.kind === 'rearGarden'");
    expect(site).toContain('? materials.mud');
    expect(site).toContain('materials.antiSlipConcrete');
    expect(site).toContain('materials.concreteTile');
    expect(site).toContain('materials.meadow');
    expect(site).toContain('materials.grassPath');
    expect(site).toContain('materials.soilDark');
    expect(site).toContain('materials.foliage');
  });
});
