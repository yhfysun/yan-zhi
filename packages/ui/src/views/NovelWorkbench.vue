<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { STORY_EXAMPLE_DEFINITIONS } from '@yan-zhi/shared';
import type {
  CreateStoryProjectFromLibraryInput,
  LearningV2ReaderBook,
  NewStoryProjectInput,
  PublishStoryProjectInput,
  StoryChapter,
  StoryLibraryBookSnapshot,
  StoryLibraryBookSummary,
  StoryProject,
} from '@yan-zhi/shared';
import { api } from '../api/client';
import { setLead } from '../stores/mode';
import LearningBookReader from '../components/learning/v2/LearningBookReader.vue';
import '../components/learning/v2/learning-book-reader.css';
import NovelLibraryView from '../components/novel/NovelLibraryView.vue';
import NovelLibraryPicker from '../components/novel/NovelLibraryPicker.vue';
import NovelProjectView from '../components/novel/NovelProjectView.vue';
import NovelPublishDialog from '../components/novel/NovelPublishDialog.vue';
import '../components/novel/novel.css';

const router = useRouter();
const projects = ref<StoryProject[]>([]);
const publicBooks = ref<StoryLibraryBookSummary[]>([]);
const loadingPublic = ref(true);
const readerBook = ref<LearningV2ReaderBook | null>(null);
const examples = STORY_EXAMPLE_DEFINITIONS;
const activeProject = ref<StoryProject | null>(null);
const activeChapter = ref<StoryChapter | null>(null);
const chapterTitle = ref('');
const chapterContent = ref('');
const loading = ref(true);
const loadingChapter = ref(false);
const saving = ref(false);
const dirty = ref(false);
const saveMessage = ref('已保存');
const error = ref('');
const libraryPickerOpen = ref(false);
const importingFromLibrary = ref(false);
const libraryImportError = ref('');
const publishOpen = ref(false);
const publishing = ref(false);
const publishError = ref('');
let saveTimer: ReturnType<typeof setTimeout> | null = null;

async function loadProjects(): Promise<void> {
  loading.value = true;
  error.value = '';
  const result = await api.get<{ projects: StoryProject[] }>('/plugin/novel-studio/projects');
  if ('error' in result) {
    error.value = result.error;
  } else {
    projects.value = result.data.projects || [];
  }
  loading.value = false;
}

async function loadPublicBooks(): Promise<void> {
  loadingPublic.value = true;
  const result = await api.get<{ books: StoryLibraryBookSummary[] }>(
    '/plugin/novel-studio/library/public',
  );
  publicBooks.value = 'error' in result ? [] : result.data.books || [];
  loadingPublic.value = false;
}

function openPublicBook(publicationId: string): void {
  const book = publicBooks.value.find((item) => item.publicationId === publicationId);
  if (!book) return;
  readerBook.value = {
    id: `publication:${book.publicationId}`,
    title: book.title,
    author: book.author,
    language: 'zh-Hans',
    readingMode: 'publication',
    publicationId: book.publicationId,
    sourceName: '公共图书馆',
    license: '作者通过小说工作室发布；授权声明随发布修订保存',
    annotations: [],
    collectionLabels: ['公共目录', `第 ${book.revision} 版`],
  };
}

function generateWithAi(): void {
  setLead('novel', 'ai');
  void router.push('/chat');
}

async function openProject(projectId: string): Promise<void> {
  const project = projects.value.find((item) => item.id === projectId)
    || await api.get<{ project: StoryProject }>(`/plugin/novel-studio/projects/${encodeURIComponent(projectId)}`)
      .then((result) => ('error' in result ? null : result.data.project));
  if (!project) {
    error.value = '无法打开小说项目';
    return;
  }
  activeProject.value = project;
  await loadChapter(project.selectedChapterId || project.chapters[0]?.id || '');
}

async function loadChapter(chapterId: string): Promise<void> {
  const project = activeProject.value;
  if (!project || !chapterId) return;
  loadingChapter.value = true;
  error.value = '';
  const result = await api.get<{ chapter: StoryChapter }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}/chapters/${encodeURIComponent(chapterId)}`,
  );
  if ('error' in result) {
    error.value = result.error;
    loadingChapter.value = false;
    return;
  }
  activeChapter.value = result.data.chapter;
  chapterTitle.value = result.data.chapter.title;
  chapterContent.value = result.data.chapter.content;
  dirty.value = false;
  saveMessage.value = '已保存';
  activeProject.value = {
    ...project,
    selectedChapterId: result.data.chapter.id,
  };
  loadingChapter.value = false;
  await nextTick();
  dirty.value = false;
}

async function selectChapter(chapterId: string): Promise<void> {
  if (chapterId === activeChapter.value?.id) return;
  if (dirty.value) await saveCurrent();
  if (error.value) return;
  await loadChapter(chapterId);
}

function scheduleSave(): void {
  if (loadingChapter.value || !activeProject.value || !activeChapter.value) return;
  dirty.value = true;
  saveMessage.value = '未保存';
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveCurrent();
  }, 650);
}

async function saveCurrent(): Promise<void> {
  const project = activeProject.value;
  const chapter = activeChapter.value;
  if (!project || !chapter || !dirty.value || saving.value) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  saving.value = true;
  saveMessage.value = '保存中';
  error.value = '';
  const result = await api.put<{ project: StoryProject; chapter: StoryChapter }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}/chapters/${encodeURIComponent(chapter.id)}`,
    {
      title: chapterTitle.value,
      content: chapterContent.value,
      expectedRevision: project.revision,
    },
  );
  saving.value = false;
  if ('error' in result) {
    error.value = result.status === 409 ? '版本冲突：项目已在其他位置更新，请重新打开作品。' : result.error;
    saveMessage.value = '保存失败';
    return;
  }
  activeProject.value = result.data.project;
  activeChapter.value = result.data.chapter;
  chapterTitle.value = result.data.chapter.title;
  chapterContent.value = result.data.chapter.content;
  projects.value = projects.value.map((item) => item.id === result.data.project.id ? result.data.project : item);
  dirty.value = false;
  saveMessage.value = '已保存';
}

