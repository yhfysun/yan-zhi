import { describe, expect, it } from 'vitest';
import { outlineToTree, treeToOutline } from './outline-mind';

describe('outlineToTree', () => {
  it('标题层级：# 根 ## 子 - 孙（库解析器在浏览器坏掉的那条真实路径）', () => {
    const t = outlineToTree('# 甲\n\n## 乙\n- 丙\n');
    expect(t?.data.text).toBe('甲');
    expect(t?.children[0]?.data.text).toBe('乙');
    expect(t?.children[0]?.children[0]?.data.text).toBe('丙');
  });

  it('纯缩进大纲（Cherry 式，tab=2空格）', () => {
    const t = outlineToTree('中心主题\n\t分支A\n\t  叶子\n\t分支B\n');
    expect(t?.data.text).toBe('中心主题');
    expect(t?.children.map((c) => c.data.text)).toEqual(['分支A', '分支B']);
    expect(t?.children[0].children[0].data.text).toBe('叶子');
  });

  it('纯列表文档', () => {
    const t = outlineToTree('- 根\n  - 子1\n  - 子2\n    - 孙\n');
    expect(t?.data.text).toBe('根');
    expect(t?.children[1].children[0].data.text).toBe('孙');
  });

  it('单根模型：更浅的兄弟根被忽略', () => {
    const t = outlineToTree('# 甲\n# 乙\n');
    expect(t?.data.text).toBe('甲');
    expect(t?.children).toHaveLength(0);
  });

  it('空/无效输入返回 null', () => {
    expect(outlineToTree('')).toBeNull();
    expect(outlineToTree('   \n\n')).toBeNull();
  });
});

describe('treeToOutline 往返稳定', () => {
  it('outline → tree → outline → tree 幂等', () => {
    const src = '# 甲\n\n## 乙\n- 丙\n';
    const once = treeToOutline(outlineToTree(src));
    const twice = treeToOutline(outlineToTree(once!));
    expect(twice).toBe(once);
    expect(once).toBe('- 甲\n  - 乙\n    - 丙\n');
  });
});
