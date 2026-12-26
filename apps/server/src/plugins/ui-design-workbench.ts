import type { BuiltInTool, PluginManifest, PluginModule } from '@yan-zhi/core';
import {
  addUiDesignComponent,
  addUiDesignInspiration,
  addUiDesignProposal,
  addUiDesignViewportCheck,
  auditUiDesignProject,
  deleteUiDesignProject,
  getUiDesignProject,
  getUiDesignProjectByWorkspace,
  listUiDesignProjects,
  removeUiDesignComponent,
  removeUiDesignInspiration,
  removeUiDesignProposal,
  removeUiDesignViewportCheck,
  saveUiDesignProject,
  selectUiDesignProposal,
} from '../services/ui-design-workbench.js';

export const UI_DESIGN_WORKBENCH_ID = 'ui-design-workbench';

const TOOL_NAMES = [
  'ui_design_project_get',
  'ui_design_project_save',
  'ui_design_inspiration_add',
  'ui_design_component_add',
  'ui_design_proposal_add',
  'ui_design_proposal_select',
  'ui_design_viewport_check_add',
  'ui_design_project_audit',
];

export const uiDesignWorkbenchManifest: PluginManifest = {
  id: UI_DESIGN_WORKBENCH_ID,
  name: 'UI 设计工作台',
  version: '0.1.0',
  category: '创作',
  description:
    '通用 UI 设计项目工作台：灵感素材与许可、设计令牌、组件清单、AI 方案和代码/预览交接。'
    + '与住宅/室内智造设计分离，不把毛玻璃概念稿设为全局皮肤。',
  permissions: [],
  contributes: {
    sidebar: [{
      id: 'ui-design-workbench',
      icon: 'Brush',
      route: '/ui-design',
      label: 'UI 设计工作台',
      order: 64,
      when: 'all',
      moreGroup: 'capability',
      desc: '灵感 · 令牌 · 组件 · 代码预览',
    }],
    routes: [{
      path: '/ui-design',
      name: 'ui-design-workbench',
      component: 'views/plugin/UiDesignWorkbench.vue',
      meta: { mobileSettingsChild: true },
    }],
    tools: TOOL_NAMES,
  },
};

function textResult(text: string): { content: Array<{ type: 'text'; text: string }> } {
  return { content: [{ type: 'text', text }] };
}

function userIdOf(value: unknown): string {
  return String((value as { user?: { userId?: string } })?.user?.userId || 'guest');
}

