import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db } from '../src/db.js';
import {
  buildUiDesignTools,
  uiDesignWorkbenchManifest,
  uiDesignWorkbenchModule,
} from '../src/plugins/ui-design-workbench.js';
import {
  __resetUiDesignSchemaForTest,
  addUiDesignComponent,
  addUiDesignInspiration,
  addUiDesignProposal,
  addUiDesignViewportCheck,
  auditUiDesignProject,
  buildUiDesignPromptForWorkspace,
  ensureUiDesignSchema,
  getUiDesignProject,
  getUiDesignProjectByWorkspace,
  saveUiDesignProject,
  selectUiDesignProposal,
} from '../src/services/ui-design-workbench.js';

const USER = 'u_ui_design_test';
const WORKSPACE = 'C:\\work\\ui-design-demo';

function cleanup(): void {
  ensureUiDesignSchema();
  const rows = db.prepare('SELECT id FROM ui_design_project WHERE user_id = ?').all(USER) as Array<{ id: string }>;
  for (const row of rows) {
    db.prepare('DELETE FROM ui_design_inspiration WHERE project_id = ?').run(row.id);
    db.prepare('DELETE FROM ui_design_component WHERE project_id = ?').run(row.id);
    db.prepare('DELETE FROM ui_design_proposal WHERE project_id = ?').run(row.id);
    db.prepare('DELETE FROM ui_design_viewport_check WHERE project_id = ?').run(row.id);
    db.prepare('DELETE FROM ui_design_audit_run WHERE project_id = ?').run(row.id);
  }
  db.prepare('DELETE FROM ui_design_project WHERE user_id = ?').run(USER);
}

