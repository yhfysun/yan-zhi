/**
 * 智能体采样参数归属守门（2026-12-29 口径翻转）。
 *
 * 旧口径（2026-10-10）把 agent.max_tokens 提到 65536，结果本地小模型直接 400
 * （'max_tokens' value must be less or equal than 32768 / 模型不支持 64K）。
 * 新口径：**输出上限与思考强度属于模型侧/厂商默认**，智能体侧默认 NULL（不发字段）。
 *
 * 钉四件事：
 *   ① DEFAULT_AGENT_PARAMS 五个采样字段全为 null（单一来源，不得再写 65536/0.7/1.0）；
 *   ② 表定义（server db.ts / core schema.ts）agent 采样列全部默认 NULL；
 *   ③ 模型表具备 max_tokens / reasoning_effort 列，并有 ALTER 迁移补旧库；
 *   ④ 启动迁移幂等清掉历史 2048 / 65536，绝不再回填任何采样默认值。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_AGENT_PARAMS, LEGACY_AGENT_MAX_TOKENS, LEGACY_AGENT_MAX_TOKENS_64K } from '@yan-zhi/shared';

const ROOT = resolve(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');
const INDEX_SRC = read('apps/server/src/index.ts');
const DB_SRC = read('apps/server/src/db.ts');
const CORE_SCHEMA = read('packages/core/src/db/schema.ts');
const DEFAULTS_SRC = read('packages/shared/src/utils/agent-defaults.ts');

describe('agent 采样参数默认空 + 归属模型侧', () => {
  it('★★ DEFAULT_AGENT_PARAMS 全部为 null，不再硬塞 65536 / 0.7 / 1.0', () => {
    expect(DEFAULT_AGENT_PARAMS).toEqual({
      temperature: null, maxTokens: null, topP: null, frequencyPenalty: null, presencePenalty: null,
    });
    const codeOnly = DEFAULTS_SRC.split('\n').filter((l) => !l.trim().startsWith('*') && !l.trim().startsWith('//')).join('\n');
    expect(codeOnly).not.toMatch(/maxTokens:\s*65536/);
    expect(LEGACY_AGENT_MAX_TOKENS).toBe(2048);
    expect(LEGACY_AGENT_MAX_TOKENS_64K).toBe(65536);
  });

  it('★★ 两份 agent 表定义的采样列默认必须为 NULL', () => {
    for (const [name, src] of [['apps/server/src/db.ts', DB_SRC], ['packages/core/src/db/schema.ts', CORE_SCHEMA]] as const) {
      const block = src.match(/CREATE TABLE IF NOT EXISTS agent \(([\s\S]*?)\n\);/)?.[1] || '';
      expect(block, `${name} 找不到 agent 表定义`).toBeTruthy();
      for (const col of ['temperature', 'max_tokens', 'top_p', 'frequency_penalty', 'presence_penalty']) {
        const line = block.split('\n').find((l) => new RegExp(`^\\s*${col}\\s`).test(l)) || '';
        expect(line, `${name}.${col} 默认必须是 NULL`).toMatch(/DEFAULT NULL/i);
      }
    }
  });

  it('★★ 模型侧具备 max_tokens / reasoning_effort，并给旧库补列', () => {
    for (const [name, src] of [['apps/server/src/db.ts', DB_SRC], ['packages/core/src/db/schema.ts', CORE_SCHEMA]] as const) {
      const block = src.match(/CREATE TABLE IF NOT EXISTS model \(([\s\S]*?)\n\);/)?.[1] || '';
      expect(block, `${name} 找不到 model 表定义`).toBeTruthy();
      expect(block).toMatch(/max_tokens\s+INTEGER\s+DEFAULT NULL/);
      expect(block).toMatch(/reasoning_effort\s+TEXT\s+DEFAULT NULL/);
    }
    expect(DB_SRC).toMatch(/ALTER TABLE model ADD COLUMN max_tokens INTEGER DEFAULT NULL/);
    expect(DB_SRC).toMatch(/ALTER TABLE model ADD COLUMN reasoning_effort TEXT DEFAULT NULL/);
  });

  it('★★ 启动迁移幂等清掉旧 2048 / 65536，绝不回填默认值', () => {
    const block = INDEX_SRC.slice(INDEX_SRC.indexOf('// 2026-12-29：清掉 agent 侧'), INDEX_SRC.indexOf('内置「调研报告生成助手」智能体'));
    expect(block).toMatch(/SET max_tokens = NULL/);
    expect(block).toMatch(/LEGACY_AGENT_MAX_TOKENS_64K/);
    expect(block).not.toMatch(/agent_max_tokens_64k_v1/);
    expect(block).not.toMatch(/SET max_tokens = \?/);
  });

  it('★ 参数生效优先级：显式传入 > agent > 模型侧 > 厂商默认', () => {
    const SRC = read('apps/server/src/llm-task-manager.ts');
    expect(SRC).toContain('export function loadModelParamDefaults');
    expect(SRC).toMatch(/options\?\.maxTokens \?\? live\.maxTokens \?\? modelDefaults\.maxTokens/);
    expect(SRC).toMatch(/options\?\.reasoningEffort \?\? live\.reasoningEffort \?\? modelDefaults\.reasoningEffort/);
  });
});
