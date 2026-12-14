// diff-compare.ts — 对比中心的计算核心（文本对 / 目录递归对 / hunk 合并）
//
// ★ 设计取舍（2026-12-14）：
//   1. **渲染不在服务端**：前端已有 `@codemirror/merge`（MergeView / getChunks / goToNextChunk），
//      服务端只负责"取到两侧内容 + 目录条目 + 写回"。再在服务端产一份 unified diff 文本
//      就会变成两套渲染口径（DiffBody 吃 unified，MergeView 吃原文），必然漂移。
//   2. **行级 LCS 只有一份实现**：hunk 级接受/合并走 `hunk-apply.ts`（computeHunks /
//      applyHunkSelection），这里只做"忽略规则归一化后的相等判定"，不另写 LCS。
//   3. **忽略规则只影响"算不算差异"**：归一化文本只用于比较，展示仍然是原始字节解码出来的
//      真实文本 —— 否则用户会看到"被偷偷改过的内容"（WinMerge 同款心智：忽略但标注）。
//   4. **目录遍历口径单点**：走 `workspace-tree.ts` 的 walkFiles（与资源管理器同一份忽略表）。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { decodeTextBytes, encodingLabel, looksBinaryBytes, resolveEncodingName, type TextEncoding } from '@yan-zhi/shared';
import { walkFiles, type WalkedFile, type WalkOptions } from './workspace-tree.js';
import { applyHunkSelection, computeHunks, diffStatLines, type HunkRange } from './hunk-apply.js';

/** 单文件读取上限：超过它不读正文，只给元信息（对照 WinMerge 对超大文件的降级） */
export const MAX_TEXT_BYTES = 8 * 1024 * 1024;
/** 目录对照时参与内容哈希的单文件上限 */
export const MAX_HASH_BYTES = 4 * 1024 * 1024;

export interface CompareOptions {
  /** 行内连续空白折叠成单个空格再比较（WinMerge 的"忽略空白"） */
  ignoreWhitespace?: boolean;
  /** 忽略 CRLF / LF 差异 */
  ignoreEol?: boolean;
  /** 忽略大小写 */
  ignoreCase?: boolean;
  /** 目录对照：附加忽略 glob（`*.log` / `dist/*` / 精确名） */
  ignorePatterns?: string[];
  /** 目录对照：条目上限 */
  maxEntries?: number;
  /** 目录对照：是否保留 unchanged 条目（默认保留，由前端过滤） */
  includeUnchanged?: boolean;
}

export type DiffStatus = 'added' | 'removed' | 'modified' | 'unchanged';

export interface FileMeta {
  path: string;
  exists: boolean;
  size: number;
  mtimeMs: number;
  encoding?: TextEncoding;
  encodingLabel?: string;
  binary: boolean;
}

export interface TextSide extends FileMeta {
  text: string;
}

export interface CompareFilesResult {
  binary: boolean;
  /** 大文件（> MAX_TEXT_BYTES）只给元信息，正文为空 */
  tooLarge: boolean;
  a: TextSide;
  b: TextSide;
  stat: { added: number; deleted: number; truncated: boolean };
}

export interface DirCompareEntry {
  rel: string;
  status: DiffStatus;
  aSize?: number;
  bSize?: number;
  aMtime?: number;
  bMtime?: number;
  /** 两侧大小相同但内容不同时才是 true；大小不同直接判 modified，不算哈希（省 IO） */
  hashCompared?: boolean;
  /** 超大/二进制文件只按 大小+mtime 判定，内容可能相同但报 modified */
  hashSkipped?: boolean;
}

export interface DirCompareResult {
  summary: { added: number; removed: number; modified: number; unchanged: number; total: number };
  entries: DirCompareEntry[];
  truncated: boolean;
  aRoot: string;
  bRoot: string;
}

/** 按选项归一化文本（只用于相等判定与集合运算，绝不用于展示/写回） */
export function normalizeForCompare(text: string, options: CompareOptions = {}): string {
  let out = options.ignoreEol ? text.replace(/\r\n?/g, '\n') : text;
  if (options.ignoreWhitespace) {
    out = out
      .split('\n')
      .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').replace(/[ \t]+$/g, ''))
      .join('\n');
  }
  if (options.ignoreCase) out = out.toLowerCase();
  return out;
}

