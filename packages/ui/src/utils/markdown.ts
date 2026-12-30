// 统一 Markdown 渲染管线（编辑器阅读器对标优化 P0/P1，2026-12-12）。
//
// 背景：此前对话正文（useChat.ts）、文件预览（FilePreview.vue）、笔记预览
// （MarkdownPreview.vue）各写一份 `new MarkdownIt(...)`，配置几乎相同却复制粘贴，
// 改一处样式/规则另两处不同步——这正是"观感不统一、不够精致"的根因。
// 本模块把渲染收口成**一个工厂**，差异（代码块 class、复制按钮 class、是否显示语言角标、
// 是否锚点、是否 mermaid）用参数注入；新增的内容表达力（任务清单 / 标题锚点 / callout /
// 数学公式 / mermaid）全部内置，三端天然一致。
//
// ★ 安全基线（务必保持）：`html:false` 不变——源码里的裸 HTML/脚本一律转义，
//   任务清单/callout 只产出自控标签，katex 用 renderToString（不执行脚本），
//   mermaid 用 securityLevel:'strict' 且输出再走一层净化。

import MarkdownIt from 'markdown-it';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import './markdown-shared.css';
import hljs from './highlight';
import { slugify, installCallout, enhanceTaskLists, type TocItem } from './md-features';

// 零依赖部分统一来自 md-features（对话端也复用同一实现，避免漂移）；此处透传，保持既有 import 路径可用。
export { slugify, installCallout, enhanceTaskLists } from './md-features';
export type { TocItem } from './md-features';

type MDIt = InstanceType<typeof MarkdownIt>;

export interface MarkdownOptions {
  /** <pre> 的 class（保留各调用方既有选择器，避免破坏复制按钮事件委托） */
  codeClass?: string;
  /** 复制按钮的 class（调用方按此 class 做事件委托） */
  copyClass?: string;
  /** 是否在代码块左上角显示语言角标 */
  langLabel?: boolean;
  /** 语言角标 class（默认 md-code-lang；对话沿用既有 code-lang 以免改样式） */
  langLabelClass?: string;
  /** 是否给标题加锚点 id（文档阅读器 true；对话多条消息同处一个 DOM，关掉避免 id 冲突） */
  headingIds?: boolean;
  /** 标题 id 前缀（避免同页多文档冲突） */
  idPrefix?: string;
  /** 是否把 ```mermaid 渲染成图（关掉则退回普通代码块） */
  mermaid?: boolean;
  /** 是否把 ```markmap 渲染成思维导图占位（关掉则退回普通代码块；由 enhanceMarkmapBlocks 升级） */
  markmap?: boolean;
  /** 是否把 ```mind 渲染成「可编辑脑图块」占位（simple-mind-map，宿主面板负责挂载与写回） */
  mind?: boolean;
}

/**
 * 创建统一配置的 markdown-it 实例。调用方可拿到实例后继续 `md.block.ruler.before(...)`
 * 追加自有规则（如笔记的 `{{audio}}`）。
 */
