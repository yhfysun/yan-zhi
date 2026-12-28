import { describe, expect, it } from 'vitest';
import { parseSkillMd } from './loader';

describe('parseSkillMd page asset references', () => {
  it('parses pageAssets and capabilities from skill frontmatter', () => {
    const parsed = parseSkillMd(`---
name: 多平台内容发布
description: 用同一套能力发布到不同平台
pageAssets:
  - social.douyin.creator
  - social.kuaishou.creator
capabilities:
  - social.content.publish.video
---

# 发布
`);
    expect(parsed.frontmatter.pageAssets).toEqual([
      'social.douyin.creator',
      'social.kuaishou.creator',
    ]);
    expect(parsed.frontmatter.capabilities).toEqual(['social.content.publish.video']);
    expect(parsed.body).toContain('# 发布');
  });
});

describe('parseSkillMd 引号标量', () => {
  it('剥掉成对双引号并还原转义（含 : 或 # 的值必须引号包裹才是合法 YAML）', () => {
    const parsed = parseSkillMd(`---
name: "带冒号的: 描述"
description: "标题 #1：要点"
triggers: ["a: 1", "b#2"]
---

# 正文
`);
    expect(parsed.frontmatter.name).toBe('带冒号的: 描述');
    expect(parsed.frontmatter.description).toBe('标题 #1：要点');
    expect(parsed.frontmatter.triggers).toEqual(['a: 1', 'b#2']);
  });

  it('孤立引号不当成对引号误删', () => {
    const parsed = parseSkillMd(`---
name: 他说"你好
---

正文
`);
    expect(parsed.frontmatter.name).toBe('他说"你好');
  });
});
