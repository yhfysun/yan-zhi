<script setup lang="ts">
// 视频馆独立页（问题账本 #22，2026-12-29 用户："可以当一个独立功能，不一定绑死学习模式"）。
// 复用 VideoPlatformHub + VideoLessonPane，数据桶与学习模式完全共用（hub:<host> 键），入口不分叉。
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import VideoPlatformHub from '../components/learning/v2/VideoPlatformHub.vue';
import VideoLessonPane from '../components/learning/v2/VideoLessonPane.vue';
import type { LearningV2VideoRef } from '@yan-zhi/shared/learning/v2-types';
import { api } from '../api/client';

const router = useRouter();
const active = ref<LearningV2VideoRef | null>(null);
const paneKey = ref('');

function openVideo(video: LearningV2VideoRef) {
  let host: string = video.platform;
  try { host = new URL(video.url).hostname; } catch { /* 保留 platform 兜底 */ }
  paneKey.value = `hub:${host}`;
  active.value = video;
}

function exportNotes(markdown: string, title: string) {
  void api.post('/notes/notes', {
    title,
    content: markdown,
    categoryName: '学习',
    kind: 'note',
    source: 'video-hub',
  });
}
</script>

<template>
  <div
    class="vhv"
    style="--lv2-accent:#3f8a67; --lv2-tint:#eef4f0; --lv2-surface:#fff; --lv2-line:#d8ded9; --lv2-muted:#748078;"
  >
    <VideoLessonPane
      v-if="active"
      :key="paneKey"
      :video="active"
      :storage-key="paneKey"
      @close="active = null"
      @export-notes="exportNotes"
    />
    <VideoPlatformHub v-else @open-video="openVideo" @close="router.back()" />
  </div>
</template>

<style scoped>
.vhv {
  height: 100%;
  min-height: 0;
  overflow: auto;
  background: var(--color-bg, #f6f7f5);
}
</style>
