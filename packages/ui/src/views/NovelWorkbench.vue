<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import { leadOf, setLead, type LeadMode } from '../stores/mode';
import NovelAdaptDialog from '../components/novel/NovelAdaptDialog.vue';
import NovelAiEntry from '../components/novel/NovelAiEntry.vue';
import NovelAssistantPanel from '../components/novel/NovelAssistantPanel.vue';
import { STORY_EXAMPLE_DEFINITIONS } from '@yan-zhi/shared';
import type {
  CreateStoryProjectFromLibraryInput,
  LearningV2ReaderBook,
  NewStoryProjectInput,
  PublishStoryProjectInput,
  StoryChapter,
  StoryChapterVersion,
  StoryFoundationBook,
  StoryLibraryBookSnapshot,
  StoryLibraryBookSummary,
  StoryProject,
  StoryReview,
} from '@yan-zhi/shared';
import { api } from '../api/client';
import LearningBookReader from '../components/learning/v2/LearningBookReader.vue';
import '../components/learning/v2/learning-book-reader.css';
import NovelConflictDialog from '../components/novel/NovelConflictDialog.vue';
import NovelFoundationReader from '../components/novel/NovelFoundationReader.vue';
import NovelLibraryView from '../components/novel/NovelLibraryView.vue';
import NovelLibraryPicker from '../components/novel/NovelLibraryPicker.vue';
import NovelProjectView from '../components/novel/NovelProjectView.vue';
import NovelPublishDialog from '../components/novel/NovelPublishDialog.vue';
import {
  clearNovelDraftConflict,
  markNovelDraftConflict,
  readNovelDraft,
  removeNovelDraft,
  saveNovelDraft,
  type NovelDraftServerState,
  type NovelLocalDraft,
} from '../components/novel/novel-draft-queue';
import '../components/novel/novel.css';

const libraryRef = ref<InstanceType<typeof NovelLibraryView> | null>(null);
const projects = ref<StoryProject[]>([]);
const publicBooks = ref<StoryLibraryBookSummary[]>([]);
const loadingPublic = ref(true);
const foundations = ref<StoryFoundationBook[]>([]);
const loadingFoundation = ref(true);
const foundationReader = ref<{
  book: StoryFoundationBook;
  chapters: Array<{ title: string; content: string }>;
} | null>(null);
const adaptTarget = ref<StoryFoundationBook | null>(null);
const adapting = ref(false);
const adaptError = ref('');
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
const chapterVersions = ref<StoryChapterVersion[]>([]);
const chapterReview = ref<StoryReview | null>(null);
const publications = ref<StoryLibraryBookSnapshot[]>([]);
const conflictDraft = ref<NovelLocalDraft | null>(null);
const conflictBaseContent = ref('');
// 主导方沿用全仓 lead 机制：切换只换排布，不新建会话、不清消息。
// ★ 直接读 store 暴露的响应式 leads：leadOf() 内部虽也读 ref，但跨模块 computed
//   在此视图里曾追踪不到更新（实测持久化已变 human、按钮已变，页面仍停在 AI 入口）。
const lead = computed<LeadMode>(() => leadOf('novel'));
// AI 主导下书稿是抽屉，默认收起：入口和进入作品后都保持单栏会话，不再中途换布局。
// 宽屏 = 书稿栏并排常驻；窄屏 = 侧拉抽屉（默认收起，点按钮展开）。
const drawerOpen = ref(typeof window === 'undefined' ? true : window.innerWidth > 1100);
// AI 改稿时抽屉要「实时」变：轻量轮询项目 revision，变了就重载正文。
const lastSyncedRevision = ref(0);
let revisionTimer: ReturnType<typeof setInterval> | null = null;

function startRevisionWatch(): void {
  stopRevisionWatch();
  revisionTimer = setInterval(() => {
    const project = activeProject.value;
    const chapter = activeChapter.value;
    if (!project || !chapter) return;
    void loadChapterAux(project.id, chapter.id);
  }, 2500);
}

function stopRevisionWatch(): void {
  if (revisionTimer) clearInterval(revisionTimer);
  revisionTimer = null;
}

