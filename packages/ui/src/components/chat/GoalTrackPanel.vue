<template>
  <div class="gtp">
    <div class="gtp-toolbar">
      <el-input v-model="search" size="small" clearable placeholder="搜索目标 / 网页监控" :prefix-icon="Search" />
      <el-button size="small" type="primary" :icon="Plus" @click="openAddWatch">新增网页监控</el-button>
    </div>

    <section class="gtp-section" aria-label="目标列表">
      <header class="gtp-section-head">
        <strong>目标</strong>
        <span>{{ filteredGoals.length }} 个</span>
      </header>
      <el-empty v-if="!filteredGoals.length" description="暂无目标，在任务输入框打开「目标模式」即可创建" :image-size="80" />
      <div v-else class="gtp-list">
        <article v-for="g in filteredGoals" :key="g.id" class="gtp-item">
          <div class="gtp-item-main">
            <div class="gtp-item-title">{{ g.objective }}</div>
            <div class="gtp-item-meta">
              <el-tag size="small" :type="goalStatusType(g.status)" effect="light">{{ goalStatusLabel(g.status) }}</el-tag>
              <span>第 {{ g.currentBatch }} 批</span>
              <span v-if="g.nextRunAt">下次 {{ formatTime(g.nextRunAt) }}</span>
              <span>更新 {{ formatTime(g.updatedAt) }}</span>
            </div>
            <div v-if="g.lastError" class="gtp-error">{{ g.lastError }}</div>
          </div>
        </article>
      </div>
    </section>

    <section class="gtp-section" aria-label="网页变化监控">
      <header class="gtp-section-head">
        <strong>网页变化监控</strong>
        <span>{{ filteredWatches.length }} 个</span>
      </header>
      <el-empty v-if="!filteredWatches.length" description="暂无网页监控，添加一个定时检查页面变化" :image-size="80" />
      <div v-else class="gtp-list">
        <article v-for="w in filteredWatches" :key="w.id" class="gtp-item">
          <div class="gtp-item-main">
            <div class="gtp-item-title">{{ w.name }}</div>
            <div class="gtp-item-url">{{ w.url }}</div>
            <div class="gtp-item-meta">
              <el-tag size="small" :type="w.enabled ? 'success' : 'info'" effect="light">{{ w.enabled ? '启用' : '停用' }}</el-tag>
              <span>每 {{ w.intervalMinutes }} 分钟</span>
              <span v-if="w.lastCheckedAt">上次检查 {{ formatTime(w.lastCheckedAt) }}</span>
              <span v-if="w.lastChangedAt">最近变化 {{ formatTime(w.lastChangedAt) }}</span>
            </div>
            <div v-if="w.lastError" class="gtp-error">{{ w.lastError }}</div>
          </div>
          <div class="gtp-item-actions">
            <el-button size="small" :loading="checkingId === w.id" @click="checkNow(w)">立即检查</el-button>
            <el-button size="small" type="danger" plain @click="removeWatch(w)">删除</el-button>
          </div>
        </article>
      </div>
    </section>

    <el-dialog v-model="dialog" title="新增网页变化监控" width="520px" class="el-dialog--sm" :close-on-click-modal="false" @close="dialog = false">
      <el-form label-width="90px">
        <el-form-item label="名称">
          <el-input v-model="form.name" placeholder="如：竞品价格页" />
        </el-form-item>
        <el-form-item label="URL">
          <el-input v-model="form.url" placeholder="https://example.com/price" />
          <div class="gtp-hint">只允许公网 http/https（80/443），自动走 SSRF 固定 IP 防护。</div>
        </el-form-item>
        <el-form-item label="间隔(分钟)">
          <el-input-number v-model="form.intervalMinutes" :min="5" :max="1440" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveWatch">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { Plus, Search } from '@element-plus/icons-vue';
import { api } from '../../api/client';

interface GoalOverview {
  id: string;
  objective: string;
  status: string;
  currentBatch: number;
  lastError: string | null;
  nextRunAt: number | null;
  updatedAt: number;
}
interface WebWatchView {
  id: string;
  name: string;
  url: string;
  intervalMinutes: number;
  enabled: boolean;
  lastCheckedAt: number | null;
  lastChangedAt: number | null;
  lastError: string | null;
}

