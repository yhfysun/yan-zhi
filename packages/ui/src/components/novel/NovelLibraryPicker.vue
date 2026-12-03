<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import {
  BookOpen,
  ChevronLeft,
  FileText,
  Library,
  LoaderCircle,
  Search,
  ShieldCheck,
  X,
} from 'lucide-vue-next';
import {
  fingerprintStoryImportChapters,
  getLearningV2ReadingCatalog,
  resolveCatalogStoryLibraryCapability,
  type CreateStoryProjectFromLibraryInput,
  type LearningV2ReadingCategoryKey,
} from '@yan-zhi/shared';
import { api } from '../../api/client';
import { BUILTIN_BOOK_LOADERS } from '../../assets/learning-library/book-assets.generated';
import {
  getImportedBook,
  listImportedBooks,
  type ImportedBookMeta,
} from '../learning/v2/library-storage';
import {
  builtinBookToStoryChapters,
  readingEntryToNovelSourceCandidate,
  type NovelSourceCandidate,
} from './novel-library-source';

type PickerCandidate = NovelSourceCandidate & {
  importedBookId?: string;
};

const props = defineProps<{
  open: boolean;
  importing?: boolean;
  error?: string;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'import', input: CreateStoryProjectFromLibraryInput): void;
}>();

const query = ref('');
const activeTab = ref<'catalog' | 'imported'>('catalog');
const selected = ref<PickerCandidate | null>(null);
const projectTitle = ref('');
const importedBooks = ref<ImportedBookMeta[]>([]);
const loadingImported = ref(false);
const localError = ref('');
const searchInput = ref<HTMLInputElement | null>(null);
let importedLoaded = false;

const catalogCandidates = computed<PickerCandidate[]>(() => (
  getLearningV2ReadingCatalog()
    .filter((entry) => entry.category !== 'comics')
    .map((entry) => {
      const capability = resolveCatalogStoryLibraryCapability(entry.id);
      return {
        ...readingEntryToNovelSourceCandidate(entry),
        access: capability.access,
        usageMode: capability.canImport ? 'fulltext-import' : 'reference-only',
        canImport: capability.canImport,
      };
    })
));

const importedCandidates = computed<PickerCandidate[]>(() => importedBooks.value.map((book) => ({
  id: `imported:${book.id}`,
  title: book.title,
  author: book.author,
  description: `${book.chapters} 章 · ${book.characterCount.toLocaleString()} 字 · 仅保存在当前设备`,
  category: 'web-novel' as LearningV2ReadingCategoryKey,
  sourceId: 'local-import',
  sourceName: '本地导入',
  sourceUrl: '',
  license: '用户自有或已获授权的本地书稿；正文仅保存在当前设备',
  access: 'owned',
  usageMode: 'fulltext-import',
  canImport: true,
  importedBookId: book.id,
})));

const candidates = computed(() => activeTab.value === 'catalog'
  ? catalogCandidates.value
  : importedCandidates.value);

const filteredCandidates = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  if (!keyword) return candidates.value;
  return candidates.value.filter((candidate) => [
    candidate.title,
    candidate.author,
    candidate.sourceName,
    candidate.description,
    candidate.license,
  ].join(' ').toLocaleLowerCase().includes(keyword));
});

function accessLabel(candidate: PickerCandidate): string {
  if (candidate.access === 'owned') return '自有书稿';
  if (candidate.access === 'public-domain') return '公版全文';
  if (candidate.access === 'open-license') return '开放许可';
  if (candidate.access === 'authorized') return '已授权';
  return '仅作参考';
}

function close(): void {
  if (props.importing) return;
  emit('close');
}

function choose(candidate: PickerCandidate): void {
  selected.value = candidate;
  projectTitle.value = candidate.title;
  localError.value = '';
}

async function loadImported(): Promise<void> {
  if (importedLoaded) return;
  loadingImported.value = true;
  try {
    importedBooks.value = await listImportedBooks();
    importedLoaded = true;
  } finally {
    loadingImported.value = false;
  }
}

async function confirmImport(): Promise<void> {
  const candidate = selected.value;
  const title = projectTitle.value.trim();
  if (!candidate || !title) return;
  localError.value = '';
  let chapters: CreateStoryProjectFromLibraryInput['chapters'] = [];
  try {
    if (candidate.canImport && candidate.importedBookId) {
      const imported = await getImportedBook(candidate.importedBookId);
      if (!imported || imported.kind !== 'text') throw new Error('本地书稿不存在或不是文本文件');
      chapters = imported.parsedChapters.map((chapter, index) => ({
        libraryChapterId: `${candidate.id}:${index + 1}`,
        title: chapter.title,
        content: chapter.paragraphs.join('\n\n'),
      }));
    } else if (candidate.canImport && candidate.assetKey) {
      const loader = BUILTIN_BOOK_LOADERS[candidate.assetKey];
      if (!loader) throw new Error('这本书还没有可读取的内置全文');
      const asset = (await loader()).default;
      chapters = builtinBookToStoryChapters(asset);
    } else if (candidate.usageMode !== 'reference-only') {
      throw new Error('当前来源没有可导入的正文');
    }
    if (candidate.importedBookId && chapters.length) {
      const registered = await api.post<{ source: { libraryBookId: string } }>(
        '/plugin/novel-studio/library/local-sources',
        {
          libraryBookId: candidate.id,
          title: candidate.title,
          author: candidate.author,
          contentHash: fingerprintStoryImportChapters(chapters),
        },
      );
      if ('error' in registered) throw new Error(registered.error);
    }
    emit('import', {
      title,
      genre: '改编',
      logline: `依据「${candidate.title}」建立的小说改编项目。`,
      source: {
        libraryBookId: candidate.id,
        usageMode: candidate.usageMode,
        title: candidate.title,
        author: candidate.author,
        sourceId: candidate.sourceId,
        sourceName: candidate.sourceName,
        ...(candidate.sourceUrl ? { sourceUrl: candidate.sourceUrl } : {}),
        license: candidate.license,
        access: candidate.access,
        contentVersion: new Date().toISOString().slice(0, 10),
      },
      chapters,
    });
  } catch (error) {
    localError.value = error instanceof Error ? error.message : '来源读取失败';
  }
}

