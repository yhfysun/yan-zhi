import { describe, it, expect } from 'vitest';
import { SKILL_TEMPLATES, emptySkillFields, parseImportedSkillMd } from './skill-creator';

describe('skill-creator 四来源口径', () => {
  it('三类模板都提供完整字段', () => {
    for (const key of Object.keys(SKILL_TEMPLATES)) {
      const t = SKILL_TEMPLATES[key];
      expect(t.label).toBeTruthy();
      expect(t.fields.name).toBeTruthy();
      expect(t.fields.bodyMd).toContain('##');
    }
  });

  it('解析 SKILL.md frontmatter 与正文', () => {
    const md = '---\nname: cad-helper\ndescription: 参数化出图\ntriggers: [cad, 出图]\n---\n# CAD 助手\n\n按参数生成图纸。';
    const fields = parseImportedSkillMd(md);
    expect(fields.name).toBe('cad-helper');
    expect(fields.description).toBe('参数化出图');
    expect(fields.triggersText).toContain('cad');
    expect(fields.bodyMd).toContain('按参数生成图纸');
    expect(fields.bodyMd).not.toContain('---');
  });

  it('无 frontmatter 时回落一级标题且可给空白字段', () => {
    const fields = parseImportedSkillMd('# 我的技能\n正文');
    expect(fields.name).toBe('我的技能');
    expect(fields.bodyMd).toContain('正文');
    expect(emptySkillFields()).toEqual({ name: '', description: '', triggersText: '', bodyMd: '' });
  });
});
