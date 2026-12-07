// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

function mode(overrides: Record<string, unknown> = {}) {
  const now = 1_800_000_000_000;
  return {
    id: 'user-visual-physics-lab-abc123',
    name: '物理实验',
    icon: 'Histogram',
    description: '电路、电磁场与透镜',
    sceneIds: ['circuit', 'electromagnetic-field', 'optics'],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('custom visual modes', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('persists a custom mode and exposes it as an independent top-level mode', async () => {
    const store = await import('./custom-visual-modes');
    store.upsertCustomVisualMode(mode() as never);

    expect(store.customVisualModeDefs.value).toEqual([
      expect.objectContaining({
        key: 'user-visual-physics-lab-abc123',
        label: '物理实验',
        icon: 'Histogram',
        route: '/custom-visual/user-visual-physics-lab-abc123',
      }),
    ]);
    expect(JSON.parse(localStorage.getItem(store.CUSTOM_VISUAL_MODES_KEY) || '[]'))
      .toHaveLength(1);
  });

  it('removes a mode and its top-level definition together', async () => {
    const store = await import('./custom-visual-modes');
    store.upsertCustomVisualMode(mode() as never);
    store.removeCustomVisualMode('user-visual-physics-lab-abc123');

    expect(store.customVisualModeDefs.value).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(store.CUSTOM_VISUAL_MODES_KEY) || '[]'))
      .toHaveLength(0);
  });
});
