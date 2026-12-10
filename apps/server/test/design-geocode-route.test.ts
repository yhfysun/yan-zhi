import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import designGeocodeRoutes from '../src/routes/design-geocode.js';
import { clearGeocodeCache, clearGeocodeKey } from '../src/services/design-geocode.js';

let server: Server;
let baseUrl = '';
// stub 全局 fetch 之前先留一份真实实现：测试自己打本地服务必须用它，否则会被 provider 桩拦截
const realFetch = globalThis.fetch;

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use('/api/design/geocode', designGeocodeRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve();
    });
  });
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function resolveAddress(address: unknown) {
  const res = await realFetch(`${baseUrl}/api/design/geocode/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

beforeAll(async () => {
  await startServer();
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  clearGeocodeCache();
  clearGeocodeKey('amap');
  clearGeocodeKey('tencent');
  vi.unstubAllGlobals();
  delete process.env.YZ_GEOCODE_AMAP_KEY;
  delete process.env.YZ_GEOCODE_TENCENT_KEY;
  delete process.env.YZ_GEOCODE_NOMINATIM;
  delete process.env.YZ_GEOCODE_OFFLINE;
});

describe('GET /api/design/geocode/providers', () => {
  it('返回 provider 配置状态，未配 Key 时标出原因', async () => {
    process.env.YZ_GEOCODE_NOMINATIM = '0';
    const res = await realFetch(`${baseUrl}/api/design/geocode/providers`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    const providers = body.data.providers as Array<{ provider: string; configured: boolean; note?: string }>;
    expect(providers.map((p) => p.provider)).toEqual(['amap', 'tencent', 'nominatim', 'offline']);
    expect(providers.find((p) => p.provider === 'amap')?.configured).toBe(false);
    expect(providers.find((p) => p.provider === 'nominatim')?.configured).toBe(false);
    expect(providers.find((p) => p.provider === 'offline')?.configured).toBe(true);
  });
});

describe('地理编码 Key 加密存储', () => {
  it('写入后 provider 变为已配置且来源为 db，库中只有密文', async () => {
    const put = await realFetch(`${baseUrl}/api/design/geocode/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'amap', apiKey: 'my-secret-amap-key' }),
    });
    expect(put.status).toBe(200);
    const body = (await put.json()) as any;
    const amap = body.data.providers.find((p: any) => p.provider === 'amap');
    expect(amap.configured).toBe(true);
    expect(amap.keySource).toBe('db');
    expect(JSON.stringify(body)).not.toContain('my-secret-amap-key'); // 接口不回显明文

    const { db } = await import('../src/db.js');
    const row = db
      .prepare("SELECT value FROM app_config WHERE key = 'design_geocode_amap_key_enc'")
      .get() as { value: string } | undefined;
    expect(row?.value).toBeTruthy();
    expect(row?.value).not.toContain('my-secret-amap-key');
    expect(row?.value.split(':')).toHaveLength(3); // iv:tag:ciphertext
  });

  it('DB 里的 Key 可用于解析；清除后回落到未配置', async () => {
    await realFetch(`${baseUrl}/api/design/geocode/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'amap', apiKey: 'db-key-1' }),
    });
    const fetchSpy = vi.fn(async () => jsonResponse({
      status: '1',
      geocodes: [{ location: '114.93,25.83', province: '江西省', city: '赣州市', district: '南康区', level: '区县' }],
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const resolved = await resolveAddress('江西省赣州市南康区');
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.result.source).toBe('amap');
    expect(new URL(String(fetchSpy.mock.calls[0][0])).searchParams.get('key')).toBe('db-key-1');

    const del = await realFetch(`${baseUrl}/api/design/geocode/config/amap`, { method: 'DELETE' });
    expect(del.status).toBe(200);
    const body = (await del.json()) as any;
    expect(body.data.providers.find((p: any) => p.provider === 'amap').configured).toBe(false);
  });

  it('环境变量优先于 DB 里的 Key', async () => {
    await realFetch(`${baseUrl}/api/design/geocode/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'amap', apiKey: 'db-key-1' }),
    });
    process.env.YZ_GEOCODE_AMAP_KEY = 'env-key-wins';

    const status = await realFetch(`${baseUrl}/api/design/geocode/providers`);
    const body = (await status.json()) as any;
    expect(body.data.providers.find((p: any) => p.provider === 'amap').keySource).toBe('env');

    const fetchSpy = vi.fn(async () => jsonResponse({ status: '1', geocodes: [] }));
    vi.stubGlobal('fetch', fetchSpy);
    await resolveAddress('江西省赣州市');
    expect(new URL(String(fetchSpy.mock.calls[0][0])).searchParams.get('key')).toBe('env-key-wins');

    await realFetch(`${baseUrl}/api/design/geocode/config/amap`, { method: 'DELETE' });
  });

  it('非法 provider 与空 Key 返回 400', async () => {
    const badProvider = await realFetch(`${baseUrl}/api/design/geocode/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'nominatim', apiKey: 'x' }),
    });
    expect(badProvider.status).toBe(400);
    expect((await badProvider.json() as any).code).toBe('PROVIDER_INVALID');

    const emptyKey = await realFetch(`${baseUrl}/api/design/geocode/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'amap', apiKey: '  ' }),
    });
    expect(emptyKey.status).toBe(400);
    expect((await emptyKey.json() as any).code).toBe('API_KEY_INVALID');
  });
});

