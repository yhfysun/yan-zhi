// routes/diff.ts — 对比中心（Diff Hub）后端 API
//
// 形态约定（2026-12-14）：
//   · 服务端只做「取两侧 → 算目录条目 → 写回」，**不产 unified diff 文本**：
//     前端用 @codemirror/merge 渲染并导航（F4/F7），避免两套渲染口径。
//   · 所有写回都走 `writeTextFilePreservingEncoding`（编码保真的唯一出口），
//     且覆盖写回必须带 baseline —— 盘上内容与基线不一致一律 409，绝不猜。
//   · 引用（Ref）四态：{path} 本地文件 / {text} 直接文本 / {snapshot} 模型改动快照 /
//     {git:{repo,path,ref}} git 版本。任何一态都能当 A/B/C 侧，三路对比因此是"任选三个引用"。

import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { gitService } from '../services/git.js';
import { writeTextFilePreservingEncoding } from '../services/text-file-write.js';
import { encodingLabel, resolveEncodingName, type TextEncoding } from '@yan-zhi/shared';
import {
  MAX_TEXT_BYTES,
  compareDirs,
  compareFiles,
  mergeByHunks,
  readBaseline,
  readTextSideLoose,
  resolveWriteTarget,
  type CompareOptions,
  type TextSide,
} from '../services/diff-compare.js';
import { diffStatLines } from '../services/hunk-apply.js';
import { resolveInside } from '../services/workspace-tree.js';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';

const router = Router();
router.use(authMiddleware);

// /compare、/file、/merge、/write、/raw、/stat、/stats 都直接按绝对路径读写后端文件。
// 托管网络版只保留数据库里的对比历史；宿主机路径能力等壳端桥接完成后再开放。
router.use((req, res, next) => {
  if (req.path.startsWith('/sessions')) {
    next();
    return;
  }
  const profile = executionProfileForRequest(isLoopbackRequest(req));
  if (!isHostedNetworkProfile(profile)) {
    next();
    return;
  }
  res.status(403).json({
    error: '网络版禁止对比中心直接读写 Web 后端宿主机文件；请使用受管工作区或绑定本机执行端。',
    code: 'HOSTED_LOCAL_SURFACE_DISABLED',
  });
});

/** 引用：四态之一 */
export interface DiffRef {
  path?: string;
  text?: string;
  snapshot?: string;
  git?: { repo: string; path: string; ref?: string };
}

