import { Router, Request, Response } from 'express';
import path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { v4 as uuid } from 'uuid';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { db } from '../db.js';
// ★ 归档/回收站会话的文件写守卫（2026-10-16 缺陷 M2）：此前只判会话存在，
//   归档（只读）/回收站的会话仍能上传、改名、删除文件。唯一实现收在 lifecycle 服务里。
import { writableGuard } from '../services/conversation-lifecycle.js';
import { resolveArtifactDirFor } from '../services/artifact-dir.js';
import { buildArtifactRelDir, buildArtifactRelDirCandidates, type FileCategory } from '@yan-zhi/shared';
import { guessMime } from '../utils/mime.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';
import { isAllowedPathForUser } from '../services/allowed-roots.js';
import { currentDeviceExecution, runWithDeviceExecution } from '../services/device-execution.js';
import {
  desktopDeviceCapabilities,
  desktopDeviceConnectionId,
  desktopWorkspaceRoot,
} from '../plugins/desktop-capability.js';
import {
  adapterFileExists,
  ensureArtifactDirOnExecutionSurface,
  findArtifactFileAcrossRootsOnSurface as findArtifactFileAcrossRoots,
  resolveRegisteredArtifactFileOnSurface as resolveRegisteredFilePath,
  streamAdapterFile,
  writeAdapterBase64,
} from '../services/platform-files.js';
import { joinAnyPath } from '../services/path-any.js';

const router = Router();
router.use(authMiddleware);
// 网络版文件接口：同用户已连接壳时自动把请求绑定到该设备文件面；没有壳时
// 仍可读写受管服务器工作区（业务附件），绝不触碰宿主任意路径。
router.use((req, _res, next) => {
  const userId = req.user!.userId;
  const profile = executionProfileForRequest(isLoopbackRequest(req));
  if (!isHostedNetworkProfile(profile) || currentDeviceExecution()) { next(); return; }
  const capabilities = desktopDeviceCapabilities(userId);
  const workspaceDir = desktopWorkspaceRoot(userId);
  if (!capabilities.filesystem || !workspaceDir) { next(); return; }
  runWithDeviceExecution({
    userId,
    deviceId: desktopDeviceConnectionId(userId) || undefined,
    workspaceDir,
    capabilities,
  }, () => next());
});

function hostedFilePathAllowed(req: Request, userId: string, filePath: string): boolean {
  if (currentDeviceExecution()?.capabilities.filesystem === true) return true;
  const profile = executionProfileForRequest(isLoopbackRequest(req));
  if (!isHostedNetworkProfile(profile)) return true;
  return isAllowedPathForUser(userId, filePath, profile);
}

async function findFileForConversation(
  cid: string,
  name: string,
  userId: string,
): Promise<string | null> {
  for (const category of FILE_CATEGORIES) {
    const info = resolveArtifactDirFor({ conversationId: cid, category });
    const primaryRel = buildArtifactRelDir({ conversationId: cid, title: info.title, category });
    const candidates = buildArtifactRelDirCandidates({
      conversationId: cid,
      title: info.title,
      category,
      hasLegacyDir: info.relDir !== primaryRel,
    });
    const hit = await findArtifactFileAcrossRoots(candidates, name, { userId, conversationId: cid });
    if (hit) return hit;
  }
  return await resolveRegisteredFilePath(cid, name, userId);
}

const FILE_CATEGORIES: FileCategory[] = ['upload', 'intermediate', 'deliverable'];

/**
 * 写操作守卫：trashed → 404（对外不可见）；archived → 409（只读）。'ok' 才放行。
 * 只拦**写**（建目录/上传/改/删），读（列文件/读流）放行 —— 归档会话的产物仍应可查看。
 */
