import type { McpCallResult } from '@yan-zhi/core';
import {
  CodeDiagnosticsTool,
  CodeDebtScanTool,
  CodeGraphTool,
  CodeOutlineTool,
  CodeRefsTool,
  CodeVerifyTool,
  DEFAULT_SKIP_DIRS,
  GitWorktreeTool,
  JobControlTool,
  JobStatusTool,
  SandboxExecTool,
  applyHunksToContent,
  parseApplyPatch,
  registerBackgroundJob,
  type PatchOp,
} from '@yan-zhi/core';
import { decodeTextBytesAs, type RemoteWorkspaceConfig } from '@yan-zhi/shared';
import {
  createRemoteWorkspaceBackend,
  type RemoteDirEntry,
  type RemoteWorkspaceBackend,
} from './remote-workspace-backend.js';
import { remoteBasename } from './remote-workspace-path.js';
import { createRemoteFsAdapter, createRemoteShellAdapter } from './remote-workspace-adapters.js';
import {
  cancelRemoteBackgroundJob,
  startRemoteBackgroundJob,
} from './remote-workspace-jobs.js';

const OUTPUT_CAP = 64 * 1024;
const MAX_READ_BYTES = 8 * 1024 * 1024;

const REMOTE_SUPPORTED_TOOLS = new Set([
  'file_list',
  'file_read',
  'file_write',
  'file_edit',
  'file_grep',
  'code_search',
  'code_outline',
  'code_refs',
  'code_graph',
  'code_verify',
  'code_debt_scan',
  'code_diagnostics',
  'git_worktree',
  'job_status',
  'job_control',
  'sandbox_exec',
  'cmd_exec',
  'python_exec',
]);

/** 这些工具明确依赖本机工作区/本机进程；远程任务里必须拒绝，不能回退本机。 */
const REMOTE_LOCAL_ONLY_TOOLS = new Set([
  'job_list',
  'file_delete',
  'file_move',
]);

export interface RemoteToolOptions {
  env?: Record<string, string>;
  signal?: AbortSignal;
  userId?: string;
  conversationId?: string;
  taskId?: string;
  toolCallId?: string;
  wakePolicy?: 'resume' | 'notify' | 'silent';
}

interface RemoteCallMeta {
  path?: string;
  beforeContent?: string | null;
  changes?: Array<{ path: string; beforeContent: string | null; afterContent: string | null }>;
  remote?: boolean;
  [key: string]: unknown;
}

function textResult(text: string, isError = false, meta?: RemoteCallMeta): McpCallResult {
  const capped = text.length > OUTPUT_CAP
    ? `${text.slice(0, OUTPUT_CAP)}\n\n[output truncated: ${text.length} chars total]`
    : text;
  return {
    content: [{ type: 'text', text: capped }],
    ...(isError ? { isError: true } : {}),
    ...(meta ? { _meta: meta } : {}),
  } as McpCallResult;
}

function errorResult(message: string): McpCallResult {
  return textResult(`Error: ${message}`, true);
}

export function isRemoteWorkspaceToolSupported(toolName: string): boolean {
  return REMOTE_SUPPORTED_TOOLS.has(toolName);
}

export function isRemoteWorkspaceBlockedTool(toolName: string): boolean {
  if (REMOTE_SUPPORTED_TOOLS.has(toolName)) return false;
  return REMOTE_LOCAL_ONLY_TOOLS.has(toolName)
    || /^(file_|code_|codex_|sandbox_|git_|plugin_)/.test(toolName);
}

function isMissing(error: unknown): boolean {
  const code = Number((error as any)?.code);
  const message = String((error as any)?.message || error || '').toLowerCase();
  return code === 2 || message.includes('no such file') || message.includes('不存在');
}

