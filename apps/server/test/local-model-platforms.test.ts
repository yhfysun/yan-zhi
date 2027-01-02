import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  LOCAL_OPENAI_GATEWAY_URL,
  ensureLocalModelPlatforms,
} from '../src/services/local-model-platforms.js';

const TEST_USER = 'u_local_platform_seed_test';

describe('本机模型平台幂等注册（dev / 安装包共用）', () => {
  beforeAll(() => {
    db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(TEST_USER, TEST_USER, 'x', Date.now());
  });

  afterAll(() => {
    db.prepare('DELETE FROM model WHERE user_id = ?').run(TEST_USER);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(TEST_USER);
    db.prepare('DELETE FROM user WHERE id = ?').run(TEST_USER);
  });

  it('只注册 8099 单平台（含生图与对话），覆盖所有用户，并清理旧 8080 重复平台', () => {
    // 模拟历史库里误挂的 8080 平台
    const legacyPlatformId = `local-llama-8080:${TEST_USER}`;
    db.prepare(
      `INSERT OR IGNORE INTO platform (id, user_id, name, protocol, api_url, status, is_builtin, created_at, llm_enabled, is_public)
       VALUES (?, ?, '本机 llama.cpp (8080)', 'openai', 'http://127.0.0.1:8080/v1', 1, 0, ?, 1, 1)`,
    ).run(legacyPlatformId, TEST_USER, Date.now());
    db.prepare(
      `INSERT OR IGNORE INTO model (id, platform_id, user_id, model_id, type, enabled, visible, is_builtin, created_at)
       VALUES (?, ?, ?, 'Qwen3.5-4B-Q8_0.gguf', 'llm', 1, 1, 0, ?)`,
    ).run(`local-llama-8080-qwen3.5-4b-q8:${TEST_USER}`, legacyPlatformId, TEST_USER, Date.now());

    const r = ensureLocalModelPlatforms();
    expect(r.removedLegacy).toBeGreaterThanOrEqual(2);
    expect(db.prepare('SELECT id FROM platform WHERE id = ?').get(legacyPlatformId)).toBeUndefined();
    expect(db.prepare('SELECT id FROM model WHERE platform_id = ?').get(legacyPlatformId)).toBeUndefined();

    const p8099 = db.prepare('SELECT * FROM platform WHERE id = ?').get(`local-openai-8099:${TEST_USER}`) as any;
    expect(p8099).toMatchObject({ api_url: LOCAL_OPENAI_GATEWAY_URL, protocol: 'openai', llm_enabled: 1, is_public: 1 });

    const users = (db.prepare('SELECT id FROM user').all() as Array<{ id: string }>).map((u) => u.id);
    expect(users).toContain(TEST_USER);
    for (const userId of users) {
      const image = db.prepare(
        `SELECT model_id, type, priority, capabilities_json FROM model
         WHERE platform_id = ? AND user_id = ? AND model_id = 'z-image-turbo'`,
      ).get(`local-openai-8099:${userId}`, userId) as any;
      expect(image).toMatchObject({ type: 'image', priority: 9999 });
      expect(JSON.parse(image.capabilities_json)).toContain('text-to-image');

      const llm = db.prepare(
        `SELECT model_id, type FROM model
         WHERE platform_id = ? AND user_id = ? AND model_id = 'qwen3.5-4b-vlm'`,
      ).get(`local-openai-8099:${userId}`, userId) as any;
      expect(llm).toMatchObject({ type: 'llm' });
    }
  });

  it('重复调用幂等，且不覆盖用户已改过的模型别名', () => {
    const modelId = `local-openai-8099-z-image-turbo:${TEST_USER}`;
    db.prepare('UPDATE model SET alias = ? WHERE id = ?').run('用户自定义别名', modelId);
    const r = ensureLocalModelPlatforms();
    expect(r.platforms).toEqual([]);
    expect(r.models).toEqual([]);
    expect(r.removedLegacy).toBe(0);
    const row = db.prepare('SELECT alias FROM model WHERE id = ?').get(modelId) as any;
    expect(row.alias).toBe('用户自定义别名');
    db.prepare('UPDATE model SET alias = ? WHERE id = ?').run('本机 z-image-turbo', modelId);
  });
});