describe('POST /api/design/geocode/resolve', () => {
  it('空地址返回 400，不发起外部请求', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { status, body } = await resolveAddress('   ');
    expect(status).toBe(400);
    expect(body.code).toBe('GEOCODE_INVALID_ADDRESS');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('高德命中时返回结构化结果，并写入缓存', async () => {
    process.env.YZ_GEOCODE_AMAP_KEY = 'test-amap-key';
    const fetchSpy = vi.fn(async () => jsonResponse({
      status: '1',
      info: 'OK',
      geocodes: [{
        formatted_address: '江西省赣州市南康区',
        country: '中国',
        province: '江西省',
        city: '赣州市',
        district: '南康区',
        location: '114.93,25.83',
        level: '区县',
      }],
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const first = await resolveAddress('江西省赣州市南康区');
    expect(first.status).toBe(200);
    expect(first.body.data.result).toMatchObject({
      latitude: 25.83,
      longitude: 114.93,
      province: '江西省',
      city: '赣州市',
      district: '南康区',
      source: 'amap',
      precision: 'district',
    });
    expect(first.body.data.fromCache).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const second = await resolveAddress('江西省赣州市南康区');
    expect(second.status).toBe(200);
    expect(second.body.data.fromCache).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1); // 第二次走缓存，不再打外部接口
  });

  it('腾讯 provider 返回 status 非 0 时记录失败并继续兜底', async () => {
    process.env.YZ_GEOCODE_TENCENT_KEY = 'test-tencent-key';
    process.env.YZ_GEOCODE_NOMINATIM = '0';
    const fetchSpy = vi.fn(async () => jsonResponse({ status: 120, message: 'key 无效' }));
    vi.stubGlobal('fetch', fetchSpy);

    const { status, body } = await resolveAddress('江西省赣州市');
    expect(status).toBe(200); // 落到离线省级兜底
    expect(body.data.result.source).toBe('offline');
    expect(body.data.result.precision).toBe('province');
    expect(body.data.attempts.some((a: any) => a.provider === 'tencent' && !a.ok)).toBe(true);
  });

  it('Nominatim 返回空数组且离线也识别不出省份时返回 404', async () => {
    process.env.YZ_GEOCODE_NOMINATIM = '1';
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse([])));

    const { status, body } = await resolveAddress('某村自建地块');
    expect(status).toBe(404);
    expect(body.code).toBe('GEOCODE_NOT_FOUND');
    expect(body.data.attempts.some((a: any) => a.provider === 'nominatim')).toBe(true);
  });

  it('外部接口全部异常且离线兜底关闭时返回 503', async () => {
    process.env.YZ_GEOCODE_NOMINATIM = '1';
    process.env.YZ_GEOCODE_OFFLINE = '0';
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down');
    }));

    const { status, body } = await resolveAddress('江西省赣州市');
    expect(status).toBe(503);
    expect(body.code).toBe('GEOCODE_UNAVAILABLE');
  });

  it('请求只发往白名单主机', async () => {
    process.env.YZ_GEOCODE_AMAP_KEY = 'test-amap-key';
    const fetchSpy = vi.fn(async () => jsonResponse({ status: '1', geocodes: [] }));
    vi.stubGlobal('fetch', fetchSpy);

    await resolveAddress('江西省赣州市');
    const requested = new URL(String(fetchSpy.mock.calls[0][0]));
    expect(requested.hostname).toBe('restapi.amap.com');
    expect(requested.searchParams.get('key')).toBe('test-amap-key');
  });
});
