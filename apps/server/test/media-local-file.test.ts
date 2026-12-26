import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { db } from '../src/db.js';
import { generateImageForUser } from '../src/mcp/api-tool-executor.js';
import { readLocalImageFileUrl } from '../src/services/media-local-file.js';
import { registerArtifactHooks } from '../src/services/artifact-hooks.js';
import { clearToolHooks, runAfterToolHooks } from '../src/services/tool-hooks.js';
import type { DesignGeometryPayload } from '@yan-zhi/shared';

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const seededUser = db.prepare('SELECT id FROM user LIMIT 1').get() as { id?: string } | undefined;
const USER = seededUser?.id || 'guest';
const PLATFORM_ID = 'p-media-local-file-test';
const MODEL_ROW_ID = 'm-media-local-file-test';
const EDIT_MODEL_ROW_ID = 'm-media-reference-edit-test';
const LOCAL_PLATFORM_ID = 'p-media-local-gateway-test';
const LOCAL_MODEL_ROW_ID = 'm-media-local-gateway-edit-test';
const GEOMETRY_PAYLOAD: DesignGeometryPayload = {
  schema: 'yanzhi.design.geometry',
  schemaVersion: 1,
  conditions: {
    schema: 'yanzhi.design.geometry',
    schemaVersion: 1,
    floor: 'floor1',
    floorLabel: '1F 首层',
    storey_count: 1,
    width_mm: 12240,
    depth_mm: 10240,
    rooms: [],
    openings: [],
    furniture: [],
  },
  assets: {
    linework_svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path d="M0 0"/></svg>',
    wall_mask_png: `data:image/png;base64,${PNG_BASE64}`,
    opening_mask_png: `data:image/png;base64,${PNG_BASE64}`,
    room_mask_png: `data:image/png;base64,${PNG_BASE64}`,
  },
};

let tempDir = '';
let imagePath = '';
let imageUrl = '';
let responseUrl = '';
let server: Server;
let baseUrl = '';
let generationHits = 0;
let editHits = 0;
let localEditHits = 0;
let lastLocalEditBody: any = null;
let lastLocalGenerationModel = '';

beforeAll(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), 'yz-media-local-file-'));
  imagePath = path.join(tempDir, 'result.png');
  writeFileSync(imagePath, Buffer.from(PNG_BASE64, 'base64'));
  imageUrl = pathToFileURL(imagePath).href;
  responseUrl = imageUrl;

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.post('/v1/images/generations', (_req, res) => {
    generationHits += 1;
    res.json({ data: [{ url: responseUrl }] });
  });
  app.post('/v1/images/edits', (_req, res) => {
    editHits += 1;
    res.json({ data: [{ url: responseUrl }] });
  });
  app.post('/local-llm/v1/images/generations', (req, res) => {
    lastLocalGenerationModel = String(req.body?.model || '');
    res.json({ data: [{ url: responseUrl }] });
  });
  app.post('/local-llm/v1/images/edits', (req, res) => {
    localEditHits += 1;
    lastLocalEditBody = req.body;
    res.json({ data: [{ url: responseUrl }] });
  });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve();
    });
  });

  const now = Date.now();
  db.prepare(
    `INSERT OR REPLACE INTO platform
     (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, preset_key, llm_enabled, pause_min_ms, pause_max_ms, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, '{}', 1, 0, NULL, 1, 0, 0, ?)`,
  ).run(PLATFORM_ID, USER, '本机模型（测试）', 'openai', baseUrl, now);
  db.prepare(
    `INSERT OR REPLACE INTO model
     (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json, description, enabled, visible, is_default, is_builtin, created_at)
     VALUES (?, ?, ?, ?, ?, 'image', NULL, ?, '{}', NULL, 1, 1, 0, 0, ?)`,
  ).run(MODEL_ROW_ID, PLATFORM_ID, USER, 'z-image-test', '本机 Z-Image 测试', JSON.stringify(['image']), now);
  db.prepare(
    `INSERT OR REPLACE INTO model
     (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json, description, enabled, visible, is_default, is_builtin, created_at)
     VALUES (?, ?, ?, ?, ?, 'image', NULL, ?, '{}', NULL, 1, 1, 0, 0, ?)`,
  ).run(
    EDIT_MODEL_ROW_ID,
    PLATFORM_ID,
    USER,
    'z-image-edit-test',
    '声明支持编辑的 Z-Image 测试',
    JSON.stringify(['image', 'image-to-image']),
    now,
  );
  db.prepare(
    `INSERT OR REPLACE INTO platform
     (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, preset_key, llm_enabled, pause_min_ms, pause_max_ms, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, '{}', 1, 0, NULL, 1, 0, 0, ?)`,
  ).run(LOCAL_PLATFORM_ID, USER, '本机模型（local-llm 测试）', 'openai', `${baseUrl}/local-llm/v1`, now);
  db.prepare(
    `INSERT OR REPLACE INTO model
     (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json, description, enabled, visible, is_default, is_builtin, created_at)
     VALUES (?, ?, ?, ?, ?, 'image', NULL, ?, '{}', NULL, 1, 1, 0, 0, ?)`,
  ).run(
    LOCAL_MODEL_ROW_ID,
    LOCAL_PLATFORM_ID,
    USER,
    'z-image-local-edit-test',
    '本机网关结构化图生图测试',
    JSON.stringify(['image', 'image-to-image']),
    now,
  );
});

