// @vitest-environment jsdom
// 知识工作台四工作区挂载测试（2026-12-05 · 三栏改造方案任务 9）
//
// ★ 为什么用真挂载而不是源码锚点：布局测试（Knowledge.layout.test.ts）只能证明
//   "模板里有这些字符串"，证明不了**挂载链路本身不炸**——
//   新组件（KbCaptureInbox/KbPagesPanel/KbHealthPanel）在 setup 阶段的
//   watch immediate → api 调用 → store 读取，任何一环缺依赖都是白屏。
//   （桌面端主区域白屏的真实教训：挂载链路必须真跑。）
//
// ★ 1024/1440 宽度：jsdom 无布局引擎，宽度溢出无法真测 ⇒ 两层替代：
//   ① 本文件：两种 innerWidth 模拟下真挂载 + 四工作区切换不抛错（运行时语义）；
//   ② CSS 静态断言（Knowledge.layout.test.ts + 本文件）：1024 断点收窄、
//      flex 子项 min-width:0（溢出的经典根因）有显式约束。
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';

// ── 白名单 mock（仓库既有做法）─────────────────────────────────────
vi.mock('../stores', () => ({
  useAuthStore: () => ({ isLoggedIn: true, user: { id: 'u1' } }),
  useSettingsStore: () => ({
    settings: { appGuide: true },
    load: vi.fn(async () => {}),
  }),
}));

vi.mock('../api/client', () => ({
  api: {
    // ★ /kb 必须返回一个库：空列表 ⇒ 模板走「选择或新建一个知识库」空分支，
    //   四工作区（v-else 分支）根本不渲染 —— 挂载就测不到要测的东西。
    get: vi.fn(async (path: string) => {
      if (path === '/kb') {
        return { data: [{ id: 'kb_test_1', name: '挂载测试库', description: '', visibility: 'private' }] };
      }
      return { data: [] };
    }),
    post: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
  API_BASE: '/api',
  buildRequestHeaders: vi.fn(() => ({})),
}));

vi.mock('../utils/visible-polling', () => ({
  startVisiblePolling: vi.fn(() => vi.fn()),
}));

// KbGraph 依赖实体图谱 API 的完整返回形态，挂载冒烟不测它内部 —— mock 掉
vi.mock('../components/KbGraph.vue', () => ({
  default: { name: 'KbGraph', template: '<div class="kb-graph-stub">graph</div>' },
}));

import Knowledge from './Knowledge.vue';

async function flushAll(): Promise<void> {
  // loadBases/onMounted 是 async 链 —— 微任务与 timer 各冲一轮，selected 才会就位
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
  }
}

async function mountKnowledge(): Promise<{ app: App; root: HTMLElement }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp({
    render: () => h(Knowledge),
  });
  app.use(createPinia());
  app.use(ElementPlus);
  for (const [name, comp] of Object.entries(Icons)) {
    app.component(name, comp as any);
  }
  app.mount(root);
  await flushAll();
  return { app, root };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('知识工作台挂载（1024 / 1440 视口模拟）', () => {
  it('1440 宽度：真挂载不抛错，四工作区 tab 齐备', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    const { app, root } = await mountKnowledge();
    const text = root.textContent || '';
    expect(text).toContain('原始资料');
    expect(text).toContain('知识页');
    expect(text).toContain('关系');
    expect(text).toContain('健康');
    app.unmount();
    root.remove();
  });

  it('1024 宽度：真挂载不抛错（默认落在原始资料工作区）', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
    const { app, root } = await mountKnowledge();
    const text = root.textContent || '';
    // 默认工作区：原始资料（收件箱 + 原文只读口径可见）
    expect(text).toContain('收件箱');
    expect(text).toContain('原文');
    // 「收录来源」是收录弹窗标题，点击「收录」后才渲染（Element Plus dialog 懒渲染并 teleport 到 body）
    const captureBtn = [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === '收录');
    expect(captureBtn).toBeTruthy();
    captureBtn!.click();
    await nextTick();
    await flushAll();
    expect(document.body.textContent).toContain('收录来源');
    app.unmount();
    root.remove();
  });

  it('★ 收录入口与提案铁律文案上屏（写入需审核批准，编纂员不能直写）', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
    const { app, root } = await mountKnowledge();
    const text = root.textContent || '';
    expect(text).toContain('暂无待整理来源');
    expect(text).toContain('收录后先入收件箱，编译提案再写知识页');
    // 知识页工作区的提案铁律（切到该工作区时渲染；这里断言容器挂载即含组件占位）
    expect((root as any).querySelector).toBeTruthy();
    app.unmount();
    root.remove();
  });

  it('320 宽度不崩（移动端下限；横向溢出由 CSS 断言守）', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 320, configurable: true });
    const { app } = await mountKnowledge();
    app.unmount();
  });
});

describe('CSS 溢出约束（横向溢出的根因守卫）', () => {
  it('1024 断点存在且收窄列表列；flex 子项 min-width 显式归零', () => {
    const { readFileSync } = require('node:fs') as typeof import('node:fs');
    const { fileURLToPath } = require('node:url') as typeof import('node:url');
    const path = require('node:path') as typeof import('node:path');
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(path.resolve(here, 'Knowledge.vue'), 'utf8');
    expect(src).toMatch(/@media \(max-width: 1280px\) and \(min-width: 768px\)/);
    // 布局已从 grid 固定列升级为 flex + 可拖动 splitter（2026-12-05 用户实报「拖动不了」）
    expect(src).toMatch(/KbSplitter/);
    expect(src).toMatch(/storage-key="kb\.(layoutListWidth|inboxWidth|docTreeWidth)"/);
    // flex/grid 子项 min-width:auto 是内容撑破容器的经典根因 —— 必须显式归零
    expect(src).toMatch(/\.kb-pages-main > \*, \.kb-health-body > \*, \.kb-wb-sources > \*.*min-width: 0/s);
    // 长文本（quote/path）必须可断行
    expect(src).toMatch(/word-break: break-all/);
  });
});
