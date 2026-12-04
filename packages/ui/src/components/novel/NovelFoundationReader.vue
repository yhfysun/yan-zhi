<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight } from 'lucide-vue-next';
import type { StoryFoundationBook } from '@yan-zhi/shared';

const props = defineProps<{
  book: StoryFoundationBook;
  chapters: Array<{ title: string; content: string }>;
}>();

const emit = defineEmits<{
  (event: 'back'): void;
  (event: 'adapt', libraryBookId: string): void;
}>();

const activeIndex = ref(0);
const active = computed(() => props.chapters[activeIndex.value] || props.chapters[0]);
const paragraphs = computed(() => (active.value?.content || '')
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean));
const progress = computed(() => (props.chapters.length
  ? Math.round(((activeIndex.value + 1) / props.chapters.length) * 100)
  : 0));

watch(() => props.book.libraryBookId, () => {
  activeIndex.value = 0;
});

function go(offset: number): void {
  const next = activeIndex.value + offset;
  if (next < 0 || next >= props.chapters.length) return;
  activeIndex.value = next;
}
</script>

<template>
  <section class="novel-reader">
    <header class="novel-reader-head">
      <button type="button" class="novel-icon-button" aria-label="返回作品库" @click="emit('back')">
        <ArrowLeft :size="17" />
      </button>
      <div class="novel-reader-title">
        <span>{{ book.sourceName }} · {{ book.edition }}</span>
        <h1>{{ book.title }}</h1>
      </div>
      <div class="novel-reader-meta">
        <span>{{ book.author }}</span>
        <span>{{ chapters.length }} 章</span>
        <span>已读 {{ progress }}%</span>
      </div>
    </header>

    <div class="novel-reader-body">
      <nav class="novel-reader-toc" aria-label="章节目录">
        <header class="novel-pane-head">
          <div>
            <h2>目录</h2>
          </div>
        </header>
        <ol>
          <li v-for="(chapter, index) in chapters" :key="index">
            <button
              type="button"
              :class="{ 'is-active': index === activeIndex }"
              @click="activeIndex = index"
            >
              <span>{{ String(index + 1).padStart(2, '0') }}</span>
              <strong>{{ chapter.title }}</strong>
            </button>
          </li>
        </ol>
      </nav>

      <main class="novel-reader-page">
        <article class="novel-reader-prose">
          <h2>{{ active?.title }}</h2>
          <p v-for="(paragraph, index) in paragraphs" :key="index">{{ paragraph }}</p>
          <footer class="novel-reader-pager">
            <button type="button" :disabled="activeIndex === 0" @click="go(-1)">
              <ChevronLeft :size="15" /> 上一章
            </button>
            <span>{{ activeIndex + 1 }} / {{ chapters.length }}</span>
            <button type="button" :disabled="activeIndex >= chapters.length - 1" @click="go(1)">
              下一章 <ChevronRight :size="15" />
            </button>
          </footer>
        </article>
      </main>

      <aside class="novel-reader-side">
        <section>
          <h2>{{ book.title }}</h2>
          <dl>
            <div><dt>作者</dt><dd>{{ book.author }}</dd></div>
            <div><dt>版本</dt><dd>{{ book.edition }}</dd></div>
            <div><dt>章节</dt><dd>{{ chapters.length }} 章</dd></div>
            <div><dt>来源</dt><dd>{{ book.sourceName }}</dd></div>
          </dl>
        </section>
        <section>
          <h3>关于这本书</h3>
          <p>{{ book.description }}</p>
        </section>
        <button
          type="button"
          class="novel-button novel-button-primary novel-reader-adapt"
          :disabled="!book.canAdapt"
          @click="emit('adapt', book.libraryBookId)"
        >
          <BookOpen :size="15" />
          以此底本改编
        </button>
      </aside>
    </div>
  </section>
</template>
