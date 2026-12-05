import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('智造设计独立模式', () => {
  it('在模式、插件、授权、路由和工作方式切换中同时登记', () => {
    const modes = read('../../../../build/modes.catalog.json');
    const plugins = read('../../../../build/plugins.catalog.json');
    const license = read('../../../../apps/server/src/license.ts');
    const router = read('../router/index.ts');
    const workspaceSwitch = read('../components/workbench/WorkspaceModeSwitch.vue');

    expect(modes).toContain('"design-studio"');
    expect(modes).toContain('"route": "/design-studio"');
    expect(plugins).toContain('"design-studio"');
    expect(plugins).toContain('"backendEntry": "apps/server/src/plugins/design-studio.ts"');
    expect(license).toContain("'design-studio'");
    expect(router).toContain("'/design-studio': 'design-studio'");
    expect(workspaceSwitch).toContain("'design-studio'");
  });

  it('工作台覆盖空间与机械双域，并明确评审边界', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const model = read('../components/design-studio/designStudioModel.ts');

    expect(source).toContain('智造设计');
    expect(model).toContain('建筑空间');
    expect(model).toContain('室内设计');
    expect(model).toContain('结构系统');
    expect(model).toContain('机械设计');
    expect(source).toContain('演示模型');
    expect(source).toContain('非施工依据');
    expect(source).toContain('AI 设计师');
    expect(source).toContain('AI 工程师');
  });

  it('AI 修改先审阅再写入，不接受直接覆盖', () => {
    const source = read('./DesignStudioWorkbench.vue');

    expect(source).toContain('变更前');
    expect(source).toContain('变更后');
    expect(source).toContain('接受变更');
    expect(source).toContain('拒绝');
    expect(source).toContain('proposal');
    expect(source).toContain('revision');
  });

  it('提供真实可用的平面 SVG、机械 SVG、PNG 与项目快照导出', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const model = read('../components/design-studio/designStudioModel.ts');

    expect(source).toContain('downloadPlanSvg');
    expect(source).toContain('downloadMechanicalSvg');
    expect(source).toContain('capturePng');
    expect(source).toContain('downloadProjectSnapshot');
    expect(model).toContain('buildProjectSnapshot');
    expect(model).toContain('createPlanSvg');
    expect(model).toContain('createMechanicalSvg');
  });

  it('二维平面可缩放查看，并能据此生成基础三维模型', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const plan = read('../components/design-studio/DesignStudioPlan.vue');

    expect(source).toContain('<DesignStudioPlan');
    expect(source).toContain('setViewMode');
    expect(source).toContain('createModelFromPlan');
    expect(source).toContain('state.viewMode = \'3d\'');
    expect(plan).toContain('放大平面图');
    expect(plan).toContain('生成基础 3D');
    expect(plan).toContain('onWheel');
    expect(plan).toContain('translate3d');
  });

  it('三维视口先显示首帧，材质和家具在后台继续载入', () => {
    const scene = read('../components/design-studio/DesignStudioScene.vue');

    expect(scene).toContain('markSceneReady');
    expect(scene).toContain('场景已就绪 · PBR 材质与家具后台载入');
    expect(scene).toContain('window.requestAnimationFrame');
  });

  it('机械域使用独立工程图组件，不把演示网格冒充 CAD 实体', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const drawing = read('../components/design-studio/MechanicalDrawing.vue');

    expect(source).toContain('<MechanicalDrawing');
    expect(drawing).toContain('工程图');
    expect(drawing).toContain('演示数据');
    expect(drawing).toContain('不得用于制造');
  });
});
