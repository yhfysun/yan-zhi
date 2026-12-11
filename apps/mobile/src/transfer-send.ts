// 手机端文件互传（2026-12-11，P1）。
// ------------------------------------------------------------------
// 方案口径：复用 share-inbox —— 系统分享进来的内容增加「发送到电脑」；接收端落 Directory.Data。
//
// 链路与桌面互传页同一套协议：offer（声明文件名/大小/hash）→ 分片上传 / 并行拉取 →
// accept（服务端流式算 hash 比对，接收端不重读整文件）。
// 鉴权与剪贴板 / 通知共用同一份 endpoint + pairToken（配对只做一次）。
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { ensureIdentity } from './clipboard-sync';

const CFG_ENDPOINT = 'clip_sync_endpoint';
const CFG_TOKEN = 'clip_sync_token';

const CHUNK_SIZE = 4 * 1024 * 1024;
/** 接收端并行拉取的分片数（借鉴 fx2 的分片并行拉取） */
const PARALLEL = 4;
/** 移动端整读 / 整写的安全上限：超出给出明确 reason，不静默截断 */
export const MOBILE_TRANSFER_MAX_BYTES = 256 * 1024 * 1024;

export interface TransferSession {
  id: string;
  deviceId: string;
  deviceName: string;
  fileName: string;
  size: number;
  chunks: number;
  hash: string;
  status: string;
}

export function isTransferSupported(): boolean {
  return Capacitor.isNativePlatform();
}

function readLocal(key: string): string {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}

export function getTransferConfig(): { endpoint: string; pairToken: string } {
  return { endpoint: readLocal(CFG_ENDPOINT).replace(/\/+$/, ''), pairToken: readLocal(CFG_TOKEN) };
}

function requireConfig(): { endpoint: string; pairToken: string } {
  const cfg = getTransferConfig();
  if (!cfg.endpoint || !cfg.pairToken) {
    throw new Error('请先在「设置 → 剪贴板 → 跨设备同步」填写桌面节点地址与配对令牌');
  }
  return cfg;
}

