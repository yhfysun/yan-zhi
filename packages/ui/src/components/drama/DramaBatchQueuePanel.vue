<!--
  P2 · 批量任务队列 + 部分失败重试（方案 §9 P2）。
  经 drama_project op=batch_queue：create 按 batch_plan 落一队列（授权口径=batch）→ list 看进度 → retry 只重排失败项、保留原幂等键。
  硬约束：不静默花钱——建队列前先出批量确认单（由外壳发起）；重试是「按原键恢复」而非新付费。
-->
<script setup lang="ts">
import { ref } from 'vue';
import {
  type DramaExternalBatchQueue,
  type DramaExternalBatchQueueProgress,
} from '@yan-zhi/shared';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';
import { queueProgressTone, taskStatusLabel } from './dramaLibtvUi';

type QueueView = DramaExternalBatchQueue & { progress: DramaExternalBatchQueueProgress };

const props = defineProps<{
  libtv: DramaLibtvChannel;
  projectId: string;
  episodeId?: string;
  connected: boolean;
}>();

const emit = defineEmits<{
  (event: 'notify', message: string): void;
}>();

const queues = ref<QueueView[]>([]);
const busy = ref(false);
const error = ref('');

async function loadQueues(): Promise<void> {
  busy.value = true;
  error.value = '';
  try {
    const result = await props.libtv.batchQueue<{ queues: QueueView[] }>({
      projectId: props.projectId,
      action: 'list',
    });
    queues.value = result.queues || [];
  } catch (err) {
    error.value = err instanceof Error ? err.message : '队列读取失败';
  } finally {
    busy.value = false;
  }
}

async function createQueue(): Promise<void> {
  busy.value = true;
  error.value = '';
  try {
    const result = await props.libtv.batchQueue<{ queue: QueueView; progress: DramaExternalBatchQueueProgress }>({
      projectId: props.projectId,
      action: 'create',
      ...(props.episodeId ? { episodeId: props.episodeId } : {}),
      authorizationScope: 'batch',
    });
    emit('notify', `批量队列已建立：${result.queue?.items?.length || 0} 个镜头`);
    await loadQueues();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '建队列失败';
  } finally {
    busy.value = false;
  }
}

async function retryQueue(queueId: string): Promise<void> {
  busy.value = true;
  error.value = '';
  try {
    const result = await props.libtv.batchQueue<{ retriedShotIds: string[]; note?: string }>({
      projectId: props.projectId,
      action: 'retry',
      queueId,
    });
    emit('notify', `已重排 ${result.retriedShotIds?.length || 0} 个失败项（原键恢复）`);
    await loadQueues();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '重试失败';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="dbq" aria-label="批量任务队列">
    <div class="dbq-head">
      <div><span>批量队列</span><strong>部分失败按原键重试</strong></div>
      <div class="dbq-actions">
        <button type="button" class="dbq-btn" :disabled="busy || !connected" @click="loadQueues">刷新</button>
        <button type="button" class="dbq-btn is-primary" :disabled="busy || !connected" @click="createQueue">建批量队列</button>
      </div>
    </div>
    <p v-if="!connected" class="dbq-hint">LibTV 未连接，无法建立或重试批量队列。</p>
    <p v-if="error" class="dbq-error" role="alert">{{ error }}</p>
    <p v-if="connected && !queues.length && !busy" class="dbq-hint">还没有批量队列。先出批量确认单再建队列。</p>

    <div v-for="queue in queues" :key="queue.id" class="dbq-card">
      <div class="dbq-card-head">
        <span class="dbq-tone" :class="`is-${queueProgressTone(queue.progress).tone}`">{{ queueProgressTone(queue.progress).label }}</span>
        <small>{{ queue.authorizationScope === 'batch' ? '批量授权' : '试拍授权' }} · {{ queue.items.length }} 镜</small>
        <button type="button" class="dbq-mini" :disabled="busy || !queue.progress.failed" @click="retryQueue(queue.id)">重试失败</button>
      </div>
      <ul class="dbq-items">
        <li v-for="item in queue.items" :key="item.shotId" :class="`is-${item.status}`">
          <span class="dbq-shot">{{ item.shotId }}</span>
          <span>{{ taskStatusLabel(item.status) }}</span>
          <span v-if="item.attempts" class="dbq-attempts">重试 {{ item.attempts }}</span>
          <small v-if="item.error" class="dbq-item-error">{{ item.error }}</small>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.dbq { display: flex; flex-direction: column; gap: 6px; }
.dbq-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dbq-head span { display: block; font-size: 9px; color: var(--el-text-color-secondary); }
.dbq-head strong { font-size: 11px; }
.dbq-actions { display: flex; gap: 4px; }
.dbq-btn { padding: 4px 10px; font-size: 10px; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); cursor: pointer; }
.dbq-btn:disabled { opacity: .5; cursor: not-allowed; }
.dbq-btn.is-primary { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dbq-hint, .dbq-error { margin: 0; font-size: 9px; }
.dbq-error { color: var(--el-color-danger); }
.dbq-hint { color: var(--el-text-color-secondary); }
.dbq-card { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 6px 8px; }
.dbq-card-head { display: flex; align-items: center; gap: 8px; }
.dbq-card-head small { font-size: 8px; color: var(--el-text-color-placeholder); }
.dbq-tone { font-size: 10px; font-weight: 600; }
.dbq-tone.is-danger { color: var(--el-color-danger); }
.dbq-tone.is-warn { color: var(--el-color-warning); }
.dbq-tone.is-ok { color: var(--el-color-success); }
.dbq-tone.is-busy { color: var(--el-color-primary); }
.dbq-mini { margin-left: auto; padding: 1px 8px; font-size: 9px; border: 1px solid var(--el-border-color); border-radius: 5px; background: transparent; color: var(--el-text-color-regular); cursor: pointer; }
.dbq-mini:disabled { opacity: .5; cursor: not-allowed; }
.dbq-items { margin: 6px 0 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 4px 10px; }
.dbq-items li { display: inline-flex; align-items: center; gap: 4px; font-size: 9px; }
.dbq-items li.is-failed { color: var(--el-color-danger); }
.dbq-shot { font-variant-numeric: tabular-nums; }
.dbq-attempts { color: var(--el-color-warning); }
.dbq-item-error { color: var(--el-text-color-placeholder); }
</style>
