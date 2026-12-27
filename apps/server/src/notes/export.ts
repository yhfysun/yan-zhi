// 笔记导出（2026-12-27）：Markdown / PDF / 长图。
// PDF/长图优先用本机 Playwright 渲染；不可用时退回可打印 HTML（浏览器另存为 PDF/长图）。
import type { NoteItem } from './service.js';

export type NoteExportFormat = 'md' | 'pdf' | 'png' | 'longimage' | 'html';

export interface NoteExportResult {
  format: NoteExportFormat;
  filename: string;
  mime: string;
  /** 文本型内容（md/html） */
  content?: string;
  /** 二进制型内容（pdf/png）的 base64 */
  base64?: string;
  fallback?: boolean;
}

function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeFilename(title: string): string {
  return (String(title || '笔记').replace(/[\\/:*?"<>|]/g, '_').trim() || '笔记').slice(0, 60);
}

export function noteToMarkdown(note: NoteItem): string {
  const lines: string[] = [`# ${note.title}`, ''];
  if (note.categoryName) lines.push(`> 分类：${note.categoryName}`, '');
  lines.push(note.content || '');
  const entries = Object.entries(note.data || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  if (entries.length) {
    lines.push('', '---', '');
    for (const [key, value] of entries) {
      lines.push(`- **${key}**：${Array.isArray(value) ? value.join('、') : String(value)}`);
    }
  }
  return lines.join('\n').trim() + '\n';
}

function markdownLiteToHtml(markdown: string): string {
  const blocks: string[] = [];
  for (const rawLine of String(markdown || '').split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      const level = Math.min(6, heading[1].length + 1);
      blocks.push(`<h${level}>${escapeHtml(heading[2])}</h${level}>`);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      blocks.push(`<li>${escapeHtml(line.replace(/^[-*]\s+/, ''))}</li>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      blocks.push(`<blockquote>${escapeHtml(line.replace(/^>\s?/, ''))}</blockquote>`);
      continue;
    }
    blocks.push(`<p>${escapeHtml(line)}</p>`);
  }
  return blocks.join('\n');
}

export function noteToHtml(note: NoteItem): string {
  const body = markdownLiteToHtml(note.content || '');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>${escapeHtml(note.title)}</title>
<style>
  body { margin: 0; padding: 32px 20px; background: #f5f6f8; color: #1f2328; font: 15px/1.75 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 40px 44px; background: #fff; border-radius: 12px; box-shadow: 0 2px 16px rgba(0,0,0,.06); }
  h1 { margin: 0 0 8px; font-size: 26px; line-height: 1.35; }
  .meta { margin: 0 0 24px; color: #6b7280; font-size: 12px; }
  h2, h3, h4 { margin: 22px 0 8px; line-height: 1.4; }
  p { margin: 10px 0; white-space: pre-wrap; }
  blockquote { margin: 12px 0; padding: 8px 14px; border-left: 3px solid #93c5fd; background: #f8fafc; color: #475569; }
  li { margin: 6px 0; }
  @media print { body { background: #fff; padding: 0; } main { box-shadow: none; max-width: none; padding: 0; } }
</style></head>
<body><main>
<h1>${escapeHtml(note.title)}</h1>
<div class="meta">${note.categoryName ? `分类：${escapeHtml(note.categoryName)} · ` : ''}导出时间：${new Date().toLocaleString('zh-CN')}</div>
${body || '<p>（空笔记）</p>'}
</main></body></html>`;
}

async function renderWithPlaywright(html: string, format: 'pdf' | 'png'): Promise<Buffer | null> {
  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 900, height: 1200 }, deviceScaleFactor: 2 });
      await page.setContent(html, { waitUntil: 'load' });
      if (format === 'pdf') {
        return await page.pdf({ format: 'A4', printBackground: true, margin: { top: '16mm', bottom: '16mm', left: '14mm', right: '14mm' } });
      }
      return await page.screenshot({ fullPage: true, type: 'png' });
    } finally {
      await browser.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

/** 导出笔记：md 直接生成；pdf / png(longimage) 优先 Playwright，失败退回可打印 HTML */
export async function exportNote(note: NoteItem, formatInput: string): Promise<NoteExportResult> {
  const raw = String(formatInput || 'md').toLowerCase();
  const format: NoteExportFormat = raw === 'pdf' || raw === 'png' || raw === 'longimage' || raw === 'html' ? raw : 'md';
  const base = safeFilename(note.title);
  if (format === 'md') {
    return { format: 'md', filename: `${base}.md`, mime: 'text/markdown; charset=utf-8', content: noteToMarkdown(note) };
  }
  const html = noteToHtml(note);
  if (format === 'html') {
    return { format: 'html', filename: `${base}.html`, mime: 'text/html; charset=utf-8', content: html };
  }
  const buffer = await renderWithPlaywright(html, format === 'pdf' ? 'pdf' : 'png');
  if (buffer) {
    return format === 'pdf'
      ? { format: 'pdf', filename: `${base}.pdf`, mime: 'application/pdf', base64: buffer.toString('base64') }
      : { format, filename: `${base}.png`, mime: 'image/png', base64: buffer.toString('base64') };
  }
  // 兜底：返回可打印 HTML（前端可直接打开打印为 PDF/长图）
  return { format, filename: `${base}.html`, mime: 'text/html; charset=utf-8', content: html, fallback: true };
}