watch(lead, (value) => {
  if (value !== 'ai') {
    drawerOpen.value = false;
    stopRevisionWatch();
    return;
  }
  // AI 主导：书稿栏随排布常驻（宽屏并排、窄屏抽屉），并跟随 revision 实时刷新正文。
  drawerOpen.value = isWideScreen();
  if (activeProject.value) startRevisionWatch();
});

function isWideScreen(): boolean {
  return typeof window === 'undefined' ? true : window.innerWidth > 1100;
}

watch(activeChapter, (chapter) => {
  if (chapter && lead.value === 'ai') startRevisionWatch();
});

function handoffToAssistant(): void {
  setLead('novel', 'ai');
}

async function backToLibraryFromAi(): Promise<void> {
  drawerOpen.value = false;
  await backToLibrary();
}

async function openCreateFromAi(): Promise<void> {
  // AI 入口的「新建」复用作品库那份创建弹窗：先切回人工排布再打开，避免两套表单。
  setLead('novel', 'human');
  await nextTick();
  libraryRef.value?.openCreate();
}

/**
 * AI 入口点作品：**不切排布**。
 *
 * ★ 之前这里直接走 openProject，页面会从「会话全屏入口」跳到「320px 书稿 + 会话」，
 *   用户感知就是点一下书整个界面弹了一下。AI 协作下作品只作为上下文带进会话，
 *   排布保持 AI 入口那一套，由助手在会话里操作。
 */

function takeOverWriting(): void {
  setLead('novel', 'human');
}
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine);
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

async function loadFoundations(): Promise<void> {
  loadingFoundation.value = true;
  const result = await api.get<{ books: StoryFoundationBook[] }>('/plugin/novel-studio/foundations');
  foundations.value = 'error' in result ? [] : result.data.books || [];
  loadingFoundation.value = false;
}

async function readFoundation(libraryBookId: string): Promise<void> {
  const result = await api.get<{ book: StoryFoundationBook; chapters: Array<{ title: string; content: string }> }>(
    `/plugin/novel-studio/foundations/${encodeURIComponent(libraryBookId)}`,
  );
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  foundationReader.value = result.data;
}

function adaptFoundation(libraryBookId: string): void {
  const book = foundations.value.find((item) => item.libraryBookId === libraryBookId);
  if (!book) return;
  adaptTarget.value = book;
  adaptError.value = '';
}

async function confirmAdapt(input: { title: string; logline: string }): Promise<void> {
  const book = adaptTarget.value;
  if (!book || !input.title.trim() || adapting.value) return;
  adapting.value = true;
  adaptError.value = '';
  const result = await api.post<{ project: StoryProject }>(
    `/plugin/novel-studio/foundations/${encodeURIComponent(book.libraryBookId)}/projects`,
    { title: input.title.trim(), logline: input.logline.trim() },
  );
  adapting.value = false;
  if ('error' in result) {
    adaptError.value = result.error;
    return;
  }
  projects.value = [result.data.project, ...projects.value];
  adaptTarget.value = null;
  await openProject(result.data.project.id);
}

async function openPublicBookById(publicationId: string): Promise<void> {
  const book = publicBooks.value.find((item) => item.publicationId === publicationId);
  if (!book) return;
  readerBook.value = {
    id: `publication:${book.publicationId}`,
    title: book.title,
    author: book.author,
    language: 'zh-Hans',
    readingMode: 'publication',
    publicationId: book.publicationId,
    sourceName: '作者作品',
    license: '作者通过小说工作室发布；授权声明随发布修订保存',    annotations: [],
    collectionLabels: ['作者作品', `第 ${book.revision} 版`],
  };
}

