// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { installOverlayScrollbar } from './overlayScrollbar';

function makeScroller(): HTMLElement {
  const el = document.createElement('div');
  el.style.overflowY = 'auto';
  Object.defineProperty(el, 'scrollHeight', { value: 600, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: 200, configurable: true });
  el.appendChild(document.createElement('span'));
  document.body.appendChild(el);
  return el;
}

const tick = () => new Promise((r) => setTimeout(r, 30));

describe('overlayScrollbar · 只亮当前滚动容器的 hover 滚动条', () => {
  let uninstall: (() => void) | null = null;
  afterEach(() => {
    uninstall?.();
    uninstall = null;
    document.body.innerHTML = '';
  });

  it('悬停内层滚动容器才加 hover 类，移出后移除；祖先容器不跟着亮', async () => {
    const outer = makeScroller();
    const inner = makeScroller();
    outer.appendChild(inner);
    uninstall = installOverlayScrollbar();

    inner.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
    await tick();
    expect(inner.classList.contains('yz-scroll-hover')).toBe(true);
    expect(outer.classList.contains('yz-scroll-hover')).toBe(false);

    document.body.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
    await tick();
    expect(inner.classList.contains('yz-scroll-hover')).toBe(false);
  });

  it('滚动时给目标容器短暂加 active 类，结束后移除', async () => {
    const el = makeScroller();
    uninstall = installOverlayScrollbar();
    el.dispatchEvent(new Event('scroll', { bubbles: true }));
    expect(el.classList.contains('yz-scroll-active')).toBe(true);
    await new Promise((r) => setTimeout(r, 980));
    expect(el.classList.contains('yz-scroll-active')).toBe(false);
  });
});
