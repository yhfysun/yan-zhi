import { describe, expect, it } from 'vitest';
import {
  CUSTOM_VISUAL_MODE_FORMAT,
  buildCustomVisualModePackage,
  createCustomVisualModeId,
  parseCustomVisualModePackage,
} from './visual-mode-packages.js';

describe('custom visual mode packages', () => {
  const mode = {
    id: createCustomVisualModeId('物理实验', 1_800_000_000_000, () => 0.5),
    name: '我的物理实验',
    icon: 'Histogram' as const,
    description: '只保留电路、电磁场和透镜成像。',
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