async function remoteExists(backend: RemoteWorkspaceBackend, logicalPath: string): Promise<boolean> {
  try {
    await backend.stat(logicalPath);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

function decodeRemoteText(buffer: Buffer, encoding = 'auto'): string {
  const enc = String(encoding || 'auto').trim().toLowerCase();
  if (enc === 'utf-8' || enc === 'utf8') return buffer.toString('utf8');
  if (enc !== 'auto') {
    const decoded = decodeTextBytesAs(buffer, enc);
    if (decoded === null) throw new Error(`不支持的编码 "${encoding}"`);
    return decoded;
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    const gb = decodeTextBytesAs(buffer, 'gb18030');
    return gb === null ? buffer.toString('utf8') : gb;
  }
}

async function readRemoteText(backend: RemoteWorkspaceBackend, logicalPath: string, encoding = 'auto'): Promise<string> {
  const buf = await backend.readFile(logicalPath);
  return decodeRemoteText(buf, encoding);
}

function formatReadLines(content: string, args: Record<string, unknown>): string {
  const hasOffset = args.offset != null;
  if (!hasOffset) {
    return content.length > OUTPUT_CAP
      ? `${content.slice(0, OUTPUT_CAP)}\n\n[output truncated: ${content.length} chars total, showing first 64KB. Use offset/limit to read in segments.]`
      : content;
  }
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
  const limit = Math.min(Math.max(Math.floor(Number(args.limit) || 2000), 1), 10000);
  const slice = lines.slice(offset, offset + limit);
  let out = `[lines ${offset + 1}-${Math.min(offset + slice.length, lines.length)} of ${lines.length}]\n${slice.join('\n')}`;
  if (offset + slice.length < lines.length) {
    out += `\n\n[truncated: ${lines.length - offset - slice.length} more lines. Continue with offset=${offset + slice.length}.]`;
  }
  return out;
}

function matchesGlob(name: string, patterns?: string[]): boolean {
  if (!patterns || patterns.length === 0) return true;
  return patterns.some((pattern) => {
    const p = pattern.trim().toLowerCase();
    if (!p || p === '*' || p === '**/*') return true;
    if (p.startsWith('*.')) return name.toLowerCase().endsWith(p.slice(1));
    if (p.startsWith('**/*.')) return name.toLowerCase().endsWith(p.slice(4));
    const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`, 'i').test(name);
  });
}

async function walkRemoteFiles(
  backend: RemoteWorkspaceBackend,
  root: string,
  opts: { maxDepth?: number; maxFiles?: number; patterns?: string[] } = {},
): Promise<Array<{ path: string; size: number }>> {
  const maxDepth = Math.min(Math.max(opts.maxDepth || 12, 1), 30);
  const maxFiles = opts.maxFiles || 5000;
  const out: Array<{ path: string; size: number }> = [];
  const sep = '/';
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (out.length >= maxFiles) return;
    const entries = await backend.list(dir);
    for (const entry of entries) {
      if (out.length >= maxFiles) return;
      if (entry.isLink) continue;
      const child = `${dir.replace(/[/\\]+$/, '')}${sep}${entry.name}`;
      if (entry.isDir) {
        if (DEFAULT_SKIP_DIRS.has(entry.name)) continue;
        if (depth < maxDepth) await walk(child, depth + 1);
      } else if (matchesGlob(entry.name, opts.patterns)) {
        out.push({ path: child, size: entry.size });
      }
    }
  };
  await walk(root, 1);
  return out;
}

async function runFileList(backend: RemoteWorkspaceBackend, args: Record<string, unknown>): Promise<McpCallResult> {
  const root = backend.resolve(args.path);
  const st = await backend.stat(root);
  if (!st.isDir) return errorResult(`不是目录：${root}`);
  const depth = Math.min(Math.max(Number(args.depth) || 1, 1), 8);
  const maxEntries = Math.min(Math.max(Number(args.maxEntries) || 500, 1), 5000);
  const patterns = typeof args.include === 'string' && args.include.trim()
    ? args.include.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  const lines: string[] = [];
  let truncated = false;
  const visit = async (dir: string, prefix: string, currentDepth: number): Promise<void> => {
    if (truncated) return;
    let entries: RemoteDirEntry[] = await backend.list(dir);
    entries = entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    for (const entry of entries) {
      if (lines.length >= maxEntries) { truncated = true; return; }
      if (depth > 1 && currentDepth > 1 && DEFAULT_SKIP_DIRS.has(entry.name)) continue;
      if (patterns && !entry.isDir && !matchesGlob(entry.name, patterns)) continue;
      lines.push(`${prefix}${entry.name}${entry.isDir ? '/' : ''}${entry.isLink ? '@' : ''}`);
      if (entry.isDir && !entry.isLink && currentDepth < depth) {
        await visit(`${dir.replace(/[/\\]+$/, '')}/${entry.name}`, `${prefix}  `, currentDepth + 1);
      }
    }
  };
  await visit(root, '', 1);
  const header = `[远程 ${backend.config.platform} · SSH] ${root}${depth > 1 ? ` (depth=${depth})` : ''}`;
  if (lines.length === 0) return textResult(`${header}\n(空目录)`);
  const tail = truncated ? `\n... (已达 maxEntries=${maxEntries} 上限)` : '';
  return textResult(`${header}\n${lines.join('\n')}${tail}`);
}

async function runFileRead(backend: RemoteWorkspaceBackend, args: Record<string, unknown>): Promise<McpCallResult> {
  const raw = args.path ?? args.file_path ?? args.filePath;
  if (!raw) return errorResult('path is required');
  const target = backend.resolve(raw);
  const st = await backend.stat(target);
  if (st.isDir) return errorResult(`目标是目录：${target}`);
  if (st.size > MAX_READ_BYTES) return errorResult(`远程文件过大（${st.size} bytes），最大支持 ${MAX_READ_BYTES} bytes`);
  const ext = target.split('.').pop()?.toLowerCase() || '';
  if (['xlsx', 'xls', 'csv', 'docx', 'pptx', 'pdf', 'doc', 'ppt'].includes(ext)) {
    return errorResult(`远程任务首期暂不支持结构化读取 .${ext} 文件；请使用文本/代码文件或远程命令处理`);
  }
  const encoding = String(args.encoding || 'auto').trim().toLowerCase();
  if (encoding === 'base64') {
    const buf = await backend.readFile(target);
    return textResult(`[base64 of ${target}]\n${buf.toString('base64')}`);
  }
  const content = await readRemoteText(backend, target, encoding);
  return textResult(formatReadLines(content, args));
}

function sanitizeFileName(name: string): string {
  return String(name || '')
    .replace(/[/\\]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
}

function defaultFileName(content: string): string {
  const title = /^\s{0,3}#{1,3}\s+(.+)$/m.exec(content)?.[1]?.replace(/[*_`]/g, '').trim();
  return title ? `${sanitizeFileName(title).slice(0, 60)}.md` : `file-${Date.now().toString(36)}.md`;
}

async function runFileWrite(backend: RemoteWorkspaceBackend, args: Record<string, unknown>): Promise<McpCallResult> {
  if (args.content === undefined || args.content === null) return errorResult('content is required');
  const content = String(args.content);
  const rawPath = typeof (args.path ?? args.file_path ?? args.filePath) === 'string'
    ? String(args.path ?? args.file_path ?? args.filePath).trim()
    : '';
  const rawName = typeof args.file_name === 'string' ? sanitizeFileName(args.file_name) : '';
  let target: string;
  if (rawPath) {
    target = backend.resolve(rawPath);
  } else {
    const name = rawName || defaultFileName(content);
    target = backend.resolve(name);
  }
  let before: string | null = null;
  try {
    if (await remoteExists(backend, target)) before = await readRemoteText(backend, target, 'utf-8');
  } catch { /* 读不到不算新建失败，后续写入给真实错误 */ }
  await backend.writeFile(target, content);
  return textResult(
    `Successfully wrote ${content.length} chars to ${target}（远程目录：${backend.config.rootPath}）`,
    false,
    { path: target, name: remoteBasename(backend.config.platform, target), bytes: content.length, beforeContent: before, remote: true },
  );
}

interface EditSpec {
  old: string;
  new: string;
  replaceAll: boolean;
}

function parseSearchReplace(text: string): EditSpec[] | null {
  const blocks: EditSpec[] = [];
  const re = /<<<<<<< SEARCH\r?\n([\s\S]*?)\r?\n=======\r?\n([\s\S]*?)\r?\n>>>>>>> REPLACE/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) blocks.push({ old: m[1], new: m[2], replaceAll: false });
  return blocks.length ? blocks : null;
}

function parseEditSpecs(args: Record<string, unknown>): EditSpec[] {
  if (typeof args.search_replace === 'string' && args.search_replace.trim()) {
    return parseSearchReplace(args.search_replace) || [];
  }
  if (Array.isArray(args.edits)) {
    return args.edits
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .map((item) => ({
        old: String(item.old_string ?? ''),
        new: String(item.new_string ?? ''),
        replaceAll: Boolean(item.replace_all),
      }));
  }
  if (typeof args.old_string === 'string') {
    return [{ old: args.old_string, new: String(args.new_string ?? ''), replaceAll: Boolean(args.replace_all) }];
  }
  return [];
}

function applyEditSpec(content: string, spec: EditSpec): { ok: boolean; text: string; count: number; error?: string } {
  const oldText = spec.old.replace(/\r\n/g, '\n');
  const newText = spec.new.replace(/\r\n/g, '\n');
  if (!oldText) return { ok: false, text: content, count: 0, error: 'old_string 为空' };
  let work = content;
  let count = 0;
  if (spec.replaceAll) {
    const parts = work.split(oldText);
    count = parts.length - 1;
    if (count > 0) work = parts.join(newText);
  } else {
    const first = work.indexOf(oldText);
    if (first >= 0) {
      const last = work.lastIndexOf(oldText);
      if (first !== last) return { ok: false, text: content, count: 0, error: 'old_string 命中多处，请补充上下文或设置 replace_all' };
      work = work.slice(0, first) + newText + work.slice(first + oldText.length);
      count = 1;
    }
  }
  return count > 0
    ? { ok: true, text: work, count }
    : { ok: false, text: content, count: 0, error: '未找到 old_string；请先用 file_read/file_grep 核对当前内容' };
}

async function rollbackApplied(
  backend: RemoteWorkspaceBackend,
  applied: Array<{ kind: PatchOp['kind']; path: string; before: string | null }>,
): Promise<string[]> {
  const errors: string[] = [];
  for (const item of applied.reverse()) {
    try {
      if (item.kind === 'add') await backend.unlink(item.path);
      else if (item.before !== null) await backend.writeFile(item.path, item.before);
    } catch (error) {
      errors.push(`${item.path}: ${(error as Error).message}`);
    }
  }
  return errors;
}

async function runPatchEdit(backend: RemoteWorkspaceBackend, patchText: string): Promise<McpCallResult> {
  const parsed = parseApplyPatch(patchText);
  if (!parsed.ok) return errorResult(`invalid patch — ${parsed.error}\n补丁未执行，文件未被修改。`);
  const pending: Array<{ op: PatchOp; path: string; before: string | null; after: string | null }> = [];
  const claimed = new Set<string>();
  for (const op of parsed.ops) {
    const target = backend.resolve(op.path);
    const key = backend.config.platform === 'windows' ? target.toLowerCase() : target;
    if (claimed.has(key)) return errorResult(`同一文件在补丁中出现多次：${target}。补丁未执行，文件未被修改。`);
    claimed.add(key);
    const exists = await remoteExists(backend, target);
    if (op.kind === 'update') {
      if (!exists) return errorResult(`*** Update File 目标不存在：${target}。补丁未执行，文件未被修改。`);
      const before = await readRemoteText(backend, target, 'utf-8');
      const r = applyHunksToContent(before, op.hunks, target);
      if (!r.ok) return errorResult(`${r.error}\n补丁未执行，文件未被修改。`);
      const crlf = before.includes('\r\n');
      pending.push({ op, path: target, before, after: crlf ? r.content.replace(/\n/g, '\r\n') : r.content });
    } else if (op.kind === 'add') {
      if (exists) return errorResult(`*** Add File 目标已存在：${target}。补丁未执行，文件未被修改。`);
      pending.push({ op, path: target, before: null, after: op.addLines.length ? `${op.addLines.join('\n')}\n` : '' });
    } else {
      if (!exists) return errorResult(`*** Delete File 目标不存在：${target}。补丁未执行，文件未被修改。`);
      pending.push({ op, path: target, before: await readRemoteText(backend, target, 'utf-8'), after: null });
    }
  }

  const applied: Array<{ kind: PatchOp['kind']; path: string; before: string | null }> = [];
  try {
    for (const item of pending) {
      if (item.op.kind === 'delete') await backend.unlink(item.path);
      else await backend.writeFile(item.path, item.after ?? '');
      applied.push({ kind: item.op.kind, path: item.path, before: item.before });
    }
  } catch (error) {
    const rollbackErrors = await rollbackApplied(backend, applied);
    return errorResult(
      `远程补丁落盘失败：${(error as Error).message}；`
      + (rollbackErrors.length ? `回滚未完全成功：${rollbackErrors.join('；')}` : '已尝试回滚先前变更'),
    );
  }
  const changes = pending.map((item) => ({ path: item.path, beforeContent: item.before, afterContent: item.after }));
  return textResult(
    `Successfully patched ${pending.length} remote file${pending.length === 1 ? '' : 's'} in ${backend.config.rootPath}.`,
    false,
    { changes, remote: true },
  );
}

async function runFileEdit(backend: RemoteWorkspaceBackend, args: Record<string, unknown>): Promise<McpCallResult> {
  const patchText = typeof args.patch === 'string' ? args.patch : '';
  if (patchText.trim()) {
    if (args.old_string !== undefined || args.edits !== undefined) {
      return errorResult('不要同时传 patch 与 old_string/edits');
    }
    return runPatchEdit(backend, patchText);
  }
  const rawPath = args.path ?? args.file_path ?? args.filePath;
  if (!rawPath) return errorResult('path is required（或改用 patch 模式）');
  const target = backend.resolve(rawPath);
  if (!(await remoteExists(backend, target))) return errorResult(`file not found: ${target}`);
  const before = await readRemoteText(backend, target, 'utf-8');
  const specs = parseEditSpecs(args);
  if (!specs.length) return errorResult('no edits provided');
  const crlf = before.includes('\r\n');
  let work = before.replace(/\r\n/g, '\n');
  let total = 0;
  for (let i = 0; i < specs.length; i++) {
    const r = applyEditSpec(work, specs[i]);
    if (!r.ok) return errorResult(`edit ${i + 1}/${specs.length} failed: ${r.error}. 本调用未写入任何修改`);
    work = r.text;
    total += r.count;
  }
  const next = crlf ? work.replace(/\n/g, '\r\n') : work;
  await backend.writeFile(target, next);
  return textResult(
    `Successfully edited ${target}: applied ${specs.length} edit(s), replaced ${total} occurrence(s).`,
    false,
    { path: target, beforeContent: before, afterContent: next, remote: true },
  );
}

async function runCodeSearch(backend: RemoteWorkspaceBackend, args: Record<string, unknown>): Promise<McpCallResult> {
  const query = typeof args.query === 'string' ? args.query : '';
  if (!query) return errorResult('query is required');
  const root = backend.resolve(args.path);
  const st = await backend.stat(root);
  if (!st.isDir) return errorResult(`directory not found: ${root}`);
  const maxResults = Math.min(Math.max(Number(args.maxResults) || 60, 1), 500);
  const maxDepth = Math.min(Math.max(Number(args.maxDepth) || 12, 1), 30);
  const patterns = typeof args.include === 'string' && args.include.trim()
    ? args.include.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  let re: RegExp;
  try {
    re = new RegExp(args.isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), args.caseSensitive ? 'g' : 'gi');
  } catch (error) {
    return errorResult(`无效的正则表达式: ${(error as Error).message}`);
  }
  const files = await walkRemoteFiles(backend, root, { maxDepth, maxFiles: 5000, patterns });
  const out: string[] = [];
  let hits = 0;
  let scanned = 0;
  let limited = false;
  for (const file of files) {
    if (hits >= maxResults) { limited = true; break; }
    if (file.size > 1024 * 1024) continue;
    let content: string;
    try { content = await readRemoteText(backend, file.path, 'utf-8'); } catch { continue; }
    if (content.includes('\u0000')) continue;
    scanned++;
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      re.lastIndex = 0;
      if (!re.test(lines[i])) continue;
      const line = lines[i].trim();
      out.push(`${file.path}:${i + 1}: ${line.length > 240 ? `${line.slice(0, 240)}...` : line}`);
      hits++;
      if (hits >= maxResults) { limited = true; break; }
    }
  }
  if (!out.length) return textResult(`(无匹配) "${query}" — 已扫描 ${scanned} 个远程文件`);
  return textResult(`${out.join('\n')}${limited ? `\n... (已达 maxResults=${maxResults})` : ''}`);
}

