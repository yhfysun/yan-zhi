import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchOpenverseAssets } from '../src/services/design-asset-openverse.js';

function jsonResponse(body: unknown, status = 200) {
  // 服务端走 readResponseBytesLimited：需要 headers（content-length）+ arrayBuffer/body，
  // 只给 json() 的旧 mock 会在读响应时抛 TypeError 被归一成 ok=false。
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json', 'content-length': String(bytes.byteLength) }),
    arrayBuffer: async () => bytes.buffer,
    json: async () => body,
  } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('design-asset-openverse 检索代理', () => {
  it('空关键词直接返回错误，不发请求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await searchOpenverseAssets('   ');
    expect(res.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('归一化 Openverse 结果：取 url/thumbnail/license，丢弃无 url 项', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      result_count: 2,
      results: [
        { id: 'a', title: 'Sofa', url: 'https://cdn/a.jpg', thumbnail: 'https://cdn/a-thumb.jpg', foreign_landing_url: 'https://site/a', license: 'by', license_version: '4.0', creator: 'Ann', source: 'stocky' },
        { id: 'b', title: 'no-url' },
      ],
    }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await searchOpenverseAssets('sofa', 5);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const list = res.results;
    expect(list.length).toBe(1);
    expect(list[0].license).toBe('by 4.0');
    expect(list[0].thumbnail).toBe('https://cdn/a-thumb.jpg');
    expect(list[0].url).toBe('https://cdn/a.jpg');
  });

  it('HTTP 非 2xx → ok=false 带可读原因', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, 503)));
    const res = await searchOpenverseAssets('sofa');
    expect(res.ok).toBe(false);
  });

  it('网络异常被捕获 → ok=false', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('timeout')));
    const res = await searchOpenverseAssets('sofa');
    expect(res.ok).toBe(false);
  });
});
