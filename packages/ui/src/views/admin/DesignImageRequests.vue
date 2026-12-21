<template>
  <div class="dir-page">
    <header class="dir-head">
      <div>
        <span>DESIGN STUDIO · IMAGE REQUESTS</span>
        <h1>生图请求记录</h1>
        <p>仅平台管理员可见。记录文生图与图生图请求、模型、状态和耗时，不向用户页展示。</p>
      </div>
      <el-button :loading="loading" :icon="Refresh" @click="load">刷新</el-button>
    </header>

    <section class="dir-stats">
      <article><span>全部请求</span><strong>{{ stats.total }}</strong></article>
      <article><span>图生图</span><strong>{{ stats.imageToImage }}</strong></article>
      <article><span>文生图</span><strong>{{ stats.textToImage }}</strong></article>
      <article class="ok"><span>成功</span><strong>{{ stats.success }}</strong></article>
      <article class="failed"><span>失败</span><strong>{{ stats.failed }}</strong></article>
    </section>

    <section class="dir-panel">
      <div class="dir-filters">
        <el-input v-model="filters.keyword" clearable placeholder="项目、提示词、模型或用户" @keyup.enter="search" />
        <el-select v-model="filters.taskType" clearable placeholder="任务类型">
          <el-option label="图生图" value="image-to-image" />
          <el-option label="文生图" value="text-to-image" />
        </el-select>
        <el-select v-model="filters.status" clearable placeholder="状态">
          <el-option label="成功" value="success" />
          <el-option label="失败" value="failed" />
        </el-select>
        <el-button type="primary" :loading="loading" @click="search">查询</el-button>
      </div>

      <div v-loading="loading" class="dir-table-wrap">
        <el-table :data="items" row-key="id" class="dir-table">
          <el-table-column label="时间" width="154">
            <template #default="{ row }">{{ formatTime(row.created_at) }}</template>
          </el-table-column>
          <el-table-column label="用户" min-width="130">
            <template #default="{ row }">
              <strong>{{ row.display_name || row.username || row.user_id }}</strong>
              <small>{{ row.user_id }}</small>
            </template>
          </el-table-column>
          <el-table-column label="任务" width="92">
            <template #default="{ row }">
              <el-tag size="small" :type="row.task_type === 'image-to-image' ? 'primary' : 'info'">
                {{ row.task_type === 'image-to-image' ? '图生图' : '文生图' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="项目 / 提示词" min-width="280">
            <template #default="{ row }">
              <strong>{{ row.project_title || '未命名请求' }}</strong>
              <p class="dir-prompt">{{ shortPrompt(row.prompt) }}</p>
            </template>
          </el-table-column>
          <el-table-column label="模型" min-width="150">
            <template #default="{ row }">
              <span>{{ row.model || '-' }}</span>
              <small>{{ row.provider || row.option_id || '-' }}</small>
            </template>
          </el-table-column>
          <el-table-column label="结果" width="118">
            <template #default="{ row }">
              <el-tag size="small" :type="row.status === 'success' ? 'success' : 'danger'">
                {{ row.status === 'success' ? '成功' : `失败 ${row.http_status || ''}` }}
              </el-tag>
              <small>{{ row.duration_ms }} ms</small>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="74" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openDetail(row)">详情</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="!loading && !items.length" class="dir-empty">暂无生图请求记录</div>
      </div>

      <footer class="dir-pager">
        <span>共 {{ total }} 条</span>
        <div>
          <el-button size="small" :disabled="offset <= 0" @click="prevPage">上一页</el-button>
          <span>{{ page }} / {{ pageCount }}</span>
          <el-button size="small" :disabled="offset + limit >= total" @click="nextPage">下一页</el-button>
        </div>
      </footer>
    </section>

    <el-drawer v-model="detailOpen" title="生图请求详情" size="min(620px, 92vw)">
      <div v-if="active" class="dir-detail">
        <dl>
          <div><dt>请求 ID</dt><dd>{{ active.id }}</dd></div>
          <div><dt>时间</dt><dd>{{ formatTime(active.created_at) }}</dd></div>
          <div><dt>用户</dt><dd>{{ active.display_name || active.username || active.user_id }}</dd></div>
          <div><dt>项目</dt><dd>{{ active.project_title || '-' }} · {{ active.project_id || '-' }}</dd></div>
          <div><dt>任务类型</dt><dd>{{ active.task_type === 'image-to-image' ? '图生图' : '文生图' }}</dd></div>
          <div><dt>接口</dt><dd>{{ active.route }}</dd></div>
          <div><dt>模型</dt><dd>{{ active.model || '-' }} · {{ active.provider || '-' }}</dd></div>
          <div><dt>参考图</dt><dd>{{ active.reference_count }} 张 · {{ formatBytes(active.reference_bytes) }}</dd></div>
          <div><dt>状态</dt><dd>{{ active.status }} · HTTP {{ active.http_status || '-' }} · {{ active.duration_ms }} ms</dd></div>
          <div v-if="active.error_code"><dt>错误</dt><dd>{{ active.error_code }} · {{ active.error_message }}</dd></div>
        </dl>
        <section>
          <h3>最终提示词</h3>
          <pre>{{ active.prompt || '无' }}</pre>
        </section>
        <section v-if="active.result_url">
          <h3>结果地址</h3>
          <a :href="active.result_url" target="_blank" rel="noopener noreferrer">{{ active.result_url }}</a>
        </section>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { adminApi, type AdminDesignImageRequest } from '../../api/admin';

const loading = ref(false);
const items = ref<AdminDesignImageRequest[]>([]);
const total = ref(0);
const limit = 50;
const offset = ref(0);
const stats = reactive({ total: 0, success: 0, failed: 0, imageToImage: 0, textToImage: 0 });
const filters = reactive({ keyword: '', taskType: '', status: '' });
const detailOpen = ref(false);
const active = ref<AdminDesignImageRequest | null>(null);

const page = computed(() => Math.floor(offset.value / limit) + 1);
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / limit)));

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 KB';
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

