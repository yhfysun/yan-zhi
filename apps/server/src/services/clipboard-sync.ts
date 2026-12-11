// 跨设备剪贴板同步服务（2026-12-10，P0）。
// ------------------------------------------------------------------
// 场景：桌面端 ↔ 移动端共用一份「最近复制」，对齐 TwinDesk 的 newest copy wins 口径 ——
//       任意一端复制，其余设备都能粘贴；同内容只刷时间不重复占坑。
// 链路：采集端（桌面 main.cjs / 移动端 clipboard-sync）→ POST /api/clipboard-sync/push →
//       消费端轮询 GET /api/clipboard-sync?since= 或订阅 SSE /stream。
// 设计取舍（与验证码中继同一套鉴权与落库哲学）：
//   1) 配对令牌复用 verification-codes 的 app_config 存储 —— 移动端只填一次令牌，
//      验证码与剪贴板两个能力共用，不再造第二套配对。
//   2) 落库而非内存：重启不丢，可回看；TTL 不做 —— 剪贴板历史由采集端自己的保留时长管理，
//      服务端只保留最近 MAX_KEEP 条（同步池，不是历史权威副本）。
//   3) 敏感内容在服务端再拦一次（与桌面 main.cjs CLIP_SENSITIVE_RULES 同口径）：
//      采集端跳过敏感条目是第一道门，服务端拒绝入库是最终守门员 —— 拿到令牌的设备
//      不能借道把私钥/API Key 推进同步池。
//   4) 图片落 dataDir/clipboard-sync-assets/<hash>.png（内容寻址，重推同图幂等覆盖），
//      库里只存文件名，读取走 /api/clipboard-sync/asset/:id。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuid } from 'uuid';
import { db, dataDir } from '../db.js';

/** 与桌面端 main.cjs 的 CLIP_MAX_TEXT / CLIP_MAX_HTML 同上限：超限内容不同步（本地仍可采集） */
export const CLIP_SYNC_MAX_TEXT = 100 * 1024;
export const CLIP_SYNC_MAX_HTML = 256 * 1024;
/** 单图上限（原始字节，base64 前约 8MB —— 与移动端 share-inbox 的 6MB 附件上限同量级） */
export const CLIP_SYNC_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** 同步池保留上限：只留最近 500 条，淘汰最旧的 */
const MAX_KEEP = 500;

const SYNC_KINDS = new Set(['text', 'html', 'image']);

/** 敏感内容识别（与 main.cjs CLIP_SENSITIVE_RULES 同口径）：私钥 / AWS AK / OpenAI 风格 key / JWT */
const CLIP_SYNC_SENSITIVE_RULES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
];

export function looksSensitive(text: string): boolean {
  return CLIP_SYNC_SENSITIVE_RULES.some((re) => re.test(text));
}

export interface ClipboardSyncPushInput {
  deviceId: string;
  deviceName?: string;
  kind: string;
  text?: string;
  html?: string;
  /** PNG/JPEG 字节的 base64（image 条目必填） */
  imageBase64?: string;
  sourceApp?: string;
}

export interface ClipboardSyncItem {
  id: string;
  deviceId: string;
  deviceName: string;
  kind: string;
  text: string;
  html: string;
  /** 图片条目的读取地址（相对 API 根）；非图片为空串 */
  assetUrl: string;
  bytes: number;
  sourceApp: string;
  createdAt: number;
}

/** 同步资产目录：dataDir/clipboard-sync-assets/（惰性建目录） */
export function clipSyncAssetsDir(): string {
  const d = path.join(dataDir, 'clipboard-sync-assets');
  try { fs.mkdirSync(d, { recursive: true }); } catch { /* 已存在或权限问题：落盘失败会在 push 暴露 */ }
  return d;
}

/** 内容指纹：kind + 文本 + 富文本 + 图片字节 —— 跨设备判断「是不是同一条内容」的唯一依据 */
function hashOf(kind: string, text: string, html: string, imageBytes: Buffer | null): string {
  const h = createHash('sha1');
  h.update(kind);
  h.update('\u0000');
  h.update(text);
  h.update('\u0000');
  h.update(html);
  h.update('\u0000');
  if (imageBytes) h.update(imageBytes);
  return h.digest('hex');
}

