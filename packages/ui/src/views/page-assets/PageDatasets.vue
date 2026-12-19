<template>
  <div class="pd-body">
    <!-- 左：数据集列表 -->
    <aside class="pd-list" aria-label="数据集列表">
      <div class="pd-list-head">
        <el-input
          :model-value="store.filters.query"
          size="small"
          placeholder="搜索数据集"
          clearable
          @update:model-value="onSearch"
          @keyup.enter="reload"
        />
        <el-select :model-value="store.filters.sourceKind" size="small" class="pd-src" @change="onSource">
          <el-option label="全部来源" value="" />
          <el-option label="浏览器爬取" value="browser" />
          <el-option label="手动" value="manual" />
          <el-option label="运行固化" value="run" />
          <el-option label="导入" value="import" />
        </el-select>
        <el-button :icon="RefreshCw" size="small" :loading="store.loading" aria-label="刷新" @click="reload" />
        <el-button :icon="Plus" size="small" type="primary" plain aria-label="新建数据集" @click="openCreate" />
      </div>
      <div v-if="store.loading" class="pd-pad"><el-skeleton :rows="5" animated /></div>
      <el-scrollbar v-else class="pd-scroll">
        <el-empty v-if="!store.items.length" description="还没有数据集（可让智能体爬取页面后建集）" :image-size="70" />
        <button
          v-for="d in store.items"
          :key="d.id"
          class="pd-item"
          :class="{ active: store.selected?.meta.id === d.id }"
          @click="pick(d.id)"
        >
          <span class="pd-item-title">{{ d.title }}</span>
          <span class="pd-item-meta">
            <el-tag size="small" effect="plain">{{ srcLabel(d.sourceKind) }}</el-tag>
            {{ d.rowCount }} 行 · {{ d.columnCount }} 列
          </span>
        </button>
      </el-scrollbar>
    </aside>

    <!-- 右：动态表格 -->
    <main class="pd-main">
      <el-alert v-if="store.error" class="pd-error" :title="store.error" type="error" show-icon :closable="false" />
      <div v-if="!store.selected" class="pd-empty">
        <el-empty description="从左侧选择一个数据集；或点右上「新建」" :image-size="90" />
      </div>
      <template v-else>
        <header class="pd-detail-head">
          <div class="pd-title">
            <strong>{{ store.selected.meta.title }}</strong>
            <el-tag size="small" effect="plain">{{ srcLabel(store.selected.meta.sourceKind) }}</el-tag>
            <a v-if="store.selected.meta.url" :href="store.selected.meta.url" target="_blank" rel="noreferrer" class="pd-url">{{ store.selected.meta.url }}</a>
          </div>
          <div class="pd-tools">
            <el-input
              :model-value="store.table.filter"
              size="small"
              placeholder="过滤本表…"
              clearable
              style="width: 200px"
              @update:model-value="(v:string)=>store.setTable({ filter: v, page: 1 }, false)"
              @keyup.enter="applyFilter"
            />
            <el-button size="small" :loading="store.detailLoading" @click="reloadTable">刷新</el-button>
            <el-button size="small" type="danger" plain @click="onDelete">删除</el-button>
          </div>
        </header>

        <div v-if="store.detailLoading" class="pd-pad"><el-skeleton :rows="6" animated /></div>
        <el-table
          v-else
          :data="store.selected.rows"
          size="small"
          border
          class="pd-table"
          @sort-change="onSort"
          empty-text="该页无数据"
        >
          <el-table-column
            v-for="col in store.selected.meta.columns"
            :key="col.key"
            :prop="col.key"
            :label="col.label || col.key"
            :min-width="col.type === 'number' ? 120 : 160"
            :sortable="col.type === 'number' ? false : true"
            show-overflow-tooltip
          >
            <template #default="{ row }">
              <span v-if="col.masked" class="pd-masked">{{ row[col.key] ?? '***' }}</span>
              <span v-else-if="col.type === 'number'" class="pd-num">{{ row[col.key] ?? '—' }}</span>
              <span v-else>{{ formatCell(row[col.key]) }}</span>
            </template>
          </el-table-column>
        </el-table>

        <!-- 分页器（服务端 total 权威） -->
        <footer v-if="store.selected.pagination.enabled" class="pd-pager" aria-label="分页">
          <span class="pd-range">已显示 {{ store.selected.pagination.rangeStart }}–{{ store.selected.pagination.rangeEnd }} / 共 {{ store.selected.pagination.total }} 条</span>
          <button class="pd-page" :disabled="!store.selected.pagination.hasPrev" @click="goPage(store.selected.pagination.page - 1)">上一页</button>
          <button
            v-for="it in pageItems"
            :key="it.key || ('p' + it.page)"
            class="pd-page"
            :class="{ cur: it.type === 'page' && it.page === store.selected.pagination.page, ell: it.type === 'ellipsis' }"
            :disabled="it.type === 'ellipsis'"
            @click="it.type === 'page' && goPage(it.page)"
          >{{ it.type === 'ellipsis' ? '…' : it.page }}</button>
          <button class="pd-page" :disabled="!store.selected.pagination.hasNext" @click="goPage(store.selected.pagination.page + 1)">下一页</button>
          <select class="pd-size" :value="store.table.pageSize" @change="onSize">
            <option :value="10">10/页</option>
            <option :value="20">20/页</option>
            <option :value="50">50/页</option>
            <option :value="100">100/页</option>
          </select>
        </footer>
        <footer v-else-if="store.selected.pagination.total > 0" class="pd-range pd-pager">共 {{ store.selected.pagination.total }} 条</footer>
      </template>
    </main>

    <!-- 新建数据集 -->
    <el-dialog v-model="createOpen" title="新建数据集" width="520px">
      <el-form label-width="76px" size="small">
        <el-form-item label="标题"><el-input v-model="form.title" placeholder="如：CNVD 高危列表" /></el-form-item>
        <el-form-item label="来源">
          <el-select v-model="form.sourceKind">
            <el-option label="浏览器爬取" value="browser" /><el-option label="手动" value="manual" />
            <el-option label="导入" value="import" /><el-option label="运行固化" value="run" />
          </el-select>
        </el-form-item>
        <el-form-item label="来源URL"><el-input v-model="form.url" placeholder="可选：数据抓取自哪个页面" /></el-form-item>
        <el-form-item label="列定义">
          <el-input v-model="form.columns" type="textarea" :rows="3"
            placeholder='每行一列：key=标题=类型(text|number|date)，可加 |masked |primary。例：cnvd=CNVD=text|primary' />
        </el-form-item>
      </el-form>
      <template #footer><el-button @click="createOpen=false">取消</el-button><el-button type="primary" :loading="store.saving" @click="doCreate">创建</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { RefreshCw, Plus } from 'lucide-vue-next';
