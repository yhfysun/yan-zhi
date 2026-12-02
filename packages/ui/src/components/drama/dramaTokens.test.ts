// 短剧制片台样式守门（2026-12-02 外壳重做）
//
// 背景：DramaProductionStudio 此前是「剪辑页全屏浮层」演化来的，自带 770 行 CSS、
// 88 个 .drs-* 类、15 处硬编码色，几乎不引用 tokens.css，与全应用视觉割裂。
// 用户拍板方案 C（推倒重做外壳，各阶段子组件保留），本测试把结论钉死：
//
//   ① components/drama/** 的 <style> 段禁止任何硬编码颜色（hex / rgb / hsl）
//   ② 外壳禁止浮层残留：position:fixed、.drs-* 类名、dialog 角色、剪辑页遮蔽
//   ③ 外壳必须真的引用 token（不是把硬编码换个地方藏起来）
//   ④ 两级导航结构存在（作品库 ⇄ 作品内）
//   ⑤ 深底组件必须走 --viz-* 族（3D 演播台不能直接套纸面色）
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const DRAMA_DIR = resolve(__dirname);
const STUDIO = resolve(__dirname, 'DramaProductionStudio.vue');
const read = (p: string) => readFileSync(p, 'utf8');

/** 只取 <style> 段：模板里的内联 style 属性不算（如 --work-color 注入） */
function styleBlock(src: string): string {
  const i = src.indexOf('<style');
  return i < 0 ? '' : src.slice(i);
}

/** 去掉 CSS 注释，避免「说明文字里提到 #fff 就误报」 */
function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

const VUE_FILES = readdirSync(DRAMA_DIR)
  .filter((name) => name.endsWith('.vue'))
  .map((name) => ({ name, path: join(DRAMA_DIR, name) }));

