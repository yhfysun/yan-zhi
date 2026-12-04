<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowLeft,
  BookOpen,
  Cloud,
  ArrowDown,
  ArrowUp,
  Library,
  ListTree,
  PanelRight,
  Plus,
  Save,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-vue-next';
// 目录折叠图标与全站侧栏同一套（Element Plus 的 Fold / Expand），不另画一套箭头。
import { Fold } from '@element-plus/icons-vue';
import { useSidebarState } from '../../composables/useSidebarState';
import NovelAssistantPanel from './NovelAssistantPanel.vue';
import {
  countStoryTextLength,
  type StoryChapter,
  type StoryChapterMeta,
  type StoryChapterVersion,
  type StoryLibraryBookSnapshot,
  type StoryProject,
  type StoryReview,
} from '@yan-zhi/shared';
import NovelGenerateSheet from './NovelGenerateSheet.vue';
import NovelHistorySheet from './NovelHistorySheet.vue';
import NovelMemorySheet from './NovelMemorySheet.vue';
import NovelPublicationSheet from './NovelPublicationSheet.vue';
import NovelReviewSheet from './NovelReviewSheet.vue';

const props = defineProps<{
  project: StoryProject;
  chapter: StoryChapter;
  title: string;
  content: string;
  saving: boolean;
  saveMessage: string;
  error: string;
  versions: StoryChapterVersion[];
  review: StoryReview | null;
  publications: StoryLibraryBookSnapshot[];
}>();

const emit = defineEmits<{
  (event: 'back'): void;
  (event: 'save-project', patch: Partial<StoryProject>): void;
  (event: 'save-review', review: StoryReview): void;
  (event: 'restore-version', version: number): void;
  (event: 'move-chapter', payload: { chapterId: string; direction: 'up' | 'down' }): void;
  (event: 'delete-chapter', chapterId: string): void;
  (event: 'unpublish', publicationId: string): void;
  (event: 'retry-publication', publicationId: string): void;
  (event: 'generated', result: {
    project: StoryProject;
    chapter: StoryChapter;
    review: StoryReview;
  }): void;
  (event: 'save'): void;
  (event: 'publish'): void;
  (event: 'select-chapter', chapterId: string): void;
  (event: 'add-chapter'): void;
  (event: 'update:title', value: string): void;
  (event: 'update:content', value: string): void;
}>();

const directoryOpen = ref(false);
const assistantOpen = ref(false);
const memoryOpen = ref(false);
const reviewOpen = ref(false);
const historyOpen = ref(false);
const generateOpen = ref(false);
const publicationOpen = ref(false);

const wordCount = computed(() => countStoryTextLength(props.content));
const totalWords = computed(() => props.project.chapters.reduce((total, chapter) => total + chapter.wordCount, 0));
const selectedChapter = computed<StoryChapterMeta>(() => (
  props.project.chapters.find((chapter) => chapter.id === props.chapter.id) || props.chapter
));

function statusLabel(status: StoryChapterMeta['status']): string {
  if (status === 'planned') return '计划中';
  if (status === 'review') return '待审';
  if (status === 'approved') return '已通过';
  if (status === 'needs-revision') return '需修订';
  if (status === 'settled') return '已结算';
  return '草稿';
}

function selectChapter(id: string): void {
  directoryOpen.value = false;
  emit('select-chapter', id);
}

function addChapter(): void {
  directoryOpen.value = false;
  emit('add-chapter');
}

// 目录折叠：与全站左侧栏共用同一份折叠状态与折叠图标（Fold / Expand 换向）。
const { collapsed: directoryCollapsed, toggle: toggleDirectory } = useSidebarState();

// 右栏写稿台：宽度可拖拽（双栏分界线），可整栏收起，宽度持久化到本地。
const ASSISTANT_WIDTH_KEY = 'yz:novel:assistant-width';
const ASSISTANT_MIN = 260;
const ASSISTANT_MAX = 720;
const assistantCollapsed = ref(false);
const assistantWidth = ref(readAssistantWidth());

function readAssistantWidth(): number {
  try {
    const raw = Number(localStorage.getItem(ASSISTANT_WIDTH_KEY));
    if (Number.isFinite(raw) && raw >= ASSISTANT_MIN) return Math.min(raw, ASSISTANT_MAX);
  } catch {
    // 隐私模式 / 配额：用默认宽度
  }
  return 380;
}

let resizeStartX = 0;
let resizeStartWidth = 0;

function onResizeMove(event: PointerEvent): void {
  const next = resizeStartWidth - (event.clientX - resizeStartX);
  assistantWidth.value = Math.max(ASSISTANT_MIN, Math.min(ASSISTANT_MAX, next));
}

