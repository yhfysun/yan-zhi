import { describe, expect, it } from 'vitest';
import { joinNoteBlocks, removeNoteBlock, splitNoteBlocks, updateNoteBlock } from './mind-blocks';

describe('mind-blocks 渲染即编辑切分（#29）', () => {
  it('空文档保留一个可输入的文本块', () => {
    const blocks = splitNoteBlocks('');
    expect(blocks).toEqual([{ id: 't0', type: 'text', md: '' }]);
    expect(joinNoteBlocks(blocks)).toBe('');
  });

  it('纯文本不产生导图块，序列化保持原文', () => {
    const md = '# 标题\n- ⏱1:02 要点\n\n![图](/api/generated/images/a.png)\n';
    const blocks = splitNoteBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual(['text']);
    expect(joinNoteBlocks(blocks)).toBe(md);
  });

  it('```mind 围栏切成文本段 + 导图段，且存储序列化可逆', () => {
    const md = '前面文字\n\n```mind\n# 根\n- 甲\n```\n\n后面文字\n';
    const blocks = splitNoteBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual(['text', 'mind', 'text']);
    expect(blocks[1].md).toBe('# 根\n- 甲');
    expect(blocks[0].md).toContain('前面文字');
    expect(blocks[2].md).toContain('后面文字');
    expect(blocks[0].md).not.toContain('```mind');
    const round = joinNoteBlocks(blocks);
    expect(round).toContain('```mind\n# 根\n- 甲\n```');
    expect(round).toContain('前面文字');
    expect(round).toContain('后面文字');
  });

  it('多个导图块按顺序切分并可按 id 独立更新', () => {
    const md = '```mind\n# A\n```\n中间\n```mind\n# B\n```\n';
    const blocks = splitNoteBlocks(md);
    expect(blocks.filter((b) => b.type === 'mind').map((b) => b.md)).toEqual(['# A', '# B']);
    const updated = updateNoteBlock(blocks, blocks[2].id, '# B2\n- 子');
    expect(updated[2].md).toBe('# B2\n- 子');
    expect(updated[0].md).toBe('# A');
    expect(joinNoteBlocks(updated)).toContain('```mind\n# B2\n- 子\n```');
  });

  it('删除导图块后文本段仍在；删空补一个空文本块', () => {
    const blocks = splitNoteBlocks('```mind\n# A\n```\n');
    // 纯导图文档也保留一个可写文本段，导图与普通文字同画布
    expect(blocks.some((b) => b.type === 'text')).toBe(true);
    const afterDel = removeNoteBlock(blocks, blocks.find((b) => b.type === 'mind')!.id);
    expect(afterDel.length).toBe(1);
    expect(afterDel[0]).toMatchObject({ type: 'text', md: '' });
    const two = splitNoteBlocks('保留\n```mind\n# A\n```');
    expect(removeNoteBlock(two, two[1].id).map((b) => b.md)).toEqual(['保留\n', '']);
  });

  it('导图块之后始终保留可输入的空文本段，序列化不污染原文', () => {
    const md = '前面文字\n\n```mind\n# 根\n- 甲\n```\n';
    const blocks = splitNoteBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual(['text', 'mind', 'text']);
    expect(blocks[2].md).toBe('');
    const round = joinNoteBlocks(blocks);
    expect(round).toContain('前面文字');
    expect(round).toContain('```mind\n# 根\n- 甲\n```');
    expect(splitNoteBlocks(round).map((b) => b.type)).toEqual(['text', 'mind', 'text']);
  });

  it('```chart 围栏切成表格/图表块，与导图块共存且序列化可逆', () => {
    const md = '开头\n```mind\n# 根\n```\n```chart\n{"chart":"bar"}\n```\n结尾';
    const blocks = splitNoteBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual(['text', 'mind', 'chart', 'text']);
    expect(blocks[2].md).toBe('{"chart":"bar"}');
    expect(blocks[3].md).toBe('\n结尾');
    const round = joinNoteBlocks(blocks);
    expect(round).toContain('```chart\n{"chart":"bar"}\n```');
    expect(splitNoteBlocks(round).map((b) => b.type)).toEqual(['text', 'mind', 'chart', 'text']);
    expect(removeNoteBlock(blocks, blocks[2].id).some((b) => b.type === 'chart')).toBe(false);
  });
});