export function buildUiDesignTools(): BuiltInTool[] {
  const projectContext = (
    args: Record<string, unknown>,
    ctx?: { userId?: string; workspaceDir?: string },
  ): { userId: string; project: ReturnType<typeof getUiDesignProject>; workspaceDir: string } => {
    const userId = String(ctx?.userId || 'guest');
    const projectId = String(args.projectId || '').trim();
    const workspaceDir = String(args.workspaceDir || ctx?.workspaceDir || '').trim();
    const project = projectId
      ? getUiDesignProject(userId, projectId)
      : workspaceDir ? getUiDesignProjectByWorkspace(userId, workspaceDir) : null;
    return { userId, project, workspaceDir };
  };

  const getProject: BuiltInTool = {
    name: 'ui_design_project_get',
    description: '读取 UI 设计项目（产品说明、令牌、灵感、组件和方案）；按 projectId 或当前工作目录匹配。只读。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        workspaceDir: { type: 'string' },
      },
    },
    execute: async (args, ctx) => {
      const found = projectContext(args, ctx);
      if (!found.project) return textResult('当前工作目录还没有 UI 设计项目。先在 UI 设计工作台新建项目。');
      return textResult(JSON.stringify(found.project, null, 2));
    },
  };

  const saveProject: BuiltInTool = {
    name: 'ui_design_project_save',
    description: '新建或更新 UI 设计项目的基础说明、约束与设计令牌。只在用户明确要求创建/修改设计项目时调用。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        workspaceDir: { type: 'string' },
        name: { type: 'string' },
        productBrief: { type: 'string' },
        audience: { type: 'string' },
        constraints: { type: 'array', items: { type: 'string' } },
        tokenSet: { type: 'object' },
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const userId = String(ctx?.userId || 'guest');
      const explicitId = String(args.projectId || '').trim();
      const workspaceDir = String(args.workspaceDir || ctx?.workspaceDir || '').trim();
      const existing = explicitId
        ? getUiDesignProject(userId, explicitId)
        : getUiDesignProjectByWorkspace(userId, workspaceDir);
      const project = saveUiDesignProject(userId, {
        ...args,
        workspaceDir: workspaceDir || existing?.workspaceDir || '',
      }, existing?.id);
      return textResult(`UI 设计项目已保存：${project.name}（${project.id}）。`);
    },
  };

  const addInspiration: BuiltInTool = {
    name: 'ui_design_inspiration_add',
    description: '给当前 UI 设计项目登记灵感/参考素材、来源、许可和可借鉴点。只登记，不复制原设计。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        workspaceDir: { type: 'string' },
        name: { type: 'string' },
        filePath: { type: 'string' },
        sourceUrl: { type: 'string' },
        license: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        palette: { type: 'array', items: { type: 'string' } },
        typography: { type: 'array', items: { type: 'string' } },
        layoutNotes: { type: 'string' },
      },
    },
    execute: async (args, ctx) => {
      const found = projectContext(args, ctx);
      if (!found.project) return textResult('当前工作目录没有 UI 设计项目，无法登记灵感素材。');
      const project = addUiDesignInspiration(found.userId, found.project.id, args);
      return textResult(`灵感素材已登记：${project.inspirations[0]?.name || ''}。`);
    },
  };

  const addComponent: BuiltInTool = {
    name: 'ui_design_component_add',
    description: '登记 UI 组件与源码路径、变体、交互态和截图，用于复用检查与前端实现。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        workspaceDir: { type: 'string' },
        name: { type: 'string' },
        sourcePath: { type: 'string' },
        variants: { type: 'array', items: { type: 'string' } },
        states: { type: 'array', items: { type: 'string' } },
        screenshotPath: { type: 'string' },
        codeFingerprint: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const found = projectContext(args, ctx);
      if (!found.project) return textResult('当前工作目录没有 UI 设计项目，无法登记组件。');
      const project = addUiDesignComponent(found.userId, found.project.id, args);
      return textResult(`组件已登记：${project.components[0]?.name || ''}。`);
    },
  };

  const addProposal: BuiltInTool = {
    name: 'ui_design_proposal_add',
    description: '登记一版 UI 设计方案，关联灵感素材、令牌、预览地址或本地文件。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        workspaceDir: { type: 'string' },
        title: { type: 'string' },
        summary: { type: 'string' },
        previewUrl: { type: 'string' },
        previewPath: { type: 'string' },
        inspirationIds: { type: 'array', items: { type: 'string' } },
        componentIds: { type: 'array', items: { type: 'string' } },
        tokenSet: { type: 'object' },
      },
      required: ['title'],
    },
    execute: async (args, ctx) => {
      const found = projectContext(args, ctx);
      if (!found.project) return textResult('当前工作目录没有 UI 设计项目，无法登记方案。');
      const project = addUiDesignProposal(found.userId, found.project.id, args);
      return textResult(`设计方案已登记：${project.proposals[0]?.title || ''}。`);
    },
  };

  const selectProposal: BuiltInTool = {
    name: 'ui_design_proposal_select',
    description: '选择一版 UI 设计方案作为当前方案；其他已选方案转为归档。不会修改代码。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        workspaceDir: { type: 'string' },
        proposalId: { type: 'string' },
      },
      required: ['proposalId'],
    },
    execute: async (args, ctx) => {
      const found = projectContext(args, ctx);
      if (!found.project) return textResult('当前工作目录没有 UI 设计项目。');
      const proposalId = String(args.proposalId || '').trim();
      const project = selectUiDesignProposal(found.userId, found.project.id, proposalId);
      const selected = project.proposals.find((item) => item.id === proposalId);
      return textResult(`已选择方案：${selected?.title || proposalId}。`);
    },
  };

  const addViewportCheck: BuiltInTool = {
    name: 'ui_design_viewport_check_add',
    description:
      '登记一次桌面/平板/移动端预览验收结果（尺寸、截图、通过/警告/失败和问题列表）。'
      + '只记录验收，不修改源码。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        workspaceDir: { type: 'string' },
        proposalId: { type: 'string' },
        viewport: { type: 'string', enum: ['desktop', 'tablet', 'mobile', 'custom'] },
        width: { type: 'number' },
        height: { type: 'number' },
        screenshotPath: { type: 'string' },
        status: { type: 'string', enum: ['passed', 'warning', 'failed'] },
        issues: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' },
      },
    },
    execute: async (args, ctx) => {
      const found = projectContext(args, ctx);
      if (!found.project) return textResult('当前工作目录没有 UI 设计项目，无法登记视口验收。');
      const project = addUiDesignViewportCheck(found.userId, found.project.id, args);
      const check = project.viewportChecks[0];
      return textResult(`视口验收已登记：${check.viewport} ${check.width}×${check.height} · ${check.status}。`);
    },
  };

  const auditProject: BuiltInTool = {
    name: 'ui_design_project_audit',
    description:
      '只读审计当前 UI 设计项目：组件源码可达、截图新鲜度、散落 HEX、已选方案和桌面/移动端验收覆盖。'
      + '结果落为审计记录，不修改工作目录。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        workspaceDir: { type: 'string' },
      },
    },
    execute: async (args, ctx) => {
      const found = projectContext(args, ctx);
      if (!found.project) return textResult('当前工作目录没有 UI 设计项目，无法审计。');
      const run = auditUiDesignProject(found.userId, found.project.id);
      return textResult(
        `UI 审计完成：${run.status} · 组件 ${run.result.reachableComponents}/${run.result.componentCount} 可达`
        + ` · 视口验收 ${run.result.viewportChecks} 条`
        + (run.result.findings.length ? ` · 问题 ${run.result.findings.length} 条` : ''),
      );
    },
  };

  return [
    getProject, saveProject, addInspiration, addComponent, addProposal, selectProposal,
    addViewportCheck, auditProject,
  ];
}

