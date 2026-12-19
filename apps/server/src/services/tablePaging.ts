// 动态表格分页（2026-12-19）——移植自 agentScope harnessagent-web/src/utils/dashboardPaging.ts，
// 保证「服务端 total 权威 + 前端越界丢弃」同一口径，规避"整页重复"的已知坑。
// 言智数据集表格与前端分页器共用本文件；纯函数、零依赖、可单测。

/** 服务端 total 归一化：仅有限非负数可采信，其余返回 null（缺失绝不强转成 0）。 */
export function normalizeServerTotal(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? raw : null;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  return null;
}

/** 「加载更多」请求是否已越过结果集末尾（total 缺失则放行，宁可多拉不误停）。 */
export function isLoadMoreBeyondEnd(start: number, serverTotal: unknown): boolean {
  const total = normalizeServerTotal(serverTotal);
  if (total === null) return false;
  return start >= total;
}

export interface TablePaginationState {
  enabled: boolean;
  page: number;        // 1-based（言智路由口径）
  pageSize: number;
  total: number;
  totalPages: number;
  rangeStart: number;
  rangeEnd: number;
  hasPrev: boolean;
  hasNext: boolean;
}

export const DATASET_TABLE_PAGE_SIZE = 10;
export const DATASET_TABLE_MAX_PAGE_SIZE = 200;

/** 归一分页请求（服务端侧），返回可直接查库的 page/pageSize + offset。 */
export function resolvePageParams(
  pageRaw: unknown,
  pageSizeRaw: unknown,
  maxPageSize = DATASET_TABLE_MAX_PAGE_SIZE,
): { page: number; pageSize: number; offset: number } {
  const parsedSize = Number(pageSizeRaw);
  const pageSize = Number.isFinite(parsedSize) && parsedSize > 0
    ? Math.min(maxPageSize, Math.max(1, Math.floor(parsedSize)))
    : DATASET_TABLE_PAGE_SIZE;
  const parsedPage = Number(pageRaw);
  const page = Number.isFinite(parsedPage) ? Math.max(1, Math.floor(parsedPage)) : 1;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

/** 生成给前端的分页状态（含区间与前后页），total 为服务端权威值。 */
export function buildPagination(totalRaw: unknown, page: number, pageSize: number): TablePaginationState {
  const total = normalizeServerTotal(totalRaw) ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(totalPages, Math.max(1, page));
  const rangeStart = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const rangeEnd = Math.min(total, (safePage - 1) * pageSize + pageSize);
  return {
    enabled: total > pageSize,
    page: safePage,
    pageSize,
    total,
    totalPages,
    rangeStart,
    rangeEnd,
    hasPrev: safePage > 1,
    hasNext: safePage < totalPages,
  };
}

export type TablePageItem =
  | { type: 'page'; page: number }
  | { type: 'ellipsis'; key: 'start' | 'end' };

/** 页码器窗口（1-based）：≤9 全展示，否则首尾+当前±2+省略号。 */
export function buildTablePageItems(currentPage: number, totalPages: number): TablePageItem[] {
  const count = Math.max(1, Math.floor(Number(totalPages) || 1));
  const current = Math.min(count, Math.max(1, Math.floor(Number(currentPage) || 1)));
  if (count <= 9) return Array.from({ length: count }, (_, i) => ({ type: 'page' as const, page: i + 1 }));
  if (current <= 5) {
    return [
      ...Array.from({ length: 7 }, (_, i) => ({ type: 'page' as const, page: i + 1 })),
      { type: 'ellipsis', key: 'end' },
      { type: 'page', page: count },
    ];
  }
  if (current >= count - 4) {
    return [
      { type: 'page', page: 1 },
      { type: 'ellipsis', key: 'start' },
      ...Array.from({ length: 7 }, (_, i) => ({ type: 'page' as const, page: count - 7 + i + 1 })),
    ];
  }
  return [
    { type: 'page', page: 1 },
    { type: 'ellipsis', key: 'start' },
    ...Array.from({ length: 5 }, (_, i) => ({ type: 'page' as const, page: current - 2 + i })),
    { type: 'ellipsis', key: 'end' },
    { type: 'page', page: count },
  ];
}