async function runFileGrep(backend: RemoteWorkspaceBackend, args: Record<string, unknown>): Promise<McpCallResult> {
  const pattern = typeof args.pattern === 'string' ? args.pattern : '';
  if (!pattern) return errorResult('pattern is required');
  const target = backend.resolve(args.path);
  const st = await backend.stat(target);
  let re: RegExp;
  try { re = new RegExp(pattern, args.ignoreCase ? 'gi' : 'g'); }
  catch (error) { return errorResult(`invalid regex "${pattern}": ${(error as Error).message}`); }
  const patterns = typeof args.glob === 'string' && args.glob.trim()
    ? args.glob.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  const files = st.isDir
    ? await walkRemoteFiles(backend, target, { patterns })
    : [{ path: target, size: st.size }];
  const maxResults = Math.min(Math.max(Math.floor(Number(args.maxResults) || 50), 1), 200);
  const matches: string[] = [];
  let skipped = 0;
  for (const file of files) {
    if (matches.length >= maxResults) break;
    if (file.size > 2 * 1024 * 1024) { skipped++; continue; }
    let content: string;
    try { content = await readRemoteText(backend, file.path, 'utf-8'); } catch { skipped++; continue; }
    if (content.includes('\u0000')) { skipped++; continue; }
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      re.lastIndex = 0;
      if (!re.test(lines[i])) continue;
      matches.push(`${file.path}:${i + 1}: ${lines[i].slice(0, 500)}`);
      if (matches.length >= maxResults) break;
    }
  }
  if (!matches.length) return textResult(`No matches for /${pattern}/ in ${target}`);
  const note = skipped ? `\n\n[skipped ${skipped} remote files: binary/unreadable/too large]` : '';
  return textResult(`${matches.join('\n')}${note}`);
}

