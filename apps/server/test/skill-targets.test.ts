import { describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  AGENTS_BLOCK_BEGIN,
  AGENTS_BLOCK_END,
  SKILL_TARGETS,
  buildAgentsBlock,
  contentHash,
  detectTargets,
  flattenToSingleFile,
  getTargetAdapter,
  normalizeForHash,
  removeAgentsBlock,
  stringifySkillMd,
  upsertAgentsBlock,
  type SkillRenderInput,
  type SkillTargetContext,
} from '../src/services/skill-targets.js';
import { parseSkillMd } from '@yan-zhi/core';

const render = (over: Partial<SkillRenderInput> = {}): SkillRenderInput => ({
  name: '代码审查要点',
  description: '按工程底线审查 diff：只报会影响正确性的问题',
  triggers: ['code review', '审查 diff'],
  body: '# 代码审查要点\n\n1. 先看边界条件。\n2. 再看错误处理。',
  files: [
    { path: 'references/checklist.md', content: '- 幂等\n- 越界' },
    { path: 'references/例子/附录.md', content: '附录内容' },
  ],
  ...over,
});

const ctx = (over: Partial<SkillTargetContext> = {}): SkillTargetContext => ({
  home: '/home/u',
  projectRoot: '/proj/app',
  isWin: false,
  ...over,
});

describe('skill-targets：SKILL.md 序列化', () => {
  it('生成的 frontmatter 能被 core 的 parseSkillMd 原样读回（往返一致）', () => {
    const md = stringifySkillMd(render());
    const parsed = parseSkillMd(md);
    expect(parsed.frontmatter.name).toBe('代码审查要点');
    expect(parsed.frontmatter.description).toBe('按工程底线审查 diff：只报会影响正确性的问题');
    expect(parsed.frontmatter.triggers).toEqual(['code review', '审查 diff']);
    expect(parsed.body.startsWith('# 代码审查要点')).toBe(true);
  });

  it('描述含冒号/井号时被引号包裹，不会破坏 YAML', () => {
    const md = stringifySkillMd(render({ description: 'a: b # c' }));
    const parsed = parseSkillMd(md);
    expect(parsed.frontmatter.description).toBe('a: b # c');
  });

  it('没有触发词时不输出 triggers 键', () => {
    expect(stringifySkillMd(render({ triggers: [] }))).not.toContain('triggers:');
  });
});

describe('skill-targets：单文件摊平', () => {
  it('子目录文件内联为附录，不静默丢弃', () => {
    const text = flattenToSingleFile(render());
    expect(text).toContain('# 代码审查要点');
    expect(text).toContain('## 附：references/checklist.md');
    expect(text).toContain('- 幂等');
    expect(text).toContain('## 附：references/例子/附录.md');
  });

  it('无子文件时正文原样（不多余分隔符）', () => {
    expect(flattenToSingleFile(render({ files: [] }))).toBe(render().body);
  });
});

describe('skill-targets：四个适配器', () => {
  it('注册表含预期四个目标，且 id 唯一', () => {
    const ids = SKILL_TARGETS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('claude-global');
    expect(ids).toContain('codex-global');
    expect(ids).toContain('cursor-project');
    expect(ids).toContain('agents-block');
  });

  it('claude-global：SKILL.md 在技能目录下，子文件保持层级', () => {
    const adapter = getTargetAdapter('claude-global')!;
    const root = adapter.rootDir(ctx());
    expect(root.split(path.sep).join('/')).toBe('/home/u/.claude/skills');
    const entries = adapter.layout(render(), ctx());
    const rels = entries.map((e) => e.rel);
    expect(rels.some((r) => /SKILL\.md$/.test(r))).toBe(true);
    expect(rels.some((r) => r.includes('references/checklist.md'))).toBe(true);
    // frontmatter 在分发时生成（DB 的 body 不含 frontmatter）
    expect(entries[0].content.startsWith('---')).toBe(true);
  });

  it('技能名里的非法字符被清洗成目录安全名', () => {
    const adapter = getTargetAdapter('claude-global')!;
    const entries = adapter.layout(render({ name: 'a/b:c*d' }), ctx());
    expect(entries[0].rel).not.toMatch(/:/);
    expect(entries[0].rel.split('/')[0]).toBe('a_b_c_d');
  });

  it('codex-global：单文件 .md，名字清洗', () => {
    const adapter = getTargetAdapter('codex-global')!;
    expect(adapter.singleFile).toBe(true);
    const entries = adapter.layout(render({ name: '技能 x' }), ctx());
    expect(entries).toHaveLength(1);
    expect(entries[0].rel.endsWith('.md')).toBe(true);
    expect(entries[0].content).toContain('## 附：references/checklist.md');
  });

  it('cursor-project：产出 .mdc，frontmatter 含 description/globs/alwaysApply', () => {
    const adapter = getTargetAdapter('cursor-project')!;
    expect(adapter.rootDir(ctx()).split(path.sep).join('/')).toBe('/proj/app/.cursor/rules');
    const [entry] = adapter.layout(render(), ctx());
    expect(entry.rel.endsWith('.mdc')).toBe(true);
    const m = /^---\n([\s\S]*?)\n---\n/.exec(entry.content);
    expect(m).not.toBeNull();
    expect(m![1]).toContain('description:');
    expect(m![1]).toContain('globs:');
    expect(m![1]).toContain('alwaysApply: false');
  });

  it('cursor-project：没有工作目录时解析不到根（不可用而非写到别处）', () => {
    expect(getTargetAdapter('cursor-project')!.rootDir(ctx({ projectRoot: '' }))).toBe('');
    expect(getTargetAdapter('agents-block')!.rootDir(ctx({ projectRoot: '' }))).toBe('');
  });
});

