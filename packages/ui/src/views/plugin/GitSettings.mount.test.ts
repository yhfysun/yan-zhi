// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import GitSettings from './GitSettings.vue';

vi.mock('../../stores/git', () => ({
  probeGitRepo: vi.fn(async (p: string) => p.includes('bad') ? false : true),
}));

const REPO_KEY = 'yz:git-explorer:repo';
const PREF_KEY = 'yz:git-explorer:prefs';
let app: App | null = null;
const host = document.createElement('div');

async function mount(): Promise<HTMLElement> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/git-explorer/settings', component: GitSettings },
      { path: '/git-explorer', component: { template: '<div />' } },
    ],
  });
  await router.push('/git-explorer/settings');
  await router.isReady();
  app = createApp(GitSettings);
  app.use(router);
  app.mount(host);
  await nextTick();
  await nextTick();
  return host;
}

beforeEach(() => {
  document.body.appendChild(host);
  localStorage.clear();
});

afterEach(() => {
  app?.unmount();
  host.remove();
  app = null;
});

describe('Git 插件设置（替代建设中占位页）', () => {
  it('显示真实仓库管理与差异偏好，并持久化到 localStorage', async () => {
    const el = await mount();
    expect(el.textContent).toContain('Git 插件设置');
    expect(el.textContent).toContain('常用仓库');
    expect(el.textContent).toContain('差异视图');

    const input = el.querySelector('input[aria-label="新增仓库路径"]') as HTMLInputElement;
    input.value = 'D:\\projects\\yan-zhi';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    const add = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('添加并探测')) as HTMLButtonElement;
    add.click();
    await nextTick();
    await nextTick();

    expect(JSON.parse(localStorage.getItem(REPO_KEY) || '[]')).toEqual(['D:\\projects\\yan-zhi']);
    expect(el.textContent).toContain('已添加并确认为 Git 仓库');

    const check = el.querySelector('input[type="checkbox"]') as HTMLInputElement;
    check.checked = true;
    check.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect(JSON.parse(localStorage.getItem(PREF_KEY) || '{}').showWhitespace).toBe(true);
  });

  it('拒绝非 Git 目录，不写入常用仓库', async () => {
    const el = await mount();
    const input = el.querySelector('input[aria-label="新增仓库路径"]') as HTMLInputElement;
    input.value = 'D:\\bad-folder';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('添加并探测')) as HTMLButtonElement).click();
    await nextTick();
    await nextTick();
    expect(localStorage.getItem(REPO_KEY)).toBeNull();
    expect(el.textContent).toContain('不是 Git 仓库，已拒绝添加');
  });
});