export function createMarkdownIt(opts: MarkdownOptions = {}): MDIt {
  const {
    codeClass = 'md-pre',
    copyClass = 'md-copy-btn',
    langLabel = false,
    langLabelClass = 'md-code-lang',
    headingIds = true,
    idPrefix = 'h',
    mermaid = false,
    markmap = false,
    mind = false,
  } = opts;

  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
    highlight(str: string, lang: string): string {
      // hljs.highlight().value 返回的已是**可信 HTML**（含 span 标签、特殊字符已转义），
      // 不能再过 escapeHtml，否则代码块会显示成 `<span ...>` 源码而非彩色。
      const code = lang && hljs.getLanguage(lang)
        ? hljs.highlight(str, { language: lang }).value
        : md.utils.escapeHtml(str);
      const label = langLabel && lang ? `<span class="${langLabelClass}">${md.utils.escapeHtml(lang)}</span>` : '';
      return `<pre class="hljs ${codeClass}">${label}<button class="${copyClass}" data-code="${encodeURIComponent(str)}">复制</button><code>${code}</code></pre>`;
    },
  });

  // ── mermaid / markmap / mind 围栏：渲染成占位 div，源码 base64 存 data-src，由 enhance* 异步升级 ──
  if (mermaid || markmap || mind) {
    const defaultFence = md.renderer.rules.fence
      || ((tokens: any, idx: number, options: any, _env: any, self: any) => self.renderToken(tokens, idx, options));
    md.renderer.rules.fence = (tokens: any, idx: number, options: any, env: any, self: any) => {
      const token = tokens[idx];
      const info = (token.info || '').trim().split(/\s+/)[0].toLowerCase();
      if (mermaid && info === 'mermaid') {
        const b64 = utf8ToBase64(token.content);
        return `<div class="md-mermaid" data-src="${b64}"><pre class="md-mermaid-fallback">${md.utils.escapeHtml(token.content)}</pre></div>`;
      }
      if (markmap && info === 'markmap') {
        const b64 = utf8ToBase64(token.content);
        return `<div class="md-markmap" data-src="${b64}"><pre class="md-markmap-fallback">${md.utils.escapeHtml(token.content)}</pre></div>`;
      }
      if (mind && info === 'mind') {
        const b64 = utf8ToBase64(token.content);
        return `<div class="md-mind" data-src="${b64}"><pre class="md-mind-fallback">${md.utils.escapeHtml(token.content)}</pre></div>`;
      }
      return defaultFence(tokens, idx, options, env, self);
    };
  }

  // ── 标题锚点 + 收集大纲（heading_open 规则，slug 在同一次渲染内去重） ──
  if (headingIds) {
    const baseHeadingOpen = md.renderer.rules.heading_open
      || ((tokens: any, idx: number, options: any, _env: any, self: any) => self.renderToken(tokens, idx, options));
    md.renderer.rules.heading_open = (tokens: any, idx: number, options: any, env: any, self: any) => {
      const token = tokens[idx];
      const inline = tokens[idx + 1];
      const text = inline && inline.type === 'inline' ? inline.content : '';
      const ids: Set<string> = (env && env.__ids) || new Set<string>();
      if (env) env.__ids = ids;
      let base = `${idPrefix}-${slugify(text)}`;
      let id = base;
      let n = 1;
      while (ids.has(id)) id = `${base}-${n++}`;
      ids.add(id);
      token.attrSet('id', id);
      if (env && Array.isArray(env.__toc)) {
        env.__toc.push({ level: Number(token.tag.slice(1)) || 1, id, text });
      }
      return baseHeadingOpen(tokens, idx, options, env, self);
    };
  }

  // ── GitHub callout：`> [!NOTE]` 起始的引用块 → 语义色卡片 ──
  installCallout(md);

  // ── 数学公式：行内 `$...$`、独立 `$$...$$` ──
  installKatex(md);

  return md;
}

