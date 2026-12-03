import { mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { db, dataDir } from '../db.js';
import { readImConnectorConfig } from './im-credentials.js';
import { getTenantToken } from './im/providers/feishu-client.js';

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
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`附件下载失败: HTTP ${res.status}`);
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > IM_ATTACHMENT_MAX_BYTES) throw new Error('附件超过 20MB 限制');
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > IM_ATTACHMENT_MAX_BYTES) throw new Error('附件超过 20MB 限制');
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
