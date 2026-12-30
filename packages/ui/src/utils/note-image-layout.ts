/**
 * 笔记图片 Word 式排版（2026-12-30 用户实报：图片大小/位置/周围文字环绕）。
 *
 * 布局数据单独存 localStorage（按图片 URL 索引），**不写进 markdown 正文**——
 * 否则 Vditor 编辑态会露出 `<!--...-->` 属性源码，与「渲染即编辑、不展示源码」冲突。
 * 纯函数 + 持久化收口，便于单测。
 */

export type ImageAlign = 'left' | 'center' | 'right';
export type ImageWrap = 'inline' | 'around' | 'topbottom' | 'front' | 'behind';

export type ImageLayout = {
  /** 宽度（px）；undefined = 自适应且不超过容器 */
  w?: number;
  /** 高度（px）；undefined = 按宽等比 */
  h?: number;
  a?: ImageAlign;
  wr?: ImageWrap;
};

export const IMAGE_LAYOUT_KEY = 'yz.note.image-layout.v1';

export const WRAP_LABELS: Record<ImageWrap, string> = {
  inline: '嵌入型',
  around: '四周型',
  topbottom: '上下型',
  front: '浮于文字上方',
  behind: '衬于文字下方',
};

export const ALIGN_LABELS: Record<ImageAlign, string> = {
  left: '左对齐',
  center: '居中',
  right: '右对齐',
};

export function loadImageLayouts(): Record<string, ImageLayout> {
  try {
    const raw = localStorage.getItem(IMAGE_LAYOUT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveImageLayouts(map: Record<string, ImageLayout>): void {
  try { localStorage.setItem(IMAGE_LAYOUT_KEY, JSON.stringify(map)); } catch { /* 隐私模式忽略 */ }
}

export function clampImageSize(n: unknown): number | undefined {
  const v = Number(n);
  if (!Number.isFinite(v)) return undefined;
  return Math.min(2400, Math.max(40, Math.round(v)));
}

/** 生成图片元素的内联样式（环绕类型决定它在文字流中的位置）。 */
export function imageLayoutStyle(layout?: ImageLayout): Record<string, string> {
  const out: Record<string, string> = {};
  if (layout?.w) out.width = `${layout.w}px`;
  if (layout?.h) out.height = `${layout.h}px`;
  const wrap = layout?.wr || 'inline';
  const align = layout?.a || 'center';
  switch (wrap) {
    case 'around':
      out.float = align === 'right' ? 'right' : 'left';
      out.margin = align === 'right' ? '4px 0 8px 12px' : '4px 12px 8px 0';
      break;
    case 'topbottom':
      out.display = 'block';
      out.margin = align === 'left' ? '8px auto 8px 0' : align === 'right' ? '8px 0 8px auto' : '8px auto';
      break;
    case 'front':
    case 'behind':
      out.position = 'absolute';
      out.zIndex = wrap === 'front' ? '3' : '0';
      out.left = align === 'right' ? 'auto' : align === 'center' ? '50%' : '0';
      out.right = align === 'right' ? '0' : 'auto';
      out.transform = align === 'center' ? 'translateX(-50%)' : 'none';
      out.top = '0';
      break;
    default: // inline 嵌入型：行内块，随文字排布
      out.display = 'inline-block';
      out.verticalAlign = 'middle';
      out.margin = align === 'left' ? '4px 8px 4px 0' : align === 'right' ? '4px 0 4px 8px' : '4px 8px';
      break;
  }
  return out;
}
