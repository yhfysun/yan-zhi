import { describe, expect, it } from 'vitest';
import {
  DRAMA_ENVIRONMENTS,
  DRAMA_EFFECT_PRESET_OPTIONS,
  DRAMA_CHARACTER_ACTIONS,
  DRAMA_LIGHT_PRESET_OPTIONS,
  DRAMA_OUTFIT_PRESETS,
  DRAMA_SCENE_PROP_CATEGORIES,
  DRAMA_SCENE_PROPS,
  DRAMA_SCENE_TEMPLATES,
  DRAMA_SPACE_PRESET_OPTIONS,
  DRAMA_STYLE_PRESET_OPTIONS,
  environmentById,
  outfitById,
} from './dramaSceneLibrary';

describe('drama 3D scene library', () => {
  it('ships usable offline props and outfit presets', () => {
    expect(DRAMA_SCENE_PROPS.map((item) => item.kind)).toEqual(expect.arrayContaining([
      'crate',
      'lantern',
      'streetlight',
      'suitcase',
    ]));
    expect(DRAMA_OUTFIT_PRESETS.length).toBeGreaterThanOrEqual(4);
    expect(DRAMA_SCENE_PROP_CATEGORIES.map((item) => item.id)).toContain('transport');
    expect(DRAMA_SCENE_PROP_CATEGORIES.map((item) => item.id)).toContain('build');
    expect(DRAMA_SCENE_PROPS.map((item) => item.kind)).toEqual(expect.arrayContaining([
      'wall-panel',
      'floor-panel',
      'tree',
      'school-building',
      'neon-sign',
      'blackboard',
      'traffic-light',
      'tv-stand',
      'house',
      'pavilion',
      'hall',
      'west-building',
      'roof-gable',
      'grass-turf',
      'sakura-tree',
      'pine-tree',
      'potted-plant',
      'hedge',
      'cat',
      'dog',
      'bird',
      'floor-lamp',
      'desk-lamp',
      'string-lights',
      'rug',
      'wall-painting',
      'pond',
      'puddle',
      'water-panel',
      'hill',
      'mountain',
      'cliff',
      'forest-patch',
      'archway',
      'stone-bridge',
      'campfire',
      'snowman',
      'figure',
      'flower-vase',
    ]));
    expect(DRAMA_SCENE_PROP_CATEGORIES.map((item) => item.id)).toContain('animal');
    expect(DRAMA_LIGHT_PRESET_OPTIONS.map((item) => item.id)).toContain('snow-day');
    expect(DRAMA_EFFECT_PRESET_OPTIONS.map((item) => item.id)).toEqual(expect.arrayContaining(['storm', 'snow']));
    expect(DRAMA_SPACE_PRESET_OPTIONS.map((item) => item.id)).toContain('carriage');
    expect(DRAMA_STYLE_PRESET_OPTIONS.map((item) => item.id)).toContain('anime');
    expect(DRAMA_EFFECT_PRESET_OPTIONS.map((item) => item.id)).toContain('rain');
    expect(DRAMA_CHARACTER_ACTIONS.map((item) => item.id)).toEqual(expect.arrayContaining([
      'walk',
      'wave',
      'sit',
      'look-left',
    ]));
    expect(DRAMA_SCENE_TEMPLATES.map((item) => item.id)).toEqual(expect.arrayContaining([
      'living-room',
      'office-desk',
      'night-street',
      'anime-classroom',
      'chinese-garden',
      'winter-mountain',
      'open-world-block',
      'school-campus',
      'community-plaza',
    ]));
    const livingRoom = DRAMA_SCENE_TEMPLATES.find((item) => item.id === 'living-room');
    expect(livingRoom?.placements.find((item) => item.kind === 'mug')?.parentId).toBe('living-table');
    const animeClassroom = DRAMA_SCENE_TEMPLATES.find((item) => item.id === 'anime-classroom');
    expect(animeClassroom?.stylePreset).toBe('anime');
    expect(animeClassroom?.placements.some((item) => item.kind === 'blackboard')).toBe(true);
    const chineseGarden = DRAMA_SCENE_TEMPLATES.find((item) => item.id === 'chinese-garden');
    expect(chineseGarden?.placements.some((item) => item.kind === 'pavilion')).toBe(true);
    expect(chineseGarden?.placements.some((item) => item.kind === 'stone-bridge')).toBe(true);
    const winterMountain = DRAMA_SCENE_TEMPLATES.find((item) => item.id === 'winter-mountain');
    expect(winterMountain?.effectPreset).toBe('snow');
    expect(winterMountain?.placements.some((item) => item.kind === 'mountain')).toBe(true);
    expect(DRAMA_SCENE_PROPS.every((item) => item.license.includes('项目自有'))).toBe(true);
  });

  it('declares the external HDRI sources as CC0 and keeps a safe fallback', () => {
    expect(DRAMA_ENVIRONMENTS.every((item) => item.license === 'Poly Haven · CC0')).toBe(true);
    expect(DRAMA_ENVIRONMENTS.every((item) => item.url.startsWith('https://'))).toBe(true);
    expect(environmentById('missing' as never).id).toBe('night');
    expect(outfitById('missing').id).toBe('original');
  });
});
