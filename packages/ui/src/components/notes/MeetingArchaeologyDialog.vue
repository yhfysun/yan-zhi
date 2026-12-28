<!-- 决策考古抽屉（2026-12-28，机制参考 Anarlog）
     单会议收口早就有了（会议笔记 → 收口），这里补的是它做不到的那件事：
     跨会议回答「这个结论是哪次定的、后来改过没有、谁的行动项还没做完」。
     数据来自 note_meeting_item 投影表（storeMeetingReview 同事务维护）。 -->
<template>
  <el-dialog
    :model-value="modelValue"
    title="决策考古"
    width="720px"
    :close-on-click-modal="false"
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
    @open="search"
  >
    <div class="ma-tools">
      <el-input v-model="q.text" size="small" placeholder="搜决议 / 行动项 / 原文依据" clearable @keyup.enter="search" />
      <el-select v-model="q.kind" size="small" class="ma-kind" clearable placeholder="全部类型">
        <el-option label="决议" value="decision" />
        <el-option label="行动项" value="action" />
        <el-option label="未决问题" value="question" />
      </el-select>
      <el-select v-model="q.status" size="small" class="ma-status" clearable placeholder="全部状态">
        <el-option label="未完成" value="open" />
        <el-option label="已完成" value="done" />
        <el-option label="已放弃" value="waived" />
      </el-select>
      <el-button size="small" :loading="busy" @click="search">查询</el-button>
    </div>

    <div class="ma-trace">
      <el-input v-model="tracePhrase" size="small" placeholder="话题演化链：例如「投影表」" @keyup.enter="trace" />
      <el-button size="small" :loading="busy" @click="trace">追演化</el-button>
    </div>

    <div v-if="error" class="ma-error">{{ error }}</div>

    <p v-if="mode === 'trace'" class="ma-hint">
      按时间升序：同一话题在不同会议里的表述，看结论怎么变的。
    </p>

    <ul v-if="rows.length" class="ma-list">
      <li v-for="r in rows" :key="r.id" class="ma-item">
        <div class="ma-row1">
          <el-tag size="small" :type="kindTag(r.kind)" effect="plain">{{ kindText(r.kind) }}</el-tag>
          <span class="ma-text">{{ r.text }}</span>
        </div>
        <div class="ma-row2">
          <a class="ma-link" @click="goNote(r.noteId)">{{ r.noteTitle || '（笔记已删除）' }}</a>
          <span>{{ new Date(r.occurredAt).toLocaleDateString() }}</span>
          <span v-if="r.owner">负责人 {{ r.owner }}</span>
          <span v-if="r.due">截止 {{ r.due }}</span>
          <span v-if="mode === 'trace'" class="ma-order">#{{ rows.indexOf(r) + 1 }}</span>
          <button
            v-if="mode === 'search'"
            type="button"
            class="ma-status-btn"
            :disabled="r.status !== 'open'"
            @click="mark(r, r.status === 'done' ? 'open' : 'done')"
          >{{ r.status === 'done' ? '重开' : '标完成' }}</button>
        </div>
        <div v-if="r.evidence" class="ma-evidence">「{{ r.evidence }}」</div>
      </li>
    </ul>
    <el-empty v-else-if="!busy && !error" :description="emptyText" />
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { apiFetch } from '../../api/client';

interface MeetingItemRow {
  id: string;
  noteId: string;
  noteTitle: string;
  kind: 'decision' | 'action' | 'question';
  text: string;
  evidence: string;
  owner: string;
  due: string;
  status: string;
  occurredAt: number;
}

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>();

const router = useRouter();
const route = useRoute();
const busy = ref(false);
const error = ref('');
const mode = ref<'search' | 'trace'>('search');
const rows = ref<MeetingItemRow[]>([]);
const tracePhrase = ref('');
const q = reactive({ text: '', kind: '', status: '' });

const emptyText = computed(() => (mode.value === 'trace' ? '没有找到与这个话题相关的记录' : '还没有跨会议的收口记录'));

async function call<T>(path: string, options: RequestInit = {}): Promise<T> {
  const r = await apiFetch<T>(path, options);
  if (r && 'error' in r) throw new Error((r as { error: string }).error || '请求失败');
  return (r as { data: T }).data;
}

function kindText(k: string): string {
  return ({ decision: '决议', action: '行动项', question: '未决' } as Record<string, string>)[k] || k;
}
function kindTag(k: string): 'success' | 'warning' | 'info' {
  if (k === 'decision') return 'success';
  if (k === 'action') return 'warning';
  return 'info';
}

async function search(): Promise<void> {
  busy.value = true;
  error.value = '';
  mode.value = 'search';
  try {
    const params = new URLSearchParams();
    if (q.text.trim()) params.set('text', q.text.trim());
    if (q.kind) params.set('kind', q.kind);
    if (q.status) params.set('status', q.status);
    params.set('limit', '80');
    rows.value = await call<MeetingItemRow[]>(`/notes/meeting-items?${params.toString()}`);
  } catch (e: any) {
    error.value = e?.message || '查询失败';
    rows.value = [];
  } finally {
    busy.value = false;
  }
}

async function trace(): Promise<void> {
  if (!tracePhrase.value.trim()) { ElMessage.warning('先写要追溯的话题'); return; }
  busy.value = true;
  error.value = '';
  mode.value = 'trace';
  try {
    rows.value = await call<MeetingItemRow[]>(`/notes/meeting-items/trace?phrase=${encodeURIComponent(tracePhrase.value.trim())}`);
  } catch (e: any) {
    error.value = e?.message || '追溯失败';
    rows.value = [];
  } finally {
    busy.value = false;
  }
}

async function mark(r: MeetingItemRow, status: string): Promise<void> {
  try {
    await call(`/notes/meeting-items/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    r.status = status;
  } catch (e: any) {
    ElMessage.error(e?.message || '状态更新失败');
  }
}

/** 跳回原笔记：沿用 Notes 既有的 ?noteId= 深链口径 */
function goNote(noteId: string): void {
  if (!noteId) return;
  emit('update:modelValue', false);
  void router.replace({ path: route.path, query: { ...route.query, noteId } });
}
</script>

<style scoped>
.ma-tools { display: flex; gap: 6px; align-items: center; }
.ma-kind { width: 110px; }
.ma-status { width: 110px; }
.ma-trace { display: flex; gap: 6px; margin-top: 8px; }
.ma-error { color: var(--el-color-danger, #c45656); font-size: 13px; margin-top: 8px; }
.ma-hint { font-size: 12px; opacity: 0.65; margin: 8px 0 0; }
.ma-list { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px; max-height: 52vh; overflow: auto; }
.ma-item { border-top: 1px solid var(--el-border-color-lighter, #ebeef5); padding-top: 8px; }
.ma-row1 { display: flex; gap: 8px; align-items: baseline; }
.ma-text { font-size: 14px; }
.ma-row2 { display: flex; gap: 10px; flex-wrap: wrap; font-size: 12px; opacity: 0.72; margin-top: 3px; align-items: center; }
.ma-link { color: var(--el-color-primary, #2f7a5c); cursor: pointer; }
.ma-order { font-variant-numeric: tabular-nums; }
.ma-evidence { font-size: 12px; opacity: 0.6; margin-top: 2px; }
.ma-status-btn { border: 1px solid var(--el-border-color, #dcdfe6); background: transparent; border-radius: 4px; font-size: 12px; padding: 1px 6px; cursor: pointer; }
.ma-status-btn:disabled { opacity: 0.4; cursor: default; }
</style>
