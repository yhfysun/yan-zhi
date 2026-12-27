import { describe, expect, it } from 'vitest';
import {
  resolvePinnedTarget, createPinnedLookup, fetchOutboundPinned, isBlockedHostname,
} from '../src/services/ssrf-guard.js';

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

describe('ssrf-guard（固定 IP 出网防护）', () => {
  it('拦截本机/内网域名与云元数据', async () => {
    for (const url of [
      'http://localhost/',
      'http://foo.localhost/',
      'http://nas.local/',
      'http://svc.internal/',
      'http://router.home/',
      'http://printer.lan/',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://127.0.0.1:80/',
      'http://10.0.0.8/',
      'http://192.168.1.1/',
      'http://[::1]/',
    ]) {
      await expect(resolvePinnedTarget(url, { lookupImpl: publicLookup }), url).rejects.toThrow(/禁止|拒绝|受限/);
    }
    expect(isBlockedHostname('localhost')).toBe(true);
    expect(isBlockedHostname('example.com')).toBe(false);
  });

  it('只允许 http/https 与 80/443 端口，拒绝 URL 凭据', async () => {
    await expect(resolvePinnedTarget('ftp://example.com/', { lookupImpl: publicLookup })).rejects.toThrow(/http\/https/);
    await expect(resolvePinnedTarget('https://example.com:8080/', { lookupImpl: publicLookup })).rejects.toThrow(/80\/443/);
    await expect(resolvePinnedTarget('https://user:pass@example.com/', { lookupImpl: publicLookup })).rejects.toThrow(/用户名或密码/);
  });

  it('DNS 解析出的任一 IP 不合规即整单拒绝', async () => {
    const mixed = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ];
    await expect(resolvePinnedTarget('https://example.com/', { lookupImpl: mixed })).rejects.toThrow(/受限地址/);
  });

  it('解析出唯一固定 IP，连接 lookup 不再查 DNS', async () => {
    let lookups = 0;
    const countingLookup = async () => {
      lookups += 1;
      return [{ address: '93.184.216.34', family: 4 }];
    };
    const target = await resolvePinnedTarget('https://example.com/path?q=1', { lookupImpl: countingLookup });
    expect(target.address).toBe('93.184.216.34');
    expect(target.family).toBe(4);
    expect(lookups).toBe(1);

    // 固定 IP lookup：无论调用多少次都只返回校验阶段的地址（防 DNS 重绑定）
    const pinned = createPinnedLookup('93.184.216.34', 4);
    const single = await new Promise<any>((resolve) => pinned('example.com', {}, (...args: any[]) => resolve(args)));
    expect(single).toEqual([null, '93.184.216.34', 4]);
    const all = await new Promise<any>((resolve) => pinned('example.com', { all: true }, (...args: any[]) => resolve(args)));
    expect(all).toEqual([null, [{ address: '93.184.216.34', family: 4 }]]);
    expect(lookups).toBe(1);
  });

  it('fetchOutboundPinned 在建立连接前拒绝非法目标', async () => {
    await expect(fetchOutboundPinned('http://localhost:8080/')).rejects.toThrow(/80\/443|禁止/);
    await expect(fetchOutboundPinned('file:///etc/passwd')).rejects.toThrow(/http\/https/);
  });
});
