/** 平台清单重复副本去重（唯一展示出口：Models.vue#filteredPlatforms）。
 *  同一协议 + 地址 + 名称 + 凭证头的平台是重复副本（如 codebuddy / workbuddy 重复建同一订阅），
 *  列表只保留一条，不把完全相同的卡片平铺成多张。
 *  不同名称或不同 headers_json（不同凭证）不合并，避免隐藏真正不同的订阅账号。
 */
export interface DedupablePlatform {
  id?: string;
  name?: string;
  protocol?: string;
  api_url?: string;
  headers_json?: string | null;
}

export function dedupePlatformList<T extends DedupablePlatform>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const key = [r.protocol || '', r.api_url || '', r.name || '', r.headers_json || ''].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
