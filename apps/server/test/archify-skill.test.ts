import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ARCHIFY_SKILL_SEEDS } from '../src/skills/archify-skills.js';
import { parseSkillFiles } from '../src/services/skill-files.js';

const SERVER_SRC = resolve(__dirname, '..');
const DB_SOURCE = readFileSync(resolve(SERVER_SRC, 'src/db.ts'), 'utf8');

describe('Archify 项目架构可视化内置技能', () => {
  it('正文在 2000 字预算内，触发词覆盖架构/流程图类型', () => {
    const [skill] = ARCHIFY_SKILL_SEEDS;
    expect(skill.id).toBe('skill_archify');
    expect(skill.body.length).toBeLessThanOrEqual(1900);
    expect(skill.body).toContain('code_graph');
    expect(skill.body).toContain('references/interactive-template.html');
    for (const trigger of ['架构图', '依赖图', '时序图', '数据流图', '生命周期图', 'ER图', 'archify']) {
      expect(skill.triggers).toContain(trigger);
    }
  });

  it('附带可离线打开的交互模板：搜索、缩放、详情、主题、SVG 导出', () => {
    const [skill] = ARCHIFY_SKILL_SEEDS;
    const files = parseSkillFiles(skill.filesJson);
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe('references/interactive-template.html');
    const html = files[0].content;
    expect(html).toContain('const ARCHIFY_DATA=');
    expect(html).toContain('id="search"');
    expect(html).toContain("addEventListener('wheel'");
    expect(html).toContain('function updatePanel');
    expect(html).toContain("getAttribute('data-theme')");
    expect(html).toContain("export-svg");
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] || '';
    expect(script).toContain('const ARCHIFY_DATA=');
    expect(() => new Function(script)).not.toThrow();
  });

  it('已挂到代码编写助手并进入老库刷新白名单', () => {
    expect(DB_SOURCE).toContain('...ARCHIFY_SKILL_SEEDS');
    expect(DB_SOURCE).toContain("'skill_archify'");
    expect(DB_SOURCE).toContain('ARCHIFY_SKILL_SEEDS.map((s) => s.id)');
  });
});
