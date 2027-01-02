// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import KbSegmentCardList from './KbSegmentCardList.vue';
import { buildKbSegments } from '../../utils/kb-segments';

describe('KbSegmentCardList 分段卡片', () => {
  it('显示字数与召回统计，合并相邻分段后重算字数', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const segments = ref(buildKbSegments('AAAA。\n\nBBBB。', 100, { 0: { count: 2, at: '今天' } }));
    const app = createApp({
      render: () => h(KbSegmentCardList, {
        segments: segments.value,
        'onUpdate:segments': (next: typeof segments.value) => { segments.value = next; },
      }),
    });
    app.mount(host);
    await nextTick();
    expect(host.textContent).toContain('2 段');
    expect(host.textContent).toContain('召回 2');
    expect(host.textContent).toContain('今天');
    (host.querySelector('.kbs-btn') as HTMLButtonElement).click();
    await nextTick();
    expect(host.textContent).toContain('1 段');
    app.unmount();
    host.remove();
  });
});
