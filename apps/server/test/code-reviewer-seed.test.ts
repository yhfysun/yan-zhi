/**
 * 内建「独立代码审查员」的种子守门测试（2026-12-05 · Selune-Agent工程机制接入方案 §5.3）
 *
 * ★ 这个文件守的是**"角色真的挂上了，且挂的是只读工具"**：
 *   - 种子写了但没 upsert 进去 ⇒ 调度器找不到角色 ⇒ 审查门禁静默跳过（最危险：不报错）；
 *   - 挂了写工具 ⇒ "独立只读审查"名存实亡。
 *
 * ★ 所以判据必须查**真实数据库行**，不能只断言源码里有这段字符串。
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { db } from '../src/db.js';
import { seedAgents } from '../src/db.js';

const REVIEWER_ID = 'a_builtin_code_reviewer_agent';

function reviewerRow(): any {
  return db.prepare('SELECT * FROM agent WHERE id = ?').get(REVIEWER_ID);
}

describe('★ 内建审查员：真的落库了', () => {
  beforeAll(() => {
    // db.ts 模块顶层已执行 upsertAgentDefs(seedAgents)
  });

  it('agent 表里能查到这一行', () => {
    const row = reviewerRow();
    expect(row).toBeTruthy();
    expect(row.name).toBe('独立代码审查员');
  });

  it('是内置角色（is_builtin=1）且为子体（不进选择器）', () => {
    const row = reviewerRow();
    expect(row.is_builtin).toBe(1);
    expect(row.agent_kind).toBe('sub');
  });

  it('★ 挂载的工具全部是只读工具（无 file_write / cmd_exec / 委派类）', () => {
    const row = reviewerRow();
    const tools: string[] = JSON.parse(row.builtin_tool_ids || '[]');
    expect(tools.length).toBeGreaterThan(0);

    const forbidden = tools.filter((t) =>
      /file_write|file_edit|cmd_exec|python_exec|codex_exec|sandbox_exec/i.test(t)
      || /call_agent|spawn_subagent|plan_tasks|reassign_task/.test(t)
      || /^(custom_|mcp_|wf_)/.test(t)
      || /^browser_(click|type|fill_form|submit_form|upload|download)/.test(t)
    );
    expect(forbidden).toEqual([]);
  });

  it('至少挂了读代码与读文件的工具', () => {
    const row = reviewerRow();
    const tools: string[] = JSON.parse(row.builtin_tool_ids || '[]');
    expect(tools).toContain('file_read');
    expect(tools.some((t) => t.startsWith('code_'))).toBe(true);
  });

  it('提示词里写明「不能修改代码」与结构化输出格式', () => {
    const row = reviewerRow();
    const prompt = String(row.system_prompt || '');
    expect(prompt).toContain('不能修改任何代码');
    expect(prompt).toContain('blockingFindings');
    expect(prompt).toContain('file');
  });

  it('被代码编写助手引用为子智能体（审查门禁能触发）', () => {
    const codeAgent = db.prepare('SELECT * FROM agent WHERE id = ?').get('a_builtin_code_agent');
    const subs: string[] = JSON.parse(codeAgent?.sub_agent_ids || '[]');
    expect(subs).toContain(REVIEWER_ID);
  });

  it('分类映射到开发模式', () => {
    const row = reviewerRow();
    const cfg = JSON.parse(row.config_json || '{}');
    expect(cfg.mode).toBe('dev');
  });
});

describe('★ 种子定义本身的一致性', () => {
  it('seedAgents 里有且只有一个审查员定义', () => {
    const hits = seedAgents.filter((a: any) => a.id === REVIEWER_ID);
    expect(hits.length).toBe(1);
  });

  it('种子带 force_sync（内置定义由代码收敛，防旧库残留）', () => {
    const def: any = seedAgents.find((a: any) => a.id === REVIEWER_ID);
    // 种子源码里是布尔 true（落库后才转成 1）
    expect(def.force_sync).toBeTruthy();
  });
});