function rowToItem(r: any): ClipboardSyncItem {
  return {
    id: r.id,
    deviceId: r.device_id,
    deviceName: r.device_name || '',
    kind: r.kind,
    text: r.text || '',
    html: r.html || '',
    assetUrl: r.image_file ? `/api/clipboard-sync/asset/${r.id}` : '',
    bytes: Number(r.bytes) || 0,
    sourceApp: r.source_app || '',
    createdAt: Number(r.created_at),
  };
}

/** 顺手清理：只留最近 MAX_KEEP 条（同步池滚动窗口）。 */
function cleanup(userId: string) {
  try {
    db.prepare(
      `DELETE FROM clipboard_sync_item WHERE id IN (
         SELECT id FROM clipboard_sync_item WHERE user_id = ?
         ORDER BY created_at DESC LIMIT -1 OFFSET ?
       )`,
    ).run(userId, MAX_KEEP);
  } catch { /* 清理失败不影响主流程 */ }
}

export interface PushResult {
  item: ClipboardSyncItem;
  /** true = 同内容已在池中（本次只刷新时间与来源设备） */
  duplicate: boolean;
}

/**
 * 推送一条剪贴板内容。
 * 校验失败抛错（路由层转 400/403）；敏感内容抛专用错误由路由转 403。
 */