async function onGenerated(result: {
  project: StoryProject;
  chapter: StoryChapter;
  review: StoryReview;
}): Promise<void> {
  activeProject.value = result.project;
  activeChapter.value = result.chapter;
  chapterTitle.value = result.chapter.title;
  chapterContent.value = result.chapter.content;
  chapterReview.value = result.review;
  dirty.value = false;
  projects.value = projects.value.map((item) => (
    item.id === result.project.id ? result.project : item
  ));
  await loadChapterAux(result.project.id, result.chapter.id);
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

async function loadChapterAux(projectId: string, chapterId: string): Promise<void> {
  const base = `/plugin/novel-studio/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}`;
  const [versions, review, history] = await Promise.all([
    api.get<{ versions: StoryChapterVersion[] }>(`${base}/versions`),
    api.get<{ project: StoryProject }>(`/plugin/novel-studio/projects/${encodeURIComponent(projectId)}`),
    api.get<{ publications: StoryLibraryBookSnapshot[] }>(
      `/plugin/novel-studio/projects/${encodeURIComponent(projectId)}/publications`,
    ),
  ]);
  chapterVersions.value = 'error' in versions ? [] : versions.data.versions || [];
  publications.value = 'error' in history ? [] : history.data.publications || [];
  chapterReview.value = 'error' in review
    ? null
    : review.data.project.reviews?.find((item) => item.chapterId === chapterId) || null;
  if (!('error' in review)) {
    activeProject.value = review.data.project;
    const latest = review.data.project.revision;
    // AI 在会话里改稿时，抽屉要跟着变：revision 变了就重载正文，但**不覆盖**正在手改的本地内容。
    if (latest !== lastSyncedRevision.value) {
      lastSyncedRevision.value = latest;
      if (!dirty.value) await refreshChapterContent(chapterId);
    }
  }
}

async function refreshChapterContent(chapterId: string): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  const result = await api.get<{ chapter: StoryChapter }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}/chapters/${encodeURIComponent(chapterId)}`,
  );
  if ('error' in result) return;
  activeChapter.value = result.data.chapter;
  chapterTitle.value = result.data.chapter.title;
  chapterContent.value = result.data.chapter.content;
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
  conflictBaseContent.value = result.data.chapter.content;
  activeProject.value = {
    ...project,
    selectedChapterId: result.data.chapter.id,
  };
  const draft = readNovelDraft(project.id, result.data.chapter.id);
  if (draft?.baseRevision === project.revision) {
    chapterTitle.value = draft.title;
    chapterContent.value = draft.content;
    dirty.value = true;
    saveMessage.value = '已恢复本地草稿';
  } else {
    dirty.value = false;
    saveMessage.value = '已保存';
  }
  loadingChapter.value = false;
  void loadChapterAux(project.id, result.data.chapter.id);
  await nextTick();
  if (draft?.baseRevision === project.revision) dirty.value = true;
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
  saveMessage.value = online.value ? '待保存' : '离线草稿';
  saveNovelDraft({
    projectId: activeProject.value.id,
    chapterId: activeChapter.value.id,
    title: chapterTitle.value,
    content: chapterContent.value,
    baseRevision: activeProject.value.revision,
  });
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
  saveNovelDraft({
    projectId: project.id,
    chapterId: chapter.id,
    title: chapterTitle.value,
    content: chapterContent.value,
    baseRevision: project.revision,
  });
  if (!online.value) {
    saveMessage.value = '离线草稿已保留';
    return;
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
    const serverState = (result as unknown as { serverState?: NovelDraftServerState }).serverState;
    if (result.status === 409 && serverState) {
      markNovelDraftConflict(project.id, chapter.id, serverState);
      conflictDraft.value = readNovelDraft(project.id, chapter.id);
      error.value = '版本冲突：已保留本地草稿，请选择合并方式。';
      saveMessage.value = '等待合并';
    } else {
      error.value = result.error;
      saveMessage.value = '离线草稿已保留';
    }
    return;
  }
  activeProject.value = result.data.project;
  activeChapter.value = result.data.chapter;
  chapterTitle.value = result.data.chapter.title;
  chapterContent.value = result.data.chapter.content;
  conflictBaseContent.value = result.data.chapter.content;
  removeNovelDraft(project.id, chapter.id);
  projects.value = projects.value.map((item) => item.id === result.data.project.id ? result.data.project : item);
  dirty.value = false;
  saveMessage.value = '已保存';
}

async function saveProjectPatch(patch: Partial<StoryProject>): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  const result = await api.put<{ project: StoryProject }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}`,
    { ...patch, expectedRevision: project.revision },
  );
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  activeProject.value = result.data.project;
  projects.value = projects.value.map((item) => (
    item.id === result.data.project.id ? result.data.project : item
  ));
  chapterReview.value = result.data.project.reviews?.find(
    (item) => item.chapterId === activeChapter.value?.id,
  ) || chapterReview.value;
  error.value = '';
}

