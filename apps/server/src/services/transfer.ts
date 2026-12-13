// 跨设备文件互传 · 服务层（2026-12-11，P1）。
// ------------------------------------------------------------------
// 借鉴 TwinDesk fx2 的三点（不引入其代码，也不引入独立进程 —— 言智体量不需要）：
//   1) 分片并行拉取：接收端按 index 自行并发拉，服务端只做按序落盘；
//   2) 流式哈希校验：整文件 hash 随 accept / file.end 下发，接收端**不重读整文件**；
//   3) 接收端背压：拉取由接收端按需发起，服务端不主动推大文件。
//
// 硬化项（同样借鉴 fx2）：**临时文件名由服务端生成**，发送端不能指定 ——
// 发送端若能命名，落盘路径就等于被客户端控制（路径穿越 / 覆盖既有文件）。
//
// 约束：单文件上限 2GB、分片 4MB；会话 30 分钟无进展自动清理；accept / cancel 后立即删分片。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuid } from 'uuid';
import { db, dataDir } from '../db.js';
import { publishToChannel } from './device-channel.js';
import { registerLocalCapability } from './devices.js';

// 能力登记：本节点支持文件互传（GET /api/devices/hello 的 capabilities 由此推导）
registerLocalCapability('transfer');

/** 分片大小：4MB（与方案约束一致；也是 HTTP body 上限的合理量级） */
export const TRANSFER_CHUNK_SIZE = 4 * 1024 * 1024;
/** 单文件上限：2GB */
export const TRANSFER_MAX_SIZE = 2 * 1024 * 1024 * 1024;
/** 会话闲置多久后自动清理（防半截传输把磁盘占满） */
const SESSION_TTL_MS = 30 * 60 * 1000;

export type TransferStatus = 'offered' | 'receiving' | 'completed' | 'cancelled';

export interface TransferSession {
  id: string;
  deviceId: string;
  deviceName: string;
  fileName: string;
  size: number;
  chunks: number;
  /** 发送端声明的整文件 hash（sha1 hex）；接收端据此校验 */
  hash: string;
  status: TransferStatus;
  createdAt: number;
  updatedAt: number;
}

export interface CreateOfferInput {
  deviceId: string;
  deviceName?: string;
  fileName: string;
  size: number;
  hash: string;
}

/** 分片目录：dataDir/transfer/<id>/（惰性建目录；id 由服务端生成，天然无穿越风险） */
export function transferDir(id: string): string {
  const d = path.join(dataDir, 'transfer', id);
  try { fs.mkdirSync(d, { recursive: true }); } catch { /* 已存在或权限问题：写分片时会暴露 */ }
  return d;
}

function rowToSession(r: any): TransferSession {
  return {
    id: r.id,
    deviceId: r.device_id,
    deviceName: r.device_name || '',
    fileName: r.file_name,
    size: Number(r.size) || 0,
    chunks: Number(r.chunks) || 0,
    hash: r.hash || '',
    status: (r.status || 'offered') as TransferStatus,
    createdAt: Number(r.created_at) || 0,
    updatedAt: Number(r.updated_at) || 0,
  };
}

/** 清理过期会话（分片 + 行）。每次 offer / accept 时顺手跑一遍。 */
function cleanupExpired(): void {
  const cutoff = Date.now() - SESSION_TTL_MS;
  let rows: any[] = [];
  try {
    rows = db.prepare('SELECT id FROM transfer_session WHERE updated_at < ?').all(cutoff) as any[];
  } catch { return; }
  for (const r of rows) {
    try { fs.rmSync(path.join(dataDir, 'transfer', String(r.id)), { recursive: true, force: true }); } catch { /* 已清理 */ }
  }
  if (rows.length) {
    try { db.prepare('DELETE FROM transfer_session WHERE updated_at < ?').run(cutoff); } catch { /* ignore */ }
  }
}

/**
 * 声明一次传输（发送端入口）。返回会话；分片数由服务端按 size 计算，发送端不指定。
 * 校验：文件名只取 basename（发送端不能带路径）、大小 0 < size <= 2GB、hash 必须是 sha1 hex。
 */
export function createOffer(userId: string, input: CreateOfferInput): TransferSession {
  cleanupExpired();
  const size = Number(input.size);
  if (!Number.isFinite(size) || size <= 0) throw new Error('size 必须是正整数');
  if (size > TRANSFER_MAX_SIZE) throw new Error(`单文件上限 ${Math.floor(TRANSFER_MAX_SIZE / 1024 / 1024 / 1024)}GB`);
  const rawName = String(input.fileName || '').trim();
  if (!rawName) throw new Error('fileName 不能为空');
  // 只取 basename：发送端不能指定落盘路径（fx2 硬化项）
  const fileName = path.basename(rawName).slice(0, 255);
  const hash = String(input.hash || '').trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(hash)) throw new Error('hash 必须是 sha1 hex（40 位）');
  const deviceId = String(input.deviceId || '').trim();
  if (!deviceId || deviceId.length > 64 || !/^[A-Za-z0-9_.-]+$/.test(deviceId)) {
    throw new Error('deviceId 非法（仅允许字母数字与 _ . -，长度 1-64）');
  }
  const chunks = Math.max(1, Math.ceil(size / TRANSFER_CHUNK_SIZE));
  const id = uuid();
  const now = Date.now();
  db.prepare(
    `INSERT INTO transfer_session
       (id, user_id, device_id, device_name, file_name, size, chunks, hash, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'offered', ?, ?)`,
  ).run(id, userId, deviceId, String(input.deviceName || deviceId).slice(0, 64), fileName, size, chunks, hash, now, now);
  const session = rowToSession(db.prepare('SELECT * FROM transfer_session WHERE id = ?').get(id));
  // 通知其他设备：有一次传输可接收（接收端据此决定是否 accept）
  try {
    publishToChannel(userId, 'transfer', { t: 'offer', session }, { exceptDeviceId: deviceId });
  } catch { /* 通道异常不影响会话创建 */ }
  return session;
}

