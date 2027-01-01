/**
 * 笔记块切分（问题账本 #29「渲染即编辑」）。
 *
 * ` ```mind ` / ` ```chart ` 围栏只是**存储格式**，永远不直接暴露给用户编辑：
 * - 文本段：RichNoteEditor（Vditor IR 所见即所得），无源码标记、无重复工具栏；
 * - 导图段：常驻可编辑的 MindEditor 画布，直接在渲染样式上改节点，写回围栏；
 * - 表格/图表段：NoteChartBlock 常驻可编辑表格 + 统计图表，写回围栏。
 * 两者写回时再序列化回同一份 markdown。纯函数、零依赖，供 BlockNoteEditor 与单测共用。
 */
export type NoteBlock = {
  id: string;
  type: 'text' | 'mind' | 'chart';
  md: string;
};

type FenceKind = 'mind' | 'chart';
const FENCE_RE = /```(mind|chart)[ \t]*\r?\n([\s\S]*?)```/g;

/** 按 ```mind / ```chart 围栏把文档切成有序块；空文档保留一个文本块供直接输入。 */
export function splitNoteBlocks(content: string): NoteBlock[] {
  const src = String(content || '');
  const blocks: NoteBlock[] = [];
  let last = 0;
  let seq = 0;
  let m: RegExpExecArray | null;
  FENCE_RE.lastIndex = 0;
  while ((m = FENCE_RE.exec(src)) !== null) {
    const kind = m[1] as FenceKind;
    const gap = src.slice(last, m.index);
    if (gap.trim()) blocks.push({ id: `t${seq++}`, type: 'text', md: gap });
    blocks.push({ id: `${kind[0]}${seq++}`, type: kind, md: m[2].replace(/\r\n/g, '\n').replace(/\n+$/, '') });
    last = FENCE_RE.lastIndex;
  }
  const tail = src.slice(last);
  // 永远保留至少一个文本段：即便整篇只有导图/图表，用户也能在旁边直接写普通文字，
  // 思维导图和普通编辑器共用同一画布（不是割裂的两个块/两套工具条）。
  if (tail.trim() || !blocks.length || !blocks.some((b) => b.type === 'text')) {
    blocks.push({ id: `t${seq++}`, type: 'text', md: tail.trim() ? tail : '' });
  } else if (blocks[blocks.length - 1].type !== 'text') {
    // 导图/图表末尾之后的空白尾段也必须留空文本段：点插入后能直接在画布下方继续打字，
    // 不会出现「画布占满可视区、普通文本无处输入」。
    blocks.push({ id: `t${seq++}`, type: 'text', md: '' });
  }
  return blocks;
}

/** 把块序列化回 markdown（```mind / ```chart 围栏仅存在于存储层）。 */
export function joinNoteBlocks(blocks: NoteBlock[]): string {
  return blocks
    .map((b) => (b.type === 'mind' || b.type === 'chart'
      ? `\n\`\`\`${b.type}\n${b.md.replace(/\r\n/g, '\n').replace(/\n+$/, '')}\n\`\`\`\n`
      : b.md))
    .join('');
}

/** 更新指定 id 的块内容，返回新数组；不存在时原样返回。 */
export function updateNoteBlock(blocks: NoteBlock[], id: string, md: string): NoteBlock[] {
  if (!blocks.some((b) => b.id === id)) return blocks;
  return blocks.map((b) => (b.id === id ? { ...b, md } : b));
}

/** 删除指定 id 的导图/表格块；若删完没有任何块，补一个空文本块。 */
export function removeNoteBlock(blocks: NoteBlock[], id: string): NoteBlock[] {
  const next = blocks.filter((b) => b.id !== id);
  return next.length ? next : [{ id: 't0', type: 'text', md: '' }];
}