function hashBytes(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** 读取单个文件为文本（编码识别走 shared 的唯一实现）；二进制/超大 → binary=true 且 text 为空 */
export function readTextSide(abs: string): TextSide {
  const st = fs.statSync(abs);
  const base: TextSide = {
    path: abs,
    exists: true,
    size: st.size,
    mtimeMs: st.mtimeMs,
    binary: false,
    text: '',
  };
  if (st.size > MAX_TEXT_BYTES) return { ...base, binary: true };
  const buf = fs.readFileSync(abs);
  if (looksBinaryBytes(new Uint8Array(buf))) return { ...base, binary: true };
  const decoded = decodeTextBytes(new Uint8Array(buf));
  return {
    ...base,
    text: decoded.text,
    encoding: decoded.encoding,
    encodingLabel: encodingLabel(decoded.encoding),
  };
}

/** 读取不存在/非文件的引用 → exists=false */
export function readTextSideLoose(abs: string): TextSide {
  if (!fs.existsSync(abs)) {
    return { path: abs, exists: false, size: 0, mtimeMs: 0, binary: false, text: '' };
  }
  const st = fs.statSync(abs);
  if (st.isDirectory()) {
    return { path: abs, exists: false, size: 0, mtimeMs: 0, binary: false, text: '' };
  }
  return readTextSide(abs);
}

/**
 * 文本文件对：两侧正文（用于前端 MergeView）+ 行级统计（用于列表里的 `+N −M`）。
 * 任一视为二进制/超大 → binary=true，不返回正文。
 */
export function compareFiles(absA: string, absB: string, options: CompareOptions = {}): CompareFilesResult {
  const a = readTextSideLoose(absA);
  const b = readTextSideLoose(absB);
  const binary = a.binary || b.binary;
  if (binary) {
    return {
      binary: true,
      tooLarge: a.size > MAX_TEXT_BYTES || b.size > MAX_TEXT_BYTES,
      a: { ...a, text: '' },
      b: { ...b, text: '' },
      stat: { added: 0, deleted: 0, truncated: true },
    };
  }
  let stat = { added: 0, deleted: 0, truncated: false };
  try {
    stat = diffStatLines(a.text, b.text);
  } catch {
    stat = { added: 0, deleted: 0, truncated: true };
  }
  return { binary: false, tooLarge: false, a, b, stat };
}

/** 目录递归对照（条目级；不返回正文，点开单条再走 compareFiles） */
export function compareDirs(absA: string, absB: string, options: CompareOptions = {}): DirCompareResult {
  const walkOpts: WalkOptions = {
    maxEntries: options.maxEntries,
    ignorePatterns: options.ignorePatterns,
  };
  const left = walkFiles(absA, walkOpts);
  const right = walkFiles(absB, walkOpts);
  const rels = new Set<string>([...left.files.keys(), ...right.files.keys()]);
  const entries: DirCompareEntry[] = [];

  const sameContent = (fa: WalkedFile, fb: WalkedFile, aAbs: string, bAbs: string): { same: boolean; compared: boolean; skipped: boolean } => {
    const hasOpts = options.ignoreWhitespace || options.ignoreEol || options.ignoreCase;
    // ★ 有忽略规则时**不能**先走"大小不等即不同"的快路径：忽略空白/换行/大小写恰恰会让
    //   字节数不同但语义相同的两份文件被判成 modified（2026-12-14 单测抓到）。
    //   所以只要开了忽略规则，就一律解码后比归一化文本。
    if (fa.size !== fb.size && !hasOpts) return { same: false, compared: false, skipped: false };
    // 超大文件：忽略规则下无法廉价归一化，按 mtime 近似（UI 上标记 hashSkipped）
    if (fa.size > MAX_HASH_BYTES || fb.size > MAX_HASH_BYTES) {
      if (hasOpts) return { same: false, compared: false, skipped: true };
      return { same: fa.mtimeMs === fb.mtimeMs, compared: false, skipped: true };
    }
    try {
      const bufA = fs.readFileSync(aAbs);
      const bufB = fs.readFileSync(bAbs);
      const binaryA = looksBinaryBytes(new Uint8Array(bufA));
      const binaryB = looksBinaryBytes(new Uint8Array(bufB));
      if (binaryA || binaryB) {
        return { same: hashBytes(bufA) === hashBytes(bufB), compared: true, skipped: false };
      }
      if (!hasOpts) {
        return { same: hashBytes(bufA) === hashBytes(bufB), compared: true, skipped: false };
      }
      const ta = normalizeForCompare(decodeTextBytes(new Uint8Array(bufA)).text, options);
      const tb = normalizeForCompare(decodeTextBytes(new Uint8Array(bufB)).text, options);
      return { same: ta === tb, compared: true, skipped: false };
    } catch {
      return { same: false, compared: false, skipped: true };
    }
  };

  for (const rel of rels) {
    const fa = left.files.get(rel);
    const fb = right.files.get(rel);
    if (fa && fb) {
      const cmp = sameContent(fa, fb, path.join(absA, rel), path.join(absB, rel));
      entries.push({
        rel,
        status: cmp.same ? 'unchanged' : 'modified',
        aSize: fa.size,
        bSize: fb.size,
        aMtime: fa.mtimeMs,
        bMtime: fb.mtimeMs,
        hashCompared: cmp.compared,
        hashSkipped: cmp.skipped || undefined,
      });
      continue;
    }
    if (fa) {
      entries.push({ rel, status: 'removed', aSize: fa.size, aMtime: fa.mtimeMs });
      continue;
    }
    entries.push({ rel, status: 'added', bSize: fb!.size, bMtime: fb!.mtimeMs });
  }

  entries.sort((x, y) => (x.rel < y.rel ? -1 : x.rel > y.rel ? 1 : 0));
  const summary = {
    added: entries.filter((e) => e.status === 'added').length,
    removed: entries.filter((e) => e.status === 'removed').length,
    modified: entries.filter((e) => e.status === 'modified').length,
    unchanged: entries.filter((e) => e.status === 'unchanged').length,
    total: entries.length,
  };
  const truncated = left.truncated || right.truncated || entries.length >= (options.maxEntries ?? Infinity);
  const kept = options.includeUnchanged === false ? entries.filter((e) => e.status !== 'unchanged') : entries;
  return { summary, entries: kept, truncated: Boolean(truncated), aRoot: absA, bRoot: absB };
}

/**
 * 一个"被选择"的行区间。**两套坐标系任选其一，也可以都给**（2026-12-14）：
 *   · `{newStart,newEnd}`：B 侧（incoming/after）行号 —— 常规改动块，与 MergeView 的 chunk 一致；
 *   · `{oldStart,oldEnd}`：A 侧（base/before）行号 —— **纯删除块**在 B 侧根本没有对应字符，
 *     前端拿不到 B 侧区间，只能给老坐标（否则就要"猜行号"，猜错即 400）；
 *   · `useOldCoords: true`：两套坐标都传、但明确要求按老坐标匹配时用。
 */
export interface HunkSelection {
  newStart?: number;
  newEnd?: number;
  oldStart?: number;
  oldEnd?: number;
  useOldCoords?: boolean;
}

/** 归一化一个 1-based 闭区间；缺参/非数字/非正 → null（**不能**用 Number(undefined)=NaN 蒙混） */
function spanOf(startRaw: unknown, endRaw: unknown): { start: number; end: number } | null {
  const start = Math.floor(Number(startRaw));
  const end = Math.floor(Number(endRaw));
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < 1) return null;
  return start <= end ? { start, end } : { start: end, end: start };
}

