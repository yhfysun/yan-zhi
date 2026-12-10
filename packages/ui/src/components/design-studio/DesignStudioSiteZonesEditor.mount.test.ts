// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DesignStudioSiteZonesEditor from './DesignStudioSiteZonesEditor.vue';
import {
  designSiteState,
  resetDesignSite,
  setBuildingFootprint,
  updateDesignSite,
} from './designStudioSiteStore';

let app: App | null = null;
let host: HTMLElement;

beforeEach(() => {
  resetDesignSite();
  updateDesignSite({ plotWidthMm: 20000, plotDepthMm: 19000 });
  setBuildingFootprint(12000, 7000, 2);
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  app?.unmount();
  app = null;
  host.remove();
  document.body.innerHTML = '';
  resetDesignSite();
});

function mountEditor() {
  const before = vi.fn();
  const changed = vi.fn();
  app = createApp(DesignStudioSiteZonesEditor, {
    onBeforeChange: before,
    onChanged: changed,
  });
  app.mount(host);
  return { before, changed };
}

describe('DesignStudioSiteZonesEditor', () => {
  it('方向键移动分区并写入覆盖项', async () => {
    const events = mountEditor();
    await nextTick();
    const parking = host.querySelector<SVGGElement>('[data-zone-id="zone-parking"]');
    expect(parking).not.toBeNull();

    parking!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await nextTick();

    expect(designSiteState().zoneRects?.['zone-parking']).toBeDefined();
    expect(events.before).toHaveBeenCalledTimes(1);
    expect(events.changed).toHaveBeenCalledTimes(1);
  });

  it('恢复自动会清空所有分区覆盖项', async () => {
    mountEditor();
    await nextTick();
    const parking = host.querySelector<SVGGElement>('[data-zone-id="zone-parking"]')!;
    parking.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await nextTick();
    expect(designSiteState().zoneRects?.['zone-parking']).toBeDefined();

    const reset = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('恢复自动'))!;
    reset.click();
    await nextTick();

    expect(designSiteState().zoneRects).toBeUndefined();
  });
});
