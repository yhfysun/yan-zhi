// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import CommerceWorkflowBoard from './CommerceWorkflowBoard.vue';

describe('CommerceWorkflowBoard 出海工作流', () => {
  it('展示 7 步并能切换到套图/分镜模板', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({ render: () => h(CommerceWorkflowBoard) });
    app.mount(host);
    await nextTick();
    expect(host.querySelectorAll('.cwb-step')).toHaveLength(7);
    expect(host.textContent).toContain('选品算账');
    const buttons = Array.from(host.querySelectorAll('.cwb-step')) as HTMLButtonElement[];
    buttons[3].click();
    await nextTick();
    expect(host.textContent).toContain('白底商品主图');
    buttons[4].click();
    await nextTick();
    expect(host.textContent).toContain('TVC 广告');
    app.unmount();
    host.remove();
  });
});
