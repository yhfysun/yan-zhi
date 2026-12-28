import { Router } from 'express';
import path from 'node:path';
import { serverState } from '../state.js';
import { db } from '../db.js';
import { isWithinRoot } from '../services/path-guard.js';
import { allowedRootsForUser } from '../services/allowed-roots.js';
// 文本落盘的唯一出口：按目标文件现有编码写回（GBK 文件不会被悄悄转成 UTF-8）
import { writeTextFilePreservingEncodingAsync } from '../services/text-file-write.js';
import { diffStatLines } from '../services/hunk-apply.js';
// 编码：编辑器要能"按实际编码读出 + 主动转码"（2026-10-21 用户追问）
import { decodeTextBytes, decodeTextBytesAs, encodeTextBytes, resolveEncodingName, encodingLabel, looksBinaryBytes, type TextEncoding } from '@yan-zhi/shared';
import { getPlatformAdapter } from '@yan-zhi/core';
import { listExecutionCheckpoints } from '../services/execution-checkpoints.js';
// 目录遍历口径单点（对比中心复用同一份忽略表/深度上限，避免两处漂移）
import { TREE_IGNORED, TREE_MAX_DEPTH, TREE_PAGE_MAX } from '../services/workspace-tree.js';
import { authMiddleware } from '../auth.js';
import { currentDeviceExecution } from '../services/device-execution.js';
import { getAuthMode } from '../rbac.js';
import { getExecutionProfile } from '../execution-profile.js';
import { currentRequestExecutionProfile } from '../services/request-provenance.js';
import {
  basenameAnyPath,
  dirnameAnyPath,
  extnameAnyPath,
  isAnyAbsolutePath,
  isWithinAnyRoot,
  joinAnyPath,
  resolveAnyPath,
} from '../services/path-any.js';

const router = Router();
router.use(authMiddleware);

// UI 选定工作目录后推送到 server，作为 cmd_exec / 目录工具 的默认 cwd 兜底
function platformFs() {
  return getPlatformAdapter().fs;
}

function inDeviceFilesystem(): boolean {
  return currentDeviceExecution()?.capabilities.filesystem === true;
}

async function readBytes(filePath: string): Promise<Buffer> {
  return Buffer.from(await platformFs().readFileBase64(filePath), 'base64');
}

async function statPath(filePath: string): Promise<{ size: number; mtimeMs: number; isDir: boolean } | null> {
  const fs = platformFs();
  if (fs.stat) return fs.stat(filePath).catch(() => null);
  if (!(await fs.exists(filePath).catch(() => false))) return null;
  try {
    await fs.readDir(filePath);
    return { size: 0, mtimeMs: 0, isDir: true };
  } catch {
    return { size: 0, mtimeMs: 0, isDir: false };
  }
}

async function listChildren(dir: string): Promise<Array<{ name: string; path: string; isDir: boolean; isSymlink?: boolean; size?: number }>> {
  const fs = platformFs();
  if (fs.listDirEntries) {
    return await fs.listDirEntries(dir).catch(() => []);
  }
  const names = await fs.readDir(dir).catch(() => []);
  return await Promise.all(names.map(async (name) => {
    const full = joinAnyPath(dir, name);
    const st = await statPath(full);
    return { name, path: full, isDir: st?.isDir ?? false, size: st?.size ?? 0 };
  }));
}

router.post('/dir', (req, res) => {
  const dir = typeof req.body?.dir === 'string' ? req.body.dir.trim() : '';
  if (inDeviceFilesystem()) {
    res.json({ ok: true, workspaceDir: currentDeviceExecution()?.workspaceDir || dir, remote: true });
    return;
  }
  serverState.workspaceDir = dir;
  res.json({ ok: true, workspaceDir: dir });
});

router.get('/dir', (_req, res) => {
  res.json({ workspaceDir: inDeviceFilesystem() ? currentDeviceExecution()?.workspaceDir || '' : serverState.workspaceDir });
});

// ===== 目录列表（对话左侧资源管理器 / 文件搜索用）=====
// 两种模式：
//  - recursive=1（默认）：返回 dir 下相对路径的扁平 entries（DFS 全量递归），分页供兼容旧调用
//  - recursive=0：仅列出 sub（相对 dir 的子目录路径，''=根）的【直接子项】，前端按需逐级懒加载
// 忽略常见非源码目录；深度限制防超大目录拖垮响应；offset/limit 分页。

router.get('/tree', async (req, res) => {
  const dir = typeof req.query.dir === 'string' ? req.query.dir.trim() : '';
  if (!dir) return res.status(400).json({ error: '缺少 dir 参数' });
  const sub = String(req.query.sub ?? '').trim();
  const recursive = String(req.query.recursive ?? '1') !== '0';
  const offset = Math.max(0, parseInt(String(req.query.offset ?? ''), 10) || 0);
  const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? ''), 10) || TREE_PAGE_MAX, 1), TREE_PAGE_MAX);
  let root: string;
  try {
    root = resolveAnyPath(dir);
    const st = await statPath(root);
    if (!st?.isDir) return res.status(400).json({ error: '不是目录' });
  } catch {
    return res.status(404).json({ error: '目录不存在或不可访问' });
  }

  // 非递归：仅列 sub 目录的直接子项（逐级懒加载）
  if (!recursive) {
    let target: string;
    // sub 是绝对路径 → 直接作为目标（绕过 root 校验，用于面包屑等场景：
    // 当前打开的文件可能在「项目根」之外，但用户希望在编辑器侧栏逐级浏览它）。
    // sub 为空 → 目标就是 root；否则若是相对路径则必须仍在 root 内。
    if (sub && isAnyAbsolutePath(sub)) {
      target = resolveAnyPath(sub);
    } else {
      target = root;
      if (sub) {
        target = resolveAnyPath(sub, root);
        if (!isWithinAnyRoot(target, root)) {
          return res.status(400).json({ error: 'sub 超出根目录范围' });
        }
      }
    }
    if (!(await statPath(target))?.isDir) {
      return res.json({ root, parent: sub, entries: [], hasMore: false });
    }
    const dirents = (await listChildren(target))
      .filter((d) => !TREE_IGNORED.has(d.name))
      .sort((a, b) => (Number(b.isDir) - Number(a.isDir)) || a.name.localeCompare(b.name));
    const entries: Array<{ name: string; relPath: string; isDir: boolean; size: number }> = [];
    let hasMore = false;
    for (let i = offset; i < dirents.length; i++) {
      if (entries.length >= limit) { hasMore = true; break; }
      const d = dirents[i];
      const childRel = sub ? sub + '/' + d.name : d.name;
      entries.push({
        name: d.name,
        relPath: childRel,
        isDir: d.isDir && !d.isSymlink,
        size: d.size ?? 0,
      });
    }
    return res.json({ root, parent: sub, entries, hasMore });
  }

  // 递归：扁平 entries（兼容旧调用 / 全量搜索）
  const entries: Array<{ name: string; relPath: string; isDir: boolean; size: number }> = [];
  let skipped = 0;
  let hasMore = false;
  const walk = async (abs: string, rel: string, depth: number): Promise<void> => {
    if (hasMore || depth > TREE_MAX_DEPTH) return;
    const dirents = (await listChildren(abs))
      .filter((d) => !TREE_IGNORED.has(d.name))
      .sort((a, b) => (Number(b.isDir) - Number(a.isDir)) || a.name.localeCompare(b.name));
    for (const d of dirents) {
      const childAbs = d.path || joinAnyPath(abs, d.name);
      const childRel = rel ? rel + '/' + d.name : d.name;
      const isDir = d.isDir && !d.isSymlink;
      if (skipped < offset) {
        // 跳过阶段目录仍要下钻，保证跨页 DFS 顺序一致
        skipped++;
        if (isDir) await walk(childAbs, childRel, depth + 1);
        continue;
      }
      if (entries.length >= limit) { hasMore = true; return; }
      entries.push({ name: d.name, relPath: childRel, isDir, size: d.size ?? 0 });
      if (isDir) await walk(childAbs, childRel, depth + 1);
    }
  };
  await walk(root, '', 1);

  res.json({ root, entries, hasMore });
});

