// Word（.docx）→ 内置可编辑格式（.ydoc / DocumentInstance）
//
// 目标：**保住样式**地导入，让用户在应用内编辑普通 Word 文档后还能导回 Word。
// 读取 OOXML 的逐字样式（加粗/斜体/下划线/删除线、颜色、字号、字体）与段落样式
// （对齐、缩进、段前后距、行距），落成 .ydoc 的 `html`（受限内联样式）+ `style`。
//
// 边界（诚实）：这是「重排式」文档模型，**不承载文本框、浮动/绝对定位图形、分栏、
// 页眉页脚、精确页面几何**。设计型文档（简历/海报）导入后版式会重排——那类要
// 原样可编辑只能靠真引擎。普通文稿（报告/正文/表格/列表）能高保真往返。
//
// 运行时用 DOMParser（浏览器/jsdom）；jszip 已在依赖内。

import type { DocumentInstance, DocumentSection, SectionStyle } from './document-types';

export type DocxToYdocResult =
  | { ok: true; doc: DocumentInstance; truncated: boolean }
  | { ok: false; error: string };

const MAX_SECTIONS = 240;
const INLINE_IMAGE_MAX = 8 * 1024 * 1024; // 8MB
const IMG_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
const ALIGN_FROM_W: Record<string, NonNullable<SectionStyle['align']>> = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', both: 'justify', justify: 'justify' };

function elChildrenByLocal(el: Element, local: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < el.children.length; i++) if (el.children[i].localName === local) out.push(el.children[i]);
  return out;
}
function firstByLocal(el: Element, local: string): Element | null {
  for (let i = 0; i < el.children.length; i++) if (el.children[i].localName === local) return el.children[i];
  return null;
}
/** 后代（任意深度）按 localName 取，DOM 顺序 */
function descendantsByLocal(root: Element, local: string): Element[] {
  const all = root.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i++) if (all[i].localName === local) out.push(all[i]);
  return out;
}
function attrW(el: Element | null, name: string): string {
  if (!el) return '';
  // OOXML 属性多为 w: 命名空间；用 localName 遍历取
  const attrs = el.attributes;
  for (let i = 0; i < attrs.length; i++) if (attrs[i].localName === name) return attrs[i].value;
  return '';
}

