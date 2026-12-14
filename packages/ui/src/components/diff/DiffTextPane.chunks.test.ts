// @vitest-environment jsdom
/**
 * diffChunkLines 单测（纯函数）+ DiffTextPane 的逐块接受冒烟（jsdom）
 *
 * 覆盖三件事：
 *   1. 字符 offset → 1-based 行号换算（后端 /diff/merge 的 hunks 坐标口径）；
 *   2. 纯删除块（B 侧空区间）按上下文补行号，保证能命中后端带上下文的 hunk；
 *   3. 勾选/忽略过滤 + 合并预览（content 必须与 hunks 语义一致）。
 *
 * 末尾另有一组 jsdom 挂载冒烟：验证 DiffTextPane 的「忽略 / 勾选 → accept emit」
 * 真的按选中块发 hunks、content 真的是部分合并结果（不是 B 全文）。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { createPinia } from 'pinia';
import {
  chunkToHunk,
  clampOffset,
  mergePreview,
  offsetToLine,
  rangeToLines,
  selectedChunkIndexes,
  unignoredChunkIndexes,
  type ChunkCoords,
  type ChunkFlag,
} from './diffChunkLines';
import DiffTextPane from './DiffTextPane.vue';

const TEXT = 'alpha\nbeta\ngamma\n';

/** 常用数据：A/B 只差第 2 行（与 DiffTextPane.mount.test.ts 同款） */
const A = 'alpha\nbeta\ngamma\n';
const B = 'alpha\nBETA inserted\ngamma\n';
const CHUNK: ChunkCoords = { fromA: 6, toA: 10, fromB: 6, toB: 19 };

function flags(...value: Array<Partial<ChunkFlag>>): ChunkFlag[] {
  return value.map((v) => ({ selected: false, ignored: false, ...v }));
}

describe('offsetToLine：字符 offset → 1-based 行号', () => {
  it('文件开头是第 1 行，换行符属于它所在行的末尾', () => {
    expect(offsetToLine(TEXT, 0)).toBe(1);
    expect(offsetToLine(TEXT, 5)).toBe(1); // '\n'（alpha 之后）仍算第 1 行
    expect(offsetToLine(TEXT, 6)).toBe(2); // 'beta' 第一个字符
    expect(offsetToLine(TEXT, 10)).toBe(2); // 第 2 行末尾的 '\n'
    expect(offsetToLine(TEXT, 11)).toBe(3);
  });

  it('末尾换行之后的 offset 算最后一行（CM 文档末尾空行），越界 clamp，负数当 0', () => {
    expect(TEXT.length).toBe(17);
    expect(offsetToLine(TEXT, TEXT.length)).toBe(4);
    expect(offsetToLine(TEXT, 9999)).toBe(4);
    expect(offsetToLine(TEXT, -5)).toBe(1);
    expect(offsetToLine('', 0)).toBe(1);
  });

  it('CRLF 的 \\r 不影响行号（后端 splitLines 先归一化 CRLF）', () => {
    const crlf = 'a\r\nb\r\nc';
    expect(offsetToLine(crlf, 0)).toBe(1);
    expect(offsetToLine(crlf, 3)).toBe(2);
    expect(offsetToLine(crlf, 6)).toBe(3);
  });

  it('clampOffset 把 offset 夹到 [0, len]', () => {
    expect(clampOffset('abc', -1)).toBe(0);
    expect(clampOffset('abc', 99)).toBe(3);
    expect(clampOffset('abc', 1.9)).toBe(1);
    expect(clampOffset('abc', Number.NaN)).toBe(0);
  });
});

