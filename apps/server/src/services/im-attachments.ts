import { mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { db, dataDir } from '../db.js';
import { readImConnectorConfig } from './im-credentials.js';
import { getTenantToken } from './im/providers/feishu-client.js';
import { getWecomToken } from './im/providers/wecom.js';
import { getDingtalkToken } from './im/providers/dingtalk.js';
import { assertImStorageQuota } from './im-storage.js';
import { assertImFileSignature } from './im/shared.js';
import { fetchOutbound, readResponseBytesLimited } from './outbound-url.js';

export const IM_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;
export const IM_ATTACHMENT_MAX_FILES = 8;

export interface ImAttachmentDescriptor {
  kind: 'image' | 'file';
  key: string;
  name?: string;
  mimeType?: string;
}

export interface StoredImAttachment {
  kind: 'image' | 'file';
  name: string;
  mimeType: string;
  size: number;
  path: string;
}

function cleanPart(value: string): string {
  return String(value || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) || 'item';
}

function safeFileName(value: unknown, fallback: string): string {
  const normalized = String(value || '').replace(/\\/g, '/');
  const raw = basename(normalized)
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .trim()
    .slice(0, 160);
  return raw && raw !== '.' && raw !== '..' ? raw : fallback;
}

function extensionForMime(mimeType: string): string {
  const map: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/bmp': '.bmp',
    'text/plain': '.txt',
    'application/pdf': '.pdf',
  };
  return map[mimeType.split(';')[0].trim().toLowerCase()] || '';
}

function fileNameFromDisposition(value: string | null): string {
  if (!value) return '';
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(value)?.[1];
  if (utf8) {
    try { return decodeURIComponent(utf8); } catch { /* ignore */ }
  }
  return /filename="?([^";]+)"?/i.exec(value)?.[1] || '';
}

export function appendImAttachmentsToText(text: string, attachments: StoredImAttachment[]): string {
  if (!attachments.length) return String(text || '').trim();
  const lines = attachments.map((attachment) => (
    attachment.kind === 'image'
      ? `已存档: ${attachment.path}`
      : `文件附件: ${attachment.path}`
  ));
  return [
    String(text || '').trim() || (attachments.some((item) => item.kind === 'image')
      ? '用户发送了图片附件，请结合图片内容处理。'
      : '用户发送了文件附件，请读取并处理。'),
    '【IM 附件】',
    ...lines,
  ].join('\n');
}

export async function storeImAttachment(input: {
  userId: string;
  connectorId: string;
  messageId: string;
  index: number;
  descriptor: ImAttachmentDescriptor;
  bytes: Buffer;
  mimeType?: string;
  fileName?: string;
}): Promise<StoredImAttachment> {
  if (input.bytes.length > IM_ATTACHMENT_MAX_BYTES) {
    throw new Error('附件超过 20MB 限制');
  }
  assertImFileSignature(input.bytes, input.descriptor.kind);
  const mimeType = String(input.mimeType || input.descriptor.mimeType || 'application/octet-stream')
    .split(';')[0].trim().toLowerCase();
  const fallbackExtension = input.descriptor.kind === 'image'
    ? extensionForMime(mimeType) || extname(input.descriptor.name || '') || '.png'
    : extname(input.descriptor.name || '') || extensionForMime(mimeType);
  const fallback = `${input.descriptor.kind}-${input.index + 1}${fallbackExtension}`;
  const name = safeFileName(input.fileName || input.descriptor.name, fallback);
  const directory = join(
    dataDir,
    'im-attachments',
    cleanPart(input.userId),
    cleanPart(input.connectorId),
    cleanPart(input.messageId),
  );
  await mkdir(directory, { recursive: true });
  const path = join(directory, `${String(input.index + 1).padStart(2, '0')}-${name}`);
  const existing = await stat(path).catch(() => null);
  if (existing) {
    return {
      kind: input.descriptor.kind,
      name,
      mimeType,
      size: existing.size,
      path,
    };
  }
  await assertImStorageQuota(input.userId, input.bytes.length);
  let size = input.bytes.length;
  try {
    await writeFile(path, input.bytes, { flag: 'wx' });
  } catch (error: any) {
    if (error?.code !== 'EEXIST') throw error;
    size = (await stat(path)).size;
  }
  return {
    kind: input.descriptor.kind,
    name,
    mimeType,
    size,
    path,
  };
}

