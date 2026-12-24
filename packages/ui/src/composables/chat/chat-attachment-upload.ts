import type { RuntimePlatform } from '@yan-zhi/shared';
import { api } from '../../api/client';
import { usesServerFileStorage } from './server-file-access';

export interface PendingChatAttachment {
  name: string;
  size: number;
  type: string;
  dataUrl: string;
}

export interface ServerUploadedChatFile {
  id?: string;
  name?: string;
  path: string;
  mimeType?: string;
  size?: number;
}

/**
 * Web and mobile renderers do not own the server workspace. Their attachments
 * must be sent as bytes to the conversation upload API instead of being written
 * through the browser file-system adapter.
 */
export function storesChatAttachmentsOnServer(platform: RuntimePlatform): boolean {
  return usesServerFileStorage(platform);
}

export function base64PayloadOf(dataUrl: string): string {
  const raw = String(dataUrl || '');
  const match = /^data:[^;,]*;base64,([\s\S]+)$/i.exec(raw);
  if (!match) throw new Error('附件内容格式无效（缺少 base64 数据）');
  const payload = match[1].replace(/\s+/g, '');
  if (!payload) throw new Error('附件内容为空');
  return payload;
}

export async function uploadChatAttachmentToServer(
  conversationId: string,
  file: PendingChatAttachment,
  post: typeof api.post = api.post,
): Promise<ServerUploadedChatFile> {
  const cid = String(conversationId || '').trim();
  if (!cid) throw new Error('缺少会话 ID，无法上传到服务器');

  const result = await post<ServerUploadedChatFile>(
    `/conversations/${encodeURIComponent(cid)}/files/upload`,
    {
      name: file.name,
      category: 'upload',
      base64: base64PayloadOf(file.dataUrl),
    },
  );
  if ('error' in result) throw new Error(result.error || '服务器保存附件失败');
  if (!result.data?.path) throw new Error('服务器未返回附件保存路径');
  return result.data;
}
