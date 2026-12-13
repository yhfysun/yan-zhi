// 行内富文本（.ydoc 文本框里的受限 HTML）
//
// 允许的最小集合：B/STRONG/I/EM/U/S/STRIKE/DEL/BR + SPAN(仅 color/background-color/font-size/font-family/font-weight/font-style/text-decoration)。
// 与 Word 导出、预览渲染能一一对应。存两份：text（纯文本，给搜索/旧渲染）+ html（有格式时才有）。
//
// 安全：所有输出都从「白名单值」重建，绝不过滤外部原文——解析器只认安全属性，
// 任何 url()/expression()/事件处理器/其它标签/未知样式一律丢弃，杜绝 XSS。
// 纯 DOM-free 实现：sanitize/解析都不依赖 DOMParser，可在 node 单测与浏览器一致运行。

export interface RichRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;      // '#rrggbb' / 'rgb(...)'
  highlight?: string;  // 背景色（仅界面还原，Word 无逐字底纹映射）
  size?: number;       // 磅（pt）
  font?: string;       // 字体族
  br?: boolean;
}

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB_COLOR_RE = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)$/i;
const FONT_FAMILY_RE = /^[a-z0-9 ,.\-]+$/i;

function safeColor(raw: string): string {
  const v = raw.trim();
  if (HEX_COLOR_RE.test(v)) return v.toLowerCase();
  if (RGB_COLOR_RE.test(v)) {
    const nums = v.match(/\d+/g) || [];
    const [r, g, b] = nums.map(Number);
    if (r <= 255 && g <= 255 && b <= 255) return '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
  }
  return '';
}

/** 任意单位字号 → 磅（pt），夹到 4–72、半磅取整 */
function safeSizePt(raw: string): number {
  const m = /^(\d+(?:\.\d+)?)(pt|px|em|rem|%)?$/i.exec(raw.trim());
  if (!m) return 0;
  let n = parseFloat(m[1]);
  const unit = (m[2] || 'pt').toLowerCase();
  if (unit === 'px') n *= 0.75;
  else if (unit === 'em' || unit === 'rem') n *= 12;
  else if (unit === '%') n *= 0.12;
  if (!isFinite(n) || n <= 0) return 0;
  return Math.min(72, Math.max(4, Math.round(n * 2) / 2));
}

