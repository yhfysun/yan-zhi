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
    // 底部信息条与顶部 head 信息重复且遮挡图纸（门窗表/尺寸链），已整条移除
    expect(plan).not.toContain('plan-foot');
    expect(plan).toContain('onWheel');
    expect(plan).toContain('translate3d');
  });

  it('三维视口先显示首帧，材质和家具在后台继续载入', () => {
    const scene = read('../components/design-studio/DesignStudioScene.vue');

    expect(scene).toContain('markSceneReady');
    expect(scene).toContain('场景已就绪 · PBR 材质与家具后台载入');
    expect(scene).toContain('window.requestAnimationFrame');
  });

  it('B3 家具库：模板目录 + 放置/删除处理器 + 场景增量同步', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const scene = read('../components/design-studio/DesignStudioScene.vue');
    const store = read('../components/design-studio/designStudioFurnitureStore.ts');

    expect(source).toContain('FURNITURE_TEMPLATES');
    expect(source).toContain('function addFromTemplate');
    expect(source).toContain('function removeSelectedFurniture');
    expect(source).toContain('家具库 · 点击放置');
    // store 提供 12 类参数化模板与增删接口
    expect(store).toContain('export const FURNITURE_TEMPLATES');
    expect(store).toContain('export function addFurniture');
    expect(store).toContain('export function removeFurniture');
    // 场景 refreshFurniture 支持增量：新增建组 / 删除清理
    expect(scene).toContain('已删除的家具：清理组与拾取注册');
    expect(scene).toContain('家具库放置');
  });

  it('B5 资产化：GLTF 家具管道 + 软体细节 + 光照升级', () => {
    const scene = read('../components/design-studio/DesignStudioScene.vue');

    // GLTF 管道：映射 → 懒加载缓存 → 按占地适配 → 失败回落参数化
    expect(scene).toContain('function furnitureModelSpec');
    expect(scene).toContain('function ensureGltfSource');
    expect(scene).toContain('function mountModelIntoEntry');
    expect(scene).toContain('GlamVelvetSofa.glb');
    expect(scene).toContain('SheenChair.glb');
    expect(scene).toContain('coffee_table_round_01');
    expect(scene).toContain('已使用参数化软体家具');
    // 软体细节：圆角靠垫/床品（RoundedBoxGeometry 组合）
    expect(scene).toContain('RoundedBoxGeometry');
    // 光照：软阴影 + 环境光增强
    expect(scene).toContain('PCFSoftShadowMap');
    expect(scene).toContain('sun.shadow.radius');
  });

  it('人眼行走视角：PointerLock + WASD + 墙体碰撞 + 点击切层瞬移', () => {    const scene = read('../components/design-studio/DesignStudioScene.vue');

    expect(scene).toContain('PointerLockControls');
    expect(scene).toContain('function enterWalk');
    expect(scene).toContain('function exitWalk');
    expect(scene).toContain('function walkBlocked');
    expect(scene).toContain('function tryMove');
    expect(scene).toContain('function updateWalk');
    expect(scene).toContain('buildWalkColliders');
    expect(scene).toContain("WALK_BASE[props.floor]");
    // 拖拽行走（触屏 / 拒锁）：单指拖动行走，双指拖动转视角
    expect(scene).toContain('walkPointers');
    expect(scene).toContain('双指拖动转视角');
    expect(scene).toContain('退出行走');
    // 切层：楼梯爬升触发时不瞬移（连续），UI 点击切层才瞬移机位
    expect(scene).toContain('楼梯爬升触发的切层不瞬移');
    expect(scene).toContain('jumpState');
    // 游戏化交互：E/点击开关门，家具顶可站立（跳上沙发/茶几）
    expect(scene).toContain('function toggleDoor');
    expect(scene).toContain('doorLeafRegistry');
    expect(scene).toContain('function groundAt');
    // 行走入口与提示 UI
    expect(scene).toContain('进入行走视角');
    expect(scene).toContain('walk-crosshair');
    // 碰撞体来源是场景墙体盒体（userData.kind），而不是写死坐标
    expect(scene).toContain("mesh.userData.kind !== 'wall'");
    expect(scene).toContain('furnitureFootprint');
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
