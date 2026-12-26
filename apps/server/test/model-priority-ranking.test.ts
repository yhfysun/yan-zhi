import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { loadModelRow } from '../src/services/model-row.js';
import { findDefaultModel as findMemoryDefaultModel } from '../src/services/memory-llm.js';
import { getDefaultModel } from '../src/services/im.js';
import { compareModelPriority, modelPriorityOrderSql } from '../src/services/model-ranking.js';
import { executeApiTool } from '../src/mcp/api-tool-executor.js';

const seededUser = db.prepare('SELECT id FROM user LIMIT 1').get() as { id?: string } | undefined;
const USER = seededUser?.id || 'guest';
const PLATFORM_ID = 'p-priority-ranking-test';

function resetModels(): void {
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER);
  db.prepare(
    `INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, preset_key, llm_enabled, pause_min_ms, pause_max_ms, created_at)
     VALUES (?, ?, '优先级测试平台', 'openai', 'https://example.com/v1', NULL, '{}', 1, 0, NULL, 1, 0, 0, ?)`,
  ).run(PLATFORM_ID, USER, Date.now());
  const insert = db.prepare(
    `INSERT INTO model (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json, description, enabled, visible, is_default, priority, is_builtin, created_at)
     VALUES (?, ?, ?, ?, ?, 'llm', 32768, '[]', '{}', NULL, 1, 1, ?, ?, 0, ?)`,
  );
  insert.run('m-ranked-low', PLATFORM_ID, USER, 'ranked-low', '普通模型', 1, 0, 1);
  insert.run('m-ranked-high', PLATFORM_ID, USER, 'ranked-high', '高优先级模型', 0, 100, 2);
}

beforeEach(() => {
  resetModels();
});

describe('模型平台优先级 · 通用自动调度', () => {
  it('公共比较器与 SQL 排序片段保持同一口径', () => {
    expect(compareModelPriority({ priority: 100 }, { priority: 10 })).toBeLessThan(0);
    expect(compareModelPriority({ priority: 0 }, { priority: 0 })).toBe(0);
    expect(modelPriorityOrderSql('m')).toBe('COALESCE(m.priority, 0) DESC');
  });

  it('默认模型出口统一选择高优先级模型，即使它未标记默认', () => {
    expect(loadModelRow(USER)?.id).toBe('m-ranked-high');
    expect(findMemoryDefaultModel(USER)?.id).toBe('m-ranked-high');
    expect(getDefaultModel(USER)?.modelId).toBe('m-ranked-high');
  });

  it('模型工具清单把高优先级模型排在前面', async () => {
    const result = await executeApiTool('api_model_list', { platformId: PLATFORM_ID }, USER);
    expect(result.isError).not.toBe(true);
    const rows = JSON.parse(String(result.content?.[0]?.text || '[]')) as Array<{ id: string }>;
    expect(rows[0]?.id).toBe('m-ranked-high');
  });
});
