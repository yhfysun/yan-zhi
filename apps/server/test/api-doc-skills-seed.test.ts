/**
 * 真库验证：API/SDK 开发纪律 skill 是否真正落库且「对登录用户生效」（避开 is_public 假绿）。
 * 同 gamedev/agent-design 踩过的坑：种到 guest 但 is_public=0 → 注入查询 WHERE id=? AND
 * (user_id=? OR user_id IS NULL OR is_public=1) 对真实登录用户三条全不匹配 → 库里有权、UI 可见，
 * 系统提示词里却一条都不出现。本测试用「真实用户 id」跑注入查询来证伪。
 */
import { describe, it, expect } from 'vitest';
import { db } from '../src/db';
import { API_DOC_SKILL_SEEDS } from '../src/skills/api-doc-skills';

const REAL_USER = 'u_real_login_test_9f3'; // 既非 guest 也非内置 owner，模拟真实登录用户

describe('API/SDK 开发纪律 skill · 真库生效', () => {
  it('三条种子已落库', () => {
    for (const s of API_DOC_SKILL_SEEDS) {
      const row = db.prepare('SELECT id FROM skill WHERE id = ?').get(s.id);
      expect(row, `skill 未落库: ${s.id}`).toBeTruthy();
    }
  });

  it('is_public=1 且真实登录用户命中注入查询（非假绿）', () => {
    const stmt = db.prepare(
      'SELECT id FROM skill WHERE id = ? AND (user_id = ? OR user_id IS NULL OR is_public = 1)',
    );
    for (const s of API_DOC_SKILL_SEEDS) {
      const hit = stmt.get(s.id, REAL_USER);
      expect(hit, `真实用户注入查询不命中: ${s.id}`).toBeTruthy();
      const meta = db.prepare('SELECT is_public, source FROM skill WHERE id = ?').get(s.id) as any;
      expect(Number(meta.is_public)).toBe(1);
      expect(meta.source).toBe('builtin');
    }
  });

  it('★ 自然输入命中新技能（复刻注入器 matchSkillTriggers 谓词 q.includes(kw)，用真库 triggers）', () => {
    // 与 llm-task-manager.ts matchSkillTriggers 同语义：小写、query 包含触发词即命中。
    const match = (triggers: string[], query: string) => {
      const q = String(query || '').toLowerCase();
      return (triggers || []).some((t) => {
        const kw = String(t || '').trim().toLowerCase();
        return !!kw && q.includes(kw);
      });
    };
    const triggersOf = (id: string): string[] => {
      const row = db.prepare('SELECT triggers_json FROM skill WHERE id = ?').get(id) as any;
      return JSON.parse(row.triggers_json || '[]');
    };
    expect(match(triggersOf('skill_gemini_api_dev'), '帮我接 Gemini API 写个多轮对话')).toBe(true);
    expect(match(triggersOf('skill_doc_first_coding'), '这段用的 SDK 是不是过时写法了')).toBe(true);
    expect(match(triggersOf('skill_api_migration_safe'), '帮我把项目从旧版改新版，先只改一个模块')).toBe(true);
    expect(match(triggersOf('skill_kb_qa_design'), '给文档站加个 AI 知识库问答要不要上 RAG')).toBe(true);
    // 反向：无关输入不误命中 gemini 技能
    expect(match(triggersOf('skill_gemini_api_dev'), '帮我写一段 SQL 建表语句')).toBe(false);
  });
});