// ============================================================================
// 代码模式（IDE）文件面：读/写/新建/重命名/删除/内容搜索/在资源管理器中显示
// 与 /tree 共用 TREE_IGNORED；路径必须绝对路径，目录操作同样防穿越。
// ============================================================================

/** 把入参解析为绝对路径；空串 → 400 */
function toAbs(p: unknown): string | null {
  if (typeof p !== 'string' || !p.trim()) return null;
  const raw = p.trim();
  if (inDeviceFilesystem()) return resolveAnyPath(raw, currentDeviceExecution()?.workspaceDir);
  return path.resolve(raw);
}

/** 单文件二进制探测：读前 8KB，出现 NUL 即视为二进制 */
// ★ 二进制判定只有一处实现（shared.looksBinaryBytes）：这里此前是"含 NUL 即二进制"的
//   简版副本，正是它把 UTF-16 文本判成二进制（2026-10-21 实测 UTF-16LE 文件无法在编辑器打开）。
function looksBinary(buf: Buffer): boolean {
  return looksBinaryBytes(new Uint8Array(buf));
}

const TEXT_EXT = new Set([
  'txt', 'md', 'markdown', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf',
  'properties', 'env', 'xml', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'js', 'jsx',
  'mjs', 'cjs', 'ts', 'tsx', 'vue', 'svelte', 'py', 'pyw', 'java', 'kt', 'kts', 'go', 'rs',
  'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'rb', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd',
  'sql', 'gradle', 'gitignore', 'dockerfile', 'makefile', 'lua', 'r', 'scala', 'swift', 'dart',
]);

/** 根据扩展名判断是否为文本文件（未知扩展名回退二进制探测） */
function isTextFile(filePath: string, buf: Buffer): boolean {
  const ext = extnameAnyPath(filePath).slice(1).toLowerCase();
  if (TEXT_EXT.has(ext)) return !looksBinary(buf);
  return !looksBinary(buf);
}