describe('rangeToLines / chunkToHunk：块坐标 → 后端 hunks', () => {
  it('非空区间就是改动所在行，不做扩张（选中块坐标要对得上用户看到的块）', () => {
    expect(rangeToLines(B, 6, 19)).toEqual({ start: 2, end: 2 });
    expect(chunkToHunk(B, CHUNK)).toEqual({ newStart: 2, newEnd: 2 });
  });

  it('跨多行的改动给出 1-based 闭区间', () => {
    const b = 'l1\nl2\nNEW-A\nNEW-B\nl5\n';
    // 从 'NEW-A' 开头到 'NEW-B' 末尾：第 3 行到第 4 行
    expect(rangeToLines(b, 6, 16)).toEqual({ start: 3, end: 4 });
  });

  it('纯插入（A 侧空区间、B 侧有内容）按 B 侧行号算', () => {
    const b = 'a\nx\nb\n';
    expect(chunkToHunk(b, { fromA: 2, toA: 2, fromB: 2, toB: 4 })).toEqual({ newStart: 2, newEnd: 3 });
  });

  it('★ 纯删除（B 侧空区间）按 3 行上下文补区间，才能命中后端带上下文的 hunk', () => {
    // A 末尾删掉 'c'：B 侧块是空区间，位置在 B 的末尾空行（第 3 行）
    const b = 'a\nb\n';
    const hunk = chunkToHunk(b, { fromA: 4, toA: 6, fromB: 4, toB: 4 });
    expect(hunk).toEqual({ newStart: 1, newEnd: 3 });
    // 后端对这次删除给出的 hunk 新文件行区间是 1..2（带上下文），必须有交集
    expect(hunk.newStart <= 2 && hunk.newEnd >= 1).toBe(true);
  });

  it('上下文补行号时 clamp 到文档首尾，不会越界', () => {
    const b = 'only\n';
    expect(chunkToHunk(b, { fromA: 2, toA: 4, fromB: 0, toB: 0 })).toEqual({ newStart: 1, newEnd: 2 });
  });
});

describe('勾选 / 忽略过滤', () => {
  it('只取「勾选且未忽略」的块，按原顺序', () => {
    const f = flags(
      { selected: true },
      { selected: true, ignored: true }, // 互斥：忽略优先
      { selected: false },
      { selected: true },
    );
    expect(selectedChunkIndexes(f)).toEqual([0, 3]);
  });

  it('「全部接受」跳过已忽略的块', () => {
    const f = flags({ ignored: true }, {}, { ignored: true }, {});
    expect(unignoredChunkIndexes(f)).toEqual([1, 3]);
  });

  it('全空 / 全忽略时返回空数组（调用方据此给出可见提示，不静默）', () => {
    expect(selectedChunkIndexes([])).toEqual([]);
    expect(unignoredChunkIndexes(flags({ ignored: true }, { ignored: true }))).toEqual([]);
  });
});

describe('mergePreview：以 A 为底，只替换选中块', () => {
  it('全部选中 = B 全文', () => {
    expect(mergePreview(A, B, [CHUNK], [0])).toBe(B);
  });

  it('未选中 = A 全文（部分接受时未选中的改动必须保持 A）', () => {
    expect(mergePreview(A, B, [CHUNK], [])).toBe(A);
  });

  it('多块时只替换选中的块，块间未变区域取 A', () => {
    const a = 'l1\nl2\nl3\nl4\nl5\nl6\nl7\n';
    const b = 'l1\nl2\nCHANGED-3\nl4\nl5\nCHANGED-6\nl7\n';
    // 两块：3 行与 6 行（字符 offset 按 '\n' 数出来）
    const chunks: ChunkCoords[] = [
      { fromA: 6, toA: 8, fromB: 6, toB: 15 },
      { fromA: 15, toA: 17, fromB: 22, toB: 31 },
    ];
    expect(mergePreview(a, b, chunks, [1])).toBe('l1\nl2\nl3\nl4\nl5\nCHANGED-6\nl7\n');
    expect(mergePreview(a, b, chunks, [0, 1])).toBe(b);
  });

  it('B 侧空文本也能正确重建（整文件删除 → 全部选中为空串）', () => {
    expect(mergePreview('x\ny\n', '', [{ fromA: 0, toA: 4, fromB: 0, toB: 0 }], [0])).toBe('');
  });
});

// ===== jsdom 挂载冒烟：逐块接受 / 忽略真的改变了 emit 出去的东西 =====

interface PaneExposed {
  chunks: Array<{ fromA: number; toA: number; fromB: number; toB: number }>;
  flags: ChunkFlag[];
  toggleIgnore: (i: number) => void;
  toggleSelect: (i: number) => void;
  acceptSelected: () => void;
  acceptAll: () => void;
  acceptChunk: (i: number) => void;
}

let app: App | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  host?.remove();
  host = null;
});

