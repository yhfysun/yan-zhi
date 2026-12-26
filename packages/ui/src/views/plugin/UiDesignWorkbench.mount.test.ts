// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';

const project = {
  id: 'uidp1',
  userId: 'u1',
  name: '数据看板改版',
  status: 'in_review',
  workspaceDir: 'C:/work/design-demo',
  productBrief: '让运营快速看清转化漏斗和异常',
  audience: '运营人员',
  constraints: ['沿用现有 Vue 组件'],
  tokenSet: { colors: ['surface: #fff'], typography: ['正文 13px'], spacing: [], radii: [], shadows: [], motion: [] },
  inspirations: [{
    id: 'i1', projectId: 'uidp1', name: '运营后台参考', sourceUrl: 'https://example.com/ref',
    license: '仅作结构研究', tags: ['高密度'], palette: [], typography: [], layoutNotes: '筛选置顶',
    createdAt: 1, updatedAt: 1,
  }],
  components: [{
    id: 'c1', projectId: 'uidp1', name: 'FilterBar', sourcePath: 'src/FilterBar.vue',
    variants: [], states: ['loading'], codeFingerprint: 'sha256:1234567890abcdef',
    createdAt: 1, updatedAt: 1,
  }],
  proposals: [{
    id: 'p1', projectId: 'uidp1', title: '方案 A · 任务优先', summary: '筛选置顶',
    previewUrl: 'http://localhost:5173/dashboard', inspirationIds: ['i1'], componentIds: ['c1'],
    tokenSet: { colors: ['surface: #fff'], typography: [], spacing: [], radii: [], shadows: [], motion: [] },
    status: 'selected', createdAt: 1, updatedAt: 1,
  }],
  viewportChecks: [{
    id: 'v1', projectId: 'uidp1', proposalId: 'p1', viewport: 'desktop', width: 1440, height: 900,
    screenshotPath: '.yan-zhi/ui-design/screenshots/desktop.png', status: 'passed', issues: [],
    notes: '桌面主路径通过', createdAt: 2, updatedAt: 2,
  }, {
    id: 'v2', projectId: 'uidp1', proposalId: 'p1', viewport: 'mobile', width: 390, height: 844,
    screenshotPath: '.yan-zhi/ui-design/screenshots/mobile.png', status: 'passed', issues: [],
    notes: '移动端主路径通过', createdAt: 3, updatedAt: 3,
  }],
  latestAudit: {
    id: 'a1', projectId: 'uidp1', status: 'warning', createdAt: 4,
    result: {
      projectId: 'uidp1', proposalId: 'p1', status: 'warning',
      componentCount: 1, reachableComponents: 1, viewportChecks: 2,
      passedViewports: ['desktop', 'mobile'], staleScreenshots: 0,
      findings: [{ code: 'hardcoded-color', severity: 'warning', message: '组件疑似写死颜色', path: 'src/FilterBar.vue', line: 12 }],
      generatedAt: 4,
    },
  },
  createdAt: 1,
  updatedAt: 1,
};

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../stores/code', () => ({ useCodeStore: () => ({ setProjectDir: vi.fn() }) }));
vi.mock('../../components/WorkspaceDirDialog.vue', () => ({ default: { render: () => null } }));
vi.mock('./useUiDesignApi', async () => ({
  listUiDesignProjects: vi.fn(async () => [project]),
  saveUiDesignProject: vi.fn(async () => project),
  deleteUiDesignProject: vi.fn(async () => {}),
  addUiDesignInspiration: vi.fn(async () => project),
  deleteUiDesignInspiration: vi.fn(async () => project),
  addUiDesignComponent: vi.fn(async () => project),
  deleteUiDesignComponent: vi.fn(async () => project),
  addUiDesignProposal: vi.fn(async () => project),
  selectUiDesignProposal: vi.fn(async () => project),
  deleteUiDesignProposal: vi.fn(async () => project),
  addUiDesignViewportCheck: vi.fn(async () => project),
  deleteUiDesignViewportCheck: vi.fn(async () => project),
  auditUiDesignProject: vi.fn(async () => project.latestAudit),
}));

import UiDesignWorkbench from './UiDesignWorkbench.vue';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
});

describe('UiDesignWorkbench', () => {
  it('在一个项目中展示灵感、组件、方案与预览', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp({ render: () => h(UiDesignWorkbench as never) });
    app.use(ElementPlus);
    app.mount(host);
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    expect(host.textContent).toContain('数据看板改版');
    expect(host.textContent).toContain('灵感库');
    expect(host.textContent).toContain('组件清单');
    expect(host.textContent).toContain('设计方案');
    expect(host.textContent).toContain('运营后台参考');
    expect(host.textContent).toContain('FilterBar');
    expect(host.textContent).toContain('方案 A · 任务优先');
    expect(host.textContent).toContain('验收中');
    expect(host.textContent).toContain('前端壳截图');
    expect(host.textContent).toContain('运行后端审计');
    expect(host.textContent).toContain('桌面 · 1440×900');
    expect(host.textContent).toContain('移动端 · 390×844');
    expect(host.textContent).toContain('组件疑似写死颜色');
    expect(host.querySelector('iframe')?.getAttribute('src')).toBe('http://localhost:5173/dashboard');
  });

  it('移动端使用五段导航，默认只显示当前方案区', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp({ render: () => h(UiDesignWorkbench as never) });
    app.use(ElementPlus);
    app.mount(host);
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    expect(host.querySelector('.uid-mobile-projectbar')).not.toBeNull();
    const nav = host.querySelector('.uid-mobile-nav');
    expect(nav?.textContent).toContain('方案');
    expect(nav?.textContent).toContain('灵感');
    expect(nav?.textContent).toContain('组件');
    expect(nav?.textContent).toContain('设置');
    expect(nav?.textContent).toContain('预览');
    expect(host.textContent).toContain('方案 A · 任务优先');
    expect(host.textContent).not.toContain('Linear 数据视图');

    const inspirationTab = [...host.querySelectorAll<HTMLButtonElement>('.uid-mobile-nav button')]
      .find((button) => button.textContent?.includes('灵感'));
    inspirationTab?.click();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
    expect(host.textContent).toContain('运营后台参考');

    const previewTab = [...host.querySelectorAll<HTMLButtonElement>('.uid-mobile-nav button')]
      .find((button) => button.textContent?.includes('预览'));
    previewTab?.click();
    await nextTick();
    expect(host.textContent).toContain('视口验收与设计审计');
    expect(host.textContent).toContain('桌面 · 1440×900');
    expect(host.textContent).toContain('组件疑似写死颜色');
  });
});
