import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { runHttpPerformanceTest } from '../src/qa/performance-runner.js';

let target: http.Server;
let baseUrl = '';

beforeAll(async () => {
  target = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });
  await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => target.close(() => resolve()));
});

describe('qa performance runner', () => {
  it('真实并发请求目标并计算吞吐与延迟分位', async () => {
    const result = await runHttpPerformanceTest({
      url: baseUrl + '/health?view=1&token=supersecret',
      method: 'GET',
      concurrency: 2,
      durationMs: 1_000,
      rampUpMs: 0,
      timeoutMs: 2_000,
    });
    expect(result.totalRequests).toBeGreaterThan(0);
    expect(result.successRequests).toBe(result.totalRequests);
    expect(result.errorRequests).toBe(0);
    expect(result.bytesReceived).toBeGreaterThan(0);
    expect(result.requestsPerSecond).toBeGreaterThan(0);
    expect(result.p95Ms).toBeGreaterThanOrEqual(result.p50Ms);
    expect(result.p99Ms).toBeGreaterThanOrEqual(result.p95Ms);
    expect(result.url).toContain('view=1');
    expect(result.url).not.toContain('supersecret');
  });

  it('拒绝非 HTTP/HTTPS 目标', async () => {
    await expect(runHttpPerformanceTest({
      url: 'ftp://127.0.0.1/file',
      concurrency: 1,
      durationMs: 1_000,
    })).rejects.toThrow('HTTP/HTTPS');
  });
});
