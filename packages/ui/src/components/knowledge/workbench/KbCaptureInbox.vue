<template>
  <div class="kb-wb">
    <!-- 收录表单（折叠面板，默认收起） -->
    <div class="kb-capture">
      <el-button size="small" type="primary" :icon="Plus" @click="captureOpen = !captureOpen">收录来源</el-button>
      <span class="kb-capture-hint">网页正文 / Markdown 文件内容 / 聊天回答 / 粘贴文本；重复内容自动关联不重建</span>
      <div v-if="captureOpen" class="kb-capture-form">
        <el-select v-model="form.sourceKind" size="small" style="width: 130px">
          <el-option label="粘贴文本" value="paste_text" />
          <el-option label="网页正文" value="browser_page" />
          <el-option label="Markdown 文件" value="markdown_file" />
          <el-option label="聊天回答" value="chat_message" />
        </el-select>
        <el-input v-if="form.sourceKind === 'browser_page'" v-model="form.url" size="small" placeholder="来源 URL" style="width: 260px" />
        <el-input v-model="form.title" size="small" placeholder="标题" style="width: 200px" />
        <el-input v-model="form.content" type="textarea" :rows="4" placeholder="正文内容（粘贴或抓取的原文）" />
        <div class="kb-capture-actions">
          <el-button size="small" type="primary" :loading="capturing" @click="doCapture">收录</el-button>
        </div>
      </div>
    </div>

    <!-- 收件箱 -->
    <div class="kb-inbox">
      <div class="kb-inbox-head">
        <span class="section-label">收件箱</span>
        <el-radio-group v-model="statusFilter" size="small">
          <el-radio-button value="">全部</el-radio-button>
          <el-radio-button value="pending">待整理</el-radio-button>
          <el-radio-button value="awaiting_review">待审核</el-radio-button>
          <el-radio-button value="failed">失败</el-radio-button>
        </el-radio-group>
      </div>
      <div class="kb-inbox-body">
        <el-empty v-if="items.length === 0" description="收录的来源先进入待整理，编译提案后再写知识页" :image-size="50" />
        <div v-for="it in items" :key="it.id" class="kb-inbox-item">
          <div class="kb-inbox-main">
            <span class="kb-inbox-title">{{ it.title }}</span>
            <span class="kb-inbox-status" :class="it.status">{{ INBOX_STATUS_LABEL[it.status] || it.status }}</span>
            <span v-if="it.last_error" class="kb-inbox-error">{{ it.last_error }}</span>
          </div>
          <div class="kb-inbox-actions">
            <el-button
              v-if="it.status === 'pending' || it.status === 'failed'"
              size="small" type="primary" plain
              :loading="compilingId === it.id"
              @click="$emit('compile', it)"
            >整理</el-button>
            <el-button size="small" @click="doArchive(it)">归档</el-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import { kbWorkbenchApi, INBOX_STATUS_LABEL, type InboxRowLite } from './kb-workbench-api';

const props = defineProps<{ baseId: string }>();
const emit = defineEmits<{
  (e: 'compile', item: { id: string; title: string }): void;
  (e: 'changed'): void;
}>();

const captureOpen = ref(false);
const capturing = ref(false);
const compilingId = ref('');
const statusFilter = ref('');
const items = ref<InboxRowLite[]>([]);
const form = ref({ sourceKind: 'paste_text', title: '', content: '', url: '' });

async function load() {
  if (!props.baseId) return;
  try {
    items.value = await kbWorkbenchApi.listInbox(props.baseId, statusFilter.value || undefined);
  } catch (e: any) { ElMessage.error(e?.message || '收件箱加载失败'); }
}

watch(() => [props.baseId, statusFilter.value], () => { void load(); }, { immediate: true });
defineExpose({ reload: load });

async function doCapture() {
  if (!form.value.title.trim() || !form.value.content.trim()) { ElMessage.warning('标题与正文必填'); return; }
  capturing.value = true;
  try {
    const r = await kbWorkbenchApi.capture({
      baseId: props.baseId,
      sourceKind: form.value.sourceKind,
      title: form.value.title.trim(),
      content: form.value.content,
      url: form.value.sourceKind === 'browser_page' ? form.value.url || undefined : undefined,
    });
    ElMessage.success(r.duplicate ? '同内容已存在，已关联到原来源' : (r.versioned ? '内容有更新，已记录新版本' : '已收录，进入待整理'));
    form.value.title = ''; form.value.content = ''; form.value.url = '';
    captureOpen.value = false;
    void load();
    emit('changed');
  } catch (e: any) { ElMessage.error(e?.message || '收录失败'); }
  finally { capturing.value = false; }
}

async function doArchive(it: { id: string }) {
  try {
    await kbWorkbenchApi.archiveInbox(it.id);
    void load();
    emit('changed');
  } catch (e: any) { ElMessage.error(e?.message || '归档失败'); }
}
</script>

<style scoped>
.kb-wb { display: flex; flex-direction: column; gap: 10px; height: 100%; overflow: hidden; }
.kb-capture { flex: 0 0 auto; }
.kb-capture-hint { font-size: 12px; color: var(--el-text-color-secondary); margin-left: 8px; }
.kb-capture-form { margin-top: 8px; display: flex; flex-direction: column; gap: 8px; }
.kb-capture-actions { display: flex; justify-content: flex-end; }
.kb-inbox { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
.kb-inbox-head { display: flex; align-items: center; justify-content: space-between; flex: 0 0 auto; }
.kb-inbox-body { flex: 1 1 auto; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.kb-inbox-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 8px 10px;
}
.kb-inbox-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.kb-inbox-title { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kb-inbox-status { font-size: 11px; color: var(--el-text-color-secondary); }
.kb-inbox-status.failed { color: var(--el-color-danger); }
.kb-inbox-status.awaiting_review { color: var(--el-color-warning); }
.kb-inbox-error { font-size: 11px; color: var(--el-color-danger); }
.kb-inbox-actions { flex: 0 0 auto; display: flex; gap: 4px; }
</style>
