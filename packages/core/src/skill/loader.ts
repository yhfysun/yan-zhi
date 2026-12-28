// Skill 加载与解析
import type { SkillFrontmatter } from '@yan-zhi/shared';

/** 解析结果 */
export interface ParsedSkill {
  frontmatter: SkillFrontmatter;
  body: string;
}

/** 从 Skill Markdown 文本解析出 frontmatter 和 body
 *  支持 YAML frontmatter（--- 包裹），无 frontmatter 时返回空元数据 */
export function parseSkillMd(md: string): ParsedSkill {
  const fmMatch = md.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!fmMatch) {
    return { frontmatter: { name: '' }, body: md };
  }
  const [, fmRaw, body] = fmMatch;
  return { frontmatter: parseYamlFrontmatter(fmRaw), body: body.trim() };
}

/**
 * 剥掉 YAML 标量的成对引号并还原转义。
 * ★ 为什么需要：值里含 `: `、`#` 等字符时，合法 YAML 必须引号包裹
 *   （言智的 skill 出向分发就是这么写的），不脱引号会让「导出 → 再导入」把引号
 *   当成正文的一部分读回来，往返不一致。只处理**成对**的引号，孤立引号原样保留。
 */
function unquoteYamlScalar(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    const inner = v.slice(1, -1);
    if (v.startsWith('"')) return inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    return inner.replace(/''/g, "'");
  }
  return value;
}

/** 简单 YAML frontmatter 解析（不引入额外依赖）
 *  支持：key: value、key: [a, b]、多行列表（- item） */
function parseYamlFrontmatter(raw: string): SkillFrontmatter {
  const fm: SkillFrontmatter = { name: '' };
  const lines = raw.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(/^(\w+)\s*:\s*(.*)$/);
    if (!m) { i++; continue; }
    const [, key, value] = m;
    if (value === '') {
      // 多行列表
      const items: string[] = [];
      i++;
      while (i < lines.length && lines[i].match(/^\s+-\s+/)) {
        const itemMatch = lines[i].match(/^\s+-\s+(.*)$/);
        if (itemMatch) items.push(unquoteYamlScalar(itemMatch[1]));
        i++;
      }
      if (key === 'triggers' || key === 'tools') {
        (fm as any)[key] = items;
      } else {
        (fm as any)[key] = items;
      }
      continue;
    }
    // 单行值
    if (value.startsWith('[') && value.endsWith(']')) {
      // 数组字面量
      const items = value.slice(1, -1).split(',').map((s) => unquoteYamlScalar(s.trim())).filter(Boolean);
      (fm as any)[key] = items;
    } else {
      (fm as any)[key] = unquoteYamlScalar(value);
    }
    i++;
  }
  return fm;
}
