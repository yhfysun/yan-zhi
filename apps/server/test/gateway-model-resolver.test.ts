import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSqlite, type YzSqliteDb } from '../src/services/sqlite-driver.js';
import {
  listGatewayModels,
  resolveGatewayModel,
} from '../src/services/gateway-model-resolver.js';

let db: YzSqliteDb;

beforeEach(async () => {
  ({ db } = await openSqlite(':memory:'));
  db.exec(`
    CREATE TABLE platform (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT,
      protocol TEXT NOT NULL DEFAULT 'openai',
      api_url TEXT,
      api_key_enc TEXT,
      headers_json TEXT,
      llm_enabled INTEGER NOT NULL DEFAULT 1,
      is_public INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE model (
      id TEXT PRIMARY KEY,
      platform_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      alias TEXT,
      type TEXT,
      context_window INTEGER,
      capabilities_json TEXT,
      description TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      visible INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER,
      is_public INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE platform_api_key (
      id TEXT PRIMARY KEY,
      platform_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      api_key TEXT,
      enabled INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT);
  `);

  const now = Date.now();
  db.prepare(`
    INSERT INTO platform (id, user_id, name, protocol, api_url, llm_enabled)
    VALUES (?, ?, ?, ?, ?, 1)
  `).run('p-openai', 'guest', '通用平台', 'openai', 'https://api.example.com');
  db.prepare(`
    INSERT INTO model
      (id, platform_id, user_id, model_id, alias, type, capabilities_json, enabled, visible, is_default, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?)
  `).run('m-openai', 'p-openai', 'guest', 'chat-openai', 'OpenAI Chat', 'llm', '[]', now);

  db.prepare(`
    INSERT INTO platform (id, user_id, name, protocol, api_url, llm_enabled)
    VALUES (?, ?, ?, ?, ?, 1)
  `).run('p-web', 'guest', '网页连接器', 'web-session', 'https://web.example.com');
  db.prepare(`
    INSERT INTO model
      (id, platform_id, user_id, model_id, alias, type, capabilities_json, enabled, visible, is_default, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 0, ?)
  `).run('m-web', 'p-web', 'guest', 'gpt-6-thinking', '网页 GPT-6', 'llm', '["reasoning"]', now + 1);
});

afterEach(() => {
  db.close();
});

describe('gateway model resolver · 网页连接器隔离', () => {
  it('模型列表不暴露 web-session 平台模型', () => {
    const models = listGatewayModels(db, 'guest', ['*']);
    expect(models.some((model) => model.id === 'chat-openai')).toBe(true);
    expect(models.some((model) => model.id === 'gpt-6-thinking')).toBe(false);
  });

  it('显式请求网页模型也按不存在处理', () => {
    const result = resolveGatewayModel(db, 'guest', 'gpt-6-thinking', ['*']);
    expect('error' in result).toBe(true);
    if ('error' in result) expect(result.code).toBe('model_not_found');
  });

  it('auto 路由只会落到通用协议模型', () => {
    const result = resolveGatewayModel(db, 'guest', 'auto', ['*']);
    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(result.platform.protocol).toBe('openai');
      expect(result.model.modelId).toBe('chat-openai');
    }
  });

  it('显式模型路由返回真实平台 id，而不是模型主键', () => {
    const result = resolveGatewayModel(db, 'guest', 'chat-openai', ['*']);
    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(result.platform).toMatchObject({ id: 'p-openai', name: '通用平台' });
      expect(result.model.id).toBe('m-openai');
    }
  });

  it('auto 媒体模型按模型平台优先级选择', () => {
    db.prepare(`
      INSERT INTO platform (id, user_id, name, protocol, api_url, llm_enabled)
      VALUES (?, ?, ?, ?, ?, 1)
    `).run('p-media', 'guest', '媒体平台', 'openai', 'https://media.example.com');
    const insert = db.prepare(`
      INSERT INTO model
        (id, platform_id, user_id, model_id, alias, type, capabilities_json, enabled, visible, is_default, priority, created_at)
      VALUES (?, ?, ?, ?, ?, 'image', '["image"]', 1, 1, 0, ?, ?)
    `);
    insert.run('m-img-low', 'p-media', 'guest', 'image-low', 'Image Low', 10, Date.now());
    insert.run('m-img-high', 'p-media', 'guest', 'image-high', 'Image High', 100, Date.now() + 1);

    const result = resolveGatewayModel(db, 'guest', 'auto', ['*'], 'image');
    expect('error' in result).toBe(false);
    if (!('error' in result)) expect(result.model.id).toBe('m-img-high');
  });

  it('显式模型名跨平台重名时优先命中更高优先级模型', () => {
    db.prepare(`
      INSERT INTO platform (id, user_id, name, protocol, api_url, llm_enabled)
      VALUES (?, ?, ?, ?, ?, 1)
    `).run('p-openai-high', 'guest', '高优先级平台', 'openai', 'https://high.example.com');
    db.prepare(`
      INSERT INTO model
        (id, platform_id, user_id, model_id, alias, type, capabilities_json, enabled, visible, is_default, priority, created_at)
      VALUES (?, ?, ?, ?, ?, 'llm', '[]', 1, 1, 0, ?, ?)
    `).run('m-openai-high', 'p-openai-high', 'guest', 'chat-openai', 'OpenAI High', 100, Date.now() + 2);

    const result = resolveGatewayModel(db, 'guest', 'chat-openai', ['*']);
    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(result.platform.id).toBe('p-openai-high');
      expect(result.model.id).toBe('m-openai-high');
    }
  });
});
