/**
 * 笔记段落 Word 式排版（对齐 / 行距 / 缩进 / 段间距）。
 *
 * 与 `note-image-layout.ts` 同策略：排版数据单独存 localStorage，**不写进 markdown 正文**，
 * 避免 Vditor 编辑态露出 HTML 属性源码，保持「渲染即编辑、不展示源码」。
 * 纯函数 + 持久化收口，便于单测。
 */

export type ParaAlign = 'left' | 'center' | 'right' | 'justify';

export type ParagraphLayout = {
  /** 水平对齐；undefined = 默认左对齐 */
  a?: ParaAlign;
  /** 行距倍数（1.2 ~ 2.4） */
  lh?: number;
  /** 首行缩进 em（0 ~ 4） */
  indent?: number;
  /** 段前/段后间距 px（0 ~ 32） */
  gap?: number;
  /** 字号 px（12 ~ 32） */
  fs?: number;
  /** 字体族（如 宋体 / 黑体 / 微软雅黑 / 等宽） */
  ff?: string;
  /** 文字颜色 */
  color?: string;
  /** 高亮背景色 */
  bg?: string;
};

export const PARAGRAPH_LAYOUT_KEY = 'yz.note.paragraph-layout.v1';

export const PARA_ALIGN_LABELS: Record<ParaAlign, string> = {
  left: '左对齐',
  center: '居中',
  right: '右对齐',
  justify: '两端对齐',
};

/** 段落签名：标准化后的文本（限长），作为排版索引。 */
export function paragraphKey(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** 按「dataset 签名 → 精确签名 → 文本前缀」找回段落排版，文末续写不丢格式。 */
export function findParagraphLayout(
  layouts: Record<string, ParagraphLayout>,
  el: HTMLElement,
): ParagraphLayout | undefined {
  const key = el.dataset.yzParaKey || paragraphKey(el.textContent || '');
  if (layouts[key]) return layouts[key];
  for (const [savedKey, layout] of Object.entries(layouts)) {
    if (savedKey.length >= 4 && key.startsWith(savedKey)) return layout;
  }
  return undefined;
}

export function loadParagraphLayouts(): Record<string, ParagraphLayout> {
  try {
    const raw = localStorage.getItem(PARAGRAPH_LAYOUT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveParagraphLayouts(map: Record<string, ParagraphLayout>): void {
  try { localStorage.setItem(PARAGRAPH_LAYOUT_KEY, JSON.stringify(map)); } catch { /* 隐私模式忽略 */ }
}

export function clampParagraphLayout(v: unknown, min: number, max: number): number | undefined {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(max, Math.max(min, n));
}

/** 生成段落内联样式；空布局返回空对象，不覆盖继承样式。 */
export function paragraphLayoutStyle(layout?: ParagraphLayout): Record<string, string> {
  if (!layout) return {};
  const out: Record<string, string> = {};
  if (layout.a) out.textAlign = layout.a;
  if (layout.lh) out.lineHeight = String(layout.lh);
  if (layout.indent) out.textIndent = `${layout.indent}em`;
  if (layout.gap !== undefined) {
    out.marginTop = `${layout.gap}px`;
    out.marginBottom = `${layout.gap}px`;
  }
  if (layout.fs) out.fontSize = `${layout.fs}px`;
  if (layout.ff) out.fontFamily = layout.ff;
  if (layout.color) out.color = layout.color;
  if (layout.bg) out.backgroundColor = layout.bg;
  return out;
}

/** 保存段落排版并同时写全文/前缀两个索引，续写后不丢排版。 */
export function saveParagraphLayout(
  layouts: Record<string, ParagraphLayout>,
  el: HTMLElement,
  patch: Partial<ParagraphLayout>,
): ParagraphLayout {
  const found = findParagraphLayout(layouts, el);
  const key = el.dataset.yzParaKey || paragraphKey(el.textContent || '');
  // 渲染态命中前缀索引时沿用旧 key，避免改字后样式分裂成新条目
  const storeKey = el.dataset.yzParaKey || (found && Object.keys(layouts).find((k) => layouts[k] === found)) || key;
  const next = { ...(layouts[storeKey] || {}), ...patch };
  layouts[storeKey] = next;
  saveParagraphLayouts(layouts);
  applyParagraphLayout(el, next);
  return next;
}

/** 把段落排版应用到元素上（并把签名挂到 dataset，续写时仍可找回）。 */
export function applyParagraphLayout(el: HTMLElement, layout?: ParagraphLayout): void {
  const key = el.dataset.yzParaKey || paragraphKey(el.textContent || '');
  if (key) el.dataset.yzParaKey = key;
  const style = paragraphLayoutStyle(layout);
  const css: Record<string, string> = {
    'text-align': style.textAlign || '',
    'line-height': style.lineHeight || '',
    'text-indent': style.textIndent || '',
    'margin-top': style.marginTop || '',
    'margin-bottom': style.marginBottom || '',
    'font-size': style.fontSize || '',
    'font-family': style.fontFamily || '',
    color: style.color || '',
    'background-color': style.backgroundColor || '',
  };
  for (const [prop, value] of Object.entries(css)) {
    if (value) el.style.setProperty(prop, value);
    else el.style.removeProperty(prop);
  }
}