describe('skill-targets：AGENTS.md 哨兵块', () => {
  const name = '代码审查要点';

  it('首次写入是追加，原有内容逐字保留', () => {
    const original = '# 我的项目\n\n不要动这一段。\n';
    const { next, changed, appended } = upsertAgentsBlock(original, name, render());
    expect(changed).toBe(true);
    expect(appended).toBe(true);
    expect(next.startsWith('# 我的项目\n\n不要动这一段。')).toBe(true);
    expect(next).toContain(AGENTS_BLOCK_BEGIN(name));
    expect(next).toContain(AGENTS_BLOCK_END(name));
  });

  it('二次写入只替换自己那段，且幂等（第三次不再变化）', () => {
    const original = '# 我的项目\n\n同事写的规则。\n';
    const first = upsertAgentsBlock(original, name, render()).next;
    // 中间还有一段别人的内容必须原样留着
    const withOther = first.replace(AGENTS_BLOCK_END(name), `${AGENTS_BLOCK_END(name)}\n\n别人的段落。\n`);
    const second = upsertAgentsBlock(withOther, name, render({ body: '# 改了的新正文' })).next;
    expect(second).toContain('# 改了的新正文');
    expect(second).toContain('别人的段落。');
    expect(second).toContain('同事写的规则。');
    const third = upsertAgentsBlock(second, name, render({ body: '# 改了的新正文' }));
    expect(third.changed).toBe(false);
    expect(third.appended).toBe(false);
  });

  it('remove 只摘自己的块，别的一律不动', () => {
    const original = '# 项目\n\n保留段。\n';
    const written = upsertAgentsBlock(original, name, render()).next;
    const { next, changed } = removeAgentsBlock(written, name);
    expect(changed).toBe(true);
    expect(next).not.toContain('yanzhi:skill');
    expect(next).toContain('保留段。');
  });

  it('哨兵块内容由 buildAgentsBlock 决定，与 layout 一致', () => {
    const adapter = getTargetAdapter('agents-block')!;
    expect(adapter.layout(render(), ctx())[0].content).toBe(buildAgentsBlock(name, render()));
  });
});

describe('skill-targets：哈希稳定性', () => {
  it('同样的内容、不同条目顺序得到同一个哈希', () => {
    const a = contentHash([{ rel: 'x.md', content: 'A' }, { rel: 'y.md', content: 'B' }]);
    const b = contentHash([{ rel: 'y.md', content: 'B' }, { rel: 'x.md', content: 'A' }]);
    expect(a).toBe(b);
  });

  it('normalizeForHash 统一换行并去掉行尾空白（CRLF 与 LF 视为同一内容）', () => {
    expect(normalizeForHash('a  \r\nb\t\r\n')).toBe(normalizeForHash('a\nb\n'));
  });
});

describe('skill-targets：探测', () => {
  it('未授权时 granted=false，授权后为 true；granted 不影响 available', () => {
    const plain = detectTargets(ctx(), []);
    const granted = detectTargets(ctx(), ['agents-block']);
    expect(plain.every((t) => t.granted === false)).toBe(true);
    expect(granted.find((t) => t.id === 'agents-block')?.granted).toBe(true);
    expect(granted.find((t) => t.id === 'cursor-project')?.granted).toBe(false);
  });

  it('项目级目标在没有项目根时 available=false（UI 据此置灰而不是报错）', () => {
    const list = detectTargets(ctx({ projectRoot: '' }), []);
    expect(list.find((t) => t.id === 'cursor-project')?.available).toBe(false);
    expect(list.find((t) => t.id === 'claude-global')?.available).toBe(true);
  });
});
