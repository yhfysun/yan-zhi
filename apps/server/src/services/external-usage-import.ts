/**
 * 外部应用用量导入器（2027-01-01）—— 扫描本机 Claude Code / Codex / WorkBuddy 会话日志，
 * 解析用量写入 external_usage_log，供「请求日志」页按应用统计（对标 ccswitch 数据源二）。
 *
 * 设计：
 *   · 增量扫描：external_usage_scan 记录每个文件已读到的字节 offset，只读新增部分；
 *   · 幂等：external_usage_log.id 为主键（app:session/message 级），INSERT OR IGNORE；
 *   · 有界：单次扫描有时间预算（默认 800ms）与文件数上限，分多次扫完大目录，不拖慢请求；
 *   · 节流：importExternalUsageIfDue() 60s 内只跑一次；读库失败静默（不影响请求日志本身）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db } from '../db.js';
import {
  parseClaudeCodeLines,
  parseCodexLines,
  parseWorkBuddyLines,
  type ExternalUsageEntry,
} from './external-usage-parse.js';

const MAX_FILES_PER_SCAN = 400;
const DEFAULT_BUDGET_MS = 800;
const THROTTLE_MS = 60_000;

interface SourceDef {
  dir: string;
  parse: (lines: string[], fileKey: string) => ExternalUsageEntry[];
}

function sourcesFor(home: string): SourceDef[] {
  return [
    { dir: path.join(home, '.claude', 'projects'), parse: (l) => parseClaudeCodeLines(l) },
    { dir: path.join(home, '.codex', 'sessions'), parse: (l) => parseCodexLines(l) },
    { dir: path.join(home, '.workbuddy', 'projects'), parse: (l, key) => parseWorkBuddyLines(l, key) },
  ];
}

/** 列出目录下所有 .jsonl（递归、限制数量；按 mtime 新→旧） */
function listJsonlFiles(root: string, limit: number): string[] {
  const out: Array<{ p: string; mtime: number }> = [];
  const stack = [root];
  while (stack.length && out.length < limit) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile() && e.name.endsWith('.jsonl')) {
        try { out.push({ p, mtime: fs.statSync(p).mtimeMs }); } catch { /* skip */ }
      }
    }
  }
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, limit).map((x) => x.p);
}

let lastRunAt = 0;
let lastScanFileCursor = 0;

/** 扫描一次（有预算）。返回写入条数。 */
export function scanExternalUsage(opts: { home?: string; budgetMs?: number; maxFiles?: number } = {}): number {
  const home = opts.home || os.homedir();
  const budgetMs = opts.budgetMs ?? DEFAULT_BUDGET_MS;
  const startedAt = Date.now();
  let inserted = 0;
  try {
    const getScan = db.prepare('SELECT offset FROM external_usage_scan WHERE file_path = ?');
    const setScan = db.prepare(
      'INSERT INTO external_usage_scan (file_path, offset, updated_at) VALUES (?, ?, ?) ON CONFLICT(file_path) DO UPDATE SET offset = excluded.offset, updated_at = excluded.updated_at',
    );
    const ins = db.prepare(
      'INSERT OR IGNORE INTO external_usage_log (id, app, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const now = Date.now();
    for (const src of sourcesFor(home)) {
      if (Date.now() - startedAt > budgetMs) break;
      const files = listJsonlFiles(src.dir, opts.maxFiles ?? MAX_FILES_PER_SCAN);
      // 游标轮转：每次从上次停下的位置开始，保证有限预算下也能轮遍大目录
      const start = files.length ? lastScanFileCursor % files.length : 0;
      for (let k = 0; k < files.length; k++) {
        if (Date.now() - startedAt > budgetMs) break;
        const file = files[(start + k) % files.length];
        // 每扫完一个目录段就把游标后移，下次接着扫后面的文件
        lastScanFileCursor = (start + k + 1);
        try {
          const st = fs.statSync(file);
          const row = getScan.get(file) as { offset?: number } | undefined;
          const offset = Number(row?.offset) || 0;
          if (st.size <= offset) continue; // 没新内容
          // 只读新增字节；若 offset 落在行中（上次半行）丢弃残行
          const fd = fs.openSync(file, 'r');
          let chunk = '';
          try {
            const len = Math.min(st.size - offset, 8 * 1024 * 1024);
            const buf = Buffer.alloc(len);
            fs.readSync(fd, buf, 0, len, offset);
            chunk = buf.toString('utf8');
          } finally { fs.closeSync(fd); }
          const lastNl = chunk.lastIndexOf('\n');
          if (lastNl < 0) continue; // 还没写完一行
          const complete = chunk.slice(0, lastNl + 1);
          const nextOffset = offset + Buffer.byteLength(complete, 'utf8');
          const lines = complete.split('\n');
          // 传「文件所在目录名」当 fallback key（WorkBuddy 会话 id 缺失时兜底）
          const entries = src.parse(lines, path.basename(path.dirname(file)));
          for (const e of entries) {
            const r = ins.run(e.id, e.app, e.model, e.createdAt, e.inputTokens, e.outputTokens, e.cacheReadTokens, e.cacheWriteTokens, now);
            inserted += Number(r.changes) || 0;
          }
          setScan.run(file, nextOffset, now);
        } catch { /* 单个文件失败跳过 */ }
      }
    }
  } catch { /* 表/库异常：静默，不影响主流程 */ }
  return inserted;
}

/** 节流触发（供请求日志接口调用）：60s 内只扫一次；绝不抛错。 */
export function importExternalUsageIfDue(force = false): void {
  const now = Date.now();
  if (!force && now - lastRunAt < THROTTLE_MS) return;
  lastRunAt = now;
  try { scanExternalUsage(); } catch { /* 静默 */ }
}