async function createProject(input: NewStoryProjectInput): Promise<void> {
  error.value = '';
  const result = await api.post<{ project: StoryProject }>('/plugin/novel-studio/projects', input);
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  projects.value = [result.data.project, ...projects.value];
  await openProject(result.data.project.id);
}

async function importFromLibrary(input: CreateStoryProjectFromLibraryInput): Promise<void> {
  importingFromLibrary.value = true;
  libraryImportError.value = '';
  const result = await api.post<{ project: StoryProject }>(
    '/plugin/novel-studio/projects/from-library',
    input,
  );
  importingFromLibrary.value = false;
  if ('error' in result) {
    libraryImportError.value = result.error;
    return;
  }
  projects.value = [result.data.project, ...projects.value];
  libraryPickerOpen.value = false;
  await openProject(result.data.project.id);
}

async function createFromExample(exampleId: string): Promise<void> {
  error.value = '';
  const result = await api.post<{ project: StoryProject }>(
    '/plugin/novel-studio/projects/from-example',
    { exampleId },
  );
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  projects.value = [result.data.project, ...projects.value];
  await openProject(result.data.project.id);
}

async function addChapter(): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  if (dirty.value) await saveCurrent();
  if (error.value || !activeProject.value) return;
  const result = await api.post<{ project: StoryProject }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}/chapters`,
    { expectedRevision: activeProject.value.revision },
  );
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  activeProject.value = result.data.project;
  projects.value = projects.value.map((item) => item.id === result.data.project.id ? result.data.project : item);
  const newest = result.data.project.chapters[result.data.project.chapters.length - 1];
  await loadChapter(newest.id);
}

async function publishProject(input: Omit<PublishStoryProjectInput, 'expectedRevision'>): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  if (dirty.value) await saveCurrent();
  if (!activeProject.value || error.value) return;
  publishing.value = true;
  publishError.value = '';
  const result = await api.post<{ snapshot: StoryLibraryBookSnapshot }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}/publications`,
    {
      ...input,
      expectedRevision: activeProject.value.revision,
    },
  );
  if ('error' in result) {
    publishing.value = false;
    publishError.value = result.status === 409
      ? '版本冲突：作品已在其他位置更新，请保存并刷新后重试。'
      : result.error;
    return;
  }
  const refreshed = await api.get<{ project: StoryProject }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}`,
  );
  activeProject.value = 'error' in refreshed
    ? {
      ...activeProject.value,
      publication: result.data.snapshot.publication,
      revision: activeProject.value.revision + 1,
      status: 'completed',
    }
    : refreshed.data.project;
  projects.value = projects.value.map((item) => (
    item.id === activeProject.value?.id ? activeProject.value : item
  ));
  publishing.value = false;
  publishOpen.value = false;
}

async function backToLibrary(): Promise<void> {
  if (dirty.value) await saveCurrent();
  activeProject.value = null;
  activeChapter.value = null;
  chapterTitle.value = '';
  chapterContent.value = '';
  await Promise.all([loadProjects(), loadPublicBooks()]);
}

watch(chapterTitle, () => scheduleSave());
watch(chapterContent, () => scheduleSave());

onMounted(() => {
  void Promise.all([loadProjects(), loadPublicBooks()]);
});
onBeforeUnmount(() => {
  if (saveTimer) clearTimeout(saveTimer);
  if (dirty.value) void saveCurrent();
});
</script>

<template>
  <div class="novel-root">
    <NovelLibraryView
      v-if="!activeProject"
      :projects="projects"
      :examples="examples"
      :loading="loading"
      :error="error"
      :public-books="publicBooks"
      :loading-public="loadingPublic"
      @create="createProject"
      @import="libraryPickerOpen = true; libraryImportError = ''"
      @open="openProject"
      @open-public="openPublicBook"
      @use-example="createFromExample"
    />
    <NovelProjectView
      v-else-if="activeChapter"
      v-model:title="chapterTitle"
      v-model:content="chapterContent"
      :project="activeProject"
      :chapter="activeChapter"
      :saving="saving"
      :save-message="saveMessage"
      :error="error"
      @back="backToLibrary"
      @publish="publishOpen = true; publishError = ''"
      @save="saveCurrent"
      @select-chapter="selectChapter"
      @add-chapter="addChapter"
      @generate="generateWithAi"
    />
    <div v-else class="novel-loading-page" aria-busy="true">
      <span></span>
      <p>正在载入章节…</p>
    </div>

    <NovelLibraryPicker
      :open="libraryPickerOpen"
      :importing="importingFromLibrary"
      :error="libraryImportError"
      @close="libraryPickerOpen = false"
      @import="importFromLibrary"
    />
    <LearningBookReader
      v-if="readerBook"
      :book="readerBook"
      @close="readerBook = null"
    />
    <NovelPublishDialog
      v-if="activeProject"
      :open="publishOpen"
      :project="activeProject"
      :publishing="publishing"
      :error="publishError"
      @close="publishOpen = false"
      @publish="publishProject"
    />
  </div>
</template>
