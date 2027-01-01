/**
 * 笔记编辑器选区与上下文判定（纯 DOM 辅助，零业务依赖）。
 *
 * 供 Word 式浮动格式条、右键菜单、格式栏激活态共用，避免各入口各写一套 selection 判断。
 */
export type NoteContextKind = 'selection' | 'image' | 'table' | 'mind' | 'blank';

export type NoteSelectionInfo = {
  /** 选区纯文本 */
  text: string;
  /** 选区是否落在指定根容器内 */
  inside: boolean;
  /** 选区是否跨多行（浮动条显示字数） */
  multiLine: boolean;
  /** 选区可视矩形（用于定位浮动条） */
  rect: { top: number; bottom: number; left: number; right: number; width: number; height: number } | null;
};

export type NoteContextInfo = {
  kind: NoteContextKind;
  blockId?: string;
  selection: NoteSelectionInfo;
};

function toRect(r: DOMRect | null): NoteSelectionInfo['rect'] {
  if (!r || (!r.width && !r.height)) return null;
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
}

/** 读取当前选区与根容器的关系；跨块/空选区如实返回，不猜测。 */
export function readNoteSelection(root: HTMLElement | null, win: Window = window): NoteSelectionInfo {
  const sel = win.getSelection?.();
  const empty: NoteSelectionInfo = { text: '', inside: false, multiLine: false, rect: null };
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return empty;
  const range = sel.getRangeAt(0);
  const text = sel.toString() || '';
  if (!text.trim()) return empty;
  const inside = !!root && (root.contains(range.commonAncestorContainer) || root === range.commonAncestorContainer);
  const rect = toRect(range.getBoundingClientRect());
  const multiLine = !!rect && rect.height > 24;
  return { text, inside, multiLine, rect };
}

/** 判定当前上下文：优先「有选中文字」→ 图片 → 表格/图表块 → 导图块 → 空白。 */
export function detectNoteContext(root: HTMLElement | null, win: Window = window): NoteContextInfo {
  const selection = readNoteSelection(root, win);
  const sel = win.getSelection?.();
  const node = sel?.anchorNode || null;
  const el = node instanceof Element ? node : node?.parentElement || null;
  const block = el?.closest?.('[data-block-id]') as HTMLElement | null;
  const base: NoteContextInfo = { kind: 'blank', blockId: block?.dataset.blockId, selection };
  if (selection.inside) return { ...base, kind: 'selection' };
  if (el?.closest?.('.bne-img-sel, img')) return { ...base, kind: 'image' };
  if (block?.dataset.blockType === 'chart') return { ...base, kind: 'table' };
  if (block?.dataset.blockType === 'mind') return { ...base, kind: 'mind' };
  return base;
}

/** 浮动条位置：默认在选区上方，上方空间不足则翻到下方，并夹在视口内。 */
export function placeNoteFloating(
  rect: { top: number; bottom: number; left: number; right: number; width: number; height: number },
  barWidth: number,
  barHeight: number,
  viewport: { width: number; height: number },
  preferAbove = true,
): { x: number; y: number; placement: 'above' | 'below' } {
  const gap = 8;
  const placement: 'above' | 'below' = preferAbove && rect.top >= barHeight + gap ? 'above' : 'below';
  const y = placement === 'above'
    ? rect.top - barHeight - gap
    : Math.min(viewport.height - barHeight - 8, rect.bottom + gap);
  const x = Math.max(8, Math.min(viewport.width - barWidth - 8, rect.left + rect.width / 2 - barWidth / 2));
  return { x, y, placement };
}

export type NoteActiveFormats = {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  underline: boolean;
  align?: 'left' | 'center' | 'right' | 'justify';
};

/** 读取当前光标处格式状态（供工具栏激活态高亮；浏览器不支持时安全降级）。 */
export function readActiveFormats(doc: Document = document): NoteActiveFormats {
  const out: NoteActiveFormats = { bold: false, italic: false, strike: false, underline: false };
  try {
    out.bold = !!doc.queryCommandState?.('bold');
    out.italic = !!doc.queryCommandState?.('italic');
    out.strike = !!doc.queryCommandState?.('strikeThrough');
    out.underline = !!doc.queryCommandState?.('underline');
    for (const align of ['left', 'center', 'right', 'justify'] as const) {
      if (doc.queryCommandState?.(`justify${align[0].toUpperCase()}${align.slice(1)}`)) {
        out.align = align;
        break;
      }
    }
  } catch { /* jsdom / 不支持 queryCommandState 时保持默认 */ }
  return out;
}
