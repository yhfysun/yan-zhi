// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { normalizeDramaCameraSpec, type DramaCameraSpec } from '@yan-zhi/shared';
import DramaCameraControl from './DramaCameraControl.vue';

let app: App | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
});

function mount(initial?: Partial<DramaCameraSpec>) {
  const onUpdate = vi.fn();
  app = createApp(DramaCameraControl, {
    modelValue: normalizeDramaCameraSpec(initial || {}),
    'onUpdate:modelValue': onUpdate,
  });
  app.mount(host!);
  return { onUpdate };
}

function lastSpec(onUpdate: ReturnType<typeof vi.fn>): DramaCameraSpec {
  const calls = onUpdate.mock.calls;
  return calls[calls.length - 1][0] as DramaCameraSpec;
}

describe('DramaCameraControl', () => {
  it('emits structured shot size, angle and movement with a synced 3D snapshot', async () => {
    const { onUpdate } = mount({
      shotSize: 'medium',
      angle: 'eye-level',
      movement: { type: 'static' },
      azimuthDeg: 30,
      distanceM: 5,
      heightM: 1.6,
      fovDeg: 42,
    });
    const selects = [...host!.querySelectorAll('select')] as HTMLSelectElement[];
    expect(selects).toHaveLength(3);

    selects[0].value = 'close';
    selects[0].dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect(lastSpec(onUpdate).shotSize).toBe('close');
    expect(lastSpec(onUpdate).previewSnapshot).toBeTruthy();
    expect(lastSpec(onUpdate).fovDeg).toBeGreaterThan(0);

    selects[1].value = 'low';
    selects[1].dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect(lastSpec(onUpdate).angle).toBe('low');

    selects[2].value = 'push-in';
    selects[2].dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect(lastSpec(onUpdate).movement.type).toBe('push-in');
  });

  it('emits camera distance/azimuth edits and resets to neutral defaults', async () => {
    const { onUpdate } = mount({
      shotSize: 'wide',
      angle: 'high',
      movement: { type: 'crane' },
      azimuthDeg: 30,
      heightM: 2.1,
      distanceM: 5,
      fovDeg: 42,
      axis: '旧轴线',
    });
    const numberInputs = [...host!.querySelectorAll('input[type="number"]')] as HTMLInputElement[];
    expect(numberInputs.length).toBe(4);
    numberInputs[0].value = '45';
    numberInputs[0].dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect(lastSpec(onUpdate).azimuthDeg).toBeCloseTo(45, 1);

    const reset = host!.querySelector('button[aria-label="重置镜头"]') as HTMLButtonElement;
    reset.click();
    await nextTick();
    const resetSpec = lastSpec(onUpdate);
    expect(resetSpec.shotSize).toBe('medium');
    expect(resetSpec.angle).toBe('eye-level');
    expect(resetSpec.movement.type).toBe('static');
    expect(resetSpec.distanceM).toBe(5);
  });
});