function getSession(userId: string, id: string): TransferSession | null {
  if (!/^[0-9a-fA-F-]{8,64}$/.test(String(id || ''))) return null;
  const row = db.prepare('SELECT * FROM transfer_session WHERE id = ? AND user_id = ?').get(id, userId) as any;
  return row ? rowToSession(row) : null;
}

/**
 * 写入一个分片（发送端）。index 必须落在 [0, chunks)；除最后一片外大小必须等于分片大小。
 * 返回已收到的分片数（接收端据此判断是否齐全）。
 */
export function writeChunk(userId: string, id: string, index: number, buf: Buffer): { ok: boolean; received: number } {
  const s = getSession(userId, id);
  if (!s) throw new Error('传输会话不存在或已过期');
  if (s.status === 'completed' || s.status === 'cancelled') throw new Error(`会话已${s.status === 'completed' ? '完成' : '取消'}`);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= s.chunks) throw new Error(`分片序号非法（0-${s.chunks - 1}）`);
  if (!buf || !buf.length) throw new Error('分片内容为空');
  const isLast = i === s.chunks - 1;
  if (!isLast && buf.length !== TRANSFER_CHUNK_SIZE) throw new Error(`非末分片必须是 ${TRANSFER_CHUNK_SIZE} 字节`);
  if (isLast && buf.length > TRANSFER_CHUNK_SIZE) throw new Error(`末分片不能超过 ${TRANSFER_CHUNK_SIZE} 字节`);
  // 落盘文件名由服务端拼（<index>.part），客户端无法影响路径
  fs.writeFileSync(path.join(transferDir(s.id), `${i}.part`), buf);
  db.prepare('UPDATE transfer_session SET status = ?, updated_at = ? WHERE id = ?').run('receiving', Date.now(), s.id);
  let received = 0;
  try {
    received = (fs.readdirSync(transferDir(s.id)).filter((f) => f.endsWith('.part')).length);
  } catch { received = 0; }
  return { ok: true, received };
}

/** 读取一个分片（接收端拉取）；缺失返回 null。 */
export function readChunk(userId: string, id: string, index: number): Buffer | null {
  const s = getSession(userId, id);
  if (!s) return null;
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= s.chunks) return null;
  const file = path.join(transferDir(s.id), `${i}.part`);
  try { return fs.readFileSync(file); } catch { return null; }
}

export interface AcceptResult {
  session: TransferSession;
  /** 服务端流式算出的整文件 hash（接收端据此校验，不必自己重读整文件） */
  hash: string;
  /** 与发送端声明的 hash 是否一致 */
  verified: boolean;
  /** 实际收到的字节数 */
  bytes: number;
}

/**
 * 接收端确认接收完成：服务端**流式**读分片算整文件 hash（不把整文件读进内存），
 * 与 offer 声明比对；一致则标记完成并清理分片。
 * 不一致也返回结果（verified=false），由接收端决定是否重传 —— 服务端不替客户端做删除决策。
 */
export function acceptTransfer(userId: string, id: string): AcceptResult {
  const s = getSession(userId, id);
  if (!s) throw new Error('传输会话不存在或已过期');
  if (s.status === 'completed') {
    return { session: s, hash: s.hash, verified: true, bytes: s.size };
  }
  const dir = transferDir(s.id);
  const h = createHash('sha1');
  let bytes = 0;
  for (let i = 0; i < s.chunks; i++) {
    const file = path.join(dir, `${i}.part`);
    if (!fs.existsSync(file)) throw new Error(`分片 ${i} 尚未收到，无法完成`);
    const buf = fs.readFileSync(file);
    h.update(buf);
    bytes += buf.length;
  }
  const hash = h.digest('hex');
  const verified = hash === s.hash && bytes === s.size;
  const status: TransferStatus = verified ? 'completed' : 'receiving';
  db.prepare('UPDATE transfer_session SET status = ?, updated_at = ? WHERE id = ?').run(status, Date.now(), s.id);
  const session = getSession(userId, id) as TransferSession;
  if (verified) {
    // 完成即清理分片（临时目录随会话结束清理）
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    try {
      publishToChannel(userId, 'transfer', { t: 'file.end', session, hash }, { exceptDeviceId: s.deviceId });
    } catch { /* 通道异常不影响完成态 */ }
  }
  return { session, hash, verified, bytes };
}

/** 取消 / 删除一次传输（发送端或接收端均可），立即清理分片。 */
export function cancelTransfer(userId: string, id: string): boolean {
  const s = getSession(userId, id);
  if (!s) return false;
  try { fs.rmSync(path.join(dataDir, 'transfer', s.id), { recursive: true, force: true }); } catch { /* ignore */ }
  try { db.prepare('DELETE FROM transfer_session WHERE id = ? AND user_id = ?').run(s.id, userId); } catch { /* ignore */ }
  try {
    publishToChannel(userId, 'transfer', { t: 'cancelled', id: s.id }, {});
  } catch { /* ignore */ }
  return true;
}

/** 会话列表（本机视角）。 */
export function listTransfers(userId: string): TransferSession[] {
  cleanupExpired();
  const rows = db.prepare('SELECT * FROM transfer_session WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(userId) as any[];
  return rows.map(rowToSession);
}
