import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { initApiToolRegistry, getApiToolRegistry } from '@yan-zhi/core';
import { db } from '../src/db.js';
import { KNOWLEDGE_CAPTURE_SKILL_SEED } from '../src/skills/knowledge-capture-skill.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DB_SRC = readFileSync(path.resolve(HERE, '../src/db.ts'), 'utf8');

function ids(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

describe('knowledge capture skill and dedicated agent', () => {
  it('registers a compact trigger-based knowledge capture skill', () => {
    expect(KNOWLEDGE_CAPTURE_SKILL_SEED.id).toBe('skill_knowledge_capture');
    expect(KNOWLEDGE_CAPTURE_SKILL_SEED.triggers).toEqual(expect.arrayContaining([
      '加入知识库', '直接加到知识库', '沉淀到知识库', '存为知识',
    ]));
    expect(KNOWLEDGE_CAPTURE_SKILL_SEED.body.length).toBeLessThanOrEqual(1900);
    expect(KNOWLEDGE_CAPTURE_SKILL_SEED.body).toContain('api_kb_document_add');
    expect(KNOWLEDGE_CAPTURE_SKILL_SEED.body).toContain('普通问答、写文章、查资料不等于授权入库');
    expect(KNOWLEDGE_CAPTURE_SKILL_SEED.body).toContain('要我把这次内容整理后保存到知识库吗');
  });

  it('wires the skill into builtin seeds and refresh allowlist', () => {
    expect(DB_SRC).toContain("import { KNOWLEDGE_CAPTURE_SKILL_SEED } from './skills/knowledge-capture-skill.js';");
    expect(DB_SRC).toContain('KNOWLEDGE_CAPTURE_SKILL_SEED,');
    expect(DB_SRC).toContain('KNOWLEDGE_CAPTURE_SKILL_SEED.id,');
  });

  it('keeps the write tool off the default assistant and gives it to the dedicated knowledge manager', () => {
    initApiToolRegistry();
    const knowledgeTools = getApiToolRegistry().get('knowledge') || [];
    const addTool = knowledgeTools.find((tool) => tool.name === 'api_kb_document_add');
    expect(addTool).toBeTruthy();
    expect(addTool!.description).toContain('保存知识到知识库');
    expect(addTool!.description).toContain('普通聊天不自动写入');
    expect((addTool!.inputSchema as any).properties.sourceUrl).toBeTruthy();
    expect((addTool!.inputSchema as any).properties.metadata).toBeTruthy();

    const defaultAgent = db.prepare('SELECT builtin_tool_ids, skill_ids FROM agent WHERE id = ?')
      .get('a_default_assistant') as any;
    expect(ids(defaultAgent.builtin_tool_ids)).not.toContain('api_kb_document_add');
    expect(ids(defaultAgent.skill_ids)).toContain('skill_knowledge_capture');

    const manager = db.prepare(
      'SELECT name, agent_kind, builtin_tool_ids, skill_ids, config_json FROM agent WHERE id = ?',
    ).get('a_builtin_knowledge_manager') as any;
    expect(manager).toBeTruthy();
    expect(manager.name).toBe('知识管理助手');
    expect(manager.agent_kind).toBe('main');
    expect(ids(manager.builtin_tool_ids)).toEqual(expect.arrayContaining([
      'api_kb_list', 'api_kb_search', 'api_kb_document_add', 'api_kb_create',
    ]));
    expect(ids(manager.skill_ids)).toContain('skill_knowledge_capture');
    expect(JSON.parse(manager.config_json || '{}').mode).toBe('office');
  });

  it('lands in the real skill table as a public builtin and matches natural save requests', () => {
    const row = db.prepare('SELECT is_public, source, triggers_json FROM skill WHERE id = ?')
      .get(KNOWLEDGE_CAPTURE_SKILL_SEED.id) as any;
    expect(row).toBeTruthy();
    expect(Number(row.is_public)).toBe(1);
    expect(row.source).toBe('builtin');
    const triggers = JSON.parse(row.triggers_json || '[]') as string[];
    const matches = (text: string) => triggers.some((trigger) => text.toLowerCase().includes(trigger.toLowerCase()));
    expect(matches('把刚才的回答直接加到知识库')).toBe(true);
    expect(matches('这段结论帮我沉淀到知识库')).toBe(true);
    expect(matches('帮我写一篇关于秋天的文章')).toBe(true);
    expect(matches('帮我总结一下这次调研')).toBe(true);
  });
});
