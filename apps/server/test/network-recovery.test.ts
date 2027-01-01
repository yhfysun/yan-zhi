import { describe, expect, it, vi } from 'vitest';
import {
  abortableDelay,
  isLocalNetworkReachable,
  isNetworkFailure,
  probeNetworkReachable,
  resolveNetworkProbeUrl,
} from '../src/services/network-recovery';

describe('网络异常分类', () => {
  it('识别 fetch/DNS/连接/代理类异常（含 cause 链）', () => {
    expect(isNetworkFailure(new TypeError('fetch failed'))).toBe(true);
    expect(isNetworkFailure(new Error('请求失败（代理或网络不通）'))).toBe(true);
    expect(isNetworkFailure(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isNetworkFailure({ message: 'outer', cause: { code: 'ENOTFOUND' } })).toBe(true);
  });

  it('拿到了 HTTP 响应就不算本机断网（429/5xx 走既有失败转移）', () => {
    expect(isNetworkFailure({ status: 429, message: 'rate limit' })).toBe(false);
    expect(isNetworkFailure({ status: 503, message: 'fetch failed upstream' })).toBe(false);
    expect(isNetworkFailure({ status: 400, message: 'bad request' })).toBe(false);
    expect(isNetworkFailure(new Error('messages 参数非法'))).toBe(false);
  });
});

describe('网络恢复探测', () => {
  it('只接受 http/https 地址', () => {
    expect(resolveNetworkProbeUrl('https://api.example.com/v1')).toBe('https://api.example.com/v1');
    expect(resolveNetworkProbeUrl('not-a-url')).toBeNull();
    expect(resolveNetworkProbeUrl('file:///tmp/a')).toBeNull();
  });

  it('任意 HTTP 响应都视为网络可达，fetch 抛错视为不可达', async () => {
    const okFetch = vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch;
    await expect(probeNetworkReachable('https://api.example.com/v1', { fetchImpl: okFetch })).resolves.toBe(true);
    const badFetch = vi.fn(async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    await expect(probeNetworkReachable('https://api.example.com/v1', { fetchImpl: badFetch })).resolves.toBe(false);
  });

  it('本机公网探测只打公共地址，与模型 apiUrl 解耦（2027-01-01）', async () => {
    const prev = process.env.YZ_PUBLIC_NETWORK_PROBE_URL;
    process.env.YZ_PUBLIC_NETWORK_PROBE_URL = 'https://public.example.com';
    try {
      const okFetch = vi.fn(async (url: any) => {
        expect(String(url)).toBe('https://public.example.com/');
        return new Response('', { status: 200 });
      }) as unknown as typeof fetch;
      await expect(isLocalNetworkReachable({ fetchImpl: okFetch })).resolves.toBe(true);

      const badFetch = vi.fn(async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
      await expect(isLocalNetworkReachable({ fetchImpl: badFetch })).resolves.toBe(false);
      expect(badFetch.mock.calls[0][0]).toBe('https://public.example.com/');
    } finally {
      if (prev === undefined) delete process.env.YZ_PUBLIC_NETWORK_PROBE_URL;
      else process.env.YZ_PUBLIC_NETWORK_PROBE_URL = prev;
    }
  });

  it('等待可被 abort 立即打断', async () => {
    const ctrl = new AbortController();
    const p = abortableDelay(5000, ctrl.signal);
    ctrl.abort();
    await expect(p).rejects.toThrow('Aborted');
  });
});
