<template>
  <div class="dir-page">
    <header class="dir-head">
      <div class="dir-title">
        <span>DESIGN STUDIO · IMAGE REQUESTS</span>
        <div class="dir-title-row">
          <h1>生图请求记录</h1>
          <p>仅平台管理员可见。记录文生图与图生图请求、模型、状态和耗时，不向用户页展示。</p>
        </div>
      </div>
      <el-button size="small" :loading="loading" :icon="Refresh" @click="load">刷新</el-button>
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
        <el-input v-model="filters.keyword" size="small" clearable placeholder="项目、提示词、模型或用户" @keyup.enter="search" />
        <el-select v-model="filters.taskType" size="small" clearable placeholder="任务类型">
          <el-option label="图生图" value="image-to-image" />
          <el-option label="文生图" value="text-to-image" />
        </el-select>
        <el-select v-model="filters.status" size="small" clearable placeholder="状态">
          <el-option label="成功" value="success" />
          <el-option label="失败" value="failed" />
        </el-select>
        <el-button type="primary" size="small" :loading="loading" @click="search">查询</el-button>
      </div>

      <div v-loading="loading" class="dir-table-wrap">
        <el-table :data="items" row-key="id" height="100%" size="small" class="dir-table">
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
        <div v-if="!loading && !items.length" class="dir-empty">还没有生图请求，发起一次生图后这里会显示记录</div>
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
      <div v-if="active" v-loading="detailLoading" class="dir-detail">
        <dl class="dir-summary">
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

        <section class="dir-input">
          <div class="dir-section-head">
            <h3>发送给模型的内容</h3>
            <span>{{ inputSummary }}</span>
          </div>

          <article class="dir-content-block">
            <div class="dir-block-head">
              <h4>文字</h4>
              <span>{{ (active.prompt || '').length }} 字符</span>
            </div>
            <pre>{{ active.prompt || '无' }}</pre>
          </article>

          <article class="dir-content-block">
            <div class="dir-block-head">
              <h4>图片</h4>
              <span>{{ referenceImages.length ? `${referenceImages.length} 张` : `${active.reference_count} 张` }}</span>
            </div>
            <div v-if="referenceImages.length" class="dir-image-list">
              <figure v-for="(image, index) in referenceImages" :key="image.position" class="dir-image-card">
                <a :href="image.data_url" target="_blank" rel="noopener noreferrer" title="查看原图">
                  <img :src="image.data_url" :alt="`参考图 ${index + 1}`" />
                </a>
                <figcaption class="dir-image-meta">
                  <strong>参考图 {{ index + 1 }}</strong>
                  <span>{{ image.media_type }} · {{ formatBytes(image.bytes) }}</span>
                  <div class="dir-image-actions">
                    <a :href="image.data_url" target="_blank" rel="noopener noreferrer">查看原图</a>
                    <a :href="image.data_url" :download="imageFileName(image.media_type, index)">下载</a>
                  </div>
                </figcaption>
              </figure>
            </div>
            <div v-else-if="active.reference_count > 0" class="dir-content-empty">
              该记录创建于升级前，仅保存了图片数量，未保存图片内容
            </div>
            <div v-else class="dir-content-empty">本次请求未附带图片</div>
          </article>

          <article v-if="requestParamEntries.length" class="dir-content-block">
            <div class="dir-block-head">
              <h4>请求参数</h4>
            </div>
            <dl class="dir-param-grid">
              <div v-for="entry in requestParamEntries" :key="entry.key">
                <dt>{{ entry.label }}</dt>
                <dd>{{ entry.value }}</dd>
              </div>
            </dl>
          </article>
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
const detailLoading = ref(false);
const active = ref<AdminDesignImageRequest | null>(null);

const page = computed(() => Math.floor(offset.value / limit) + 1);
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / limit)));
const referenceImages = computed(() => active.value?.reference_images || []);
const inputSummary = computed(() => {
  if (referenceImages.value.length) return `文字 + ${referenceImages.value.length} 张图片`;
  return (active.value?.reference_count || 0) > 0 ? '文字 + 历史图片未保存' : '仅文字';
});
const requestParamEntries = computed(() => {
  const labels: Record<string, string> = {
    size: '目标尺寸',
    expressionKind: '表达类型',
    presetId: '预设',
  };
  const values: Record<string, string> = {
    'render-3d': '3D 效果图',
    'stylized-2d': '2D 风格化',
  };
  return Object.entries(active.value?.request_params || {})
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => {
      const raw = typeof value === 'string' ? value : String(JSON.stringify(value) ?? value);
      return {
        key,
        label: labels[key] || key,
        value: values[raw] || raw,
      };
    });
});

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

function imageFileName(mediaType: string, index: number): string {
  const ext = mediaType === 'image/jpeg' ? 'jpg' : mediaType === 'image/webp' ? 'webp' : 'png';
  return `design-request-${active.value?.id || 'reference'}-${index + 1}.${ext}`;
}

