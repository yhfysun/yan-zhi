import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import mediaProjectsRoutes from '../src/routes/media-projects.js';
import { __resetVisualProjectSchemaForTest, createVisualProject } from '../src/services/visual-project-store.js';

const USER = 'guest';
let server: Server;
let base = '';
const createdIds: string[] = [];

describe('多媒体统一分类项目台接口', () => {
  beforeAll(async () => {
    __resetVisualProjectSchemaForTest();
    db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(USER, USER, 'x', Date.now());
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use('/api/media-projects', mediaProjectsRoutes);
    await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as any).port}/api/media-projects`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const id of createdIds) db.prepare('DELETE FROM conversation WHERE id = ?').run(id);
    db.prepare('DELETE FROM visual_project WHERE user_id = ?').run(USER);
  });

  it('按分类聚合视觉项目与分类会话，并支持关键词搜索', async () => {
    const vp = createVisualProject({ userId: USER, name: '统一台咖啡详情页', brief: { sellingPoints: [] } });
    createdIds.push(vp.projectConversationId);
    expect(vp.category).toBe('image');

    const createRes = await fetch(base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'script', name: '60 秒口播', goal: '先给钩子再讲三点' }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json() as any;
    createdIds.push(created.data.id);
    expect(created.data.category).toBe('script');

    const img = await (await fetch(`${base}?category=image`)).json() as any;
    expect(img.data.some((p: any) => p.id === vp.id)).toBe(true);
    const script = await (await fetch(`${base}?category=script`)).json() as any;
    expect(script.data.some((p: any) => p.id === created.data.id)).toBe(true);
    const audio = await (await fetch(`${base}?category=audio`)).json() as any;
    expect(audio.data.some((p: any) => p.id === created.data.id)).toBe(false);

    const search = await (await fetch(`${base}?category=image&q=${encodeURIComponent('统一台咖啡')}`)).json() as any;
    expect(search.data.length).toBe(1);
    expect(search.data[0].name).toBe('统一台咖啡详情页');
  });

  it('分类项目详情与配置更新真实落库，非法分类拒绝', async () => {
    const bad = await fetch(`${base}?category=unknown`);
    expect(bad.status).toBe(400);
    const badCreate = await fetch(base, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'image', name: '不该建' }),
    });
    expect(badCreate.status).toBe(400);

    const created = await (await fetch(base, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'video', name: '竖屏混剪', goal: '45 秒' }),
    })).json() as any;
    createdIds.push(created.data.id);

    const patch = await fetch(`${base}/${created.data.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: '30 秒竖屏', brief: { ratio: '9:16', duration: '30 秒' } }),
    });
    expect(patch.status).toBe(200);
    const detail = await (await fetch(`${base}/${created.data.id}`)).json() as any;
    expect(detail.data.goal).toBe('30 秒竖屏');
    expect(detail.data.brief.ratio).toBe('9:16');
    expect(detail.data.category).toBe('video');
  });
});