function guardConvWrite(res: Response, cid: string, userId: string): boolean {
  const g = writableGuard(cid, userId);
  if (g === 'not_found' || g === 'trashed') { res.status(404).json({ error: '会话不存在' }); return false; }
  if (g === 'archived') { res.status(409).json({ error: 'CONVERSATION_ARCHIVED', message: '会话已归档（只读），取消归档后才能修改文件' }); return false; }
  return true;
}

function parseCategory(v: unknown): FileCategory {
  const s = String(v || '');
  return (FILE_CATEGORIES as string[]).includes(s) ? (s as FileCategory) : 'intermediate';
}

/**
 * 修正历史记录里的相对路径。
 *
 * 早期版本 resolveArtifactRoot 在「无空间 + 无工作目录 + 未设 DATA_DIR」时返回空串，
 * 导致落盘目录与登记进 conversation_file 的 path 都是相对的（如 `.yan-zhi\tasks\...`）。
 * 渲染层按自己的 cwd 去读就必然 ENOENT（「图片落盘了但预览/另存为报不存在」）。
 * 根因已在 artifact-dir 修掉；这里兜读取侧：凡是「相对 + 看起来是产物目录」的路径，
 * 用该会话自己的产物根补成绝对路径再返回，历史记录无需搬运即可正常打开。
 *
 * 导出仅供单测（stored-path-normalize.test.ts）钉住行为。
 */
export function normalizeStoredPath(p: string, conversationId: string, category: FileCategory): string {
  const raw = String(p || '');
  if (!raw) return raw;
  // 已是绝对路径（Windows 盘符 / UNC / POSIX 根）：原样返回
  if (/^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('\\\\') || raw.startsWith('/')) return raw;
  // 只修产物目录形态的相对路径，避免把用户自己的相对路径误解析
  const stripped = raw.replace(/^\.\//, '').replace(/^\.\\/, '');
  if (!/^\.yan-zhi[\\/]/.test(stripped)) return raw;
  // 用该会话自己的产物根（会考虑空间目录/工作目录），保证与会话归属一致
  const root = resolveArtifactDirFor({ conversationId, category }).root;
  return path.join(root, stripped);
}

/** 单测别名：直接暴露内部函数，避免测试去构造 Express 请求 */
export const normalizeStoredPathForTest = normalizeStoredPath;

function rowToFile(r: any) {
  return {
    id: r.id,
    conversationId: r.conversation_id,
    spaceId: r.space_id,
    name: r.name,
    path: normalizeStoredPath(r.path, r.conversation_id, parseCategory(r.category)),
    category: r.category,
    mimeType: r.mime_type,
    generatorModel: r.generator_model ?? r.generatorModel ?? undefined,
    size: r.size,
    source: r.source,
    messageId: r.message_id,
    createdAt: r.created_at,
  };
}

// GET /api/conversations/:id/artifact-dir?category=upload —— 解析产物目录（可选建目录）
// 前端落盘（上传附件等）先取此目录再写入，保证与服务端媒体落盘走同一套规范。
router.get('/:id/artifact-dir', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const category = parseCategory(req.query.category);
  const ensure = req.query.ensure === '1' || req.query.ensure === 'true';
  // ensure=1 会创建目录 = 写操作；仅解析（ensure=0）是纯读，归档会话也放行
  if (ensure && !guardConvWrite(res, cid, userId)) return;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const info = ensure
    ? await ensureArtifactDirOnExecutionSurface({ conversationId: cid, category })
    : resolveArtifactDirFor({ conversationId: cid, category });
  res.json({ data: { category, dir: info.dir, relDir: info.relDir, root: info.root, title: info.title } });
});

// GET /api/conversations/:id/files —— 列出会话的所有文件
router.get('/:id/files', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id, space_id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const rows = db.prepare(
    'SELECT * FROM conversation_file WHERE conversation_id = ? ORDER BY category ASC, created_at ASC',
  ).all(cid);
  res.json({ data: rows.map(rowToFile) });
});

