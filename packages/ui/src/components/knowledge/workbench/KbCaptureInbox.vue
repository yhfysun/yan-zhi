<template>
  <!-- 原始资料工作区 · 左侧栏：收录 + 收件箱（竖列，与右侧原文预览并排） -->
  <aside class="kb-wb-aside">
    <div class="kb-wb-aside-head">
      <span class="kb-wb-aside-title">收件箱</span>
      <el-button size="small" type="primary" :icon="Plus" @click="captureOpen = true">收录</el-button>
    </div>
    <div class="kb-wb-filter">
      <!-- 2026-12-06 用户反馈：radio 按钮组占宽，收窄成下拉 -->
      <el-select v-model="statusFilter" size="small" style="width: 100%">
        <el-option label="全部" value="" />
        <el-option label="待整理" value="pending" />
        <el-option label="待审核" value="awaiting_review" />
        <el-option label="失败" value="failed" />
      </el-select>
    </div>
    <div class="kb-wb-list">
      <div v-if="items.length === 0" class="kb-wb-empty">
        <span>暂无待整理来源</span>
        <span class="kb-wb-empty-sub">收录后先入收件箱，编译提案再写知识页</span>
      </div>
      <div
        v-for="it in items" :key="it.id"
        class="kb-wb-item" :class="{ active: it.status === 'awaiting_review' }"
        @click="$emit('compile', it)"
      >
        <div class="kb-wb-item-main">
          <span class="kb-wb-item-title">{{ it.title }}</span>
          <span class="kb-wb-item-meta">
            <span class="kb-wb-item-status" :class="it.status">{{ INBOX_STATUS_LABEL[it.status] || it.status }}</span>
            <span v-if="it.last_error" class="kb-wb-item-error">{{ it.last_error }}</span>
          </span>
        </div>
        <el-button
          v-if="it.status !== 'archived'"
          link size="small" class="kb-wb-item-archive"
          @click.stop="doArchive(it)"
        >归档</el-button>
      </div>
    </div>

    <!-- 收录弹窗（不占工作区空间） -->
    <el-dialog v-model="captureOpen" title="收录来源" width="560px">
      <div class="kb-capture-hint">网页正文 / Markdown 文件 / 聊天回答 / 粘贴文本；重复内容自动关联不重建，内容更新记新版本</div>
      <div class="kb-capture-form">
        <div class="kb-capture-row">
          <el-select v-model="form.sourceKind" size="small" style="width: 140px">
            <el-option label="粘贴文本" value="paste_text" />
            <el-option label="网页正文" value="browser_page" />
            <el-option label="Markdown 文件" value="markdown_file" />
            <el-option label="聊天回答" value="chat_message" />
          </el-select>
          <el-input v-if="form.sourceKind === 'browser_page'" v-model="form.url" size="small" placeholder="来源 URL" style="flex: 1" />
        </div>
        <el-input v-model="form.title" size="small" placeholder="标题" />
        <el-input v-model="form.content" type="textarea" :rows="8" placeholder="正文内容（粘贴或抓取的原文）" />
      </div>
      <template #footer>
        <el-button @click="captureOpen = false">取消</el-button>
        <el-button type="primary" :loading="capturing" @click="doCapture">收录</el-button>
      </template>
    </el-dialog>
  </aside>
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
/* ★ 左侧栏形态：与右侧原文预览并排，高度撑满、列表独立滚动（筛选固定顶部） */
.kb-wb-aside {
  display: flex; flex-direction: column; gap: 8px;
  height: 100%; min-height: 0; min-width: 0;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px; padding: 10px;
}
.kb-wb-aside-head { display: flex; align-items: center; justify-content: space-between; flex: 0 0 auto; }
.kb-wb-aside-title { font-size: 13px; font-weight: 600; }
.kb-wb-filter { flex: 0 0 auto; }
.kb-wb-filter :deep(.el-radio-group) { display: flex; flex-wrap: wrap; }
.kb-wb-list { flex: 1 1 auto; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; min-height: 0; }
.kb-wb-empty {
  flex: 1 1 auto; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 4px; padding: 24px 8px; text-align: center;
}
.kb-wb-empty > span:first-child { font-size: 13px; color: var(--el-text-color-regular); }
.kb-wb-empty-sub { font-size: 11px; color: var(--el-text-color-secondary); }
.kb-wb-item {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 6px;
  border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 8px 10px;
  cursor: pointer;
}
.kb-wb-item:hover, .kb-wb-item.active { background: var(--el-fill-color-light); }
.kb-wb-item-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1 1 auto; }
.kb-wb-item-title { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kb-wb-item-meta { display: flex; gap: 6px; align-items: center; min-width: 0; }
.kb-wb-item-status { font-size: 11px; color: var(--el-text-color-secondary); flex: 0 0 auto; }
.kb-wb-item-status.failed { color: var(--el-color-danger); }
.kb-wb-item-status.awaiting_review { color: var(--el-color-warning); }
.kb-wb-item-error { font-size: 11px; color: var(--el-color-danger); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kb-wb-item-archive { flex: 0 0 auto; }
.kb-capture-hint { font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: 10px; }
.kb-capture-form { display: flex; flex-direction: column; gap: 10px; }
.kb-capture-row { display: flex; gap: 8px; }
</style>