function escapeHtml(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function safeHexColor(raw: string): string {
  const v = (raw || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(v)) return '#' + v.toLowerCase();
  if (/^[0-9a-fA-F]{3}$/.test(v)) { const [r, g, b] = v; return '#' + (r + r + g + g + b + b).toLowerCase(); }
  return '';
}
function safeFont(raw: string): string {
  const v = raw.replace(/["']/g, '').trim();
  return /^[a-z0-9 ,.\-]+$/i.test(v) ? v.slice(0, 60) : '';
}

interface RunStyle { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string; size?: number; font?: string; highlight?: string }

const HIGHLIGHT_NAMED: Record<string, string> = {
  yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff',
  red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080', darkGray: '#404040', black: '#000000',
};

function readRunStyle(rPr: Element | null): RunStyle {
  const s: RunStyle = {};
  if (!rPr) return s;
  for (const c of Array.from(rPr.children)) {
    const n = c.localName;
    if (n === 'b') { if (attrW(c, 'val') !== 'false' && attrW(c, 'val') !== '0') s.bold = true; }
    else if (n === 'i') { if (attrW(c, 'val') !== 'false' && attrW(c, 'val') !== '0') s.italic = true; }
    else if (n === 'u') { const v = attrW(c, 'val'); if (v && v !== 'none') s.underline = true; }
    else if (n === 'strike' || n === 'dstrike') { if (attrW(c, 'val') !== 'false' && attrW(c, 'val') !== '0') s.strike = true; }
    else if (n === 'color') { const col = safeHexColor(attrW(c, 'val')); if (col && col !== '#000000') s.color = col; }
    else if (n === 'sz') { const half = parseInt(attrW(c, 'val'), 10); if (half > 0) s.size = Math.min(72, Math.max(4, Math.round(half / 2))); }
    else if (n === 'rFonts') { const f = safeFont(attrW(c, 'ascii') || attrW(c, 'hAnsi') || attrW(c, 'cs')); if (f) s.font = f; }
    else if (n === 'highlight') { const h = HIGHLIGHT_NAMED[attrW(c, 'val')]; if (h) s.highlight = h; }
  }
  return s;
}

function runToHtml(style: RunStyle, text: string): string {
  const esc = escapeHtml(text);
  let inner = esc;
  if (style.bold) inner = `<b>${inner}</b>`;
  if (style.italic) inner = `<i>${inner}</i>`;
  if (style.underline) inner = `<u>${inner}</u>`;
  if (style.strike) inner = `<s>${inner}</s>`;
  const spanStyle: string[] = [];
  if (style.color) spanStyle.push(`color:${style.color}`);
  if (style.highlight) spanStyle.push(`background-color:${style.highlight}`);
  if (style.size) spanStyle.push(`font-size:${style.size}pt`);
  if (style.font) spanStyle.push(`font-family:${style.font.replace(/;/g, '')}`);
  return spanStyle.length ? `<span style="${spanStyle.join(';')}">${inner}</span>` : inner;
}

/** 段落内 run 序列 → 受限 html + 纯文本（含 w:br 换行、w:tab 空格） */
function runsHtmlAndText(p: Element): { html: string; text: string } {
  const runs = descendantsByLocal(p, 'r');
  const htmlParts: string[] = [];
  let plain = '';
  for (const r of runs) {
    const style = readRunStyle(firstByLocal(r, 'rPr'));
    // 逐子节点，保持 w:t / w:br / w:tab 顺序
    for (const c of Array.from(r.children)) {
      const n = c.localName;
      if (n === 't') { const t = c.textContent || ''; htmlParts.push(runToHtml(style, t)); plain += t; }
      else if (n === 'br') { htmlParts.push('<br>'); plain += '\n'; }
      else if (n === 'tab') { htmlParts.push(runToHtml(style, '\u00a0\u00a0')); plain += '  '; }
      else if (n === 'cr' || n === 'softHyphen') { /* 忽略 */ }
    }
  }
  return { html: htmlParts.join(''), text: plain.trim() };
}

/** 含嵌入图片？返回 data URL（首图）——drawing(a:blip) 或 pict(v:imagedata) */
function paragraphImage(p: Element, imageMap: Map<string, string>): string | null {
  const ids = new Set<string>();
  for (const blip of descendantsByLocal(p, 'blip')) { const id = attrW(blip, 'embed') || attrW(blip, 'link'); if (id) ids.add(id); }
  for (const im of descendantsByLocal(p, 'imagedata')) { const id = attrW(im, 'id'); if (id) ids.add(id); }
  for (const id of ids) { const url = imageMap.get(id); if (url) return url; }
  return null;
}
function paragraphHasText(p: Element): boolean {
  return descendantsByLocal(p, 't').some((t) => (t.textContent || '').trim().length > 0);
}
function paragraphHasDrawing(p: Element): boolean {
  return descendantsByLocal(p, 'drawing').length > 0 || descendantsByLocal(p, 'pict').length > 0 || descendantsByLocal(p, 'blip').length > 0;
}
function paragraphPageBreak(p: Element): boolean {
  for (const br of descendantsByLocal(p, 'br')) if (attrW(br, 'type') === 'page') return true;
  return false;
}

function readParagraphStyle(pPr: Element | null): SectionStyle | undefined {
  if (!pPr) return undefined;
  const st: SectionStyle = {};
  const jc = firstByLocal(pPr, 'jc');
  if (jc) { const a = ALIGN_FROM_W[attrW(jc, 'val')]; if (a) st.align = a; }
  const ind = firstByLocal(pPr, 'ind');
  if (ind) {
    const left = parseInt(attrW(ind, 'left') || attrW(ind, 'start') || '0', 10);
    if (left > 0) st.indent = Math.round((left / 20) * 2) / 2; // twips→pt
  }
  const sp = firstByLocal(pPr, 'spacing');
  if (sp) {
    const before = parseInt(attrW(sp, 'before') || '0', 10);
    const after = parseInt(attrW(sp, 'after') || '0', 10);
    if (before > 0) st.before = Math.round((before / 20) * 2) / 2;
    if (after > 0) st.after = Math.round((after / 20) * 2) / 2;
    if (attrW(sp, 'lineRule') !== 'exact' && attrW(sp, 'lineRule') !== 'atLeast') {
      const line = parseInt(attrW(sp, 'line') || '0', 10);
      if (line > 0) st.line = Math.round((line / 240) * 100) / 100;
    }
  }
  return Object.keys(st).length ? st : undefined;
}

function headingLevelOf(pPr: Element | null): 1 | 2 | 3 | 0 {
  if (!pPr) return 0;
  const ps = firstByLocal(pPr, 'pStyle');
  const val = attrW(ps, 'val') || '';
  const m = /(?:heading|标题|title)\s*([1-9])?/i.exec(val);
  if (m) {
    const lv = m[1] ? parseInt(m[1], 10) : 1; // Title → 1
    return (Math.min(3, Math.max(1, lv)) as 1 | 2 | 3);
  }
  return 0;
}

interface ListInfo { kind: 'bullets' | 'ordered'; id: string; ilvl: string }
function readListInfo(pPr: Element | null, numbering: Map<string, string>): ListInfo | null {
  if (!pPr) return null;
  const numPr = firstByLocal(pPr, 'numPr');
  if (!numPr) return null;
  const numId = attrW(firstByLocal(numPr, 'numId'), 'val') || '0';
  const ilvl = attrW(firstByLocal(numPr, 'ilvl'), 'val') || '0';
  const fmt = numbering.get(numId); // 'bullet' | 'decimal' | ... (best-effort)
  return { kind: fmt && fmt !== 'bullet' ? 'ordered' : 'bullets', id: numId + ':' + ilvl, ilvl };
}

/** table → { columns, rows }（单元格内多段用 \n 连接，样式不保） */
function readTable(tbl: Element): { columns: string[]; rows: Array<Array<string | number | null>> } | null {
  const rowsEls = elChildrenByLocal(tbl, 'tr');
  if (!rowsEls.length) return null;
  const matrix: string[][] = rowsEls.map((tr) =>
    elChildrenByLocal(tr, 'tc').map((tc) =>
      descendantsByLocal(tc, 'p').map((p) => runsHtmlAndText(p).text).filter(Boolean).join('\n')));
  const width = Math.max(...matrix.map((r) => r.length), 0);
  if (!width) return null;
  // 首行视作表头；无表头迹象（首行全是空）则合成列名
  const hasHeader = matrix[0] && matrix[0].some((c) => c.trim());
  const header = hasHeader ? matrix[0].map((c, i) => c.trim() || `列${i + 1}`) : matrix[0].map((_, i) => `列${i + 1}`);
  const body = hasHeader ? matrix.slice(1) : matrix;
  const rows = body.map((r) => {
    const out: Array<string | number | null> = [];
    for (let i = 0; i < width; i++) {
      const cell = (r[i] ?? '').trim();
      const asNum = cell !== '' && /^-?[\d,]+(\.\d+)?%?$/.test(cell) ? Number(cell.replace(/,/g, '')) : NaN;
      out.push(!isNaN(asNum) && cell.slice(-1) !== '%' ? asNum : (cell || null));
    }
    return out;
  });
  return { columns: header, rows };
}

async function loadText(zip: import('jszip'), path: string): Promise<string | null> {
  const f = zip.file(path);
  return f ? f.async('string') : null;
}
async function loadBinary(zip: import('jszip'), path: string): Promise<Uint8Array | null> {
  const f = zip.file(path);
  return f ? f.async('uint8array') : null;
}
function b64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  return btoa(bin);
}

function parseRelTargets(relsXml: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!relsXml) return map;
  try {
    const doc = new DOMParser().parseFromString(relsXml, 'application/xml');
    for (const rel of Array.from(doc.getElementsByTagName('*'))) {
      if (rel.localName !== 'Relationship') continue;
      const id = rel.getAttribute('Id');
      let target = rel.getAttribute('Target') || '';
      if (id && target) { target = target.replace(/^\/?word\//, '').replace(/^\//, ''); map.set(id, target.startsWith('media/') ? target : 'word/' + target); }
    }
  } catch { /* ignore */ }
  return map;
}

function parseNumbering(numberingXml: string | null): Map<string, string> {
  // numId → 首个 lvl 的 numFmt（'bullet'/'decimal'/...）
  const map = new Map<string, string>();
  if (!numberingXml) return map;
  try {
    const doc = new DOMParser().parseFromString(numberingXml, 'application/xml');
    const abstractFmt = new Map<string, string>();
    for (const an of Array.from(doc.getElementsByTagName('*'))) {
      if (an.localName !== 'abstractNum') continue;
      const aId = attrW(an, 'abstractNumId');
      const lvl = an.getElementsByTagName('*');
      for (let i = 0; i < lvl.length; i++) if (lvl[i].localName === 'numFmt') { abstractFmt.set(aId, attrW(lvl[i], 'val')); break; }
    }
    for (const num of Array.from(doc.getElementsByTagName('*'))) {
      if (num.localName !== 'num') continue;
      const numId = attrW(num, 'numId');
      const aId = attrW(firstByLocal(num, 'abstractNumId'), 'val');
      const fmt = abstractFmt.get(aId);
      if (numId && fmt) map.set(numId, fmt);
    }
  } catch { /* ignore */ }
  return map;
}

function normalizeCoreTitle(coreXml: string | null): string {
  if (!coreXml) return '';
  try {
    const doc = new DOMParser().parseFromString(coreXml, 'application/xml');
    for (const el of Array.from(doc.getElementsByTagName('*'))) if (el.localName === 'title') return (el.textContent || '').trim();
  } catch { /* ignore */ }
  return '';
}

function isEmptyStyle(st?: SectionStyle): boolean { return !st || !Object.keys(st).length; }

export async function convertDocxToYdoc(bytes: Uint8Array, fallbackTitle = '导入的文档'): Promise<DocxToYdocResult> {
  let JSZip: typeof import('jszip');
  try { JSZip = (await import('jszip')).default; }
  catch { return { ok: false, error: '缺少 jszip 依赖，无法解析 docx' }; }
  let zip: import('jszip');
  try { zip = await JSZip.loadAsync(bytes); }
  catch { return { ok: false, error: '文件不是有效的 .docx（无法作为 zip 打开）' }; }

  const documentXml = await loadText(zip, 'word/document.xml');
  if (!documentXml) return { ok: false, error: '未找到 word/document.xml（可能是加密或损坏的 .doc）' };

  let xmlDoc: Document;
  try { xmlDoc = new DOMParser().parseFromString(documentXml, 'application/xml'); }
  catch (e) { return { ok: false, error: `document.xml 解析失败：${e instanceof Error ? e.message : String(e)}` }; }
  if (xmlDoc.getElementsByTagName('parsererror').length) return { ok: false, error: 'document.xml 格式错误' };

  const body = xmlDoc.getElementsByTagName('body')[0] || descendantsByLocal(xmlDoc.documentElement, 'body')[0];
  if (!body) return { ok: false, error: '文档主体为空' };

  // 关系 + 图片
  const rels = parseRelTargets(await loadText(zip, 'word/_rels/document.xml.rels'));
  const imageMap = new Map<string, string>();
  for (const [rid, target] of rels) {
    if (!/media\//i.test(target)) continue;
    const ext = (target.split('.').pop() || '').toLowerCase();
    const mime = IMG_MIME[ext];
    if (!mime) continue;
    const data = await loadBinary(zip, target);
    if (!data || data.length > INLINE_IMAGE_MAX) continue;
    imageMap.set(rid, `data:${mime};base64,${b64(data)}`);
  }

  const numbering = parseNumbering(await loadText(zip, 'word/numbering.xml'));

  const sections: DocumentSection[] = [];
  let truncated = false;
  const push = (s: DocumentSection) => {
    if (sections.length >= MAX_SECTIONS) { truncated = true; return; }
    sections.push(s);
  };

  // 连续列表项分组
  let pendingList: { kind: 'bullets' | 'ordered'; id: string; items: string[] } | null = null;
  const flushList = () => { if (pendingList) { push({ kind: pendingList.kind, items: pendingList.items }); pendingList = null; } };

  let docTitle = '';
  const topChildren = Array.from(body.children).filter((c) => c.localName === 'p' || c.localName === 'tbl');
  for (const child of topChildren) {
    if (child.localName === 'tbl') {
      flushList();
      const t = readTable(child);
      if (t) push({ kind: 'table', columns: t.columns, rows: t.rows });
      continue;
    }
    // 段落
    const pPr = firstByLocal(child, 'pPr');
    if (paragraphPageBreak(child)) { flushList(); push({ kind: 'pageBreak' }); continue; }

    const list = readListInfo(pPr, numbering);
    if (list) {
      const { text } = runsHtmlAndText(child);
      if (text) {
        if (pendingList && pendingList.id === list.id && pendingList.kind === list.kind) pendingList.items.push(text);
        else { flushList(); pendingList = { kind: list.kind, id: list.id, items: [text] }; }
      }
      continue;
    }
    flushList();

    const img = paragraphImage(child, imageMap);
    const { html, text } = runsHtmlAndText(child);

    if (!text && img) { push({ kind: 'image', src: img }); continue; }
    if (!text) {
      // 空段：仅当带样式且非首个时留作间隔可忽略；这里跳过以省段数
      if (img) push({ kind: 'image', src: img });
      continue;
    }

    const hLevel = headingLevelOf(pPr);
    const style = isEmptyStyle(readParagraphStyle(pPr)) ? undefined : readParagraphStyle(pPr);
    if (hLevel) {
      const sec: DocumentSection = { kind: 'heading', level: hLevel, text, ...(html && html !== escapeHtml(text) ? { html } : {}) };
      if (style) (sec as { style?: SectionStyle }).style = style;
      if (!docTitle && hLevel === 1) docTitle = text;
      push(sec);
    } else {
      const sec: DocumentSection = { kind: 'paragraph', text, ...(html && html !== escapeHtml(text) ? { html } : {}) };
      if (style) (sec as { style?: SectionStyle }).style = style;
      push(sec);
    }
    // 段内既有文字又有图：图单独补一节（近似位置：紧随其后）
    if (img) push({ kind: 'image', src: img });
  }
  flushList();

  if (!sections.length) return { ok: false, error: '文档无可提取的正文内容（可能全是文本框/图形）' };

  const coreTitle = normalizeCoreTitle(await loadText(zip, 'docProps/core.xml'));
  const title = coreTitle || docTitle || fallbackTitle || '导入的文档';

  const doc: DocumentInstance = { type: 'imported', title, sections };
  return { ok: true, doc, truncated };
}
