import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('智造设计独立模式', () => {
  it('简单模式楼层与对象操作处理函数齐全，空楼层不会被隐藏', () => {
    const source = read('./DesignStudioWorkbench.vue');

    expect(source).toContain('function addSimpleFloor');
    expect(source).toContain('function removeSimpleFloor');
    expect(source).toContain('function nudgeSimpleSelection');
    expect(source).toContain('const canDeleteSimpleSelection');
    expect(source).toContain('function deleteSimpleSelection');
    expect(source).not.toContain('planWalls(floor.id).length > 0 || floor.id === state.floor');
  });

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

  it('工作台聚焦住宅建筑设计，并明确评审边界', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const model = read('../components/design-studio/designStudioModel.ts');

    expect(source).toContain('智造设计');
    expect(source).toContain('住宅建筑设计');
    expect(source).not.toContain('机械设计');
    expect(source).not.toContain('<MechanicalDrawing');
    expect(source).toContain("domain: 'architecture'");
    expect(model).toContain('建筑空间');
    expect(source).toContain('演示模型');
    expect(source).toContain('非施工依据');
    expect(source).toContain('DesignStudioAssistant');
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

  it('提供真实可用的完整线稿 SVG / PNG 导出，下载菜单不展示未跑通格式', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const model = read('../components/design-studio/designStudioModel.ts');
    const plan = read('../components/design-studio/DesignStudioPlan.vue');

    expect(source).toContain('downloadPlanSvg');
    expect(source).toContain('capturePng');
    expect(source).toContain('downloadProjectSnapshot');
    expect(model).toContain('buildProjectSnapshot');
    expect(model).toContain('createPlanSvg');
    expect(plan).toContain('function captureSvg');
    expect(plan).toContain('SVG_EXPORT_STYLE_PROPS');
    expect(plan).toContain('defineExpose({ resetView, focusTarget, deleteSelection, nudgeSelection, captureSvg, captureGeometryAssets })');
    expect(source).toContain('function currentRenderedPlanSvg');
    expect(source).toContain('rasterizeLineArtSvg(currentRenderedPlanSvg()');
    expect(source).toContain('command="png"');
    expect(source).toContain('command="jpg"');
    expect(source).toContain('command="lineart"');
    expect(source).not.toContain('command="plan"');
    expect(source).not.toContain('command="dxf-plan"');
    expect(source).not.toContain('command="site-svg"');
    expect(source).not.toContain('command="site-dxf"');
    expect(source).not.toContain('command="drawing-package"');
    expect(source).not.toContain('command="drawing-print"');
    expect(source).not.toContain('command="drawing-pdf"');
    expect(source).not.toContain('command="snapshot"');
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
    expect(plan).toContain('EditableLineArt');
    expect(plan).toContain('startWallDrag');
    expect(plan).toContain('startOpeningDrag');
    expect(plan).toContain('moveOpeningTo');
    expect(plan).toContain("emit('edit-request', 'wall')");
    expect(source).toContain('onWorkspaceKeydown');
    expect(source).toContain("key === 'z'");
    expect(source).toContain('historyStateKey');
    expect(source).toContain('function resetHistory');
    expect(source).toContain('function commitEdit');
    expect(source).toContain('history.value.slice(0, -1)');
    expect(source).toContain('patchWallCenter');
    expect(source).toContain('patchOpeningCenter');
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
    expect(matcher).toContain('本地模板');
    expect(matcher).toContain('localTemplateImageUrl');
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
    expect(source).toContain('@site-changed="onSiteChanged"');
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

  it('历史图集模块保留，但工作台下载菜单不再暴露未跑通的图集/打印入口', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const pkg = read('../components/design-studio/designStudioDrawingPackage.ts');

    expect(source).not.toContain('command="drawing-print"');
    expect(source).not.toContain('command="drawing-package"');
    expect(source).not.toContain('command="drawing-pdf"');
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

  it('主卧品质样片接入现有 3D 视图：建筑收口、室内摄影光、布料与 2K 墙面', () => {
    const workbench = read('./DesignStudioWorkbench.vue');
    const scene = read('../components/design-studio/DesignStudioScene.vue');
    const quality = read('../components/design-studio/designStudioQualitySlice.ts');

    expect(workbench).toContain("key: 'quality' as const, label: '品质'");
    expect(workbench).toContain('state.roomId = current.roomId');
    expect(workbench).toContain("rightTab.value = 'showcase'");
    expect(scene).toContain('rebuildQualityBedroom');
    expect(scene).toContain('qualityBedroomGroup');
    expect(scene).toContain('painted_plaster_wall_diff_2k.jpg');
    expect(scene).toContain('品质样板间');
    expect(quality).toContain('buildQualityRoomShell');
    expect(quality).toContain('buildQualityBedroomAccessories');
    expect(quality).toContain('RectAreaLight');
    expect(quality).toContain('curtainPanel');
    expect(quality).toContain('addBedsideLamp');
    expect(workbench).toContain('saveCurrentShowcaseLayout');
    expect(workbench).toContain('applyShowcaseWallColor');
    expect(workbench).toContain('patchSelectedProduct');
    expect(workbench).toContain('startProductReconstruction');
    expect(workbench).toContain("'/plugin/clip-mode/3d/jobs'");
    expect(workbench).toContain('setFurnitureProduct(item.id');
    expect(scene).toContain('GLTFExporter');
    expect(scene).toContain('OrthographicCamera');
  });

  it('三维楼层、楼板和坡屋顶从真实墙网与层高派生，不再拼硬编码悬浮盒', () => {
    const workbench = read('./DesignStudioWorkbench.vue');
    const scene = read('../components/design-studio/DesignStudioScene.vue');

    expect(workbench).toContain('preset: activePresetName()');
    expect(workbench).toContain('function resolveWorkspacePreset');
    expect(workbench).toContain("firstFloorWalls.some((wall) => wall.id.startsWith('cy-'))");
    expect(workbench).toContain('preset: saved.preset ===');
    expect(scene).toContain('walkBaseOf(floorId) - 0.09');
    expect(scene).toContain('const singleFloor = allFloorIds().includes(props.presentation)');
    expect(scene).toContain('const topWalledFloor');
    expect(scene).toContain('const eaveY = walkBaseOf(topWalledFloor)');
    expect(scene).toContain('const roofRise = Math.min(1.75');
    expect(scene).toContain('flatRoof.userData.kind = \'roof\'');
    expect(scene).toContain('allFloorIds().includes(props.presentation)');
    expect(scene).toContain('const singleFloorView = allFloorIds().includes(props.presentation)');
    expect(scene).not.toContain('const roofRidgeY = 5.95');
    expect(scene).not.toContain('const slabY = 3.14');
    expect(scene).not.toContain('const railingY = 3.23');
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

  it('三维视口双击对象进入检查器编辑，家具选择不被静态对象表拦截', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const scene = read('../components/design-studio/DesignStudioScene.vue');

    expect(scene).toContain('function onDoubleClick');
    expect(scene).toContain("emit('edit-request', id)");
    expect(scene).toContain('focusObject(hit)');
    expect(source).toContain('@edit-request="onSceneEditRequest"');
    expect(source).toContain('const furniture = findFurnitureItem(objectId)');
    expect(source).toContain('rightTab.value = \'inspector\'');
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

  it('全屋漫游从玄关出发，门扇使用平滑开合动画且未完全打开前不可穿行', () => {
    const scene = read('../components/design-studio/DesignStudioScene.vue');
    const workbench = read('./DesignStudioWorkbench.vue');
    const motion = read('../components/design-studio/designStudioDoorMotion.ts');

    expect(workbench).toContain('全屋漫游');
    expect(workbench).toContain('function enterWholeHouseTour');
    expect(workbench).toContain("room.roomId === 'entry'");
    expect(scene).toContain('updateDoorAnimations');
    expect(scene).toContain('doorIsPassable(entry.progress)');
    expect(scene).toContain('easeDoorOpening(entry.progress)');
    expect(motion).toContain('DOOR_OPEN_SECONDS');
    expect(motion).toContain('Math.exp');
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

  it('机械设计不混入住宅智造设计工作台，右侧按任务拆分', () => {
    const source = read('./DesignStudioWorkbench.vue');

    expect(source).not.toContain('机械工程图 SVG');
    expect(source).not.toContain('机械零件 DXF');
    expect(source).not.toContain('v-for="domain in DESIGN_DOMAINS"');
    expect(source).toContain('rightTab === \'layout\'');
    expect(source).toContain('rightTab === \'site\'');
    expect(source).toContain('rightTab === \'quality\'');
    expect(source).toContain('rightTab === \'assistant\'');
    expect(source).toContain('selectTreeItem(item)');
  });

  it('楼层切换同步选中当前层房间，动态房间选择与 2D 使用同一 ID', () => {
    const source = read('./DesignStudioWorkbench.vue');

    expect(source).toContain('const FLOOR_OPTIONS = computed(() => floorModels().map((floor)');
    expect(source).not.toContain('planWalls(floor.id).length > 0 || floor.id === state.floor');
    expect(source).toContain('function applyFloorContext');
    expect(source).toContain('planRoomPolygons(floor)[0]');
    expect(source).toContain('state.selectedObjectId = planRoom.roomId');
    expect(source).toContain('name: roomDisplayName(room.roomId, room.name)');
    expect(source).toContain('selectPlanRoom(roomId)');
    expect(source).toContain("rightTab.value = 'inspector'");
  });

  it('布局交互：左右面板可收起恢复、窄屏抽屉锚定工作区、空选择有明确引导', () => {
    const source = read('./DesignStudioWorkbench.vue');

    expect(source).toContain("'is-tree-collapsed': !leftOpen");
    expect(source).toContain("'is-inspector-collapsed': !rightOpen");
    expect(source).toContain(':aria-expanded="leftOpen"');
    expect(source).toContain(':aria-expanded="rightOpen"');
    expect(source).toContain('function onViewportResize');
    expect(source).toContain('grid-template-columns: var(--ds-tree-width) minmax(0, 1fr) var(--ds-right-width)');
    expect(source).toContain('position: relative;');
    expect(source).toContain('ds-empty-inspector');
    expect(source).toContain('未选择对象');
  });

  it('移动端 2D 拖动不弹侧栏：点选只高亮，编辑入口显式打开底部抽屉', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const plan = read('../components/design-studio/DesignStudioPlan.vue');

    expect(plan).toContain('if (wallDrag)');
    expect(plan).toContain("emit('pick', 'wall', wallDrag.id)");
    expect(plan).toContain('plan-hit-wall');
    expect(plan).not.toContain('@click.stop="selectWall');
    expect(plan).toContain('if (suppressClick)');
    expect(source).toContain('isMobileWorkspace');
    expect(source).toContain('if (!isMobileWorkspace.value) rightOpen.value = true');
    expect(source).toContain('ds-selection-chip-edit');
    expect(source).toContain('openSelectionInspector');
    expect(source).toContain('ds-mobile-backdrop');
    expect(source).toContain('transform: translateY(102%)');
  });

  it('浏览 / 编辑分层：双击进入、Esc 退出、框选墙体与移动端双指手势', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const plan = read('../components/design-studio/DesignStudioPlan.vue');

    expect(plan).toContain('editMode?: boolean');
    expect(plan).toContain("emit('exit-edit')");
    expect(plan).toContain('function requestEditAt');
    expect(plan).toContain('function startMarquee');
    expect(plan).toContain('function segmentIntersectsWorldRect');
    expect(plan).toContain('data-testid="plan-marquee"');
    expect(plan).toContain('function onGesturePointerDown');
    expect(plan).toContain('function updatePinchGesture');
    expect(plan).toContain('function onWindowSpaceDown');
    expect(plan).toContain('function nudgeSelection');
    expect(plan).toContain('is-browse-mode');
    expect(plan).toContain("emit('selection-change'");
    expect(source).toContain('function enterPlanEditMode');
    expect(source).toContain('function exitPlanEditMode');
    expect(source).toContain('const mobileEditFocus');
    expect(source).toContain('function detectMobileWorkspace');
    expect(source).toContain('/Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i');
    expect(source).toContain("'is-mobile-runtime': isMobileWorkspace");
    expect(source).toContain('class="ds-mobile-ai-top"');
    expect(source).toContain("simpleWorkspace === 'lineart'");
    expect(source).toContain('@click="toggleRightPanel"');
    expect(source).not.toContain('属性 / AI');
    expect(source).toContain(':edit-mode="planEditing"');
    expect(source).toContain('@exit-edit="exitPlanEditMode"');
    expect(source).toContain('@selection-change="onPlanSelectionChange"');
    expect(source).toContain('ds-mobile-edit-done');
    expect(source).toContain('title="退出编辑，返回图纸"');
    expect(source).toContain('ds-mobile-edit-tools');
    expect(source).toContain('nudgePlanSelection');
    expect(source).toContain("event.key === 'Escape' && planEditMode.value");
    expect(source).toContain('@media (orientation: landscape) and (max-height: 600px)');
    expect(source).toContain('.ds-lightbox.is-mobile-edit .ds-mobile-edit-tools');
    expect(source).toContain('right: calc(env(safe-area-inset-right, 0px) + 12px)');
    expect(source).toContain('transform: translateY(-50%)');
  });

  it('2D 工具栏提供图片转线稿：先预览再确认应用，不直接覆盖当前项目', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const dialog = read('../components/design-studio/DesignStudioRasterLineArt.vue');
    const lineArt = read('../components/design-studio/designStudioRasterLineArt.ts');

    expect(source).toContain('图片转线稿');
    expect(source).toContain('ds-image-to-line-mobile');
    expect(source).toContain('ds-mobile-planbar');
    expect(source).toContain('mobile-lineart-cta');
    expect(source).toContain('setPlanToolFromMobile');
    expect(source).toContain('handleMobilePlanMore');
    expect(source).toContain('<DesignStudioRasterLineArt');
    expect(source).toContain('applyRasterLineArt');
    expect(dialog).toContain('上传整栋房屋的平面图片');
    expect(dialog).toContain('align-center');
    expect(dialog).toContain(':global(.el-overlay-dialog:has(.ds-raster-dialog))');
    expect(dialog).toContain('vectorizeRasterFloorplan');
    expect(dialog).toContain('createLocalFloorplanLineArt');
    expect(dialog).toContain('2D 线稿预览');
    expect(dialog).toContain('下载 SVG');
    expect(dialog).toContain('应用到 2D 平面');
    expect(dialog).toContain('设为 2D 描图底图');
    expect(dialog).toContain('apply-underlay');
    expect(lineArt).toContain('rasterRectsToSolvedRooms');
    expect(lineArt).toContain('buildRasterLineArtFloors');
    expect(source).toContain('trace-underlay');
    expect(source).toContain('applyRasterLineArtUnderlay');
    expect(source).toContain('clearRasterTraceUnderlay');
  });

  it('提示词工作台移动端使用选项侧栏，主区域保留提示词与生图操作', () => {
    const prompt = read('../components/design-studio/PromptJsonStudio.vue');

    expect(prompt).toContain('class="ps-mobile-options"');
    expect(prompt).toContain('class="ps-config-backdrop"');
    expect(prompt).toContain(":class=\"{ 'is-mobile-open': mobileConfigOpen }\"");
    expect(prompt).toContain('class="ps-mobile-config-head"');
    expect(prompt).toContain('.ps-config.is-mobile-open');
    expect(prompt).toContain('.ps-config .ps-field-grid');
    expect(prompt).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(prompt).toContain('transform: translateX(102%)');
    expect(prompt).not.toContain('order: -1;');
    expect(prompt).toContain('order: 0;');
  });

  it('设计 AI 优先复用天材一问一答连接器，缺少配置时回退普通模型', () => {
    const assistant = read('../components/design-studio/DesignStudioAssistant.vue');
    expect(assistant).toContain("preset_key === 'tiancai-web'");
    expect(assistant).toContain("model_id === 'gpt-5-mini'");
    expect(assistant).toContain('a_builtin_web_connector_agent');
    expect(assistant).toContain('一问一答');
    expect(assistant).toContain('继续使用当前普通模型');
  });

  it('P0 提示词收口：表达阶段只保留提示词 JSON，不再摆放三个空壳入口', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const expression = read('../components/design-studio/DesignStudioExpressionCenter.vue');
    const promptStudio = read('../components/design-studio/PromptJsonStudio.vue');
    const lineArt = read('../components/design-studio/designStudioLineArtExport.ts');

    expect(source).toContain('DesignStudioExpressionCenter');
    expect(source).toContain("stage === 'plan'");
    expect(source).toContain("stage === 'express'");
    expect(source).toContain("stage === 'deliver'");
    expect(source).toContain('openExpression');
    expect(source).toContain('captureExpressionViewport');
    expect(source).not.toContain('AI 效果图 · 线稿转照片级');
    expect(source).not.toContain('aiRenderOpen');
    expect(expression).toContain('提示词 JSON');
    expect(source).toContain('提示词 JSON');
    expect(expression).toContain("initialKind: 'prompt-pack'");
    expect(expression).not.toContain("label: '工程线稿'");
    expect(expression).not.toContain("label: '风格化 2D'");
    expect(expression).not.toContain("label: '3D 效果图'");
    expect(expression).toContain('display: none;');
    expect(promptStudio).toContain('class="ps-topbar"');
    expect(promptStudio).not.toContain('class="ps-head"');
    expect(source).not.toContain("openExpression('line-art')");
    expect(source).not.toContain("openExpression('stylized-2d')");
    expect(source).not.toContain("openExpression('render-3d')");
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

  it('提示词 JSON 接入一键生图，缺模型时引导用户填写 Token 或登录订阅', () => {
    const promptStudio = read('../components/design-studio/PromptJsonStudio.vue');
    const api = read('../components/design-studio/designPromptImageApi.ts');

    expect(promptStudio).toContain('一键生图');
    expect(promptStudio).toContain('generateImageOneClick');
    expect(promptStudio).toContain('API Token');
    expect(promptStudio).toContain('需要配置生图模型');
    expect(promptStudio).toContain('生图结果');
    expect(promptStudio).toContain('order: 0');
    expect(api).toContain('/design/prompt-image/options');
    expect(api).toContain('/design/prompt-image/generate');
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

  it('简单模式只保留线稿与提示词 JSON，专业模式由管理员开关控制', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const quickStart = read('../components/design-studio/DesignStudioQuickStart.vue');
    expect(source).toContain('ds-simple-switch');
    expect(source).toContain("simpleWorkspace = ref<'lineart' | 'prompt'>('lineart')");
    expect(source).toContain('designStudioProEnabled');
    expect(source).toContain('专业模式需管理员在后台开启');
    expect(source).toContain('getLocalTemplateEditable');
    expect(source).toContain('buildRemoteEditableSnapshot');
    expect(source).not.toContain('去生成效果图');
    expect(quickStart).toContain('本地模板');
    expect(quickStart).not.toContain('qs-source-switch');
    expect(quickStart).not.toContain('小筑图库');
  });

  it('线稿页在自己的面板生成两步图片，并自动导出当前线稿', () => {
    const source = read('./DesignStudioWorkbench.vue');
    expect(source).toContain('generateSimpleLineartImage(\'stylized-2d\')');
    expect(source).toContain('generateSimpleLineartImage(\'render-3d\')');
    expect(source).toContain('simplePlanEffect');
    expect(source).toContain('请先为当前楼层生成平面效果图，完整房屋图会基于它继续生成');
    expect(source).toContain('rasterizeLineArtSvg');
    expect(source).toContain('已按当前完整线稿自动生成 ${format.toUpperCase()}');
  });

  it('平面效果图不混用建筑外观预设，生成结果按项目、revision 与楼层绑定', () => {
    const source = read('./DesignStudioWorkbench.vue');
    expect(source).toContain('buildHouseRenderPrompt');
    expect(source).not.toContain("kind === 'render-3d' ? { stylePreset: 'modern-villa' as const } : {}");
    expect(source).toContain('floorAreaM2: simplePlanNetArea.value');
    expect(source).toContain('roomInventory: hasStructuredPlan ? simpleRoomInventory.value : []');
    expect(source).toContain('projectId: binding.projectId');
    expect(source).toContain('floorId: binding.floorId');
    expect(source).toContain('img.projectId === project.id');
    expect(source).toContain('img.floorId === currentFloorId.value');
    expect(source).toContain('img.drawingKey === currentDrawingKey.value');
    expect(source).toContain('drawingKey: binding.drawingKey');
    expect(source).toContain('currentGeneratedImages');
    expect(source).toContain('historicalGeneratedImages');
    expect(source).toContain('restoreSimplePlanEffect');
    expect(source).toContain('canUseAsPlanEffectBaseline');
    expect(source).toContain('/design/gallery?projectId=');
    expect(source).toContain("api.post<any>('/design/gallery'");
    expect(source).toContain('api.delete(`/design/gallery/');
  });

  it('图生图参考线稿保留家具轮廓、尺寸、朝向与位置，并把清单传给模型', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const plan = read('../components/design-studio/DesignStudioPlan.vue');

    expect(plan).toContain(':transform="furnitureTransform(item)"');
    expect(plan).toContain(':data-furn-kind="item.kind"');
    expect(plan).toContain(':width="item.w"');
    expect(plan).toContain('.plan-furniture [data-furn-id].is-kind-seating');
    expect(plan).toContain('return `translate(${centerX} ${screenY(centerY)}) rotate(${-item.rotation})`');
    expect(source).toContain('const simpleFurnitureInventory = computed');
    expect(source).toContain('当前平面已有 ${simpleFurnitureInventory.value.length} 件家具与设备');
    expect(source).toContain('不得删掉、合并或换成其他布局');
    expect(source).toContain('furnitureFact');
  });

  it('平面效果图提示词写入具体方位，右侧面板不暴露内部输入与调试摘要', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const narrative = read('../components/design-studio/designStudioPlanNarrative.ts');

    expect(source).toContain('buildPlanSpatialNarrative');
    expect(source).toContain('const simpleSpatialNarrative = computed');
    expect(source).toContain('输入图真实布局（图面上北下南、左西右东');
    expect(source).not.toContain('ds-simple-input-list');
    expect(source).not.toContain('ds-simple-input-row');
    expect(source).not.toContain('已写入提示词的楼层与方位约束');
    expect(source).not.toContain('ds-simple-layout-note');
    expect(source).not.toContain('simplePlanEffectInputLabel');
    expect(source).not.toContain('simpleBuildingConstraintLabel');
    expect(source).not.toContain('simpleLayoutPromptSummary');
    expect(source).toContain('generationInputLabel');
    expect(source).toContain('simpleLineArtInputDetail');
    expect(source).toContain('isKnownTextOnlyGeneratedModel');
    expect(source).toContain('!isKnownTextOnlyGeneratedModel(img.model)');
    expect(narrative).toContain('图面上方为北、下方为南、左侧为西、右侧为东');
    expect(narrative).toContain('不得增减、合并、改名或调换位置');
  });

  it('路径 B：模型参考图保留房间名与家具的干净户型线稿，前端直接展示模型原图不再合成', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const plan = read('../components/design-studio/DesignStudioPlan.vue');
    expect(source).toContain('captureGeometryAssets');
    expect(source).toContain('currentSimpleGeometryAssets');
    expect(source).toContain('buildDesignGeometryConditions');
    expect(source).not.toContain('composeGeometryLockedPlan');
    expect(source).not.toContain('saveDesignCompositeImage');
    expect(source).toContain('const exportedReferenceSvg = geometry.cleanPlanSvg;');
    expect(source).toContain('cleanPlanSvg: geometry.cleanPlanSvg');
    expect(source).not.toContain('squareDesignPlanSvg(currentRenderedPlanSvg())');
    expect(source).toContain('rasterize(exportedReferenceSvg)');
    expect(source).toContain("strength: kind === 'stylized-2d' && geometryAssets ? 0.8 : undefined");
    expect(source).toContain('buildDesignGeometryPayload');
    expect(source).toContain('geometry: geometryAssets ? buildDesignGeometryPayload(geometryAssets) : undefined');
    expect(source).toContain('lineworkSvg: geometry.lineworkSvg');
    expect(source).toContain('const url = result.data.images[0].url;');
    expect(source).toContain('buildDesignRenderPromptJson(geometryAssets.conditions)');
    expect(source).toContain('查看参考线稿');
    expect(source).toContain('openReferencePreview');
    expect(source).toContain('const currentProjectFloorImages = computed');
    expect(source).toContain('img.projectId === project.id && img.floorId === currentFloorId.value');
    expect(source).toContain('historyExpanded.value ? historicalGeneratedImages.value : currentGeneratedImages.value');
    expect(source).toContain('watch([() => project.id, currentFloorId, currentDrawingKey]');
    expect(source).not.toContain('房间功能与方位（必须按图对应位置保留）');
    expect(plan).toContain('captureGeometryAssets(): PlanGeometryAssets | null');
    expect(plan).toContain('stripPlanAnnotations(cleanPlan, { keepRoomNames: true })');
    expect(plan).toContain("const cleanPlanSvg = finalizeGeometrySvg(cleanPlan, square, { background: '#ffffff' })");
    expect(plan).toContain("keepOnlyPlanGroups(linework, ['.plan-walls', '.plan-jambs', '.plan-windows', '.plan-doors'])");
    expect(plan).toContain("const lineworkSvg = finalizeGeometrySvg(linework, square, { background: '#ffffff' })");
    expect(plan).toContain("'.plan-room-name'");
    expect(plan).toContain("'.plan-room-area'");
    expect(plan).toContain("'.plan-dimensions'");
    expect(plan).toContain('geometryRoomColor(index)');
  });

  it('生成图查看弹窗支持效果图与当前楼层线稿左右对比', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const closeStart = source.indexOf('function closeGalleryViewer');
    const closeEnd = source.indexOf('async function setGalleryViewerMode');
    const closeSource = source.slice(closeStart, closeEnd);

    expect(source).toContain("galleryViewerMode = ref<'image' | 'compare'>('image')");
    expect(source).toContain('@click="setGalleryViewerMode(\'compare\')"');
    expect(source).toContain('async function currentReferenceLineArtDataUrl');
    expect(source).toContain('class="ds-gen-viewer-compare-grid"');
    expect(source).toContain('当前线稿');
    expect(source).toContain('平面效果图');
    expect(source).toContain('grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(source).toContain('@media (max-width: 860px)');
    expect(source).toContain('grid-template-columns: 1fr;');
    expect(source).toContain('@click="openGalleryViewer(img)"');
    expect(closeSource).toContain('galleryViewer.value = null;');
    expect(closeSource).not.toContain('closeGalleryViewer();');
    expect(source).toContain('if (galleryViewer.value || referencePreviewSrc.value)');
    expect(source).toContain("if (galleryViewer.value) closeGalleryViewer();");
    expect(source).toContain("if (referencePreviewSrc.value) referencePreviewSrc.value = '';");
  });

  it('线稿工程支持自有格式导出与原样导入', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const format = read('../components/design-studio/designStudioLineArtFormat.ts');

    expect(source).toContain('command="lineart"');
    expect(source).toContain('downloadDesignLineArt');
    expect(source).toContain('onLineArtImportChange');
    expect(source).toContain('restoreFloorModels(document.floors)');
    expect(source).toContain('restorePlan(document.plan)');
    expect(source).toContain('restoreFurniture(document.furniture)');
    expect(format).toContain('yanzhi.design.lineart');
    expect(format).toContain('parseDesignLineArt');
  });

  it('本地模板下载使用后只生成未保存草稿，管理员可修订公共模板而普通用户不能', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const api = read('../components/design-studio/designStudioFloorplanApi.ts');
    const quickStart = read('../components/design-studio/DesignStudioQuickStart.vue');

    expect(source).toContain('templateOrigin?: TemplateOrigin');
    expect(source).toContain('function startTemplateDraft');
    expect(source).toContain('已下载使用「${record.name}」：右侧进入未保存草稿');
    expect(source).toContain('公共模板保持不变');
    expect(source).toContain('async function restoreTemplateOrigin');
    expect(source).toContain('已恢复模板「${origin.name}」');
    expect(source).toContain('本次恢复可撤销');
    expect(source).toContain('v-if="state.templateOrigin"');
    expect(source).toContain('command="restore-template"');
    expect(source).toContain('state.projectId = DRAFT_ID');
    expect(source).toContain('resetHistory();');
    expect(source).toContain('gallery?.svg || currentRenderedPlanSvg()');
    expect(source).toContain('currentRenderedPlanSvg()');
    expect(source).toContain("runExport(command)");
    expect(source).toContain('const canEditTemplates = computed');
    expect(source).toContain('v-if="canEditTemplates && state.templateOrigin.editable"');
    expect(source).toContain('v-if="canEditTemplates && state.templateOrigin.hasOverride"');
    expect(source).toContain('async function saveTemplateOverride');
    expect(source).toContain('async function resetTemplateToSource');
    expect(source).toContain('const built = editable.override');
    expect(source).toContain('editable.override.plan as PlanSnapshot');
    expect(api).toContain('getLocalTemplateEditable');
    expect(api).toContain('saveLocalTemplateOverride');
    expect(api).toContain('resetLocalTemplateOverride');
    expect(quickStart).toContain('下载使用');
    expect(quickStart).toContain('右侧生成未保存草稿');
  });

  it('左侧模板列表回传当前模板来源并高亮选中的卡片', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const quickStart = read('../components/design-studio/DesignStudioQuickStart.vue');
    expect(source).toContain(':selected-source-key="state.templateOrigin?.sourceKey || \'\'"');
    expect(quickStart).toContain("'is-selected': selectedSourceKey === item.sourceKey");
    expect(quickStart).toContain(':aria-pressed="selectedSourceKey === item.sourceKey"');
    expect(quickStart).toContain('class="qs-selected-mark"');
  });

  it('模板 Banana 图进入右侧平面效果图结果区且不可删除，不冒充本地模板缩略图', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const quickStart = read('../components/design-studio/DesignStudioQuickStart.vue');
    const matcher = read('../components/design-studio/DesignStudioPlanMatcher.vue');
    const syncStart = source.indexOf('function syncTemplatePlanEffectImages');
    const syncEnd = source.indexOf('if (state.templateOrigin) syncTemplatePlanEffectImages');
    const syncSource = source.slice(syncStart, syncEnd);

    expect(source).toContain('generatedPlanImageUrls?: string[]');
    expect(source).toContain('function drawingKeyForFloor');
    expect(syncSource).toContain("label: '平面效果图'");
    expect(syncSource).toContain("model: 'nano-banana'");
    expect(syncSource).toContain('id: `${TEMPLATE_EFFECT_ID_PREFIX}${origin.sourceKey}:${floorId}`');
    expect(syncSource).toContain('sourceRevision: project.revision');
    expect(syncSource).toContain('projectId: project.id');
    expect(syncSource).toContain('floorId,');
    expect(syncSource).toContain('drawingKey: drawingKeyForFloor(floorId)');
    expect(syncSource).toContain('canDelete: false');
    expect(syncSource).not.toContain('saveGalleryImage');
    expect(source).toContain("if (img.canDelete === false)");
    expect(source).toContain("showNotice('模板预生成图片不可删除')");
    expect(quickStart).toContain("return Array.isArray(item.planImageUrls) ? (item.planImageUrls[0] || '') : '';");
    expect(quickStart).not.toContain('generatedPlanImageUrls');
    expect(matcher).toContain(':src="localTemplateImageUrl(record.planImageUrls[0])"');
    expect(matcher).not.toContain('previewPlanUrl');
  });

  it('Web 多用户模式下生成图预览与下载使用统一媒体鉴权地址', () => {
    const source = read('./DesignStudioWorkbench.vue');
    const prompt = read('../components/design-studio/PromptJsonStudio.vue');
    const expression = read('../components/design-studio/DesignStudioExpressionCenter.vue');
    expect(source).toContain('withMediaAuthQuery');
    expect(source).toContain(':src="authMediaUrl(img.src)"');
    expect(source).toContain('anchor.href = authMediaUrl(img.src)');
    expect(prompt).toContain('withMediaAuthQuery');
    expect(prompt).toContain(':src="authMediaUrl(imageResult.image.url)"');
    expect(prompt).toContain(':href="authMediaUrl(imageResult.image.url)"');
    expect(expression).toContain(':src="authMediaUrl(resultImages[0])"');
  });
});
