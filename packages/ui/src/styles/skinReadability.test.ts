import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

const SKIN_CSS = read('packages/ui/src/styles/skin.css');
const LEARNING_THEME = read('packages/ui/src/styles/learning-theme.css');
const LEARNING_V2_CSS = read('packages/ui/src/views/learning-v2.css');

describe('skin readability surfaces', () => {
  it('derives glass and chrome from the skin surface instead of neutral white', () => {
    expect(SKIN_CSS).toContain(
      '--glass-bg: color-mix(in srgb, var(--skin-surface, var(--skin-glass-tint',
    );
    expect(SKIN_CSS).toContain('--skin-chrome-bg:');
    expect(SKIN_CSS).toContain('--skin-panel-bg:');
    expect(SKIN_CSS).toContain('--skin-panel-bg-strong:');
    expect(SKIN_CSS).toContain('html[data-skin="on"] .title-bar');
  });

  it('veils dark plugin artwork in text-bearing menus for both themes', () => {
    for (const theme of ['light', 'dark']) {
      expect(SKIN_CSS).toContain(`html[data-theme="${theme}"][data-skin="on"]`);
      expect(SKIN_CSS).toMatch(
        new RegExp(
          `html\\[data-theme="${theme}"\\]\\[data-skin="on"\\][\\s\\S]*?linear-gradient\\(var\\(--skin-menu-veil\\)`,
        ),
      );
      expect(SKIN_CSS).toMatch(
        new RegExp(
          `html\\[data-theme="${theme}"\\]\\[data-skin="on"\\][\\s\\S]*?var\\(--skin-menu-pattern`,
        ),
      );
    }
    for (const selector of [
      '.el-popper.is-light.yz-menu-popper',
      '.el-dropdown-menu',
      '.el-select-dropdown',
      '.hm-sub',
      '.app-menu-list',
      '.ctx-menu',
    ]) {
      expect(SKIN_CSS).toContain(selector);
    }
  });

  it('keeps learning workspace text on a skin-tinted readable panel', () => {
    expect(LEARNING_THEME).toContain('--lp-panel: var(--skin-panel-bg');
    expect(LEARNING_THEME).toContain('--lp-panel-strong: var(--skin-panel-bg-strong');
    expect(LEARNING_THEME).toContain('--lp-surface: var(--skin-panel-bg-strong');
    expect(LEARNING_THEME).toContain('background-color: var(--lp-panel);');
    expect(LEARNING_THEME).toContain('--lp-border: color-mix');
  });

  it('keeps browser chrome on one skin-tinted surface with a distinct active tab', () => {
    expect(SKIN_CSS).toMatch(
      /html\[data-skin="on"\] \.browser-tabbar,[\s\S]*?html\[data-skin="on"\] \.browser-toolbar,[\s\S]*?html\[data-skin="on"\] \.bookmarks-bar[\s\S]*?background-color: var\(--skin-chrome-bg\) !important;/,
    );
    expect(SKIN_CSS).toMatch(
      /html\[data-skin="on"\] \.tab-item\.active[\s\S]*?color-mix\(in srgb, var\(--color-primary\)[\s\S]*?var\(--skin-surface-raised/,
    );
  });

  it('keeps image-skin panels translucent enough to reveal the wallpaper', () => {
    expect(SKIN_CSS).toContain(
      '--skin-panel-bg: color-mix(in srgb, var(--skin-surface, var(--skin-glass-tint, #f5f1ea)) 16%, transparent);',
    );
    expect(SKIN_CSS).toContain(
      '--skin-panel-bg: color-mix(in srgb, var(--skin-surface, var(--skin-glass-tint, #1d1d1c)) 12%, transparent);',
    );
    expect(SKIN_CSS).toContain('--skin-glass-alpha: 0.18;');
    expect(SKIN_CSS).toContain('--skin-glass-alpha: 0.14;');
  });

  it('gives new-refactor floating surfaces opaque skin tokens instead of 14% glass', () => {
    expect(SKIN_CSS).toContain('--color-surface: color-mix(in srgb, var(--skin-surface-raised, var(--skin-surface, #f8fafc)) 88%, transparent);');
    expect(SKIN_CSS).toContain('--surface-float: var(--skin-dropdown-bg, var(--skin-surface-raised, var(--skin-surface, #f8fafc)));');
    expect(SKIN_CSS).toContain('--color-bg-elevated: var(--surface-float);');
    expect(SKIN_CSS).toContain('--surface-panel: color-mix(in srgb, var(--skin-dropdown-bg');
  });

  it('skins scene-pack popup, right rail, mobile sheets and 3D office panels', () => {
    expect(SKIN_CSS).toContain('html[data-skin="on"] .main-content > *');
    expect(SKIN_CSS).toContain('html[data-skin="on"] .office-ai-route > *');
    for (const selector of [
      'html[data-skin="on"] .yz-pack-panel',
      'html[data-skin="on"] .yz-rail',
      'html[data-skin="on"] .chat-right-rail',
      'html[data-skin="on"] .as-sheet',
      'html[data-skin="on"] .mh-sheet',
      'html[data-skin="on"] .wt-rail',
      'html[data-skin="on"] .wf-rail',
      'html[data-skin="on"] .wt-modal',
      'html[data-skin="on"] .wf-modal',
      'html[data-skin="on"] .rc-menu',
    ]) {
      expect(SKIN_CSS, `missing skin rule for ${selector}`).toContain(selector);
    }
    expect(SKIN_CSS).toMatch(/html\[data-skin="on"\] \.yz-pack-panel \{[\s\S]*?var\(--skin-dropdown-bg/);
  });

  it('学习区原生按钮文字兜底不得压过组件显式 color（图书馆深色按钮白字不可被冲掉）', () => {
    expect(LEARNING_V2_CSS).toContain(':where(html[data-skin="on"] .lv2) button { color: inherit; }');
    expect(LEARNING_V2_CSS, '旧的 (0,2,1) 高特异性兜底规则会覆盖 .ll-import/#fff 等按钮配色').not.toContain(
      'html[data-skin="on"] .lv2 :where(button) { color: inherit; }',
    );
  });
});