/** KaTeX：行内 + 独立块。失败时原样转义，绝不吞内容或执行脚本（导出供对话端复用） */
export function installKatex(md: MDIt) {
  const render = (tex: string, displayMode: boolean): string => {
    try {
      return katex.renderToString(tex, { displayMode, throwOnError: false, output: 'htmlAndMathml' });
    } catch {
      return `<code class="md-katex-error">${md.utils.escapeHtml(tex)}</code>`;
    }
  };

  // 行内 $...$（避开货币场景：要求紧邻非空白）
  md.inline.ruler.after('escape', 'math_inline', (state, silent) => {
    const src = state.src;
    if (src.charCodeAt(state.pos) !== 0x24 /* $ */) return false;
    if (src.charCodeAt(state.pos + 1) === 0x24) return false; // $$ 交给块规则
    const after = src[state.pos + 1];
    if (!after || /\s/.test(after)) return false;
    let pos = state.pos + 1;
    while (pos < src.length) {
      if (src[pos] === '\\') { pos += 2; continue; }
      if (src[pos] === '$') break;
      if (src[pos] === '\n') return false; // 行内不跨行
      pos++;
    }
    if (pos >= src.length) return false;
    const before = src[pos - 1];
    if (!before || /\s/.test(before)) return false;
    const tex = src.slice(state.pos + 1, pos);
    if (!tex.trim()) return false;
    if (!silent) {
      const token = state.push('math_inline', 'math', 0);
      token.content = tex;
    }
    state.pos = pos + 1;
    return true;
  });
  md.renderer.rules.math_inline = (tokens, idx) => render(tokens[idx].content, false);

  // 独立 $$...$$（可跨行）
  md.block.ruler.before('fence', 'math_block', (state, startLine, endLine, silent) => {
    const start = state.bMarks[startLine] + state.tShift[startLine];
    const max = state.eMarks[startLine];
    const line = state.src.slice(start, max).trim();
    if (!line.startsWith('$$')) return false;
    // 单行闭合 $$...$$
    const single = /^\$\$([\s\S]+)\$\$$/.exec(line);
    if (single) {
      if (silent) return true;
      const token = state.push('math_block', 'math', 0);
      token.content = single[1].trim();
      token.map = [startLine, startLine + 1];
      state.line = startLine + 1;
      return true;
    }
    // 多行：找到下一处 $$
    let nextLine = startLine + 1;
    let found = -1;
    while (nextLine < endLine) {
      const s = state.bMarks[nextLine] + state.tShift[nextLine];
      const e = state.eMarks[nextLine];
      const l = state.src.slice(s, e).trim();
      if (l.endsWith('$$')) { found = nextLine; break; }
      nextLine++;
    }
    if (found < 0) return false;
    if (silent) return true;
    const bodyStart = start + 2;
    const bodyEnd = state.bMarks[found] + state.tShift[found] + (state.eMarks[found] - state.bMarks[found] - state.tShift[found]) - 2;
    const token = state.push('math_block', 'math', 0);
    token.content = state.src.slice(bodyStart, Math.max(bodyStart, bodyEnd)).trim();
    token.map = [startLine, found + 1];
    state.line = found + 1;
    return true;
  }, { alt: ['paragraph', 'blockquote'] });
  md.renderer.rules.math_block = (tokens, idx) => `<div class="md-katex-block">${render(tokens[idx].content, true)}</div>`;
}

/**
 * 渲染一段文档级 Markdown，返回 HTML 与大纲（标题列表）。
 * 任务清单（GFM `- [ ]`）在此做后处理转复选框（html:false 下输出可控，安全）。
 */
export function renderMarkdownDoc(md: MDIt, src: string): { html: string; toc: TocItem[] } {
  const env: any = { __ids: new Set<string>(), __toc: [] as TocItem[] };
  const html = md.render(src || '', env);
  return { html: enhanceTaskLists(html), toc: env.__toc as TocItem[] };
}

function utf8ToBase64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}
function base64ToUtf8(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

let mermaidMod: any = null;
let mermaidSeq = 0;
async function getMermaid(): Promise<any> {
  if (mermaidMod) return mermaidMod;
  const mod = await import('mermaid');
  const m = mod.default || mod;
  const dark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
  m.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default' });
  mermaidMod = m;
  return m;
}

/**
 * 把容器内 `.md-mermaid` 占位升级为 SVG（异步、幂等）。
 * 调用方在 v-html 渲染后 nextTick 调用即可；mermaid 不可用/失败时保留代码兜底，不白屏。
 */
export async function enhanceRendered(root: HTMLElement | null): Promise<void> {
  if (!root) return;
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('.md-mermaid:not([data-done])'));
  if (!blocks.length) return;
  let m: any;
  try {
    m = await getMermaid();
  } catch {
    for (const b of blocks) b.setAttribute('data-done', 'err');
    return;
  }
  for (const b of blocks) {
    b.setAttribute('data-done', '1');
    const code = base64ToUtf8(b.getAttribute('data-src') || '');
    try {
      const { svg } = await m.render(`mermaid-${Date.now()}-${mermaidSeq++}`, code);
      b.innerHTML = sanitizeSvg(svg);
    } catch {
      b.setAttribute('data-done', 'err'); // 保留兜底 <pre>
    }
  }
}

/** mermaid 输出净化：strict 已处理标签，这里再剥脚本类元素/事件，双保险 */
function sanitizeSvg(svg: string): string {
  const div = document.createElement('div');
  div.innerHTML = svg;
  for (const el of Array.from(div.querySelectorAll('script,foreignObject,iframe,object,embed'))) el.remove();
  for (const el of Array.from(div.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const n = attr.name.toLowerCase();
      if (n.startsWith('on') || ((n === 'href' || n === 'xlink:href') && /^\s*javascript:/i.test(attr.value))) {
        el.removeAttribute(attr.name);
      }
    }
  }
  return div.innerHTML;
}
