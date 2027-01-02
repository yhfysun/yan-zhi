/**
 * overlayScrollbar.ts — 应用级覆盖式滚动条交互（2027-01-02）
 *
 * 只给「鼠标当前所在的最内层可滚动容器」加 hover 类，避免祖先容器滚动条一起亮；
 * 正在滚动时短暂显示 thumb，停止 900ms 后淡出；移动端外壳保持无滚动条。
 * 样式见 App.vue 全局 `::-webkit-scrollbar-thumb`（透明常驻 → 类切换显示）。
 */
const HOVER_CLASS = 'yz-scroll-hover';
const ACTIVE_CLASS = 'yz-scroll-active';
const ACTIVE_LINGER_MS = 900;

function isScrollable(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.closest('.platform-mobile')) return false;
  const canY = el.scrollHeight > el.clientHeight + 1;
  const canX = el.scrollWidth > el.clientWidth + 1;
  if (!canY && !canX) return false;
  const cs = getComputedStyle(el);
  const allows = (v: string) => v === 'auto' || v === 'scroll' || v === 'overlay';
  return (canY && allows(cs.overflowY)) || (canX && allows(cs.overflowX));
}

function nearestScrollable(target: EventTarget | null): HTMLElement | null {
  let el: Element | null = target instanceof Element ? target : null;
  while (el && el !== document.body && el !== document.documentElement) {
    if (isScrollable(el)) return el;
    el = el.parentElement;
  }
  return null;
}

export function installOverlayScrollbar(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  let hovered: HTMLElement | null = null;
  let pendingTarget: EventTarget | null = null;
  let frame = 0;
  const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

  const clearHover = () => {
    if (hovered) hovered.classList.remove(HOVER_CLASS);
    hovered = null;
  };
  const applyHover = () => {
    frame = 0;
    const next = nearestScrollable(pendingTarget);
    if (next === hovered) return;
    clearHover();
    if (next) {
      hovered = next;
      next.classList.add(HOVER_CLASS);
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    pendingTarget = e.target;
    if (!frame) frame = requestAnimationFrame(applyHover);
  };
  const onScroll = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLElement) || !isScrollable(el)) return;
    el.classList.add(ACTIVE_CLASS);
    const old = timers.get(el);
    if (old) clearTimeout(old);
    timers.set(el, setTimeout(() => {
      el.classList.remove(ACTIVE_CLASS);
      timers.delete(el);
    }, ACTIVE_LINGER_MS));
  };
  const onPointerLeave = () => clearHover();

  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('scroll', onScroll, true);
  document.documentElement.addEventListener('pointerleave', onPointerLeave);
  window.addEventListener('blur', clearHover);

  return () => {
    if (frame) cancelAnimationFrame(frame);
    clearHover();
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('scroll', onScroll, true);
    document.documentElement.removeEventListener('pointerleave', onPointerLeave);
    window.removeEventListener('blur', clearHover);
  };
}
