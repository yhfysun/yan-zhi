// @vitest-environment jsdom
import { nextTick } from 'vue';
import { createApp, type App } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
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
  let router: Router;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/visual-mode-author', component: { template: '<div />' } },
      ],
    });
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host.remove();
  });

  function mountMode(props: Record<string, unknown> = {}): void {
    app = createApp(VisualLearningMode, props);
    app.use(router);
    app.mount(host);
  }

  it('shows a visual-mode overview before opening a scene', () => {
    mountMode();
    expect(host.querySelector('[data-visual-mode]')).toBeTruthy();
    expect(host.querySelector('[data-visual-mode]')?.textContent).toContain('视觉学习模式');
    expect(host.querySelectorAll('[data-visual-scene]')).toHaveLength(12);
  });

  it('renders a custom mode with only its authored scene composition', () => {
    mountMode({
      modeTitle: '我的物理实验',
      modeDescription: '电路与透镜',
      profileMode: true,
      sceneIds: ['circuit', 'optics'],
      showAuthoringEntry: false,
    });
    expect(host.querySelector('[data-visual-mode]')?.textContent).toContain('我的物理实验');
    expect(host.querySelectorAll('[data-visual-scene]')).toHaveLength(2);
    expect(host.querySelector('[data-visual-scene="circuit"]')).toBeTruthy();
    expect(host.querySelector('[data-visual-scene="optics"]')).toBeTruthy();
    expect(host.textContent).not.toContain('科目配置');
    expect(host.textContent).not.toContain('模式作者台');
  });

  it('renders authored activities in their authored order', () => {
    mountMode({
      modeTitle: '有序模式',
      profileMode: true,
      showAuthoringEntry: false,
      sceneIds: ['circuit', 'optics'],
      activities: [
        { activityId: 'scene.optics', kind: 'scene', sceneId: 'optics' },
        { activityId: 'scene.quadratic', kind: 'scene', sceneId: 'quadratic' },
        { activityId: 'scene.circuit', kind: 'scene', sceneId: 'circuit' },
      ],
    });
    expect([...host.querySelectorAll<HTMLElement>('[data-visual-scene]')]
      .map((item) => item.dataset.visualScene))
      .toEqual(['optics', 'quadratic', 'circuit']);
  });

  it('lists knowledge-game activities and opens the single-step game', async () => {
    mountMode({
      modeTitle: '游戏混合模式',
      profileMode: true,
      showAuthoringEntry: false,
      sceneIds: ['quadratic'],
      activities: [
        { activityId: 'scene.quadratic', kind: 'scene', sceneId: 'quadratic' },
        { activityId: 'game.sorting-dispatch.v1', kind: 'knowledge-game', gameRef: 'game.sorting-dispatch.v1' },
      ],
    });
    const gameEntry = host.querySelector<HTMLElement>('[data-visual-game="game.sorting-dispatch.v1"]');
    if (!gameEntry) throw new Error('Missing knowledge-game entry');
    expect(host.querySelector('[data-visual-scene="quadratic"]')).toBeTruthy();

    gameEntry.click();
    await nextTick();

    expect(host.querySelector('[data-knowledge-game="sorting-dispatch"]')).toBeTruthy();
    expect(host.querySelector('[data-visual-scene]')).toBeNull();

    const back = host.querySelector<HTMLElement>('[data-visual-back="overview"]');
    back?.click();
    await nextTick();
    expect(host.querySelector('[data-visual-game="game.sorting-dispatch.v1"]')).toBeTruthy();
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

  it('shows the audited GLB library with required model metrics and acceptance state', () => {
    mountMode();
    expect(host.querySelector('[data-visual-model-library]')).toBeTruthy();
    expect(host.querySelectorAll('[data-visual-model-card]')).toHaveLength(2);
    const maleCard = host.querySelector('[data-visual-model-card="anatomy-male-audited"]');
    expect(maleCard?.classList.contains('is-active')).toBe(true);
    expect(maleCard?.textContent).toContain('7.26 MB');
    expect(maleCard?.textContent).toContain('1,026,032');
    expect(maleCard?.textContent).toContain('128');
    expect(maleCard?.textContent).toContain('已通过验收');
    expect(host.querySelector('[data-visual-model-import]')).toBeTruthy();
  });

  it('switches the medical scene model and persists the approved selection', async () => {
    mountMode();
    const femaleCard = host.querySelector('[data-visual-model-card="anatomy-female-audited"]') as HTMLElement;
    buttonByText(femaleCard, '用于医学场景').click();
    await nextTick();

    expect(femaleCard.classList.contains('is-active')).toBe(true);
    expect(localStorage.getItem('yz.visual-learning.active-model.v1')).toBe('anatomy-female-audited');
    expect(host.querySelector('[data-visual-model-card="anatomy-male-audited"]')
      ?.classList.contains('is-active')).toBe(false);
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

  it('lets the learner hide individual scenes without changing the subject', async () => {
    mountMode();
    buttonByText(host, '科目配置').click();
    await nextTick();
    const circuit = [...host.querySelectorAll<HTMLInputElement>('.visual-scene-settings input')]
      .find((input) => input.closest('label')?.textContent?.includes('串并联电路'));
    if (!circuit) throw new Error('Missing circuit scene setting');
    circuit.checked = false;
    circuit.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();

    expect(host.querySelectorAll('[data-visual-scene]')).toHaveLength(11);
    expect(host.querySelector('[data-visual-scene="circuit"]')).toBeNull();
    expect(JSON.parse(localStorage.getItem('yz.visual-learning.scenes.v1') || '[]'))
      .not.toContain('circuit');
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
    const parallel = [...host.querySelectorAll<HTMLButtonElement>('.visual-segmented-control button')]
      .find((button) => button.textContent?.includes('并联'));
    parallel?.click();
    await nextTick();
    const summary = host.querySelector('[data-visual-summary]')?.textContent || '';
    expect(summary).toContain('R总 = 1.33 Ω');
    expect(summary).toContain('I总 = 9.00 A');
  });

  it('keeps the heating summary synchronized with thermal parameters', async () => {
    mountMode();
    (host.querySelector('[data-visual-scene="thermal-transfer"]') as HTMLButtonElement).click();
    await nextTick();
    const mass = host.querySelector('[data-visual-control="mass"]') as HTMLInputElement;
    mass.value = '2';
    mass.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    const summary = host.querySelector('[data-visual-summary]')?.textContent || '';
    expect(summary).toContain('Q = 300000 J');
    expect(summary).toContain('ΔT = 35.71 °C');
    expect(summary).toContain('当前时间内不沸腾');
  });

  it('updates the wave summary when the frequency changes', async () => {
    mountMode();
    (host.querySelector('[data-visual-scene="mechanical-wave"]') as HTMLButtonElement).click();
    await nextTick();
    const frequency = host.querySelector('[data-visual-control="frequency"]') as HTMLInputElement;
    frequency.value = '2';
    frequency.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    const summary = host.querySelector('[data-visual-summary]')?.textContent || '';
    expect(summary).toContain('v = 4.00 m/s');
    expect(summary).toContain('T = 0.50 s');
  });

  it('moves the magnetic null point outside the wires when one current reverses', async () => {
    mountMode();
    (host.querySelector('[data-visual-scene="magnetic-superposition"]') as HTMLButtonElement).click();
    await nextTick();
    const before = host.querySelector('[data-visual-summary]')?.textContent || '';
    expect(before).toContain('零场点 x = 0.80 m');

    const current2 = host.querySelector('[data-visual-control="current2"]') as HTMLInputElement;
    current2.value = '-3';
    current2.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    const after = host.querySelector('[data-visual-summary]')?.textContent || '';
    expect(after).toContain('零场点 x = -4.00 m');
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
    expect(host.querySelector('[data-visual-step-body]')?.textContent).toContain('顶点式');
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