beforeEach(() => {
  responseUrl = imageUrl;
  generationHits = 0;
  editHits = 0;
  localEditHits = 0;
  lastLocalEditBody = null;
  lastLocalGenerationModel = '';
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.prepare('DELETE FROM model WHERE id = ?').run(MODEL_ROW_ID);
  db.prepare('DELETE FROM model WHERE id = ?').run(EDIT_MODEL_ROW_ID);
  db.prepare('DELETE FROM model WHERE id = ?').run(LOCAL_MODEL_ROW_ID);
  db.prepare('DELETE FROM platform WHERE id = ?').run(PLATFORM_ID);
  db.prepare('DELETE FROM platform WHERE id = ?').run(LOCAL_PLATFORM_ID);
  rmSync(tempDir, { recursive: true, force: true });
});

describe('本机生图 file:// 结果', () => {
  it('只读取真实图片文件的本地 URL', () => {
    const buffer = readLocalImageFileUrl(imageUrl);
    expect(buffer?.length).toBeGreaterThan(0);
    expect(readLocalImageFileUrl(pathToFileURL(path.join(tempDir, 'missing.png')).href)).toBeNull();

    const fakePath = path.join(tempDir, 'fake.png');
    writeFileSync(fakePath, 'not an image');
    expect(readLocalImageFileUrl(pathToFileURL(fakePath).href)).toBeNull();
  });

  it('本机网关返回 file:// 且后端可访问该文件时转存并返回可预览地址', async () => {
    const result = await generateImageForUser({
      userId: USER,
      prompt: '本机生图结果测试',
      platformId: PLATFORM_ID,
      model: 'z-image-test',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.url).toMatch(/^\/api\/generated\/images\/image-/);
      expect(result.url).not.toMatch(/^file:/i);
    }
  });

  it('本机网关返回的 file:// 无法读取时明确失败，不把坏路径冒充成功结果', async () => {
    responseUrl = pathToFileURL(path.join(tempDir, 'gone.png')).href;
    const result = await generateImageForUser({
      userId: USER,
      prompt: '本机生图结果丢失测试',
      platformId: PLATFORM_ID,
      model: 'z-image-test',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('本地图片无法读取');
  });

  it('纯文生图模型带参考图时直接拒绝，不向网关发起生图或编辑请求', async () => {
    const ref = `data:image/png;base64,${PNG_BASE64}`;
    const result = await generateImageForUser({
      userId: USER,
      prompt: '按参考线稿生成平面效果图',
      platformId: PLATFORM_ID,
      model: 'z-image-test',
      images: [ref],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('只支持文生图');
      expect(result.error).toContain('忽略参考图');
      expect(result.error).toContain('nano-banana');
    }
    expect(generationHits).toBe(0);
    expect(editHits).toBe(0);
  });

  it('显式声明 image-to-image 的模型允许带参考图走编辑通道', async () => {
    const ref = `data:image/png;base64,${PNG_BASE64}`;
    const result = await generateImageForUser({
      userId: USER,
      prompt: '按参考线稿生成平面效果图',
      platformId: PLATFORM_ID,
      model: 'z-image-edit-test',
      images: [ref],
    });
    expect(result.ok).toBe(true);
    expect(generationHits).toBe(0);
    expect(editHits).toBe(1);
  });

  it('local-llm 网关 JSON 请求体携带纯线稿 SVG、类别 mask PNG 与结构化条件', async () => {
    const ref = `data:image/png;base64,${PNG_BASE64}`;
    const result = await generateImageForUser({
      userId: USER,
      prompt: '按输入线稿与结构化几何条件渲染写实俯视室内平面效果图',
      platformId: LOCAL_PLATFORM_ID,
      model: 'z-image-local-edit-test',
      strength: 0.8,
      images: [ref],
      geometry: GEOMETRY_PAYLOAD,
    });
    expect(result.ok).toBe(true);
    expect(localEditHits).toBe(1);
    expect(lastLocalEditBody).toMatchObject({
      model: 'z-image-local-edit-test',
      strength: 0.8,
      geometry: {
        schema: 'yanzhi.design.geometry',
        schemaVersion: 1,
        conditions: {
          storey_count: 1,
          rooms: [],
          openings: [],
          furniture: [],
        },
        assets: {
          linework_svg: expect.stringContaining('<svg'),
          wall_mask_png: expect.stringContaining('data:image/png;base64,'),
          opening_mask_png: expect.stringContaining('data:image/png;base64,'),
          room_mask_png: expect.stringContaining('data:image/png;base64,'),
        },
      },
    });
    expect(lastLocalEditBody.image).toBe(PNG_BASE64);
  });

  it('未显式传模型时，媒体工具自动选择模型平台优先级最高的可用生图模型', async () => {
    db.prepare('UPDATE model SET priority = 10 WHERE id = ?').run(MODEL_ROW_ID);
    db.prepare('UPDATE model SET priority = 100 WHERE id = ?').run(LOCAL_MODEL_ROW_ID);
    const result = await generateImageForUser({
      userId: USER,
      prompt: '按模型平台优先级自动选择本机模型',
    });
    expect(result.ok).toBe(true);
    expect(lastLocalGenerationModel).toBe('z-image-local-edit-test');
  });

  it('媒体产物登记时把实际生成模型写入 conversation_file', async () => {
    const convId = 'conv-media-model-test';
    const now = Date.now();
    db.prepare(
      `INSERT OR REPLACE INTO conversation (id, user_id, title, mode, created_at, updated_at)
       VALUES (?, ?, '模型记录测试', 'office', ?, ?)`,
    ).run(convId, USER, now, now);
    clearToolHooks();
    registerArtifactHooks(() => {});
    try {
      await runAfterToolHooks(
        'api_image_generate',
        {},
        JSON.stringify({
          ok: true,
          type: 'image',
          model: 'z-image-turbo',
          file: imagePath,
          url: '/api/generated/images/result.png',
        }),
        { taskId: 'task-model-test', conversationId: convId, userId: USER, assistantMsgId: null },
      );
      const row = db.prepare(
        'SELECT generator_model, category FROM conversation_file WHERE conversation_id = ?',
      ).get(convId) as { generator_model?: string; category?: string } | undefined;
      expect(row).toMatchObject({ generator_model: 'z-image-turbo', category: 'deliverable' });
    } finally {
      db.prepare('DELETE FROM conversation WHERE id = ?').run(convId);
      clearToolHooks();
    }
  });
});
