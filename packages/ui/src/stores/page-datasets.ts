import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '../api/client';

export interface DatasetColumn {
  key: string;
  label?: string;
  type?: 'text' | 'number' | 'date';
  masked?: boolean;
  primary?: boolean;
}
export interface DatasetSummary {
  id: string;
  title: string;
  sourceKind: string;
  url?: string | null;
  columnCount: number;
  rowCount: number;
  tags: string[];
  originAssetId?: string | null;
  createdAt: number;
  updatedAt: number;
}
export interface DatasetPagination {
  enabled: boolean;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  rangeStart: number;
  rangeEnd: number;
  hasPrev: boolean;
  hasNext: boolean;
}
export interface DatasetDetail {
  meta: {
    id: string;
    title: string;
    columns: DatasetColumn[];
    sourceKind: string;
    url?: string | null;
    rowCount: number;
    tags: string[];
  };
  rows: Array<Record<string, unknown>>;
  pagination: DatasetPagination;
}

function msg(e: unknown): string { return e instanceof Error ? e.message : String(e || '未知错误'); }

export const usePageDatasetsStore = defineStore('page-datasets', () => {
  const items = ref<DatasetSummary[]>([]);
  const selected = ref<DatasetDetail | null>(null);
  const loading = ref(false);
  const detailLoading = ref(false);
  const saving = ref(false);
  const error = ref('');
  const filters = ref({ query: '', sourceKind: '', page: 1, pageSize: 50 });
  const table = ref<{ page: number; pageSize: number; filter: string; sortKey: string; sortDir: 'asc' | 'desc' }>({
    page: 1, pageSize: 10, filter: '', sortKey: '', sortDir: 'asc',
  });

  const totalItems = computed(() => items.value.reduce((s, i) => Math.max(s, 0), 0));

  async function load(): Promise<void> {
    loading.value = true; error.value = '';
    try {
      const q = new URLSearchParams({ page: String(filters.value.page || 1), pageSize: String(filters.value.pageSize || 50) });
      if (filters.value.query.trim()) q.set('query', filters.value.query.trim());
      if (filters.value.sourceKind) q.set('sourceKind', filters.value.sourceKind);
      const r: any = await api.get(`/page-datasets?${q.toString()}`);
      if (r?.error) { error.value = String(r.error); return; }
      items.value = Array.isArray(r?.data) ? r.data : [];
    } catch (e) { error.value = `数据集加载失败：${msg(e)}`; } finally { loading.value = false; }
  }

  async function select(id: string): Promise<void> {
    detailLoading.value = true; error.value = '';
    try {
      const q = new URLSearchParams({ page: String(table.value.page || 1), pageSize: String(table.value.pageSize || 10) });
      if (table.value.filter.trim()) q.set('filter', table.value.filter.trim());
      if (table.value.sortKey) { q.set('sortKey', table.value.sortKey); q.set('sortDir', table.value.sortDir); }
      const r: any = await api.get(`/page-datasets/${encodeURIComponent(id)}?${q.toString()}`);
      if (r?.error) { error.value = String(r.error); return; }
      selected.value = r.data as DatasetDetail;
    } catch (e) { error.value = `数据集详情加载失败：${msg(e)}`; } finally { detailLoading.value = false; }
  }

  function setTable(patch: Partial<typeof table.value>, reload = true): void {
    table.value = { ...table.value, ...patch };
    if (reload && selected.value) void select(selected.value.meta.id);
  }
  function clearSelection(): void { selected.value = null; table.value = { page: 1, pageSize: 10, filter: '', sortKey: '', sortDir: 'asc' }; }

  async function create(input: { title: string; columns: DatasetColumn[]; rows?: Array<Record<string, unknown>>; url?: string; sourceKind?: string }): Promise<DatasetDetail | null> {
    saving.value = true; error.value = '';
    try {
      const r: any = await api.post('/page-datasets', input);
      if (r?.error) throw new Error(String(r.error));
      await load();
      const created = r.data;
      if (created?.id) await select(created.id);
      return selected.value;
    } catch (e) { error.value = `创建数据集失败：${msg(e)}`; throw e; } finally { saving.value = false; }
  }

  async function remove(id: string): Promise<void> {
    const r: any = await api.delete(`/page-datasets/${encodeURIComponent(id)}`);
    if (r?.error) throw new Error(String(r.error));
    if (selected.value?.meta.id === id) clearSelection();
    await load();
  }

  return { items, selected, loading, detailLoading, saving, error, filters, table, load, select, setTable, clearSelection, create, remove };
});