function execText(result: { stdout: string; stderr: string; code: number | null }): McpCallResult {
  const lines: string[] = [];
  if (result.stdout) lines.push(`[stdout]\n${result.stdout}`);
  if (result.stderr) lines.push(`[stderr]\n${result.stderr}`);
  if (!result.stdout && !result.stderr) lines.push('(no output)');
  lines.push(`\nExit code: ${result.code}`);
  return textResult(lines.join('\n'), result.code !== 0);
}

async function startRegisteredRemoteJob(
  backend: RemoteWorkspaceBackend,
  input: {
    command: string;
    args: string[];
    cwd: string;
    kind: 'command_process' | 'python_process' | 'package_build';
    title: string;
    wakePolicy?: 'resume' | 'notify' | 'silent';
  },
  opts: RemoteToolOptions,
): Promise<McpCallResult> {
  if (!opts.userId || !opts.conversationId) {
    return errorResult('远程后台任务缺少会话/用户上下文，无法登记与唤醒');
  }
  const started = await startRemoteBackgroundJob(backend, {
    command: input.command,
    args: input.args,
    cwd: input.cwd,
    env: opts.env,
    kind: input.kind,
  });
  const wakePolicy = input.wakePolicy || opts.wakePolicy || 'resume';
  const unified = await registerBackgroundJob({
    kind: input.kind,
    conversationId: opts.conversationId,
    wakePolicy,
    title: input.title.slice(0, 240),
    status: 'starting',
    idempotencyKey: `remote-job:${started.nativeJobId}`,
    adapterRef: `remote-job:${started.nativeJobId}`,
    spec: {
      nativeJobId: started.nativeJobId,
      workspaceDir: backend.config.rootPath,
      remoteWorkspace: backend.config,
      jobDir: started.jobDir,
      logPath: started.logPath,
      statusPath: started.statusPath,
      pidPath: started.pidPath,
      cwd: input.cwd,
      command: input.command,
      args: input.args,
    },
    controlCapabilities: { pause: false, resume: false, cancel: true },
  }, {
    userId: opts.userId,
    conversationId: opts.conversationId,
    taskId: opts.taskId,
    toolCallId: opts.toolCallId,
    wakePolicy,
    workspaceDir: backend.config.rootPath,
  });
  if (!unified) {
    await cancelRemoteBackgroundJob(backend, started.nativeJobId);
    return errorResult('远程后台任务已启动但无法登记到统一任务中心，已尝试取消；请改用前台命令');
  }
  return textResult([
    `已在服务器后台启动：${unified.jobId}`,
    `类型：${input.kind}`,
    `远程作业：${started.nativeJobId}`,
    `作业目录：${started.jobDir}`,
    `日志：${started.logPath}`,
    '',
    `完成时会按 wakePolicy=${unified.wakePolicy} 自动唤醒原会话；不要持续轮询。`,
    `需要最新进度或取消时调用 job_status / job_control，jobId 使用 ${unified.jobId}。`,
  ].join('\n'));
}

