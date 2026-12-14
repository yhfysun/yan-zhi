// @vitest-environment jsdom
/**
 * DiffTextPane 挂载冒烟（2026-12-14）：
 *   · MergeView 真能在 jsdom 里建起来（这是本组件最大的运行时风险：@codemirror/merge 初始化）
 *   · F4 能把当前落点推进到第一处差异（window 兜底监听路径）
 *   · 「全部接受」emit 的第二个参数是 B 侧 1-based 行号区间（后端 /diff/merge 的 hunks 坐标）
 *
 * 用 createApp + 模板 ref 取组件实例，与仓里其它 *.mount.test.ts 同一种写法（无 @vue/test-utils）。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { createPinia } from 'pinia';
import DiffTextPane from './DiffTextPane.vue';

let app: App | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  host?.remove();
  host = null;
});

interface PaneExposed {
  chunks: Array<{ fromA: number; toA: number; fromB: number; toB: number }>;
  currentIndex: number;
  acceptAll: () => void;
}

async function mountPane(aText: string, bText: string): Promise<{
  pane: PaneExposed;
  accepted: Array<{ content: string; hunks: Array<{ newStart: number; newEnd: number }> }>;
}> {
  host = document.createElement('div');
  document.body.appendChild(host);
  const paneRef = ref<PaneExposed | null>(null);
  const accepted: Array<{ content: string; hunks: Array<{ newStart: number; newEnd: number }> }> = [];
  app = createApp({
    render: () => h(DiffTextPane, {
      ref: paneRef,
      aText,
      bText,
      readOnly: true,
      onAccept: (content: string, hunks: Array<{ newStart: number; newEnd: number }>) => {
        accepted.push({ content, hunks });
      },
    }),
  });
  app.use(createPinia());
  app.mount(host);
  await nextTick();
  await nextTick();
  if (!paneRef.value) throw new Error('DiffTextPane 未挂载');
  return { pane: paneRef.value, accepted };
}

describe('DiffTextPane：MergeView 挂载与差异导航', () => {
  it('★ 能建出 MergeView 并识别出差异块', async () => {
    await mountPane('alpha\nbeta\ngamma\n', 'alpha\nBETA\ngamma\n');
    expect(document.querySelector('.cm-mergeView'), 'MergeView 未渲染').toBeTruthy();
    expect(document.querySelectorAll('.cm-mergeViewEditor').length, '两侧编辑器应各一').toBe(2);
  });

  it('★ F4/F7 在差异间前后跳转（window 兜底监听）；输入框聚焦时不拦截', async () => {
    const base = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10'];
    const changed = [...base];
    changed[1] = 'CHANGED-2';
    changed[7] = 'CHANGED-8';
    const { pane } = await mountPane(`${base.join('\n')}\n`, `${changed.join('\n')}\n`);
    expect(pane.chunks.length, '应识别出 2 处互不相邻的差异').toBe(2);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true }));
    await nextTick();
    expect(pane.currentIndex, '第一次 F4 应落到第 1 处').toBe(0);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true }));
    await nextTick();
    expect(pane.currentIndex, '第二次 F4 应推进到第 2 处').toBe(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7', bubbles: true }));
    await nextTick();
    expect(pane.currentIndex, 'F7 应退回第 1 处').toBe(0);

    // 输入框聚焦时 F4 不拦：从第 1 处出发若被拦截会跳到第 2 处
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true }));
    await nextTick();
    expect(pane.currentIndex, '输入框里的 F4 不应触发差异导航').toBe(0);
    input.remove();
  });

  it('★ 全部接受：content 是 B 全文，hunks 是 B 侧 1-based 行号区间', async () => {
    const { pane, accepted } = await mountPane('alpha\nbeta\ngamma\n', 'alpha\nBETA inserted\ngamma\n');
    pane.acceptAll();
    await nextTick();
    expect(accepted.length).toBe(1);
    expect(accepted[0].content).toBe('alpha\nBETA inserted\ngamma\n');
    expect(accepted[0].hunks.length).toBeGreaterThan(0);
    // 改的是第 2 行（1-based），区间必须落在第 2 行
    expect(accepted[0].hunks[0].newStart).toBe(2);
    expect(accepted[0].hunks[0].newEnd).toBeGreaterThanOrEqual(2);
  });

  it('两侧完全相同时不产生差异块，也不接受（避免空写）', async () => {
    const { pane, accepted } = await mountPane('same\ntext\n', 'same\ntext\n');
    expect(pane.chunks.length).toBe(0);
    pane.acceptAll();
    await nextTick();
    expect(accepted.length).toBe(0);
  });
});
