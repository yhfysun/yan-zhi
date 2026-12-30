import * as http from 'node:http';
import * as https from 'node:https';
import { randomUUID } from 'node:crypto';
import type { QaPerformanceConfig, QaPerformanceResult } from '@yan-zhi/shared';

const MAX_CONCURRENCY = 200;
const MAX_DURATION_MS = 300_000;
const MAX_RAMP_UP_MS = 60_000;
const MAX_SAMPLES = 200_000;

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

function historyUrl(url: URL): string {
  const copy = new URL(url.toString());
  if (copy.username) copy.username = '***';
  if (copy.password) copy.password = '***';
  copy.hash = '';
  for (const key of copy.searchParams.keys()) {
    if (/(token|secret|password|passwd|api[-_]?key|authorization|auth|signature|credential)/i.test(key)) {
      copy.searchParams.set(key, '***');
    }
  }
  return copy.toString();
}

export async function runHttpPerformanceTest(config: QaPerformanceConfig): Promise<QaPerformanceResult> {
  let url: URL;
  try {
    url = new URL(String(config.url || ''));
  } catch {
    throw new Error('性能测试 URL 无效');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('性能测试目前支持 HTTP/HTTPS URL');
  }
  const concurrency = clamp(config.concurrency, 10, 1, MAX_CONCURRENCY);
  const durationMs = clamp(config.durationMs, 10_000, 1_000, MAX_DURATION_MS);
  const rampUpMs = clamp(config.rampUpMs, 0, 0, Math.min(MAX_RAMP_UP_MS, durationMs));
  const timeoutMs = clamp(config.timeoutMs, 10_000, 100, 60_000);
  const method = String(config.method || 'GET').toUpperCase();
  const body = method !== 'GET' && method !== 'HEAD' && config.body ? String(config.body) : undefined;
  const headers: Record<string, string | number> = { ...(config.headers || {}) };
  if (body && !Object.keys(headers).some((key) => key.toLowerCase() === 'content-length')) {
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  const transport = url.protocol === 'https:' ? https : http;
  const agent = new transport.Agent({ keepAlive: true, maxSockets: concurrency });
  const startedAt = Date.now();
  const endAt = startedAt + rampUpMs + durationMs;
  const samples: number[] = [];
  let totalRequests = 0;
  let successRequests = 0;
  let errorRequests = 0;
  let bytesReceived = 0;
  const errors = new Map<string, number>();

  const oneRequest = (): Promise<{ latencyMs: number; ok: boolean; bytes: number; error?: string }> =>
    new Promise((resolve) => {
      const started = Date.now();
      let settled = false;
      const finish = (ok: boolean, bytes: number, error?: string) => {
        if (settled) return;
        settled = true;
        resolve({ latencyMs: Date.now() - started, ok, bytes, error });
      };
      const req = transport.request(url, { method, headers, agent }, (res) => {
        let bytes = 0;
        res.on('data', (chunk: Buffer) => { bytes += chunk.length; });
        res.once('end', () => {
          const status = res.statusCode || 0;
          const ok = status >= 200 && status < 400;
          finish(ok, bytes, ok ? undefined : `HTTP ${status}`);
        });
        res.once('error', (error) => finish(false, bytes, error.message));
      });
      req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout ${timeoutMs}ms`)));
      req.once('error', (error) => finish(false, 0, error.message));
      if (body) req.write(body);
      req.end();
    });

  const workers = Array.from({ length: concurrency }, async (_, workerIndex) => {
    const startupDelay = Math.floor((rampUpMs * workerIndex) / Math.max(1, concurrency));
    await sleep(startedAt + startupDelay - Date.now());
    while (Date.now() < endAt) {
      const result = await oneRequest();
      totalRequests += 1;
      bytesReceived += result.bytes;
      if (result.ok) successRequests += 1;
      else {
        errorRequests += 1;
        const message = result.error || 'unknown error';
        errors.set(message, (errors.get(message) || 0) + 1);
      }
      if (samples.length < MAX_SAMPLES) samples.push(result.latencyMs);
      if (Date.now() >= endAt) break;
    }
  });

  await Promise.all(workers);
  agent.destroy();
  const finishedAt = Date.now();
  const sorted = samples.slice().sort((a, b) => a - b);
  const elapsedSeconds = Math.max(0.001, (finishedAt - startedAt) / 1000);
  return {
    id: `qa_perf_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    url: historyUrl(url),
    method,
    concurrency,
    durationMs,
    rampUpMs,
    startedAt,
    finishedAt,
    totalRequests,
    successRequests,
    errorRequests,
    bytesReceived,
    requestsPerSecond: Number((totalRequests / elapsedSeconds).toFixed(2)),
    minMs: sorted[0] || 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted[sorted.length - 1] || 0,
    avgMs: sorted.length
      ? Number((sorted.reduce((sum, value) => sum + value, 0) / sorted.length).toFixed(2))
      : 0,
    errors: Array.from(errors.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([message, count]) => ({ message, count })),
  };
}