async function runCmdExec(
  backend: RemoteWorkspaceBackend,
  args: Record<string, unknown>,
  opts: RemoteToolOptions,
): Promise<McpCallResult> {
  const command = typeof args.command === 'string' ? args.command.trim() : '';
  if (!command) return errorResult('command is required');
  const cmdArgs = Array.isArray(args.args) ? args.args.map(String) : [];
  const timeoutMs = Math.min(Math.max(Number(args.timeout) || 30000, 1000), 300000);
  const cwd = backend.resolve(typeof args.cwd === 'string' ? args.cwd : '.');
  const cwdStat = await backend.stat(cwd);
  if (!cwdStat.isDir) return errorResult(`工作目录不是目录：${cwd}`);
  if (args.background === true) {
    const commandText = [command, ...cmdArgs].join(' ');
    const isBuild = /\b(build|package|compile|electron-builder|dist|bundle|install)\b/i.test(commandText);
    return startRegisteredRemoteJob(backend, {
      command,
      args: cmdArgs,
      cwd,
      kind: isBuild ? 'package_build' : 'command_process',
      title: `${isBuild ? '远程后台构建' : '远程后台命令'} ${commandText}`,
      wakePolicy: args.wakePolicy === 'notify' || args.wakePolicy === 'silent' ? args.wakePolicy : undefined,
    }, opts);
  }
  const result = await backend.exec(command, cmdArgs, {
    cwd,
    timeoutMs,
    env: opts.env,
    signal: opts.signal,
  });
  return execText(result);
}