/** 闭区间有交集即命中（整 hunk 生效，不支持半个 hunk —— 与 applyHunkSelection 同一语义） */
function spansIntersect(span: { start: number; end: number }, start: number, end: number): boolean {
  return span.start <= end && span.end >= start;
}

/**
 * 按 hunk 选择合并：base 为基底，incoming 为"待接受的改动"。
 *
 * 匹配规则（两套坐标都支持，2026-12-14）：
 *   1. 选择块的 **new 区间**与 hunk 的 new 区间比、**old 区间**与 hunk 的 old 区间比；
 *      有交集即命中 → 该 hunk **整体**生效（既有语义不变："整 hunk 生效，不支持半个 hunk"）。
 *   2. 全部只给 new 坐标且一个都没命中时，再用这些数字当**老坐标**重试一次 ——
 *      兼容旧前端把"猜出来的老行号"塞进 newStart/newEnd 的调用（此前必然 400）。
 *      这一步只会把原本的 400 变成成功，不会改变任何原本已成功的响应。
 *
 * 返回 null = 选择与差异不匹配（调用方报 400，不能静默写空）。
 */
export function mergeByHunks(base: string, incoming: string, hunks: HunkSelection[]): string | null {
  if (!Array.isArray(hunks) || hunks.length === 0) return null;

  const byNew: Array<{ start: number; end: number }> = [];
  const byOld: Array<{ start: number; end: number }> = [];
  for (const h of hunks) {
    const n = spanOf(h?.newStart, h?.newEnd);
    const o = spanOf(h?.oldStart, h?.oldEnd);
    if (h?.useOldCoords) {
      if (o) byOld.push(o);
      continue; // 明确要求老坐标：不再拿 new 区间去撞
    }
    if (n) byNew.push(n);
    if (o) byOld.push(o);
  }
  if (!byNew.length && !byOld.length) return null;

  // 纯 new 坐标（历史调用形态）→ 原样交给 applyHunkSelection，行为逐字节不变。
  if (!byOld.length) {
    const ranges: HunkRange[] = byNew.map((r) => ({ newStart: r.start, newEnd: r.end, oldStart: 1, oldEnd: 1, changes: 1 }));
    const direct = applyHunkSelection(base, incoming, ranges);
    if (direct != null) return direct;
    // 兼容兜底：把同一批数字当老坐标再试一次（纯删除块的旧式调用，见上面规则 2）。
    const actual = computeHunks(base, incoming);
    if (!actual.length) return null;
    const legacy = actual.filter((h) => byNew.some((r) => spansIntersect(r, h.oldStart, h.oldEnd)));
    return legacy.length ? applyHunkSelection(base, incoming, legacy) : null;
  }

  // 带老坐标：先算出真实 hunk，按两套坐标命中，再把命中的 hunk（用其 new 坐标）交给
  // applyHunkSelection —— 应用侧仍然只认 new 坐标，两套坐标系不产生第二份落盘逻辑。
  const actual = computeHunks(base, incoming);
  if (!actual.length) return null;
  const picked = actual.filter(
    (h) =>
      byNew.some((r) => spansIntersect(r, h.newStart, h.newEnd)) ||
      byOld.some((r) => spansIntersect(r, h.oldStart, h.oldEnd)),
  );
  return picked.length ? applyHunkSelection(base, incoming, picked) : null;
}