async function sha1Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', bytes as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + step)) as unknown as number[]);
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 发送一个文件到电脑（分享进来的附件 / 用户选的文件）。 */
export async function sendToDesktop(
  fileName: string,
  bytes: Uint8Array,
): Promise<{ ok: boolean; reason?: string; sessionId?: string }> {
  try {
    const cfg = requireConfig();
    if (bytes.byteLength > MOBILE_TRANSFER_MAX_BYTES) {
      return { ok: false, reason: `移动端发送上限 ${Math.floor(MOBILE_TRANSFER_MAX_BYTES / 1024 / 1024)}MB` };
    }
    const { deviceId, deviceName } = ensureIdentity();
    const hash = await sha1Hex(bytes);
    const offerRes = await fetch(`${cfg.endpoint}/api/transfer/offer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-pair-token': cfg.pairToken },
      body: JSON.stringify({ deviceId, deviceName, fileName, size: bytes.byteLength, hash }),
    });
    const offer = await offerRes.json().catch(() => ({}));
    if (!offerRes.ok) return { ok: false, reason: offer?.error || `HTTP ${offerRes.status}` };
    const session = offer?.data?.session as TransferSession;
    const chunkSize = Number(offer?.data?.chunkSize) || CHUNK_SIZE;
    for (let i = 0; i < session.chunks; i++) {
      const part = bytes.subarray(i * chunkSize, Math.min((i + 1) * chunkSize, bytes.byteLength));
      const r = await fetch(`${cfg.endpoint}/api/transfer/${session.id}/chunk/${i}`, {
        method: 'PUT',
        headers: { 'x-pair-token': cfg.pairToken },
        body: part as unknown as BodyInit,
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        return { ok: false, reason: j?.error || `分片 ${i} 上传失败（HTTP ${r.status}）` };
      }
    }
    return { ok: true, sessionId: session.id };
  } catch (e: any) {
    return { ok: false, reason: e?.message || '发送失败' };
  }
}

/** 可接收的传输列表（电脑端发起的）。 */
export async function listTransfers(): Promise<TransferSession[]> {
  try {
    const cfg = requireConfig();
    const r = await fetch(`${cfg.endpoint}/api/transfer`, { headers: { 'x-pair-token': cfg.pairToken } });
    if (!r.ok) return [];
    const j = await r.json().catch(() => ({}));
    return Array.isArray(j?.data) ? j.data : [];
  } catch {
    return [];
  }
}

/**
 * 接收一次传输：并行拉分片 → accept（服务端流式校验）→ 落 Directory.Data。
 * 校验不通过不落盘（宁可让用户重收，也不留一个坏文件在手机上）。
 */
export async function receiveFromDesktop(
  session: TransferSession,
): Promise<{ ok: boolean; reason?: string; path?: string; bytes?: number }> {
  try {
    const cfg = requireConfig();
    if (session.size > MOBILE_TRANSFER_MAX_BYTES) {
      return { ok: false, reason: `移动端接收上限 ${Math.floor(MOBILE_TRANSFER_MAX_BYTES / 1024 / 1024)}MB` };
    }
    const parts: Uint8Array[] = new Array(session.chunks);
    let next = 0;
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= session.chunks) return;
        const r = await fetch(`${cfg.endpoint}/api/transfer/${session.id}/chunk?i=${i}`, {
          headers: { 'x-pair-token': cfg.pairToken },
        });
        if (!r.ok) throw new Error(`分片 ${i} 拉取失败（HTTP ${r.status}）`);
        parts[i] = new Uint8Array(await r.arrayBuffer());
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, session.chunks) }, () => worker()));

    const acceptRes = await fetch(`${cfg.endpoint}/api/transfer/${session.id}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-pair-token': cfg.pairToken },
      body: JSON.stringify({}),
    });
    const accept = await acceptRes.json().catch(() => ({}));
    if (!acceptRes.ok) return { ok: false, reason: accept?.error || `HTTP ${acceptRes.status}` };
    if (!accept?.data?.verified) {
      return { ok: false, reason: '哈希校验未通过（服务端流式比对），文件可能损坏，请让对方重发' };
    }

    const total = parts.reduce((n, p) => n + (p ? p.byteLength : 0), 0);
    const merged = new Uint8Array(total);
    let off = 0;
    for (const p of parts) {
      if (!p) continue;
      merged.set(p, off);
      off += p.byteLength;
    }
    const safeName = String(session.fileName || 'received.bin').split(/[/\\]/).pop() || 'received.bin';
    const path = `transfer/${Date.now()}-${safeName}`;
    await Filesystem.writeFile({
      path,
      data: toBase64(merged),
      directory: Directory.Data,
      recursive: true,
    });
    return { ok: true, path, bytes: total };
  } catch (e: any) {
    return { ok: false, reason: e?.message || '接收失败' };
  }
}

/** 取消一次传输。 */
export async function cancelTransfer(sessionId: string): Promise<boolean> {
  try {
    const cfg = requireConfig();
    const r = await fetch(`${cfg.endpoint}/api/transfer/${sessionId}`, {
      method: 'DELETE',
      headers: { 'x-pair-token': cfg.pairToken },
    });
    return r.ok;
  } catch {
    return false;
  }
}

/** 把系统分享进来的图片附件发送到电脑（main.ts 的分享入口调用）。 */
export async function sendSharedAttachmentsToDesktop(
  attachments: Array<{ name: string; size: number; type: string; dataUrl: string }>,
): Promise<{ sent: number; failed: number; lastReason?: string }> {
  let sent = 0;
  let failed = 0;
  let lastReason = '';
  for (const a of attachments) {
    const b64 = String(a.dataUrl || '').split(',')[1] || '';
    if (!b64) { failed++; lastReason = '附件内容为空'; continue; }
    const r = await sendToDesktop(a.name, fromBase64(b64));
    if (r.ok) sent++;
    else { failed++; lastReason = r.reason || '发送失败'; }
  }
  return { sent, failed, lastReason: lastReason || undefined };
}
