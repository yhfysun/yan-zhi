<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Cloud,
  Library,
  ListTree,
  PanelRight,
  Plus,
  Save,
  Send,
  Sparkles,
  X,
} from 'lucide-vue-next';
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

function closeSheets(): void {
  directoryOpen.value = false;
  assistantOpen.value = false;
}

onMounted(() => {
  document.body.classList.add('novel-writing-active');
});

onBeforeUnmount(() => {
  document.body.classList.remove('novel-writing-active');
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
      <aside class="novel-directory" :class="{ 'is-mobile-open': directoryOpen }">
        <header class="novel-pane-head">
          <div>
            <span class="novel-eyebrow">CHAPTERS</span>
            <h2>目录</h2>
          </div>
          <div class="novel-pane-actions">
            <button type="button" class="novel-icon-button novel-mobile-close" aria-label="关闭目录" @click="directoryOpen = false">
              <X :size="15" />
            </button>
            <button type="button" class="novel-icon-button" aria-label="新增章节" @click="addChapter">
              <Plus :size="16" />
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
            <span class="novel-chapter-actions">
              <button
                type="button"
                aria-label="上移章节"
                :disabled="index === 0"
                @click.stop="emit('move-chapter', { chapterId: chapter.id, direction: 'up' })"
              >↑</button>
              <button
                type="button"
                aria-label="下移章节"
                :disabled="index === project.chapters.length - 1"
                @click.stop="emit('move-chapter', { chapterId: chapter.id, direction: 'down' })"
              >↓</button>
              <button
                type="button"
                aria-label="删除章节"
                :disabled="project.chapters.length <= 1"
                @click.stop="emit('delete-chapter', chapter.id)"
              >×</button>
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
          <span>{{ saving ? '正在自动保存…' : '修改后自动保存' }}</span>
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

      <aside class="novel-assistant" :class="{ 'is-mobile-open': assistantOpen }">
        <header class="novel-pane-head">
          <div>
            <span class="novel-eyebrow">AUTHOR DESK</span>
            <h2>创作助手</h2>
          </div>
          <button type="button" class="novel-icon-button novel-mobile-close" aria-label="关闭创作助手" @click="assistantOpen = false">
            <X :size="15" />
          </button>
        </header>

        <section class="novel-assistant-card">
          <h3>故事方向</h3>
          <p>{{ project.brief.logline || '尚未填写故事简介。可以稍后在故事圣经中补全。' }}</p>
          <dl>
            <div><dt>类型</dt><dd>{{ project.brief.genre }}</dd></div>
            <div><dt>目标</dt><dd>{{ project.brief.targetChapters }} 章</dd></div>
            <div><dt>每章</dt><dd>{{ project.brief.targetChapterWords }} 字</dd></div>
          </dl>
        </section>

        <section class="novel-assistant-card">
          <h3>当前章节</h3>
          <div class="novel-check-row">
            <CheckCircle2 :size="15" />
            <span>章节已建立</span>
          </div>
          <div class="novel-check-row is-muted">
            <Sparkles :size="15" />
            <span>长期记忆与审稿将在下一阶段接入</span>
          </div>
        </section>

        <section class="novel-assistant-card">
          <h3>本章审稿</h3>
          <dl>
            <div><dt>章节状态</dt><dd>{{ statusLabel(selectedChapter.status) }}</dd></div>
            <div><dt>本章字数</dt><dd>{{ wordCount.toLocaleString() }} 字</dd></div>
            <div><dt>来源引用</dt><dd>{{ selectedChapter.libraryChapterRef ? '已保留' : '无' }}</dd></div>
          </dl>
          <p>{{ props.review?.summary || '尚未留下审稿记录。可手动添加问题，AI 审稿结果也会写在这里。' }}</p>
          <button type="button" class="novel-button" @click="reviewOpen = true">查看审稿</button>
        </section>

        <section class="novel-assistant-card">
          <h3>故事记忆</h3>
          <dl>
            <div><dt>事实</dt><dd>{{ project.memory?.facts.length || 0 }} 条</dd></div>
            <div><dt>伏笔</dt><dd>{{ project.memory?.hooks.length || 0 }} 条</dd></div>
            <div><dt>人物</dt><dd>{{ project.bible.characters.length }} 位</dd></div>
          </dl>
          <button type="button" class="novel-button" @click="memoryOpen = true">编辑故事圣经</button>
        </section>

        <section class="novel-assistant-card">
          <h3>版本</h3>
          <div v-if="project.publication" class="novel-publication-state">
            <Send :size="15" />
            <span>
              <strong>已发布第 {{ project.publication.revision }} 版</strong>
              <small>项目修订 {{ project.publication.sourceRevision }} · 不可变快照</small>
            </span>
          </div>
          <p v-else>正文改动按项目修订保存，发布后生成不可变版本。</p>
          <button type="button" class="novel-button" @click="historyOpen = true">版本历史</button>
        </section>

        <section class="novel-assistant-card">
          <h3>图书馆发布</h3>
          <div v-if="project.publication" class="novel-publication-state">
            <Send :size="15" />
            <span>
              <strong>已发布第 {{ project.publication.revision }} 版</strong>
              <small>{{ project.publication.visibility === 'public' ? '公开目录' : project.publication.visibility === 'unlisted' ? '仅链接可见' : '仅自己可见' }}</small>
            </span>
          </div>
          <p v-else>完稿后可发布为不可变修订，并选择私有、仅链接或公开可见。</p>
          <button type="button" class="novel-button" @click="publicationOpen = true">发布管理</button>
        </section>

        <section class="novel-assistant-card">
          <h3>图书馆来源</h3>
          <div v-if="project.sources.length" class="novel-source-list">
            <div v-for="source in project.sources" :key="source.id">
              <Library :size="15" />
              <span><strong>{{ source.title }}</strong><small>{{ source.sourceName }}</small></span>
            </div>
          </div>
          <p v-else>当前为原创项目。可从图书馆引入公版、自有或已授权来源。</p>
        </section>
      </aside>
    </div>

    <div v-if="directoryOpen || assistantOpen" class="novel-sheet-scrim" @click="closeSheets"></div>

    <nav class="novel-mobile-dock" aria-label="移动写作快捷操作">
      <button type="button" @click="directoryOpen = true">
        <ListTree :size="18" />
        <span>目录</span>
      </button>
      <button type="button" @click="assistantOpen = true">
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