interface ResolvedRef {
  kind: 'text' | 'binary' | 'missing' | 'dir' | 'content';
  side?: TextSide;
  text?: string;
  abs?: string;
  isDir?: boolean;
  error?: string;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** 可选行号：undefined / 非数字 / 非有限 → undefined（不要用 Number(undefined)=NaN 蒙混过去）。 */
function numberOrUndefined(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
}

function normalizeOptions(raw: unknown): CompareOptions {
  const o = (raw ?? {}) as Record<string, unknown>;
  const patterns = Array.isArray(o.ignorePatterns)
    ? o.ignorePatterns.map((p) => String(p)).filter((p) => p.trim().length > 0)
    : [];
  const maxEntries = Number(o.maxEntries);
  return {
    ignoreWhitespace: Boolean(o.ignoreWhitespace),
    ignoreEol: Boolean(o.ignoreEol),
    ignoreCase: Boolean(o.ignoreCase),
    ignorePatterns: patterns,
    maxEntries: Number.isFinite(maxEntries) && maxEntries > 0 ? Math.min(maxEntries, 20000) : undefined,
    includeUnchanged: o.includeUnchanged === undefined ? true : Boolean(o.includeUnchanged),
  };
}

// ===== 对比会话（落库历史的读写出口）=====
//
// ★ 只在这里读写 diff_session：任何其它模块要历史，走 /api/diff/sessions，
//   不要另抄一份 SQL（否则隔离口径/封顶口径必然漂移）。
/** 每个用户保留的会话条数上限；写入后把最老的删到 200。 */
const DIFF_SESSION_KEEP = 200;
/** 单个引用序列化后的字符上限：{text} 侧可能是整个文件，不能原样入库。 */
const DIFF_SESSION_REF_MAX_CHARS = 4096;

interface DiffSessionItem {
  id: string;
  kind: string;
  aRef: unknown;
  bRef: unknown;
  cRef: unknown;
  options: CompareOptions | null;
  summary: Record<string, unknown> | null;
  aRoot: string | null;
  bRoot: string | null;
  createdAt: number;
}

interface DiffSessionInput {
  userId: string;
  kind: string;
  aRef: unknown;
  bRef: unknown;
  cRef?: unknown;
  options: CompareOptions;
  summary: unknown;
  aRoot?: string;
  bRoot?: string;
}

/** 身份口径与全仓一致：multi 模式下来自 JWT，回环/未登录一律 guest。 */
function diffUserId(req: { user?: { userId?: string } }): string {
  return String(req.user?.userId ?? 'guest') || 'guest';
}

/**
 * 引用 → 可入库的 JSON 字符串。
 *
 * 保留形态（{path} / {snapshot} / {git}）以便前端「重新对比」时原样回放；
 * `{text}` 引用**不入库正文**（可能几百 KB，且库是长期资产）—— 只记字节数，
 * 前端据 `textOmitted` 提示"该侧是粘贴文本，需要重新粘贴"。
 */
function refJsonForSession(raw: unknown): string {
  const r = (raw ?? {}) as DiffRef;
  let ref: Record<string, unknown> = {};
  if (typeof r.snapshot === 'string' && r.snapshot.trim()) {
    ref = { snapshot: str(r.snapshot) };
  } else if (r.git && typeof r.git === 'object') {
    ref = { git: { repo: str(r.git.repo), path: str(r.git.path), ...(str(r.git.ref) ? { ref: str(r.git.ref) } : {}) } };
  } else if (typeof r.path === 'string' && r.path.trim()) {
    ref = { path: str(r.path) };
  } else if (typeof r.text === 'string') {
    const bytes = Buffer.byteLength(r.text, 'utf8');
    ref = { text: '', textBytes: bytes, textOmitted: bytes > 0 };
  }
  const json = JSON.stringify(ref);
  return json.length > DIFF_SESSION_REF_MAX_CHARS
    ? JSON.stringify({ note: '引用过大，未保存', bytes: json.length })
    : json;
}

function parseJsonOrNull(raw: unknown): any {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null; // 存量脏数据不能让列表整体 500
  }
}

function rowToSession(row: any): DiffSessionItem {
  return {
    id: String(row.id),
    kind: String(row.kind || ''),
    aRef: parseJsonOrNull(row.a_ref) ?? {},
    bRef: parseJsonOrNull(row.b_ref) ?? {},
    cRef: parseJsonOrNull(row.c_ref),
    options: parseJsonOrNull(row.options_json),
    summary: parseJsonOrNull(row.summary_json),
    aRoot: row.a_root ?? null,
    bRoot: row.b_root ?? null,
    createdAt: Number(row.created_at) || 0,
  };
}

/**
 * 落一条对比会话 + 封顶清理。**失败绝不影响对比响应**（历史是锦上添花，
 * 库写入失败不能把用户正在看的对比结果也弄丢），返回 null 时响应里就不带 sessionId。
 */
