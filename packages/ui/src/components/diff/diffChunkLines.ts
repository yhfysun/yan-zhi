// diffChunkLines.ts — 差异块坐标换算 / 勾选过滤 / 合并预览（纯函数，单独成文件是为了能写单测）
//
// ★ 为什么要这一层：@codemirror/merge 的 Chunk 用**字符 offset**（fromA/toA/fromB/toB），
//   而后端 POST /diff/merge 的 hunks 要的是 **incoming（B）侧 1-based 行号闭区间**
//   （见 apps/server/src/services/hunk-apply.ts 的 HunkRange）。换算口径必须与
//   CodeMirror 的 `doc.lineAt(pos).number` 完全一致，否则写回会错行：
//     · 行号 1-based；
//     · offset 指向换行符时算**这一行的末尾**（即换行符属于它前面那行）；
//     · offset 越过文档长度时 clamp 到最后一行（CM 文档末尾的"空行"也算一行）。
//
// ★ 为什么「空区间（纯删除）」要按上下文补行号：纯删除在 B 侧没有任何字符，
//   CM 给的 fromB==toB 是"删除点之后"的位置，换算出的行号会落在下一行；而后端
//   hunk 的新文件行区间是带 3 行上下文算的，二者可能不相交 → 后端 400。
//   后端 applyHunkSelection 的匹配规则是「有交集即整块命中」，而间距 ≤ 2×context 的改动
//   后端本来就并成同一个 hunk，所以按同样 3 行上下文补区间不会误选相邻的未选中块。
//   非空区间保持"就是改动行本身"，不做扩张（选中块坐标要对得上用户看到的块）。

/** 后端 POST /diff/merge 的 hunk 坐标：新文件（incoming）1-based 行号闭区间 */
export interface HunkLineRange {
  newStart: number;
  newEnd: number;
}

/** Chunk 的最小子集（@codemirror/merge 的 Chunk 结构上兼容，便于纯函数复用） */
export interface ChunkCoords {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

/** 单个差异块的界面状态：勾选（批量接受）与忽略（灰化且不参与接受）互斥 */
export interface ChunkFlag {
  selected: boolean;
  ignored: boolean;
}

/** 后端 hunk 分组用的上下文行数（hunk-apply.ts 的 analyze(…, context = 3)） */
export const HUNK_CONTEXT = 3;

/** offset clamp 到 [0, text.length]（负值/NaN 都当 0） */
export function clampOffset(text: string, offset: number): number {
  const s = text ?? '';
  const n = Number.isFinite(offset) ? Math.trunc(offset) : 0;
  return Math.max(0, Math.min(n, s.length));
}

/**
 * 字符 offset → 1-based 行号（与 CodeMirror `doc.lineAt(pos).number` 同口径）。
 * 这里按 `\n` 计数：CRLF 的 `\r` 不影响行号（后端 splitLines 也先归一化 CRLF）。
 */
export function offsetToLine(text: string, offset: number): number {
  const s = text ?? '';
  const pos = clampOffset(s, offset);
  let line = 1;
  for (let i = 0; i < pos; i += 1) {
    if (s.charCodeAt(i) === 10 /* \n */) line += 1;
  }
  return line;
}

/** 字符区间 [from, to] → 1-based 行号闭区间（to 越界 clamp；空区间退化成单行） */
export function rangeToLines(
  text: string,
  from: number,
  to: number,
): { start: number; end: number } {
  const s = text ?? '';
  const f = clampOffset(s, from);
  const t = Math.max(f, clampOffset(s, to));
  const start = offsetToLine(s, f);
  const end = offsetToLine(s, t);
  return { start, end: Math.max(start, end) };
}

/**
 * 选中差异块 → 后端 hunks 行号区间。
 *
 * · 非空区间（有 B 侧内容）：直接取改动行，`newStart..newEnd` 就是用户看到的那几行；
 * · 空区间（纯删除）：按 HUNK_CONTEXT 向两侧补上下文（理由见文件头注释）。
 */
export function chunkToHunk(
  bText: string,
  chunk: ChunkCoords,
  context: number = HUNK_CONTEXT,
): HunkLineRange {
  const s = bText ?? '';
  const { start, end } = rangeToLines(s, chunk.fromB, chunk.toB);
  if (chunk.fromB !== chunk.toB) return { newStart: start, newEnd: end };
  const lastLine = offsetToLine(s, s.length);
  return {
    newStart: Math.max(1, start - context),
    newEnd: Math.min(lastLine, end + context),
  };
}

/**
 * 要接受的下标：勾选且未忽略（按块顺序返回，天然去重/不越界）。
 * 忽略与勾选在 UI 上互斥，这里再兜一次底，避免"勾了但被忽略"的块被写回。
 */
export function selectedChunkIndexes(flags: readonly ChunkFlag[]): number[] {
  const out: number[] = [];
  flags.forEach((f, i) => {
    if (f && f.selected && !f.ignored) out.push(i);
  });
  return out;
}

/** 「全部接受」的下标：所有未忽略的块（忽略块不参与，与 IDEA 的 x 语义一致） */
export function unignoredChunkIndexes(flags: readonly ChunkFlag[]): number[] {
  const out: number[] = [];
  flags.forEach((f, i) => {
    if (f && !f.ignored) out.push(i);
  });
  return out;
}

/**
 * 合并预览：以 A 为底，**只把选中块**换成 B 侧内容，其余（含未选中的改动块）保持 A 原文。
 *
 * 这是 `accept` 事件里的 content —— 后端 hunks 匹配失败（400）时 DiffHub 会退回
 * POST /diff/write 用这份文本落盘，所以它必须与 hunks 语义严格一致（部分接受就是部分结果）。
 * chunk 在 A 侧的区间互不相交且按顺序排列，顺序拼接即可无损重建。
 */
export function mergePreview(
  aText: string,
  bText: string,
  chunks: readonly ChunkCoords[],
  accepted: readonly number[],
): string {
  const a = aText ?? '';
  const b = bText ?? '';
  const pick = new Set(accepted);
  let out = '';
  let cursor = 0;
  chunks.forEach((c, i) => {
    const aFrom = clampOffset(a, c.fromA);
    const aTo = Math.max(aFrom, clampOffset(a, c.toA));
    // 防御脏数据：cursor 不应越过 aFrom（区间重叠时按已有输出为准）
    if (aFrom > cursor) {
      out += a.slice(cursor, aFrom);
      cursor = aFrom;
    }
    if (pick.has(i)) {
      const bFrom = clampOffset(b, c.fromB);
      const bTo = Math.max(bFrom, clampOffset(b, c.toB));
      out += b.slice(bFrom, bTo);
    } else {
      out += a.slice(cursor, aTo);
    }
    cursor = Math.max(cursor, aTo);
  });
  out += a.slice(cursor);
  return out;
}