import { usePageDatasetsStore, type DatasetColumn } from '../../stores/page-datasets';
import { buildTablePageItems } from './datasetPager';

const store = usePageDatasetsStore();
const createOpen = ref(false);
const form = reactive({ title: '', sourceKind: 'manual', url: '', columns: '' });

const pageItems = computed(() => {
  const p = store.selected?.pagination;
  if (!p) return [] as Array<{ type: 'page' | 'ellipsis'; page: number; key?: string }>;
  return buildTablePageItems(p.page, p.totalPages);
});

const SRC: Record<string, string> = { browser: '浏览器爬取', manual: '手动', run: '运行固化', import: '导入' };
function srcLabel(s: string): string { return SRC[s] || s; }
function formatCell(v: unknown): string {
  if (v == null) return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function onSearch(v: string): void { store.filters.query = v; }
async function onSource(v: string): Promise<void> { store.filters.sourceKind = v; await reload(); }
async function reload(): Promise<void> { await store.load(); }
async function pick(id: string): Promise<void> { store.table.page = 1; await store.select(id); }
function applyFilter(): void { store.setTable({ page: 1 }); }
async function reloadTable(): Promise<void> { if (store.selected) await store.select(store.selected.meta.id); }
async function goPage(p: number): Promise<void> { if (p >= 1) store.setTable({ page: p }); }
async function onSize(e: Event): Promise<void> { store.setTable({ pageSize: Number((e.target as HTMLSelectElement).value) || 10, page: 1 }); }
async function onSort(s: { prop: string; order: string | null }): Promise<void> {
  if (!s.prop || !s.order) { store.setTable({ sortKey: '', sortDir: 'asc' }); return; }
  store.setTable({ sortKey: s.prop, sortDir: s.order === 'descending' ? 'desc' : 'asc' });
}

function parseColumns(raw: string): DatasetColumn[] {
  return raw.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const flags = /\|\s*masked/.test(line) ? { masked: true } : {};
    const primary = /\|\s*primary/.test(line) ? { primary: true } : {};
    const clean = line.replace(/\|.*$/, '').trim();
    const [key, label, type] = clean.split('=').map((x) => (x || '').trim());
    return { key: key || label, label: label || key, type: (['number', 'date'].includes(type) ? type : 'text') as DatasetColumn['type'], ...flags, ...primary };
  }).filter((c) => c.key);
}

