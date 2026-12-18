import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  const { publicWorkspaceRouter } = await import('../src/routes/workspaces.js');
  const { createWorkspace, ensureDefaultWorkspace } = await import('../src/services/enterprise-workspace.js');

  ensureDefaultWorkspace();
  createWorkspace({ name: '测试企业甲', slug: 'tenant-a' });
  createWorkspace({ name: '停用企业', slug: 'tenant-disabled', status: 'disabled' });

  const app = express();
  app.use('/api/public/workspaces', publicWorkspaceRouter);
  server = await new Promise<Server>((resolve) => {
    const instance = createServer(app).listen(0, '127.0.0.1', () => resolve(instance));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('公开企业空间目录', () => {
  it('登录下拉只返回启用企业的最小展示字段', async () => {
    const res = await fetch(`${baseUrl}/api/public/workspaces`);
    expect(res.status).toBe(200);
    const payload = await res.json() as any;
    const workspaces = payload.data.workspaces as Array<Record<string, unknown>>;
    expect(workspaces).toContainEqual({ slug: 'tenant-a', name: '测试企业甲' });
    expect(workspaces.some((workspace) => workspace.slug === 'tenant-disabled')).toBe(false);
    expect(Object.keys(workspaces[0]).sort()).toEqual(['name', 'slug']);
  });
});
