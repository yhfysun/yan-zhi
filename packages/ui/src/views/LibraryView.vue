<script setup lang="ts">
// 图书馆独立页（问题账本 #22，2026-12-29 用户："可以当一个独立功能，不一定绑死学习模式"）。
// 复用 LearningLibrary + LearningBookReader；馆藏数据来自共享包，与学习模式同源。
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import LearningLibrary from '../components/learning/v2/LearningLibrary.vue';
import LearningBookReader from '../components/learning/v2/LearningBookReader.vue';
import { getLearningV2Library } from '@yan-zhi/shared/learning/v2';
import type { LearningV2LibraryEntry, LearningV2ReaderBook } from '@yan-zhi/shared/learning/v2-types';

const router = useRouter();
const records = getLearningV2Library();
const readerBook = ref<LearningV2ReaderBook | null>(null);

// 「去科目学习」类跳转仍归学习模式负责，整页切过去即可
function toLearning() {
  router.push('/learning-v2');
}
function openBook(_entry: LearningV2LibraryEntry) {
  toLearning();
}
</script>

<template>
  <div
    class="libv"
    style="--lv2-accent:#3f8a67; --lv2-tint:#eef4f0; --lv2-surface:#fff; --lv2-line:#d8ded9; --lv2-muted:#748078;"
  >
    <LearningLibrary
      :records="records"
      accent="#3f8a67"
      tint="#eef4f0"
      @open-book="openBook"
      @read-book="(b: LearningV2ReaderBook) => (readerBook = b)"
      @goto-subject="toLearning"
    />
    <Teleport to="body">
      <LearningBookReader
        v-if="readerBook"
        :key="readerBook.id"
        :book="readerBook"
        @close="readerBook = null"
      />
    </Teleport>
  </div>
</template>

<style scoped>
.libv {
  height: 100%;
  min-height: 0;
  overflow: auto;
  background: var(--color-bg, #f6f7f5);
}
</style>
