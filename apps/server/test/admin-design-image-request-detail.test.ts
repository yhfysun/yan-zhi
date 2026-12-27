import express from 'express';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const IMAGE_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const PNG_DATA_URL = `data:image/png;base64,${IMAGE_BYTES.toString('base64')}`;

vi.mock('../src/db.js', () => ({
  dataDir: '/tmp/yz-test-data',
  db: {
    prepare(sql: string) {
      const row = {
        id: 'req-1',
        user_id: 'user-1',
        username: 'tester',
        display_name: '测试用户',
        project_id: 'project-1',
        project_title: '项目一',
        route: '/api/design/ai-render',
        task_type: 'image-to-image',
        prompt: '完整提示词',
        option_id: 'tiancai::nano-banana',
        provider: '天材 AI',
        model: 'nano-banana',
        status: 'success',
        http_status: 200,
        error_code: null,
        error_message: null,
        reference_count: 1,
        reference_bytes: IMAGE_BYTES.length,
        request_params_json: JSON.stringify({ size: '1024x1024', expressionKind: 'render-3d' }),
        duration_ms: 321,
        result_url: '/api/generated/images/out.png',
        created_at: 1_700_000_000_000,
      };
      if (sql.includes('FROM design_image_request_log l') && sql.includes('WHERE l.id = ?')) {
        return {
          get(id: string) {
            return id === 'req-1' ? row : undefined;
          },
        };
      }
      if (sql.includes('FROM design_image_request_asset')) {
        return {
          all(id: string) {
            return id === 'req-1'
              ? [{
                  position: 0,
                  media_type: 'image/png',
                  byte_size: IMAGE_BYTES.length,
                  sha256: 'image-sha256',
                  content: new Uint8Array(IMAGE_BYTES),
                }]
              : [];
          },
        };
      }
      if (sql.includes('COUNT(*) AS n')) {
        return { get: () => ({ n: 1 }) };
      }
      if (sql.includes('COUNT(*) AS total')) {
        return {
          get: () => ({
            total: 1,
            success: 1,
            failed: 0,
            imageToImage: 1,
            textToImage: 0,
          }),
        };
      }
      if (sql.includes('ORDER BY l.created_at DESC') && sql.includes('LIMIT ? OFFSET ?')) {
        return {
          all: () => [{
            id: row.id,
            user_id: row.user_id,
            project_id: row.project_id,
            project_title: row.project_title,
            route: row.route,
            task_type: row.task_type,
            prompt: row.prompt,
            option_id: row.option_id,
            provider: row.provider,
            model: row.model,
            status: row.status,
            http_status: row.http_status,
            error_code: row.error_code,
            error_message: row.error_message,
            reference_count: row.reference_count,
            reference_bytes: row.reference_bytes,
            duration_ms: row.duration_ms,
            result_url: row.result_url,
            created_at: row.created_at,
            username: row.username,
            display_name: row.display_name,
          }],
        };
      }
      throw new Error(`unexpected SQL: ${sql}`);
    },
  },
}));

vi.mock('../src/auth.js', () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.user = { userId: 'admin-1' };
    req.realUser = { userId: 'admin-1' };
    next();
  },
}));

vi.mock('../src/rbac.js', () => ({
  invalidatePermissionCache: vi.fn(),
  PERMISSION_TREE: [],
  ROOT_ORG_ID: 'root',
  getUserDetail: vi.fn(),
  getUserPermissions: vi.fn(),
  getAuthMode: () => 'multi',
  userIsSuperAdmin: () => true,
}));

vi.mock('../src/agens-platform/service.js', () => ({
  ensureAgensPlatform: vi.fn(),
}));

vi.mock('../src/enterprise/audit.js', () => ({
  auditRequest: vi.fn(),
}));

import adminRoutes from '../src/routes/admin.js';

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('GET /api/admin/design-image-requests/:id', () => {
  it('列表只返回轻量字段，不携带图片原图和参数快照', async () => {
    const response = await fetch(`${baseUrl}/api/admin/design-image-requests`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.items).toHaveLength(1);
    expect(body.data.items[0]).toMatchObject({ id: 'req-1', prompt: '完整提示词' });
    expect(body.data.items[0]).not.toHaveProperty('reference_images');
    expect(body.data.items[0]).not.toHaveProperty('request_params_json');
  });

  it('详情返回文字、参考图原图和请求参数，不暴露 BLOB 列', async () => {
    const response = await fetch(`${baseUrl}/api/admin/design-image-requests/req-1`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(body.data).toMatchObject({
      id: 'req-1',
      prompt: '完整提示词',
      reference_count: 1,
      request_params: { size: '1024x1024', expressionKind: 'render-3d' },
    });
    expect(body.data.reference_images).toEqual([{
      position: 0,
      media_type: 'image/png',
      bytes: IMAGE_BYTES.length,
      sha256: 'image-sha256',
      data_url: PNG_DATA_URL,
    }]);
    expect(body.data).not.toHaveProperty('request_params_json');
    expect(body.data).not.toHaveProperty('content');
  });

  it('不存在的请求返回 404', async () => {
    const response = await fetch(`${baseUrl}/api/admin/design-image-requests/missing`);
    expect(response.status).toBe(404);
  });
});
