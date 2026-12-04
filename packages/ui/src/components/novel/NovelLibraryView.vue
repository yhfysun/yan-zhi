<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import {
  BookOpen,
  ChevronRight,
  FilePlus2,
  Globe2,
  Library,
  PenLine,
  Plus,
  Search,
  X,
} from 'lucide-vue-next';
import type {
  NewStoryProjectInput,
  StoryExampleDefinition,
  StoryFoundationBook,
  StoryLibraryBookSummary,
  StoryProject,
  StoryProjectKind,
} from '@yan-zhi/shared';

const props = withDefaults(defineProps<{
  projects: StoryProject[];
  examples: readonly StoryExampleDefinition[];
  loading: boolean;
  error: string;
  publicBooks?: StoryLibraryBookSummary[];
  loadingPublic?: boolean;
  foundations?: StoryFoundationBook[];
  loadingFoundation?: boolean;
}>(), {
  publicBooks: () => [],
  loadingPublic: false,
  foundations: () => [],
  loadingFoundation: false,
});

const emit = defineEmits<{
  (event: 'create', input: NewStoryProjectInput): void;
  (event: 'import'): void;
  (event: 'open', projectId: string): void;
  (event: 'open-public', publicationId: string): void;
  (event: 'read-foundation', libraryBookId: string): void;
  (event: 'adapt-foundation', libraryBookId: string): void;
  (event: 'delete', projectId: string): void;
  (event: 'use-example', exampleId: string): void;
}>();

const query = ref('');
const publicQuery = ref('');
const foundationQuery = ref('');
const foundationCategory = ref('all');
const deleteTarget = ref<StoryProject | null>(null);
const createOpen = ref(false);
const form = reactive({
  title: '',
  kind: 'long-novel' as StoryProjectKind,
  genre: '悬疑',
  logline: '',
});

const filteredProjects = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  if (!keyword) return props.projects;
  return props.projects.filter((project) => [
    project.title,
    project.brief.genre,
    project.brief.logline,
  ].join(' ').toLocaleLowerCase().includes(keyword));
});

const filteredPublicBooks = computed(() => {
  const keyword = publicQuery.value.trim().toLocaleLowerCase();
  if (!keyword) return props.publicBooks;
  return props.publicBooks.filter((book) => [book.title, book.author, book.synopsis, ...book.tags]
    .join(' ').toLocaleLowerCase().includes(keyword));
});

const foundationFilters = computed(() => {
  const byCategory = new Map<string, number>();
  for (const book of props.foundations) {
    byCategory.set(book.category, (byCategory.get(book.category) || 0) + 1);
  }
  return [
    { key: 'all', label: '全部', count: props.foundations.length },
    ...[...byCategory.entries()]
      .sort((left, right) => right[1] - left[1])
      .map(([key, count]) => ({ key, label: categoryLabel(key), count })),
  ];
});

function categoryLabel(category: string): string {
  const known: Record<string, string> = {
    classics: '经典名著',
    zhiguai: '志怪小说',
    'web-novel': '网络小说',
    science: '科学知识',
    'common-sense': '生活常识',
    'world-records': '世界之最',
    trivia: '冷知识',
    course: '课程原典',
  };
  return known[category] || category;
}

const filteredFoundations = computed(() => {
  const keyword = foundationQuery.value.trim().toLocaleLowerCase();
  return props.foundations.filter((book) => {
    if (foundationCategory.value !== 'all' && book.category !== foundationCategory.value) return false;
    if (!keyword) return true;
    return [book.title, book.author, book.category, book.description]
      .join(' ').toLocaleLowerCase().includes(keyword);
  });
});

defineExpose({ openCreate });

function openCreate(): void {
  form.title = '';
  form.kind = 'long-novel';
  form.genre = '悬疑';
  form.logline = '';
  createOpen.value = true;
}

function submitCreate(): void {
  const title = form.title.trim();
  if (!title) return;
  emit('create', {
    title,
    kind: form.kind,
    genre: form.genre.trim() || '剧情',
    logline: form.logline.trim(),
  });
  createOpen.value = false;
}

