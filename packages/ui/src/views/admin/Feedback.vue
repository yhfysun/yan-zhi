<template>
  <div class="admin-page">
    <div class="admin-header">
      <div>
        <h2>问题反馈</h2>
        <p>查看用户提交的问题、截图与处理进度</p>
      </div>
      <el-button :loading="loading" @click="reload">刷新</el-button>
    </div>

    <div class="summary-row">
      <button type="button" class="summary-item" :class="{ active: filter === '' }" @click="setFilter('')">
        <span>全部</span><strong>{{ counts.total || 0 }}</strong>
      </button>
      <button type="button" class="summary-item" :class="{ active: filter === 'open' }" @click="setFilter('open')">
        <span>待处理</span><strong>{{ counts.open || 0 }}</strong>
      </button>
      <button type="button" class="summary-item" :class="{ active: filter === 'in_progress' }" @click="setFilter('in_progress')">
        <span>处理中</span><strong>{{ counts.in_progress || 0 }}</strong>
      </button>
      <button type="button" class="summary-item" :class="{ active: filter === 'resolved' }" @click="setFilter('resolved')">
        <span>已解决</span><strong>{{ counts.resolved || 0 }}</strong>
      </button>
    </div>

    <el-table :data="items" v-loading="loading" border stripe>
      <el-table-column label="用户" min-width="150">
        <template #default="{ row }">
          <div class="user-cell">
            <strong>{{ row.displayName || row.username }}</strong>
            <span>@{{ row.username }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="类型" width="110">
        <template #default="{ row }">{{ categoryLabel(row.category) }}</template>
      </el-table-column>
      <el-table-column prop="title" label="标题" min-width="220" show-overflow-tooltip />
      <el-table-column label="图片" width="76">
        <template #default="{ row }">{{ row.images.length }}</template>
      </el-table-column>
      <el-table-column label="状态" width="105">
        <template #default="{ row }">
          <span class="status-pill" :class="`is-${row.status}`">{{ statusLabel(row.status) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="提交时间" width="174">
        <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="90" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail(row)">查看</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-drawer v-model="detailOpen" size="min(600px, 94vw)" title="反馈详情">
      <div v-if="selected" class="detail">
        <div class="detail-meta">
          <span class="status-pill" :class="`is-${selected.status}`">{{ statusLabel(selected.status) }}</span>
          <span>{{ categoryLabel(selected.category) }}</span>
          <time>{{ formatTime(selected.createdAt) }}</time>
        </div>
        <h3>{{ selected.title }}</h3>
        <div class="reporter">
          <strong>{{ selected.displayName || selected.username }}</strong>
          <span>@{{ selected.username }}</span>
          <span v-if="selected.contact">联系方式：{{ selected.contact }}</span>
        </div>
        <p class="content">{{ selected.content }}</p>
        <div v-if="selected.pageUrl" class="meta-line">页面：{{ selected.pageUrl }}</div>
        <div v-if="selected.clientVersion" class="meta-line">客户端版本：{{ selected.clientVersion }}</div>

        <div v-if="selected.images.length" class="detail-images">
          <a v-for="image in selected.images" :key="image.id" :href="feedbackImageSrc(image)" target="_blank" rel="noopener">
            <img :src="feedbackImageSrc(image)" :alt="image.name" />
          </a>
        </div>

        <div class="process-box">
          <label>处理状态</label>
          <el-select v-model="editStatus" style="width: 100%">
            <el-option v-for="(label, value) in FEEDBACK_STATUS_LABELS" :key="value" :label="label" :value="value" />
          </el-select>
          <label>处理备注</label>
          <el-input v-model="editNote" type="textarea" :rows="5" maxlength="2000" show-word-limit placeholder="填写给用户的处理说明" />
          <div class="detail-actions">
            <el-button @click="detailOpen = false">关闭</el-button>
            <el-button type="primary" :loading="saving" @click="save">保存处理结果</el-button>
          </div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_STATUS_LABELS,
  feedbackImageSrc,
  listAdminFeedback,
  updateAdminFeedback,
  type FeedbackItem,
  type FeedbackStatus,
} from '../../api/feedback';

const loading = ref(false);
const saving = ref(false);
const items = ref<FeedbackItem[]>([]);
const counts = ref<Record<string, number>>({});
const filter = ref('');
const detailOpen = ref(false);
const selected = ref<FeedbackItem | null>(null);
const editStatus = ref<FeedbackStatus>('open');
const editNote = ref('');

function formatTime(value: number) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '';
}

function categoryLabel(value: string) {
  return FEEDBACK_CATEGORY_LABELS[value as FeedbackItem['category']] || value;
}

function statusLabel(value: string) {
  return FEEDBACK_STATUS_LABELS[value as FeedbackStatus] || value;
}

async function reload() {
  loading.value = true;
  const result = await listAdminFeedback(filter.value);
  loading.value = false;
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  items.value = result.data?.feedback || [];
  counts.value = result.data?.counts || {};
}

function setFilter(value: string) {
  filter.value = value;
  void reload();
}

function openDetail(item: FeedbackItem) {
  selected.value = item;
  editStatus.value = item.status;
  editNote.value = item.adminNote || '';
  detailOpen.value = true;
}

async function save() {
  if (!selected.value) return;
  saving.value = true;
  const result = await updateAdminFeedback(selected.value.id, {
    status: editStatus.value,
    adminNote: editNote.value,
  });
  saving.value = false;
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  ElMessage.success('处理结果已保存');
  if (result.data?.item) selected.value = result.data.item;
  detailOpen.value = false;
  await reload();
}

onMounted(reload);
</script>

<style scoped>
.admin-page {
  height: 100%;
  overflow: auto;
  padding: 20px 24px;
}

.admin-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.admin-header h2 { margin: 0; font-size: 18px; }
.admin-header p { margin: 4px 0 0; color: var(--color-text-secondary); font-size: 12px; }

.summary-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 16px;
}

