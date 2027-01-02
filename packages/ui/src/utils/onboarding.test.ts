// @vitest-environment jsdom
// onboarding 状态工具 + OnboardingGuide 契约测试（批次 6，2027-01-02）
import { createApp, nextTick, h, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ONBOARDING_STEPS, isOnboardingDone, doneOnboarding, resetOnboarding } from './onboarding';
import OnboardingGuide from '../components/common/OnboardingGuide.vue';

describe('onboarding 工具', () => {
  beforeEach(() => localStorage.clear());

  it('默认未完成 → 完成后 isOnboardingDone=true', () => {
    expect(isOnboardingDone()).toBe(false);
    doneOnboarding();
    expect(isOnboardingDone()).toBe(true);
  });

  it('resetOnboarding 清标记（设置→帮助→重看引导）', () => {
    doneOnboarding();
    resetOnboarding();
    expect(isOnboardingDone()).toBe(false);
  });

  it('固定 3 步：选模型 / 发任务 / 建智能体（标题稳定防漂移）', () => {
    expect(ONBOARDING_STEPS.length).toBe(3);
    expect(ONBOARDING_STEPS.map((s) => s.title)).toEqual(['接入一个模型', '发第一个任务', '建第一个智能体']);
  });
});

describe('OnboardingGuide 组件', () => {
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
    document.querySelectorAll('.yz-onb-overlay').forEach((el) => el.remove());
  });

  it('渲染 3 步；「跳过」与「开始使用」都写完成标记并 emit done', async () => {
    let doneEmitted = 0;
    app = createApp({ render: () => h(OnboardingGuide, { onDone: () => doneEmitted++ }) });
    app.mount(host);
    await nextTick();
    const steps = document.querySelectorAll('.onb-step');
    expect(steps.length).toBe(3);
    // 跳过路径
    const skipBtn = [...document.querySelectorAll('.onb-btn')].find((b) => b.textContent!.trim() === '跳过') as HTMLElement;
    skipBtn.click();
    await nextTick();
    expect(isOnboardingDone()).toBe(true);
    expect(doneEmitted).toBe(1);
    expect(document.querySelector('.yz-onb-overlay')).toBeNull();
  });

  it('两次「下一步」后出现「开始使用」，点击完成', async () => {
    let doneEmitted = 0;
    app = createApp({ render: () => h(OnboardingGuide, { onDone: () => doneEmitted++ }) });
    app.mount(host);
    await nextTick();
    const clickBtn = (label: string) => {
      const b = [...document.querySelectorAll('.onb-btn')].find((x) => x.textContent!.trim() === label) as HTMLElement;
      b.click();
      return nextTick();
    };
    await clickBtn('下一步');
    await clickBtn('下一步');
    expect([...document.querySelectorAll('.onb-btn')].some((b) => b.textContent!.trim() === '开始使用')).toBe(true);
    await clickBtn('开始使用');
    await nextTick();
    expect(isOnboardingDone()).toBe(true);
    expect(doneEmitted).toBe(1);
  });
});
