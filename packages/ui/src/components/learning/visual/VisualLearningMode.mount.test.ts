// @vitest-environment jsdom
import { nextTick } from 'vue';
import { createApp, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import VisualLearningMode from './VisualLearningMode.vue';

function buttonByText(host: HTMLElement, text: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find((item) => item.textContent?.includes(text));
  if (!button) throw new Error(`Missing button: ${text}`);
  return button;
}

describe('VisualLearningMode', () => {
  let app: App | null = null;
  let host: HTMLElement;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host.remove();
  });

  function mountMode(props: Record<string, unknown> = {}): void {
    app = createApp(VisualLearningMode, props);
    app.mount(host);
  }

  it('shows a visual-mode overview before opening a scene', () => {
    mountMode();
    expect(host.querySelector('[data-visual-mode]')).toBeTruthy();
    expect(host.querySelector('[data-visual-mode]')?.textContent).toContain('视觉学习模式');
    expect(host.querySelectorAll('[data-visual-scene]')).toHaveLength(9);
  });

  it('filters visual scenes by subject without leaving the mode overview', async () => {
    mountMode();
    const medicine = [...host.querySelectorAll<HTMLButtonElement>('.visual-subject-filter button')]
      .find((button) => button.textContent?.includes('医学'));
    medicine?.click();
    await nextTick();
    expect(host.querySelectorAll('[data-visual-scene]')).toHaveLength(1);
    expect(host.querySelector('[data-visual-scene="medical-anatomy"]')).toBeTruthy();
  });

  it('remembers which subjects are enabled for this top-level mode', async () => {
    mountMode();
    buttonByText(host, '科目配置').click();
    await nextTick();
    const physics = [...host.querySelectorAll<HTMLInputElement>('.visual-subject-settings input')]
      .find((input) => input.closest('label')?.textContent?.includes('物理'));
    if (!physics) throw new Error('Missing physics subject setting');
    physics.checked = false;
    physics.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();

    expect(host.querySelectorAll('[data-visual-scene]')).toHaveLength(5);
    expect([...host.querySelectorAll('.visual-subject-filter button')]
      .some((button) => button.textContent?.includes('物理'))).toBe(false);
    expect(localStorage.getItem('yz.visual-learning.subjects.v1')).toBe('["数学","医学"]');
  });

  it('reverses the electromagnetic-field direction when current changes sign', async () => {
    mountMode();
    (host.querySelector('[data-visual-scene="electromagnetic-field"]') as HTMLButtonElement).click();
    await nextTick();
    const current = host.querySelector('[data-visual-control="current"]') as HTMLInputElement;
    current.value = '-2';
    current.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(host.querySelector('[data-visual-summary]')?.textContent).toContain('向屏幕外');
  });

  it('switches circuit modes and keeps the computed summary synchronized', async () => {
    mountMode();
    (host.querySelector('[data-visual-scene="circuit"]') as HTMLButtonElement).click();
    await nextTick();
    buttonByText(host, '并联').click();
    await nextTick();
    const summary = host.querySelector('[data-visual-summary]')?.textContent || '';
    expect(summary).toContain('R总 = 1.33 Ω');
    expect(summary).toContain('I总 = 9.00 A');
  });

  it('enters a clean presentation mode without leaving the current scene', async () => {
    mountMode();
    (host.querySelector('[data-visual-scene="quadratic"]') as HTMLButtonElement).click();
    await nextTick();
    buttonByText(host, '演示').click();
    await nextTick();

    const root = host.querySelector('[data-visual-mode]') as HTMLElement;
    expect(root.classList.contains('is-presentation')).toBe(true);
    expect(host.querySelector('[data-visual-stage="quadratic"]')).toBeTruthy();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(root.classList.contains('is-presentation')).toBe(false);
    expect(host.querySelector('[data-visual-stage="quadratic"]')).toBeTruthy();
  });

  it('opens one scene and keeps one learning step on screen', async () => {
    mountMode();
    (host.querySelector('[data-visual-scene="quadratic"]') as HTMLButtonElement).click();
    await nextTick();

    expect(host.querySelector('[data-visual-overview]')).toBeNull();
    expect(host.querySelector('[data-visual-stage="quadratic"]')).toBeTruthy();
    expect(host.querySelector('[data-visual-step-title]')?.textContent).toContain('先看图像怎么移动');

    buttonByText(host, '下一步').click();
    await nextTick();
    expect(host.querySelector('[data-visual-step-title]')?.textContent).toContain('把参数与结构对应起来');
  });

  it('keeps the graph summary synchronized with parameter sliders', async () => {
    mountMode();
    (host.querySelector('[data-visual-scene="quadratic"]') as HTMLButtonElement).click();
    await nextTick();

    const h = host.querySelector('[data-visual-control="h"]') as HTMLInputElement;
    const k = host.querySelector('[data-visual-control="k"]') as HTMLInputElement;
    h.value = '-1';
    h.dispatchEvent(new Event('input', { bubbles: true }));
    k.value = '4';
    k.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    const summary = host.querySelector('[data-visual-summary]')?.textContent || '';
    expect(summary).toContain('顶点：(-1, 4)');
    expect(summary).toContain('对称轴：x = -1');
  });

  it('returns to the overview from the visual-mode header', async () => {
    mountMode();
    (host.querySelector('[data-visual-scene="quadratic"]') as HTMLButtonElement).click();
    await nextTick();
    (host.querySelector('[data-visual-back="overview"]') as HTMLButtonElement).click();
    await nextTick();
    expect(host.querySelector('[data-visual-overview]')).toBeTruthy();
  });

  it('can render as an embedded top-level workbench without an exit-mode action', () => {
    mountMode({ embedded: true });
    expect(host.querySelector('[data-visual-mode]')?.classList.contains('is-embedded')).toBe(true);
    expect(host.querySelector('[data-visual-close]')).toBeNull();
  });
});