function stopResize(): void {
  window.removeEventListener('pointermove', onResizeMove);
  window.removeEventListener('pointerup', stopResize);
  try {
    localStorage.setItem(ASSISTANT_WIDTH_KEY, String(Math.round(assistantWidth.value)));
  } catch {
    // 写入失败不影响本次会话
  }
}

function startResize(event: PointerEvent): void {
  event.preventDefault();
  resizeStartX = event.clientX;
  resizeStartWidth = assistantWidth.value;
  window.addEventListener('pointermove', onResizeMove);
  window.addEventListener('pointerup', stopResize);
}

function closeSheets(): void {
  directoryOpen.value = false;
  assistantOpen.value = false;
}

onMounted(() => {
  document.body.classList.add('novel-writing-active');
});

onBeforeUnmount(() => {
  document.body.classList.remove('novel-writing-active');
  stopResize();
});
</script>

<template>
  <section class="novel-workspace">
    <header class="novel-workspace-head">
      <button type="button" class="novel-icon-button" aria-label="返回作品库" @click="emit('back')">
        <ArrowLeft :size="17" />
      </button>
      <div class="novel-workspace-title">
        <span>{{ project.brief.genre }} · {{ project.kind === 'short-story' ? '短篇' : '长篇' }}</span>
        <h1>{{ project.title }}</h1>
      </div>
      <div class="novel-workspace-status">
        <span :class="{ 'is-error': !!error }">
          <Cloud v-if="!saving" :size="13" />
          <Sparkles v-else :size="13" class="is-spinning" />
          {{ error || saveMessage || '已保存' }}
        </span>
        <button type="button" class="novel-button" @click="emit('publish')">
          <Send :size="14" />
          {{ project.publication ? '重新发布' : '发布' }}
        </button>
        <button type="button" class="novel-button" :disabled="saving" @click="emit('save')">
          <Save :size="14" />
          保存
        </button>
      </div>
    </header>

    <nav class="novel-workspace-tabs" aria-label="写作阶段">
      <button type="button" class="is-active">
        <BookOpen :size="14" />
        章节写作
      </button>
      <span>{{ project.chapters.length }} 章 · {{ totalWords.toLocaleString() }} 字</span>
    </nav>

    <div v-if="error" class="novel-inline-error" role="alert">{{ error }}</div>

    <div class="novel-workspace-body">
      <aside class="novel-directory" :class="{ 'is-mobile-open': directoryOpen, 'is-collapsed': directoryCollapsed }">
        <header class="novel-pane-head">
          <div v-show="!directoryCollapsed">
            <h2>目录</h2>
          </div>
          <div class="novel-pane-actions">
            <button type="button" class="novel-icon-button novel-mobile-close" aria-label="关闭目录" @click="directoryOpen = false">
              <X :size="15" />
            </button>
            <button
              v-show="!directoryCollapsed"
              type="button"
              class="novel-icon-button"
              aria-label="新增章节"
              @click="addChapter"
            >
              <Plus :size="16" />
            </button>
            <button
              type="button"
              class="novel-icon-button novel-directory-toggle"
              :aria-label="directoryCollapsed ? '展开目录' : '收起目录'"
              :title="directoryCollapsed ? '展开目录' : '收起目录'"
              @click="toggleDirectory()"
            >
              <el-icon :size="15" class="novel-directory-toggle-icon" :class="{ 'is-collapsed': directoryCollapsed }"><Fold /></el-icon>
            </button>
          </div>
        </header>
        <div class="novel-chapter-list">
          <div
            v-for="(chapter, index) in project.chapters"
            :key="chapter.id"
            class="novel-chapter-item"
            :class="{ 'is-active': chapter.id === selectedChapter.id }"
            role="button"
            tabindex="0"
            @click="selectChapter(chapter.id)"
            @keydown.enter="selectChapter(chapter.id)"
          >
            <span>{{ String(chapter.no).padStart(2, '0') }}</span>
            <strong>{{ chapter.title }}</strong>
            <small>{{ chapter.wordCount.toLocaleString() }} 字</small>
            <span class="novel-chapter-actions" @click.stop>
              <button
                type="button"
                class="novel-chapter-action"
                title="上移"
                aria-label="上移章节"
                :disabled="index === 0"
                @click.stop="emit('move-chapter', { chapterId: chapter.id, direction: 'up' })"
              ><ArrowUp :size="13" /></button>
              <button
                type="button"
                class="novel-chapter-action"
                title="下移"
                aria-label="下移章节"
                :disabled="index === project.chapters.length - 1"
                @click.stop="emit('move-chapter', { chapterId: chapter.id, direction: 'down' })"
              ><ArrowDown :size="13" /></button>
              <button
                type="button"
                class="novel-chapter-action is-danger"
                title="删除本章"
                aria-label="删除章节"
                :disabled="project.chapters.length <= 1"
                @click.stop="emit('delete-chapter', chapter.id)"
              ><Trash2 :size="13" /></button>
            </span>
          </div>
        </div>
      </aside>

      <main class="novel-editor">
        <div class="novel-editor-titlebar">
          <span>第 {{ selectedChapter.no }} 章</span>
          <input
            :value="title"
            aria-label="章节标题"
            @input="emit('update:title', ($event.target as HTMLInputElement).value)"
          >
          <em>{{ statusLabel(selectedChapter.status) }}</em>
        </div>
        <div class="novel-editor-meta">
          <span>本章 {{ wordCount.toLocaleString() }} 字</span>
        </div>
        <textarea
          class="novel-prose-input"
          :value="content"
          spellcheck="false"
          aria-label="章节正文"
          placeholder="从一个清晰的画面、动作或对白开始。"
          @input="emit('update:content', ($event.target as HTMLTextAreaElement).value)"
        ></textarea>
      </main>

      <!-- 右栏：宽度可拖拽的会话助手，实时回显模型对正文的改动。 -->
      <div
        v-if="!assistantCollapsed"
        class="novel-assistant-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整助手宽度"
        @pointerdown="startResize"
      ></div>
      <aside
        v-show="!assistantCollapsed"
        class="novel-chat-pane"
        :class="{ 'is-mobile-open': assistantOpen }"
        :style="{ width: `${assistantWidth}px` }"
      >
        <!-- 外层已有栏头，面板自身不再重复标题：去掉面板头与切换钮，只留上下文 + 会话。 -->
        <NovelAssistantPanel
          :project="project"
          :chapter="selectedChapter"
          :book="null"
          lead="human"
          compact
          @handoff="assistantCollapsed = false"
          @takeover="assistantCollapsed = false"
        />
        <div class="novel-chat-pane-actions">
          <button type="button" class="novel-icon-button novel-mobile-close" aria-label="关闭作者助手" @click="assistantOpen = false">
            <X :size="15" />
          </button>
          <button
            type="button"
            class="novel-icon-button"
            aria-label="收起作者助手"
            title="收起作者助手"
            @click="assistantCollapsed = true"
          >
            <PanelRight :size="15" />
          </button>
        </div>
      </aside>
      <button
        v-if="assistantCollapsed"
        type="button"
        class="novel-assistant-reopen"
        aria-label="展开作者助手"
        title="展开作者助手"
        @click="assistantCollapsed = false"
      >
        <PanelRight :size="15" style="transform: scaleX(-1)" />
      </button>
    </div>

    <div v-if="directoryOpen || assistantOpen" class="novel-sheet-scrim" @click="closeSheets"></div>

    <nav class="novel-mobile-dock" aria-label="移动写作快捷操作">
      <button type="button" @click="directoryOpen = true">
        <ListTree :size="18" />
        <span>目录</span>
      </button>
      <button type="button" @click="assistantOpen = true; assistantCollapsed = false">
        <PanelRight :size="18" />
        <span>助手</span>
      </button>
      <button type="button" @click="emit('save')">
        <Save :size="18" />
        <span>保存</span>
      </button>
      <button type="button" class="is-primary" @click="generateOpen = true">
        <Sparkles :size="18" />
        <span>生成</span>
      </button>
    </nav>

    <NovelGenerateSheet
      :open="generateOpen"
      :project-id="project.id"
      :chapter-id="chapter.id"
      @close="generateOpen = false"
      @done="(result) => { generateOpen = false; emit('generated', result); }"
    />
    <NovelMemorySheet
      :open="memoryOpen"
      :project="project"
      @close="memoryOpen = false"
      @save="(patch) => { memoryOpen = false; emit('save-project', patch); }"
    />
    <NovelPublicationSheet
      :open="publicationOpen"
      :publications="props.publications"
      @close="publicationOpen = false"
      @unpublish="(id) => emit('unpublish', id)"
      @retry="(id) => emit('retry-publication', id)"
    />
    <NovelReviewSheet
      :open="reviewOpen"
      :review="props.review"
      @close="reviewOpen = false"
      @save="(review) => { reviewOpen = false; emit('save-review', review); }"
    />
    <NovelHistorySheet
      :open="historyOpen"
      :versions="props.versions"
      :current-content="content"
      @close="historyOpen = false"
      @restore="(version) => { historyOpen = false; emit('restore-version', version); }"
    />
  </section>
</template>