const goals = ref<GoalOverview[]>([]);
const watches = ref<WebWatchView[]>([]);
const search = ref('');
const loading = ref(false);
const dialog = ref(false);
const saving = ref(false);
const checkingId = ref('');
const form = ref({ name: '', url: '', intervalMinutes: 60 });

const filteredGoals = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return goals.value;
  return goals.value.filter((g) => g.objective.toLowerCase().includes(q));
});
const filteredWatches = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return watches.value;
  return watches.value.filter((w) => `${w.name} ${w.url}`.toLowerCase().includes(q));
});

function goalStatusLabel(status: string): string {
  const map: Record<string, string> = {
    queued: '排队中', planning: '规划中', running: '进行中', verifying: '验收中',
    needing_approval: '待审批', waiting_external: '等外部', retry_wait: '等待重试',
    blocked: '受阻', failed: '失败', completed: '已完成', paused: '已暂停', cancelled: '已取消',
  };
  return map[status] || status;
}

function goalStatusType(status: string): 'success' | 'warning' | 'danger' | 'info' | 'primary' {
  if (status === 'completed') return 'success';
  if (status === 'failed' || status === 'blocked') return 'danger';
  if (status === 'needing_approval' || status === 'paused') return 'warning';
  if (status === 'running' || status === 'planning' || status === 'verifying') return 'primary';
  return 'info';
}

function formatTime(ts: number): string {
  try { return new Date(ts).toLocaleString(); } catch { return String(ts); }
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    const r = await api.get<any>('/llm/goals/overview');
    const data = (r as any)?.data || {};
    goals.value = Array.isArray(data.goals) ? data.goals : [];
    watches.value = Array.isArray(data.watches) ? data.watches : [];
  } catch {
    goals.value = [];
    watches.value = [];
  } finally {
    loading.value = false;
  }
}

function openAddWatch(): void {
  form.value = { name: '', url: '', intervalMinutes: 60 };
  dialog.value = true;
}

async function saveWatch(): Promise<void> {
  const url = form.value.url.trim();
  if (!url) { ElMessage.warning('请填写 URL'); return; }
  saving.value = true;
  try {
    const r = await api.post<any>('/web-watch', {
      name: form.value.name.trim() || undefined,
      url,
      intervalMinutes: form.value.intervalMinutes,
    });
    if ((r as any)?.error) throw new Error((r as any).error);
    ElMessage.success('已添加网页监控');
    dialog.value = false;
    await load();
  } catch (e: any) {
    ElMessage.error(e?.message || '添加失败');
  } finally {
    saving.value = false;
  }
}

async function checkNow(w: WebWatchView): Promise<void> {
  checkingId.value = w.id;
  try {
    const r = await api.post<any>(`/web-watch/${w.id}/check`, {});
    const data = (r as any)?.data;
    if (data?.ok) ElMessage.success(data.changed ? '检测到页面变化' : (data.firstRun ? '已记录首次基线' : '页面无变化'));
    else ElMessage.error(data?.error || '检查失败');
    await load();
  } catch (e: any) {
    ElMessage.error(e?.message || '检查失败');
  } finally {
    checkingId.value = '';
  }
}

async function removeWatch(w: WebWatchView): Promise<void> {
  try {
    await api.delete(`/web-watch/${w.id}`);
    watches.value = watches.value.filter((x) => x.id !== w.id);
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

onMounted(() => { void load(); });
</script>

<style scoped>
.gtp {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.gtp-toolbar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.gtp-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.gtp-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--font-size-sm);
  color: var(--el-text-color-secondary);
}

.gtp-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.gtp-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  background: var(--el-bg-color);
}

.gtp-item-main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1;
}

.gtp-item-title {
  font-size: var(--font-size-base);
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.gtp-item-url {
  font-size: var(--font-size-xs);
  color: var(--el-text-color-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gtp-item-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--el-text-color-secondary);
}

.gtp-item-actions {
  display: flex;
  gap: var(--space-1);
  flex: 0 0 auto;
}

.gtp-error {
  font-size: var(--font-size-xs);
  color: var(--el-color-danger);
}

.gtp-hint {
  font-size: var(--font-size-xs);
  color: var(--el-text-color-secondary);
}
</style>
