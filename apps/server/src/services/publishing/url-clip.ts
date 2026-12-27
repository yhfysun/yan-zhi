// url_clip 采集翻新通道（2026-12-27，对标 SyncCaster）：
// 网页链接 → 正文提取转 Markdown → 进内容包（publish_content source_type='url_clip'）。
import { fetchOutbound, readResponseBytesLimited } from '../outbound-url.js';

export const URL_CLIP_MAX_BYTES = 2 * 1024 * 1024;

export interface ClippedArticle {
  title: string;
  markdown: string;
  excerpt: string;
  sourceUrl: string;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&amp;/g, '&');
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function attr(tag: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i');
  return decodeEntities(re.exec(tag)?.[1] || '');
}

function inlineMarkdown(html: string): string {
  let text = html;
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**');
  text = text.replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, '*$1*');
  text = text.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');
  text = text.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_m, attrs, inner) => {
    const href = attr(`<a ${attrs}>`, 'href');
    const label = stripTags(inner);
    return href && /^https?:\/\//i.test(href) ? `[${label}](${href})` : label;
  });
  text = text.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attr(tag, 'src');
    if (!src) return '';
    return `![${attr(tag, 'alt') || '图片'}](${src})`;
  });
  text = text.replace(/<[^>]+>/g, '');
  return decodeEntities(text).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/** 提取正文 HTML（优先 article/main，其次 body） */
export function extractMainHtml(html: string): string {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe)\b[\s\S]*?<\/\1>/gi, ' ');
  const article = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(cleaned);
  if (article && stripTags(article[1]).length > 120) return article[1];
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(cleaned);
  if (main && stripTags(main[1]).length > 120) return main[1];
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(cleaned);
  return body ? body[1] : cleaned;
}

/** HTML → Markdown（标题/段落/列表/引用/代码/图片/链接） */
export function htmlToMarkdown(html: string): string {
  const main = extractMainHtml(html);
  const blocks: string[] = [];
  const re = /<(h[1-6]|p|li|blockquote|pre|figcaption)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  let matched = false;
  while ((m = re.exec(main))) {
    matched = true;
    const tag = m[1].toLowerCase();
    const inner = m[2];
    if (tag.startsWith('h')) {
      const level = Math.min(6, Number(tag[1]) || 2);
      const text = inlineMarkdown(inner).replace(/\n+/g, ' ');
      if (text) blocks.push(`${'#'.repeat(level)} ${text}`);
    } else if (tag === 'li') {
      const text = inlineMarkdown(inner).replace(/\n+/g, ' ').trim();
      if (text) blocks.push(`- ${text}`);
    } else if (tag === 'blockquote') {
      const text = inlineMarkdown(inner).trim();
      if (text) blocks.push(text.split('\n').map((line) => `> ${line}`).join('\n'));
    } else if (tag === 'pre') {
      const text = stripTags(inner);
      if (text) blocks.push('```\n' + text + '\n```');
    } else {
      const text = inlineMarkdown(inner).trim();
      if (text) blocks.push(text);
    }
  }
  if (!matched) {
    const text = inlineMarkdown(main).trim();
    if (text) blocks.push(text);
  }
  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function extractArticleFromHtml(html: string, sourceUrl: string): ClippedArticle {
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const ogTitle = /<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']*)["']/i.exec(html);
  const title = stripTags(h1?.[1] || ogTitle?.[1] || titleTag?.[1] || '未命名文章').slice(0, 80);
  const markdown = htmlToMarkdown(html);
  if (!markdown) throw new Error('未能从该网页提取到正文');
  const excerpt = markdown.replace(/[#>*`\-\[\]()!]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return { title, markdown, excerpt, sourceUrl };
}

/** 抓取网页并提取正文（走 SSRF 白名单校验的 fetchOutbound） */
export async function clipUrl(url: string): Promise<ClippedArticle> {
  const raw = String(url || '').trim();
  if (!/^https?:\/\//i.test(raw)) throw new Error('只支持 http/https 网页链接');
  const response = await fetchOutbound(raw, { headers: { Accept: 'text/html,application/xhtml+xml' } }, { label: '网页采集' });
  if (!response.ok) throw new Error(`网页抓取失败：HTTP ${response.status}`);
  const bytes = await readResponseBytesLimited(response, URL_CLIP_MAX_BYTES);
  const html = bytes.toString('utf8');
  return extractArticleFromHtml(html, raw);
}
