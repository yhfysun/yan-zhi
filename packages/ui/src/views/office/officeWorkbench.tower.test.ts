import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../../../../..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

describe('办公模式 7 Tab · 大楼与星系为独立模式', () => {
  it('办公模式内保留 7 Tab，大楼与星系不塞进办公侧栏', () => {
    const src = read('packages/ui/src/views/office/OfficeWorkbench.vue');
    for (const label of ['任务台', '文件编辑', '对话', '动态', '点子', '资料库']) {
      expect(src, `缺少办公模式内 tab：${label}`).toContain(`label: '${label}'`);
    }
    expect(src).not.toContain("label: '大楼'");
    expect(src).not.toContain("label: '星系'");
    // 独立模式路由与视图
    const router = read('packages/ui/src/router/index.ts');
    expect(router).toContain("path: '/tower'");
    expect(router).toContain("path: '/nebula'");
    const space = read('packages/ui/src/views/WorkforceSpace.vue');
    expect(space).toContain('OfficeSurfaces');
    expect(space).toContain("@switch-view=");
    expect(src).toContain('OfficeSurfaces');
  });

  it('大楼视图渲染 WorkforceTower，使用项目自带 VRM 与每层不同设施', () => {
    const surfaces = read('packages/ui/src/components/office/OfficeSurfaces.vue');
    expect(surfaces).toContain("surface === 'tower'");
    expect(surfaces).toContain('WorkforceTower');
    expect(surfaces).toContain("surface === 'nebula'");
    expect(surfaces).toContain('WorkforceNebula');
    const tower = read('packages/ui/src/components/office/WorkforceTower.vue');
    expect(tower).toContain('createWorkforceTowerScene');
    expect(tower).toContain('vrmBase:');
    const scene = read('packages/ui/src/utils/workforce-tower-scene.ts');
    expect(scene).toContain('sakurada_fumiriya.vrm');
    expect(scene).toContain('sendagaya_shino.vrm');
    expect(scene).toContain('VRMLoaderPlugin');
    expect(scene).toContain('J_Bip_C_Head');
    // 7 层室内设施各不相同
    expect(scene).toContain('serverRack');
    expect(scene).toContain('bookshelf');
    expect(scene).toContain('cabinet');
    expect(scene).toContain('whiteboard');
    expect(scene).toContain('frontLine');
  });

  it('主塔三段中心严格垂直对齐（不对偏心出挑，竖线平行不显歪）', () => {
    const scene = read('packages/ui/src/utils/workforce-tower-scene.ts');
    const segs = [...scene.matchAll(/\{ floors: \d+, width: TOWER_W[^}]*dx: ([-\d.]+), dz: ([-\d.]+) \}/g)];
    expect(segs).toHaveLength(3);
    for (const [, dx, dz] of segs) {
      expect(dx).toBe('0');
      expect(dz).toBe('0');
    }
  });

  it('人物行走步态由位移速度驱动、占位人有关节，转身平滑不平移', () => {
    const scene = read('packages/ui/src/utils/workforce-tower-scene.ts');
    expect(scene).toContain("import { towerWalkState } from './workforce-tower-walk'");
    expect(scene).toContain('chibiParts');
    expect(scene).not.toContain('Math.sin(t * 3.6 + phase)');
    expect(scene).not.toContain('Math.cos(t * 0.55 + (w.userData.phase || 0)) >= 0');
    // 挂载时覆盖 userData 不能丢掉 makeChibi 生成的关节引用（否则占位人纯平移）
    expect(scene).toContain('chibiParts: c.userData.chibiParts');
    expect(scene).toContain('chibiParts: copy.userData.chibiParts');
  });

  it('左侧楼层列表 hover 时高亮 3D 对应楼层，标签位于楼体左侧不遮挡', () => {
    const tower = read('packages/ui/src/components/office/WorkforceTower.vue');
    const scene = read('packages/ui/src/utils/workforce-tower-scene.ts');
    expect(tower).toContain('setHoverFloor');
    expect(tower).toContain('@mouseenter="setHover(f)"');
    expect(scene).toContain('setHoverFloor');
    expect(scene).toContain('hoverGroup');
    expect(scene).toContain('is-hover');
    expect(tower).toContain('transform:translate(-100%,-50%)');
  });

  it('行走姿态为自然小步，步幅不再 ±0.85rad 大劈叉', () => {
    const scene = read('packages/ui/src/utils/workforce-tower-scene.ts');
    expect(scene).toContain('自然步行');
    expect(scene).not.toContain('s * 0.85');
    expect(scene).toContain('lLeg.rotation.x = s * 0.34');
    expect(scene).toContain('rLeg.rotation.x = -s * 0.34');
  });

  it('移动端全局骨架样式仅作用于 .platform-mobile，桌面零回归', () => {
    const css = read('packages/ui/src/styles/mobile-mode-shell.css');
    expect(css).toContain('.platform-mobile');
    expect(css).not.toMatch(/^\s*\.main-content/m);
    const app = read('packages/ui/src/App.vue');
    expect(app).toContain("@import './styles/mobile-mode-shell.css';");
  });

  it('移动端指挥台保留大厦/星系核心入口，3D 场景支持旋转与缩放（滚轮 + 双指捏合 + 按钮）', () => {
    const home = read('packages/ui/src/views/MobileHome.vue');
    expect(home).toContain('class="mh-world is-tower"');
    expect(home).toContain('class="mh-world is-nebula"');
    expect(home).toContain("openWorld('/tower')");
    expect(home).toContain("openWorld('/nebula')");
    const towerScene = read('packages/ui/src/utils/workforce-tower-scene.ts');
    const nebulaScene = read('packages/ui/src/utils/workforce-nebula-scene.ts');
    for (const scene of [towerScene, nebulaScene]) {
      expect(scene).toContain('zoomBy');
      expect(scene).toContain('pinchDist');
      expect(scene).toContain("touchAction = 'none'");
      expect(scene).toContain('activePointers');
    }
    const tower = read('packages/ui/src/components/office/WorkforceTower.vue');
    const nebula = read('packages/ui/src/components/office/WorkforceNebula.vue');
    expect(tower).toContain('aria-label="放大视图"');
    expect(tower).toContain('aria-label="缩小视图"');
    expect(nebula).toContain('aria-label="放大视图"');
    expect(nebula).toContain('aria-label="缩小视图"');
  });
});
