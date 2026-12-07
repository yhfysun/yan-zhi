/**
 * 页面状态签名（Skyvern validator 思路，导出供前端回执与测试）。
 * url + title + 编号元素清单（index:tag 序列）的 djb2 轻量哈希 + 元素数。
 */
export function computePageStateSignature(data: {
  url?: string;
  title?: string;
  interactive?: any[];
  interactiveCount?: number;
}): string {
  const sigSrc = `${data.url || ''}|${data.title || ''}|${(data.interactive || []).map((e: any) => `${e.index}:${e.tag}`).join(',')}`;
  let sig = 5381;
  for (let i = 0; i < sigSrc.length; i++) { sig = ((sig << 5) + sig + sigSrc.charCodeAt(i)) >>> 0; }
  return `sig${sig.toString(16)}#${data.interactiveCount ?? (data.interactive || []).length}`;
}
