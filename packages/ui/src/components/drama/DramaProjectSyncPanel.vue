<!--
  P2 · 项目受控同步（方案 §9 P2）：剧本 / 分镜 / 角色 / 场景 / 时间线 / 节点 ↔ LibTV 项目。
  经 drama_project op=project_sync：plan 只报告指纹差异（create/update/orphan），record 回写已推送实体。
  硬约束：不静默删远端——orphan 仅提示，需人工确认；真正推送由导演/智能体经 MCP 执行，本面板做差异审阅与台账回写。
-->
<script setup lang="ts">
import { ref } from 'vue';
import {
  DRAMA_SYNC_ENTITY_LABEL,
  type DramaLibtvSyncPlan,
  type DramaLibtvSyncState,
} from '@yan-zhi/shared';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';

const props = defineProps<{
  libtv: DramaLibtvChannel;
  projectId: string;
  connected: boolean;
}>();

const emit = defineEmits<{
  (event: 'notify', message: string): void;
}>();

const planning = ref(false);
const recording = ref(false);
const error = ref('');
const plan = ref<DramaLibtvSyncPlan | null>(null);
const externalProjectId = ref('');

const ACTION_LABEL: Record<DramaLibtvSyncPlan['items'][number]['action'], string> = {
  create: '新增',
  update: '变更',
  unchanged: '一致',
  orphan: '孤儿',
};

async function buildPlan(): Promise<void> {
  planning.value = true;
  error.value = '';
  try {
    const result = await props.libtv.projectSync<DramaLibtvSyncPlan & { ok: boolean }>({
      projectId: props.projectId,
      action: 'plan',
    });
    plan.value = result;
    if (result.externalProjectId) externalProjectId.value = result.externalProjectId;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '同步计划失败';
  } finally {
    planning.value = false;
  }
}

/** 把当前差异项按本地指纹登记为已同步（externalRef 交由导演回写，这里留台账）。 */
async function recordSync(): Promise<void> {
  const current = plan.value;
  if (!current) return;
  const pushable = current.items.filter((item) => item.action === 'create' || item.action === 'update');
  if (!pushable.length) {
    emit('notify', '没有需要登记的同步变更');
    return;
  }
  recording.value = true;
  error.value = '';
  try {
    const result = await props.libtv.projectSync<{ state: DramaLibtvSyncState }>({
      projectId: props.projectId,
      action: 'record',
      ...(externalProjectId.value ? { externalProjectId: externalProjectId.value } : {}),
      syncResults: pushable.map((item) => ({ entityKey: item.entityKey, revision: item.localRevision || item.remoteRevision || '' })),
    });
    emit('notify', `已登记 ${pushable.length} 个实体同步台账`);
    if (result.state?.lastSyncedAt) await buildPlan();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '同步登记失败';
  } finally {
    recording.value = false;
  }
}
</script>

<template>
  <section class="dps" aria-label="项目受控同步">
    <div class="dps-head">
      <div><span>项目同步</span><strong>剧本/分镜/角色 → LibTV 受控推送</strong></div>
      <button type="button" class="dps-btn" :disabled="planning || !connected" @click="buildPlan">{{ planning ? '比对中…' : '差异比对' }}</button>
    </div>

    <p v-if="!connected" class="dps-hint">LibTV 未连接，无法比对远端项目。</p>
    <p v-if="error" class="dps-error" role="alert">{{ error }}</p>

    <div v-if="plan" class="dps-body">
      <div class="dps-summary">
        新增 {{ plan.summary.create }} · 变更 {{ plan.summary.update }} · 一致 {{ plan.summary.unchanged }} · 孤儿 {{ plan.summary.orphan }}
      </div>
      <label class="dps-field">
        <span>LibTV 项目 ID（可选）</span>
        <input v-model="externalProjectId" placeholder="target_project 返回的远端项目 id" />
      </label>
      <ul class="dps-list">
        <li v-for="item in plan.items" :key="item.entityKey" :class="`is-${item.action}`">
          <span class="dps-action">{{ ACTION_LABEL[item.action] }}</span>
          <span class="dps-kind">{{ DRAMA_SYNC_ENTITY_LABEL[item.kind] }}</span>
          <span class="dps-label">{{ item.label }}</span>
          <small class="dps-reason">{{ item.reason }}</small>
        </li>
      </ul>
      <p v-if="!plan.items.length" class="dps-hint">本地与远端一致，无需推送。</p>
      <p v-for="(note, i) in plan.notes" :key="i" class="dps-note">{{ note }}</p>
      <button
        type="button"
        class="dps-btn is-primary"
        :disabled="recording || !(plan.summary.create || plan.summary.update)"
        @click="recordSync"
      >{{ recording ? '登记中…' : '登记本次同步' }}</button>
    </div>
  </section>
</template>

<style scoped>
.dps { display: flex; flex-direction: column; gap: 6px; }
.dps-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dps-head span { display: block; font-size: 9px; color: var(--el-text-color-secondary); }
.dps-head strong { font-size: 11px; }
.dps-btn { padding: 4px 10px; font-size: 10px; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); cursor: pointer; }
.dps-btn:disabled { opacity: .5; cursor: not-allowed; }
.dps-btn.is-primary { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dps-hint, .dps-note, .dps-summary { margin: 0; font-size: 9px; color: var(--el-text-color-secondary); }
.dps-summary { font-size: 10px; font-weight: 600; }
.dps-error { margin: 0; font-size: 9px; color: var(--el-color-danger); }
.dps-field { display: flex; flex-direction: column; gap: 2px; font-size: 9px; color: var(--el-text-color-secondary); }
.dps-field input { font-size: 10px; padding: 3px 6px; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); }
.dps-list { margin: 4px 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; max-height: 220px; overflow: auto; }
.dps-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; font-size: 9px; }
.dps-list li.is-orphan { color: var(--el-color-warning); }
.dps-action { padding: 0 5px; border: 1px solid var(--el-border-color); border-radius: 4px; font-size: 8px; }
.dps-kind { color: var(--el-text-color-secondary); }
.dps-reason { flex: 1 1 100%; color: var(--el-text-color-placeholder); }
</style>
