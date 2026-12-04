import { load } from 'cheerio';
import { fetchRemoteSourceText } from '../learning/book-source-service.js';

export interface FetchedFoundationChapter {
  title: string;
  content: string;
}

const NOISE_SELECTOR = [
  'script', 'style', 'noscript', 'nav', 'header', 'footer', 'aside',
  '.nav', '.navbar', '.menu', '.sidebar', '.footer', '.header', '.breadcrumb',
  '.mw-editsection', '.reference', '.noprint', '#toc', '.catlinks', '.printfooter',
].join(',');

const CONTENT_SELECTOR = [
  '.mw-parser-output',
  'article',
  '#content',
  '.content',
  '.entry-content',
  '.post-content',
  'main',
].join(',');

function normalizeText(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
}

/**
 * 把抓到的网页正文切成章节。
 *
 * 外链书目既然能在应用里读，就也应该能抓下来缓存后当底本——
 * 这里只做「正文抽取 + 按标题切章」，不判断许可；许可仍由书源目录决定。
 */
export function extractStoryFoundationChapters(html: string, fallbackTitle: string): FetchedFoundationChapter[] {
  const $ = load(String(html || ''));
  $(NOISE_SELECTOR).remove();

  const root = $(CONTENT_SELECTOR).first().length ? $(CONTENT_SELECTOR).first() : $('body');
  const chapters: FetchedFoundationChapter[] = [];
  let title = '';
  let buffer: string[] = [];

  const flush = (): void => {
    const content = buffer.map(normalizeText).filter(Boolean).join('\n\n');
    if (content.length >= 40) {
      chapters.push({ title: title || fallbackTitle, content });
    }
    buffer = [];
  };

  root.find('h1, h2, h3, p, li, blockquote').each((_index, element) => {
    const node = $(element);
    // ★ 别用 element.type 判定标签：cheerio 新版下它可能是 'tag'/'script' 之外的形态，
    //   取不到就整段当正文（实测把标题字也拼进了正文、章节切不开）。直接读 name。
    const tag = String((element as { name?: string }).name || '').toLowerCase();
    const text = normalizeText(node.text());
    if (!text) return;
    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      if (buffer.length) flush();
      title = text.slice(0, 240);
      return;
    }
    if (tag === 'li' && text.length < 12) return;
    buffer.push(text);
  });
  flush();

  if (!chapters.length) {
    const all = normalizeText(root.text());
    if (all) return [{ title: fallbackTitle, content: all }];
  }
  return chapters;
}

/** 抓取外链底本正文（带 process 级缓存，同一 URL 不重复下载）。 */
const remoteCache = new Map<string, FetchedFoundationChapter[]>();

export async function fetchFoundationChapters(
  url: string,
  title: string,
): Promise<FetchedFoundationChapter[]> {
  const key = String(url || '').trim();
  if (!key) throw new Error('这个书目没有可抓取的地址');
  const cached = remoteCache.get(key);
  if (cached) return cached;
  const html = await fetchRemoteSourceText(key);
  const chapters = extractStoryFoundationChapters(html, title);
  if (!chapters.length) throw new Error('抓到的页面里没有可用正文');
  remoteCache.set(key, chapters);
  return chapters;
}

export function clearFoundationFetchCache(): void {
  remoteCache.clear();
}