async function runPythonExec(
  backend: RemoteWorkspaceBackend,
  args: Record<string, unknown>,
  opts: RemoteToolOptions,
): Promise<McpCallResult> {
  const code = typeof args.code === 'string' ? args.code : '';
  if (!code) return errorResult('code is required');
  const timeoutMs = Math.min(Math.max(Number(args.timeout) || 30000, 1000), 300000);
  const cwd = backend.resolve(typeof args.cwd === 'string' ? args.cwd : '.');
  const cwdStat = await backend.stat(cwd);
  if (!cwdStat.isDir) return errorResult(`工作目录不是目录：${cwd}`);
  const command = backend.config.platform === 'windows' ? 'python' : 'sh';
  const cmdArgs = backend.config.platform === 'windows'
    ? ['-c', code]
    : ['-c', 'command -v python3 >/dev/null 2>&1 && exec python3 -c "$1" || exec python -c "$1"', 'python', code];
  if (args.background === true) {
    return startRegisteredRemoteJob(backend, {
      command,
      args: cmdArgs,
      cwd,
      kind: 'python_process',
      title: '远程 Python 后台任务',
      wakePolicy: args.wakePolicy === 'notify' || args.wakePolicy === 'silent' ? args.wakePolicy : undefined,
    }, opts);
  }
  const result = await backend.exec(command, cmdArgs, {
    cwd,
    timeoutMs,
    env: opts.env,
    signal: opts.signal,
  });
  return execText(result);
}

