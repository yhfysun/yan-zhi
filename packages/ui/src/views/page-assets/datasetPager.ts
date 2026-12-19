// 数据集表格页码器（1-based）。与后端 services/tablePaging 同口径的 UI 版；
// 服务端 pagination.total 权威，这里只负责页码窗口展示。
export type PageItem = { type: 'page'; page: number; key?: string } | { type: 'ellipsis'; key: string; page?: undefined };

export function buildTablePageItems(currentPage: number, totalPages: number): PageItem[] {
  const count = Math.max(1, Math.floor(Number(totalPages) || 1));
  const current = Math.min(count, Math.max(1, Math.floor(Number(currentPage) || 1)));
  if (count <= 9) return Array.from({ length: count }, (_, i) => ({ type: 'page', page: i + 1 }));
  if (current <= 5) return [
    ...Array.from({ length: 7 }, (_, i) => ({ type: 'page', page: i + 1 } as PageItem)),
    { type: 'ellipsis', key: 'end' },
    { type: 'page', page: count },
  ];
  if (current >= count - 4) return [
    { type: 'page', page: 1 },
    { type: 'ellipsis', key: 'start' },
    ...Array.from({ length: 7 }, (_, i) => ({ type: 'page', page: count - 7 + i + 1 } as PageItem)),
  ];
  return [
    { type: 'page', page: 1 },
    { type: 'ellipsis', key: 'start' },
    ...Array.from({ length: 5 }, (_, i) => ({ type: 'page', page: current - 2 + i } as PageItem)),
    { type: 'ellipsis', key: 'end' },
    { type: 'page', page: count },
  ];
}