function safeFontFamily(raw: string): string {
  const v = raw.replace(/["']/g, '').trim();
  return FONT_FAMILY_RE.test(v) ? v.slice(0, 60) : '';
}

interface InlineStyle {
  color?: string;
  highlight?: string;
  size?: number;
  font?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
}

/** 从一段 style 属性值里抽取白名单样式（未知属性一律忽略） */
function parseInlineStyle(styleAttr: string): InlineStyle {
  const out: InlineStyle = {};
  for (const decl of String(styleAttr || '').split(';')) {
    const idx = decl.indexOf(':');
    if (idx < 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const value = decl.slice(idx + 1).trim();
    if (!prop || !value) continue;
    if (prop === 'color') { const c = safeColor(value); if (c) out.color = c; }
    else if (prop === 'background-color' || prop === 'background') { const c = safeColor(value); if (c) out.highlight = c; }
    else if (prop === 'font-size') { const s = safeSizePt(value); if (s) out.size = s; }
    else if (prop === 'font-family') { const f = safeFontFamily(value); if (f) out.font = f; }
    else if (prop === 'font-weight') { const n = parseInt(value, 10); if (n >= 600 || /^bold$/i.test(value)) out.bold = true; }
    else if (prop === 'font-style') { if (/italic|oblique/i.test(value)) out.italic = true; }
    else if (prop === 'text-decoration' || prop === 'text-decoration-line') {
      if (/underline/i.test(value)) out.underline = true;
      if (/line-through/i.test(value)) out.strike = true;
    }
  }
  return out;
}

/** 由白名单样式重建一段安全的 style 属性串（无引号、无 url、无分号注入） */
function styleToSafeAttr(s: InlineStyle): string {
  const parts: string[] = [];
  if (s.color) parts.push(`color:${s.color}`);
  if (s.highlight) parts.push(`background-color:${s.highlight}`);
  if (s.size) parts.push(`font-size:${s.size}pt`);
  if (s.font) parts.push(`font-family:${s.font.replace(/;/g, '')}`);
  if (s.bold) parts.push('font-weight:bold');
  if (s.italic) parts.push('font-style:italic');
  const deco = [s.underline ? 'underline' : '', s.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  if (deco) parts.push(`text-decoration:${deco}`);
  return parts.join(';');
}

const TAG_RE = /<(\/?)(br|span|strong|strike|del|em|b|i|u|s)(?![a-zA-Z])([^>]*)>/gi;
const STYLE_ATTR_RE = /style\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

function styleOfAttrs(attrs: string): InlineStyle {
  const m = STYLE_ATTR_RE.exec(attrs || '');
  return parseInlineStyle((m && (m[1] ?? m[2])) || '');
}

const EMP_MAP: Record<string, 'bold' | 'italic' | 'underline' | 'strike'> = {
  b: 'bold', strong: 'bold', i: 'italic', em: 'italic', u: 'underline', s: 'strike', strike: 'strike', del: 'strike',
};

function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function decodeText(s: string): string {
  return s
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#0?39;/g, "'").replace(/&apos;/gi, "'")
    .replace(/&nbsp;/g, ' ').replace(/&amp;/gi, '&');
}

const CANON_EMP: Record<string, string> = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', s: 's', strike: 's', del: 's' };
const ALL_TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g;

/**
 * 受限净化：只保留 B/I/U/S/BR 与带安全内联样式的 SPAN；其余标签整块丢弃（保留其内部文本），
 * 所有属性只从白名单值重建。供保存前洗 contenteditable 的 innerHTML。
 */
export function sanitizeRichHtml(html: string): string {
  const src = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  const out: string[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  ALL_TAG_RE.lastIndex = 0;
  while ((m = ALL_TAG_RE.exec(src))) {
    out.push(escapeText(decodeText(src.slice(last, m.index))));
    last = m.index + m[0].length;
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    if (name === 'br') { out.push('<br>'); continue; }
    if (name === 'span') {
      if (closing) out.push('</span>');
      else { const style = styleToSafeAttr(styleOfAttrs(m[3])); out.push(style ? `<span style="${style}">` : ''); }
      continue;
    }
    const canon = CANON_EMP[name];
    if (canon) out.push(closing ? `</${canon}>` : `<${canon}>`);
    // 其它标签（含 script/img/a/…）整块丢弃，内部文本在下一段保留
  }
  out.push(escapeText(decodeText(src.slice(last))));
  return out.join('');
}

/** 是否含任何富标记（含仅字色/字号这类无 b/i/u 的 span） */
export function htmlHasMarkup(html: string): boolean {
  const src = String(html || '');
  if (/<\/?(?:b|strong|i|em|u|s|strike|del)\b/i.test(src)) return true;
  TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG_RE.exec(src))) {
    if (m[1] !== '/' && m[2].toLowerCase() === 'span' && styleToSafeAttr(styleOfAttrs(m[3]))) return true;
  }
  return false;
}

/** HTML → 纯文本（<br> 变换行） */
export function richHtmlToText(html: string): string {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .trim();
}

/**
 * HTML → Word 的 TextRun 序列：保留加粗/斜体/下划线/删除线/换行，以及逐字的颜色/字号/字体。
 * 用一层样式栈处理 tag 与 span 的嵌套，最终取生效值（内层覆盖外层）。
 */
export function richHtmlToRuns(html: string): RichRun[] {
  const src = String(html || '');
  const runs: RichRun[] = [];
  const frames: (InlineStyle & { kind: 'emp' | 'span'; emp?: 'bold' | 'italic' | 'underline' | 'strike' })[] = [];
  let last = 0;
  const eff = () => {
    const e: Required<Pick<RichRun, 'bold' | 'italic' | 'underline' | 'strike'>> & { color?: string; size?: number; font?: string; highlight?: string } = { bold: false, italic: false, underline: false, strike: false };
    for (const f of frames) {
      if (f.kind === 'emp' && f.emp) e[f.emp] = true;
      if (f.bold) e.bold = true;
      if (f.italic) e.italic = true;
      if (f.underline) e.underline = true;
      if (f.strike) e.strike = true;
      if (f.color) e.color = f.color;
      if (f.size) e.size = f.size;
      if (f.font) e.font = f.font;
      if (f.highlight) e.highlight = f.highlight;
    }
    return e;
  };
  const push = (text: string) => {
    if (!text) return;
    const decoded = decodeText(text);
    if (!decoded) return;
    const s = eff();
    runs.push({
      text: decoded,
      ...(s.bold ? { bold: true } : {}),
      ...(s.italic ? { italic: true } : {}),
      ...(s.underline ? { underline: true } : {}),
      ...(s.strike ? { strike: true } : {}),
      ...(s.color ? { color: s.color } : {}),
      ...(s.highlight ? { highlight: s.highlight } : {}),
      ...(s.size ? { size: s.size } : {}),
      ...(s.font ? { font: s.font } : {}),
    });
  };
  let m: RegExpExecArray | null;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(src))) {
    push(src.slice(last, m.index));
    last = m.index + m[0].length;
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    if (name === 'br') { if (!closing) runs.push({ text: '', br: true }); continue; }
    if (name === 'span') {
      if (closing) { for (let i = frames.length - 1; i >= 0; i--) if (frames[i].kind === 'span') { frames.splice(i, 1); break; } }
      else frames.push({ kind: 'span', ...styleOfAttrs(m[3]) });
      continue;
    }
    const emp = EMP_MAP[name];
    if (closing) { for (let i = frames.length - 1; i >= 0; i--) if (frames[i].kind === 'emp' && frames[i].emp === emp) { frames.splice(i, 1); break; } }
    else frames.push({ kind: 'emp', emp });
  }
  push(src.slice(last));
  return runs;
}

/** 纯文本里的 **加粗** / *斜体* → HTML（兼容旧文档与模型输出） */
export function plainToRichHtml(text: string): string {
  const esc = String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return esc
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, (_m, pre: string, body: string) => `${pre}<i>${body}</i>`)
    .replace(/\n/g, '<br>');
}