async function runCoreToolWithRemoteAdapters(
  backend: RemoteWorkspaceBackend,
  tool: { execute: (args: Record<string, unknown>, ctx?: any) => Promise<McpCallResult> },
  args: Record<string, unknown>,
  opts: RemoteToolOptions,
): Promise<McpCallResult> {
  return tool.execute(args, {
    workspaceDir: backend.config.rootPath,
    workspaceFs: createRemoteFsAdapter(backend),
    workspaceShell: createRemoteShellAdapter(backend),
    signal: opts.signal,
    env: opts.env,
  });
}

/** 工具层入口：测试可传假 backend，生产入口每次调用创建并回收 SSH backend/SFTP 通道。 */
export async function executeRemoteWorkspaceToolWithBackend(
  backend: RemoteWorkspaceBackend,
  toolName: string,
  args: Record<string, unknown>,
  opts: RemoteToolOptions = {},
): Promise<McpCallResult> {
  if (!REMOTE_SUPPORTED_TOOLS.has(toolName)) {
    return errorResult(
      isRemoteWorkspaceBlockedTool(toolName)
        ? `工具 ${toolName} 依赖本机执行，远程任务目录禁止使用；请改用远程 file_* / cmd_exec / python_exec。`
        : `工具 ${toolName} 当前未接入远程工作区。`,
    );
  }
  try {
    switch (toolName) {
      case 'file_list': return await runFileList(backend, args);
      case 'file_read': return await runFileRead(backend, args);
      case 'file_write': return await runFileWrite(backend, args);
      case 'file_edit': return await runFileEdit(backend, args);
      case 'file_grep': return await runFileGrep(backend, args);
      case 'code_search': return await runCodeSearch(backend, args);
      case 'code_outline': return await runCoreToolWithRemoteAdapters(backend, new CodeOutlineTool(), args, opts);
      case 'code_refs': return await runCoreToolWithRemoteAdapters(backend, new CodeRefsTool(), args, opts);
      case 'code_graph': return await runCoreToolWithRemoteAdapters(backend, new CodeGraphTool(), args, opts);
      case 'code_verify': return await runCoreToolWithRemoteAdapters(backend, new CodeVerifyTool(), args, opts);
      case 'code_debt_scan': return await runCoreToolWithRemoteAdapters(backend, new CodeDebtScanTool(), args, opts);
      case 'code_diagnostics': return await runCoreToolWithRemoteAdapters(backend, new CodeDiagnosticsTool(), args, opts);
      case 'git_worktree': return await runCoreToolWithRemoteAdapters(backend, new GitWorktreeTool(), args, opts);
      case 'sandbox_exec': return await runCoreToolWithRemoteAdapters(backend, new SandboxExecTool(), args, opts);
      case 'job_status': {
        if (!String(args.jobId || '').trim()) {
          return errorResult('远程任务请传入后台回执中的 jobId 查询；不要用无参列表查询本机历史作业');
        }
        return new JobStatusTool().execute(args, {
          userId: opts.userId,
          conversationId: opts.conversationId,
          taskId: opts.taskId,
          toolCallId: opts.toolCallId,
        });
      }
      case 'job_control': return new JobControlTool().execute(args, {
        userId: opts.userId,
        conversationId: opts.conversationId,
        taskId: opts.taskId,
        toolCallId: opts.toolCallId,
      });
      case 'cmd_exec': return await runCmdExec(backend, args, opts);
      case 'python_exec': return await runPythonExec(backend, args, opts);
      default: return errorResult(`工具 ${toolName} 当前未接入远程工作区。`);
    }
  } catch (error) {
    return errorResult((error as Error)?.message || String(error));
  }
}

export async function executeRemoteWorkspaceTool(
  userId: string,
  config: RemoteWorkspaceConfig,
  toolName: string,
  args: Record<string, unknown>,
  opts: RemoteToolOptions = {},
): Promise<McpCallResult> {
  if (!REMOTE_SUPPORTED_TOOLS.has(toolName)) {
    return executeRemoteWorkspaceToolWithBackend(
      createRemoteWorkspaceBackend(userId, config), toolName, args, opts,
    );
  }
  const backend = createRemoteWorkspaceBackend(userId, config);
  try {
    return await executeRemoteWorkspaceToolWithBackend(backend, toolName, args, opts);
  } finally {
    await backend.dispose();
  }
}