function saveDiffSession(input: DiffSessionInput): string | null {
  try {
    const id = 'ds_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    db.prepare(
      `INSERT INTO diff_session (id, user_id, kind, a_ref, b_ref, c_ref, options_json, summary_json, a_root, b_root, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.userId,
      input.kind,
      refJsonForSession(input.aRef),
      refJsonForSession(input.bRef),
      input.cRef === undefined || input.cRef === null ? null : refJsonForSession(input.cRef),
      JSON.stringify(input.options ?? {}),
      input.summary === undefined ? null : JSON.stringify(input.summary),
      input.aRoot ?? null,
      input.bRoot ?? null,
      Date.now(),
    );
    // 封顶：一条 SQL 删到只剩最新 200 条（总数 ≤ 200 时是空操作）。
    // ★ 故意按全局而不是按用户封顶：这是"本机历史条数"护栏，不是配额。
    db.prepare(
      `DELETE FROM diff_session
        WHERE id NOT IN (SELECT id FROM diff_session ORDER BY created_at DESC, id DESC LIMIT ${DIFF_SESSION_KEEP})`,
    ).run();
    return id;
  } catch {
    return null;
  }
}

/** 成功的对比响应统一走这里：先尽力落库，再把 sessionId 拼进响应。 */
function sendCompareResult(
  res: import('express').Response,
  payload: Record<string, unknown>,
  session: Omit<DiffSessionInput, 'userId'>,
  req: import('express').Request,
): void {
  // noHistory：客户端**自动**重跑（选项防抖、写回后刷新）不该在历史里刷屏 ——
  // 只有用户显式点「开始/重新对比」才留档。默认落库，保持既有调用方语义不变。
  const noHistory = (req.body as { noHistory?: unknown } | undefined)?.noHistory === true;
  const sessionId = noHistory ? null : saveDiffSession({ ...session, userId: diffUserId(req) });
  res.json(sessionId ? { ...payload, sessionId } : payload);
}

function emptySide(p: string): TextSide {
  return { path: p, exists: false, size: 0, mtimeMs: 0, binary: false, text: '' };
}

/** 把引用解析成「文本侧」或「目录」；不存在不抛错，按 kind 标记（前端据此提示） */
function resolveRef(ref: unknown): ResolvedRef {
  if (!ref || typeof ref !== 'object') return { kind: 'missing', error: '缺少引用' };
  const r = ref as DiffRef;

  if (typeof r.text === 'string') {
    const side: TextSide = {
      path: '',
      exists: true,
      size: Buffer.byteLength(r.text, 'utf8'),
      mtimeMs: 0,
      binary: false,
      text: r.text,
      encoding: 'utf-8',
      encodingLabel: 'UTF-8',
    };
    return { kind: 'text', side, text: r.text };
  }

  if (r.snapshot) {
    const row = db
      .prepare('SELECT id, path, before_content, after_content FROM file_change WHERE id = ?')
      .get(String(r.snapshot)) as { path?: string; before_content?: string | null; after_content?: string | null } | undefined;
    if (!row) return { kind: 'missing', error: `快照不存在：${r.snapshot}` };
    const text = row.after_content ?? '';
    const side: TextSide = {
      path: row.path ?? '',
      exists: true,
      size: Buffer.byteLength(text, 'utf8'),
      mtimeMs: 0,
      binary: false,
      text,
      encoding: 'utf-8',
      encodingLabel: 'UTF-8',
    };
    return { kind: 'text', side, text };
  }

  if (r.git) {
    const repo = str(r.git.repo);
    const file = str(r.git.path);
    if (!repo || !file) return { kind: 'missing', error: 'git 引用需要 repo 与 path' };
    return {
      kind: 'content',
      text: '',
      abs: path.resolve(repo, file),
      error: undefined,
    };
  }

  const p = str(r.path);
  if (!p) return { kind: 'missing', error: '引用缺少 path' };
  const abs = path.resolve(p);
  if (!fs.existsSync(abs)) {
    return { kind: 'missing', side: emptySide(abs), abs };
  }
  const st = fs.statSync(abs);
  if (st.isDirectory()) return { kind: 'dir', abs, isDir: true };
  return { kind: 'text', side: readTextSideLoose(abs), abs };
}

/** git 引用需要异步取内容，resolveRef 只做同步部分；这里补取 */
async function resolveRefAsync(ref: unknown): Promise<ResolvedRef> {
  const r = (ref ?? {}) as DiffRef;
  if (r.git) {
    const repo = str(r.git.repo);
    const file = str(r.git.path);
    const rev = str(r.git.ref) || 'HEAD';
    if (!repo || !file) return { kind: 'missing', error: 'git 引用需要 repo 与 path' };
    try {
      const text = await gitService.show(path.resolve(repo), file, rev);
      return {
        kind: 'text',
        text,
        abs: `${path.resolve(repo)}@${rev}:${file}`,
        side: {
          path: `${path.resolve(repo)}@${rev}:${file}`,
          exists: true,
          size: Buffer.byteLength(text, 'utf8'),
          mtimeMs: 0,
          binary: false,
          text,
          encoding: 'utf-8',
          encodingLabel: 'UTF-8',
        },
      };
    } catch (err) {
      return { kind: 'missing', error: `git 读取失败：${err instanceof Error ? err.message : String(err)}` };
    }
  }
  return resolveRef(ref);
}

function publicSide(side: TextSide, redactText: boolean): Omit<TextSide, 'text'> & { text: string } {
  return redactText ? { ...side, text: '' } : side;
}

/** 行级统计：两侧都是真实文件走 compareFiles（编码/二进制口径一致）；有 {text} 侧则直接算 */
function statFor(aSide: TextSide, bSide: TextSide, aAbs: string, bAbs: string): { added: number; deleted: number; truncated: boolean } {
  if (aSide.binary || bSide.binary) return { added: 0, deleted: 0, truncated: true };
  try {
    if (aAbs && bAbs && fs.existsSync(aAbs) && fs.existsSync(bAbs)) {
      return compareFiles(aAbs, bAbs).stat;
    }
    return diffStatLines(aSide.text, bSide.text);
  } catch {
    return { added: 0, deleted: 0, truncated: true };
  }
}

// ===== 1. 统一比对入口 =====
// POST /api/diff/compare { a, b, c?, mode?: 'auto'|'text'|'dir'|'threeway', options }
router.post('/compare', async (req, res) => {
  const body = (req.body ?? {}) as { a?: unknown; b?: unknown; c?: unknown; mode?: string; options?: unknown };
  const options = normalizeOptions(body.options);
  const mode = str(body.mode) || 'auto';

  try {
    const a = await resolveRefAsync(body.a);
    const b = await resolveRefAsync(body.b);
    const c = body.c !== undefined ? await resolveRefAsync(body.c) : null;

    if (mode === 'threeway' || (mode === 'auto' && c)) {
      if (!c) return res.status(400).json({ error: '三路对比需要 C 侧引用' });
      const sides = [a, b, c];
      const bad = sides.find((s) => s.kind === 'dir');
      if (bad) return res.status(400).json({ error: '三路对比只支持文件，不支持目录' });
      const missing = sides.filter((s) => s.kind === 'missing');
      return sendCompareResult(
        res,
        {
          mode: 'threeway',
          sides: sides.map((s) => ({
            kind: s.kind,
            exists: Boolean(s.side?.exists),
            error: s.error ?? '',
            meta: s.side ? publicSide(s.side, true) : null,
          })),
          a: a.side ? publicSide(a.side, false) : null,
          b: b.side ? publicSide(b.side, false) : null,
          c: c.side ? publicSide(c.side, false) : null,
          missingCount: missing.length,
        },
        {
          kind: 'threeway',
          aRef: body.a,
          bRef: body.b,
          cRef: body.c,
          options,
          summary: { sides: sides.length, missingCount: missing.length },
        },
        req,
      );
    }

    if (mode === 'dir' || (mode === 'auto' && a.kind === 'dir' && b.kind === 'dir')) {
      if (a.kind !== 'dir' || !a.abs) return res.status(400).json({ error: `A 侧不是目录（${a.error || a.kind}）` });
      if (b.kind !== 'dir' || !b.abs) return res.status(400).json({ error: `B 侧不是目录（${b.error || b.kind}）` });
      const result = compareDirs(a.abs, b.abs, options);
      return sendCompareResult(
        res,
        { mode: 'dir', ...result },
        {
          kind: 'dir',
          aRef: body.a,
          bRef: body.b,
          cRef: body.c,
          options,
          summary: result.summary,
          aRoot: result.aRoot,
          bRoot: result.bRoot,
        },
        req,
      );
    }

    // 文本对：一侧 missing 也照常返回（新增/删除文件要能对比）
    if (a.kind === 'dir' || b.kind === 'dir') {
      return res.status(400).json({ error: '两侧类型不一致：一侧是目录、一侧是文件' });
    }
    const aAbs = a.side?.path ?? a.abs ?? '';
    const bAbs = b.side?.path ?? b.abs ?? '';
    const aSide = a.side ?? emptySide(aAbs);
    const bSide = b.side ?? emptySide(bAbs);
    const binary = aSide.binary || bSide.binary;
    const stat = binary ? { added: 0, deleted: 0, truncated: true } : statFor(aSide, bSide, aAbs, bAbs);
    return sendCompareResult(
      res,
      {
        mode: 'text',
        binary,
        a: aSide,
        b: bSide,
        stat,
        warnings: [a.error, b.error].filter(Boolean),
      },
      {
        kind: 'text',
        aRef: body.a,
        bRef: body.b,
        cRef: body.c,
        options,
        summary: stat,
      },
      req,
    );
  } catch (err) {
    return res.status(500).json({ error: `比对失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// ===== 2. 单文件对（目录里点开某条时用相对路径）=====
// POST /api/diff/file { aRoot, bRoot, rel } 或 { a, b }（引用形态，同 compare）
router.post('/file', async (req, res) => {
  const body = (req.body ?? {}) as { aRoot?: string; bRoot?: string; rel?: string; a?: unknown; b?: unknown; options?: unknown };
  const options = normalizeOptions(body.options);
  try {
    let aPath = '';
    let bPath = '';
    if (body.aRoot && body.bRoot && typeof body.rel === 'string') {
      // 与 /stats 共用同一道越界闸门（workspace-tree 的唯一实现）
      const ra = resolveInside(path.resolve(body.aRoot), body.rel);
      const rb = resolveInside(path.resolve(body.bRoot), body.rel);
      if (!ra || !rb) return res.status(400).json({ error: 'rel 越界或非法' });
      aPath = ra;
      bPath = rb;
    } else {
      const a = await resolveRefAsync(body.a);
      const b = await resolveRefAsync(body.b);
      if (a.kind === 'dir' || b.kind === 'dir') return res.status(400).json({ error: '目录请走 /compare 或 /file+rel' });
      aPath = a.side?.path ?? a.abs ?? '';
      bPath = b.side?.path ?? b.abs ?? '';
      // {text} 侧没有真实路径：直接给文本，不落盘
      if (a.side && !a.abs) {
        const bSide = b.side ?? emptySide(bPath);
        return res.json({
          binary: false,
          a: a.side,
          b: bSide,
          stat: statFor(a.side, bSide, '', bPath),
        });
      }
    }
    const result = compareFiles(aPath, bPath, options);
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: `读取失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// ===== 3. hunk 级合并写回 =====
// POST /api/diff/merge { baseText, incomingText, hunks:[{newStart,newEnd}|{oldStart,oldEnd}], path?|saveAs?, baseline? }
//
// ★ 两种坐标系（2026-12-14）：常规块用 B 侧区间 {newStart,newEnd}；**纯删除块**在 B 侧
//   根本没有对应字符（前端只能从上下文猜行号，猜错就 400），所以也接受 A 侧区间
//   {oldStart,oldEnd}（或 useOldCoords:true 强制按老坐标匹配）。这里只做透传，
//   匹配规则在 diff-compare 的 mergeByHunks 里（new 区间或 old 区间有交集即命中）。
router.post('/merge', (req, res) => {
  const body = (req.body ?? {}) as {
    baseText?: string;
    incomingText?: string;
    hunks?: Array<{ newStart?: number; newEnd?: number; oldStart?: number; oldEnd?: number; useOldCoords?: boolean }>;
    path?: string;
    saveAs?: string;
    baseline?: string;
    encoding?: string;
  };
  if (typeof body.baseText !== 'string') return res.status(400).json({ error: 'baseText 必须是字符串' });
  if (typeof body.incomingText !== 'string') return res.status(400).json({ error: 'incomingText 必须是字符串' });
  const hunks = Array.isArray(body.hunks) ? body.hunks : [];
  if (!hunks.length) return res.status(400).json({ error: '缺少 hunks（至少选一个改动块）' });

  let merged: string | null;
  try {
    merged = mergeByHunks(
      body.baseText,
      body.incomingText,
      hunks.map((h) => ({
        newStart: numberOrUndefined(h?.newStart),
        newEnd: numberOrUndefined(h?.newEnd),
        oldStart: numberOrUndefined(h?.oldStart),
        oldEnd: numberOrUndefined(h?.oldEnd),
        useOldCoords: h?.useOldCoords === true,
      })),
    );
  } catch (err) {
    return res.status(400).json({ error: `合并失败：${err instanceof Error ? err.message : String(err)}` });
  }
  if (merged == null) return res.status(400).json({ error: '所选 hunk 与差异不匹配（可能来源已变化），请刷新后重试' });

  return writeResult(res, { content: merged, target: { path: body.path, saveAs: body.saveAs }, baseline: body.baseline, encoding: body.encoding });
});

// ===== 4. 直接写回（三路合并结果 / 手动编辑后的结果）=====
// POST /api/diff/write { content, path?|saveAs?, baseline?, encoding? }
router.post('/write', (req, res) => {
  const body = (req.body ?? {}) as { content?: string; path?: string; saveAs?: string; baseline?: string; encoding?: string };
  if (typeof body.content !== 'string') return res.status(400).json({ error: 'content 必须是字符串' });
  return writeResult(res, { content: body.content, target: { path: body.path, saveAs: body.saveAs }, baseline: body.baseline, encoding: body.encoding });
});

function writeResult(
  res: import('express').Response,
  args: {
    content: string;
    target: { path?: string; saveAs?: string };
    baseline?: string;
    encoding?: string;
  },
): void {
  const resolved = resolveWriteTarget(args.target);
  if ('error' in resolved) {
    res.status(400).json({ error: resolved.error });
    return;
  }
  const { target, overwrite } = resolved;

  // 覆盖写回的基线校验：盘上内容必须等于调用方看到的基线，否则 409（不猜）
  if (overwrite && typeof args.baseline === 'string') {
    const current = readBaseline(target);
    if (current !== null && current !== args.baseline) {
      res.status(409).json({ error: '目标文件在对比期间已被修改（盘上内容 ≠ 基线），请重新比对' });
      return;
    }
  }

  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const wanted = args.encoding ? resolveEncodingName(args.encoding) : null;
    const encoding: TextEncoding = wanted
      ? (writeAsEncoding(target, args.content, wanted) ?? wanted)
      : writeTextFilePreservingEncoding(target, args.content);
    res.json({
      ok: true,
      path: target,
      encoding,
      encodingLabel: encodingLabel(encoding),
      bytes: Buffer.byteLength(args.content, 'utf8'),
      size: fs.statSync(target).size,
      mtime: fs.statSync(target).mtimeMs,
    });
  } catch (err) {
    res.status(500).json({ error: `写入失败：${err instanceof Error ? err.message : String(err)}` });
  }
}

/** 显式另存为编码（复用 workspace 的编码出口；无损校验交给 shared） */
function writeAsEncoding(abs: string, content: string, encoding: TextEncoding): TextEncoding | null {
  try {
    // 延迟 require：与 workspace.ts 的 PUT /file?encoding= 同一条实现路径
    const shared = require('@yan-zhi/shared') as typeof import('@yan-zhi/shared');
    const bytes = shared.encodeTextBytes(content, encoding, { withBom: false });
    fs.writeFileSync(abs, Buffer.from(bytes));
    return encoding;
  } catch {
    return null;
  }
}

// ===== 5. 图片/二进制原始字节（图片对比用）=====
// GET /api/diff/raw?path=xxx
const MAX_RAW_BYTES = 24 * 1024 * 1024;
router.get('/raw', (req, res) => {
  const abs = path.resolve(str(req.query.path));
  if (!abs || !fs.existsSync(abs)) return res.status(404).json({ error: '文件不存在' });
  try {
    const st = fs.statSync(abs);
    if (st.isDirectory()) return res.status(400).json({ error: '目标是目录' });
    if (st.size > MAX_RAW_BYTES) return res.status(413).json({ error: '文件超过 24MB，无法内嵌对比' });
    const buf = fs.readFileSync(abs);
    return res.json({
      ok: true,
      path: abs,
      size: st.size,
      mtime: st.mtimeMs,
      mime: guessMime(abs),
      base64: buf.toString('base64'),
    });
  } catch (err) {
    return res.status(500).json({ error: `读取失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

function guessMime(abs: string): string {
  const ext = path.extname(abs).toLowerCase();
  switch (ext) {
    case '.png': return 'image/png';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.gif': return 'image/gif';
    case '.webp': return 'image/webp';
    case '.bmp': return 'image/bmp';
    case '.svg': return 'image/svg+xml';
    case '.avif': return 'image/avif';
    default: return 'application/octet-stream';
  }
}

// ===== 6. 路径元信息（选路径时的即时校验）=====
// GET /api/diff/stat?path=xxx
router.get('/stat', (req, res) => {
  const abs = path.resolve(str(req.query.path));
  if (!abs) return res.status(400).json({ error: '缺少 path' });
  if (!fs.existsSync(abs)) return res.json({ path: abs, exists: false });
  const st = fs.statSync(abs);
  return res.json({
    path: abs,
    exists: true,
    isDir: st.isDirectory(),
    size: st.size,
    mtime: st.mtimeMs,
    name: path.basename(abs),
    textLimit: MAX_TEXT_BYTES,
  });
});

// ===== 7. 对比会话历史 =====
// GET /api/diff/sessions?limit=30 → {items:[...]}
// ★ 只返回**自己**的行（user_id 过滤）；JSON 列一律解析成对象再给前端。
router.get('/sessions', (req, res) => {
  const userId = diffUserId(req);
  const raw = Number(req.query.limit);
  const limit = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 100) : 30;
  try {
    const rows = db
      .prepare('SELECT * FROM diff_session WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(userId, limit) as any[];
    return res.json({ items: rows.map(rowToSession) });
  } catch {
    // 表缺失/脏库 → 空历史，不影响对比主链路
    return res.json({ items: [] });
  }
});

// GET /api/diff/sessions/:id → 单条（对象形态同列表项）；不存在或跨用户 → 404
router.get('/sessions/:id', (req, res) => {
  const userId = diffUserId(req);
  try {
    const row = db
      .prepare('SELECT * FROM diff_session WHERE id = ? AND user_id = ?')
      .get(String(req.params.id), userId) as any;
    if (!row) return res.status(404).json({ error: '对比会话不存在' });
    return res.json(rowToSession(row));
  } catch {
    return res.status(404).json({ error: '对比会话不存在' });
  }
});

// DELETE /api/diff/sessions/:id → {ok:true}；不存在或跨用户 → 404
// ★ 用 DELETE 的 changes 计数判存在性：先 SELECT 再 DELETE 会留下 TOCTOU 窗口
//   （并发两次删除时第二次会误报 200）。
router.delete('/sessions/:id', (req, res) => {
  const userId = diffUserId(req);
  try {
    const info = db
      .prepare('DELETE FROM diff_session WHERE id = ? AND user_id = ?')
      .run(String(req.params.id), userId) as any;
    if (!(info?.changes > 0)) return res.status(404).json({ error: '对比会话不存在' });
    return res.json({ ok: true });
  } catch {
    return res.status(404).json({ error: '对比会话不存在' });
  }
});

// ===== 8. 目录条目批量 ±行数（列表里每条 rel 的 `+N −M`）=====
// POST /api/diff/stats { aRoot, bRoot, rels: string[] } → {items:[{rel,added,deleted,truncated}|{rel,error}]}
//
// ★ 为什么批量：目录对照 5000 条时前端逐条打 /file 会把主线程打满（每条都要读两侧文件），
//   而列表只需要行数，不需要正文。上限 100 条是"列表一屏"的量级，超出让前端分批。
// ★ rel 必须过 resolveInside（与 /file 同一道越界闸门），否则一条 `../../` 就能读全盘。
// ★ 单条失败不 abort：一条坏文件（权限/编码炸）不该让整页行数全空。
const MAX_STATS_RELS = 100;

router.post('/stats', (req, res) => {
  const body = (req.body ?? {}) as { aRoot?: unknown; bRoot?: unknown; rels?: unknown };
  const aRoot = str(body.aRoot);
  const bRoot = str(body.bRoot);
  if (!aRoot || !bRoot) return res.status(400).json({ error: '缺少 aRoot 或 bRoot' });
  if (!Array.isArray(body.rels)) return res.status(400).json({ error: 'rels 必须是字符串数组' });
  const rels = body.rels;
  if (rels.length > MAX_STATS_RELS) {
    return res.status(400).json({ error: `rels 最多 ${MAX_STATS_RELS} 条（收到 ${rels.length} 条）` });
  }
  const rootA = path.resolve(aRoot);
  const rootB = path.resolve(bRoot);

  const items: Array<{ rel: string; added?: number; deleted?: number; truncated?: boolean; error?: string }> = [];
  for (const raw of rels) {
    const rel = typeof raw === 'string' ? raw.trim() : '';
    if (!rel) {
      items.push({ rel: '', error: 'rel 必须是非空字符串' });
      continue;
    }
    const aAbs = resolveInside(rootA, rel);
    const bAbs = resolveInside(rootB, rel);
    if (!aAbs || !bAbs) return res.status(400).json({ error: `rel 越界或非法：${rel}` });
    try {
      const stat = compareFiles(aAbs, bAbs).stat;
      items.push({ rel, added: stat.added, deleted: stat.deleted, truncated: Boolean(stat.truncated) });
    } catch (err) {
      items.push({ rel, error: `读取失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }
  return res.json({ items });
});

export default router;
