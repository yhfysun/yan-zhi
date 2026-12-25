import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';

vi.mock('../src/auth.js', () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    const userId = String(req.headers['x-test-user'] || 'user-a');
    req.user = { userId, username: userId };
    next();
  },
}));

vi.mock('../src/rbac.js', () => ({
  getAuthMode: () => 'multi',
  userIsSuperAdmin: (userId: string) => userId === 'admin-user',
}));

import { db } from '../src/db.js';
import designGalleryRoutes from '../src/routes/design-gallery.js';

let server: Server;
let baseUrl = '';
const PROJECT_ID = 'design-gallery-test-project';

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/design/gallery', designGalleryRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve();
    });
  });
});

beforeEach(() => {
  db.prepare('DELETE FROM design_gallery_image WHERE project_id IN (?, ?)').run(PROJECT_ID, `template:${PROJECT_ID}`);
});

afterAll(async () => {
  db.prepare('DELETE FROM design_gallery_image WHERE project_id IN (?, ?)').run(PROJECT_ID, `template:${PROJECT_ID}`);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function call(method: string, path: string, user: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/api/design/gallery${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-test-user': user,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json() };
}

describe('/api/design/gallery', () => {
  it('效果图索引存服务端，同设计跨账号可见；创建者和管理员可删，普通账号不可删', async () => {
    const created = await call('POST', '', 'user-a', {
      id: 'gallery-img-1',
      projectId: PROJECT_ID,
      projectTitle: '云庐',
      revision: 23,
      floorId: 'floor1',
      floorLabel: '1F',
      drawingKey: 'floor1:1234:abc',
      label: '平面效果图',
      url: '/api/generated/images/image-1.png',
      model: 'z-image-turbo',
    });
    expect(created.status).toBe(200);

    const otherUserList = await call('GET', `?projectId=${PROJECT_ID}`, 'user-b');
    expect(otherUserList.status).toBe(200);
    expect(otherUserList.body.data[0]).toMatchObject({
      id: 'gallery-img-1',
      projectId: PROJECT_ID,
      floorId: 'floor1',
      drawingKey: 'floor1:1234:abc',
      model: 'z-image-turbo',
      assetSource: 'user',
      canDelete: false,
    });

    const adminList = await call('GET', `?projectId=${PROJECT_ID}`, 'admin-user');
    expect(adminList.body.data[0].canDelete).toBe(true);

    const deniedDelete = await call('DELETE', '/gallery-img-1', 'user-b');
    expect(deniedDelete.status).toBe(404);

    const adminDelete = await call('DELETE', '/gallery-img-1', 'admin-user');
    expect(adminDelete.status).toBe(200);
    expect(db.prepare('SELECT id FROM design_gallery_image WHERE id = ?').get('gallery-img-1')).toBeUndefined();
  });

  it('拒绝非生成图片地址，避免把任意外链写入效果图索引', async () => {
    const response = await call('POST', '', 'user-a', {
      projectId: PROJECT_ID,
      floorId: 'floor1',
      drawingKey: 'k1',
      label: '平面效果图',
      url: 'javascript:alert(1)',
    });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('GALLERY_URL_INVALID');
  });

  it('模板生成图只有管理员能登记，任何账号都不可删除；用户生成图仍可删除', async () => {
    const forbidden = await call('POST', '', 'user-a', {
      id: 'template-img-1',
      assetSource: 'template',
      projectId: `template:${PROJECT_ID}`,
      floorId: 'floor1',
      floorLabel: '1F',
      drawingKey: 'template:floor1',
      label: '模板平面效果图',
      url: '/api/generated/images/template-1.png',
      model: 'nano-banana',
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('GALLERY_TEMPLATE_ASSET_FORBIDDEN');

    const created = await call('POST', '', 'admin-user', {
      id: 'template-img-1',
      assetSource: 'template',
      projectId: `template:${PROJECT_ID}`,
      floorId: 'floor1',
      floorLabel: '1F',
      drawingKey: 'template:floor1',
      label: '模板平面效果图',
      url: '/api/generated/images/template-1.png',
      model: 'nano-banana',
    });
    expect(created.status).toBe(200);
    expect(created.body.data).toMatchObject({
      id: 'template-img-1',
      assetSource: 'template',
      canDelete: false,
    });

    const adminList = await call('GET', `?projectId=template:${PROJECT_ID}`, 'admin-user');
    expect(adminList.body.data[0]).toMatchObject({
      id: 'template-img-1',
      assetSource: 'template',
      canDelete: false,
    });

    const deleteAdmin = await call('DELETE', '/template-img-1', 'admin-user');
    expect(deleteAdmin.status).toBe(403);
    expect(deleteAdmin.body.code).toBe('GALLERY_TEMPLATE_ASSET_PROTECTED');
    expect(db.prepare('SELECT id FROM design_gallery_image WHERE id = ?').get('template-img-1')).toBeTruthy();

    const userAsset = await call('POST', '', 'user-a', {
      id: 'user-img-1',
      projectId: PROJECT_ID,
      floorId: 'floor1',
      drawingKey: 'user-floor1',
      label: '用户生成图',
      url: '/api/generated/images/user-1.png',
    });
    expect(userAsset.body.data.canDelete).toBe(true);
    const deleteOwner = await call('DELETE', '/user-img-1', 'user-a');
    expect(deleteOwner.status).toBe(200);
  });
});
