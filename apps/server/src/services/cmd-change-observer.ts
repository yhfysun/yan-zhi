// cmd-change-observer.ts — 脚本类工具（cmd_exec / python_exec / js_exec）改盘的**只读观察**
//
// ★ 为什么要有它：file_write / file_edit / patch 改盘都会写 `file_change` 快照，用户在
//   对比中心里能看到逐文件 diff；但**脚本改盘从来没有任何记录** —— 模型跑一段 node 脚本
//   批量改了 20 个文件，界面上一片安静。这是"AI 改动审阅"链路上最扎眼的一个洞。
//
// ★ 为什么**不**写 file_change（别把这段改成"顺手插快照"）：
//   `POST /api/workspace/changes/:id/revert` 的语义是"before_content 为 null ⇒ 当新建文件删除"。
//   脚本改盘前我们**没有**基线内容（不可能预知脚本会改哪些文件），硬插一条 pending 快照
//   就等于给用户递了一个「点回退会把现存文件删掉」的按钮。宁可只报"改了哪些"，
//   也不给一个会丢数据的回退入口 —— 要回退，请用户在对比中心里自己挑基线。
//
// 所以本模块只做三件事：执行前打一份轻量索引 → 执行后对比 → 生成一段**给模型和用户都看得见**
// 的说明，拼到工具结果文本末尾。不落库、不动盘、不提供回退。

import fs from 'node:fs';
import path from 'node:path';
import { TREE_IGNORED } from './workspace-tree.js';

/** 观察用的遍历护栏：比目录对照更保守，避免每条命令都拖慢主循环 */
const OBSERVE_MAX_FILES = 4000;
const OBSERVE_MAX_DEPTH = 10;
/** 单次遍历时间预算（毫秒）：超了就当"观察不到"，宁可少报也不拖慢任务 */
const OBSERVE_BUDGET_MS = 800;
/** 报文里最多列出的文件数 */
const NOTE_MAX_ITEMS = 20;

export type CmdChangeKind = 'added' | 'removed' | 'modified';

export interface CmdChange {
  /** 相对观察根目录的 POSIX 路径 */
  rel: string;
  kind: CmdChangeKind;
}

export interface WorkspaceIndex {
  root: string;
  files: Map<string, { size: number; mtimeMs: number }>;
  /** 触到条目/深度上限，或超出时间预算 —— 此时"没检测到变化"不等于"没变化" */
  partial: boolean;
}

/**
 * 打一份工作目录的轻量索引（只看 size + mtime，不读内容）。
 * 目录不存在/不可读 → 返回 null（调用方跳过观察）。
 */
export function snapshotWorkspaceIndex(dir: string, now: () => number = Date.now): WorkspaceIndex | null {
  if (!dir) return null;
  let rootStat: fs.Stats;
  try {
    rootStat = fs.statSync(dir);
  } catch {
    return null;
  }
  if (!rootStat.isDirectory()) return null;

  const files = new Map<string, { size: number; mtimeMs: number }>();
  let partial = false;
  const started = now();
  const stack: Array<{ abs: string; rel: string; depth: number }> = [{ abs: dir, rel: '', depth: 0 }];

  while (stack.length > 0) {
    if (now() - started > OBSERVE_BUDGET_MS) { partial = true; break; }
    const cur = stack.pop()!;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(cur.abs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of dirents) {
      if (d.isSymbolicLink()) continue;
      const rel = cur.rel ? `${cur.rel}/${d.name}` : d.name;
      if (d.isDirectory()) {
        if (TREE_IGNORED.has(d.name)) continue;
        if (cur.depth + 1 > OBSERVE_MAX_DEPTH) { partial = true; continue; }
        stack.push({ abs: path.join(cur.abs, d.name), rel, depth: cur.depth + 1 });
        continue;
      }
      if (!d.isFile()) continue;
      if (files.size >= OBSERVE_MAX_FILES) { partial = true; break; }
      try {
        const st = fs.statSync(path.join(cur.abs, d.name));
        files.set(rel, { size: st.size, mtimeMs: st.mtimeMs });
      } catch { /* 单文件读不到就跳过 */ }
    }
    if (files.size >= OBSERVE_MAX_FILES) { partial = true; break; }
  }
  return { root: dir, files, partial };
}

/** 对比两份索引：新增 / 删除 / 修改（size 或 mtime 变化）。结果按路径排序，便于肉眼比对与测试 */
export function detectChanges(before: WorkspaceIndex | null, after: WorkspaceIndex | null): CmdChange[] {
  if (!before || !after) return [];
  const out: CmdChange[] = [];
  for (const [rel, a] of after.files) {
    const b = before.files.get(rel);
    if (!b) {
      out.push({ rel, kind: 'added' });
      continue;
    }
    // mtime 精度在不同文件系统上可能一秒级——size 不同一定算改，size 相同再看 mtime
    if (b.size !== a.size || Math.abs(b.mtimeMs - a.mtimeMs) > 1) out.push({ rel, kind: 'modified' });
  }
  for (const rel of before.files.keys()) {
    if (!after.files.has(rel)) out.push({ rel, kind: 'removed' });
  }
  out.sort((x, y) => (x.rel < y.rel ? -1 : x.rel > y.rel ? 1 : 0));
  return out;
}

/**
 * 生成给模型/用户看的说明。刻意写清"这不是可回退的快照"，
 * 免得模型回答用户"可以回退哦"（我们并没有基线）。
 */
export function formatChangeNote(changes: CmdChange[], opts: { partial?: boolean } = {}): string {
  if (changes.length === 0) return '';
  const added = changes.filter((c) => c.kind === 'added');
  const removed = changes.filter((c) => c.kind === 'removed');
  const modified = changes.filter((c) => c.kind === 'modified');
  const icon: Record<CmdChangeKind, string> = { added: '+', removed: '-', modified: '✎' };
  const listed = changes.slice(0, NOTE_MAX_ITEMS).map((c) => `  ${icon[c.kind]} ${c.rel}`);
  const more = changes.length > NOTE_MAX_ITEMS ? `\n  …另有 ${changes.length - NOTE_MAX_ITEMS} 个文件` : '';
  const partialNote = opts.partial
    ? '\n（工作目录过大或遍历超时，本次观察可能不完整）'
    : '';
  return [
    `\n\n[脚本改盘观察] 本次命令修改了 ${changes.length} 个文件：新增 ${added.length} / 删除 ${removed.length} / 修改 ${modified.length}`,
    ...listed,
    more,
    '说明：脚本类工具没有改动前基线，这些文件**不在**"应用/回退"名单里；如需比对或回退，请在对比中心用 git 或磁盘上的另一份副本作为基线。',
  ].join('\n') + partialNote;
}

/** 执行前后各打一次索引并生成说明（一步到位；出错一律返回空串，绝不影响工具结果） */
export function observeScriptChanges(before: WorkspaceIndex | null, dir: string | undefined): string {
  try {
    if (!before || !dir) return '';
    const after = snapshotWorkspaceIndex(dir);
    if (!after) return '';
    const changes = detectChanges(before, after);
    if (changes.length === 0) return '';
    return formatChangeNote(changes, { partial: before.partial || after.partial });
  } catch {
    return '';
  }
}