function saveReview(review: StoryReview): void {
  const project = activeProject.value;
  if (!project) return;
  const reviews = [...(project.reviews || []).filter((item) => item.chapterId !== review.chapterId), review];
  chapterReview.value = review;
  void saveProjectPatch({ reviews });
}

async function restoreVersion(version: number): Promise<void> {
  const project = activeProject.value;
  const chapter = activeChapter.value;
  if (!project || !chapter) return;
  const result = await api.post<{ project: StoryProject; chapter: StoryChapter }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}/chapters/${encodeURIComponent(chapter.id)}/restore`,
    { version, expectedRevision: project.revision },
  );
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  activeProject.value = result.data.project;
  activeChapter.value = result.data.chapter;
  chapterContent.value = result.data.chapter.content;
  chapterTitle.value = result.data.chapter.title;
  dirty.value = false;
  await loadChapterAux(project.id, chapter.id);
}

async function unpublishPublication(publicationId: string): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  const result = await api.post<{ snapshot: StoryLibraryBookSnapshot }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}/publications/${encodeURIComponent(publicationId)}/unpublish`,
    {},
  );
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  await Promise.all([loadProjects(), loadPublicBooks(), loadChapterAux(project.id, project.chapters[0].id)]);
  if (project.publication?.id === publicationId && activeProject.value) {
    activeProject.value = { ...activeProject.value, publication: result.data.snapshot.publication };
  }
}

async function retryPublication(publicationId: string): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  const result = await api.post<{ snapshot: StoryLibraryBookSnapshot }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}/publications/${encodeURIComponent(publicationId)}/retry`,
    {},
  );
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  await Promise.all([loadProjects(), loadPublicBooks()]);
  const refreshed = await api.get<{ project: StoryProject }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}`,
  );
  if (!('error' in refreshed)) activeProject.value = refreshed.data.project;
  await loadChapterAux(project.id, project.chapters[0].id);
}

async function moveChapter(payload: { chapterId: string; direction: 'up' | 'down' }): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  if (dirty.value) await saveCurrent();
  const target = activeProject.value;
  if (!target || error.value) return;
  const result = await api.post<{ project: StoryProject }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(target.id)}/chapters/${encodeURIComponent(payload.chapterId)}/move`,
    { ...payload, expectedRevision: target.revision },
  );
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  activeProject.value = result.data.project;
  projects.value = projects.value.map((item) => (
    item.id === result.data.project.id ? result.data.project : item
  ));
}

async function deleteProject(projectId: string): Promise<void> {
  const result = await api.delete(`/plugin/novel-studio/projects/${encodeURIComponent(projectId)}`);
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  projects.value = projects.value.filter((item) => item.id !== projectId);
  await Promise.all([loadProjects(), loadPublicBooks()]);
}

async function deleteChapter(chapterId: string): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  if (!window.confirm('删除这一章？该操作不可撤销。')) return;
  const result = await api.delete<{ project: StoryProject }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(project.id)}/chapters/${encodeURIComponent(chapterId)}?expectedRevision=${project.revision}`,
  );
  if ('error' in result) {
    error.value = result.error;
    return;
  }
  activeProject.value = result.data.project;
  projects.value = projects.value.map((item) => (
    item.id === result.data.project.id ? result.data.project : item
  ));
  await loadChapter(result.data.project.selectedChapterId || result.data.project.chapters[0].id);
}

async function resolveConflict(
  choice: 'local' | 'server' | 'merge',
  content: string,
): Promise<void> {
  const draft = conflictDraft.value;
  const project = activeProject.value;
  const chapter = activeChapter.value;
  if (!draft || !project || !chapter || !draft.conflict) return;
  const serverState = draft.conflict;
  if (choice === 'server') {
    chapterContent.value = serverState.content;
    chapterTitle.value = serverState.title;
    activeProject.value = { ...project, revision: serverState.revision };
    activeChapter.value = { ...chapter, content: serverState.content, title: serverState.title };
    removeNovelDraft(project.id, chapter.id);
    conflictDraft.value = null;
    conflictBaseContent.value = serverState.content;
    dirty.value = false;
    error.value = '';
    saveMessage.value = '已使用服务端正文';
    return;
  }
  chapterContent.value = content;
  dirty.value = true;
  activeProject.value = { ...project, revision: serverState.revision };
  clearNovelDraftConflict(project.id, chapter.id);
  conflictDraft.value = null;
  error.value = '';
  await saveCurrent();
}