function statusLabel(status: StoryProject['status']): string {
  if (status === 'writing') return '连载中';
  if (status === 'paused') return '暂停';
  if (status === 'completed') return '已完成';
  return '草稿';
}

function kindLabel(kind: StoryProjectKind): string {
  if (kind === 'short-story') return '短篇';
  if (kind === 'imported-novel') return '导入';
  if (kind === 'library-adaptation') return '图书改编';
  return '长篇';
}

function wordCount(project: StoryProject): number {
  return project.chapters.reduce((total, chapter) => total + chapter.wordCount, 0);
}

function updatedLabel(timestamp: number): string {
  const diff = Math.max(0, Date.now() - timestamp);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}
function onFoundationWheel(event: WheelEvent): void {
  const element = event.currentTarget as HTMLElement | null;
  if (!element || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  if (element.scrollWidth <= element.clientWidth) return;
  event.preventDefault();
  element.scrollLeft += event.deltaY;
}
</script>

<template>
  <main class="novel-library">
    <header class="novel-library-head">
      <div class="novel-library-actions">
        <label class="novel-search">
          <Search :size="15" />
          <input v-model="query" type="search" placeholder="搜索作品、类型或简介">
        </label>
        <button type="button" class="novel-button" @click="emit('import')">
          <Library :size="15" />
          从图书馆改编
        </button>
        <button type="button" class="novel-button novel-button-primary" @click="openCreate">
          <Plus :size="15" />
          新建小说
        </button>
      </div>
    </header>

    <section class="novel-summary" aria-label="小说作品概览">
      <div><span>全部作品</span><strong>{{ projects.length }}</strong><small>部</small></div>
      <div><span>累计章节</span><strong>{{ projects.reduce((sum, item) => sum + item.chapters.length, 0) }}</strong><small>章</small></div>
      <div><span>累计字数</span><strong>{{ Math.round(projects.reduce((sum, item) => sum + wordCount(item), 0) / 100) / 10 }}</strong><small>万</small></div>
      <div><span>图书馆来源</span><strong>{{ projects.reduce((sum, item) => sum + item.sources.length, 0) }}</strong><small>条</small></div>
    </section>

    <div v-if="error" class="novel-inline-error" role="alert">{{ error }}</div>

    <section class="novel-public" aria-labelledby="novel-foundation-title">
      <div class="novel-section-heading">
        <div>
          <h2 id="novel-foundation-title">平台底本</h2>
        </div>
        <label class="novel-search novel-public-search">
          <Search :size="15" />
          <input v-model="foundationQuery" type="search" placeholder="搜索书名、作者或题材">
        </label>
      </div>
      <div class="novel-foundation-filters" role="tablist" aria-label="底本筛选">
        <button
          v-for="filter in foundationFilters"
          :key="filter.key"
          type="button"
          role="tab"
          :aria-selected="foundationCategory === filter.key"
          :class="{ 'is-active': foundationCategory === filter.key }"
          @click="foundationCategory = filter.key"
        >{{ filter.label }} <span>{{ filter.count }}</span></button>
      </div>
      <div v-if="loadingFoundation" class="novel-public-grid novel-loading" aria-busy="true">
        <span v-for="index in 3" :key="index"></span>
      </div>
      <div v-else-if="filteredFoundations.length" class="novel-foundation-grid" @wheel="onFoundationWheel">
        <article
          v-for="book in filteredFoundations"
          :key="book.libraryBookId"
          class="novel-foundation-card"
          :class="`is-cat-${book.category}`"
        >
          <span class="novel-foundation-mark" aria-hidden="true">{{ book.title.slice(0, 1) }}</span>
          <div class="novel-foundation-copy">
            <strong>
              {{ book.title }}
              <em v-if="book.fetchable" class="novel-foundation-badge">在线</em>
            </strong>
            <small>{{ book.author }}</small>
          </div>
          <button type="button" class="novel-mini-button" :aria-label="`阅读 ${book.title}`" @click="emit('read-foundation', book.libraryBookId)">
            <BookOpen :size="14" />
          </button>
          <button
            type="button"
            class="novel-mini-button is-primary"
            :aria-label="`改编 ${book.title}`"
            :disabled="!book.canAdapt"
            @click="emit('adapt-foundation', book.libraryBookId)"
          >
            <PenLine :size="14" />
          </button>
        </article>
      </div>
      <div v-else class="novel-public-empty">
        <BookOpen :size="26" />
        <strong>{{ foundationQuery ? '没有匹配的底本' : '底本目录暂时不可用' }}</strong>
      </div>
    </section>

    <section class="novel-public" aria-labelledby="novel-public-title">
      <div class="novel-section-heading">
        <div>
          <h2 id="novel-public-title">作者作品</h2>
        </div>
        <label class="novel-search novel-public-search">
          <Search :size="15" />
          <input v-model="publicQuery" type="search" placeholder="搜索公共作品、作者或标签">
        </label>
      </div>
      <div v-if="loadingPublic" class="novel-public-grid novel-loading" aria-busy="true">
        <span v-for="index in 3" :key="index"></span>
      </div>
      <div v-else-if="filteredPublicBooks.length" class="novel-public-grid">
        <button
          v-for="book in filteredPublicBooks"
          :key="book.publicationId"
          type="button"
          class="novel-public-card"
          @click="emit('open-public', book.publicationId)"
        >
          <span class="novel-public-icon"><Globe2 :size="18" /></span>
          <span class="novel-public-copy">
            <strong>{{ book.title }}</strong>
            <small>{{ book.author }} · 第 {{ book.revision }} 版 · {{ book.chapterCount }} 章</small>
            <span>{{ book.synopsis }}</span>
            <em v-if="book.tags.length">{{ book.tags.join(' · ') }}</em>
          </span>
          <span class="novel-public-action">阅读</span>
        </button>
      </div>
      <div v-else class="novel-public-empty">
        <Globe2 :size="26" />
        <strong>{{ publicQuery ? '没有匹配的公开作品' : '还没有作者公开作品' }}</strong>
      </div>
    </section>

    <section class="novel-recent" aria-labelledby="novel-recent-title">
      <div class="novel-section-heading">
        <div>
          <h2 id="novel-recent-title">我的作品</h2>
        </div>
        <span v-if="query">{{ filteredProjects.length }} 个结果</span>
      </div>

      <div v-if="loading" class="novel-loading" aria-busy="true">
        <span v-for="index in 3" :key="index"></span>
      </div>
      <div v-else-if="filteredProjects.length" class="novel-project-grid">
        <button
          v-for="project in filteredProjects"
          :key="project.id"
          type="button"
          class="novel-project-card"
          @click="emit('open', project.id)"
        >
          <span class="novel-project-cover" :class="`is-${project.kind}`">
            <small>{{ kindLabel(project.kind) }}</small>
            <strong>{{ project.title }}</strong>
            <i aria-hidden="true"></i>
          </span>
          <span class="novel-project-card-copy">
            <span class="novel-project-card-meta">
              <em :class="`is-${project.status}`">{{ statusLabel(project.status) }}</em>
              <small>{{ updatedLabel(project.updatedAt) }}</small>
            </span>
            <strong>{{ project.title }}</strong>
            <span>{{ project.brief.logline || '尚未填写故事简介。' }}</span>
            <span class="novel-project-card-stats">
              <small>{{ project.chapters.length }} 章</small>
              <small>{{ wordCount(project).toLocaleString() }} 字</small>
            </span>
          </span>
          <span class="novel-project-actions">
            <button
              type="button"
              class="novel-icon-button"
              aria-label="删除作品"
              @click.stop="deleteTarget = project"
            >
              ×
            </button>
            <ChevronRight :size="16" class="novel-project-arrow" />
          </span>
        </button>

        <button type="button" class="novel-project-card novel-project-card-new" @click="openCreate">
          <FilePlus2 :size="24" />
          <strong>开始一个新故事</strong>
          <span>创建长篇小说或短篇故事</span>
        </button>
      </div>
      <div v-else class="novel-empty">
        <BookOpen :size="32" />
        <h3>{{ query ? '没有匹配的作品' : '还没有小说项目' }}</h3>
        <div v-if="!query" class="novel-empty-actions">
          <button type="button" class="novel-button novel-button-primary" @click="openCreate">
            创建第一部小说
          </button>
          <button type="button" class="novel-button" @click="emit('import')">
            从图书馆改编
          </button>
        </div>
      </div>
    </section>

    <section v-if="examples.length" class="novel-examples" aria-labelledby="novel-examples-title">
      <div class="novel-section-heading">
        <div>
          <h2 id="novel-examples-title">默认案例</h2>
        </div>
      </div>
      <div class="novel-example-grid">
        <button
          v-for="example in examples"
          :key="example.id"
          type="button"
          class="novel-example-card"
          @click="emit('use-example', example.id)"
        >
          <span>{{ example.genre }}</span>
          <strong>{{ example.title }}</strong>
          <p>{{ example.description }}</p>
          <footer>
            <small>{{ kindLabel(example.kind) }} · {{ example.chapters.length }} 章起稿</small>
            <em>使用示例</em>
          </footer>
        </button>
      </div>
    </section>

    <footer class="novel-library-foot">
      <Library :size="14" />
      <span>作品保存到服务端，可从图书馆取材，完稿后发布为不可变修订。</span>
    </footer>

    <Teleport to="body">
      <div v-if="createOpen" class="novel-dialog-mask" @click.self="createOpen = false">
        <section class="novel-dialog" role="dialog" aria-modal="true" aria-labelledby="novel-create-title">
          <header class="novel-dialog-head">
            <div>
              <span class="novel-eyebrow">NEW STORY</span>
              <h2 id="novel-create-title">建立小说项目</h2>
            </div>
            <button type="button" class="novel-icon-button" aria-label="关闭" @click="createOpen = false">
              <X :size="16" />
            </button>
          </header>
          <div class="novel-dialog-body">
            <label class="novel-field">
              <span>作品名称</span>
              <input v-model="form.title" autofocus placeholder="例如：雾隐镇的第七码头" @keydown.enter="submitCreate">
            </label>
            <div class="novel-form-grid">
              <label class="novel-field">
                <span>作品类型</span>
                <select v-model="form.kind">
                  <option value="long-novel">长篇连载</option>
                  <option value="short-story">独立短篇</option>
                </select>
              </label>
              <label class="novel-field">
                <span>题材</span>
                <input v-model="form.genre" placeholder="悬疑、都市、科幻…">
              </label>
            </div>
            <label class="novel-field">
              <span>一句话故事</span>
              <textarea v-model="form.logline" rows="3" placeholder="用一句话说清主角、冲突和钩子"></textarea>
            </label>
          </div>
          <footer class="novel-dialog-foot">
            <button type="button" class="novel-button" @click="createOpen = false">取消</button>
            <button type="button" class="novel-button novel-button-primary" :disabled="!form.title.trim()" @click="submitCreate">
              创建并开始写作
            </button>
          </footer>
        </section>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="deleteTarget" class="novel-dialog-mask" @click.self="deleteTarget = null">
        <section class="novel-dialog" role="alertdialog" aria-modal="true" aria-labelledby="novel-delete-title">
          <header class="novel-dialog-head">
            <h2 id="novel-delete-title">删除小说项目</h2>
            <button type="button" class="novel-icon-button" aria-label="关闭" @click="deleteTarget = null">×</button>
          </header>
          <div class="novel-dialog-body">
            <p>「{{ deleteTarget.title }}」的全部章节、记忆和发布快照都会被删除，无法恢复。</p>
          </div>
          <footer class="novel-dialog-foot">
            <button type="button" class="novel-button" @click="deleteTarget = null">取消</button>
            <button
              type="button"
              class="novel-button novel-button-primary"
              @click="emit('delete', deleteTarget.id); deleteTarget = null"
            >确认删除</button>
          </footer>
        </section>
      </div>
    </Teleport>
  </main>
</template>
