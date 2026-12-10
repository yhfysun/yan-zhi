// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DesignStudioSitePanel from './DesignStudioSitePanel.vue';
import {
  allFloorIds,
  floorModel,
  resetFloors,
} from './designStudioFloors';

let app: App | null = null;
let host: HTMLElement;

beforeEach(() => {
  resetFloors();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  app?.unmount();
  app = null;
  host.remove();
  document.body.innerHTML = '';
});

function mountPanel(): { before: ReturnType<typeof vi.fn>; changed: ReturnType<typeof vi.fn> } {
  const before = vi.fn();
  const changed = vi.fn();
  app = createApp(DesignStudioSitePanel, {
    onBeforeFloorChange: before,
    onFloorsChanged: changed,
  });
  app.mount(host);
  return { before, changed };
}

describe('DesignStudioSitePanel 动态楼层管理', () => {
  it('新增四层：先记录变更前状态，再通知工作台同步和保存', async () => {
    const events = mountPanel();
    const add = host.querySelector<HTMLButtonElement>('[data-testid="add-floor"]');
    expect(add).not.toBeNull();

    add!.click();
    await nextTick();

    expect(allFloorIds()).toEqual(['floor1', 'floor2', 'floor3', 'floor4']);
    expect(events.before).toHaveBeenCalledTimes(1);
    expect(events.changed).toHaveBeenCalledWith(expect.objectContaining({
      action: 'add',
      floorId: 'floor4',
      ok: true,
    }));
  });

  it('修改层高与删除楼层都通过注册表并回传结果', async () => {
    const events = mountPanel();
    const height = host.querySelector<HTMLInputElement>('[data-testid="floor-height-floor2"]');
    expect(height).not.toBeNull();
    height!.value = '2750';
    height!.dispatchEvent(new Event('change'));
    await nextTick();

    expect(floorModel('floor2')?.heightMm).toBe(2750);
    expect(events.changed).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update',
      floorId: 'floor2',
      ok: true,
    }));

    const kind = host.querySelector<HTMLSelectElement>('[data-testid="floor-kind-floor3"]');
    expect(kind).not.toBeNull();
    kind!.value = 'roof';
    kind!.dispatchEvent(new Event('change'));
    await nextTick();

    expect(floorModel('floor3')?.kind).toBe('roof');

    const remove = host.querySelector<HTMLButtonElement>('[data-testid="remove-floor-floor3"]');
    expect(remove).not.toBeNull();
    remove!.click();
    await nextTick();

    expect(allFloorIds()).toEqual(['floor1', 'floor2']);
    expect(events.changed).toHaveBeenCalledWith(expect.objectContaining({
      action: 'remove',
      floorId: 'floor3',
      ok: true,
    }));
  });

  it('非法层高显示失败原因且不广播成功变更', async () => {
    const events = mountPanel();
    const height = host.querySelector<HTMLInputElement>('[data-testid="floor-height-floor2"]')!;
    height.value = '0';
    height.dispatchEvent(new Event('change'));
    await nextTick();

    expect(host.textContent).toContain('层高必须是大于 0 的数字');
    expect(events.changed).not.toHaveBeenCalled();
    expect(floorModel('floor2')?.heightMm).toBe(3000);
  });
});