watch(() => props.open, async (open) => {
  if (!open) return;
  selected.value = null;
  query.value = '';
  activeTab.value = 'catalog';
  localError.value = '';
  await loadImported();
  await nextTick();
  searchInput.value?.focus();
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="novel-source-mask"
      @click.self="close"
      @keydown.esc="close"
    >
      <section
        class="novel-source-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="novel-source-title"
      >
        <header class="novel-source-head">
          <div>
            <span class="novel-eyebrow">LIBRARY SOURCE</span>
            <h2 id="novel-source-title">{{ selected ? '确认改编来源' : '从图书馆取材' }}</h2>
          </div>
          <button type="button" class="novel-icon-button" aria-label="关闭" :disabled="importing" @click="close">
            <X :size="16" />
          </button>
        </header>

        <template v-if="!selected">
          <div class="novel-source-tools">
            <label class="novel-source-search">
              <Search :size="15" />
              <input ref="searchInput" v-model="query" type="search" placeholder="搜索书名、作者或来源">
            </label>
            <div class="novel-source-tabs" role="tablist" aria-label="图书馆来源范围">
              <button type="button" :class="{ 'is-active': activeTab === 'catalog' }" @click="activeTab = 'catalog'">
                图书馆书目
              </button>
              <button type="button" :class="{ 'is-active': activeTab === 'imported' }" @click="activeTab = 'imported'">
                我的导入
              </button>
            </div>
          </div>

          <div class="novel-source-list" role="list">
            <div v-if="loadingImported && activeTab === 'imported'" class="novel-source-loading" aria-busy="true">
              <LoaderCircle :size="18" class="is-spinning" />
              正在读取本地书稿…
            </div>
            <button
              v-for="candidate in filteredCandidates"
              v-else
              :key="candidate.id"
              type="button"
              class="novel-source-item"
              role="listitem"
              @click="choose(candidate)"
            >
              <span class="novel-source-item-icon">
                <FileText v-if="candidate.canImport" :size="18" />
                <Library v-else :size="18" />
              </span>
              <span class="novel-source-item-copy">
                <strong>{{ candidate.title }}</strong>
                <small>{{ candidate.author }} · {{ candidate.sourceName }}</small>
                <span>{{ candidate.description }}</span>
              </span>
              <em :class="{ 'is-reference': !candidate.canImport }">{{ accessLabel(candidate) }}</em>
            </button>
            <div v-if="!loadingImported && !filteredCandidates.length" class="novel-source-empty">
              <Library :size="28" />
              <strong>{{ activeTab === 'imported' ? '还没有本地导入书稿' : '没有匹配的图书馆书目' }}</strong>
              <span>{{ activeTab === 'imported' ? '可先在图书馆导入 TXT 或 Markdown 书稿。' : '换个关键词试试。' }}</span>
            </div>
          </div>
        </template>

        <template v-else>
          <button type="button" class="novel-source-back" @click="selected = null">
            <ChevronLeft :size="16" />
            返回来源列表
          </button>

          <div class="novel-source-confirm">
            <div class="novel-source-book">
              <span><BookOpen :size="22" /></span>
              <div>
                <strong>{{ selected.title }}</strong>
                <small>{{ selected.author }}</small>
                <p>{{ selected.description }}</p>
              </div>
            </div>

            <label class="novel-field">
              <span>小说项目名称</span>
              <input v-model="projectTitle" maxlength="240" placeholder="为改编项目取一个名字">
            </label>

            <dl class="novel-source-facts">
              <div><dt>来源</dt><dd>{{ selected.sourceName }}</dd></div>
              <div><dt>使用范围</dt><dd>{{ selected.usageMode === 'reference-only' ? '仅参考，不导入正文' : '导入当前授权正文' }}</dd></div>
              <div><dt>许可</dt><dd>{{ selected.license }}</dd></div>
            </dl>

            <div class="novel-rights-note">
              <ShieldCheck :size="17" />
              <span>
                {{ selected.canImport
                  ? '正文会复制到小说项目并保留来源、版本和章节映射。发布改编作品前仍需再次确认授权。'
                  : '该来源只建立参考链接，不携带账号、付费或 DRM 正文。' }}
              </span>
            </div>
            <div v-if="localError || error" class="novel-inline-error" role="alert">{{ localError || error }}</div>
          </div>

          <footer class="novel-source-foot">
            <button type="button" class="novel-button" :disabled="importing" @click="selected = null">返回</button>
            <button
              type="button"
              class="novel-button novel-button-primary"
              :disabled="!projectTitle.trim() || importing"
              @click="confirmImport"
            >
              <LoaderCircle v-if="importing" :size="15" class="is-spinning" />
              <Library v-else :size="15" />
              {{ importing ? '正在建立项目…' : selected.canImport ? '导入并建立项目' : '建立参考项目' }}
            </button>
          </footer>
        </template>
      </section>
    </div>
  </Teleport>
</template>
