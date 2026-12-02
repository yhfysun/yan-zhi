// 资产页布局守门（2026-12-02 重做）
//
// 背景：角色卡片原来是「156px 竖条缩略图 + 1fr 表单」的两栏，点「进入 3D 预演」
// 会切成 `minmax(360px,.92fr) minmax(380px,1.08fr)` —— 两栏最少 740px，
// 而检查器列只有 ~460px。子项撑破容器 → 压住右侧场景栏、点不回去（用户两次实拍）。
//
// 本测试钉住三条结论：
//   ① 卡片是单栏竖排，且不存在任何"展开态"grid 规则
//   ② 缩略图必须锁 16:10（不是靠 height:100% 撑满卡片变成竖条）
//   ③ 三栏宽度可拖拽，且以 CSS 变量驱动（不是写死像素）
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DIR = resolve(__dirname);
const read = (name: string) => readFileSync(resolve(DIR, name), 'utf8');
const styleOf = (src: string) => src.slice(src.indexOf('<style'));

const ASSETS = read('DramaAssetsStage.vue');
const ASSETS_CSS = styleOf(ASSETS);
const RIG = read('DramaCharacterRig.vue');
const RIG_CSS = styleOf(RIG);

describe('资产页 · 角色卡片不得撑破容器', () => {
  it('卡片是单栏竖排（flex column），不是双栏 grid', () => {
    const block = ASSETS_CSS.slice(ASSETS_CSS.indexOf('.das-model-card {'), ASSETS_CSS.indexOf('.das-model-thumb {'));
    expect(block).toContain('flex-direction: column');
    expect(block).not.toMatch(/grid-template-columns:\s*minmax\(3\d\dpx/);
  });

  it('不存在 is-preview-open 这类"展开态"（它是 740px 溢出的根源）', () => {
    // 变量、模板、样式三处都不许再出现
    expect(ASSETS).not.toContain('is-preview-open');
    expect(ASSETS).not.toContain('rigPreviewOpen');
  });

  it('缩略图锁 16:10，而不是 height:100% 撑满卡片', () => {
    const block = ASSETS_CSS.slice(ASSETS_CSS.indexOf('.das-model-thumb {'), ASSETS_CSS.indexOf('.das-model-thumb:not'));
    expect(block).toContain('aspect-ratio: 16 / 10');
    expect(block).not.toContain('height: 100%');
  });
});

describe('资产页 · 三栏可拖拽', () => {
  it('用 useResizable 管理左右栏宽度', () => {
    expect(ASSETS).toContain("useResizable('drama_assets_roster'");
    expect(ASSETS).toContain("useResizable('drama_assets_scenes'");
  });

  it('grid 宽度由变量驱动，且为分隔条预留列', () => {
    const grid = ASSETS_CSS.slice(ASSETS_CSS.indexOf('.das {'), ASSETS_CSS.indexOf('.rg-, .das-roster, .das-scenes'));
    expect(grid).toContain('var(--das-roster-w');
    expect(grid).toContain('var(--das-scenes-w');
    // 五列：左栏 · 分隔条 · 中栏 · 分隔条 · 右栏
    expect(grid).toMatch(/grid-template-columns:\s*\n?\s*var\(--das-roster-w[^;]*6px[^;]*minmax\(0, 1fr\)[^;]*6px[^;]*var\(--das-scenes-w/);
  });

  it('分隔条是语义化的 separator（不是 label）', () => {
    const tpl = ASSETS.slice(ASSETS.indexOf('<template>'), ASSETS.indexOf('<style'));
    expect(tpl).toContain('role="separator"');
    expect(tpl).toContain('aria-orientation="vertical"');
    // label 会被全局表单样式污染成控件外观
    expect(tpl).not.toMatch(/<label\s+[^>]*das-resizer/);
  });

  it('窄屏下隐藏竖向分隔条（此时三栏已折行，把手无意义）', () => {
    const mobile = ASSETS_CSS.slice(ASSETS_CSS.indexOf('@media (max-width: 760px)'));
    expect(mobile).toContain('.das-resizer');
    expect(mobile).toMatch(/\.das-resizer\s*\{\s*display:\s*none/);
  });
});

describe('角色 3D 取景 · 竖构图与横构图分别处理', () => {
  it('rig 有按宽高比取景的函数，并在 resize 时调用', () => {
    expect(RIG).toContain('function applyFraming(');
    const resize = RIG.slice(RIG.indexOf('function resize('), RIG.indexOf('function render('));
    expect(resize).toContain('applyFraming(camera.aspect)');
  });

  it('setCameraMode 复用同一取景逻辑，不再各写一套相机位置', () => {
    const fn = RIG.slice(RIG.indexOf('function setCameraMode('), RIG.indexOf('function resetCamera('));
    expect(fn).toContain('applyFraming(');
    // 旧实现里两套写死的 near/back 坐标
    expect(fn).not.toContain('camera.position.set(2.65, 1.55, 5.05)');
  });

  it('加载态是角标而不是铺满画布（缩略图尺寸下不能遮住模型）', () => {
    expect(RIG).toContain('class="dcr-loading"');
    const block = RIG_CSS.slice(RIG_CSS.indexOf('.dcr-loading {'), RIG_CSS.indexOf('.dcr-loading .dcr-spinner'));
    expect(block).toContain('position: absolute');
    expect(block).not.toContain('inset: 0');
  });
});
