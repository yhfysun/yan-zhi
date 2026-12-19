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
    const modeGroups = read('../components/workbench/mode-groups.ts');

    expect(modes).toContain('"design-studio"');
    expect(modes).toContain('"route": "/design-studio"');
    expect(plugins).toContain('"design-studio"');
    expect(plugins).toContain('"backendEntry": "apps/server/src/plugins/design-studio.ts"');
    expect(license).toContain("'design-studio'");
    expect(router).toContain("'/design-studio': 'design-studio'");
    expect(modeGroups).toContain("'design-studio'");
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
    expect(plan).toContain('stretchPlanToOutline');
    expect(plan).toContain('plan-outline-handle');
    expect(plan).toContain('startOutlineResize');
  });

  it('基地、院子与环境上下文参与检查器并进入项目快照', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const siteStore = read('../components/design-studio/designStudioSiteStore.ts');
    const contextStore = read('../components/design-studio/designStudioContextStore.ts');
    const panel = read('../components/design-studio/DesignStudioSitePanel.vue');

    expect(source).toContain('<DesignStudioSitePanel');
    expect(source).toContain('snapshotDesignSite()');
    expect(source).toContain('snapshotDesignSiteContext()');
    expect(source).toContain('restoreDesignSite(value.site)');
    expect(source).toContain('restoreDesignSiteContext(value.siteContext)');
    expect(siteStore).toContain('export function designSiteMetrics');
    expect(contextStore).toContain('export function designSiteContext');
    expect(panel).toContain('aria-label="基地与环境"');
    expect(panel).toContain('民俗偏好');
  });

  it('动态楼层贯穿切换器、持久化、启动恢复与楼层管理面板', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const panel = read('../components/design-studio/DesignStudioSitePanel.vue');

    expect(source).toContain('floors?: FloorModel[]');
    expect(source).toContain('snapshotFloorModels()');
    expect(source).toContain('restoreFloorModels(value.floors)');
    expect(source).toContain('syncFurnitureFloors()');
    expect(source).toContain('const FLOOR_OPTIONS = computed');
    expect(source).not.toContain('FLOOR_OPTIONS.slice(0, 2)');
    expect(source).toContain('onMounted');
    expect(source).toContain('restoreState({ ...state })');
    expect(panel).toContain('楼层管理');
    expect(panel).toContain('addFloor');
    expect(panel).toContain('removeFloor');
    expect(panel).toContain('updateFloor');
    expect(panel).toContain("emit('floors-changed'");
  });

  it('推荐图纸、网红案例和需求匹配接进工作台并直达外观', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const matcher = read('../components/design-studio/DesignStudioPlanMatcher.vue');

    expect(source).toContain('<DesignStudioPlanMatcher');
    expect(source).toContain('applyMatchedFloorplan');
    expect(source).toContain("state.presentation = 'exterior'");
    expect(matcher).toContain('推荐图纸');
    expect(matcher).toContain('网红案例');
    expect(matcher).toContain('匹配结果');
    expect(matcher).toContain('在线图库');
    expect(matcher).toContain('remoteFloorplanImageUrl');
    expect(matcher).toContain('matchDesignFloorplans');
    expect(matcher).toContain('套用并出外观');
    expect(source).toContain('showRemoteExterior');
  });

  it('非矩形基地轮廓可编辑并进入项目持久化', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const panel = read('../components/design-studio/DesignStudioSitePanel.vue');
    const editor = read('../components/design-studio/DesignStudioSiteOutlineEditor.vue');
    const zones = read('../components/design-studio/DesignStudioSiteZonesEditor.vue');

    expect(panel).toContain('<DesignStudioSiteOutlineEditor');
    expect(source).toContain('onBeforeSiteChange');
    expect(source).toContain('onSiteChanged');
    expect(editor).toContain('加顶点');
    expect(editor).toContain('startDrag');
    expect(editor).toContain('nudgePoint');
    expect(editor).toContain('setDesignSiteOutline');
    expect(panel).toContain('<DesignStudioSiteZonesEditor');
    expect(zones).toContain('setDesignSiteZoneRect');
    expect(zones).toContain('startDrag');
    expect(zones).toContain('恢复自动');
  });

  it('整套图集含目录、图框图签和直接打印入口', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const pkg = read('../components/design-studio/designStudioDrawingPackage.ts');

    expect(source).toContain('drawing-print');
    expect(source).toContain('printDrawingPackage');
    expect(pkg).toContain('图纸目录');
    expect(pkg).toContain('sheet-frame');
    expect(pkg).toContain('sheet-titleblock');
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
    expect(scene).toContain('modern_arm_chair_01_1k.gltf');
    expect(scene).toContain('modern_wooden_cabinet_1k.gltf');
    expect(scene).toContain('Television_01_1k.gltf');
    expect(scene).toContain('`models/polyhaven/${variant}/${variant}_1k.gltf`');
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
    expect(scene).toContain("walkBaseOf(props.floor)");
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

  it('T5 3D 场景按动态楼层注册表渲染，不再写死三层', () => {
    const scene = read('../components/design-studio/DesignStudioScene.vue');
    const sceneFloors = read('../components/design-studio/designStudioSceneFloors.ts');

    // 墙体/家具/碰撞/可见性都走注册表助手，而不是 floor1/2/3 字面量循环
    expect(scene).toContain('allFloorGroups()');
    expect(scene).toContain('allFloorIds()');
    expect(scene).toContain('floorGroupFor(');
    expect(scene).toContain('furnitureGroupFor(');
    expect(scene).toContain('dynamicShellFloorIds()');
    expect(scene).toContain('roofCapForFloor(');
    expect(scene).toContain('attachDynamicGroups()');
    expect(scene).toContain("./designStudioSceneFloors'");
    // 场景不应残留写死的三层墙网循环
    expect(scene).not.toContain("['floor1', 'floor2', 'floor3']");
    // 动态壳判定模块以注册表为唯一事实来源
    expect(sceneFloors).toContain('dynamicShellFloorIds');
    expect(sceneFloors).toContain('roofCapForFloor');
  });

  it('机械域使用独立工程图组件，不把演示网格冒充 CAD 实体', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const drawing = read('../components/design-studio/MechanicalDrawing.vue');

    expect(source).toContain('<MechanicalDrawing');
    expect(drawing).toContain('工程图');
    expect(drawing).toContain('演示数据');
    expect(drawing).toContain('不得用于制造');
  });

  it('P0 表达分层：方案/表达/交付独立，旧“线稿转照片级”弹窗已退出工作台', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const expression = read('../components/design-studio/DesignStudioExpressionCenter.vue');
    const lineArt = read('../components/design-studio/designStudioLineArtExport.ts');

    expect(source).toContain('DesignStudioExpressionCenter');
    expect(source).toContain("stage === 'plan'");
    expect(source).toContain("stage === 'express'");
    expect(source).toContain("stage === 'deliver'");
    expect(source).toContain('openExpression');
    expect(source).toContain('captureExpressionViewport');
    expect(source).not.toContain('AI 效果图 · 线稿转照片级');
    expect(source).not.toContain('aiRenderOpen');
    expect(expression).toContain('工程线稿');
    expect(expression).toContain('风格化 2D');
    expect(expression).toContain('3D 效果图');
    expect(expression).toContain('提示词包');
    expect(expression).toContain('buildDesignPromptPack');
    expect(expression).toContain('inferDesignPromptDraft');
    expect(expression).toContain('从需求匹配设置');
    expect(expression).toContain('promptOverride');
    expect(expression).toContain('@input="onPromptEdit"');
    expect(expression).toContain('svgToPngDataUrl');
    expect(expression).toContain('绑定 rev');
    expect(lineArt).toContain('createDesignLineArtSvg');
    expect(lineArt).toContain('elevationForFace');
  });

  it('P1 素材库：读取资产清单、展示真实缩略图与许可，并把参考图检索降为辅助入口', () => {
    const assets = read('../components/design-studio/DesignStudioAssets.vue');
    const manifest = read('../../../../apps/web/public/design-studio/asset-manifest.json');
    expect(assets).toContain('parseDesignAssetManifest');
    expect(assets).toContain('filterDesignAssets');
    expect(assets).toContain('真实素材库');
    expect(assets).toContain('asset-manifest.json');
    expect(assets).toContain('selected.source.license');
    expect(assets).toContain('找参考图');
    expect(manifest).toContain('"schema": "yanzhi.design.asset-manifest.v1"');
    expect(manifest).toContain('"models": 30');
    expect(manifest).toContain('"materials": 40');
    expect(manifest).toContain('"hdris": 6');
  });
});