.summary-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 56px;
  padding: 10px 14px;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.summary-item strong {
  color: var(--color-text);
  font-size: 20px;
  line-height: 1;
}

.summary-item.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.user-cell strong,
.user-cell span { display: block; }
.user-cell strong { font-size: 13px; }
.user-cell span { margin-top: 2px; color: var(--color-text-secondary); font-size: 11px; }

.status-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}

.status-pill.is-open { background: rgba(245, 158, 11, 0.14); color: #b45309; }
.status-pill.is-in_progress { background: rgba(59, 130, 246, 0.14); color: #1d4ed8; }
.status-pill.is-resolved { background: rgba(34, 197, 94, 0.14); color: #15803d; }
.status-pill.is-closed { background: var(--color-surface-hover); color: var(--color-text-secondary); }

.detail { display: flex; flex-direction: column; gap: 12px; }
.detail-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; color: var(--color-text-secondary); font-size: 12px; }
.detail-meta time { margin-left: auto; }
.detail h3 { margin: 2px 0 0; font-size: 18px; line-height: 1.4; }
.reporter { display: flex; flex-wrap: wrap; gap: 6px 10px; color: var(--color-text-secondary); font-size: 12px; }
.reporter strong { color: var(--color-text); }
.content { margin: 0; padding: 14px; border: 1px solid var(--color-border); border-radius: 9px; background: var(--color-surface-hover); line-height: 1.75; white-space: pre-wrap; overflow-wrap: anywhere; }
.meta-line { color: var(--color-text-secondary); font-size: 11px; overflow-wrap: anywhere; }

.detail-images {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.detail-images a {
  aspect-ratio: 4 / 3;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface-hover);
}

.detail-images img { width: 100%; height: 100%; display: block; object-fit: cover; }

.process-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
  padding-top: 16px;
  border-top: 1px solid var(--color-border);
}

.process-box label { margin-top: 4px; color: var(--color-text-secondary); font-size: 12px; font-weight: 600; }
.detail-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }

@media (max-width: 720px) {
  .admin-page { padding: 14px; }
  .summary-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .detail-images { grid-template-columns: 1fr; }
}
</style>
