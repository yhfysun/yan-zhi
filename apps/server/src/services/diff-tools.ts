// diff-tools.ts — 对比中心的智能体工具（diff_paths）
//
// ★ 为什么放在 apps/server 而不是 packages/core/src/tool/builtin：
//   本工具的计算全部建立在服务端已有实现上（diff-compare 的 compareDirs / readTextSideLoose /
//   listHunks、hunk-apply 的 diffStatLines、gitService、file_change 快照表）。core 是平台无关层，
//   不能反向 import server；而服务端已有的「server 模块注册进 core 全局 registry」范式（notes/news/
//   research 的 registerXxxTools，见 mcp/index.ts 的 ensureToolsInitialized）正好满足这个方向。
//   ★ 不走插件 ctx.registerTool：插件工具会被改写成 `plugin_<id>__<name>`（index.ts 的
//   syncPluginTools），与契约要求的工具名 `diff_paths` 不一致。
//
// ★ 为什么默认不返回文件正文（用户方案 5.6 红线）：
//   一次目录对比可能有上千个改动文件，正文灌进上下文等于把窗口打爆。本工具只做「侦察」：
//     dir  → 摘要 + 前 200 条（绝不读正文）
//     text → stat + 前 50 个 hunk + 前 20 条摘要
//   正文由用户在对比中心里看，或模型显式用 file_read 读单文件。所有结果 JSON ≤ 8KB（UTF-8 字节），
//   超出即裁剪并置 truncated —— 宁可少给也不能让一次工具调用吃掉整个上下文。
//
// ★ 只读：本文件不调用任何写盘 API。写回只能由用户在 UI 里显式触发（/api/diff/merge|write）。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveToolPath, type BuiltInTool, type ToolContext, type ToolRegistry } from '@yan-zhi/core';
import { getPlatformAdapter } from '@yan-zhi/core';
import { decodeTextBytes, looksBinaryBytes } from '@yan-zhi/shared';
import { db } from '../db.js';
import { gitService } from './git.js';
import { currentDeviceExecution } from './device-execution.js';
import {
  joinAnyPath,
  resolveAnyPath,
} from './path-any.js';
import {
  MAX_TEXT_BYTES,
  compareDirs,
  listHunks,
  normalizeForCompare,
  readTextSideLoose,
  type CompareOptions,
  type DirCompareEntry,
} from './diff-compare.js';
import { diffStatLines, type HunkRange } from './hunk-apply.js';
import { resolveInside, TREE_IGNORED } from './workspace-tree.js';

/** 工具结果的硬上限：JSON.stringify 后的 UTF-8 字节数 */
const MAX_RESULT_BYTES = 8 * 1024;
/** 目录模式首轮最多返回的条目数 */
const DIR_ENTRY_LIMIT = 200;
/** 文本模式最多返回的 hunk 数 */
const HUNK_LIMIT = 50;
/** 文本模式最多返回的摘要行数 */
const PREVIEW_LIMIT = 20;
/** 每条摘要的最大字符数 */
const PREVIEW_CHARS = 200;

/** 与 HTTP 契约（routes/diff.ts 的 DiffRef）同构的四态引用 */
export interface DiffToolRef {
  path?: string;
  text?: string;
  snapshot?: string;
  git?: { repo: string; path: string; ref?: string };
}

type DiffMode = 'auto' | 'text' | 'dir' | 'threeway';

interface ResolvedSide {
  kind: 'text' | 'dir' | 'missing';
  /**
   * 展示用标识。普通文件是**绝对路径**；{text}/{snapshot}/{git} 没有本地路径，
   * 用不含相对段的伪标识（`<inline text>` / `snapshot:<id>` / `<repo>@<rev>:<file>`）。
   */
  label: string;
  text: string;
  exists: boolean;
  size: number;
  binary: boolean;
  tooLarge: boolean;
  /** label 是不是真实文件系统路径（{text}/{git} 的 label 是伪标识，不参与路径输出；快照有原路径时算） */
  isFsPath: boolean;
  encodingLabel?: string;
  error?: string;
}

