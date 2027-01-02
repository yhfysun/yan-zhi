<script setup lang="ts">
// 图书馆独立页（问题账本 #22，2026-12-29 用户："可以当一个独立功能，不一定绑死学习模式"）。
// 复用 LearningLibrary + LearningBookReader；馆藏数据来自共享包，与学习模式同源。
// 2027-01-01：阅读器与书目跳转都带 URL 参数，移动端逐级返回不跳回初始菜单。
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import LearningLibrary from '../components/learning/v2/LearningLibrary.vue';
import LearningBookReader from '../components/learning/v2/LearningBookReader.vue';
import { getLearningV2Library } from '@yan-zhi/shared/learning/v2';
import type { LearningV2LibraryEntry, LearningV2ReaderBook } from '@yan-zhi/shared/learning/v2-types';

const route = useRoute();
const router = useRouter();
const records = getLearningV2Library();
const readerBook = ref<LearningV2ReaderBook | null>(null);
/** 由 ?book= 打开时记住已解析的书，避免路由回退时再反查 */
let routeBookId = '';

function toLearning(subjectKey?: string) {
  void router.push({
    path: '/learning-v2',
    query: subjectKey ? { subject: subjectKey } : {},
  });
}

/** 课程类书目进学习模式对应科目，URL 可回退到图书馆 */
function openBook(entry: LearningV2LibraryEntry) {
  toLearning(entry.subjectKey);
}

function openReader(book: LearningV2ReaderBook) {
  const id = String(book.id);
  routeBookId = id;
  readerBook.value = book;
  if (route.query.book === id) return;
  void router.push({ path: route.path, query: { ...route.query, book: id } });
}

function closeReader() {
  if (route.query.book) {
    const st = window.history.state as { back?: string | null } | null;
    if (st?.back) {
      router.back();
      return;
    }
    const { book: _book, ...query } = route.query;
    void router.replace({ path: route.path, query });
    return;
  }
  readerBook.value = null;
  routeBookId = '';
}

function onLibraryMobileBack(event: Event) {
  if (!readerBook.value) return;
  event.preventDefault();
  closeReader();
}

watch(() => route.query.book, (id) => {
  if (!id) {
    readerBook.value = null;
    routeBookId = '';
    return;
  }
  if (String(id) === routeBookId) return;
  // 深链接直接落到 /library?book=xxx：无内存对象时安全收起，不伪造书目内容
  readerBook.value = null;
  routeBookId = '';
});

onMounted(() => document.addEventListener('yz:mobile-back', onLibraryMobileBack));
onBeforeUnmount(() => document.removeEventListener('yz:mobile-back', onLibraryMobileBack));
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
      @read-book="openReader"
      @goto-subject="toLearning"
    />
    <Teleport to="body">
      <LearningBookReader
        v-if="readerBook"
        :key="readerBook.id"
        :book="readerBook"
        @close="closeReader"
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
