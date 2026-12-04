<script setup lang="ts">
import { computed, ref } from 'vue';
import { BookOpen, X } from 'lucide-vue-next';
import type { StoryFoundationBook } from '@yan-zhi/shared';

const props = defineProps<{
  book: StoryFoundationBook;
  chapters: Array<{ title: string; content: string }>;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'adapt', libraryBookId: string): void;
}>();

const activeIndex = ref(0);
const active = computed(() => props.chapters[activeIndex.value] || props.chapters[0]);
</script>

<template>
  <Teleport to="body">
    <div class="novel-sheet-mask" @click.self="emit('close')">
      <section class="novel-work-sheet novel-foundation-reader" role="dialog" aria-modal="true" aria-labelledby="novel-foundation-reader-title">
        <header class="novel-dialog-head">
          <div>
            <span class="novel-eyebrow">{{ book.sourceName }} · {{ book.edition }}</span>
            <h2 id="novel-foundation-reader-title">{{ book.title }}</h2>
          </div>
          <button type="button" class="novel-icon-button" aria-label="关闭" @click="emit('close')">
            <X :size="16" />
          </button>
        </header>
        <div class="novel-foundation-reader-body">
          <nav class="novel-foundation-toc" aria-label="章节目录">
            <button
              v-for="(chapter, index) in chapters"
              :key="index"
              type="button"
              :class="{ 'is-active': index === activeIndex }"
              @click="activeIndex = index"
            >{{ chapter.title }}</button>
          </nav>
          <article class="novel-foundation-prose">
            <h3>{{ active?.title }}</h3>
            <p v-for="(paragraph, index) in (active?.content || '').split('\n')" :key="index">{{ paragraph }}</p>
          </article>
        </div>
        <footer class="novel-dialog-foot">
          <span class="novel-review-source">{{ book.license }}</span>
          <button type="button" class="novel-button novel-button-primary" :disabled="!book.canAdapt" @click="emit('adapt', book.libraryBookId)">
            <BookOpen :size="15" /> 以此底本改编
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