// GET /api/workspace/symbols?path=xxx —— 单文件符号表（@ 符号引用，P2-1）
// 用 core 的 AST 解析（TypeScript Compiler API 可用即精确；不可用返回空表，前端自然不显示）。
// 结果按 (path, mtime, size) 内存缓存 —— 输入法级联触发 @ 浮层时的重复请求零开销。
const symbolCache = new Map<string, { mtimeMs: number; size: number; decls: Array<{ name: string; line: number; kind: string; signature: string }> }>();
router.get('/symbols', async (req, res) => {
  const abs = toAbs(req.query.path);
  if (!abs) return res.status(400).json({ error: '缺少 path 参数' });
  try {
    const st = await statPath(abs);
    if (!st) return res.status(404).json({ error: '读取失败：文件不存在' });
    if (st.isDir) return res.status(400).json({ error: '目标是目录' });
    if (st.size > 1024 * 1024) return res.json({ path: abs, decls: [] }); // 超大文件不做符号解析
    const cached = symbolCache.get(abs);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return res.json({ path: abs, decls: cached.decls });
    }
    const buf = await readBytes(abs);
    if (!isTextFile(abs, buf)) return res.json({ path: abs, decls: [] });
    void (async () => {
      try {
        const { tryParseAst } = await import('@yan-zhi/core');
        const ext = extnameAnyPath(abs).slice(1).toLowerCase();
        const ast = await tryParseAst(buf.toString('utf8'), abs, ext);
        const decls = (ast?.decls || [])
          .filter((d) => d.kind !== 'const' || d.exported) // 局部常量不进符号菜单（噪音）
          .slice(0, 200)
          .map((d) => ({ name: d.name, line: d.line, kind: d.kind, signature: d.signature }));
        symbolCache.set(abs, { mtimeMs: st.mtimeMs, size: st.size, decls });
      } catch { /* 解析失败 → 空表，前端自然不显示 */ }
    })();
    // 首次请求先回空表（异步解析完成后第二次查询命中缓存）—— @ 浮层的节流拉取天然容忍
    return res.json({ path: abs, decls: cached?.decls || [] });
  } catch (err) {
    return res.status(404).json({ error: `读取失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// GET /api/workspace/file?path=xxx —— 读取文本文件内容
router.get('/file', async (req, res) => {
  const abs = toAbs(req.query.path);
  if (!abs) return res.status(400).json({ error: '缺少 path 参数' });
  try {
    const st = await statPath(abs);
    if (!st) return res.status(404).json({ error: '读取失败：文件不存在' });
    if (st.isDir) return res.status(400).json({ error: '目标是目录，不是文件' });
    if (st.size > 8 * 1024 * 1024) return res.status(413).json({ error: '文件超过 8MB，代码编辑器暂不支持打开' });
    const buf = await readBytes(abs);
    if (!isTextFile(abs, buf)) return res.status(415).json({ error: '二进制文件，无法在编辑器中打开' });
    // ★ 不能 `buf.toString('utf8')`（2026-10-21 修）：GBK/ANSI 文件在编辑器里会整篇乱码，
    //   而且用户完全不知道是"编码不对"还是"文件坏了"。走统一识别器，并把编码回给前端显示。
    const decoded = decodeTextBytes(new Uint8Array(buf));
    res.json({
      path: abs,
      name: basenameAnyPath(abs),
      content: decoded.text,
      encoding: decoded.encoding,
      encodingLabel: encodingLabel(decoded.encoding),
      size: st.size,
      mtime: st.mtimeMs,
    });
  } catch (err) {
    res.status(404).json({ error: `读取失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// PUT /api/workspace/file  { path, content } —— 写回文件（自动按原换行风格）
router.put('/file', async (req, res) => {
  const abs = toAbs(req.body?.path);
  const content = req.body?.content;
  if (!abs) return res.status(400).json({ error: '缺少 path 参数' });
  if (typeof content !== 'string') return res.status(400).json({ error: 'content 必须是字符串' });
  try {
    // 传了 encoding 就按它写（"另存为编码"）；不传则保持文件原编码（默认，也是安全默认）
    const wanted = typeof req.body?.encoding === 'string' ? resolveEncodingName(req.body.encoding) : null;
    const encoding = wanted
      ? await writeTextAsEncoding(abs, content, wanted)
      : await writeTextFilePreservingEncodingAsync(abs, content);
    const label = encodingLabel(encoding);
    const st = await statPath(abs);
    res.json({ ok: true, path: abs, size: st?.size ?? 0, encoding, encodingLabel: label, mtime: st?.mtimeMs ?? 0 });
  } catch (err) {
    res.status(500).json({ error: `保存失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// POST /api/workspace/file/reencode  { path, to } —— 把文件**转码**成目标编码（原地）
//
// ★ 与 PUT 的区别（2026-10-21）：PUT 是"保存编辑器内容"（默认保持原编码，绝不动编码），
//   本端点是用户**显式要求换编码**。两者都走无损校验：
//   目标编码表示不了的字符 → 400 并说明，绝不静默写成 '?'。
router.post('/file/reencode', async (req, res) => {
  const abs = toAbs(req.body?.path);
  const to = resolveEncodingName(String(req.body?.to || ''));
  if (!abs) return res.status(400).json({ error: '缺少 path 参数' });
  if (!to) return res.status(400).json({ error: `不支持的目标编码 "${req.body?.to}"` });
  try {
    const st = await statPath(abs);
    if (!st) return res.status(404).json({ error: '文件不存在' });
    if (st.isDir) return res.status(400).json({ error: '目标是目录，不是文件' });
    const buf = await readBytes(abs);
    if (!isTextFile(abs, buf)) return res.status(415).json({ error: '二进制文件不支持转码' });
    const decoded = decodeTextBytes(new Uint8Array(buf));
    if (decoded.text.includes('\ufffd')) {
      return res.status(400).json({ error: '按识别出的编码解码仍有替换符（文件可能损坏或编码特殊），请先确认源编码' });
    }
    const encoded = encodeTextBytes(decoded.text, to, { withBom: Boolean(decoded.bom) && decoded.encoding === to });
    // 无损校验：编码后再解回来必须逐字相同
    const back = decodeAsStrict(encoded, to);
    if (back !== decoded.text) {
      return res.status(400).json({
        error: `${encodingLabel(to)} 无法无损表示该文件的内容（有字符会被写成 ?），未做任何修改`,
      });
    }
    // 走适配器写入：它会顺手清掉"原编码"缓存，避免后续工具按旧编码写回
    await platformFs().writeFileBase64(abs, Buffer.from(encoded).toString('base64'));
    const after = await statPath(abs);
    res.json({
      ok: true,
      path: abs,
      from: decoded.encoding,
      fromLabel: encodingLabel(decoded.encoding),
      encoding: to,
      encodingLabel: encodingLabel(to),
      bytes: encoded.length,
      mtime: after?.mtimeMs ?? 0,
    });
  } catch (err) {
    res.status(500).json({ error: `转码失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

/** 按指定编码写入（PUT 带 encoding 时用），返回实际编码 */
async function writeTextAsEncoding(filePath: string, content: string, to: TextEncoding): Promise<TextEncoding> {
  const decoded = decodeTextBytes(new Uint8Array(await readBytes(filePath)));
  const encoded = encodeTextBytes(content, to, { withBom: Boolean(decoded.bom) && decoded.encoding === to });
  if (decodeAsStrict(encoded, to) !== content) {
    throw new Error(`${encodingLabel(to)} 无法无损表示当前内容（有字符会被写成 ?）`);
  }
  await platformFs().writeFileBase64(filePath, Buffer.from(encoded).toString('base64'));
  return to;
}

/** 用指定编码解回文本（无损校验用；解不动返回 null） */
function decodeAsStrict(bytes: Uint8Array, enc: TextEncoding): string | null {
  return decodeTextBytesAs(bytes, enc);
}

// ============================================================================
// 外部文件导入（办公工作台「拖入文件上传」）
// POST /api/workspace/upload  { dir, files: [{ name, base64 }] }
// 与 /conversations/:id/files/upload 同一套口径（仓库既有先例，免引入 multipart 依赖）：
// 前端把 File 读成 base64 一次提交，服务端逐条落盘，重名自动加序号，逐条回报成功/失败。
// ============================================================================
const UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
const UPLOAD_MAX_FILES = 50;

/** 上传允许的根：全局工作目录 ∪ 本用户允许根（本路由未挂 authMiddleware，至少受工作目录约束） */
function uploadRoots(req: { user?: { userId?: string } }): string[] {
  const roots: string[] = [];
  const gw = (serverState.workspaceDir || '').trim();
  if (gw) roots.push(gw);
  const uid = req.user?.userId;
  if (uid && uid !== 'guest') {
    try { roots.push(...allowedRootsForUser(uid)); } catch { /* 用户根解析失败不阻断 */ }
  }
  return roots.filter(Boolean);
}

/** 上传文件名清洗：去掉路径分隔与 Windows 非法字符，只保留基名（防目录穿越） */
function safeUploadName(raw: unknown): string {
  return String(raw || '')
    .replace(/[\\/]/g, '_')
    .replace(/\.\./g, '_')
    .replace(/[<>:"|?*\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 180);
}

/** 同名时生成「名称 (2).ext」，绝不覆盖目录里已有的同名文件 */
async function uploadAvailablePath(dir: string, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let candidate = joinAnyPath(dir, name);
  let n = 2;
  while (await platformFs().exists(candidate).catch(() => false) && n < 1000) {
    candidate = joinAnyPath(dir, `${stem} (${n})${ext}`);
    n += 1;
  }
  return candidate;
}

router.post('/upload', async (req, res) => {
  const dirRaw = typeof req.body?.dir === 'string' ? req.body.dir.trim() : '';
  const files = Array.isArray(req.body?.files) ? req.body.files : (req.body?.name ? [req.body] : []);
  if (!dirRaw) return res.status(400).json({ error: '缺少 dir 参数' });
  if (!files.length) return res.status(400).json({ error: '缺少 files 参数' });
  if (files.length > UPLOAD_MAX_FILES) return res.status(400).json({ error: `一次最多上传 ${UPLOAD_MAX_FILES} 个文件` });

  const dir = inDeviceFilesystem()
    ? resolveAnyPath(dirRaw, currentDeviceExecution()?.workspaceDir)
    : path.resolve(dirRaw);
  const roots = inDeviceFilesystem() ? [] : uploadRoots(req as { user?: { userId?: string } });
  if (!inDeviceFilesystem() && !roots.some((r) => isWithinRoot(dir, r))) {
    return res.status(403).json({ error: '目标目录不在允许范围内' });
  }
  try {
    if (!(await statPath(dir))?.isDir) return res.status(400).json({ error: '目标不是目录' });
  } catch {
    return res.status(404).json({ error: '目标目录不存在' });
  }

  const saved: Array<{ name: string; path: string; size: number }> = [];
  const failed: Array<{ name: string; error: string }> = [];
  for (const f of files as Array<{ name?: unknown; base64?: unknown }>) {
    const rawName = typeof f?.name === 'string' ? f.name : '';
    const name = safeUploadName(rawName);
    if (!name) { failed.push({ name: rawName || '(未命名)', error: '文件名非法' }); continue; }
    if (typeof f?.base64 !== 'string' || !f.base64) { failed.push({ name, error: '缺少文件内容' }); continue; }
    let buf: Buffer;
    try { buf = Buffer.from(f.base64, 'base64'); } catch { failed.push({ name, error: '内容解码失败' }); continue; }
    if (buf.length === 0) { failed.push({ name, error: '文件为空' }); continue; }
    if (buf.length > UPLOAD_MAX_BYTES) { failed.push({ name, error: `超过 ${UPLOAD_MAX_BYTES / 1024 / 1024}MB 上限` }); continue; }
    try {
      const target = await uploadAvailablePath(dir, name);
      if (!inDeviceFilesystem() && !isAllowedPathHelper(target, roots)) {
        failed.push({ name, error: '目标路径不在允许范围内' });
        continue;
      }
      await platformFs().writeFileBase64(target, buf.toString('base64'));
      saved.push({ name: basenameAnyPath(target), path: target, size: buf.length });
    } catch (e) {
      failed.push({ name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  res.json({ ok: failed.length === 0, dir, saved, failed });
});

/** 目标路径也必须在允许根内（name 清洗后理论上仍在 dir 内，这里再兜一次） */
function isAllowedPathHelper(target: string, roots: string[]): boolean {
  return roots.some((r) => isWithinRoot(target, r));
}

// POST /api/workspace/mkdir  { path } —— 新建目录（含父级）
router.post('/mkdir', async (req, res) => {
  const abs = toAbs(req.body?.path);
  if (!abs) return res.status(400).json({ error: '缺少 path 参数' });
  try {
    await platformFs().mkdir(abs);
    res.json({ ok: true, path: abs });
  } catch (err) {
    res.status(500).json({ error: `创建失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// POST /api/workspace/create  { path, isDir? } —— 新建空文件 / 目录
router.post('/create', async (req, res) => {
  const abs = toAbs(req.body?.path);
  if (!abs) return res.status(400).json({ error: '缺少 path 参数' });
  const isDir = req.body?.isDir === true;
  try {
    if (await platformFs().exists(abs).catch(() => false)) return res.status(409).json({ error: '目标已存在' });
    if (isDir) await platformFs().mkdir(abs);
    else {
      const parent = dirnameAnyPath(abs);
      if (!(await platformFs().exists(parent).catch(() => false))) await platformFs().mkdir(parent);
      await platformFs().writeFile(abs, '');
    }
    res.json({ ok: true, path: abs, isDir });
  } catch (err) {
    res.status(500).json({ error: `创建失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// POST /api/workspace/rename  { from, to } —— 重命名 / 移动
router.post('/rename', async (req, res) => {
  const from = toAbs(req.body?.from);
  const to = toAbs(req.body?.to);
  if (!from || !to) return res.status(400).json({ error: '缺少 from / to 参数' });
  if (from === to) return res.json({ ok: true, path: to });
  if (await platformFs().exists(to).catch(() => false)) return res.status(409).json({ error: '目标已存在' });
  try {
    if (!platformFs().rename) throw new Error('当前平台不支持重命名');
    await platformFs().rename!(from, to);
    res.json({ ok: true, path: to });
  } catch (err) {
    res.status(500).json({ error: `重命名失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// POST /api/workspace/copy  { from, to } —— 复制文件 / 目录（办公工作台「复制一份」）
router.post('/copy', async (req, res) => {
  const from = toAbs(req.body?.from);
  const to = toAbs(req.body?.to);
  if (!from || !to) return res.status(400).json({ error: '缺少 from / to 参数' });
  if (from === to) return res.status(400).json({ error: '源与目标相同' });
  if (!(await platformFs().exists(from).catch(() => false))) return res.status(404).json({ error: '源文件不存在' });
  if (await platformFs().exists(to).catch(() => false)) return res.status(409).json({ error: '目标已存在' });
  try {
    if (!platformFs().copy) throw new Error('当前平台不支持复制');
    await platformFs().copy!(from, to);
    res.json({ ok: true, path: to });
  } catch (err) {
    res.status(500).json({ error: `复制失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// POST /api/workspace/delete  { path, confirm } —— 删除文件 / 递归删除目录
// ★ 2026-12-27：只能删除属于当前用户的文件（多用户/网络版越权一律 403），
//   且删除自己的文件必须显式带 confirm: true（前端弹窗确认后携带）。
router.post('/delete', async (req, res) => {
  const abs = toAbs(req.body?.path);
  if (!abs) return res.status(400).json({ error: '缺少 path 参数' });
  if (abs === dirnameAnyPath(abs)) return res.status(400).json({ error: '拒绝删除磁盘根目录' });
  if (inDeviceFilesystem()) {
    const deviceRoot = currentDeviceExecution()?.workspaceDir || '';
    if (!deviceRoot || !isWithinAnyRoot(abs, deviceRoot)) {
      return res.status(403).json({ error: '只能删除当前用户工作区内的文件', code: 'DELETE_NOT_OWNER' });
    }
  } else if (getAuthMode() === 'multi') {
    const uid = String(req.user?.userId || '');
    const profile = currentRequestExecutionProfile() || getExecutionProfile();
    const roots = allowedRootsForUser(uid, profile);
    if (!roots.some((root) => isWithinRoot(abs, root))) {
      return res.status(403).json({ error: '无权删除不属于当前用户的文件', code: 'DELETE_NOT_OWNER' });
    }
  }
  if (req.body?.confirm !== true) {
    return res.status(428).json({ error: '删除文件需要确认，请携带 confirm: true 重试', code: 'DELETE_CONFIRM_REQUIRED' });
  }
  try {
    await platformFs().remove(abs);
    res.json({ ok: true, path: abs });
  } catch (err) {
    res.status(500).json({ error: `删除失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// POST /api/workspace/reveal  { path } —— 在系统文件管理器中显示（Windows  explorer /select,）
router.post('/reveal', async (req, res) => {
  const abs = toAbs(req.body?.path);
  if (!abs) return res.status(400).json({ error: '缺少 path 参数' });
  try {
    if (!platformFs().reveal) throw new Error('当前平台不支持在文件管理器中显示');
    await platformFs().reveal!(abs);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: `打开失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// ===== 文件内容搜索（IDE 左栏搜索面板）=====
// GET /api/workspace/search?dir=&sub=&q=&include=&caseSensitive=0&wholeWord=0&regex=0&maxResults=500
// 逐目录 DFS，跳过 TREE_IGNORED 与二进制，单文件上限 2MB，命中行截断到 220 字符。
// sub：相对 dir 的子目录（留空=整项目）；命中 relPath 始终相对项目根 dir，便于前端定位/打开。
const SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024;
const SEARCH_MAX_DEPTH = 14;

interface SearchHit { file: string; relPath: string; line: number; column: number; preview: string }

router.get('/search', async (req, res) => {
  const dir = typeof req.query.dir === 'string' ? req.query.dir.trim() : '';
  const sub = typeof req.query.sub === 'string' ? req.query.sub.trim() : '';
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  if (!dir) return res.status(400).json({ error: '缺少 dir 参数' });
  const resolveDir = (raw: string) => inDeviceFilesystem()
    ? resolveAnyPath(raw, currentDeviceExecution()?.workspaceDir)
    : path.resolve(raw);
  if (!q) return res.json({ root: resolveDir(dir), hits: [], truncated: false, scanned: 0 });

  let root: string;
  try {
    root = resolveDir(dir);
    if (!(await statPath(root))?.isDir) return res.status(400).json({ error: '不是目录' });
  } catch {
    return res.status(404).json({ error: '目录不存在或不可访问' });
  }

  // ===== 范围（sub）：必须以 root 为根的子目录，防目录穿越 =====
  let searchRoot = root;
  let baseRel = '';
  if (sub) {
    const resolved = resolveAnyPath(sub, root);
    if (!isWithinAnyRoot(resolved, root)) {
      return res.status(400).json({ error: '搜索范围超出项目根目录' });
    }
    try {
      if (!(await statPath(resolved))?.isDir) return res.status(400).json({ error: '搜索范围不是目录' });
    } catch {
      return res.status(404).json({ error: '搜索范围目录不存在或不可访问' });
    }
    searchRoot = resolved;
    baseRel = sub;
  }

  const include = typeof req.query.include === 'string' && req.query.include.trim() ? req.query.include.trim() : '';
  const caseSensitive = String(req.query.caseSensitive ?? '') === '1';
  const wholeWord = String(req.query.wholeWord ?? '') === '1';
  const useRegex = String(req.query.regex ?? '') === '1';
  const maxResults = Math.min(Math.max(parseInt(String(req.query.maxResults ?? ''), 10) || 500, 1), 5000);

  // 匹配器：正则模式先编译，失败直接回 400（避免静默搜不到）
  let matcher: RegExp;
  try {
    if (useRegex) matcher = new RegExp(q, caseSensitive ? '' : 'i');
    else {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      matcher = new RegExp(`${wholeWord ? '\\b' : ''}${escaped}${wholeWord ? '\\b' : ''}`, caseSensitive ? '' : 'gi');
    }
  } catch (err) {
    return res.status(400).json({ error: `搜索表达式无效：${err instanceof Error ? err.message : String(err)}` });
  }
  // include 支持逗号分隔的 glob-ish 后缀过滤，如 "*.ts,*.vue" 或 "ts,vue"
  const includeExts = include
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/^\*\./, '').replace(/^\./, ''))
    .filter(Boolean);

  const hits: SearchHit[] = [];
  let truncated = false;
  let scanned = 0;

  const walk = async (abs: string, rel: string, depth: number): Promise<void> => {
    if (truncated || depth > SEARCH_MAX_DEPTH) return;
    const dirents = await listChildren(abs);
    for (const d of dirents) {
      if (truncated) return;
      if (TREE_IGNORED.has(d.name)) continue;
      const childAbs = d.path || joinAnyPath(abs, d.name);
      const childRel = rel ? rel + '/' + d.name : d.name;
      if (d.isDir && !d.isSymlink) { await walk(childAbs, childRel, depth + 1); continue; }
      if (d.isSymlink) continue; // 不把符号链接目标内容带入项目搜索
      if (includeExts.length && !includeExts.includes(extnameAnyPath(d.name).slice(1).toLowerCase())) continue;
      const size = d.size ?? 0;
      if (size === 0 || size > SEARCH_MAX_FILE_BYTES) continue;
      let buf: Buffer;
      try { buf = await readBytes(childAbs); } catch { continue; }
      if (looksBinary(buf)) continue;
      scanned++;
      const text = buf.toString('utf8');
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        matcher.lastIndex = 0;
        const m = matcher.exec(lines[i]);
        if (!m) continue;
        hits.push({
          file: childAbs,
          relPath: childRel,
          line: i + 1,
          column: m.index + 1,
          preview: lines[i].trim().slice(0, 220),
        });
        if (!useRegex && !wholeWord) matcher.lastIndex = 0;
        if (hits.length >= maxResults) { truncated = true; return; }
      }
    }
  };
  await walk(searchRoot, baseRel, 1);

  res.json({ root: resolveDir(dir), query: q, hits, truncated, scanned });
});

// GET /api/workspace/stat?path= —— 单条路径的存在性/类型（前端校验用）
router.get('/stat', async (req, res) => {
  const abs = toAbs(req.query.path);
  if (!abs) return res.status(400).json({ error: '缺少 path 参数' });
  try {
    const st = await statPath(abs);
    if (!st) {
      res.json({ path: abs, exists: false, isDir: false, size: 0, mtime: 0 });
      return;
    }
    res.json({ path: abs, exists: true, isDir: st.isDir, size: st.size, mtime: st.mtimeMs });
  } catch {
    res.json({ path: abs, exists: false, isDir: false, size: 0, mtime: 0 });
  }
});

// ===== 模型文件修改：列表 / 内容 / 应用 / 回退 / 忽略 =====
// file_change 由 llm-task-manager 在 file_write / file_edit 落盘前后写入快照，
// 前端据此在编辑器里展示「模型已修改此文件」提示条 + Diff 对比 + 应用 / 回退。
const CHANGES_LIST_MAX = 500;

// GET /api/workspace/changes?dir= —— 目录下所有待处理（pending）的模型修改，按路径合并取最新一条
router.get('/changes', (req, res) => {
  const userId = req.user!.userId;
  const dir = typeof req.query.dir === 'string' ? req.query.dir.trim().replace(/[\\/]+$/, '') : '';
  if (!dir) return res.status(400).json({ error: '缺少 dir 参数' });
  let rows: any[] = [];
  try {
    rows = db.prepare(
      "SELECT id, path, tool, created_at FROM file_change WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 2000",
    ).all(userId) as any[];
  } catch { rows = []; }
  const under = rows.filter((r) => {
    const p = String(r.path || '').replace(/[\\/]+$/, '');
    return inDeviceFilesystem() ? isWithinAnyRoot(p, dir) : isWithinRoot(p, dir);
  });
  const byPath = new Map<string, { id: string; path: string; tool: string; createdAt: number; count: number }>();
  for (const r of under) {
    const e = byPath.get(r.path);
    if (e) e.count++;
    else byPath.set(r.path, { id: r.id, path: r.path, tool: r.tool, createdAt: r.created_at, count: 1 });
  }
  const items = [...byPath.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, CHANGES_LIST_MAX);
  res.json({ items });
});

// GET /api/workspace/changes/content?id= —— 单条快照的前后完整内容（Diff 视图用）
router.get('/changes/content', (req, res) => {
  const userId = req.user!.userId;
  const id = String(req.query.id || '');
  const row = id
    ? db.prepare(
      'SELECT path, before_content, after_content, tool, created_at FROM file_change WHERE id = ? AND user_id = ?',
    ).get(id, userId) as any
    : null;
  if (!row) return res.status(404).json({ error: '记录不存在' });
  res.json({ path: row.path, tool: row.tool, createdAt: row.created_at, before: row.before_content ?? null, after: row.after_content ?? null });
});

// GET /api/workspace/changes/latest?conversationId=&path= —— 会话内某路径的最新 pending 快照
// ★ 用途：聊天流内嵌 diff 卡片（ChatFileChangeCard）。卡片手里只有「工具结果文本里的路径」，
//   不知道 file_change 的 id —— 由后端按会话+路径反查（斜杠方向归一化后比对），把 before/after
//   一并带回，卡片一次请求就能渲染 diff 与「应用/回退」按钮，不用先查列表再查内容。
router.get('/changes/latest', (req, res) => {
  const userId = req.user!.userId;
  const conversationId = String(req.query.conversationId || '');
  const rawPath = String(req.query.path || '').trim();
  if (!conversationId || !rawPath) return res.status(400).json({ error: '缺少 conversationId 或 path 参数' });
  const norm = (s: string) => s.split('\\').join('/').replace(/\/+$/, '');
  const target = norm(rawPath);
  let rows: any[] = [];
  try {
    rows = db.prepare(
      "SELECT id, path, tool, before_content, after_content, created_at FROM file_change WHERE user_id = ? AND conversation_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 500",
    ).all(userId, conversationId) as any[];
  } catch { rows = []; }
  const hit = rows.find((r) => norm(String(r.path || '')) === target);
  if (!hit) return res.status(404).json({ error: '未找到该文件的待处理修改' });
  res.json({
    id: hit.id,
    path: hit.path,
    tool: hit.tool,
    createdAt: hit.created_at,
    before: hit.before_content ?? null,
    after: hit.after_content ?? null,
    count: rows.filter((r) => norm(String(r.path || '')) === target).length,
  });
});

// GET /api/workspace/changes/summary?conversationId=&taskId= —— 本会话/本任务的改动汇总
//
// ★★★ 为什么需要（2026-10-21 用户实报）：「开发模式修改文件最后不会统计修改了哪些文件、
//   哪些内容，人工可以回退确认，就像 trae 一样」。此前只有**逐条工具卡片**（ChatFileChangeCard），
//   任务跑完 N 步之后，用户要自己一屏屏翻聊天记录才知道模型到底动了哪些文件。
//   ⇒ 按路径聚合 pending 快照：文件数 / 写入次数 / 最近一次时间 + 可回退的 id。
//   内容（before/after）不在这里返回 —— 大文件会把响应撑爆，展开某一行时再走 /changes/content。
router.get('/changes/summary', (req, res) => {
  const userId = req.user!.userId;
  const conversationId = String(req.query.conversationId || '').trim();
  const taskId = String(req.query.taskId || '').trim();
  if (!conversationId && !taskId) {
    return res.status(400).json({ error: '缺少 conversationId 或 taskId 参数' });
  }
  let rows: any[] = [];
  try {
    rows = (taskId
      ? db.prepare("SELECT id, path, tool, created_at FROM file_change WHERE user_id = ? AND task_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 2000").all(userId, taskId)
      : db.prepare("SELECT id, path, tool, created_at FROM file_change WHERE user_id = ? AND conversation_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 2000").all(userId, conversationId)) as any[];
  } catch { rows = []; }

  const norm = (s: string) => String(s || '').split('\\').join('/').replace(/\/+$/, '');
  const byPath = new Map<string, {
    id: string; path: string; tool: string; writes: number; firstAt: number; lastAt: number;
  }>();
  for (const r of rows) {
    // 会话产物目录（.yan-zhi/tasks/<id>/intermediate）是智能体自己的草稿，不是用户的代码改动
    if (/[\\/]\.yan-zhi[\\/]/.test(String(r.path || ''))) continue;
    const key = norm(r.path);
    const at = Number(r.created_at) || 0;
    const hit = byPath.get(key);
    if (hit) {
      hit.writes += 1;
      hit.lastAt = Math.max(hit.lastAt, at);
      hit.firstAt = Math.min(hit.firstAt, at);
      // id 保留**最新**一条：SQL 已按 created_at DESC 排序，首见即最新（不要在这里覆盖）
    } else {
      byPath.set(key, { id: r.id, path: r.path, tool: r.tool, writes: 1, firstAt: at, lastAt: at });
    }
  }
  const items = [...byPath.values()].sort((a, b) => b.lastAt - a.lastAt);

  // 行数统计（2026-10-21 用户：「聊天框只是有文件路径，修改行数」）：
  // 只对聚合后每个文件的**最新一条**快照读 before/after 全文 —— 文件数一般是个位到几十，
  // 一次性把所有快照正文塞进 SELECT 才会把响应撑爆（正文一律不进响应，行数在这里算完就丢）。
  let totalAdded = 0;
  let totalDeleted = 0;
  let statStmt: any = null;
  try { statStmt = db.prepare('SELECT before_content, after_content FROM file_change WHERE id = ? AND user_id = ?'); } catch { statStmt = null; }
  for (const it of items as Array<Record<string, unknown>>) {
    let stat = { added: 0, deleted: 0, truncated: false };
    try {
      const row = statStmt?.get(it.id, userId) as { before_content?: string | null; after_content?: string | null } | undefined;
      // before 为 NULL = 新建文件（'' 起算，全部算新增，对齐 git）
      stat = diffStatLines(row?.before_content ?? '', row?.after_content ?? '');
    } catch { /* 读不到就不给行数，清单本身照常展示 */ }
    it.added = stat.added;
    it.deleted = stat.deleted;
    it.truncated = stat.truncated;
    totalAdded += stat.added;
    totalDeleted += stat.deleted;
  }

  res.json({ items, totalFiles: items.length, totalWrites: rows.length, totalAdded, totalDeleted });
});

// GET /api/workspace/changes/task/:taskId/diff —— 整任务级「可渲染」diff（P2 主线补丁）
//
// ★ 与 /changes/summary 的分工（两者不合并）：
//   · /changes/summary 只给**统计**（文件数 / 写入次数 / ±行数），正文一律不出 —— 列表页用它，
//     避免把几十个文件的全文塞进一次响应；
//   · 本端点给**完整 before/after 文本**（用户方案里「任务跑完后整体 review」的素材），
//     行数用 diffStatLines 现算。前端一次请求就能渲染整任务 diff，不必逐文件调
//     /changes/content（那是 N 次串行请求，长任务下会把浏览器拖住）。
// ★ 快照口径：按路径取**最新**一条 pending — 同一文件被多次编辑时，最后态才是 review 对象；
//   与 /changes/summary 的按路径聚合口径一致。`.yan-zhi` 产物目录是智能体自己的草稿，不算用户改动。
// ★ 体积护栏（用户方案 5.7）：单文件 before/after 任一 > 1MB → 只给 {path, changeId, sizeTooLarge:true}
//   （前端按需再走 /changes/content）；累计正文 > 48MB 就停止返回剩余文件并置 truncated，
//   防止一次任务改了几百个大文件时把响应/内存撑爆。
const TASK_DIFF_FILE_MAX_BYTES = 1024 * 1024;
const TASK_DIFF_TOTAL_MAX_BYTES = 48 * 1024 * 1024;
const TASK_DIFF_MAX_FILES = 500;

router.get('/changes/task/:taskId/diff', (req, res) => {
  const userId = req.user!.userId;
  const taskId = String(req.params.taskId || '').trim();
  if (!taskId) return res.status(400).json({ error: '缺少 taskId' });
  const norm = (s: string) => String(s || '').split('\\').join('/').replace(/\/+$/, '');

  // 先只取 id+path 做去重，避免一次性把所有正文读进内存（正文在下面按需逐条取）
  let rows: Array<{ id: string; path: string }> = [];
  try {
    rows = db
      .prepare("SELECT id, path FROM file_change WHERE user_id = ? AND task_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 2000")
      .all(userId, taskId) as Array<{ id: string; path: string }>;
  } catch {
    rows = [];
  }

  const byPath = new Map<string, { id: string; path: string }>();
  let truncated = rows.length >= 2000;
  for (const r of rows) {
    const key = norm(r.path);
    if (!key) continue;
    if (/[\\/]\.yan-zhi[\\/]/.test(String(r.path || ''))) continue;
    if (byPath.has(key)) continue;
    if (byPath.size >= TASK_DIFF_MAX_FILES) {
      truncated = true;
      break;
    }
    byPath.set(key, r);
  }

  const items: Array<Record<string, unknown>> = [];
  let totalAdded = 0;
  let totalDeleted = 0;
  let includedBytes = 0;
  let contentStmt: any = null;
  try {
    contentStmt = db.prepare('SELECT before_content, after_content FROM file_change WHERE id = ? AND user_id = ?');
  } catch {
    contentStmt = null;
  }

  for (const r of byPath.values()) {
    let row: { before_content?: string | null; after_content?: string | null } | undefined;
    try {
      row = contentStmt?.get(r.id, userId) as { before_content?: string | null; after_content?: string | null } | undefined;
    } catch {
      row = undefined;
    }
    if (!row) continue;
    // before 为 NULL = 新建文件（从 '' 起算，对齐 git / /changes/summary 的口径）
    const beforeText = row.before_content ?? '';
    const afterText = row.after_content ?? '';
    const beforeBytes = Buffer.byteLength(beforeText, 'utf8');
    const afterBytes = Buffer.byteLength(afterText, 'utf8');
    if (beforeBytes > TASK_DIFF_FILE_MAX_BYTES || afterBytes > TASK_DIFF_FILE_MAX_BYTES) {
      items.push({ path: r.path, changeId: r.id, sizeTooLarge: true });
      continue;
    }
    if (includedBytes + beforeBytes + afterBytes > TASK_DIFF_TOTAL_MAX_BYTES) {
      truncated = true;
      continue;
    }
    includedBytes += beforeBytes + afterBytes;
    const stat = diffStatLines(beforeText, afterText);
    items.push({
      path: r.path,
      changeId: r.id,
      status: row.before_content == null ? 'added' : row.after_content == null ? 'deleted' : 'modified',
      before: beforeText,
      after: afterText,
      added: stat.added,
      deleted: stat.deleted,
      truncated: stat.truncated,
    });
    totalAdded += stat.added;
    totalDeleted += stat.deleted;
  }

  res.json({
    taskId,
    items,
    summary: { files: byPath.size, added: totalAdded, deleted: totalDeleted },
    truncated,
  });
});

/** 同路径的所有 pending 记录统一置为某状态（回退/应用是文件级操作，历史链一并收口） */
function markChange(id: string, status: string, userId: string): any {
  const row = db.prepare('SELECT id, path FROM file_change WHERE id = ? AND user_id = ?').get(id, userId) as any;
  if (!row) return null;
  db.prepare("UPDATE file_change SET status = ? WHERE user_id = ? AND path = ? AND status = 'pending'")
    .run(status, userId, row.path);
  return db.prepare('SELECT id, path, status FROM file_change WHERE id = ? AND user_id = ?').get(id, userId);
}

// POST /api/workspace/changes/:id/apply —— 以快照 after_content 覆盖磁盘（接受模型修改）
router.post('/changes/:id/apply', async (req, res) => {
  const userId = req.user!.userId;
  const row = db.prepare(
    'SELECT id, path, after_content FROM file_change WHERE id = ? AND user_id = ?',
  ).get(req.params.id, userId) as any;
  if (!row) return res.status(404).json({ error: '记录不存在' });
  if (row.after_content == null) return res.status(400).json({ error: '该记录没有可应用的内容' });
  try {
    await platformFs().mkdir(dirnameAnyPath(row.path));
    await writeTextFilePreservingEncodingAsync(row.path, row.after_content);
  } catch (e) {
    return res.status(500).json({ error: (e as Error).message });
  }
  res.json({ item: markChange(row.id, 'applied', userId) });
});

// POST /api/workspace/changes/:id/apply-hunks —— hunk 级选择性接受（P2-2）
// body: { hunks: [{ newStart, newEnd }] }（新文件 1-based 行号区间，来自 DiffBody 的 hunk 坐标）
// 语义：选中的 hunk 套用 after，未选中的部分回退 before。
// ★ 前提：盘上当前内容必须等于 after_content（用户手改过 → 409，走整文件审查，不猜）；
//   新建文件（before 为空）不支持部分接受（400）。
router.post('/changes/:id/apply-hunks', async (req, res) => {
  const userId = req.user!.userId;
  const row = db.prepare(
    'SELECT id, path, before_content, after_content FROM file_change WHERE id = ? AND user_id = ?',
  ).get(req.params.id, userId) as any;
  if (!row) return res.status(404).json({ error: '记录不存在' });
  if (row.before_content == null) return res.status(400).json({ error: '新建文件不支持 hunk 级接受，请使用整文件接受/回退' });
  const hunks = Array.isArray((req.body as any)?.hunks) ? (req.body as any).hunks : [];
  const ranges = hunks
    .map((h: any) => ({ newStart: Math.floor(Number(h?.newStart)), newEnd: Math.floor(Number(h?.newEnd)) }))
    .filter((h: any) => Number.isFinite(h.newStart) && Number.isFinite(h.newEnd) && h.newStart >= 1 && h.newEnd >= h.newStart);
  if (!ranges.length) return res.status(400).json({ error: '缺少有效的 hunks 区间' });
  const afterOnDisk = await readBytes(row.path).then((b) => b.toString('utf8')).catch(() => null);
  if (afterOnDisk === null) return res.status(409).json({ error: '文件已不存在于磁盘，请重新发起修改' });
  const norm = (s2: string) => s2.split('\r\n').join('\n');
  if (norm(afterOnDisk) !== norm(String(row.after_content ?? ''))) {
    return res.status(409).json({ error: '文件在快照之后又被修改过（盘上内容 ≠ 快照 after），请使用整文件审查' });
  }
  const { applyHunkSelection } = require('../services/hunk-apply.js') as typeof import('../services/hunk-apply.js');
  let merged: string | null;
  try {
    merged = applyHunkSelection(String(row.before_content), String(row.after_content), ranges);
  } catch (e) {
    return res.status(400).json({ error: (e as Error).message });
  }
  if (merged == null) return res.status(400).json({ error: '选择与快照差异不匹配（可能 diff 已过期），请刷新后重试' });
  try {
    await platformFs().mkdir(dirnameAnyPath(row.path));
    await writeTextFilePreservingEncodingAsync(row.path, merged);
  } catch (e) {
    return res.status(500).json({ error: (e as Error).message });
  }
  // 部分接受后，旧的 pending 链路收口为 applied（新状态 = 盘上内容是"部分套用"的最终态）
  res.json({ item: markChange(row.id, 'applied', userId), applied: ranges.length });
});

// POST /api/workspace/changes/:id/revert —— 恢复快照 before_content；新建文件（before 为空）则删除
router.post('/changes/:id/revert', async (req, res) => {
  const userId = req.user!.userId;
  const row = db.prepare(
    'SELECT id, path, before_content FROM file_change WHERE id = ? AND user_id = ?',
  ).get(req.params.id, userId) as any;
  if (!row) return res.status(404).json({ error: '记录不存在' });
  try {
    if (row.before_content == null) {
      if (await platformFs().exists(row.path).catch(() => false)) await platformFs().remove(row.path);
    } else {
      await platformFs().mkdir(dirnameAnyPath(row.path));
      await writeTextFilePreservingEncodingAsync(row.path, row.before_content);
    }
  } catch (e) {
    return res.status(500).json({ error: (e as Error).message });
  }
  res.json({ item: markChange(row.id, 'reverted', userId), deleted: row.before_content == null });
});

// POST /api/workspace/changes/rollback-all?dir= —— 一键回退目录下**全部**待审模型修改
// ★ 项目级检查点的"整体回滚"半边（2026-10-03 P1）：任务跑完想整体退回，逐个文件点回退
//   不现实。按 dir 前缀圈定范围（与 GET /changes 同口径），逐路径回退到 before_content
//   （新建文件则删除），同路径历史链由 markChange 一并收口为 reverted。
router.post('/changes/rollback-all', async (req, res) => {
  const userId = req.user!.userId;
  const dir = typeof req.query.dir === 'string' ? req.query.dir.trim().replace(/[\\/]+$/, '') : '';
  if (!dir) return res.status(400).json({ error: '缺少 dir 参数' });
  let rows: any[] = [];
  try {
    rows = db.prepare(
      "SELECT id, path, before_content, created_at FROM file_change WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 2000",
    ).all(userId) as any[];
  } catch { rows = []; }
  const under = rows.filter((r) => {
    const p = String(r.path || '').replace(/[\\/]+$/, '');
    return inDeviceFilesystem() ? isWithinAnyRoot(p, dir) : isWithinRoot(p, dir);
  });
  // 每个路径取最新一条做回退基准；markChange 会把同路径全部 pending 收口
  const byPath = new Map<string, any>();
  for (const r of under) { if (!byPath.has(r.path)) byPath.set(r.path, r); }
  let reverted = 0, deleted = 0, failed = 0;
  const errors: string[] = [];
  for (const [p, row] of byPath) {
    try {
      if (row.before_content == null) {
        if (await platformFs().exists(p).catch(() => false)) await platformFs().remove(p);
        deleted++;
      } else {
        await platformFs().mkdir(dirnameAnyPath(p));
        await writeTextFilePreservingEncodingAsync(p, row.before_content);
        reverted++;
      }
      markChange(row.id, 'reverted', userId);
    } catch (e) {
      failed++;
      errors.push(`${p}: ${(e as Error).message}`);
    }
  }
  res.json({ reverted, deleted, failed, total: byPath.size, errors: errors.slice(0, 10) });
});

// POST /api/workspace/changes/:id/dismiss —— 忽略：不再提示，不改磁盘
router.post('/changes/:id/dismiss', (req, res) => {
  const item = markChange(req.params.id, 'dismissed', req.user!.userId);
  if (!item) return res.status(404).json({ error: '记录不存在' });
  res.json({ item });
});

// ============================================================
// 任务级检查点与回滚（P2-5，2026-09-29）
//
// ★★★ 为什么需要（方案 P2-5）：此前只有**单文件** revert，长任务跑偏时用户要的却是
//   「**退回某个时间点**，重来一遍」——例如「前 30 步没问题，从第 31 步开始改坏了」。
//   单文件回退做不到这件事（要手工把几十个文件一个个点回退）。
//
// 实现口径（刻意保守，宁可少回退也不误伤）：
//   · 只回退 `status='pending'` 且 `step >= 目标步` 的记录 —— 用户已经显式 apply/dismiss
//     过的变更**不动**（那是他确认过的结果）；
//   · **按路径取"最早的那条 before_content"**：同一文件被改了 5 次，要回到第 30 步，
//     必须用第 31 步那次改动**之前**的内容（= 该文件在 step>=31 区间里最早的 before），
//     用最后一次的 before 会把中间的改动留下（错了但不报错，最难发现）；
//   · 新建文件（最早 before 为 null）→ 删除；
//   · 回退后把这些记录标 'reverted'，并在返回里报告每个文件的处置，便于用户核对。
// ============================================================

// POST /api/workspace/tasks/:taskId/rollback  { step: number }
// 把该任务**第 step 步及以后**产生的文件变更整体撤销（恢复到 step 之前的状态）。
router.post('/tasks/:taskId/rollback', async (req, res) => {
  const userId = req.user!.userId;
  const taskId = String(req.params.taskId || '');
  const step = Number(req.body?.step);
  if (!taskId) return res.status(400).json({ error: '缺少 taskId' });
  if (!Number.isFinite(step) || step < 0) return res.status(400).json({ error: 'step 需为非负整数' });

  const rows = db.prepare(
    "SELECT id, path, before_content, step FROM file_change WHERE user_id = ? AND task_id = ? AND status = 'pending' AND step IS NOT NULL AND step >= ? ORDER BY step ASC, created_at ASC",
  ).all(userId, taskId, step) as Array<{ id: string; path: string; before_content: string | null; step: number }>;

  if (!rows.length) {
    return res.json({ ok: true, reverted: [], note: `该任务在第 ${step} 步及以后没有待处理的文件变更` });
  }

  // 按路径聚合：取**最早**那条的 before_content（= 回到该区间之前的状态）
  const earliest = new Map<string, { before: string | null; id: string }>();
  const ids: string[] = [];
  for (const r of rows) {
    ids.push(r.id);
    if (!earliest.has(r.path)) earliest.set(r.path, { before: r.before_content, id: r.id });
  }

  const reverted: Array<{ path: string; action: 'restored' | 'deleted' | 'failed'; error?: string }> = [];
  for (const [p, info] of earliest) {
    try {
      if (info.before == null) {
        // 新建的文件 → 删除（回到"不存在"）
        if (await platformFs().exists(p).catch(() => false)) await platformFs().remove(p);
        reverted.push({ path: p, action: 'deleted' });
      } else {
        await platformFs().mkdir(dirnameAnyPath(p));
        await writeTextFilePreservingEncodingAsync(p, info.before);
        reverted.push({ path: p, action: 'restored' });
      }
    } catch (e) {
      reverted.push({ path: p, action: 'failed', error: (e as Error).message });
    }
  }

  // 标记这批记录已回退（失败的也标 —— 它们已经不该再出现在待处理列表里，
  // 否则用户会看到"刚回退过的文件还在提示"，且重复点会覆盖掉刚恢复的内容）
  try {
    const stmt = db.prepare("UPDATE file_change SET status = 'reverted' WHERE id = ? AND user_id = ?");
    for (const id of ids) stmt.run(id, userId);
  } catch { /* 标记失败不影响已完成的回退 */ }

  res.json({
    ok: true,
    step,
    fileCount: reverted.length,
    changeCount: ids.length,
    reverted,
    // 明确报告失败项，不静默（回退是危险操作，用户必须知道哪些没成）
    failed: reverted.filter((r) => r.action === 'failed'),
  });
});

// GET /api/workspace/tasks/:taskId/checkpoints —— 该任务有哪些"可回退的步"
// （只列有文件变更的步，供前端做"回滚到第 N 步"的选择器）
router.get('/tasks/:taskId/checkpoints', (req, res) => {
  const userId = req.user!.userId;
  const taskId = String(req.params.taskId || '');
  if (!taskId) return res.status(400).json({ error: '缺少 taskId' });
  const rows = db.prepare(
    "SELECT step, COUNT(*) AS changes, COUNT(DISTINCT path) AS files FROM file_change WHERE user_id = ? AND task_id = ? AND status = 'pending' AND step IS NOT NULL GROUP BY step ORDER BY step ASC",
  ).all(userId, taskId) as Array<{ step: number; changes: number; files: number }>;
  const executionItems = listExecutionCheckpoints(userId, taskId);
  res.json({
    items: rows,
    total: rows.reduce((s, r) => s + r.changes, 0),
    executionItems,
  });
});

export default router;
