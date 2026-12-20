import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { API_DOC_SKILL_SEEDS } from '../src/skills/api-doc-skills';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DB_SRC = readFileSync(path.resolve(HERE, '../src/db.ts'), 'utf8');
const EXPECTED_IDS = [
  'skill_doc_first_coding',
  'skill_api_migration_safe',
  'skill_kb_qa_design',
  'skill_gemini_api_dev',
];
function constBlock(name: string): string {
  const start = DB_SRC.indexOf(`const ${name} =`);
  if (start < 0) return '';
  const end = DB_SRC.indexOf('];', start);
  return end < 0 ? '' : DB_SRC.slice(start, end + 2);
}

describe('接入 API/SDK 开发纪律内置 Skill', () => {
  it('3 条种子齐全、唯一、带触发词，正文不超注入预算', () => {
    expect(API_DOC_SKILL_SEEDS.map((s) => s.id)).toEqual(EXPECTED_IDS);
    expect(new Set(API_DOC_SKILL_SEEDS.map((s) => s.id)).size).toBe(4);
    for (const s of API_DOC_SKILL_SEEDS) {
      expect(s.name.length).toBeGreaterThan(2);
      expect(s.description.length).toBeGreaterThan(20);
      expect(s.triggers.length).toBeGreaterThanOrEqual(8);
      expect(s.body.length).toBeLessThanOrEqual(1900);
    }
  });

  it('厂商无关：不夹带具体上游安装器/可执行命令，只内置中文方法论', () => {
    const all = API_DOC_SKILL_SEEDS.map((s) => s.body).join('\n');
    for (const forbidden of ['npx skills add', 'pip install', 'npm install', 'curl ', 'http://', 'https://']) {
      expect(all).not.toContain(forbidden);
    }
  });

  it('并入 builtinSkillDefaults 与刷新白名单，避免旧库拿不到新版', () => {
    expect(DB_SRC).toContain("import { API_DOC_SKILL_SEEDS } from './skills/api-doc-skills.js';");
    expect(DB_SRC).toContain('...API_DOC_SKILL_SEEDS,');
    expect(DB_SRC).toContain('...API_DOC_SKILL_SEEDS.map((s) => s.id),');
  });

  it('挂到代码、后端、前端内置智能体（命中 triggers 才注入正文）', () => {
    expect(constBlock('CODE_AGENT_SKILL_IDS')).toContain("'skill_doc_first_coding'");
    expect(constBlock('CODE_AGENT_SKILL_IDS')).toContain("'skill_api_migration_safe'");
    expect(constBlock('CODE_AGENT_SKILL_IDS')).toContain("'skill_gemini_api_dev'");
    expect(constBlock('BACKEND_DEV_SKILL_IDS')).toContain("'skill_doc_first_coding'");
    expect(constBlock('BACKEND_DEV_SKILL_IDS')).toContain("'skill_gemini_api_dev'");
    expect(constBlock('FRONTEND_DEV_SKILL_IDS')).toContain("'skill_doc_first_coding'");
    expect(constBlock('FRONTEND_DEV_SKILL_IDS')).toContain("'skill_kb_qa_design'");
  });
});
