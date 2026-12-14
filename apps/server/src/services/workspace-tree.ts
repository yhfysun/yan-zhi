// workspace-tree.ts — 目录遍历的**唯一口径**（被 workspace 路由与对比中心共用）
//
// ★ 为什么单独抽出来（2026-12-14）：对比中心要做目录递归对照，如果自己再写一份
//   「哪些目录该跳过」，两处必然漂移 —— 用户在资源管理器里看得到 dist，在对比中心里
//   却看不到（或反之），是最难解释的一类 bug。所以忽略表与遍历都在这里，单点维护。

import fs from 'node:fs';
import path from 'node:path';

/** 目录遍历默认忽略的目录名（与工作区资源管理器同一份） */
export const TREE_IGNORED = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', '.next', '.nuxt',
  '__pycache__', '.venv', 'venv', '.idea', '.vscode', '.gradle', 'target', 'coverage',
]);

/** 递归遍历的默认护栏 */
export const TREE_MAX_DEPTH = 12;
export const TREE_PAGE_MAX = 5000;

export interface WalkedFile {
  /** 相对 root 的 POSIX 路径 */
  rel: string;
  size: number;
  mtimeMs: number;
}

export interface WalkResult {
  files: Map<string, WalkedFile>;
  /** 触到数量/深度上限 —— 调用方必须把这个标志透传给 UI，不能假装完整 */
  truncated: boolean;
}

export interface WalkOptions {
  maxDepth?: number;
  maxEntries?: number;
  /** 额外忽略的 glob（对比中心的 diff_rule；目前支持 `*` 尾部通配与精确文件名） */
  ignorePatterns?: string[];
  /** 额外忽略的目录名 */
  ignoreDirs?: string[];
}

function matchesPattern(rel: string, patterns: string[]): boolean {
  if (patterns.length === 0) return false;
  const base = rel.slice(rel.lastIndexOf('/') + 1);
  for (const raw of patterns) {
    const p = raw.trim();
    if (!p) continue;
    if (p.startsWith('*.')) {
      if (base.endsWith(p.slice(1))) return true;
      continue;
    }
    if (p.endsWith('/*')) {
      if (rel.startsWith(p.slice(0, -1))) return true;
      continue;
    }
    if (p.includes('*')) {
      const re = new RegExp(`^${p.split('*').map(escapeRe).join('.*')}$`);
      if (re.test(rel) || re.test(base)) return true;
      continue;
    }
    if (rel === p || base === p) return true;
  }
  return false;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 递归收集 root 下的文件（相对路径 + 大小 + mtime）。
 * 跳过 TREE_IGNORED / 额外忽略 / 符号链接（防环）；触上限即停并置 truncated。
 */
export function walkFiles(root: string, options: WalkOptions = {}): WalkResult {
  const maxDepth = options.maxDepth ?? TREE_MAX_DEPTH;
  const maxEntries = options.maxEntries ?? TREE_PAGE_MAX;
  const ignoreDirs = new Set([...TREE_IGNORED, ...(options.ignoreDirs ?? [])]);
  const patterns = options.ignorePatterns ?? [];
  const files = new Map<string, WalkedFile>();
  let truncated = false;

  const stack: Array<{ abs: string; rel: string; depth: number }> = [{ abs: root, rel: '', depth: 0 }];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(cur.abs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of dirents) {
      const rel = cur.rel ? `${cur.rel}/${d.name}` : d.name;
      if (d.isSymbolicLink()) continue;
      if (d.isDirectory()) {
        if (ignoreDirs.has(d.name)) continue;
        if (cur.depth + 1 > maxDepth) { truncated = true; continue; }
        stack.push({ abs: path.join(cur.abs, d.name), rel, depth: cur.depth + 1 });
        continue;
      }
      if (!d.isFile()) continue;
      if (matchesPattern(rel, patterns)) continue;
      if (files.size >= maxEntries) { truncated = true; break; }
      let st: fs.Stats;
      try {
        st = fs.statSync(path.join(cur.abs, d.name));
      } catch {
        continue;
      }
      files.set(rel, { rel, size: st.size, mtimeMs: st.mtimeMs });
    }
    if (files.size >= maxEntries) { truncated = true; break; }
  }
  return { files, truncated };
}

/** 在 root 下定位一个相对路径（逐段校验，防 `..` 穿越） */
export function resolveInside(root: string, rel: string): string | null {
  if (!rel || path.isAbsolute(rel)) return null;
  const segments = rel.split('/');
  if (segments.some((s) => s === '..' || s === '.' || s === '')) return null;
  const abs = path.resolve(root, ...segments);
  const rootAbs = path.resolve(root);
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) return null;
  return abs;
}