const HEX_RE = /#[0-9A-Fa-f]{3,8}\b/g;
const RGB_RE = /\brgba?\s*\(/g;
const HSL_RE = /\bhsla?\s*\(/g;

describe('短剧制片台 · 零硬编码颜色', () => {
  it('components/drama/** 的样式段不出现 hex 颜色', () => {
    const offenders: string[] = [];
    for (const f of VUE_FILES) {
      const css = stripCssComments(styleBlock(read(f.path)));
      const hits = css.match(HEX_RE);
      if (hits) offenders.push(`${f.name}: ${[...new Set(hits)].join(' ')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('components/drama/** 的样式段不出现 rgb()/hsl() 字面量', () => {
    const offenders: string[] = [];
    for (const f of VUE_FILES) {
      const css = stripCssComments(styleBlock(read(f.path)));
      const rgb = css.match(RGB_RE);
      const hsl = css.match(HSL_RE);
      if (rgb || hsl) offenders.push(`${f.name}: rgb=${rgb?.length ?? 0} hsl=${hsl?.length ?? 0}`);
    }
    expect(offenders).toEqual([]);
  });

  it('颜色只能来自 tokens.css（--color-* / --viz-* / --el-* / color-mix 派生）', () => {
    // 抽查外壳：每一条颜色声明都必须引用 var() 或 transparent / inherit / currentColor
    const css = stripCssComments(styleBlock(read(STUDIO)));
    const decls = css.match(/(?:^|[;{\s])(?:background|background-color|color|border-color|box-shadow|outline-color|fill|stroke)\s*:\s*([^;}]+)/g) ?? [];
    const bad = decls
      .map((d) => d.replace(/^[;{\s]/, '').trim())
      .filter((d) => {
        const value = d.split(':').slice(1).join(':').trim();
        if (!value) return false;
        // 允许：var(...)、transparent、inherit、currentColor、none、纯数字（如 box-shadow 前缀）
        if (/^(transparent|inherit|currentColor|none)$/i.test(value)) return false;
        return !value.includes('var(');
      });
    expect(bad).toEqual([]);
  });
});

describe('短剧制片台 · 外壳是普通流式工作区（无浮层残留）', () => {
  const src = read(STUDIO);
  const css = stripCssComments(styleBlock(src));
  const tmplAndScript = src.slice(src.indexOf('<template>'), src.indexOf('<style scoped>'));

  it('样式段没有 position: fixed', () => {
    expect(css).not.toMatch(/position\s*:\s*fixed/);
  });

  it('根节点不再是 dialog / aria-modal，而是 region', () => {
    expect(tmplAndScript).toContain('role="region"');
    expect(tmplAndScript).not.toContain("role=\"dialog\" aria-modal=\"true\" aria-label=\"短剧制片台\"");
  });

  it('不再做剪辑页同级视图遮蔽（浮层时期才需要）', () => {
    expect(tmplAndScript).not.toContain('yz-drama-studio-open');
    expect(tmplAndScript).not.toContain('.clip-page');
  });

  it('没有浮层 header 文案（回到剪辑台 / 关闭制片台）', () => {
    expect(tmplAndScript).not.toContain('返回剪辑台');
    expect(tmplAndScript).not.toContain('关闭短剧制片台');
  });

  it('类名已从 .drs-* 迁到 .ds-*', () => {
    expect(src).not.toMatch(/\.drs-/);
    expect(src).not.toMatch(/class="drs-/);
    expect(css).toContain('.ds {');
    expect(css).toContain('.ds-library');
    expect(css).toContain('.ds-work');
  });

  it('整个 drama 目录不再出现 .drs-* 遗留类（外壳重做后应灰飞烟灭）', () => {
    // ★ 变异验证补的缺口：原先只扫外壳本身，往任何子组件里塞一个 .drs- 都不会红。
    const offenders = VUE_FILES
      .filter((f) => /\.drs-|class="drs-/.test(read(f.path)))
      .map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('每个组件的 scoped 类前缀唯一（防止两套命名并存产生视觉漂移）', () => {
    // 外壳 .ds-*、剧本 .dss-*、资产 .das-*、提案 .dps-*、分集 .des-*、舞台 .dsb-* …
    // 每个文件只允许出现一个主前缀，跨前缀即视为「样式体系没收敛干净」。
    const PREFIX = /^\.[a-z]{2,5}-/;
    const offenders: string[] = [];
    for (const f of VUE_FILES) {
      const css = stripCssComments(styleBlock(read(f.path)));
      const prefixes = new Set<string>();
      for (const m of css.matchAll(/(?:^|[\s,}>])\.([a-z]{2,5})-/g)) prefixes.add(m[1]);
      // 允许的公共前缀（Element Plus / 第三方 / 全局工具类）
      for (const ok of ['el', 'is', 'lucide', 'yz', 'rs']) prefixes.delete(ok);
      if (prefixes.size > 1) offenders.push(`${f.name}: ${[...prefixes].join(',')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('根节点背景走 --surface-canvas（不再是 color-mix 自造不透明配方）', () => {
    const root = css.slice(css.indexOf('\n.ds {'), css.indexOf('.ds:focus'));
    expect(root).toContain('var(--surface-canvas)');
    expect(root).not.toContain('color-mix');
  });
});

describe('短剧制片台 · 两级导航', () => {
  const src = read(STUDIO);
  const tpl = src.slice(src.indexOf('<template>'), src.indexOf('<style scoped>'));

  it('一级=作品库：作品墙 + 新建入口，且不带面包屑', () => {
    expect(tpl).toContain('class="ds-library"');
    expect(tpl).toContain('class="ds-works"');
    expect(tpl).toContain('class="ds-work"');
    expect(tpl).toContain('新建作品');
    // 面包屑只在作品内层渲染
    expect(tpl.indexOf('class="ds-crumb"')).toBeGreaterThan(tpl.indexOf('class="ds-project"'));
  });

  it('二级=作品内：面包屑 + 阶段导航 + 内容区', () => {
    expect(tpl).toContain('class="ds-crumb"');
    expect(tpl).toContain('class="ds-crumb-back"');
    expect(tpl).toContain('class="ds-stages"');
    expect(tpl).toContain('class="ds-stage-body"');
  });

  it('面包屑返回作品库走 backToLibrary（不是 emit close）', () => {
    expect(tpl).toContain('@click="backToLibrary"');
  });

  it('四个阶段页签齐全', () => {
    for (const stage of ['剧本', '资产', '提案', '分集']) {
      expect(src).toContain(`label: '${stage}'`);
    }
  });
});

describe('深底组件必须走 --viz-* 族', () => {
  // 3D 演播台 / 资产网络 / 输出选择器 / 角色 rig 是「黑场看内容」的界面，
  // 底色不能换成纸面色。它们统一引用 --viz-*，由 tokens.css 单一维护。
  const VIZ_FILES = [
    'DramaSceneStudio.vue',
    'Drama3dGenerator.vue',
    'DramaAssetNetworkPanel.vue',
    'DramaCharacterRig.vue',
    'DramaOutputPickerDialog.vue',
  ];

  it.each(VIZ_FILES)('%s 引用了 --viz-* 变量', (name) => {
    const css = stripCssComments(styleBlock(read(resolve(DRAMA_DIR, name))));
    expect(css).toContain('var(--viz-');
  });

  it('--viz-* 族在 tokens.css 中有唯一真相源（含暗色覆盖）', () => {
    const tokens = read(resolve(DRAMA_DIR, '../../styles/tokens.css'));
    // ★ 按真正的规则块定位（注释里也提到过 [data-theme="dark"]，不能只 indexOf 字符串）
    const darkAt = tokens.search(/^\[data-theme="dark"\]\s*\{/m);
    expect(darkAt).toBeGreaterThan(0);
    const lightBlock = tokens.slice(0, darkAt);
    const darkBlock = tokens.slice(darkAt);
    for (const key of ['--viz-bg-canvas', '--viz-bg-base', '--viz-text', '--viz-line', '--viz-accent']) {
      expect(lightBlock, `亮色缺少 ${key}`).toContain(`${key}:`);
      expect(darkBlock, `暗色缺少 ${key}`).toContain(`${key}:`);
    }
  });

  it('深底组件的文字色不使用 --color-surface（皮肤模式下它是半透明玻璃）', () => {
    // 2026-12-02 实拍：「新建作品」主色按钮文字用了 --color-surface，
    // 皮肤开启后 --color-surface 变成 glass-bg（半透明白）→ 白字压主色底上几乎看不见。
    // 反白文字一律用 --viz-on-solid。
    const offenders: string[] = [];
    for (const f of VUE_FILES) {
      const css = stripCssComments(styleBlock(read(f.path)));
      if (/color\s*:\s*var\(--color-surface\)/.test(css)) offenders.push(f.name);
    }
    expect(offenders).toEqual([]);
  });
});
