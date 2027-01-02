import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PluginStorage } from '@yan-zhi/core';
import { createQaRouter } from '../src/qa/routes.js';
import {
  detectAppScanStatus, getConfiguredAppScanPath, openAppScanGui,
  runAppScan, setConfiguredAppScanPath,
} from '../src/qa/appscan-runner.js';

function memStorage(): PluginStorage {
  const store = new Map<string, unknown>();
  return {
    async get<T>(key: string) { return store.get(key) as T | undefined; },
    async set(key: string, value: unknown) { store.set(key, value); },
    async delete(key: string) { store.delete(key); },
  };
}

const tempRoot = path.join(os.tmpdir(), `yz-appscan-test-${Date.now()}`);
let commandPath = '';
let appServer: http.Server;
let base = '';
const storage = memStorage();

beforeAll(async () => {
  await fsp.mkdir(path.join(tempRoot, 'Templates'), { recursive: true });
  commandPath = path.join(tempRoot, 'AppScanCMD.exe');
  await fsp.writeFile(commandPath, 'fake-cli');
  await fsp.writeFile(path.join(tempRoot, 'Templates', 'Quick and Light Scan.scant'), 'template');
  await fsp.writeFile(path.join(tempRoot, 'Templates', 'Regular Scan.scant'), 'template');

  const app = express();
  app.use(express.json());
  app.use('/api/plugin/qa-mode', createQaRouter(storage));
  appServer = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => appServer.once('listening', resolve));
  base = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}/api/plugin/qa-mode`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => appServer.close(() => resolve()));
  await fsp.rm(tempRoot, { recursive: true, force: true });
});

describe('HCL AppScan 本机直连集成', () => {
  it('配置自定义路径后识别 CLI 与模板，并按路径持久化', async () => {
    const status = await setConfiguredAppScanPath(storage, commandPath);
    expect(status.available).toBe(true);
    expect(status.commandPath).toBe(commandPath);
    expect(status.templates.quick).toContain('Quick and Light Scan.scant');
    expect(status.templates.regular).toContain('Regular Scan.scant');
    expect(await getConfiguredAppScanPath(storage)).toBe(commandPath);
    expect(detectAppScanStatus(commandPath).available).toBe(true);
  });

  it('拒绝不存在或非 AppScanCMD.exe 的路径，清空配置可解除绑定', async () => {
    await expect(setConfiguredAppScanPath(storage, path.join(tempRoot, 'missing.exe'))).rejects.toThrow('找不到');
    await expect(setConfiguredAppScanPath(storage, path.join(tempRoot, 'Templates', 'Quick and Light Scan.scant')))
      .rejects.toThrow('AppScanCMD.exe');
    const cleared = await setConfiguredAppScanPath(storage, '');
    expect(cleared.available).toBe(detectAppScanStatus('').available);
    await setConfiguredAppScanPath(storage, commandPath);
  });

  it('HTTP 状态与配置接口闭环，未授权绝不启动扫描，未安装桌面版不伪造启动', async () => {
    const statusRes = await fetch(`${base}/appscan/status`);
    if (!statusRes.headers.get('content-type')?.includes('json')) {
      throw new Error(`unexpected status response: ${statusRes.status} ${(await statusRes.text()).slice(0, 300)}`);
    }
    const status = await statusRes.json() as any;
    expect(status.data.available).toBe(true);

    const bad = await fetch(`${base}/appscan/config`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commandPath: 'D:\\not-exists\\AppScanCMD.exe' }),
    });
    expect(bad.status).toBe(400);

    const unconfirmed = await fetch(`${base}/appscan/run`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUrl: 'http://127.0.0.1/', confirmed: false }),
    }).then((r) => r.json() as any);
    expect(unconfirmed.error).toContain('书面授权');

    const direct = runAppScan({ targetUrl: 'http://127.0.0.1/', template: 'quick', confirmed: false }, tempRoot, commandPath);
    expect((await direct).message).toContain('书面授权');
    expect(openAppScanGui(commandPath).ok).toBe(false);
  });
});