/**
 * GET /api/conversations/:id/file-path?name=xxx —— 定位文件在**当前**产物根下的真实路径。
 *
 * ★★★ 为什么需要（2026-09-23，见 issues/产物根目录漂移导致媒体404-20260919.md）：
 *
 *   产物根是"读取时重算"的，而历史文件用的是**落盘当时**的根。工作目录一变，
 *   会话里 `conversation_file.path` 记的位置就可能读不到 → 前端预览报
 *   「能看到但预览不行」。前端的 FilePreview 此前是**裸读登记路径**，路径错了无从自愈。
 *
 *   本接口是前端预览的权威兜底：按「跨根探测 → 登记路径（含相对路径补齐）」依次找，
 *   找到就返回绝对路径，让前端重读一次。找不到则 404（前端如实报错，不静默）。
 */
router.get('/:id/file-path', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const name = String(req.query.name || '').trim();
  if (!name) { res.status(400).json({ error: 'name 为必填项' }); return; }

  // 同一条定位链：findArtifactFileAcrossRoots 做跨根探测，resolveRegisteredFilePath
  // 做登记路径兜底；远程壳模式由 OnSurface 版本走绑定设备适配器。
  const hit = await findFileForConversation(cid, name, userId);
  if (hit) {
    if (!hostedFilePathAllowed(req, userId, hit)) {
      res.status(403).json({ error: '网络版禁止读取后端宿主机路径', code: 'HOSTED_HOST_PATH_DENIED' });
      return;
    }
    res.json({ data: { path: hit } });
    return;
  }
  res.status(404).json({ error: '文件已不在任何已知产物目录中' });
});

// GET /api/conversations/:id/file-stream?name=xxx —— **流式**读取产物文件（支持 HTTP Range）。
//
// ★★★ 为什么需要它（2026-09-29 修「MP4 打开黑屏」）：
//   前端原先用「读 base64 → Blob URL」播放视频/音频。但 Chromium 对 `blob:` URL 的媒体
//   **不实现 Range 请求** —— 播放器无法按需拉取分片、无法定位关键帧，只能整段缓冲；
//   大码率高分辨率视频（1080×1920、几 Mbps）缓冲/解码跟不上就直接**黑屏**
//   （文件本身完全正常：ffprobe 显示 h264/High/yuv420p，任何本地播放器都能播）。
//   换成 HTTP URL 后，Express 的 `res.sendFile()`（底层 send 包）**原生支持 Range**：
//   返回 206 + `Content-Range` + `Accept-Ranges: bytes`，`<video>` 于是能边下边播、任意 seek。
//
// 与 `/:id/file-path` 的区别：那个只返回**路径字符串**（调用方还要自己读字节），
// 这个直接**把字节流出去**。定位逻辑完全复用同一条链（跨根探测 → 登记路径兜底），
// 避免"两处各写一遍必然漂移"。
//
// ★ 用 `sendFile` 而不是手写 createReadStream：send 已经处理好了 Range/206/ETag/
//   条件请求/路径安全（`..` 穿越）等细节 —— 手写这些必然出错。
router.get('/:id/file-stream', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const name = String(req.query.name || '').trim();
  if (!name) { res.status(400).json({ error: 'name 为必填项' }); return; }

  // 定位链与 file-path 同源；远程壳由同名的 OnSurface 适配器执行。
  let hit: string | null = null;
  for (const category of FILE_CATEGORIES) {
    const info = resolveArtifactDirFor({ conversationId: cid, category });
    const primaryRel = buildArtifactRelDir({ conversationId: cid, title: info.title, category });
    const candidates = buildArtifactRelDirCandidates({
      conversationId: cid,
      title: info.title,
      category,
      hasLegacyDir: info.relDir !== primaryRel,
    });
    const found = await findArtifactFileAcrossRoots(candidates, name, { userId, conversationId: cid });
    if (found) { hit = found; break; }
  }
  if (!hit) hit = await resolveRegisteredFilePath(cid, name, userId);
  if (!hit) { res.status(404).json({ error: '文件已不在任何已知产物目录中' }); return; }
  if (!hostedFilePathAllowed(req, userId, hit)) {
    res.status(403).json({ error: '网络版禁止读取后端宿主机路径', code: 'HOSTED_HOST_PATH_DENIED' });
    return;
  }
  if (!currentDeviceExecution()?.capabilities.filesystem) {
    if (!existsSync(hit)) { res.status(404).json({ error: '文件不存在于磁盘' }); return; }
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('Accept-Ranges', 'bytes');
    res.sendFile(hit, (err) => {
      if (!err) return;
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ECONNABORTED' || code === 'ERR_STREAM_PREMATURE_CLOSE' || res.headersSent) return;
      if (code === 'ERR_HTTP_RANGE_NOT_SATISFIABLE' || (err as any).status === 416) {
        let total = 0;
        try { total = existsSync(hit) ? statSync(hit).size : 0; } catch { /* ignore */ }
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      if (!res.headersSent) res.status(500).json({ error: err.message });
    });
    return;
  }
  await streamAdapterFile(req, res, hit, { cacheControl: 'private, max-age=60' });
});

