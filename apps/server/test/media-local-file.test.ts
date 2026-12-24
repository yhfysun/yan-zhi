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

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const seededUser = db.prepare('SELECT id FROM user LIMIT 1').get() as { id?: string } | undefined;
const USER = seededUser?.id || 'guest';
const PLATFORM_ID = 'p-media-local-file-test';
const MODEL_ROW_ID = 'm-media-local-file-test';

let tempDir = '';
let imagePath = '';
let imageUrl = '';
let responseUrl = '';
let server: Server;
let baseUrl = '';

beforeAll(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), 'yz-media-local-file-'));
  imagePath = path.join(tempDir, 'result.png');
  writeFileSync(imagePath, Buffer.from(PNG_BASE64, 'base64'));
  imageUrl = pathToFileURL(imagePath).href;
  responseUrl = imageUrl;

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.post('/v1/images/generations', (_req, res) => {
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
});

beforeEach(() => {
  responseUrl = imageUrl;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.prepare('DELETE FROM model WHERE id = ?').run(MODEL_ROW_ID);
  db.prepare('DELETE FROM platform WHERE id = ?').run(PLATFORM_ID);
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
