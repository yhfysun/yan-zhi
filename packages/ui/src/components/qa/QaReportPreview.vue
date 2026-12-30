<template>
  <el-dialog
    :model-value="visible"
    :title="title"
    width="900px"
    top="5vh"
    append-to-body
    class="qa-report-dialog"
    @update:model-value="(value: boolean) => emit('update:visible', value)"
  >
    <div class="qa-report-toolbar">
      <span class="qa-report-meta">{{ filename }}</span>
      <div class="qa-report-actions">
        <button type="button" @click="copy">复制 Markdown</button>
        <button type="button" @click="download">下载 .md</button>
      </div>
    </div>
    <pre class="qa-report-body">{{ markdown }}</pre>
  </el-dialog>
</template>

<script setup lang="ts">
import { ElMessage } from 'element-plus';

const props = defineProps<{
  visible: boolean;
  title: string;
  markdown: string;
  filename: string;
}>();
const emit = defineEmits<{ 'update:visible': [value: boolean] }>();

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.markdown);
    ElMessage.success('已复制报告内容');
  } catch {
    ElMessage.error('复制失败，请手动选中文本');
  }
}

function download(): void {
  const blob = new Blob([props.markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = props.filename || 'qa-report.md';
  link.click();
  URL.revokeObjectURL(url);
}
</script>

<style scoped>
.qa-report-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.qa-report-meta { color: var(--color-text-secondary, #667085); font-size: 12px; }
.qa-report-actions { display: flex; gap: 8px; }
.qa-report-actions button { padding: 6px 11px; border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; background: var(--color-surface, #fff); color: var(--color-text, #1f2933); font-size: 12px; cursor: pointer; }
.qa-report-body { max-height: 68vh; overflow: auto; margin: 0; padding: 16px 18px; border: 1px solid var(--color-border, #d9dee5); border-radius: 7px; background: var(--color-surface-sunken, #f8fafc); color: var(--color-text, #1f2933); font: 12px/1.65 ui-monospace, SFMono-Regular, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
</style>