/** hunk 列表（前端需要与本地 diff 交叉校验时用；也供 diff_paths 工具做摘要） */
export function listHunks(a: string, b: string, context = 3): HunkRange[] {
  return computeHunks(a, b, context);
}

/** 写入文本（编码保真：交给 text-file-write 的唯一出口；这里只做"另存为"的目标校验） */
export function resolveWriteTarget(input: { path?: string; saveAs?: string }): { target: string; overwrite: boolean } | { error: string } {
  if (input.saveAs && input.saveAs.trim()) {
    const target = path.resolve(input.saveAs.trim());
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) return { error: '另存为目标是目录' };
    return { target, overwrite: false };
  }
  if (!input.path || !input.path.trim()) return { error: '缺少写入目标（path 或 saveAs）' };
  return { target: path.resolve(input.path.trim()), overwrite: true };
}

/** 目标文件的当前内容（覆盖写回前的基线校验；不存在返回 null） */
export function readBaseline(abs: string): string | null {
  if (!fs.existsSync(abs)) return null;
  try {
    const st = fs.statSync(abs);
    if (st.isDirectory()) return null;
    if (st.size > MAX_TEXT_BYTES) return null;
    const buf = fs.readFileSync(abs);
    if (looksBinaryBytes(new Uint8Array(buf))) return null;
    return decodeTextBytes(new Uint8Array(buf)).text;
  } catch {
    return null;
  }
}

export { resolveEncodingName };
