import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { db, dataDir } from '../src/db.js';

const REMOTE_PAGE = 'https://xiao.zhu-ai.cn/Deginer.aspx?username=gcg&projectName=test&floor=1';
const REMOTE_POST = 'https://xiao.zhu-ai.cn/Deginer?username=gcg&projectName=test&floor=1';
const IMAGE_URL = 'http://bs.9gf.cn/design/10X10/exterior.jpg?e=1&token=a';
const IMAGE_URL_SECOND_TOKEN = 'http://bs.9gf.cn/design/10X10/exterior.jpg?e=1&token=b';

let fetchCalls = 0;
const originalFetch = globalThis.fetch;

function pageHtml(): string {
  return `
    <input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="view-state" />
    <input type="hidden" name="__VIEWSTATEGENERATOR" id="__VIEWSTATEGENERATOR" value="C4A3616F" />
    <input type="hidden" name="__EVENTVALIDATION" id="__EVENTVALIDATION" value="event-validation" />
  `;
}

function resultHtml(): string {
  const record = [
    '20261013213434355585',
    '20261013213434355585-10X10-plane1-3-2-4-0_0.zhu',
    'images/design/10X10/20261013213434355585-10X10-plane1-3-2-4-0_0.jpg',
    'http://bs.9gf.cn/design/10X10/20261013213434355585-10X10-modern-3-2-4-0_1.jpg?e=1&token=a',
  ].join('[Inv]');
  return `
    <textarea id="txtTwo">
      C:\\site\\images\\design[INTER]images/design/[INTER]10X10[INTER]10X10[INTER]${record}
    </textarea>
  `;
}

function imageResponse(): Response {
  return new Response(Buffer.from('remote-image'), {
    status: 200,
    headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '12' },
  });
}

describe('在线图纸目录持久化缓存', () => {
  beforeEach(() => {
    fetchCalls = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      fetchCalls += 1;
      const url = String(input);
      if (url === REMOTE_PAGE) {
        return new Response(pageHtml(), {
          status: 200,
          headers: { 'Content-Type': 'text/html', 'Set-Cookie': 'ASP.NET_SessionId=test' },
        });
      }
      if (url === REMOTE_POST) return new Response(resultHtml(), { status: 200, headers: { 'Content-Type': 'text/html' } });
      if (url === IMAGE_URL) return imageResponse();
      throw new Error(`unexpected fetch: ${url}`);
    }));
    db.prepare('DELETE FROM design_remote_catalog_cache').run();
    db.prepare('DELETE FROM design_remote_image_cache').run();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.prepare('DELETE FROM design_remote_catalog_cache').run();
    db.prepare('DELETE FROM design_remote_image_cache').run();
  });

  it('同一目录查询第二次直接读 SQLite，不再请求远端', async () => {
    const service = await import('../src/services/design-remote-floorplans.js');
    service.clearRemoteDesignFloorplanCache();
    const query = { widthMm: 10000, depthMm: 10000, floors: 3 };

    const first = await service.listRemoteDesignFloorplans(query);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.cached).toBe(false);
    expect(first.records[0]?.id).toBe('xiao_20261013213434355585');
    expect(fetchCalls).toBe(2);

    const second = await service.listRemoteDesignFloorplans(query);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.cached).toBe(true);
    expect(second.records).toEqual(first.records);
    expect(fetchCalls).toBe(2);
  });

  it('同一图片第二次直接读本地磁盘，签名参数不同也不重复下载', async () => {
    const service = await import('../src/services/design-remote-floorplans.js');
    service.clearRemoteImageCache();

    const first = await service.getRemoteDesignFloorplanImage(IMAGE_URL);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.cached).toBe(false);
    expect(first.contentType).toBe('image/jpeg');
    expect(first.bytes.toString('utf8')).toBe('remote-image');
    expect(fetchCalls).toBe(1);
    expect(existsSync(first.filePath)).toBe(true);
    expect(first.filePath.startsWith(dataDir)).toBe(true);

    const second = await service.getRemoteDesignFloorplanImage(IMAGE_URL_SECOND_TOKEN);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.cached).toBe(true);
    expect(second.bytes.toString('utf8')).toBe('remote-image');
    expect(fetchCalls).toBe(1);
  });
});