export async function downloadFeishuImAttachments(input: {
  userId: string;
  connectorId: string;
  platformMessageId: string;
  attachments: ImAttachmentDescriptor[];
}): Promise<StoredImAttachment[]> {
  if (!input.attachments.length) return [];
  const connector = db.prepare(
    'SELECT * FROM im_connector WHERE id = ? AND user_id = ? AND enabled = 1',
  ).get(input.connectorId, input.userId) as any;
  if (!connector) throw new Error('连接器不存在');
  const config = readImConnectorConfig(connector);
  if (!config.appId || !config.appSecret) throw new Error('飞书连接器缺少 appId/appSecret');
  const token = await getTenantToken(config.appId, config.appSecret);
  const stored: StoredImAttachment[] = [];
  for (const [index, descriptor] of input.attachments.slice(0, IM_ATTACHMENT_MAX_FILES).entries()) {
    const url = `https://open.feishu.cn/open-apis/im/v1/messages/${encodeURIComponent(input.platformMessageId)}/resources/${encodeURIComponent(descriptor.key)}?type=${descriptor.kind}`;
    const res = await fetchOutbound(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    }, { label: '飞书附件地址' });
    if (!res.ok) throw new Error(`附件下载失败: HTTP ${res.status}`);
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > IM_ATTACHMENT_MAX_BYTES) throw new Error('附件超过 20MB 限制');
    const bytes = await readResponseBytesLimited(res, IM_ATTACHMENT_MAX_BYTES);
    stored.push(await storeImAttachment({
      userId: input.userId,
      connectorId: input.connectorId,
      messageId: input.platformMessageId,
      index,
      descriptor,
      bytes,
      mimeType: res.headers.get('content-type') || descriptor.mimeType,
      fileName: fileNameFromDisposition(res.headers.get('content-disposition')) || descriptor.name,
    }));
  }
  return stored;
}

function requireConnector(userId: string, connectorId: string): any {
  const connector = db.prepare(
    'SELECT * FROM im_connector WHERE id = ? AND user_id = ? AND enabled = 1',
  ).get(connectorId, userId) as any;
  if (!connector) throw new Error('连接器不存在或已禁用');
  return connector;
}

export async function downloadWecomImAttachment(input: {
  userId: string;
  connectorId: string;
  messageId: string;
  mediaId: string;
  kind: 'image' | 'file';
  name?: string;
}): Promise<StoredImAttachment> {
  const connector = requireConnector(input.userId, input.connectorId);
  const config = readImConnectorConfig(connector);
  if (!config.corpId || !config.secret) throw new Error('企业微信连接器缺少 corpId/secret');
  const token = await getWecomToken(String(config.corpId), String(config.secret));
  const res = await fetchOutbound(
    `https://qyapi.weixin.qq.com/cgi-bin/media/get?access_token=${encodeURIComponent(token)}&media_id=${encodeURIComponent(input.mediaId)}`,
    { signal: AbortSignal.timeout(30_000) },
    { label: '企业微信附件地址' },
  );
  const contentType = String(res.headers.get('content-type') || '');
  if (!res.ok || contentType.includes('application/json')) {
    let detail = `HTTP ${res.status}`;
    try {
      const data = await res.json() as any;
      detail = data?.errmsg || detail;
    } catch { /* ignore */ }
    throw new Error(`企业微信附件下载失败: ${detail}`);
  }
  const bytes = await readResponseBytesLimited(res, IM_ATTACHMENT_MAX_BYTES);
  return storeImAttachment({
    userId: input.userId,
    connectorId: input.connectorId,
    messageId: input.messageId,
    index: 0,
    descriptor: { kind: input.kind, key: input.mediaId, name: input.name || '' },
    bytes,
    mimeType: contentType || undefined,
    fileName: fileNameFromDisposition(res.headers.get('content-disposition')) || input.name,
  });
}

export async function downloadDingtalkImAttachment(input: {
  userId: string;
  connectorId: string;
  messageId: string;
  downloadCode: string;
  kind: 'image' | 'file';
  name?: string;
}): Promise<StoredImAttachment> {
  const connector = requireConnector(input.userId, input.connectorId);
  const config = readImConnectorConfig(connector);
  if (!config.clientId || !config.clientSecret) {
    throw new Error('钉钉连接器缺少 clientId/clientSecret');
  }
  const token = await getDingtalkToken(String(config.clientId), String(config.clientSecret));
  const robotCode = String(config.robotCode || config.clientId);
  const metaRes = await fetchOutbound(
    'https://api.dingtalk.com/v1.0/robot/messageFiles/download',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-acs-dingtalk-access-token': token,
      },
      body: JSON.stringify({ downloadCode: input.downloadCode, robotCode }),
      signal: AbortSignal.timeout(30_000),
    },
    { label: '钉钉附件地址' },
  );
  const meta = await metaRes.json() as any;
  const downloadUrl = String(meta?.downloadUrl || '');
  if (!metaRes.ok || !downloadUrl) {
    throw new Error(`钉钉附件下载失败: ${meta?.message || metaRes.status}`);
  }
  const url = new URL(downloadUrl);
  if (url.protocol !== 'https:') throw new Error('钉钉附件下载地址不安全');
  const res = await fetchOutbound(url, { signal: AbortSignal.timeout(30_000) }, { label: '钉钉附件地址' });
  if (!res.ok) throw new Error(`钉钉附件下载失败: HTTP ${res.status}`);
  const bytes = await readResponseBytesLimited(res, IM_ATTACHMENT_MAX_BYTES);
  return storeImAttachment({
    userId: input.userId,
    connectorId: input.connectorId,
    messageId: input.messageId,
    index: 0,
    descriptor: { kind: input.kind, key: input.downloadCode, name: input.name || '' },
    bytes,
    mimeType: res.headers.get('content-type') || undefined,
    fileName: fileNameFromDisposition(res.headers.get('content-disposition')) || input.name,
  });
}
