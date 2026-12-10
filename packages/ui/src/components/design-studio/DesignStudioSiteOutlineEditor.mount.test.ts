// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DesignStudioSiteOutlineEditor from './DesignStudioSiteOutlineEditor.vue';
import { designSiteState, resetDesignSite } from './designStudioSiteStore';

let app: App | null = null;
let host: HTMLElement;

beforeEach(() => {
  resetDesignSite();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  app?.unmount();
  app = null;
  host.remove();
  document.body.innerHTML = '';
});

function mountEditor() {
  const before = vi.fn();
  const changed = vi.fn();
  app = createApp(DesignStudioSiteOutlineEditor, {
    onBeforeChange: before,
    onChanged: changed,
  });
  app.mount(host);
  return { before, changed };
}

describe('DesignStudioSiteOutlineEditor', () => {
  it('添加顶点会写入轮廓并广播变更', async () => {
    const events = mountEditor();
    const button = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((item) => item.textContent?.includes('加顶点'));
    expect(button).toBeDefined();

    button!.click();
    await nextTick();

    expect(designSiteState().outline).toHaveLength(5);
    expect(events.before).toHaveBeenCalledTimes(1);
    expect(events.changed).toHaveBeenCalledTimes(1);
  });

  it('恢复矩形会清除多边形轮廓', async () => {
    mountEditor();
    const add = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((item) => item.textContent?.includes('加顶点'))!;
    add.click();
    await nextTick();
    expect(designSiteState().outline).toBeDefined();

    const reset = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((item) => item.textContent?.includes('矩形'))!;
    reset.click();
    await nextTick();

    expect(designSiteState().outline).toBeUndefined();
  });
});
