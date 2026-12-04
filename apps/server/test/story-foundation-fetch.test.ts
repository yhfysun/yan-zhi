import { describe, expect, it } from 'vitest';
import { extractStoryFoundationChapters } from '../src/services/story-foundation-fetch.js';

const HTML = `<!doctype html><html><head><title>测试书</title></head><body>
<nav>导航不该进正文</nav>
<div class="mw-parser-output">
  <h2>第一章</h2>
  <p>这是第一章的正文段落，用来验证抓取后的章节切分是否正确。这里再补一些字数，确保超过短段落过滤阈值，不会被误判为空章节。</p>
  <p>第二段继续补充同一个章节的正文内容，长度足够触发保留阈值，说明同章多段会合并成一段正文。</p>
  <h2>第二章</h2>
  <p>第二章的正文段落，验证按标题切章后能独立成章而不与上一章混在一起，同时保证这一章的字数也足够保留。</p>
</div>
<footer>版权页脚不该进正文</footer>
</body></html>`;

describe('remote foundation chapters', () => {
  it('splits a fetched article into chapters by headings', () => {
    const chapters = extractStoryFoundationChapters(HTML, '测试书');
    expect(chapters.length).toBeGreaterThanOrEqual(2);
    expect(chapters[0].title).toContain('第一章');
    expect(chapters[0].content).toContain('第一章的正文段落');
    expect(chapters[0].content).not.toContain('导航不该进正文');
    expect(chapters[1].title).toContain('第二章');
  });

  it('falls back to a single chapter when the page has no headings', () => {
    const flat = '<html><body><article><p>只有一段正文，没有章节标题，也需要能被抓下来当作底本。</p></article></body></html>';
    const chapters = extractStoryFoundationChapters(flat, '无章节书');
    expect(chapters).toHaveLength(1);
    expect(chapters[0].title).toBe('无章节书');
    expect(chapters[0].content).toContain('只有一段正文');
  });

  it('drops navigation and footer noise', () => {
    const chapters = extractStoryFoundationChapters(HTML, '测试书');
    const joined = chapters.map((chapter) => chapter.content).join('\n');
    expect(joined).not.toContain('版权页脚');
  });
});
