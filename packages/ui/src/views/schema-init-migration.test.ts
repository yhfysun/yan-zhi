import { describe, expect, it, vi } from 'vitest';
import { initSchema, WORKCELL_MIGRATIONS } from '@yan-zhi/core';

// 回归：旧库 code_workcell 缺 agent_job_id 时，initSchema 必须先补列、再跑含
// CREATE INDEX(...agent_job_id) 的 SCHEMA_SQL，否则启动期抛 `no such column: agent_job_id`。
describe('initSchema 旧库 code_workcell 增量列迁移', () => {
  it('在按 agent_job_id 建索引之前先 ALTER ADD COLUMN', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const emitted: string[] = [];

    await initSchema(async (sql) => { emitted.push(sql); });
    warn.mockRestore();

    const alterIdx = emitted.findIndex((s) =>
      /ALTER TABLE code_workcell ADD COLUMN agent_job_id/i.test(s));
    const indexIdx = emitted.findIndex((s) =>
      /CREATE INDEX IF NOT EXISTS idx_workcell_agent_job ON code_workcell\(agent_job_id/i.test(s));

    expect(alterIdx).toBeGreaterThanOrEqual(0);
    expect(indexIdx).toBeGreaterThanOrEqual(0);
    expect(alterIdx).toBeLessThan(indexIdx);
  });

  it('WORKCELL_MIGRATIONS 覆盖服务端 ensureWorkcellSchema 用到的全部列', () => {
    // agent_job_id 是这次线上启动报错的直接列，必须存在于共享迁移清单中。
    expect(WORKCELL_MIGRATIONS.some((s) => /ADD COLUMN agent_job_id\b/i.test(s))).toBe(true);
    for (const col of ['runtime_node_id', 'execution_scope', 'head_revision', 'diff_summary_json', 'runtime_env_json']) {
      expect(WORKCELL_MIGRATIONS.some((s) => new RegExp(`ADD COLUMN ${col}\\b`, 'i').test(s))).toBe(true);
    }
  });
});
