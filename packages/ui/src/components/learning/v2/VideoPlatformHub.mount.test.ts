// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import VideoPlatformHub from './VideoPlatformHub.vue';

const apps: { unmount: () => void; container: HTMLElement }[] = [];

function setNativeValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function mountHub() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const opened = ref<unknown[]>([]);
  const app = createApp({
    render: () => h(VideoPlatformHub, {
      onOpenVideo: (video: unknown) => { opened.value.push(video); },
    }),
  });
  app.mount(container);
  apps.push({ unmount: () => app.unmount(), container });
  return { container, opened };
}

afterEach(() => {
  while (apps.length) {
    const { unmount, container } = apps.pop()!;
    unmount();
    container.remove();
  }
  localStorage.clear();
});

describe('VideoPlatformHub 视频馆', () => {
  it('渲染内置平台宫格，能力徽标如实', () => {
    const { container } = mountHub();
    const cards = container.querySelectorAll('[data-platform-card]');
    expect(cards.length).toBeGreaterThanOrEqual(10);
    const bili = container.querySelector('[data-open="bilibili"]');
    expect(bili).toBeTruthy();
    const biliCard = bili?.closest('[data-platform-card]');
    expect(biliCard?.textContent).toContain('时间点笔记可用');
    const iqiyi = container.querySelector('[data-open="iqiyi"]')?.closest('[data-platform-card]');
    expect(iqiyi?.textContent).toContain('手动记时间');
  });

  it('添加平台：合法入库持久化，非法网址给提示', async () => {
    const { container } = mountHub();
    (container.querySelector('.vhub-add') as HTMLButtonElement).click();
    await nextTick();
    const form = container.querySelector('[data-hub-form]')!;
    const inputs = form.querySelectorAll('input');
    setNativeValue(inputs[0], '得到');
    setNativeValue(inputs[1], 'https://www.dedao.cn');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await nextTick();
    const saved = JSON.parse(localStorage.getItem('yz.learning.v2.video-platforms.v1') || '[]');
    expect(saved[0]?.name).toBe('得到');
    expect(container.textContent).toContain('得到');

    (container.querySelector('.vhub-add') as HTMLButtonElement).click();
    await nextTick();
    const form2 = container.querySelector('[data-hub-form]')!;
    setNativeValue(form2.querySelectorAll('input')[0], '坏站');
    setNativeValue(form2.querySelectorAll('input')[1], '不是网址');
    form2.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await nextTick();
    expect(container.querySelector('.vhub-err')?.textContent).toContain('网址');
  });

  it('我的视频课：聚合绑定与进度，续播 emit、移除清桶', async () => {
    localStorage.setItem('yz.learning.v2.video-lesson.v1', JSON.stringify({
      'party:c1:0': { channel: 'browser', platform: 'bilibili', url: 'https://player.bilibili.com/x', title: '浙大AI通识' },
    }));
    localStorage.setItem('yz.learning.v2.video-progress.v1', JSON.stringify({
      'party:c1:0': { watchedSec: 610, lastSec: 600 },
    }));
    const { container, opened } = mountHub();
    await nextTick();
    const mine = container.querySelector('.vhub-mine');
    expect(mine?.textContent).toContain('浙大AI通识');
    expect(mine?.textContent).toContain('10:10');
    (mine!.querySelector('.primary') as HTMLButtonElement).click();
    expect(opened.value[0]).toMatchObject({ title: '浙大AI通识' });
    (mine!.querySelector('.ghost') as HTMLButtonElement).click();
    await nextTick();
    expect(JSON.parse(localStorage.getItem('yz.learning.v2.video-lesson.v1') || '{}')).toEqual({});
    expect(container.querySelector('.vhub-mine')).toBeNull();
  });

  it('打开平台 emit 可进工作台的 VideoRef', async () => {
    const { container, opened } = mountHub();
    (container.querySelector('[data-open="smartedu-higher"]') as HTMLButtonElement).click();
    expect(opened.value[0]).toMatchObject({
      channel: 'browser',
      platform: 'smartedu-higher',
      url: 'https://higher.smartedu.cn',
    });
  });

  it('点卡片任意位置即可进入，删除按钮不误触发打开', async () => {
    const { container, opened } = mountHub();
    const card = container.querySelector('[data-open="bilibili"]')?.closest('[data-platform-card]') as HTMLElement;
    expect(card).toBeTruthy();
    (card.querySelector('header b') as HTMLElement).click();
    expect(opened.value).toHaveLength(1);
    expect(opened.value[0]).toMatchObject({ platform: 'bilibili' });

    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(opened.value).toHaveLength(2);

    // 自定义平台：点「删除」只删平台，不能顺带打开
    (container.querySelector('.vhub-add') as HTMLButtonElement).click();
    await nextTick();
    const form = container.querySelector('[data-hub-form]')!;
    setNativeValue(form.querySelectorAll('input')[0], '得到');
    setNativeValue(form.querySelectorAll('input')[1], 'https://www.dedao.cn');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await nextTick();
    const before = opened.value.length;
    (container.querySelector('[aria-label="删除平台 得到"]') as HTMLButtonElement).click();
    await nextTick();
    expect(opened.value).toHaveLength(before);
    expect(container.textContent).not.toContain('得到');
  });
});