async function mountPane(aText: string, bText: string): Promise<{
  pane: PaneExposed;
  accepted: Array<{ content: string; hunks: Array<{ newStart: number; newEnd: number }> }>;
}> {
  host = document.createElement('div');
  document.body.appendChild(host);
  const paneRef = ref<PaneExposed | null>(null);
  const accepted: Array<{ content: string; hunks: Array<{ newStart: number; newEnd: number }> }> = [];
  app = createApp({
    render: () => h(DiffTextPane, {
      ref: paneRef,
      aText,
      bText,
      readOnly: true,
      onAccept: (content: string, hunks: Array<{ newStart: number; newEnd: number }>) => {
        accepted.push({ content, hunks });
      },
    }),
  });
  app.use(createPinia());
  app.mount(host);
  await nextTick();
  await nextTick();
  if (!paneRef.value) throw new Error('DiffTextPane 未挂载');
  return { pane: paneRef.value, accepted };
}

describe('DiffTextPane：逐块接受 / 忽略的 emit 契约', () => {
  const A_LINES = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10'];
  const B_LINES = [...A_LINES];
  B_LINES[1] = 'CHANGED-2';
  B_LINES[7] = 'CHANGED-8';
  const A_TEXT = `${A_LINES.join('\n')}\n`;
  const B_TEXT = `${B_LINES.join('\n')}\n`;

  it('★ 被忽略的块不参与「全部接受」：只发另一块，content 保留被忽略块的 A 原文', async () => {
    const { pane, accepted } = await mountPane(A_TEXT, B_TEXT);
    expect(pane.chunks.length, '应有 2 处差异').toBe(2);

    pane.toggleIgnore(0);
    expect(pane.flags[0].ignored).toBe(true);
    pane.acceptAll();
    await nextTick();

    expect(accepted.length).toBe(1);
    expect(accepted[0].hunks.length, '忽略后只应发第 2 块').toBe(1);
    expect(accepted[0].hunks[0].newStart).toBe(8);
    expect(accepted[0].content).toContain('l2');       // 第 1 块保持 A 侧
    expect(accepted[0].content).not.toContain('CHANGED-2');
    expect(accepted[0].content).toContain('CHANGED-8');
  });

  it('★ 勾选若干块后「接受选中」只发这些块；content 是部分合并预览', async () => {
    const { pane, accepted } = await mountPane(A_TEXT, B_TEXT);
    pane.toggleSelect(1);
    expect(pane.flags[0].selected).toBe(false);
    expect(pane.flags[1].selected).toBe(true);

    pane.acceptSelected();
    await nextTick();
    expect(accepted.length).toBe(1);
    expect(accepted[0].hunks).toHaveLength(1);
    expect(accepted[0].hunks[0].newStart).toBe(8);
    expect(accepted[0].content).toBe(
      `${['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'CHANGED-8', 'l9', 'l10'].join('\n')}\n`,
    );
  });

  it('「接受这块」只发这一块；已忽略的块不接受并给可见提示', async () => {
    const { pane, accepted } = await mountPane(A_TEXT, B_TEXT);
    pane.acceptChunk(0);
    await nextTick();
    expect(accepted.length).toBe(1);
    expect(accepted[0].hunks[0].newStart).toBe(2);

    pane.toggleIgnore(0);
    pane.acceptChunk(0);
    await nextTick();
    expect(accepted.length, '已忽略的块不应再 emit accept').toBe(1);
  });

  it('勾选与忽略互斥：勾选已忽略的块会先取消忽略', async () => {
    const { pane } = await mountPane(A_TEXT, B_TEXT);
    pane.toggleIgnore(1);
    expect(pane.flags[1]).toEqual({ selected: false, ignored: true });
    pane.toggleSelect(1);
    expect(pane.flags[1]).toEqual({ selected: true, ignored: false });
  });
});

describe('DiffTextPane：空差异空态与快捷键可见性', () => {
  it('★ 两侧一致时给出明确空态（不静默留一片空白）', async () => {
    await mountPane('same\ntext\n', 'same\ntext\n');
    const banner = document.querySelector<HTMLElement>('.dtp-same');
    expect(banner, '缺少「两侧内容一致」空态').toBeTruthy();
    expect(banner?.textContent ?? '').toContain('两侧内容一致');
  });

  it('F4 / F7 在工具栏有可见徽标（不只藏在 title 里，鼠标用户也能发现快捷键）', async () => {
    await mountPane('a\n', 'b\n');
    const keys = Array.from(document.querySelectorAll('.dtp-kbd'))
      .map((el) => el.textContent?.trim());
    expect(keys).toEqual(['F7', 'F4']);
  });
});