function openCreate(): void { form.title = ''; form.sourceKind = 'manual'; form.url = ''; form.columns = ''; createOpen.value = true; }
async function doCreate(): Promise<void> {
  const columns = parseColumns(form.columns);
  if (!form.title.trim()) { ElMessage.warning('请填写标题'); return; }
  if (!columns.length) { ElMessage.warning('请至少定义一列'); return; }
  try {
    await store.create({ title: form.title.trim(), columns, url: form.url.trim() || undefined, sourceKind: form.sourceKind });
    createOpen.value = false;
    ElMessage.success('数据集已创建');
  } catch { /* store.error rendered */ }
}

async function onDelete(): Promise<void> {
  const id = store.selected?.meta.id; if (!id) return;
  try {
    await ElMessageBox.confirm('删除该数据集及其全部行？不可恢复。', '删除数据集', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' });
    await store.remove(id); ElMessage.success('已删除');
  } catch (e: any) { if (e !== 'cancel' && e !== 'close') ElMessage.error(e?.message || String(e)); }
}

defineExpose({ openCreate });
onMounted(reload);
</script>

<style scoped>
.pd-body { display: grid; grid-template-columns: minmax(260px, 320px) minmax(0, 1fr); flex: 1; min-height: 0; }
.pd-list { border-right: 1px solid var(--color-border, #e5e7eb); display: flex; flex-direction: column; min-height: 0; }
.pd-list-head { display: flex; gap: 6px; padding: 10px; align-items: center; }
.pd-src { width: 108px; }
.pd-scroll { flex: 1; min-height: 0; }
.pd-pad { padding: 14px; }
.pd-item { display: flex; flex-direction: column; gap: 4px; width: 100%; text-align: left; padding: 10px 12px; border: 0; border-bottom: 1px solid var(--color-border, #eee); background: none; cursor: pointer; }
.pd-item:hover { background: var(--color-surface, #f6f7f9); }
.pd-item.active { background: var(--color-primary-soft, #eef2ff); }
.pd-item-title { font-weight: 600; color: var(--color-text, #111); }
.pd-item-meta { font-size: 12px; color: var(--color-text-tertiary, #6b7280); display: flex; align-items: center; gap: 6px; }
.pd-main { min-width: 0; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
.pd-error { margin: 10px 12px 0; }
.pd-empty { flex: 1; display: grid; place-items: center; }
.pd-detail-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px; flex-wrap: wrap; }
.pd-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pd-url { font-size: 12px; color: var(--color-primary, #4f46e5); text-decoration: none; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pd-tools { display: flex; align-items: center; gap: 8px; }
.pd-table { margin: 0 14px; }
.pd-num { font-variant-numeric: tabular-nums; }
.pd-masked { color: var(--color-text-tertiary, #9ca3af); letter-spacing: 1px; }
.pd-pager { display: flex; align-items: center; gap: 6px; padding: 12px 14px; flex-wrap: wrap; }
.pd-range { font-size: 12px; color: var(--color-text-tertiary, #6b7280); margin-right: 6px; }
.pd-page { min-width: 30px; height: 28px; border: 1px solid var(--color-border, #d1d5db); background: var(--color-bg, #fff); cursor: pointer; border-radius: 4px; }
.pd-page.cur { background: var(--color-primary, #4f46e5); color: #fff; border-color: var(--color-primary, #4f46e5); }
.pd-page:disabled { opacity: .5; cursor: default; }
.pd-page.ell { border-color: transparent; background: none; }
.pd-size { height: 28px; border: 1px solid var(--color-border, #d1d5db); border-radius: 4px; }
@media (max-width: 900px) { .pd-body { grid-template-columns: 1fr; grid-template-rows: minmax(180px, 32vh) minmax(0,1fr); } }
</style>
