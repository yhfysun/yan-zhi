// @vitest-environment jsdom
// StatusPill 契约测试（批次 3，2027-01-02）
//   ① 四态 + idle 各自渲染语义文字（双编码：文字承载语义）
//   ② data-status 属性驱动配色（供皮肤层覆盖）
import { createApp, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import StatusPill, { type StatusPillState } from './StatusPill.vue';

describe('StatusPill', () => {
  let app: App | null = null;
  let host: HTMLElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    app?.unmount();
    app = null;
    host.remove();
  });

  function mount(status: StatusPillState) {
    const { h } = require('vue') as typeof import('vue');
    app = createApp({ render: () => h(StatusPill, { status }) });
    app.mount(host);
  }

  const CASES: Array<[StatusPillState, string]> = [
    ['running', '进行中'],
    ['needs-input', '待确认'],
    ['done', '已完成'],
    ['error', '失败'],
    ['idle', '待命'],
  ];

  it.each(CASES)('状态 %s 显示「%s」（文字承载语义）', (status, text) => {
    mount(status);
    const pill = host.querySelector('.yz-status-pill');
    expect(pill).toBeTruthy();
    expect(pill!.textContent).toBe(text);
    expect(pill!.getAttribute('data-status')).toBe(status);
  });
});
