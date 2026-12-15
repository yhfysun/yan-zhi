import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 工具与连接页皮肤融合守门（2026-12-15 用户实报「白底很突兀，说了很多次」）。
 *
 * 根因：皮肤模式下页面主体透出壁纸（--el-bg-color-page: transparent），
 * 但本页两条 sticky（el-tabs 头 + tab 工具栏）用了 --color-bg —— 它在皮肤模式下
 * **没有重载**，仍是实色 #F7F8FA，于是顶在毛玻璃上成为两条扎眼白块。
 * 修法：吸顶条改用吸顶小背板专用 token --glass-bg-panel-sm（半透明），
 * 普通模式无该 token 时 fallback 回 --color-bg，不破坏非皮肤主题。
 */
const CODE = readFileSync(resolve(__dirname, 'ToolMarket.vue'), 'utf8');

function blockOf(selector: string): string {
  const i = CODE.indexOf(selector);
  if (i < 0) return '';
  const open = CODE.indexOf('{', i);
  const close = CODE.indexOf('}', open);
  return CODE.slice(open, close);
}

describe('工具与连接页 · 皮肤融合', () => {
  it('★ tab 头吸顶背板：用透壁纸的 --glass-bg-panel-sm，不是实色 --color-bg', () => {
    const css = blockOf('.tl-tabs :deep(.el-tabs__header)');
    expect(css).toContain('background: var(--glass-bg-panel-sm, var(--color-bg))');
    expect(css).toContain('backdrop-filter: var(--glass-filter, none)');
    // 不允许退回「裸实色背景」——那正是白块根因
    expect(css).not.toMatch(/background:\s*var\(--color-bg\)\s*;/);
  });

  it('★ 搜索工具条吸顶背板：同样透壁纸', () => {
    const css = blockOf('.tab-toolbar {');
    expect(css).toContain('background: var(--glass-bg-panel-sm, var(--color-bg))');
    expect(css).toContain('backdrop-filter: var(--glass-filter, none)');
    expect(css).not.toMatch(/background:\s*var\(--color-bg\)\s*;/);
  });

  it('★ tab 文字双向居中：固定高度 + flex 居中，不用 height:auto / line-height:1.2', () => {
    const css = blockOf('.tl-tabs :deep(.el-tabs__item)');
    expect(css).toContain('display: inline-flex');
    expect(css).toContain('align-items: center');
    expect(css).toContain('justify-content: center');
    expect(css).toMatch(/height:\s*30px/);
    // 这两个是「字不居中」的根因（默认行高 + 自适应高），禁止回退
    expect(css).not.toMatch(/height:\s*auto/);
    expect(css).not.toMatch(/line-height:\s*1\.2/);
  });

  it('★ 两端的 tab 也要居中：显式补回 Element Plus nth-child(2)/last-child 吃掉的 padding', () => {
    // 用户实报「左右两边的不居中，中间的几个到是居中的」：
    // EP 的 `.el-tabs--top > .el-tabs__header .el-tabs__item:nth-child(2)` 把首项左 padding 设 0，
    // 末项右 padding 同理。必须用同级结构 + !important 覆盖。
    // ★ :deep 必须放最外层：写在中间（`.tl-tabs :deep(header) .item`）编译后选择器带不上 scope，
    //   实测规则根本不进样式表（CDP 查无）。`:deep(完整结构)` 才能命中。
    expect(CODE).toMatch(/:deep\(\.tl-tabs\.el-tabs--top\s*>\s*\.el-tabs__header\s*\.el-tabs__item:nth-child\(2\)\)\s*\{[^}]*padding-left:\s*15px\s*!important/);
    expect(CODE).toMatch(/:deep\(\.tl-tabs\s*\.el-tabs__item:last-child\)\s*\{[^}]*padding-right:\s*15px\s*!important/);
  });

  it('★ 分类标签（cc-tag）不用皮肤实色贴图，改通透玻璃', () => {
    const css = blockOf('.tools-main :deep(.cc-tag)');
    expect(css).toContain('background-image: none');
    expect(css).toContain('background-color: var(--glass-bg-panel-sm');
    expect(css).toContain('backdrop-filter: var(--glass-filter, none)');
  });

  it('★ 计数标签 / 搜索框：el-tag--plain 与 st-input 都走玻璃底，不留实色白', () => {
    const tagCss = blockOf('.tab-toolbar :deep(.el-tag--plain)');
    expect(tagCss).toContain('background-color: var(--glass-bg-panel-sm');
    const inputCss = blockOf(':deep(.tab-toolbar .st-input)');
    expect(inputCss).toContain('background-color: var(--glass-bg-panel-sm');
    expect(inputCss).toContain('border-color: var(--glass-border');
  });
});