// POST /api/conversations/:id/files —— 注册一个文件记录（不处理上传字节流，仅记录元数据）
router.post('/:id/files', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  if (!guardConvWrite(res, cid, userId)) return;
  const conv = db.prepare('SELECT id, space_id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId) as any;
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const { name, path, category, mimeType, generatorModel, size, source, messageId } = req.body || {};
  if (!name || !path) { res.status(400).json({ error: 'name 和 path 为必填项' }); return; }
  if (typeof path !== 'string' || !hostedFilePathAllowed(req, userId, path)) {
    res.status(403).json({ error: '网络版禁止登记后端宿主机路径', code: 'HOSTED_HOST_PATH_DENIED' });
    return;
  }
  const id = uuid();
  const now = Date.now();
  const normalizedGeneratorModel = typeof generatorModel === 'string' && generatorModel.trim()
    ? generatorModel.trim().slice(0, 120)
    : null;
  db.prepare(
    'INSERT INTO conversation_file (id, conversation_id, user_id, space_id, name, path, category, mime_type, generator_model, size, source, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, cid, userId, conv.space_id || null, name, path, parseCategory(category), mimeType || null, normalizedGeneratorModel, size || 0, source || 'agent', messageId || null, now);
  const row = db.prepare('SELECT * FROM conversation_file WHERE id = ?').get(id);
  res.json({ data: rowToFile(row) });
});

// POST /api/conversations/:id/files/upload —— 字节上传（Web/移动端没有原生文件选择器）
//
// ★ 为什么需要（2026-10-07）：桌面端能拿绝对路径（引用式素材），Web 端拿不到 ——
//   浏览器只给 File 对象。没有这条通道，Web 端的「导入素材」就是个死按钮。
//   与 GET /:id/file-stream 的目录探测同源，保证落盘位置可被静态服务找到。
//
// ★ 顺序注意：本路由必须在 `/:id/files/:fileId` 之类的参数路由**之前**注册，
//   否则 `/files/upload` 会被 `:fileId` 抢先匹配（把 'upload' 当成 fileId）。
router.post('/:id/files/upload', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  if (!guardConvWrite(res, cid, userId)) return;
  const conv = db.prepare('SELECT id, space_id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId) as any;
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const { name, base64, category } = req.body || {};
  if (!name || typeof base64 !== 'string' || !base64) {
    res.status(400).json({ error: 'name 与 base64 为必填项' }); return;
  }
  // 文件名安全化：只留基名，去掉路径分隔与 .. （防目录穿越）
  const safeName = String(name).replace(/[\\/]/g, '_').replace(/\.\./g, '_').slice(0, 180);
  if (!safeName) { res.status(400).json({ error: '文件名非法' }); return; }
  let buf: Buffer;
  try { buf = Buffer.from(base64, 'base64'); } catch { res.status(400).json({ error: 'base64 解码失败' }); return; }
  const MAX = 512 * 1024 * 1024;
  if (buf.length > MAX) { res.status(413).json({ error: `文件超过 ${MAX / 1024 / 1024}MB 上限` }); return; }

  const cat = parseCategory(category) || 'upload';
  const dirInfo = await ensureArtifactDirOnExecutionSurface({ conversationId: cid, category: cat });
  // 重名时加序号，不覆盖已有素材（覆盖会让时间轴引用静默指向新内容）
  let finalName = safeName;
  let target = joinAnyPath(dirInfo.dir, finalName);
  try {
    if (await adapterFileExists(target)) {
      const dot = safeName.lastIndexOf('.');
      const stem = dot > 0 ? safeName.slice(0, dot) : safeName;
      const ext = dot > 0 ? safeName.slice(dot) : '';
      let n = 1;
      while (await adapterFileExists(target)) { finalName = `${stem}-${n}${ext}`; target = joinAnyPath(dirInfo.dir, finalName); n++; }
    }
    await writeAdapterBase64(target, buf.toString('base64'));
  } catch (e: unknown) {
    res.status(500).json({ error: `落盘失败：${e instanceof Error ? e.message : String(e)}` }); return;
  }

  const id = uuid();
  const now = Date.now();
  db.prepare(
    'INSERT INTO conversation_file (id, conversation_id, user_id, space_id, name, path, category, mime_type, size, source, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, cid, userId, conv.space_id || null, finalName, target, cat, guessMime(finalName), buf.length, 'user', null, now);
  const row = db.prepare('SELECT * FROM conversation_file WHERE id = ?').get(id);
  res.json({ data: rowToFile(row) });
});

// PATCH /api/conversations/:id/files/:fileId —— 改分类 / 重命名
router.patch('/:id/files/:fileId', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const fileId = req.params.fileId;
  if (!guardConvWrite(res, cid, userId)) return;
  const existing = db.prepare('SELECT * FROM conversation_file WHERE id = ? AND conversation_id = ? AND user_id = ?').get(fileId, cid, userId) as any;
  if (!existing) { res.status(404).json({ error: '文件不存在' }); return; }
  const sets: string[] = [];
  const vals: any[] = [];
  if (req.body.category !== undefined) { sets.push('category = ?'); vals.push(req.body.category); }
  if (req.body.name !== undefined) { sets.push('name = ?'); vals.push(req.body.name); }
  if (req.body.path !== undefined) {
    if (typeof req.body.path !== 'string' || !hostedFilePathAllowed(req, userId, req.body.path)) {
      res.status(403).json({ error: '网络版禁止登记后端宿主机路径', code: 'HOSTED_HOST_PATH_DENIED' });
      return;
    }
    sets.push('path = ?'); vals.push(req.body.path);
  }
  if (sets.length === 0) { res.json({ data: rowToFile(existing) }); return; }
  vals.push(fileId);
  db.prepare(`UPDATE conversation_file SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  const row = db.prepare('SELECT * FROM conversation_file WHERE id = ?').get(fileId);
  res.json({ data: rowToFile(row) });
});

// DELETE /api/conversations/:id/files/:fileId —— 删除文件记录（物理文件由前端/调用方处理）
router.delete('/:id/files/:fileId', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const fileId = req.params.fileId;
  if (!guardConvWrite(res, cid, userId)) return;
  const existing = db.prepare('SELECT * FROM conversation_file WHERE id = ? AND conversation_id = ? AND user_id = ?').get(fileId, cid, userId);
  if (!existing) { res.status(404).json({ error: '文件不存在' }); return; }
  db.prepare('DELETE FROM conversation_file WHERE id = ?').run(fileId);
  res.json({ ok: true });
});

export default router;