describe('UI 设计工作台', () => {
  beforeAll(() => {
    __resetUiDesignSchemaForTest();
    cleanup();
  });

  afterAll(() => {
    cleanup();
  });

  it('注册为桌面 feature 插件，不新增顶层模式', () => {
    expect(uiDesignWorkbenchManifest.id).toBe('ui-design-workbench');
    expect(uiDesignWorkbenchManifest.contributes?.mode).toBeUndefined();
    expect(uiDesignWorkbenchManifest.contributes?.sidebar?.[0]).toMatchObject({
      route: '/ui-design',
      when: 'all',
    });
    expect(uiDesignWorkbenchManifest.contributes?.routes?.[0]?.component)
      .toBe('views/plugin/UiDesignWorkbench.vue');
    expect(uiDesignWorkbenchManifest.contributes?.routes?.[0]?.meta)
      .toMatchObject({ mobileSettingsChild: true });
    const toolNames = buildUiDesignTools().map((tool) => tool.name);
    expect(toolNames).toEqual(expect.arrayContaining([
      'ui_design_viewport_check_add',
      'ui_design_project_audit',
    ]));
    expect(toolNames.sort()).toEqual([...(uiDesignWorkbenchManifest.contributes?.tools || [])].sort());
  });

  it('项目保存、素材/组件/方案和选中状态形成同一设计项目', () => {
    const project = saveUiDesignProject(USER, {
      name: '数据看板改版',
      workspaceDir: WORKSPACE,
      productBrief: '让运营快速看清转化漏斗和异常',
      audience: '每天重复看数的运营人员',
      constraints: ['沿用现有 Vue 组件', '不新增 UI 依赖'],
      tokenSet: {
        colors: ['surface: #ffffff', 'text: #18212f'],
        typography: ['正文 13px/20px'],
        spacing: ['8', '12', '16'],
        radii: ['6', '8'],
      },
    });
    expect(project.name).toBe('数据看板改版');
    expect(getUiDesignProjectByWorkspace(USER, 'C:/work/ui-design-demo/')?.id).toBe(project.id);

    const withInspiration = addUiDesignInspiration(USER, project.id, {
      name: '运营后台参考',
      sourceUrl: 'https://example.com/ref',
      license: '仅作结构研究',
      tags: ['高密度', '筛选'],
      layoutNotes: '顶部固定筛选，内容区按任务优先级分段',
    });
    expect(withInspiration.inspirations).toHaveLength(1);

    const withComponent = addUiDesignComponent(USER, project.id, {
      name: 'FilterBar',
      sourcePath: 'packages/ui/src/components/FilterBar.vue',
      variants: ['default', 'compact'],
      states: ['default', 'loading', 'error'],
    });
    expect(withComponent.components).toHaveLength(1);

    const withProposal = addUiDesignProposal(USER, project.id, {
      title: '方案 A · 任务优先',
      summary: '筛选置顶，关键指标先于趋势图',
      previewUrl: 'http://localhost:5173/dashboard',
      inspirationIds: [withInspiration.inspirations[0].id],
      componentIds: [withComponent.components[0].id],
    });
    expect(withProposal.proposals[0].inspirationIds).toEqual([withInspiration.inspirations[0].id]);
    expect(withProposal.proposals[0].componentIds).toEqual([withComponent.components[0].id]);

    const selected = selectUiDesignProposal(USER, project.id, withProposal.proposals[0].id);
    expect(selected.proposals[0].status).toBe('selected');
    expect(buildUiDesignPromptForWorkspace(USER, WORKSPACE)).toContain('当前选中方案：方案 A · 任务优先');
  });

  it('插件工具按当前工作目录读写同一个项目', async () => {
    const tools = new Map(buildUiDesignTools().map((tool) => [tool.name, tool]));
    const ctx = { userId: USER, workspaceDir: WORKSPACE } as any;

    const got = await tools.get('ui_design_project_get')!.execute({}, ctx);
    expect((got.content[0] as any).text).toContain('数据看板改版');

    const added = await tools.get('ui_design_component_add')!.execute({
      name: 'MetricCard',
      sourcePath: 'packages/ui/src/components/MetricCard.vue',
      states: ['default', 'loading', 'empty'],
    }, ctx);
    expect((added.content[0] as any).text).toContain('MetricCard');
    expect(getUiDesignProject(USER, getUiDesignProjectByWorkspace(USER, WORKSPACE)!.id)?.components)
      .toHaveLength(2);
  });

  it('插件激活后注册视口验收与项目审计路由', () => {
    const routes: string[] = [];
    const router = Object.fromEntries(
      ['get', 'post', 'put', 'delete'].map((method) => [
        method,
        (route: string) => routes.push(`${method.toUpperCase()} ${route}`),
      ]),
    );
    uiDesignWorkbenchModule.activate({
      registerTool: () => undefined,
      registerBackendRoute: (register: (app: unknown) => void) => register(router),
    } as any);
    expect(routes).toEqual(expect.arrayContaining([
      'POST /projects/:id/viewport-checks',
      'DELETE /projects/:id/viewport-checks/:checkId',
      'POST /projects/:id/audit',
    ]));
  });

  it('登记多端视口验收并审计组件源码、截图新鲜度与散落颜色', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'yz-ui-design-audit-'));
    try {
      mkdirSync(path.join(dir, 'src'), { recursive: true });
      mkdirSync(path.join(dir, 'shots'), { recursive: true });
      const source = path.join(dir, 'src', 'FilterBar.vue');
      const screenshot = path.join(dir, 'shots', 'filter.png');
      writeFileSync(source, '<template><div style="color:#ff0000">x</div></template>', 'utf8');
      writeFileSync(screenshot, Buffer.from([1, 2, 3]));
      const old = new Date(Date.now() - 10_000);
      utimesSync(screenshot, old, old);

      const project = saveUiDesignProject(USER, {
        name: '审计项目',
        status: 'in_review',
        workspaceDir: dir,
        productBrief: '验收测试',
      });
      const proposed = addUiDesignProposal(USER, project.id, {
        title: '最终方案',
        summary: '用于验收',
      });
      const proposalId = proposed.proposals[0].id;
      selectUiDesignProposal(USER, project.id, proposalId);
      const withComponent = addUiDesignComponent(USER, project.id, {
        name: 'FilterBar',
        sourcePath: 'src/FilterBar.vue',
        screenshotPath: 'shots/filter.png',
        states: ['default'],
      });
      expect(withComponent.components).toHaveLength(1);
      expect(withComponent.components[0].codeFingerprint).toMatch(/^sha256:/);
      writeFileSync(source, '<template><div style="color:#00ff00">changed</div></template>', 'utf8');
      expect(getUiDesignProject(USER, project.id)?.status).toBe('in_review');
      const withDesktop = addUiDesignViewportCheck(USER, project.id, {
        proposalId,
        viewport: 'desktop',
        width: 1440,
        height: 900,
        screenshotPath: 'shots/filter.png',
        status: 'passed',
      });
      addUiDesignViewportCheck(USER, project.id, {
        proposalId,
        viewport: 'mobile',
        width: 390,
        height: 844,
        screenshotPath: 'shots/filter.png',
        status: 'passed',
      });
      expect(withDesktop.viewportChecks).toHaveLength(1);

      const run = auditUiDesignProject(USER, project.id);
      expect(run.result).toMatchObject({
        componentCount: 1,
        reachableComponents: 1,
        staleScreenshots: 1,
        passedViewports: expect.arrayContaining(['desktop', 'mobile']),
      });
      expect(run.result.findings.map((item) => item.code)).toEqual(expect.arrayContaining([
        'component-source-changed',
        'hardcoded-color',
        'component-screenshot-stale',
      ]));
      expect(getUiDesignProject(USER, project.id)?.latestAudit?.id).toBe(run.id);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
