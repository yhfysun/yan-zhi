import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('../src/db.js', () => ({
  dataDir: '/tmp/yz-test-data',
  db: {
    prepare: () => ({
      get: () => undefined,
      all: () => [],
      run: () => ({ changes: 0 }),
    }),
  },
}));

import { shouldAutoApproveMemoryCandidate } from '../src/services/memory-candidates.js';

const REPO = resolve(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(resolve(REPO, path), 'utf8');

describe('记忆自动化策略', () => {
  it('严格模式绝不自动批准', () => {
    expect(shouldAutoApproveMemoryCandidate('strict', {
      action: 'add',
      risk: 'low',
      confidence: 1,
      sourceType: 'user_statement',
    })).toBe(false);
  });

  it('平衡模式只自动批准低风险、高置信度的用户直接陈述', () => {
    expect(shouldAutoApproveMemoryCandidate('balanced', {
      action: 'add',
      risk: 'low',
      confidence: 0.9,
      sourceType: 'user_statement',
      evidenceValidated: true,
    })).toBe(true);
    expect(shouldAutoApproveMemoryCandidate('balanced', {
      action: 'add',
      risk: 'low',
      confidence: 0.9,
      sourceType: 'assistant_inference',
    })).toBe(false);
    expect(shouldAutoApproveMemoryCandidate('balanced', {
      action: 'add',
      risk: 'medium',
      confidence: 0.95,
      sourceType: 'user_statement',
    })).toBe(false);
  });

  it('省心模式自动处理低风险内容，但删除、冲突和敏感风险永远拦截', () => {
    expect(shouldAutoApproveMemoryCandidate('effortless', {
      action: 'add',
      risk: 'low',
      confidence: 0.8,
      sourceType: 'assistant_inference',
      evidenceValidated: true,
    })).toBe(true);
    expect(shouldAutoApproveMemoryCandidate('effortless', {
      action: 'delete',
      risk: 'low',
      confidence: 1,
      sourceType: 'dreaming',
    })).toBe(false);
    expect(shouldAutoApproveMemoryCandidate('effortless', {
      action: 'supersede',
      risk: 'low',
      confidence: 1,
      sourceType: 'user_statement',
    })).toBe(false);
    expect(shouldAutoApproveMemoryCandidate('effortless', {
      action: 'add',
      risk: 'high',
      confidence: 1,
      sourceType: 'user_statement',
    })).toBe(false);
  });
});

describe('记忆治理数据流', () => {
  it('数据库同时存在候选、决策和墓碑表', () => {
    const db = read('apps/server/src/db.ts');
    expect(db).toContain('CREATE TABLE IF NOT EXISTS memory_candidate');
    expect(db).toContain('CREATE TABLE IF NOT EXISTS memory_decision');
    expect(db).toContain('CREATE TABLE IF NOT EXISTS memory_tombstone');
    expect(db).toContain("ALTER TABLE memory ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  });

  it('自动抽取只提交候选，不直接写正式记忆', () => {
    const ltm = read('apps/server/src/llm-task-manager.ts');
    const start = ltm.indexOf('async function extractMemoryFromConversation');
    const body = ltm.slice(start, ltm.indexOf('async function distillExperienceFromTask', start));
    expect(body).toContain('submitMemoryCandidates');
    expect(body).not.toMatch(/writeMemoryItems\(task\.userId/);
  });

  it('Dreaming 只生成候选，不再直接 DELETE memory', () => {
    const dreaming = read('apps/server/src/services/memory-dreaming.ts');
    expect(dreaming).toContain('submitMemoryCandidates');
    expect(dreaming).not.toContain("DELETE FROM memory WHERE id = ? AND user_id = ?");
  });

  it('检索硬过滤非 active 和已替代记忆', () => {
    const service = read('apps/server/src/services/memory-service.ts');
    expect(service).toContain("COALESCE(status, 'active') = 'active'");
    expect(service).toContain('m.metadata?.superseded_by');
    expect(service).toContain('m.metadata?.conversationId === opts.conversationId');
  });

  it('删除路由走墓碑恢复，而不是物理删除', () => {
    const route = read('apps/server/src/routes/memory.ts');
    expect(route).toContain('deleteMemoryWithRecovery');
    expect(route).not.toMatch(/db\.prepare\('DELETE FROM memory WHERE id = \? AND user_id = \?'\)/);
  });
});
