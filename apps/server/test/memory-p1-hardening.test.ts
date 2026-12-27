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

describe('P1 记忆治理守门', () => {
  it('自动批准必须建立在已验证的对话证据上', () => {
    expect(shouldAutoApproveMemoryCandidate('balanced', {
      action: 'add',
      risk: 'low',
      confidence: 0.95,
      sourceType: 'user_statement',
      evidenceValidated: false,
    })).toBe(false);

    expect(shouldAutoApproveMemoryCandidate('effortless', {
      action: 'add',
      risk: 'low',
      confidence: 0.95,
      sourceType: 'assistant_inference',
      evidenceValidated: false,
    })).toBe(false);

    expect(shouldAutoApproveMemoryCandidate('balanced', {
      action: 'add',
      risk: 'low',
      confidence: 0.95,
      sourceType: 'user_statement',
      evidenceValidated: true,
    })).toBe(true);
  });

  it('工作流记忆节点只能提交候选，不能直接 INSERT memory', () => {
    const workflow = read('apps/server/src/workflow-runner.ts');
    const start = workflow.indexOf('class ServerMemoryWriteNodeHandler');
    const body = workflow.slice(start, workflow.indexOf('/**', start));
    expect(body).toContain('submitMemoryCandidates');
    expect(body).not.toContain('INSERT INTO memory');
  });

  it('api_memory_create 必须写工具决策审计', () => {
    const executor = read('apps/server/src/mcp/api-tool-executor.ts');
    const start = executor.indexOf("case 'api_memory_create'");
    const body = executor.slice(start, executor.indexOf("case 'api_memory_delete'", start));
    expect(body).toContain('recordMemoryDecision');
    expect(body).toContain("'tool'");
  });

  it('空间记忆 trusted-direct 写入必须有备份和审计边界', () => {
    const space = read('apps/server/src/services/space-memory.ts');
    expect(space).toContain('spaceMemoryBackupPath');
    expect(space).toContain('recordSpaceMemoryDecision');
    expect(space).toContain("'space-memory:tool-append'");
    expect(space).toContain("'space-memory:manual-write'");
    expect(space).toContain("'space-memory:task-progress'");
    expect(space).toContain("'space-memory:distill'");
  });

  it('自动抽取必须持久化快照、状态、重试与下次执行时间', () => {
    const db = read('apps/server/src/db.ts');
    expect(db).toContain('CREATE TABLE IF NOT EXISTS memory_extract_job');
    expect(db).toContain('snapshot_json');
    expect(db).toContain('next_run_at');
    expect(db).toContain('attempts');

    const jobs = read('apps/server/src/services/memory-extract-jobs.ts');
    expect(jobs).toContain('recoverInterruptedMemoryExtractJobs');
    expect(jobs).toContain('MEMORY_EXTRACT_BATCH_LIMIT');
    expect(jobs).toContain('MEMORY_EXTRACT_MIN_INTERVAL_MS');
  });

  it('抽取提示词必须要求消息 ID 或原文引用', () => {
    const manager = read('apps/server/src/llm-task-manager.ts');
    expect(manager).toContain('evidenceMessageId');
    expect(manager).toContain('evidenceQuote');
    expect(manager).toContain('scheduleMemoryExtraction');
  });

  it('memory_vec 必须真实建表并参与召回', () => {
    const db = read('apps/server/src/db.ts');
    const service = read('apps/server/src/services/memory-service.ts');
    expect(db).toContain('CREATE VIRTUAL TABLE IF NOT EXISTS memory_vec');
    expect(db).toContain('USING vec0');
    expect(service).toContain('FROM memory_vec');
    expect(service).toContain('getStableMemoryIndex');
    expect(service).toContain('本轮动态召回');
  });
});
