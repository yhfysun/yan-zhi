import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BuiltInTool, PluginContext, PluginStorage } from '@yan-zhi/core';
import { createQaRouter } from '../src/qa/routes.js';
import { registerQaTools } from '../src/qa/tools.js';
import { qaModeManifest } from '../src/plugins/qa-mode.js';

function makeStorage(): PluginStorage {
  const store = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return store.get(key) as T | undefined;
    },
    async set(key: string, value: unknown) {
      store.set(key, value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}

let targetServer: http.Server;
let targetBase = '';
let appServer: http.Server;
let appBase = '';

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(appBase + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

beforeAll(async () => {
  targetServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
  targetBase = `http://127.0.0.1:${(targetServer.address() as AddressInfo).port}`;

  const app = express();
  app.use(express.json());
  app.use('/api/plugin/qa-mode', createQaRouter(makeStorage()));
  appServer = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => appServer.once('listening', resolve));
  appBase = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => appServer.close(() => resolve()));
  await new Promise<void>((resolve) => targetServer.close(() => resolve()));
});

describe('qa mode plugin', () => {
  it('声明桌面与移动共用测试模式、路由和三个 AI 工具', () => {
    expect(qaModeManifest.contributes?.mode).toMatchObject({
      key: 'qa',
      route: '/qa',
      fallbackAgent: 'a_builtin_qa_agent',
    });
    expect(qaModeManifest.contributes?.mode?.desktopOnly).toBeUndefined();
    expect(qaModeManifest.contributes?.routes?.[0].component).toBe('views/plugin/QaWorkbench.vue');
    expect(qaModeManifest.contributes?.tools).toEqual([
      'qa_http_request', 'qa_socket_request', 'qa_run_checks',
    ]);
  });

  it('环境 secret 返回掩码，但执行时可服务端解密并完成断言', async () => {
    const saved = await api('POST', '/api/plugin/qa-mode/environments', {
      name: '本地',
      variables: [
        { key: 'baseUrl', value: targetBase, secret: false },
        { key: 'token', value: 'secret-token-xyz', secret: true },
      ],
    });
    expect(saved.status).toBe(200);
    expect(saved.json.data.variables[1].value).toBe('********');
    const envId = saved.json.data.id as string;

    const request = await api('POST', '/api/plugin/qa-mode/requests', {
      name: '健康检查',
      protocol: 'http',
      method: 'GET',
      url: '{{baseUrl}}/health',
      headers: { Authorization: 'Bearer {{token}}' },
      assertions: [
        { type: 'status-equals', value: '200' },
        { type: 'body-contains', value: '"ok":true' },
      ],
    });
    expect(request.status).toBe(200);
    expect(request.json.data.id).toMatch(/^qa_req_/);

    const executed = await api('POST', '/api/plugin/qa-mode/execute', {
      request: request.json.data,
      environmentId: envId,
    });
    expect(executed.status).toBe(200);
    expect(executed.json.data.status).toBe('passed');
    expect(executed.json.data.assertions).toHaveLength(2);
    expect(JSON.stringify(executed.json.data)).not.toContain('secret-token-xyz');

    const boot = await api('GET', '/api/plugin/qa-mode/bootstrap');
    expect(boot.json.data.environments[0].variables[1].value).toBe('********');
    expect(boot.json.data.requests).toHaveLength(1);
    expect(boot.json.data.runs[0].status).toBe('passed');
  });

  it('批量 AI 检查不允许无断言项算作通过', async () => {
    const tools = new Map<string, BuiltInTool>();
    const ctx = {
      registerTool: (tool: BuiltInTool) => {
        tools.set(tool.name, tool);
        return { dispose: () => {} };
      },
    } as unknown as PluginContext;
    registerQaTools(ctx);
    expect([...tools.keys()]).toEqual(['qa_http_request', 'qa_socket_request', 'qa_run_checks']);

    const result = await tools.get('qa_run_checks')!.execute({
      checks: [
        {
          name: '有断言',
          request: {
            protocol: 'http',
            url: targetBase + '/health',
            assertions: [{ type: 'status-equals', value: '200' }],
          },
        },
        {
          name: '无断言',
          request: { protocol: 'http', url: targetBase + '/health' },
        },
      ],
    });
    const payload = JSON.parse(result.content[0].text);
    expect(payload.total).toBe(2);
    expect(payload.passed).toBe(1);
    expect(payload.allPassed).toBe(false);
    expect(payload.results[1].status).toBe('completed');
  });

  it('性能压测必须确认授权，历史记录没有执行时不伪造结果', async () => {
    const denied = await api('POST', '/api/plugin/qa-mode/performance/run', {
      url: targetBase + '/health',
      concurrency: 1,
      durationMs: 1000,
    });
    expect(denied.status).toBe(400);
    expect(denied.json.error).toContain('授权');

    const history = await api('GET', '/api/plugin/qa-mode/performance/runs');
    expect(history.status).toBe(200);
    expect(history.json.data).toEqual([]);
  });
});
