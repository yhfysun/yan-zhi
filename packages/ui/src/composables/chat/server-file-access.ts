import type { RuntimePlatform } from '@yan-zhi/shared';
import { API_BASE, buildRequestHeaders } from '../../api/client';

export function usesServerFileStorage(platform: RuntimePlatform): boolean {
  return platform === 'web' || platform === 'mobile';
}

export function fileNameFromAnyPath(filePath: string): string {
  return String(filePath || '').split(/[\\/]/).filter(Boolean).pop() || '';
}

/**
 * 会话产物专用流地址。Web/移动端上传的附件属于服务器受管工作区，
 * 不能走 `/api/workspace/*`（网络版该前缀需要在线本机壳，否则 403）。
 */
export function conversationFileStreamUrl(conversationId: string, fileName: string): string {
  const cid = String(conversationId || '').trim();
  const name = String(fileName || '').trim();
  if (!cid || !name) return '';
  return `${API_BASE}/conversations/${encodeURIComponent(cid)}/file-stream?name=${encodeURIComponent(name)}`;
}

export function bytesToBase64Chunked(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}

export async function readConversationFileBase64(
  conversationId: string,
  filePath: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const url = conversationFileStreamUrl(conversationId, fileNameFromAnyPath(filePath));
  if (!url) throw new Error('缺少会话 ID 或文件名，无法读取服务器文件');

  const res = await fetchImpl(url, { headers: buildRequestHeaders() });
  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    let detail = '';
    try {
      const parsed = JSON.parse(raw) as { error?: unknown; message?: unknown };
      detail = String(parsed.error || parsed.message || '').trim();
    } catch {
      detail = raw.trim();
    }
    throw new Error(detail || `读取服务器文件失败（HTTP ${res.status}）`);
  }
  return bytesToBase64Chunked(new Uint8Array(await res.arrayBuffer()));
}
