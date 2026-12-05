/**
 * 知识工作台三角色种子的守门测试（2026-12-05 · 三栏改造方案 §5）
 *
 * ★ 与 code-reviewer-seed.test.ts 同判据：查**真实数据库行**，不查源码字符串 ——
 *   种子没 upsert ⇒ 编排时"角色不存在"静默失败；挂了写工具 ⇒ 只读名存实亡。
 */

import { describe, it, expect } from 'vitest';
import { db, seedAgents } from '../src/db.js';

const ROLES = [
  { id: 'a_builtin_kb_compiler_agent', name: '知识编纂员' },
  { id: 'a_builtin_kb_qa_agent', name: '知识问答员' },
  { id: 'a_builtin_kb_auditor_agent', name: '知识审计员' },
];

function rowOf(id: string): any {
  return db.prepare('SELECT * FROM agent WHERE id = ?').get(id);
}

describe('★ 三角色真的落库了', () => {
  it.each(ROLES.map((r) => [r.id, r.name] as const))('%s 存在且为内置子体', (id, name) => {
    const row = rowOf(id);
    expect(row).toBeTruthy();
    expect(row.name).toBe(name);
    expect(row.is_builtin).toBe(1);
    expect(row.agent_kind).toBe('sub');
  });

  it.each(ROLES.map((r) => [r.id] as const))('%s 挂载的工具全是只读', (id) => {
    const row = rowOf(id);
    const tools: string[] = JSON.parse(row.builtin_tool_ids || '[]');
    const forbidden = tools.filter((t) =>
      /file_write|file_edit|cmd_exec|python_exec|codex_exec|sandbox_exec/i.test(t)
      || /call_agent|spawn_subagent|plan_tasks|reassign_task/.test(t)
      || /^(custom_|mcp_|wf_)/.test(t));
    expect(forbidden).toEqual([]);
  });

  it('三角色的提示词都写明「不能写入」与提案制', () => {
    for (const r of ROLES) {
      const prompt = String(rowOf(r.id).system_prompt || '');
      expect(prompt).toContain('不能');
      expect(prompt.length).toBeGreaterThan(200);
    }
    // 编纂员与问答员的输出格式都含 citations（引用锚点是铁律）
    expect(rowOf(ROLES[0].id).system_prompt).toContain('citations');
    expect(rowOf(ROLES[1].id).system_prompt).toContain('citations');
    // 审计员提示词强调只读硬拒绝
    expect(rowOf(ROLES[2].id).system_prompt).toContain('直接拒绝');
  });

  it('seedAgents 里各自只有一个定义且带 force_sync', () => {
    for (const r of ROLES) {
      expect(seedAgents.filter((a: any) => a.id === r.id).length).toBe(1);
      expect((seedAgents.find((a: any) => a.id === r.id) as any).force_sync).toBeTruthy();
    }
  });
});
