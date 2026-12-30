/**
 * 笔记块切分（问题账本 #29「渲染即编辑」）。
 *
 * ` ```mind ` 围栏只是**存储格式**，永远不直接暴露给用户编辑：
 * 编辑态把文档切成「文本段 + 导图段」，文本段交给所见即所得编辑器，
 * 导图段交给常驻可编辑画布；两者写回时再序列化回同一份 markdown。
 * 纯函数、零依赖，供 BlockNoteEditor 与单测共用。
 */
export type NoteBlock = {
  id: string;
  type: 'text' | 'mind';
  md: string;
};

const MIND_FENCE_RE = /```mind[ \t]*\r?\n([\s\S]*?)```/g;

/** 按 ```mind 围栏把文档切成有序块；空文档保留一个文本块供直接输入。 */
export function splitNoteBlocks(content: string): NoteBlock[] {
  const src = String(content || '');
  const blocks: NoteBlock[] = [];
  let last = 0;
  let seq = 0;
  let m: RegExpExecArray | null;
  MIND_FENCE_RE.lastIndex = 0;
  while ((m = MIND_FENCE_RE.exec(src)) !== null) {
    const gap = src.slice(last, m.index);
    if (gap.trim()) blocks.push({ id: `t${seq++}`, type: 'text', md: gap });
    blocks.push({ id: `m${seq++}`, type: 'mind', md: m[1].replace(/\r\n/g, '\n').replace(/\n+$/, '') });
    last = MIND_FENCE_RE.lastIndex;
  }
  const tail = src.slice(last);
  // 永远保留至少一个文本段：即便整篇只有导图，用户也能在导图旁直接写普通文字，
  // 思维导图和普通编辑器共用同一画布（不是割裂的两个块/两套工具条）。
  if (tail.trim() || !blocks.length || !blocks.some((b) => b.type === 'text')) {
    blocks.push({ id: `t${seq++}`, type: 'text', md: tail.trim() ? tail : '' });
  }
  return blocks;
}

/** 把块序列化回 markdown（```mind 围栏仅存在于存储层）。 */
export function joinNoteBlocks(blocks: NoteBlock[]): string {
  return blocks
    .map((b) => (b.type === 'mind'
      ? `\n\`\`\`mind\n${b.md.replace(/\r\n/g, '\n').replace(/\n+$/, '')}\n\`\`\`\n`
      : b.md))
    .join('');
}

/** 更新指定 id 的块内容，返回新数组；不存在时原样返回。 */
export function updateNoteBlock(blocks: NoteBlock[], id: string, md: string): NoteBlock[] {
  if (!blocks.some((b) => b.id === id)) return blocks;
  return blocks.map((b) => (b.id === id ? { ...b, md } : b));
}

/** 删除指定 id 的导图块；若删完没有任何块，补一个空文本块。 */
export function removeNoteBlock(blocks: NoteBlock[], id: string): NoteBlock[] {
  const next = blocks.filter((b) => b.id !== id);
  return next.length ? next : [{ id: 't0', type: 'text', md: '' }];
}
