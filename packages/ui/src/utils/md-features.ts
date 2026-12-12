// 统一 Markdown「内容表达力」里的**零依赖**部分（编辑器阅读器对标优化，2026-12-12）。
//
// 拆出本文件的目的：对话正文（useChat.ts）刻意把 highlight.js / katex 保持**懒加载**，
// 不进首屏静态链路（见 useChat.ts:21-25 的实报卡顿修复）。任务清单 / callout 这两项
// 只依赖 markdown-it 本身，无需 katex/highlight —— 放这里，对话端可安全复用同一实现，
// 既拿到统一观感，又不会把重依赖拽进聊天包。
import type MarkdownIt from 'markdown-it';

type MDIt = InstanceType<typeof MarkdownIt>;

export interface TocItem {
  level: number;
  id: string;
  text: string;
}

/** GitHub 风格 callout 类型 → 中文标题 + 语义色 class */
export const CALLOUT_TYPES: Record<string, { label: string; cls: string }> = {
  note: { label: '说明', cls: 'note' },
  tip: { label: '提示', cls: 'tip' },
  important: { label: '重要', cls: 'important' },
  warning: { label: '警告', cls: 'warning' },
  caution: { label: '危险', cls: 'caution' },
};

/** 标题文本 → 稳定 slug（保留 CJK，空白转 -，去掉标点） */
export function slugify(text: string): string {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[\s]+/g, '-')
    .replace(/[^\p{L}\p{N}\-_]/gu, '')
    .slice(0, 64) || 'h';
}

/** callout 块规则：消费连续的 `>` 行，首行形如 `> [!TYPE]` 时渲染成语义色卡片 */
export function installCallout(md: MDIt) {
  md.block.ruler.before('blockquote', 'callout', (state, startLine, endLine, silent) => {
    const start = state.bMarks[startLine] + state.tShift[startLine];
    const max = state.eMarks[startLine];
    const firstLine = state.src.slice(start, max);
    const m = /^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(firstLine);
    if (!m) return false;
    if (silent) return true;

    const type = m[1].toLowerCase();
    const innerLines: string[] = [m[2]];
    let nextLine = startLine + 1;
    while (nextLine < endLine) {
      const s = state.bMarks[nextLine] + state.tShift[nextLine];
      const e = state.eMarks[nextLine];
      const line = state.src.slice(s, e);
      const gm = /^\s*>\s?(.*)$/.exec(line);
      if (!gm) break;
      innerLines.push(gm[1]);
      nextLine++;
    }
    const token = state.push('callout', '', 0);
    token.meta = { type, inner: innerLines.join('\n') };
    token.map = [startLine, nextLine];
    state.line = nextLine;
    return true;
  });

  md.renderer.rules.callout = (tokens, idx) => {
    const { type, inner } = tokens[idx].meta as { type: string; inner: string };
    const conf = CALLOUT_TYPES[type] || CALLOUT_TYPES.note;
    const body = md.render(inner);
    return `<div class="md-callout md-callout-${conf.cls}"><div class="md-callout-title">${conf.label}</div><div class="md-callout-body">${body}</div></div>`;
  };
}

/** 把 `<li>[ ]` / `<li>[x]` 转成禁用复选框（只读态观感）。html:false 下输出仍可控，安全。 */
export function enhanceTaskLists(html: string): string {
  return html
    .replace(/<li>\s*\[ \]/g, '<li class="md-task"><input type="checkbox" class="md-task-check" disabled>')
    .replace(/<li>\s*\[[xX]\]/g, '<li class="md-task"><input type="checkbox" class="md-task-check" checked disabled>');
}
