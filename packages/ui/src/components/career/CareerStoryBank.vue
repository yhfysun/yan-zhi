<template>
  <div class="career-story-layout">
    <section class="career-panel">
      <header class="career-panel-head">
        <div>
          <h2>故事库 · {{ stories.length }} 条</h2>
          <p>真实经历的 STAR + Reflection，面试前直接复用。</p>
        </div>
        <div class="career-panel-actions">
          <span class="career-good-chip">岗位覆盖 78%</span>
          <button class="career-button small" type="button" @click="$emit('add-story')">
            <Plus :size="14" />
            新建故事
          </button>
        </div>
      </header>
      <div class="career-story-grid">
        <button
          v-for="(story, index) in stories"
          :key="story.id"
          type="button"
          class="career-story-card"
          :class="{ selected: activeIndex === index }"
          @click="activeIndex = index"
        >
          <span>
            <strong>{{ story.title }}</strong>
            <em>{{ String(index + 1).padStart(2, '0') }}</em>
          </span>
          <small>{{ story.result }}</small>
          <div>
            <i v-for="tag in story.tags" :key="tag">{{ tag }}</i>
            <b>复用 {{ story.useCount }} 次</b>
          </div>
        </button>
        <div v-if="!stories.length" class="career-empty compact">
          <MessagesSquare :size="22" />
          <strong>还没有面试故事</strong>
          <span>完成岗位评估后，把真实经历整理成可复用故事。</span>
        </div>
      </div>
    </section>
    <aside v-if="activeStory" class="career-panel career-story-detail">
      <header class="career-panel-head">
        <div>
          <h2>{{ activeStory.title }}</h2>
          <p>{{ activeStory.result }}</p>
        </div>
      </header>
      <div class="career-panel-body">
        <div class="career-story-tags">
          <span v-for="tag in activeStory.tags" :key="tag">{{ tag }}</span>
          <span>已用于 {{ activeStory.useCount }} 次岗位准备</span>
        </div>
        <dl class="career-star-list">
          <div><dt>Situation</dt><dd>{{ activeStory.situation }}</dd></div>
          <div><dt>Task</dt><dd>{{ activeStory.task }}</dd></div>
          <div><dt>Action</dt><dd>{{ activeStory.action }}</dd></div>
          <div><dt>Result</dt><dd>{{ activeStory.result }}</dd></div>
          <div><dt>Reflection</dt><dd>{{ activeStory.reflection }}</dd></div>
        </dl>
        <button class="career-button soft career-full-button" type="button" @click="$emit('reuse', activeStory)">
          <Link2 :size="15" />
          复用到当前岗位
        </button>
        <button class="career-button career-full-button" type="button" @click="$emit('edit-story', activeStory)">
          <Pencil :size="15" />
          编辑故事
        </button>
      </div>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Link2, MessagesSquare, Pencil, Plus } from 'lucide-vue-next';
import type { CareerStory } from './career-types';

const props = defineProps<{ stories: readonly CareerStory[] }>();
defineEmits<{ reuse: [story: CareerStory]; 'add-story': []; 'edit-story': [story: CareerStory] }>();
const activeIndex = ref(0);
const activeStory = computed(() => props.stories[activeIndex.value] || props.stories[0]);
</script>
