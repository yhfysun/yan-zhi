import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGENT_DESIGN_SKILL_SEEDS } from '../src/skills/agent-design-skills.generated';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DB_SRC = readFileSync(path.resolve(HERE, '../src/db.ts'), 'utf8');
const EXPECTED_IDS = [
  'skill_design_intelligence',
  'skill_design_taste',
  'skill_engineering_workflow',
  'skill_engineering_discipline',
  'skill_engineering_simplicity',
  'skill_codebase_graph',
];
function constBlock(name: string): string {
  const start = DB_SRC.indexOf(`const ${name} =`);
  if (start < 0) return '';
  const end = DB_SRC.indexOf('];', start);
  return end < 0 ? '' : DB_SRC.slice(start, end + 2);
}

describe('工程与 UI 设计内置 Skill', () => {
  it('6 条种子齐全、唯一、带来源与触发词，正文不超注入预算', () => {
    expect(AGENT_DESIGN_SKILL_SEEDS.map((item) => item.id)).toEqual(EXPECTED_IDS);
    expect(new Set(AGENT_DESIGN_SKILL_SEEDS.map((item) => item.id)).size).toBe(6);
    for (const skill of AGENT_DESIGN_SKILL_SEEDS) {
      expect(skill.name.length).toBeGreaterThan(2);
      expect(skill.description.length).toBeGreaterThan(20);
      expect(skill.source).toMatch(/MIT|许可证|LICENSE/i);
      expect(skill.triggers.length).toBeGreaterThanOrEqual(8);
      expect(skill.body.length).toBeLessThanOrEqual(1900);
      expect(skill.body).toMatch(/方法参考|来源说明/);
    }
  });

  it('只内置中文方法，不夹带上游安装器、Hook 或可执行命令', () => {
    const all = AGENT_DESIGN_SKILL_SEEDS.map((item) => item.body).join('\n');
    for (const forbidden of ['npx skills add', 'plugin install', 'pip install', 'graphify install', 'hooks:', 'curl ']) {
      expect(all).not.toContain(forbidden);
    }
  });

  it('并入 builtinSkillDefaults 与刷新白名单，避免旧库拿不到新版', () => {
    expect(DB_SRC).toContain("import { AGENT_DESIGN_SKILL_SEEDS } from './skills/agent-design-skills.generated.js';");
    expect(DB_SRC).toContain('...AGENT_DESIGN_SKILL_SEEDS,');
    expect(DB_SRC).toContain('...AGENT_DESIGN_SKILL_SEEDS.map((s) => s.id),');
  });

  it('按角色挂到代码、探索、设计、前端与创意智能体', () => {
    expect(constBlock('UI_DESIGNER_SKILL_IDS')).toContain("'skill_design_intelligence'");
    expect(constBlock('UI_DESIGNER_SKILL_IDS')).toContain("'skill_design_taste'");
    expect(constBlock('FRONTEND_DEV_SKILL_IDS')).toContain("'skill_design_intelligence'");
    expect(constBlock('FRONTEND_DEV_SKILL_IDS')).toContain("'skill_engineering_simplicity'");
    expect(constBlock('DESIGN_AGENT_SKILL_IDS')).toContain("'skill_design_taste'");
    expect(constBlock('CODE_AGENT_SKILL_IDS')).toContain("'skill_engineering_workflow'");
    expect(constBlock('CODE_AGENT_SKILL_IDS')).toContain("'skill_codebase_graph'");
    expect(constBlock('CODE_EXPLORER_SKILL_IDS')).toContain("'skill_codebase_graph'");
    expect(constBlock('BACKEND_DEV_SKILL_IDS')).toContain("'skill_engineering_discipline'");
  });
});