interface NormalizedOptions {
  compare: CompareOptions;
  context: number;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function clampInt(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function byteLength(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8');
  } catch {
    return MAX_RESULT_BYTES + 1;
  }
}

/**
 * 结果体积闸：逐级裁剪至 ≤ 8KB，并把 truncated 置为 true。
 * ★ 为什么在工具侧再收一道（registry 已有 64KB 的总闸）：
 *   8KB 是本工具对模型上下文的承诺；registry 的 64KB 只保证「不爆」，保证不了「便宜」。
 */
function enforceBudget(result: { truncated: boolean }, shrink: () => boolean): void {
  let guard = 0;
  while (byteLength(result) > MAX_RESULT_BYTES && guard++ < 10_000) {
    if (!shrink()) {
      result.truncated = true;
      break;
    }
    result.truncated = true;
  }
}

function missingSide(label: string, error: string, isFsPath = true): ResolvedSide {
  return {
    kind: 'missing',
    label,
    text: '',
    exists: false,
    size: 0,
    binary: false,
    tooLarge: false,
    isFsPath,
    error,
  };
}

async function resolveSideForDevice(
  ref: unknown,
  ctx?: ToolContext,
): Promise<ResolvedSide> {
  if (typeof ref === 'string') {
    return ref.trim() ? resolveSideForDevice({ path: ref.trim() }, ctx) : missingSide('<空引用>', '引用是空字符串', false);
  }
  if (!ref || typeof ref !== 'object') return missingSide('<缺失引用>', '缺少引用（需要 {path}/{text}/{snapshot}/{git}）', false);
  const r = ref as DiffToolRef;
  if (typeof r.text === 'string') {
    return {
      kind: 'text', label: '<inline text>', text: r.text, exists: true,
      size: Buffer.byteLength(r.text, 'utf8'), binary: false, tooLarge: false, isFsPath: false,
    };
  }
  if (r.snapshot) {
    const id = str(r.snapshot);
    let row: { path?: string | null; after_content?: string | null } | undefined;
    try {
      row = (ctx?.userId
        ? db.prepare('SELECT path, after_content FROM file_change WHERE id = ? AND user_id = ?').get(id, ctx.userId)
        : db.prepare('SELECT path, after_content FROM file_change WHERE id = ?').get(id)) as typeof row;
    } catch { row = undefined; }
    if (!row) return missingSide(`snapshot:${id}`, `快照不存在：${id}`, false);
    const sideLabel = row.path ? resolveAnyPath(row.path, ctx?.workspaceDir) : `snapshot:${id}`;
    const text = row.after_content ?? '';
    return {
      kind: 'text', label: sideLabel, text, exists: true,
      size: Buffer.byteLength(text, 'utf8'), binary: false, tooLarge: false, isFsPath: Boolean(row.path),
    };
  }
  if (r.git) {
    const repoRaw = str(r.git.repo);
    const file = str(r.git.path);
    if (!repoRaw || !file) return missingSide('git', 'git 引用需要 repo 与 path', false);
    const repo = resolveAnyPath(repoRaw, ctx?.workspaceDir);
    const rev = str(r.git.ref) || 'HEAD';
    const label = `${repo}@${rev}:${file}`;
    try {
      const text = await gitService.show(repo, file, rev);
      return {
        kind: 'text', label, text, exists: true, size: Buffer.byteLength(text, 'utf8'),
        binary: false, tooLarge: false, isFsPath: false,
      };
    } catch (err) {
      return missingSide(label, `git 读取失败：${err instanceof Error ? err.message : String(err)}`, false);
    }
  }
  const rawPath = str(r.path);
  if (!rawPath) return missingSide('<空引用>', '引用缺少 path/text/snapshot/git', false);
  const abs = resolveAnyPath(rawPath, ctx?.workspaceDir);
  const fsAdapter = getPlatformAdapter().fs;
  try {
    const st = fsAdapter.stat ? await fsAdapter.stat(abs) : null;
    if (!st && !(await fsAdapter.exists(abs))) return missingSide(abs, `路径不存在：${abs}`);
    if (st?.isDir) return { kind: 'dir', label: abs, text: '', exists: true, size: 0, binary: false, tooLarge: false, isFsPath: true };
    const size = st?.size ?? 0;
    if (size > MAX_TEXT_BYTES) {
      return { kind: 'text', label: abs, text: '', exists: true, size, binary: true, tooLarge: true, isFsPath: true };
    }
    const raw = Buffer.from(await fsAdapter.readFileBase64(abs), 'base64');
    if (looksBinaryBytes(new Uint8Array(raw))) {
      return { kind: 'text', label: abs, text: '', exists: true, size: raw.length, binary: true, tooLarge: false, isFsPath: true };
    }
    const decoded = decodeTextBytes(new Uint8Array(raw));
    return {
      kind: 'text', label: abs, text: decoded.text, exists: true, size: raw.length,
      binary: false, tooLarge: false, isFsPath: true,
    };
  } catch (err) {
    return missingSide(abs, `无法读取路径信息：${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * 解析四态引用。
 *
 * ★ 与 routes/diff.ts 的 resolveRef 是同一契约，但那边是 express handler 的私有函数、没有导出；
 *   工具层直接 import 路由模块会把 handler 依赖带进来，所以这里按契约重写一份**薄**解析。
 *   真正的内容读取/二进制判定/编码识别仍然复用 diff-compare 的单一实现，不另造口径。
 */
async function resolveSide(ref: unknown, ctx?: ToolContext): Promise<ResolvedSide> {
  if (currentDeviceExecution()?.capabilities.filesystem) {
    return await resolveSideForDevice(ref, ctx);
  }
  // 宽容：模型直接把路径写成字符串（{a: "C:/x"}）时也当 {path}
  if (typeof ref === 'string') {
    const s = ref.trim();
    return s ? resolveSide({ path: s }, ctx) : missingSide('<空引用>', '引用是空字符串', false);
  }
  if (!ref || typeof ref !== 'object') return missingSide('<缺失引用>', '缺少引用（需要 {path}/{text}/{snapshot}/{git}）', false);
  const r = ref as DiffToolRef;

  if (typeof r.text === 'string') {
    return {
      kind: 'text',
      label: '<inline text>',
      text: r.text,
      exists: true,
      size: Buffer.byteLength(r.text, 'utf8'),
      binary: false,
      tooLarge: false,
      isFsPath: false,
    };
  }

  if (r.snapshot) {
    const id = str(r.snapshot);
    let row: { path?: string | null; after_content?: string | null } | undefined;
    try {
      row = (ctx?.userId
        ? db.prepare('SELECT path, after_content FROM file_change WHERE id = ? AND user_id = ?').get(id, ctx.userId)
        : db.prepare('SELECT path, after_content FROM file_change WHERE id = ?').get(id)) as
        | { path?: string | null; after_content?: string | null }
        | undefined;
    } catch {
      row = undefined;
    }
    if (!row) return missingSide(`snapshot:${id}`, `快照不存在：${id}`, false);
    const text = row.after_content ?? '';
    return {
      kind: 'text',
      label: row.path ? path.resolve(row.path) : `snapshot:${id}`,
      text,
      exists: true,
      size: Buffer.byteLength(text, 'utf8'),
      binary: false,
      tooLarge: false,
      // 快照记录了原文件绝对路径时，输出它也满足「路径必须是绝对路径」的契约
      isFsPath: Boolean(row.path),
    };
  }

  if (r.git) {
    const repoRaw = str(r.git.repo);
    const file = str(r.git.path);
    if (!repoRaw || !file) return missingSide('git', 'git 引用需要 repo 与 path', false);
    // repo 也按工作目录解析（模型常给相对仓库名），但展示与 git 调用一律用绝对路径
    const repo = path.resolve(resolveToolPath(repoRaw, ctx?.workspaceDir));
    const rev = str(r.git.ref) || 'HEAD';
    const label = `${repo}@${rev}:${file}`;
    try {
      const text = await gitService.show(repo, file, rev);
      return {
        kind: 'text',
        label,
        text,
        exists: true,
        size: Buffer.byteLength(text, 'utf8'),
        binary: false,
        tooLarge: false,
        isFsPath: false,
      };
    } catch (err) {
      return missingSide(label, `git 读取失败：${err instanceof Error ? err.message : String(err)}`, false);
    }
  }

  const rawPath = str(r.path);
  if (!rawPath) return missingSide('<空引用>', '引用缺少 path/text/snapshot/git', false);
  // ★ 相对路径基于工作目录（与 file_read/file_edit 同一出口），不落到进程 cwd
  const abs = path.resolve(resolveToolPath(rawPath, ctx?.workspaceDir));
  if (!fs.existsSync(abs)) {
    return missingSide(abs, `路径不存在：${abs}`);
  }
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch (err) {
    return missingSide(abs, `无法读取路径信息：${err instanceof Error ? err.message : String(err)}`);
  }
  if (st.isDirectory()) {
    return { kind: 'dir', label: abs, text: '', exists: true, size: 0, binary: false, tooLarge: false, isFsPath: true };
  }
  const side = readTextSideLoose(abs);
  return {
    kind: 'text',
    label: abs,
    text: side.text,
    exists: side.exists,
    size: side.size,
    binary: side.binary,
    tooLarge: side.size > MAX_TEXT_BYTES,
    isFsPath: true,
    encodingLabel: side.encodingLabel,
  };
}

function normalizeOptions(raw: unknown): NormalizedOptions {
  const o = (raw ?? {}) as Record<string, unknown>;
  const ignorePatterns = Array.isArray(o.ignorePatterns)
    ? o.ignorePatterns.map((p) => String(p)).filter((p) => p.trim().length > 0)
    : [];
  return {
    compare: {
      ignoreWhitespace: Boolean(o.ignoreWhitespace),
      ignoreEol: Boolean(o.ignoreEol),
      ignoreCase: Boolean(o.ignoreCase),
      ignorePatterns,
      // 目录条目仍由本工具裁到 200；底层 walkFiles 用自己的 5000 条护栏保证 summary 尽量完整
      includeUnchanged: true,
    },
    context: clampInt(o.context, 3, 0, 20),
  };
}

/** hunk 摘要行：头信息 + after 侧前两行非空内容（正文不整段返回，避免 token 失控） */
function hunkPreviewLine(h: HunkRange, afterText: string): string {
  const lines = afterText.replace(/\r\n?/g, '\n').split('\n');
  const picked: string[] = [];
  for (let i = h.newStart - 1; i <= h.newEnd - 1 && picked.length < 2; i++) {
    const line = (lines[i] ?? '').trim();
    if (line) picked.push(line);
  }
  const head = `@@ -${h.oldStart},${h.oldEnd} +${h.newStart},${h.newEnd} · ${h.changes} 行变更`;
  return picked.length ? `${head} | ${picked.join(' / ')}` : head;
}

function sideMeta(side: ResolvedSide): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    exists: side.exists,
    size: side.size,
    binary: side.binary,
  };
  // 路径是契约要求：能给出绝对路径时才给（{text} 没有文件系统路径）
  if (side.isFsPath) meta.path = side.label;
  if (side.tooLarge) meta.tooLarge = true;
  if (side.encodingLabel) meta.encoding = side.encodingLabel;
  return meta;
}

interface TextToolResult {
  kind: 'text';
  a: Record<string, unknown>;
  b: Record<string, unknown>;
  stat: { added: number; deleted: number; truncated: boolean };
  hunks: Array<{ newStart: number; newEnd: number; changes: number }>;
  preview: string[];
  truncated: boolean;
  warnings?: string[];
  hint?: string;
}

/**
 * 文本对结果：hunk 用**原始文本**算（与前端 MergeView 坐标一致）；
 * 忽略规则只影响「算不算差异」与统计口径（normalizeForCompare 只做相等判定，不改变展示文本）。
 */
function buildTextResult(
  a: ResolvedSide,
  b: ResolvedSide,
  opts: NormalizedOptions,
): { result: TextToolResult; shrink: () => boolean } {
  const binary = a.binary || b.binary;
  const hasIgnore = Boolean(opts.compare.ignoreWhitespace || opts.compare.ignoreEol || opts.compare.ignoreCase);
  const normA = hasIgnore ? normalizeForCompare(a.text, opts.compare) : a.text;
  const normB = hasIgnore ? normalizeForCompare(b.text, opts.compare) : b.text;
  const equal = normA === normB;

  let stat = { added: 0, deleted: 0, truncated: false };
  if (!binary && !equal) {
    try {
      stat = diffStatLines(normA, normB);
    } catch {
      stat = { added: 0, deleted: 0, truncated: true };
    }
  }

  let hunks: HunkRange[] = [];
  let truncated = stat.truncated;
  if (!binary && !equal) {
    try {
      hunks = listHunks(a.text, b.text, opts.context);
    } catch {
      truncated = true;
    }
  }
  if (hunks.length > HUNK_LIMIT) truncated = true;

  const preview = hunks
    .slice(0, PREVIEW_LIMIT)
    .map((h) => hunkPreviewLine(h, b.text).slice(0, PREVIEW_CHARS));

  const result: TextToolResult = {
    kind: 'text',
    a: sideMeta(a),
    b: sideMeta(b),
    stat: { added: stat.added, deleted: stat.deleted, truncated: stat.truncated },
    hunks: hunks.slice(0, HUNK_LIMIT).map((h) => ({ newStart: h.newStart, newEnd: h.newEnd, changes: h.changes })),
    preview,
    truncated,
  };
  const warnings = [a.error, b.error].filter((w): w is string => Boolean(w));
  if (warnings.length) result.warnings = warnings;
  if (binary) result.hint = '至少一侧是二进制/超大文件，未返回正文与 hunk';
  else if (truncated) result.hint = '结果已截断；需要更细的差异请缩小范围（比如只对比单个文件）';

  const shrink = () => {
    if (result.preview.length) {
      result.preview.pop();
      return true;
    }
    if (result.hunks.length) {
      result.hunks.pop();
      return true;
    }
    // 极端情况下（超长绝对路径）再让出可选字段，保证 8KB 是硬上限而不是尽力而为
    if (result.warnings) {
      delete result.warnings;
      return true;
    }
    if (result.hint) {
      delete result.hint;
      return true;
    }
    return false;
  };
  return { result, shrink };
}

interface DirToolResult {
  kind: 'dir';
  aRoot: string;
  bRoot: string;
  summary: { added: number; removed: number; modified: number; unchanged: number; total: number };
  entries: Array<{ rel: string; status: DirCompareEntry['status']; aSize?: number; bSize?: number }>;
  truncated: boolean;
  hint?: string;
}

function buildDirResult(aRoot: string, bRoot: string, opts: NormalizedOptions): { result: DirToolResult; shrink: () => boolean } {
  const compared = compareDirs(aRoot, bRoot, opts.compare);
  const entries = compared.entries.slice(0, DIR_ENTRY_LIMIT).map((e) => {
    const item: { rel: string; status: DirCompareEntry['status']; aSize?: number; bSize?: number } = {
      rel: e.rel,
      status: e.status,
    };
    if (e.aSize !== undefined) item.aSize = e.aSize;
    if (e.bSize !== undefined) item.bSize = e.bSize;
    return item;
  });
  const result: DirToolResult = {
    kind: 'dir',
    aRoot,
    bRoot,
    summary: compared.summary,
    entries,
    truncated: compared.truncated || compared.entries.length > DIR_ENTRY_LIMIT,
    // 首轮不读正文 ⇒ 不逐条算 ±行数（200 个文件逐个 LCS 会把一次工具调用拖成分钟级）
    hint: '取单文件差异请传 path（相对 a/b 根目录，如 "src/a.ts"）',
  };
  const shrink = () => {
    if (result.entries.length) {
      result.entries.pop();
      return true;
    }
    if (result.hint) {
      delete result.hint;
      return true;
    }
    return false;
  };
  return { result, shrink };
}

async function walkDeviceFiles(root: string, options: CompareOptions = {}): Promise<{
  files: Map<string, { size: number; mtimeMs: number; abs: string }>;
  truncated: boolean;
}> {
  const fsAdapter = getPlatformAdapter().fs;
  const files = new Map<string, { size: number; mtimeMs: number; abs: string }>();
  const maxEntries = Math.max(1, Math.min(options.maxEntries || 5000, 5000));
  let truncated = false;
  const ignoredPatterns = options.ignorePatterns || [];
  const ignoredByPattern = (rel: string, name: string) => ignoredPatterns.some((raw) => {
    const pattern = raw.trim();
    if (!pattern) return false;
    if (pattern.startsWith('*.') && name.endsWith(pattern.slice(1))) return true;
    if (pattern.endsWith('/*') && rel.startsWith(pattern.slice(0, -1))) return true;
    return rel === pattern || name === pattern;
  });
  const walk = async (dir: string, relPrefix: string, depth: number): Promise<void> => {
    if (truncated || depth > 12) return;
    const entries = fsAdapter.listDirEntries
      ? await fsAdapter.listDirEntries(dir).catch(() => [])
      : await fsAdapter.readDir(dir).catch(() => []).then((names) => names.map((name) => ({
          name,
          path: joinAnyPath(dir, name),
          isDir: false,
          size: 0,
        })));
    for (const entry of entries) {
      if (files.size >= maxEntries) { truncated = true; return; }
      if (TREE_IGNORED.has(entry.name)) continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (ignoredByPattern(rel, entry.name)) continue;
      const abs = entry.path || joinAnyPath(dir, entry.name);
      if (entry.isDir) {
        await walk(abs, rel, depth + 1);
        continue;
      }
      const info = fsAdapter.stat ? await fsAdapter.stat(abs).catch(() => null) : null;
      files.set(rel, {
        size: entry.size ?? info?.size ?? 0,
        mtimeMs: info?.mtimeMs ?? 0,
        abs,
      });
    }
  };
  await walk(root, '', 0);
  return { files, truncated };
}

async function compareDeviceDirs(
  aRoot: string,
  bRoot: string,
  options: CompareOptions,
): Promise<{ summary: DirToolResult['summary']; entries: DirCompareEntry[]; truncated: boolean }> {
  const [left, right] = await Promise.all([
    walkDeviceFiles(aRoot, options),
    walkDeviceFiles(bRoot, options),
  ]);
  const fsAdapter = getPlatformAdapter().fs;
  const rels = new Set<string>([...left.files.keys(), ...right.files.keys()]);
  const entries: DirCompareEntry[] = [];
  const summary = { added: 0, removed: 0, modified: 0, unchanged: 0, total: 0 };
  const ignoreText = options.ignoreWhitespace || options.ignoreEol || options.ignoreCase;
  for (const rel of rels) {
    const a = left.files.get(rel);
    const b = right.files.get(rel);
    if (!a) {
      summary.added++;
      entries.push({ rel, status: 'added', bSize: b?.size, bMtime: b?.mtimeMs });
      continue;
    }
    if (!b) {
      summary.removed++;
      entries.push({ rel, status: 'removed', aSize: a.size, aMtime: a.mtimeMs });
      continue;
    }
    let same = a.size === b.size && a.mtimeMs === b.mtimeMs;
    let hashCompared = false;
    let hashSkipped = false;
    if (!ignoreText && a.size !== b.size) {
      same = false;
    } else if (a.size <= 4 * 1024 * 1024 && b.size <= 4 * 1024 * 1024) {
      try {
        const [ab, bb] = await Promise.all([
          fsAdapter.readFileBase64(a.abs),
          fsAdapter.readFileBase64(b.abs),
        ]);
        const bufA = Buffer.from(ab, 'base64');
        const bufB = Buffer.from(bb, 'base64');
        if (!ignoreText) {
          same = crypto.createHash('sha256').update(bufA).digest('hex')
            === crypto.createHash('sha256').update(bufB).digest('hex');
        } else {
          const textA = decodeTextBytes(new Uint8Array(bufA)).text;
          const textB = decodeTextBytes(new Uint8Array(bufB)).text;
          same = normalizeForCompare(textA, options) === normalizeForCompare(textB, options);
        }
        hashCompared = true;
      } catch {
        same = false;
        hashSkipped = true;
      }
    } else {
      hashSkipped = true;
    }
    summary[same ? 'unchanged' : 'modified']++;
    entries.push({
      rel,
      status: same ? 'unchanged' : 'modified',
      aSize: a.size,
      bSize: b.size,
      aMtime: a.mtimeMs,
      bMtime: b.mtimeMs,
      hashCompared,
      ...(hashSkipped ? { hashSkipped: true } : {}),
    });
  }
  summary.total = entries.length;
  return { summary, entries, truncated: left.truncated || right.truncated };
}

async function buildDirResultForContext(
  aRoot: string,
  bRoot: string,
  opts: NormalizedOptions,
): Promise<{ result: DirToolResult; shrink: () => boolean }> {
  if (!currentDeviceExecution()?.capabilities.filesystem) {
    return buildDirResult(aRoot, bRoot, opts);
  }
  const compared = await compareDeviceDirs(aRoot, bRoot, opts.compare);
  const entries = compared.entries.slice(0, DIR_ENTRY_LIMIT).map((e) => ({
    rel: e.rel,
    status: e.status,
    ...(e.aSize !== undefined ? { aSize: e.aSize } : {}),
    ...(e.bSize !== undefined ? { bSize: e.bSize } : {}),
  }));
  const result: DirToolResult = {
    kind: 'dir',
    aRoot,
    bRoot,
    summary: compared.summary,
    entries,
    truncated: compared.truncated || compared.entries.length > DIR_ENTRY_LIMIT,
    hint: '取单文件差异请传 path（相对 a/b 根目录，如 "src/a.ts"）',
  };
  return {
    result,
    shrink: () => {
      if (result.entries.length) { result.entries.pop(); return true; }
      if (result.hint) { delete result.hint; return true; }
      return false;
    },
  };
}

interface ThreewayToolResult {
  kind: 'threeway';
  base: string;
  ours: string;
  theirs: string;
  counts: { onlyOurs: number; onlyTheirs: number; conflict: number };
  approximate: true;
  truncated: boolean;
  hint: string;
}

/**
 * 三路改动的**近似**计数。
 *
 * ★ 为什么是近似：`@codemirror/merge` 的 diff() 依赖浏览器环境，服务端用不了；本仓服务端唯一的
 *   行级 LCS 是 hunk-apply 的 computeHunks。这里用「base→ours」「base→theirs」两组 hunk 的
 *   **区间重叠**来判断冲突：重叠 = 两侧都改到同一段（冲突），不重叠 = 单侧独有。
 *   它与真正的三方合并有两点偏差（已告知模型）：① hunk 分组边界受 context 影响，正好相邻的
 *   两处改动可能被判成同一块；② 不比较两侧**改成了什么**，双方改成相同内容也会算冲突。
 *   精确合并仍在对比中心（前端 MergeView）里由用户逐块取舍。
 */
function buildThreewayResult(
  ours: ResolvedSide,
  theirs: ResolvedSide,
  base: ResolvedSide,
  opts: NormalizedOptions,
): ThreewayToolResult {
  let oursHunks: HunkRange[] = [];
  let theirsHunks: HunkRange[] = [];
  try {
    oursHunks = listHunks(base.text, ours.text, opts.context);
    theirsHunks = listHunks(base.text, theirs.text, opts.context);
  } catch {
    return {
      kind: 'threeway',
      base: base.label,
      ours: ours.label,
      theirs: theirs.label,
      counts: { onlyOurs: 0, onlyTheirs: 0, conflict: 0 },
      approximate: true,
      truncated: true,
      hint: '文本超过 hunk 计算护栏（5000 行），无法估算；请在对比中心逐块查看',
    };
  }
  const overlaps = (x: HunkRange, y: HunkRange) => x.oldStart <= y.oldEnd && x.oldEnd >= y.oldStart;
  const oursConflict = oursHunks.filter((x) => theirsHunks.some((y) => overlaps(x, y))).length;
  const theirsConflict = theirsHunks.filter((y) => oursHunks.some((x) => overlaps(x, y))).length;
  return {
    kind: 'threeway',
    base: base.label,
    ours: ours.label,
    theirs: theirs.label,
    counts: {
      onlyOurs: oursHunks.length - oursConflict,
      onlyTheirs: theirsHunks.length - theirsConflict,
      // 冲突按「我方侧发生重叠的 hunk 数」计（同一冲突区在对方可能对应多块，故不是简单求和）
      conflict: oursConflict,
    },
    approximate: true,
    truncated: false,
    hint: '近似估算（按 base 侧行区间重叠判定）；逐块接受/合并请在对比中心操作',
  };
}

function okResult(payload: unknown): { content: Array<{ type: 'text'; text: string }>; isError: boolean } {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }], isError: false };
}

function errorResult(message: string, hint?: string): { content: Array<{ type: 'text'; text: string }>; isError: boolean } {
  return {
    content: [{ type: 'text', text: JSON.stringify({ kind: 'error', error: message, ...(hint ? { hint } : {}) }) }],
    isError: true,
  };
}

async function runDiffPaths(
  args: Record<string, unknown>,
  ctx?: ToolContext,
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError: boolean }> {
  const modeRaw = str(args.mode) || 'auto';
  const mode: DiffMode = modeRaw === 'text' || modeRaw === 'dir' || modeRaw === 'threeway' ? modeRaw : 'auto';
  const opts = normalizeOptions(args.options);
  const hasC = args.c !== undefined && args.c !== null;

  const [a, b] = await Promise.all([resolveSide(args.a, ctx), resolveSide(args.b, ctx)]);
  const c = hasC ? await resolveSide(args.c, ctx) : null;

  // ── 三路 ────────────────────────────────────────────────────────────────
  if (mode === 'threeway' || (mode === 'auto' && c)) {
    if (!c) return errorResult('三路对比需要 c 侧引用');
    const sides = [a, b, c];
    const dir = sides.find((s) => s.kind === 'dir');
    if (dir) return errorResult(`三路对比只支持文件，不支持目录：${dir.label}`);
    const missing = sides.find((s) => s.kind === 'missing');
    if (missing) return errorResult(missing.error || `引用不可用：${missing.label}`);
    const result = buildThreewayResult(a, b, c, opts);
    enforceBudget(result, () => false);
    return okResult(result);
  }

  // ── 目录 ────────────────────────────────────────────────────────────────
  if (mode === 'dir' || (mode === 'auto' && a.kind === 'dir' && b.kind === 'dir')) {
    if (a.kind !== 'dir') return errorResult(`a 侧不是目录：${a.error || a.label}`);
    if (b.kind !== 'dir') return errorResult(`b 侧不是目录：${b.error || b.label}`);

    // 传了 path：只对比该相对路径下的单个文件（目录条目点开的二次调用）
    const rel = str(args.path);
    if (rel) {
      const normRel = rel.replace(/\\/g, '/');
      const aFile = resolveInside(a.label, normRel);
      const bFile = resolveInside(b.label, normRel);
      if (!aFile || !bFile) return errorResult(`path 越界或非法：${rel}（必须是相对 a/b 根目录的路径，不能含 ..）`);
      // 单侧不存在是合法的（新增/删除文件）；用 resolveSide 统一处理存在性
      const [aSide, bSide] = await Promise.all([
        resolveSide({ path: aFile }, ctx),
        resolveSide({ path: bFile }, ctx),
      ]);
      if (aSide.kind === 'dir' || bSide.kind === 'dir') return errorResult(`path 指向目录：${rel}`);
      if (!aSide.exists && !bSide.exists) return errorResult(`两侧都不存在：${rel}`);
      const { result, shrink } = buildTextResult(aSide, bSide, opts);
      result.hint = '单文件差异；正文请用 file_read 或对比中心查看';
      enforceBudget(result, shrink);
      return okResult(result);
    }

    const { result, shrink } = await buildDirResultForContext(a.label, b.label, opts);
    enforceBudget(result, shrink);
    return okResult(result);
  }

  // ── 文本 ────────────────────────────────────────────────────────────────
  if (a.kind === 'dir' || b.kind === 'dir') {
    return errorResult(
      `两侧类型不一致或都是目录：a=${a.label} b=${b.label}`,
      '目录对比请传 mode=dir；只比一个文件请传 mode=dir 并带 path（相对路径）',
    );
  }
  // 引用本身不可用（快照 id 不存在 / git 读取失败 / 缺字段）→ 明确报错，不假装成"空文件"参与对比。
  // 只有「路径不存在」这一种 missing 例外：新增/删除文件是合法的两路对比（与 HTTP /compare 同口径）。
  const badRef = [a, b].find((side) => side.kind === 'missing' && !side.isFsPath);
  if (badRef) return errorResult(badRef.error || `引用不可用：${badRef.label}`);
  if (!a.exists && !b.exists) {
    return errorResult(`两侧都不存在：${a.error || a.label} / ${b.error || b.label}`);
  }
  const { result, shrink } = buildTextResult(a, b, opts);
  enforceBudget(result, shrink);
  return okResult(result);
}

const REF_SCHEMA = {
  type: 'object',
  description: '引用：{path} 本地文件/目录（绝对路径，或相对当前工作目录）/ {text} 直接文本 / {snapshot} 模型改动快照 id / {git:{repo,path,ref}} git 版本',
  properties: {
    path: { type: 'string', description: '本地文件或目录路径（绝对路径，或相对当前工作目录）' },
    text: { type: 'string', description: '直接作为一侧内容的内联文本' },
    snapshot: { type: 'string', description: 'file_change 快照 id（该文件的 after 内容）' },
    git: {
      type: 'object',
      description: 'git 某个版本的文件内容',
      properties: {
        repo: { type: 'string', description: '仓库绝对路径（或相对当前工作目录）' },
        path: { type: 'string', description: '仓库内文件路径' },
        ref: { type: 'string', description: '提交/分支/标签，默认 HEAD' },
      },
      required: ['repo', 'path'],
    },
  },
};

export class DiffPathsTool implements BuiltInTool {
  name = 'diff_paths';
  description = [
    '只读对比两个文件/目录/文本/快照/git 版本的差异。',
    '目录模式只返回摘要和差异条目（默认不返回任何文件正文）；文本模式返回增删行数、hunk 摘要和预览。',
    '需要看目录里某个文件的详细差异时，再传 path（相对 a/b 根目录）。',
    '绝不写盘：接受/回退改动必须由用户在对比中心里操作。',
  ].join('');
  inputSchema = {
    type: 'object',
    properties: {
      a: REF_SCHEMA,
      b: REF_SCHEMA,
      c: { ...REF_SCHEMA, description: '第三侧（三路对比的公共基线 base）。只传 a/b 是两路对比' },
      mode: {
        type: 'string',
        enum: ['auto', 'text', 'dir', 'threeway'],
        description: 'auto（默认）：有 c 走三路、两侧都是目录走目录、否则走文本',
      },
      path: {
        type: 'string',
        description: '目录模式下要展开的单文件相对路径（如 "src/a.ts"），不能含 ..',
      },
      options: {
        type: 'object',
        properties: {
          ignoreWhitespace: { type: 'boolean', description: '忽略行内空白差异' },
          ignoreEol: { type: 'boolean', description: '忽略 CRLF/LF 差异' },
          ignoreCase: { type: 'boolean', description: '忽略大小写' },
          ignorePatterns: { type: 'array', items: { type: 'string' }, description: '目录模式附加忽略 glob（如 "*.log"）' },
          context: { type: 'number', description: 'hunk 上下文行数（0-20，默认 3）' },
        },
      },
    },
    required: ['a', 'b'],
  };

  async execute(args: Record<string, unknown>, ctx?: ToolContext) {
    try {
      return await runDiffPaths(args, ctx);
    } catch (err) {
      // 契约：任何失败都返回明确 error，不把异常抛给执行器
      return errorResult(`diff_paths 执行失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** 注册对比中心工具（在 mcp/index.ts 的 ensureToolsInitialized 里调用） */
export function registerDiffTools(registry: ToolRegistry): void {
  registry.register(new DiffPathsTool());
}

/** 无条件广播给聊天智能体时使用的工具名清单（见 llm-task-manager 的 buildToolsForBackend 1.55 段） */
export const DIFF_TOOL_NAMES = ['diff_paths'] as const;