function flushDrafts(): void {
  online.value = typeof navigator === 'undefined' ? true : navigator.onLine;
  if (!online.value || conflictDraft.value || !dirty.value) return;
  void saveCurrent();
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
  void Promise.all([loadProjects(), loadPublicBooks(), loadFoundations()]);
  window.addEventListener('online', flushDrafts);
  window.addEventListener('offline', flushDrafts);
});
onBeforeUnmount(() => {
  stopRevisionWatch();
  if (saveTimer) clearTimeout(saveTimer);
  window.removeEventListener('online', flushDrafts);
  window.removeEventListener('offline', flushDrafts);
  if (dirty.value) void saveCurrent();
});
</script>

<template>
  <div class="novel-root" :class="`is-lead-${lead}`">
    <NovelFoundationReader
      v-if="foundationReader"
      :book="foundationReader.book"
      :chapters="foundationReader.chapters"
      @back="foundationReader = null"
      @adapt="(id) => { foundationReader = null; adaptFoundation(id); }"
    />
    <NovelAiEntry
      v-else-if="!activeProject && lead === 'ai'"
      class="novel-lead-body"
      :projects="projects"
      :foundations="foundations"
      @open="openProject"
      @read-foundation="readFoundation"
      @adapt-foundation="adaptFoundation"
      @create="openCreateFromAi"
    />
    <div v-else-if="!activeProject" class="novel-lead-body">
      <NovelLibraryView
        ref="libraryRef"
        :projects="projects"
      :examples="examples"
      :loading="loading"
      :error="error"
      :public-books="publicBooks"
      :loading-public="loadingPublic"
      :foundations="foundations"
      :loading-foundation="loadingFoundation"
      @create="createProject"
      @import="libraryPickerOpen = true; libraryImportError = ''"
      @open="openProject"
      @open-public="openPublicBookById"
      @read-foundation="readFoundation"
      @adapt-foundation="adaptFoundation"
      @delete="deleteProject"
      @use-example="createFromExample"
      />
    </div>
    <NovelProjectView
      v-else-if="activeChapter"
      v-model:title="chapterTitle"
      v-model:content="chapterContent"
      class="novel-lead-doc"
      :class="{ 'is-drawer': lead === 'ai' && drawerOpen }"
      :project="activeProject"
      :chapter="activeChapter"
      :saving="saving"
      :save-message="saveMessage"
      :error="error"
      :versions="chapterVersions"
      :review="chapterReview"
      :publications="publications"
      @back="backToLibrary"
      @publish="publishOpen = true; publishError = ''"
      @save="saveCurrent"
      @select-chapter="selectChapter"
      @add-chapter="addChapter"
      @generated="onGenerated"
      @save-project="saveProjectPatch"
      @save-review="saveReview"
      @restore-version="restoreVersion"
      @move-chapter="moveChapter"
      @delete-chapter="deleteChapter"
      @unpublish="unpublishPublication"
      @retry-publication="retryPublication"
    />
    <div v-else class="novel-loading-page" aria-busy="true">
      <span></span>
      <p>正在载入章节…</p>
    </div>

    <!-- AI 主导：会话占主区，书稿缩成左侧手稿栏；人工主导：会话回到右栏窄条。 -->
    <NovelAssistantPanel
      v-if="!foundationReader && activeProject"
      :project="activeProject"
      :chapter="activeChapter"
      :book="null"
      :lead="lead"
      class="novel-lead-aside"
      @handoff="handoffToAssistant"
      @takeover="takeOverWriting"
      @back="backToLibraryFromAi"
    />

    <template v-if="!foundationReader">
    <NovelAdaptDialog
      :open="!!adaptTarget"
      :book="adaptTarget"
      :saving="adapting"
      :error="adaptError"
      @close="adaptTarget = null"
      @create="confirmAdapt"
    />
    <NovelConflictDialog
      :open="!!conflictDraft"
      :local-content="chapterContent"
      :base-content="conflictBaseContent"
      :server-state="conflictDraft?.conflict || null"
      @close="conflictDraft = null"
      @resolve="resolveConflict"
    />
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
    </template>
  </div>
</template>
