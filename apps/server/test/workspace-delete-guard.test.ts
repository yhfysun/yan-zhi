// 文件删除边界（2026-12-27）：只能删自己的文件（越权 403），删自己的必须带确认（无 confirm 428）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import workspaceRouter from '../src/routes/workspace.js';
import { localUserWorkspaceRootForUser } from '../src/execution-profile.js';
import { setPlatformAdapter } from '@yan-zhi/core';
import { nodeAdapter } from '../src/node-adapter.js';

const JWT_SECRET = process.env.JWT_SECRET || 'yan-zhi-secret-change-in-production';
const AUTH = { authorization: `Bearer ${jwt.sign({ userId: 'u_del_owner', username: 'u_del_owner' }, JWT_SECRET, { expiresIn: '1h' })}` };
let prevAuthMode: string | undefined;
let server: Server;
let base = '';
let ownedDir = '';
let otherDir = '';

beforeAll(async () => {
  setPlatformAdapter(nodeAdapter);
  prevAuthMode = process.env.YZ_AUTH_MODE;
  process.env.YZ_AUTH_MODE = 'multi';
  ownedDir = localUserWorkspaceRootForUser('u_del_owner');
  fs.mkdirSync(ownedDir, { recursive: true });
  otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-other-user-'));
  const app = express();
  app.use(express.json());
  app.use('/api/workspace', workspaceRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => { server.close(() => resolve()); });
  fs.rmSync(otherDir, { recursive: true, force: true });
  if (prevAuthMode === undefined) delete process.env.YZ_AUTH_MODE;
  else process.env.YZ_AUTH_MODE = prevAuthMode;
});

describe('POST /api/workspace/delete', () => {
  it('删除不属于当前用户的文件一律拒绝（即使带 confirm）', async () => {
    const victim = path.join(otherDir, 'not-mine.txt');
    fs.writeFileSync(victim, 'x');
    const res = await fetch(`${base}/api/workspace/delete`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ path: victim, confirm: true }),
    });
    expect(res.status).toBe(403);
    expect(fs.existsSync(victim)).toBe(true);
  });

  it('删除自己的文件未确认返回 428，确认后才删除', async () => {
    const mine = path.join(ownedDir, 'mine.txt');
    fs.writeFileSync(mine, 'x');
    const noConfirm = await fetch(`${base}/api/workspace/delete`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ path: mine }),
    });
    expect(noConfirm.status).toBe(428);
    expect(((await noConfirm.json()) as any).code).toBe('DELETE_CONFIRM_REQUIRED');
    expect(fs.existsSync(mine)).toBe(true);

    const confirmed = await fetch(`${base}/api/workspace/delete`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ path: mine, confirm: true }),
    });
    expect(confirmed.status).toBe(200);
    expect(fs.existsSync(mine)).toBe(false);
  });
});