async function openDetail(row: AdminDesignImageRequest): Promise<void> {
  const requestId = row.id;
  active.value = { ...row, reference_images: undefined, request_params: null };
  detailOpen.value = true;
  detailLoading.value = true;
  try {
    const detail = await adminApi.designImageRequest(requestId);
    if (active.value?.id !== requestId) return;
    if (!detail) {
      ElMessage.error('读取生图请求详情失败');
      return;
    }
    active.value = detail;
  } finally {
    if (active.value?.id === requestId) detailLoading.value = false;
  }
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
.dir-page { height: 100%; min-height: 0; overflow: hidden; display: flex; flex-direction: column; box-sizing: border-box; padding: 12px 16px 14px; color: var(--color-text); }
.dir-head { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.dir-title { min-width: 0; flex: 1; }
.dir-title > span { color: var(--color-primary); font: 9px/1.2 var(--font-mono); letter-spacing: .08em; }
.dir-title-row { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.dir-head h1 { flex: 0 0 auto; margin: 2px 0 0; font-size: 18px; line-height: 1.25; }
.dir-head p { min-width: 0; margin: 0; overflow: hidden; color: var(--color-text-secondary); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.dir-head > .el-button { flex: 0 0 auto; }
.dir-stats { flex: 0 0 auto; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; margin: 8px 0; }
.dir-stats article { min-width: 0; display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 6px; padding: 7px 9px; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-surface); }
.dir-stats span { overflow: hidden; color: var(--color-text-tertiary); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.dir-stats strong { flex: 0 0 auto; font: 700 16px/1 var(--font-mono); }
.dir-stats .ok strong { color: var(--color-success); }
.dir-stats .failed strong { color: var(--color-error); }
.dir-panel { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); }
.dir-filters { flex: 0 0 auto; display: grid; grid-template-columns: minmax(180px, 1fr) 128px 110px auto; gap: 6px; padding: 8px; border-bottom: 1px solid var(--color-border); }
.dir-table-wrap { position: relative; flex: 1 1 auto; min-height: 0; overflow: hidden; }
.dir-table { width: 100%; height: 100%; }
.dir-table :deep(.el-table__inner-wrapper) { height: 100%; }
.dir-table :deep(.el-table__cell) { padding: 6px 0; }
.dir-table :deep(.el-table__header .el-table__cell) { padding: 5px 0; }
.dir-table strong, .dir-table small { display: block; }
.dir-table small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 11px; }
.dir-prompt { display: -webkit-box; margin: 2px 0 0; overflow: hidden; color: var(--color-text-secondary); font-size: 12px; line-height: 1.4; -webkit-box-orient: vertical; -webkit-line-clamp: 1; }
.dir-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--color-text-tertiary); pointer-events: none; }
.dir-pager { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px; border-top: 1px solid var(--color-border); color: var(--color-text-secondary); font-size: 12px; }
.dir-pager div { display: flex; align-items: center; gap: 8px; }
.dir-detail { display: flex; flex-direction: column; gap: 12px; }
.dir-summary { margin: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 1px; overflow: hidden; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-border); }
.dir-summary > div { min-width: 0; padding: 8px 10px; background: var(--color-surface); }
.dir-detail dt { margin-bottom: 3px; color: var(--color-text-tertiary); font-size: 10px; }
.dir-detail dd { margin: 0; overflow-wrap: anywhere; font-size: 12px; }
.dir-input { display: flex; flex-direction: column; gap: 8px; }
.dir-section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.dir-section-head h3 { margin: 0; font-size: 13px; }
.dir-section-head span { color: var(--color-text-tertiary); font-size: 11px; }
.dir-content-block { overflow: hidden; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); }
.dir-block-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border-bottom: 1px solid var(--color-border); }
.dir-block-head h4 { margin: 0; font-size: 12px; }
.dir-block-head span { color: var(--color-text-tertiary); font-size: 10px; }
.dir-content-block pre { margin: 0; max-height: 30vh; overflow: auto; padding: 10px; background: var(--color-bg); font: 11px/1.6 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.dir-image-list { display: grid; gap: 8px; padding: 8px; }
.dir-image-card { min-width: 0; display: grid; grid-template-columns: 128px minmax(0, 1fr); align-items: stretch; margin: 0; overflow: hidden; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg); }
.dir-image-card > a:first-child { display: flex; width: 128px; height: 96px; align-items: center; justify-content: center; background: var(--color-surface); }
.dir-image-card img { display: block; width: 100%; height: 100%; object-fit: contain; }
.dir-image-meta { min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 4px; padding: 8px 10px; }
.dir-image-meta strong { font-size: 12px; }
.dir-image-meta > span { color: var(--color-text-tertiary); font-size: 11px; }
.dir-image-actions { display: flex; gap: 12px; margin-top: 2px; }
.dir-image-actions a { font-size: 12px; }
.dir-content-empty { padding: 16px 10px; color: var(--color-text-tertiary); font-size: 12px; text-align: center; }
.dir-param-grid { margin: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px; background: var(--color-border); }
.dir-param-grid > div { min-width: 0; padding: 8px 10px; background: var(--color-bg); }
.dir-detail > section > h3 { margin: 0 0 6px; font-size: 13px; }
.dir-detail a { overflow-wrap: anywhere; color: var(--color-primary); font-size: 12px; }
@media (max-width: 900px) {
  .dir-page { padding: 10px 12px 12px; }
  .dir-summary { grid-template-columns: 1fr; }
}
@media (max-width: 720px) {
  .dir-head p { display: none; }
  .dir-stats { gap: 4px; }
  .dir-stats article { padding: 6px 7px; }
  .dir-stats span { font-size: 10px; }
  .dir-filters { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .dir-filters > :first-child { grid-column: 1 / -1; }
  .dir-image-card { grid-template-columns: 92px minmax(0, 1fr); }
  .dir-image-card > a:first-child { width: 92px; height: 82px; }
  .dir-param-grid { grid-template-columns: 1fr; }
}
</style>
