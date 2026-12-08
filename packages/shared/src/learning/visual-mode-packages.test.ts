import { describe, expect, it } from 'vitest';
import {
  CUSTOM_VISUAL_MODE_FORMAT,
  buildCustomVisualModePackage,
  createCustomVisualModeId,
  createKnowledgeGameVisualModeActivity,
  createSceneVisualModeActivity,
  customVisualModeKnowledgeGameRefs,
  parseCustomVisualModePackage,
  visualModeActivityTitle,
  visualModeSceneIds,
  type VisualModeActivity,
} from './visual-mode-packages.js';

describe('custom visual mode packages', () => {
  const mode = {
    id: createCustomVisualModeId('物理实验', 1_800_000_000_000, () => 0.5),
    name: '我的物理实验',
    icon: 'Histogram' as const,
    description: '只保留电路、电磁场和透镜成像。',
    activities: [],
    sceneIds: ['circuit', 'electromagnetic-field', 'optics'] as const,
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
    expect(parsed.mode.icon).toBe('Histogram');
  });

  it('migrates a version 1 package and preserves the selected scene order', () => {
    const parsed = parseCustomVisualModePackage({
      format: CUSTOM_VISUAL_MODE_FORMAT,
      formatVersion: 1,
      exportedAt: '2026-12-07T00:00:00.000Z',
      mode: { ...mode, sceneIds: ['optics', 'circuit', 'electromagnetic-field'] },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.mode.activities).toEqual<VisualModeActivity[]>([
      { activityId: 'scene.optics', kind: 'scene', sceneId: 'optics' },
      { activityId: 'scene.circuit', kind: 'scene', sceneId: 'circuit' },
      { activityId: 'scene.electromagnetic-field', kind: 'scene', sceneId: 'electromagnetic-field' },
    ]);
    expect(parsed.mode.sceneIds).toEqual(['optics', 'circuit', 'electromagnetic-field']);
    expect(visualModeSceneIds(parsed.mode)).toEqual(['optics', 'circuit', 'electromagnetic-field']);
  });

  it('round-trips version 2 activities and rejects unknown game references', () => {
    const activities = [
      { activityId: 'scene.optics', kind: 'scene', sceneId: 'optics' },
      {
        activityId: 'game.sorting-dispatch.v1',
        kind: 'knowledge-game',
        gameRef: 'game.sorting-dispatch.v1',
      },
    ] as const;
    const parsed = parseCustomVisualModePackage({
      format: CUSTOM_VISUAL_MODE_FORMAT,
      formatVersion: 2,
      mode: { ...mode, sceneIds: [], activities },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.mode.activities).toEqual(activities);
    expect(visualModeSceneIds(parsed.mode)).toEqual(['optics']);

    const unknownGame = parseCustomVisualModePackage({
      format: CUSTOM_VISUAL_MODE_FORMAT,
      formatVersion: 2,
      mode: {
        ...mode,
        sceneIds: [],
        activities: [{
          activityId: 'game.unknown',
          kind: 'knowledge-game',
          gameRef: 'game.unknown',
        }],
      },
    });
    expect(unknownGame).toEqual({ ok: false, error: '至少一个有效活动' });
  });

  it('exposes stable activity factories and titles for the author workbench', () => {
    expect(createSceneVisualModeActivity('optics')).toEqual({
      activityId: 'scene.optics',
      kind: 'scene',
      sceneId: 'optics',
    });
    expect(createKnowledgeGameVisualModeActivity('game.rhythm-meter.v1')).toEqual({
      activityId: 'game.rhythm-meter.v1',
      kind: 'knowledge-game',
      gameRef: 'game.rhythm-meter.v1',
    });
    expect(customVisualModeKnowledgeGameRefs())
      .toEqual(['game.sorting-dispatch.v1', 'game.rhythm-meter.v1']);
    expect(visualModeActivityTitle(createSceneVisualModeActivity('circuit')))
      .toBe('串并联电路：电压、电流与电阻');
    expect(visualModeActivityTitle(createKnowledgeGameVisualModeActivity('game.rhythm-meter.v1')))
      .toBe('节拍修复台');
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
    })).toEqual({ ok: false, error: '至少一个有效活动' });
    expect(parseCustomVisualModePackage({
      format: CUSTOM_VISUAL_MODE_FORMAT,
      formatVersion: 3,
      mode,
    })).toEqual({ ok: false, error: '不支持的包版本：3' });
  });

  it('rejects executable fields instead of silently importing them', () => {
    for (const key of ['script', 'html', 'url', 'entry', 'renderer']) {
      const parsed = parseCustomVisualModePackage({
        format: CUSTOM_VISUAL_MODE_FORMAT,
        formatVersion: 2,
        mode: { ...mode, sceneIds: ['optics'], activities: [], [key]: 'eval' },
      });
      expect(parsed).toEqual({ ok: false, error: `模式包不允许 ${key} 字段` });
    }
  });
});