const uiDesignWorkbenchModule: PluginModule = {
  activate(ctx) {
    for (const tool of buildUiDesignTools()) ctx.registerTool(tool);
    ctx.registerBackendRoute((app: unknown) => {
      const r = app as {
        get: (path: string, handler: (req: any, res: any) => void) => void;
        post: (path: string, handler: (req: any, res: any) => void) => void;
        put: (path: string, handler: (req: any, res: any) => void) => void;
        delete: (path: string, handler: (req: any, res: any) => void) => void;
      };
      const fail = (res: any, code: number, error: unknown) => res.status(code).json({ error: (error as Error).message || String(error) });

      r.get('/projects', (req, res) => {
        try {
          res.json({ data: listUiDesignProjects(userIdOf(req)) });
        } catch (error) {
          fail(res, 400, error);
        }
      });

      r.post('/projects', (req, res) => {
        try {
          res.json({ data: saveUiDesignProject(userIdOf(req), req.body || {}) });
        } catch (error) {
          fail(res, 400, error);
        }
      });

      r.put('/projects/:id', (req, res) => {
        try {
          res.json({ data: saveUiDesignProject(userIdOf(req), req.body || {}, String(req.params.id)) });
        } catch (error) {
          fail(res, 400, error);
        }
      });

      r.delete('/projects/:id', (req, res) => {
        try {
          res.json({ data: { removed: deleteUiDesignProject(userIdOf(req), String(req.params.id)) } });
        } catch (error) {
          fail(res, 400, error);
        }
      });

      r.post('/projects/:id/inspirations', (req, res) => {
        try {
          res.json({ data: addUiDesignInspiration(userIdOf(req), String(req.params.id), req.body || {}) });
        } catch (error) {
          fail(res, 400, error);
        }
      });
      r.delete('/projects/:id/inspirations/:itemId', (req, res) => {
        try {
          res.json({ data: removeUiDesignInspiration(userIdOf(req), String(req.params.id), String(req.params.itemId)) });
        } catch (error) {
          fail(res, 400, error);
        }
      });

      r.post('/projects/:id/components', (req, res) => {
        try {
          res.json({ data: addUiDesignComponent(userIdOf(req), String(req.params.id), req.body || {}) });
        } catch (error) {
          fail(res, 400, error);
        }
      });
      r.delete('/projects/:id/components/:componentId', (req, res) => {
        try {
          res.json({ data: removeUiDesignComponent(userIdOf(req), String(req.params.id), String(req.params.componentId)) });
        } catch (error) {
          fail(res, 400, error);
        }
      });

      r.post('/projects/:id/proposals', (req, res) => {
        try {
          res.json({ data: addUiDesignProposal(userIdOf(req), String(req.params.id), req.body || {}) });
        } catch (error) {
          fail(res, 400, error);
        }
      });
      r.post('/projects/:id/proposals/:proposalId/select', (req, res) => {
        try {
          res.json({ data: selectUiDesignProposal(userIdOf(req), String(req.params.id), String(req.params.proposalId)) });
        } catch (error) {
          fail(res, 400, error);
        }
      });
      r.delete('/projects/:id/proposals/:proposalId', (req, res) => {
        try {
          res.json({ data: removeUiDesignProposal(userIdOf(req), String(req.params.id), String(req.params.proposalId)) });
        } catch (error) {
          fail(res, 400, error);
        }
      });

      r.post('/projects/:id/viewport-checks', (req, res) => {
        try {
          res.json({
            data: addUiDesignViewportCheck(userIdOf(req), String(req.params.id), req.body || {}),
          });
        } catch (error) {
          fail(res, 400, error);
        }
      });
      r.delete('/projects/:id/viewport-checks/:checkId', (req, res) => {
        try {
          res.json({
            data: removeUiDesignViewportCheck(
              userIdOf(req),
              String(req.params.id),
              String(req.params.checkId),
            ),
          });
        } catch (error) {
          fail(res, 400, error);
        }
      });
      r.post('/projects/:id/audit', (req, res) => {
        try {
          res.json({ data: auditUiDesignProject(userIdOf(req), String(req.params.id)) });
        } catch (error) {
          fail(res, 400, error);
        }
      });
    });
  },
};

export { uiDesignWorkbenchModule };
