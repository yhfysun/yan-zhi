// 语义按钮皮肤契约：普通 / 主操作 / 警告 / 危险 / 成功 / 信息必须有同一套
// 皮肤贴图入口，语义分类只改变色层与文字，不允许退回 Element Plus 默认纯色。
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const ROOT = resolve(__dirname, '../../../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.vue$/.test(e.name) ? [p] : [];
  });

const SKIN_CSS = read('packages/ui/src/styles/skin.css');
const SETTINGS = read('packages/ui/src/stores/settings.ts');
const CORE_TYPES = read('packages/core/src/plugin/types.ts');

describe('语义按钮皮肤契约', () => {
  it('深浅模式都定义语义色层、高光与分类文字色', () => {
    for (const token of [
      '--skin-btn-sheen',
      '--skin-btn-normal-veil',
      '--skin-btn-primary-veil',
      '--skin-btn-warning-veil',
      '--skin-btn-danger-veil',
      '--skin-btn-success-veil',
      '--skin-btn-info-veil',
      '--skin-btn-warning-text',
      '--skin-btn-danger-text',
      '--skin-btn-success-text',
      '--skin-btn-info-text',
    ]) {
      expect(SKIN_CSS.match(new RegExp(token, 'g'))?.length ?? 0).toBeGreaterThanOrEqual(2);
    }
    expect(SKIN_CSS).toMatch(/\[data-theme="dark"\]\[data-skin="on"\][\s\S]*--skin-btn-danger-veil/);
  });

  it('按钮按钮无塑料浮雕：背景层不用高光斜面、无 inset 内高光、圆角按尺寸分档', () => {
    // 2026-12-05 实报：高光斜面 + inset 内高光叠加让按钮呈凸起塑料感（用户称「变形/丑」）。
    // 判据钉在唯一实现：按钮表面材质层仍保留皮肤贴图，但不再引用 sheen 高光斜面。
    const surfaceLayer = SKIN_CSS.match(
      /\):not\(:disabled\):not\(\.is-disabled\) \{\s*background-image:\s*([\s\S]*?)!important/,
    );
    expect(surfaceLayer).not.toBeNull();
    expect(surfaceLayer![1]).not.toContain('var(--skin-btn-sheen)');
    expect(surfaceLayer![1]).toContain('var(--skin-btn-local-veil, var(--skin-btn-normal-veil))');
    expect(surfaceLayer![1]).toContain('var(--skin-btn-local-pattern, var(--skin-btn-pattern, none))');
    // 所有按钮语义色的 box-shadow 都不再有 inset 0 1px 0 白高光
    expect(SKIN_CSS).not.toMatch(/inset 0 1px 0/);
    // 圆角按按钮尺寸分档，不是一刀切 var(--radius-sm)
    expect(SKIN_CSS).toMatch(/\[data-skin="on"\] \.el-button \{\s*border-radius: var\(--el-border-radius-base\);\s*\}/);
    expect(SKIN_CSS).toMatch(/\[data-skin="on"\] \.el-button--small \{\s*border-radius: var\(--el-border-radius-small\);\s*\}/);
    expect(SKIN_CSS).toMatch(/\[data-skin="on"\] \.el-button--large \{[\s\S]*?border-radius: calc\(var\(--skin-radius/);
  });

  it('页面级 deep 覆盖不破坏圆角分档/正圆（2026-12-05 全仓过一遍）', () => {
    // 全局扫描：页面里 :deep(.el-button) 的硬编码圆角会盖掉 skin.css 的尺寸分档；
    // is-circle 被压成 px 方角则是同款 leaf 陷阱（chat 输入栏曾犯）。
    const uiSrc = resolve(ROOT, 'packages/ui/src');
    const offenders: string[] = [];
    for (const p of walk(uiSrc)) {
      const src = readFileSync(p, 'utf8');
      // :deep(.el-button) { border-radius: Npx } —— 一刀切，抹掉尺寸分档
      if (/:deep\(\.el-button\)[\s\S]{0,80}?border-radius:\s*[0-9]+px/.test(src)) {
        offenders.push(p.replace(uiSrc, '').replace(/\\/g, '/'));
      }
      // .el-button.is-circle 被压成非 50% 的圆角
      if (/\.el-button\.is-circle[^{]*\{[^}]*border-radius:\s*(?!50%|var\()[0-9]+px/.test(src)) {
        offenders.push(p.replace(uiSrc, '').replace(/\\/g, '/'));
      }
    }
    expect(offenders).toEqual([]);
    // 明确钉住两处已修页面，防止回滚
    expect(read('packages/ui/src/views/chat.css')).not.toMatch(/\.input-agent-bar \.el-button\.is-circle[^}]*border-radius:\s*8px/);
    expect(read('packages/ui/src/views/GameStudioWorkbench.vue')).not.toMatch(/\.game-studio-page :deep\(\.el-button\) \{[^}]*border-radius:\s*5px/);
  });

  it('圆形按钮宽高必须相等（2026-12-05 扁平椭圆实报）', () => {
    // 只设 width 不设 height 的 is-circle 会被 small 档高度(~24px)拉成扁椭圆。
    const uiSrc = resolve(ROOT, 'packages/ui/src');
    const files = walk(uiSrc);
    const offenders: string[] = [];
    for (const p of files) {
      const src = readFileSync(p, 'utf8');
      // 匹配 (is-circle 或 action-menu .el-button) 的声明块：有 width:Npx 但没有 height
      const blocks = src.match(/[^{}]*(?:is-circle|action-menu \.el-button)[^{}]*\{[^}]*\}/g) ?? [];
      for (const b of blocks) {
        const w = b.match(/width:\s*(\d+)px/);
        if (w && !/height:\s*\d+px/.test(b)) offenders.push(p.replace(uiSrc, '').replace(/\\/g, '/'));
      }
    }
    expect(offenders).toEqual([]);
    // 钉住已修的三处宽高成对
    const models = read('packages/ui/src/views/Models.vue');
    // 按钮尺寸已统一到 var(--ctl-h)，宽高仍成对（2027-01-02 token 收敛）
    expect(models.match(/\.platform-action-menu \.el-button \{ width: var\(--ctl-h\); height: var\(--ctl-h\);/g)?.length).toBeGreaterThanOrEqual(2);
    expect(read('packages/ui/src/views/PlatformDetail.vue')).toMatch(/\.model-card-actions \.el-button\.is-circle \{ width: 30px; height: 30px;/);
  });

  it('Element Plus 与业务自定义按钮都接入同一张皮肤按钮底图', () => {
    for (const selector of [
      '.el-button:not(.is-text):not(.is-link):not(.is-plain)',
      '.lp-primary',
      '.cp-btn:not(.ghost)',
      '.wf-btn',
      '.sec-cta',
      '.ops-tool-btn',
      'button.nav-btn',
    ]) {
      expect(SKIN_CSS).toContain(selector);
    }
    expect(SKIN_CSS).toContain('var(--skin-btn-local-pattern, var(--skin-btn-pattern, none))');
  });

  it('警告 / 危险 / 成功 / 信息各自有分类色和分类贴图回落', () => {
    for (const kind of ['primary', 'warning', 'danger', 'success', 'info']) {
      expect(SKIN_CSS).toContain(`.el-button--${kind}`);
      expect(SKIN_CSS).toContain(`--skin-btn-${kind}-pattern`);
      expect(SKIN_CSS).toContain(`--skin-btn-local-pattern: var(--skin-btn-${kind}-pattern`);
    }
  });

  it('插件契约与 settings 下发支持每个分类的浅色 / 暗色贴图', () => {
    for (const kind of ['Primary', 'Warning', 'Danger', 'Success', 'Info']) {
      expect(CORE_TYPES).toContain(`button${kind}Pattern?: string`);
      expect(CORE_TYPES).toContain(`button${kind}PatternDark?: string`);
      expect(SETTINGS).toContain(`button${kind}Pattern?: string`);
      expect(SETTINGS).toContain(`button${kind}PatternDark?: string`);
      expect(SETTINGS).toContain(
        `setPattern('--skin-btn-${kind.toLowerCase()}-pattern', themedPattern(sf.button${kind}Pattern, sf.button${kind}PatternDark));`,
      );
    }
  });
});
