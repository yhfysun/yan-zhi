import { beforeEach, describe, expect, it } from 'vitest';
import { setTitleBarOverlayOpen, titleBarOverlayOpen } from './useTitleBarOverlay';

describe('titleBarOverlayOpen', () => {
  beforeEach(() => {
    setTitleBarOverlayOpen('mode-switcher', false);
    setTitleBarOverlayOpen('topbar', false);
  });

  it('关闭模式菜单后恢复，不再给 BrowserView 留空白避让区', () => {
    setTitleBarOverlayOpen('mode-switcher', true);
    expect(titleBarOverlayOpen.value).toBe(true);
    setTitleBarOverlayOpen('mode-switcher', false);
    expect(titleBarOverlayOpen.value).toBe(false);
  });

  it('一个浮层关闭时不清掉另一个仍打开的浮层', () => {
    setTitleBarOverlayOpen('mode-switcher', true);
    setTitleBarOverlayOpen('topbar', true);
    setTitleBarOverlayOpen('mode-switcher', false);
    expect(titleBarOverlayOpen.value).toBe(true);
    setTitleBarOverlayOpen('topbar', false);
    expect(titleBarOverlayOpen.value).toBe(false);
  });
});
