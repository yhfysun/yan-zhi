<script setup lang="ts">
/**
 * 学习场景独立 OS 窗口（2026-12-30）：
 *   · /standalone/note  —— 写笔记浮窗的独立版（可拖边缩放、位置尺寸记忆，关闭不合并）；
 *   · /standalone/video      —— 视频课工作台独立版（关闭时主进程发 learning-video:merge-back 自动合并回主窗）；
 *   · /standalone/video-notes—— 视频课笔记独立版（视频仍留在主窗，笔记与工作台同源实时同步）。
 * 外壳统一用 ChildWindowFrame（原生标题栏拖拽、最小化/最大化/关闭、系统负责拖边缩放）。
 */
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { NotebookPen, Video } from 'lucide-vue-next';
import ChildWindowFrame from '../components/workbench/ChildWindowFrame.vue';
import NoteFloatingEditor from '../components/notes/NoteFloatingEditor.vue';
import VideoLessonPane from '../components/learning/v2/VideoLessonPane.vue';
import { takeChildWindowPayload, closeSelfWindow } from '../utils/childWindow';
import type { LearningV2VideoRef } from '@yan-zhi/shared/learning/v2-types';

const route = useRoute();
const kind = computed(() => String(route.params.kind || ''));
const title = computed(() => (kind.value === 'video' ? '视频课工作台' : kind.value === 'video-notes' ? '课程笔记' : '写笔记'));
const icon = computed(() => (kind.value === 'video' ? Video : NotebookPen));

const ready = ref(false);
const notePayload = ref<{ title: string; content: string; categoryName: string } | null>(null);
const videoPayload = ref<{ video: LearningV2VideoRef; storageKey: string; defaultTitle?: string } | null>(null);

onMounted(async () => {
  try {
    if (kind.value === 'video' || kind.value === 'video-notes') {
      videoPayload.value = await takeChildWindowPayload<{
        video: LearningV2VideoRef; storageKey: string; defaultTitle?: string;
      }>(kind.value === 'video' ? 'learning-video' : 'learning-video-notes');
    } else {
      notePayload.value = await takeChildWindowPayload<{
        title: string; content: string; categoryName: string;
      }>('note-window') || { title: '', content: '', categoryName: '' };
    }
  } catch { /* 无载荷：按空笔记兜底 */ }
  ready.value = true;
});

function closeWindow() {
  void closeSelfWindow();
}
</script>

<template>
  <ChildWindowFrame :title="title" :icon="icon">
    <VideoLessonPane
      v-if="ready && kind === 'video' && videoPayload"
      :video="videoPayload.video"
      :storage-key="videoPayload.storageKey"
      :default-title="videoPayload.defaultTitle"
      standalone
      @close="closeWindow"
    />
    <VideoLessonPane
      v-else-if="ready && kind === 'video-notes' && videoPayload"
      :video="videoPayload.video"
      :storage-key="videoPayload.storageKey"
      :default-title="videoPayload.defaultTitle"
      notes-only
      standalone
      @close="closeWindow"
    />
    <NoteFloatingEditor
      v-else-if="ready && kind === 'note'"
      :visible="true"
      standalone
      :title="notePayload?.title || ''"
      :content="notePayload?.content || ''"
      :category-name="notePayload?.categoryName || ''"
      @saved="closeWindow"
    />
    <div v-else class="sw-empty">正在载入…</div>
  </ChildWindowFrame>
</template>

<style scoped>
.sw-empty {
  display: grid; place-items: center; flex: 1;
  color: var(--el-text-color-secondary, #64748b); font-size: 12px;
}
</style>