export function pushClipboardItem(userId: string, input: ClipboardSyncPushInput): PushResult {
  const kind = String(input.kind || '').trim();
  if (!SYNC_KINDS.has(kind)) throw new Error('kind 必须是 text / html / image 之一');

  const text = kind === 'image' ? '' : String(input.text || '');
  const html = kind === 'html' ? String(input.html || '') : '';
  if (kind !== 'image' && !text && !html) throw new Error('text / html 不能同时为空');
  if (text.length > CLIP_SYNC_MAX_TEXT) throw new Error(`文本超过同步上限 ${Math.floor(CLIP_SYNC_MAX_TEXT / 1024)}KB`);
  if (html.length > CLIP_SYNC_MAX_HTML) throw new Error(`富文本超过同步上限 ${Math.floor(CLIP_SYNC_MAX_HTML / 1024)}KB`);

  let imageBytes: Buffer | null = null;
  if (kind === 'image') {
    const b64 = String(input.imageBase64 || '').replace(/^data:image\/[a-z+]+;base64,/i, '');
    if (!b64) throw new Error('image 条目缺少 imageBase64');
    // Node 的 base64 解码是宽容的（静默跳过非法字符），'!!!not-base64!!!' 也能解出字节 ——
    // 先做字符集校验再解码，不让垃圾输入落盘成「图片」资产（测试抓出的坑）。
    if (!/^[A-Za-z0-9+/=\r\n_-]+$/.test(b64)) throw new Error('imageBase64 不是合法的 base64 图片');
    imageBytes = Buffer.from(b64, 'base64');
    if (!imageBytes.length) throw new Error('imageBase64 不是合法的 base64 图片');
    if (imageBytes.length > CLIP_SYNC_MAX_IMAGE_BYTES) {
      throw new Error(`图片超过同步上限 ${Math.floor(CLIP_SYNC_MAX_IMAGE_BYTES / 1024 / 1024)}MB`);
    }
  }

  // 敏感内容最终守门员：只对文本类内容做正则（图片不做 OCR，成本不成比例）
  if (looksSensitive(text) || looksSensitive(html)) {
    const err = new Error('内容命中敏感信息规则，已拒绝同步（私钥 / API Key / JWT 不入同步池）');
    (err as any).sensitive = true;
    throw err;
  }

  const deviceId = String(input.deviceId || '').trim();
  if (!deviceId || deviceId.length > 64 || !/^[A-Za-z0-9_.-]+$/.test(deviceId)) {
    throw new Error('deviceId 非法（仅允许字母数字与 _ . -，长度 1-64）');
  }
  const deviceName = String(input.deviceName || deviceId).slice(0, 64);
  const sourceApp = String(input.sourceApp || '').slice(0, 64);
  const hash = hashOf(kind, text, html, imageBytes);
  const now = Date.now();

  // newest copy wins：同 (user, hash) 已在池中 → 只刷新时间与来源设备，不新增行
  const dup = db.prepare(
    'SELECT id FROM clipboard_sync_item WHERE user_id = ? AND hash = ? LIMIT 1',
  ).get(userId, hash) as any;
  if (dup) {
    db.prepare(
      'UPDATE clipboard_sync_item SET created_at = ?, device_id = ?, device_name = ?, source_app = ? WHERE id = ?',
    ).run(now, deviceId, deviceName, sourceApp, dup.id);
    cleanup(userId);
    return { item: rowToItem(db.prepare('SELECT * FROM clipboard_sync_item WHERE id = ?').get(dup.id)), duplicate: true };
  }

  // 图片落盘：内容寻址文件名，重推同图幂等覆盖
  let imageFile: string | null = null;
  if (imageBytes) {
    const file = `${hash}.png`;
    try {
      fs.writeFileSync(path.join(clipSyncAssetsDir(), file), imageBytes);
      imageFile = file;
    } catch (e) {
      throw new Error(`图片落盘失败: ${(e as Error).message}`);
    }
  }

  const id = uuid();
  db.prepare(
    `INSERT INTO clipboard_sync_item
       (id, user_id, device_id, device_name, kind, text, html, image_file, hash, bytes, source_app, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, userId, deviceId, deviceName, kind,
    text || null, html || null, imageFile, hash,
    imageBytes ? imageBytes.length : Buffer.byteLength(text || html || '', 'utf8'),
    sourceApp || null, now,
  );
  cleanup(userId);
  const item = rowToItem(db.prepare('SELECT * FROM clipboard_sync_item WHERE id = ?').get(id));
  // 实时广播（SSE 订阅者）：失败不影响落库
  for (const fn of listeners) {
    try { fn(item); } catch { /* 订阅者回调异常不传染 */ }
  }
  return { item, duplicate: false };
}

/** 增量拉取：created_at > since 的条目（升序），limit 默认 50、上限 200。 */
export function pullClipboardItems(userId: string, since = 0, limit = 50): ClipboardSyncItem[] {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const safeSince = Math.max(Number(since) || 0, 0);
  const rows = db.prepare(
    `SELECT * FROM clipboard_sync_item WHERE user_id = ? AND created_at > ? ORDER BY created_at ASC LIMIT ?`,
  ).all(userId, safeSince, safeLimit) as any[];
  return rows.map(rowToItem);
}

/** 当前游标：首次接入时用它做 since（拿池内最新一条的时间，只收后续新增）。 */
export function latestCursor(userId: string): number {
  const row = db.prepare(
    'SELECT MAX(created_at) AS t FROM clipboard_sync_item WHERE user_id = ?',
  ).get(userId) as any;
  return Number(row?.t) || 0;
}

/** 读取同步图片的落盘路径；条目不存在 / 非图片 / 文件已丢 → null。 */
export function readClipSyncAssetPath(userId: string, id: string): string | null {
  if (!/^[0-9a-fA-F-]{8,64}$/.test(id)) return null;
  const row = db.prepare(
    'SELECT image_file FROM clipboard_sync_item WHERE id = ? AND user_id = ?',
  ).get(id, userId) as any;
  const file = String(row?.image_file || '');
  if (!file || file.includes('/') || file.includes('\\') || file.includes('..')) return null;
  const full = path.join(clipSyncAssetsDir(), file);
  try { fs.accessSync(full); return full; } catch { return null; }
}

/** 清空同步池（用户手动「清除」）。返回删除行数；顺手清空资产目录。 */
export function clearClipboardSync(userId: string): number {
  const rows = db.prepare('SELECT image_file FROM clipboard_sync_item WHERE user_id = ? AND image_file IS NOT NULL').all(userId) as any[];
  for (const r of rows) {
    try { fs.unlinkSync(path.join(clipSyncAssetsDir(), String(r.image_file))); } catch { /* 已被清理 */ }
  }
  const r = db.prepare('DELETE FROM clipboard_sync_item WHERE user_id = ?').run(userId);
  return r.changes || 0;
}

// ===== SSE 实时广播 =====
type ClipSyncListener = (item: ClipboardSyncItem) => void;
const listeners = new Set<ClipSyncListener>();

/** 订阅新条目广播（SSE 路由用）；返回取消订阅函数。 */
export function onClipboardSyncItem(fn: ClipSyncListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
