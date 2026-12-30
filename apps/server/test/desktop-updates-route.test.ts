import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { parse as parseYaml } from 'yaml';
import {
  compareDesktopVersions,
  createDesktopUpdatesRouter,
  parseDesktopRelease,
} from '../src/routes/desktop-updates.js';

let rootDir = '';
let server: Server;
let baseUrl = '';

beforeAll(async () => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-desktop-updates-'));
  const channelDir = path.join(rootDir, 'local-personal');
  fs.mkdirSync(channelDir, { recursive: true });
  const installer = Buffer.from('setup-installer-content');
  fs.writeFileSync(path.join(channelDir, 'yan-zhi-Setup-0.1.2-x64-local-personal.exe'), installer);
  fs.writeFileSync(path.join(channelDir, 'yan-zhi-Setup-0.1.2-x64-local-personal.exe.blockmap'), 'blockmap');
  fs.writeFileSync(path.join(channelDir, 'release.json'), JSON.stringify({
    version: '0.1.2',
    channel: 'local-personal',
    publishedAt: '2026-12-21T08:00:00.000Z',
    releaseNotes: '本地个人版更新',
    file: 'yan-zhi-Setup-0.1.2-x64-local-personal.exe',
    blockmap: 'yan-zhi-Setup-0.1.2-x64-local-personal.exe.blockmap',
    sha512: 'dGVzdC1zaGE1MTI=',
    size: installer.length,
  }), 'utf8');

  const app = express();
  app.use('/api/desktop-updates', createDesktopUpdatesRouter({ rootDir }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const address = server.address();
      baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  if (rootDir) fs.rmSync(rootDir, { recursive: true, force: true });
});

describe('桌面端公开升级接口', () => {
  it('latest.yml 返回 electron-updater 所需版本、文件和 sha512', async () => {
    const res = await fetch(`${baseUrl}/api/desktop-updates/local-personal/latest.yml`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const yml = parseYaml(await res.text()) as any;
    expect(yml.version).toBe('0.1.2');
    expect(yml.path).toBe('yan-zhi-Setup-0.1.2-x64-local-personal.exe');
    expect(yml.files[0]).toEqual({
      url: 'yan-zhi-Setup-0.1.2-x64-local-personal.exe',
      sha512: 'dGVzdC1zaGE1MTI=',
      size: Buffer.byteLength('setup-installer-content'),
    });
  });

  it('JSON 检查接口按版本比较，并可返回更新说明', async () => {
    const old = await fetch(`${baseUrl}/api/desktop-updates/local-personal/check?currentVersion=0.1.1`);
    const oldBody = await old.json();
    expect(oldBody.data.updateAvailable).toBe(true);
    expect(oldBody.data.version).toBe('0.1.2');
    expect(oldBody.data.releaseNotes).toContain('个人版');

    const current = await fetch(`${baseUrl}/api/desktop-updates/local-personal/check?currentVersion=0.1.2`);
    expect((await current.json()).data.updateAvailable).toBe(false);
  });

  it('安装包与 blockmap 走同一个可配置接口，并支持 Range 续传', async () => {
    const file = 'yan-zhi-Setup-0.1.2-x64-local-personal.exe';
    const res = await fetch(`${baseUrl}/api/desktop-updates/local-personal/${file}`, {
      headers: { Range: 'bytes=0-4' },
    });
    expect(res.status).toBe(206);
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(await res.text()).toBe('setup');

    const blockmap = await fetch(`${baseUrl}/api/desktop-updates/local-personal/${file}.blockmap`);
    expect(blockmap.status).toBe(200);
    expect(await blockmap.text()).toBe('blockmap');
  });

  it('拒绝未发布文件、非法渠道与损坏元数据', async () => {
    const missing = await fetch(`${baseUrl}/api/desktop-updates/local-personal/other.exe`);
    expect(missing.status).toBe(404);
    const badChannel = await fetch(`${baseUrl}/api/desktop-updates/BAD_CHANNEL/latest.yml`);
    expect(badChannel.status).toBe(400);
    expect(() => parseDesktopRelease({
      version: '0.1.2',
      channel: 'network',
      publishedAt: 'x',
      file: 'a.exe',
      sha512: 'x',
      size: 1,
    }, 'local-personal')).toThrow(/channel/);
    expect(compareDesktopVersions('0.2.0', '0.1.9')).toBe(1);
    expect(compareDesktopVersions('0.1.2-beta.1', '0.1.2')).toBe(-1);
  });

  it('macOS zip 渠道允许 blockmap 为空并产出 latest.yml', async () => {
    const parsed = parseDesktopRelease({
      version: '0.1.3',
      channel: 'desktop-pro',
      publishedAt: '2026-12-30T10:00:00.000Z',
      releaseNotes: 'macOS 0.1.3',
      file: 'yan-zhi-0.1.3-arm64-mac.zip',
      sha512: 'maczipsha512',
      size: 12345,
      blockmap: '',
    }, 'desktop-pro');
    expect(parsed.blockmap).toBe('');

    const macDir = path.join(rootDir, 'desktop-pro');
    fs.mkdirSync(macDir, { recursive: true });
    fs.writeFileSync(path.join(macDir, 'release.json'), JSON.stringify(parsed));
    fs.writeFileSync(path.join(macDir, parsed.file), 'zip-payload');

    const yml = await fetch(`${baseUrl}/api/desktop-updates/desktop-pro/latest.yml`);
    expect(yml.status).toBe(200);
    const body = await yml.text();
    expect(body).toContain('version: 0.1.3');
    expect(body).toContain('yan-zhi-0.1.3-arm64-mac.zip');
    const installer = await fetch(`${baseUrl}/api/desktop-updates/desktop-pro/${parsed.file}`);
    expect(installer.status).toBe(200);
    expect(await installer.text()).toBe('zip-payload');
  });
});
