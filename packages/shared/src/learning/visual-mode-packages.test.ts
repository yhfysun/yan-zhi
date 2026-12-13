import { describe, expect, it } from 'vitest';
import {
  CUSTOM_VISUAL_MODE_FORMAT,
  buildCustomVisualModePackage,
  createCustomVisualModeId,
  parseCustomVisualModePackage,
  type CustomVisualMode,
} from './visual-mode-packages.js';

describe('custom visual mode packages', () => {
  const mode: CustomVisualMode = {
    id: createCustomVisualModeId('物理实验', 1_800_000_000_000, () => 0.5),
    name: '我的物理实验',
    icon: 'Histogram' as const,
    description: '只保留电路、电磁场和透镜成像。',
    sceneIds: ['circuit', 'electromagnetic-field', 'optics'],
    activities: [
      { activityId: 'scene.circuit', kind: 'scene' as const, sceneId: 'circuit' },
      { activityId: 'scene.electromagnetic-field', kind: 'scene' as const, sceneId: 'electromagnetic-field' },
      { activityId: 'scene.optics', kind: 'scene' as const, sceneId: 'optics' },
    ],
    createdAt: 1_800_000_000_000,
    updatedAt: 1_800_000_001_000,
  };

  it('round-trips a validated mode package', () => {
    const parsed = parseCustomVisualModePackage(
      buildCustomVisualModePackage({ ...mode, sceneIds: [...mode.sceneIds] }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.mode.name).toBe('我的物理实验');
    expect(parsed.mode.sceneIds).toEqual(['circuit', 'electromagnetic-field', 'optics']);
    expect(parsed.mode.activities.map((activity) => activity.activityId))
      .toEqual(['scene.circuit', 'scene.electromagnetic-field', 'scene.optics']);
    expect(parsed.mode.icon).toBe('Histogram');
  });

  it('derives activities from legacy scene-only modes in stored order', () => {
    const parsed = parseCustomVisualModePackage({
      format: CUSTOM_VISUAL_MODE_FORMAT,
      formatVersion: 1,
      mode: { ...mode, sceneIds: ['optics', 'circuit'], activities: [] },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.mode.activities.map((activity) => activity.activityId))
      .toEqual(['scene.optics', 'scene.circuit']);
  });

  it('drops activities referencing unknown scenes but keeps the mode valid', () => {
    const parsed = parseCustomVisualModePackage({
      format: CUSTOM_VISUAL_MODE_FORMAT,
      formatVersion: 1,
      mode: {
        ...mode,
        sceneIds: ['circuit'],
        activities: [
          { activityId: 'scene.circuit', kind: 'scene', sceneId: 'circuit' },
          { activityId: 'scene.custom-script', kind: 'scene', sceneId: 'custom-script-scene' },
          { activityId: 'game.unknown.v1', kind: 'knowledge-game', gameRef: 'game.unknown.v1' },
          { activityId: 'weird', kind: 'macro' },
        ],
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.mode.activities.map((activity) => activity.activityId))
      .toEqual(['scene.circuit']);
  });

  it('keeps whitelisted knowledge-game activities in authored order', () => {
    const parsed = parseCustomVisualModePackage({
      format: CUSTOM_VISUAL_MODE_FORMAT,
      formatVersion: 1,
      mode: {
        ...mode,
        sceneIds: ['circuit'],
        activities: [
          { activityId: 'game.sorting-dispatch.v1', kind: 'knowledge-game', gameRef: 'game.sorting-dispatch.v1' },
          { activityId: 'scene.circuit', kind: 'scene', sceneId: 'circuit' },
        ],
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.mode.activities.map((activity) => activity.activityId))
      .toEqual(['game.sorting-dispatch.v1', 'scene.circuit']);
  });

  it('filters unknown scenes instead of registering executable content', () => {
    const parsed = parseCustomVisualModePackage({
      format: CUSTOM_VISUAL_MODE_FORMAT,
      formatVersion: 1,
      mode: {
        ...mode,
        sceneIds: ['circuit', 'custom-script-scene'],
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.mode.sceneIds).toEqual(['circuit']);
  });

  it('rejects packages with no valid scene or unsupported format version', () => {
    expect(parseCustomVisualModePackage({
      format: CUSTOM_VISUAL_MODE_FORMAT,
      formatVersion: 1,
      mode: { ...mode, sceneIds: ['unknown'] },
    })).toEqual({ ok: false, error: '至少选择一个有效场景' });
    expect(parseCustomVisualModePackage({
      format: CUSTOM_VISUAL_MODE_FORMAT,
      formatVersion: 2,
      mode,
    })).toEqual({ ok: false, error: '不支持的包版本：2' });
  });
});