function shortPrompt(value?: string | null): string {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text ? `${text.slice(0, 120)}${text.length > 120 ? '…' : ''}` : '无提示词';
}

function openDetail(row: AdminDesignImageRequest): void {
  active.value = row;
  detailOpen.value = true;
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    const result = await adminApi.designImageRequests({
      keyword: filters.keyword.trim(),
      taskType: filters.taskType,
      status: filters.status,
      limit,
      offset: offset.value,
    });
    if (!result) {
      ElMessage.error('读取生图请求记录失败');
      return;
    }
    items.value = result.items || [];
    total.value = result.total || 0;
    Object.assign(stats, result.stats || {});
  } finally {
    loading.value = false;
  }
}

function search(): void {
  offset.value = 0;
  void load();
}

function prevPage(): void {
  offset.value = Math.max(0, offset.value - limit);
  void load();
}

function nextPage(): void {
  offset.value += limit;
  void load();
}

onMounted(load);
</script>

<style scoped>
.dir-page { height: 100%; overflow: auto; padding: 22px 24px 32px; color: var(--color-text); }
.dir-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; }
.dir-head span { color: var(--color-primary); font: 10px/1.2 var(--font-mono); letter-spacing: .08em; }
.dir-head h1 { margin: 5px 0 4px; font-size: 21px; }
.dir-head p { margin: 0; color: var(--color-text-secondary); font-size: 13px; }
.dir-stats { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; margin: 18px 0 12px; }
.dir-stats article { display: flex; flex-direction: column; gap: 6px; padding: 13px 14px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); }
.dir-stats span { color: var(--color-text-tertiary); font-size: 11px; }
.dir-stats strong { font: 700 22px/1 var(--font-mono); }
.dir-stats .ok strong { color: var(--color-success); }
.dir-stats .failed strong { color: var(--color-error); }
.dir-panel { overflow: hidden; border: 1px solid var(--color-border); border-radius: 9px; background: var(--color-surface); }
.dir-filters { display: grid; grid-template-columns: minmax(220px, 1fr) 150px 130px auto; gap: 8px; padding: 12px; border-bottom: 1px solid var(--color-border); }
.dir-table-wrap { position: relative; min-height: 220px; overflow-x: auto; }
.dir-table { width: 100%; }
.dir-table strong, .dir-table small { display: block; }
.dir-table small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 11px; }
.dir-prompt { margin: 4px 0 0; color: var(--color-text-secondary); font-size: 12px; line-height: 1.45; }
.dir-empty { padding: 64px 20px; text-align: center; color: var(--color-text-tertiary); }
.dir-pager { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 13px; border-top: 1px solid var(--color-border); color: var(--color-text-secondary); font-size: 12px; }
.dir-pager div { display: flex; align-items: center; gap: 8px; }
.dir-detail { display: flex; flex-direction: column; gap: 18px; }
.dir-detail dl { margin: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 1px; overflow: hidden; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-border); }
.dir-detail dl div { min-width: 0; padding: 10px 12px; background: var(--color-surface); }
.dir-detail dt { margin-bottom: 4px; color: var(--color-text-tertiary); font-size: 10px; }
.dir-detail dd { margin: 0; overflow-wrap: anywhere; font-size: 12px; }
.dir-detail h3 { margin: 0 0 7px; font-size: 13px; }
.dir-detail pre { margin: 0; max-height: 42vh; overflow: auto; padding: 12px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-bg); font: 11px/1.6 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.dir-detail a { overflow-wrap: anywhere; color: var(--color-primary); font-size: 12px; }
@media (max-width: 900px) {
  .dir-page { padding: 14px; }
  .dir-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dir-filters { grid-template-columns: 1fr; }
  .dir-detail dl { grid-template-columns: 1fr; }
}
</style>
