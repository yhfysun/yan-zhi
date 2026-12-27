<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Bookmark, BookOpen, ChevronLeft, ChevronRight, Languages, Library, List, LoaderCircle, NotebookText,
  Pause, Play, RotateCcw, SlidersHorizontal, X,
} from 'lucide-vue-next';
import { toTraditional } from '../../../utils/zh-convert';
import type { LearningV2ReaderBook, StoryLibraryBookSnapshot } from '@yan-zhi/shared';
import { BUILTIN_BOOK_LOADERS, type BuiltinBookAsset } from '../../../assets/learning-library/book-assets.generated';
import { api, apiFetch } from '../../../api/client';
import { ElMessage } from 'element-plus';
import type { ImportedBookChapter } from './library-import';
import {
  getImportedBook,
  readReaderProgress,
  saveReaderProgress,
} from './library-storage';

const BrowserPanel = defineAsyncComponent(() => import('../../BrowserPanel.vue'));

const props = defineProps<{ book: LearningV2ReaderBook }>();
const emit = defineEmits<{ close: [] }>();

type ReaderChapter = ImportedBookChapter & { url?: string };
type ReaderTheme = 'paper' | 'sepia' | 'green' | 'night' | 'lights-off';
type ReaderPageWidth = 'narrow' | 'standard' | 'wide';

const loading = ref(true);
const error = ref('');
const chapters = ref<ReaderChapter[]>([]);
const comicPages = ref<string[]>([]);
const chapterIndex = ref(0);
const theme = ref<ReaderTheme>('paper');
const fontSize = ref(19);
const lineHeight = ref(1.95);
const letterSpacing = ref(0);
const pageWidth = ref<ReaderPageWidth>('standard');
const comicZoom = ref(100);
type ReaderTextAlign = 'left' | 'justify';
type ReaderFontFamily = 'default' | 'serif' | 'sans' | 'custom';
const textAlign = ref<ReaderTextAlign>('justify');
const brightness = ref(1);
const traditional = ref(false);
const fontFamily = ref<ReaderFontFamily>('default');
const customFontName = ref('');
const customFontData = ref('');
const autoScroll = ref(false);
const autoScrollSpeed = ref(30);
let autoScrollTimer: ReturnType<typeof setInterval> | null = null;
const settingsOpen = ref(false);
const chaptersOpen = ref(true);
const notesOpen = ref(true);
const translationOpen = ref(false);
const translationLoading = ref(false);
const translatedParagraphs = ref<string[]>([]);
const translationError = ref('');
const contentRef = ref<HTMLElement | null>(null);
const sourceMeta = ref('');
const chapterLoading = ref(false);
const chapterError = ref('');
let restoreScrollRatio = 0;
let bodyOverflow = '';
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let cloudSaveTimer: ReturnType<typeof setTimeout> | null = null;

// ── 阅读线增强（2026-12-27）：划词词典 / 标注沉淀笔记 / 书架进度并入云同步 ──
const selectionWord = ref('');
const selectionQuote = ref('');
const dictionaryEntries = ref<Array<{ word: string; definition: string; dictionaryName: string; format: string }>>([]);
const dictionaryLoading = ref(false);
const dictionaryQueried = ref(false);
const readingAnnotations = ref<Array<{ id: string; quote: string; note: string; chapterIndex: number; createdAt: number }>>([]);
const annotationNote = ref('');
const annotationBusy = ref(false);
const cloudSyncNote = ref('');
const locateQuote = ref('');
// 书签 / 阅读统计（阅读线 P0）
interface ReaderBookmark { id: string; chapterIndex: number; scrollRatio: number; note: string; color: string | null; createdAt: number }
const readingBookmarks = ref<ReaderBookmark[]>([]);
const bookmarkNote = ref('');
const bookmarkColor = ref('#2563eb');
const bookmarkQuery = ref('');
const bookmarkBusy = ref(false);
const readingStats = ref<Array<{ date: string; seconds: number; chars: number }>>([]);
let readingSessionStart = Date.now();
let readingSessionChars = 0;

function extractSelectionWord(raw: string): string {
  const text = String(raw || '').trim();
  if (!text) return '';
  if (/^[A-Za-z][A-Za-z'-]{0,30}$/.test(text)) return text;
  const match = /[A-Za-z][A-Za-z'-]{1,30}/.exec(text);
  return match ? match[0] : '';
}

async function onSelectText(): Promise<void> {
  const raw = typeof window !== 'undefined' ? (window.getSelection()?.toString() || '') : '';
  const word = extractSelectionWord(raw);
  if (!word) { selectionWord.value = ''; return; }
  selectionWord.value = word;
  selectionQuote.value = raw.trim().slice(0, 200);
  annotationNote.value = '';
  dictionaryEntries.value = [];
  dictionaryQueried.value = false;
  dictionaryLoading.value = true;
  try {
    const res = await apiFetch<{ entries: Array<{ word: string; definition: string; dictionaryName: string; format: string }> }>(
      `/learning/dictionary/lookup?word=${encodeURIComponent(word)}`,
      {},
      { retry: false },
    );
    if (!('error' in res)) dictionaryEntries.value = res.data?.entries || [];
  } catch { /* 无词典时静默 */ } finally {
    dictionaryLoading.value = false;
    dictionaryQueried.value = true;
  }
}

async function collectSelectedWord(): Promise<void> {
  if (!selectionWord.value) return;
  const gloss = dictionaryEntries.value[0]?.definition?.slice(0, 120) || '（待补充释义）';
  try {
    const res = await api.post('/learning/dictionary/collect', { word: selectionWord.value, gloss });
    if ('error' in res) throw new Error(res.error);
    ElMessage.success(`已收词：${selectionWord.value}`);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '收词失败');
  }
}

async function createAnnotationFromSelection(): Promise<void> {
  if (!selectionQuote.value) return;
  annotationBusy.value = true;
  try {
    const paragraphs = currentChapter.value?.paragraphs || [];
    const paragraphIndex = paragraphs.findIndex((p) => p.includes(selectionQuote.value));
    const scrollRatio = contentRef.value
      ? contentRef.value.scrollTop / Math.max(1, contentRef.value.scrollHeight - contentRef.value.clientHeight)
      : 0;
    const res = await api.post('/learning/reading/annotations', {
      bookId: props.book.id,
      chapterIndex: chapterIndex.value,
      quote: selectionQuote.value,
      note: annotationNote.value,
      source: props.book.readingMode,
      anchor: {
        chapterIndex: chapterIndex.value,
        paragraphIndex: paragraphIndex >= 0 ? paragraphIndex : null,
        scrollRatio: Math.max(0, Math.min(1, scrollRatio)),
        quote: selectionQuote.value,
      },
    });
    if ('error' in res) throw new Error(res.error);
    await loadReadingAnnotations();
    selectionWord.value = '';
    annotationNote.value = '';
    ElMessage.success('已划线标注');
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '标注失败');
  } finally {
    annotationBusy.value = false;
  }
}

async function loadReadingAnnotations(): Promise<void> {
  try {
    const res = await apiFetch<Array<{ id: string; quote: string; note: string; chapterIndex: number; createdAt: number }>>(
      `/learning/reading/annotations?bookId=${encodeURIComponent(props.book.id)}`,
      {},
      { retry: false },
    );
    if (!('error' in res)) readingAnnotations.value = res.data || [];
  } catch { /* ignore */ }
}

/** 按文本锚点定位标注：切章后滚动到命中段落并短暂高亮 */
async function locateAnnotation(item: { quote: string; chapterIndex: number }): Promise<void> {
  if (item.chapterIndex !== chapterIndex.value) selectChapter(item.chapterIndex);
  locateQuote.value = item.quote;
  await nextTick();
  const el = contentRef.value?.querySelector('.lbr-locate-hit') as HTMLElement | null;
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(() => { if (locateQuote.value === item.quote) locateQuote.value = ''; }, 2600);
}

async function loadBookmarks(): Promise<void> {
  try {
    const q = bookmarkQuery.value.trim() ? `&q=${encodeURIComponent(bookmarkQuery.value.trim())}` : '';
    const res = await apiFetch<ReaderBookmark[]>(
      `/learning/reading/bookmarks?bookId=${encodeURIComponent(props.book.id)}${q}`,
      {},
      { retry: false },
    );
    if (!('error' in res)) readingBookmarks.value = res.data || [];
  } catch { /* ignore */ }
}

async function addBookmark(): Promise<void> {
  if (bookmarkBusy.value) return;
  bookmarkBusy.value = true;
  try {
    const ratio = contentRef.value
      ? contentRef.value.scrollTop / Math.max(1, contentRef.value.scrollHeight - contentRef.value.clientHeight)
      : 0;
    const res = await api.post('/learning/reading/bookmarks', {
      bookId: props.book.id,
      chapterIndex: chapterIndex.value,
      scrollRatio: Math.max(0, Math.min(1, ratio)),
      note: bookmarkNote.value,
      color: bookmarkColor.value,
    });
    if ('error' in res) throw new Error(res.error);
    bookmarkNote.value = '';
    await loadBookmarks();
    ElMessage.success('已添加书签');
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '添加书签失败');
  } finally {
    bookmarkBusy.value = false;
  }
}

async function removeBookmark(item: { id: string }): Promise<void> {
  try {
    const res = await api.delete(`/learning/reading/bookmarks/${item.id}`);
    if ('error' in res) throw new Error(res.error);
    await loadBookmarks();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除书签失败');
  }
}

function jumpBookmark(item: ReaderBookmark): void {
  if (item.chapterIndex !== chapterIndex.value) selectChapter(item.chapterIndex);
  nextTick(() => {
    if (!contentRef.value) return;
    contentRef.value.scrollTop = item.scrollRatio * Math.max(0, contentRef.value.scrollHeight - contentRef.value.clientHeight);
  });
}

async function loadReadingStats(): Promise<void> {
  try {
    const res = await apiFetch<Array<{ date: string; seconds: number; chars: number }>>('/learning/reading/stats?days=30', {}, { retry: false });
    if (!('error' in res)) readingStats.value = res.data || [];
  } catch { /* ignore */ }
}

function flushReadingStats(): void {
  const seconds = Math.round((Date.now() - readingSessionStart) / 1000);
  const chars = readingSessionChars;
  readingSessionStart = Date.now();
  readingSessionChars = 0;
  if (seconds < 5 && chars < 50) return;
  void api.post('/learning/reading/stats', { seconds, chars }).catch(() => { /* 离线忽略 */ });
}

function startAutoScroll(): void {
  stopAutoScroll();
  if (!autoScroll.value) return;
  autoScrollTimer = setInterval(() => {
    const el = contentRef.value;
    if (!el) return;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    if (el.scrollTop >= max - 1) { stopAutoScroll(); autoScroll.value = false; return; }
    el.scrollTop = Math.min(max, el.scrollTop + autoScrollSpeed.value / 20);
  }, 50);
}

function stopAutoScroll(): void {
  if (autoScrollTimer) { clearInterval(autoScrollTimer); autoScrollTimer = null; }
}

function toggleAutoScroll(): void {
  autoScroll.value = !autoScroll.value;
  if (autoScroll.value) startAutoScroll(); else stopAutoScroll();
}

function displayParagraph(text: string): string {
  return traditional.value ? toTraditional(text) : text;
}

function onPickCustomFont(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  if (!/\.(ttf|otf)$/i.test(file.name)) { ElMessage.warning('请选择 TTF 或 OTF 字体文件'); return; }
  if (file.size > 1.5 * 1024 * 1024) { ElMessage.warning('字体文件过大（上限 1.5MB）'); return; }
  const reader = new FileReader();
  reader.onload = async () => {
    const dataUrl = String(reader.result || '');
    if (!dataUrl) return;
    customFontData.value = dataUrl;
    customFontName.value = file.name.replace(/\.(ttf|otf)$/i, '');
    fontFamily.value = 'custom';
    persistPreferences();
    try {
      const face = new FontFace('YzReaderCustom', `url(${dataUrl})`);
      await face.load();
      (document as any).fonts?.add(face);
      ElMessage.success(`已应用字体：${customFontName.value}`);
    } catch {
      ElMessage.warning('字体加载失败，已保留字体文件但可能无法预览');
    }
  };
  reader.readAsDataURL(file);
}

function restoreCustomFont(): void {
  if (!customFontData.value) return;
  try {
    const face = new FontFace('YzReaderCustom', `url(${customFontData.value})`);
    face.load().then(() => (document as any).fonts?.add(face)).catch(() => { /* ignore */ });
  } catch { /* ignore */ }
}

async function promoteAnnotation(item: { id: string }): Promise<void> {
  try {
    const res = await api.post(`/learning/reading/annotations/${item.id}/to-note`, {});
    if ('error' in res) throw new Error(res.error);
    ElMessage.success('已沉淀到笔记');
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '沉淀笔记失败');
  }
}

async function removeAnnotation(item: { id: string }): Promise<void> {
  try {
    const res = await api.delete(`/learning/reading/annotations/${item.id}`);
    if ('error' in res) throw new Error(res.error);
    await loadReadingAnnotations();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除标注失败');
  }
}

function scheduleCloudState(chapterIdx: number, scrollRatio: number): void {
  if (props.book.readingMode === 'publication' || props.book.readingMode === 'source') return;
  if (cloudSaveTimer) clearTimeout(cloudSaveTimer);
  cloudSaveTimer = setTimeout(() => {
    void api.put('/learning/library/state', {
      bookId: props.book.id,
      title: props.book.title,
      author: props.book.author,
      language: props.book.language,
      contentKind: props.book.contentKind || 'text',
      chapterIndex: chapterIdx,
      scrollRatio,
    }).catch(() => { /* 离线时仅保留本地进度 */ });
  }, 400);
}

async function syncCloudReadingState(): Promise<void> {
  try {
    const res = await apiFetch<{ states: Array<{ bookId: string; chapterIndex: number; scrollRatio: number; updatedAt: number }> }>(
      '/learning/library/state',
      {},
      { retry: false },
    );
    if ('error' in res) return;
    const remote = (res.data?.states || []).find((s) => s.bookId === props.book.id);
    if (!remote) return;
    const local = readReaderProgress(props.book.id);
    if (!local || remote.updatedAt > local.updatedAt) {
      chapterIndex.value = Math.min(Math.max(0, remote.chapterIndex), Math.max(0, chapters.value.length - 1));
      restoreScrollRatio = Math.max(0, Math.min(1, remote.scrollRatio));
      saveReaderProgress(props.book.id, { chapterIndex: chapterIndex.value, scrollRatio: restoreScrollRatio });
      await nextTick();
      restoreScroll();
      cloudSyncNote.value = '已从云端同步阅读进度';
    }
  } catch { /* 离线/未登录时保持本地进度 */ }
}

// 加入知识库（接入向量 RAG）
const kbPickerOpen = ref(false);
const kbList = ref<Array<{ id: string; name: string }>>([]);
const selectedKbId = ref('');
const kbLoading = ref(false);
const kbImporting = ref(false);
const kbImportNote = ref('');

async function openKbPicker() {
  kbPickerOpen.value = true;
  kbImportNote.value = '';
  kbLoading.value = true;
  try {
    const res = await api.get<Array<{ id: string; name: string }>>('/kb');
    if ('error' in res) throw new Error(res.error);
    kbList.value = (res.data || []).map((b) => ({ id: b.id, name: b.name })).filter((b) => b.id);
    if (!selectedKbId.value) selectedKbId.value = kbList.value[0]?.id || '';
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '知识库列表加载失败');
  } finally {
    kbLoading.value = false;
  }
}

// source 书走服务端整本导入；内置/导入/发布版本地已有正文，直接带内容导入
function localKbChapters(): Array<{ title: string; url?: string; content: string[] }> {
  return chapters.value
    .filter((c) => (c.paragraphs || []).length)
    .map((c) => ({
      title: c.title,
      // 内置公版书只有整本来源页、没有逐章 URL；保留书目原文地址，
      // 让导入后的问答引用仍可点回 Project Gutenberg / 来源页核对。
      url: c.url || props.book.url || '',
      content: c.paragraphs,
    }));
}

async function confirmKbImport() {
  if (!selectedKbId.value) { ElMessage.warning('请选择一个知识库'); return; }
  kbImporting.value = true;
  kbImportNote.value = '正在导入，稍候…';
  try {
    let res: { error?: string; data?: { docCount: number; skipped?: number } };
    if (props.book.readingMode === 'source' && props.book.source) {
      res = await api.post('/learning/library/source/import-kb', {
        baseId: selectedKbId.value,
        ...(props.book.source.provider
          ? { sourceId: props.book.source.id }
          : { source: props.book.source }),
        book: {
          title: props.book.title,
          author: props.book.author,
          bookUrl: props.book.bookUrl,
          contentUrl: props.book.contentUrl,
          description: '',
        },
        maxChapters: 120,
      });
    } else {
      const chaps = localKbChapters();
      if (!chaps.length) throw new Error('还没有可导入的正文，请先翻到有内容的章节');
      res = await api.post(`/kb/${selectedKbId.value}/book-import`, { bookName: props.book.title, chapters: chaps });
    }
    if ('error' in res && res.error) throw new Error(res.error);
    const n = res.data?.docCount ?? 0;
    kbImportNote.value = `已导入 ${n} 章到知识库${res.data?.skipped ? `（跳过 ${res.data.skipped} 空章）` : ''}，可在知识库中提问/检索。`;
    ElMessage.success(`《${props.book.title}》已导入知识库 ${n} 章`);
  } catch (e) {
    kbImportNote.value = '';
    ElMessage.error(e instanceof Error ? e.message : '导入知识库失败');
  } finally {
    kbImporting.value = false;
  }
}

const usesExternalReader = computed(() =>
  props.book.readingMode === 'external' || props.book.readingMode === 'platform',
);
const isComic = computed(() => props.book.contentKind === 'comic');
const currentChapter = computed(() => chapters.value[chapterIndex.value] || null);
const progressPercent = computed(() =>
  isComic.value
    ? comicPages.value.length ? Math.round(((chapterIndex.value + 1) / comicPages.value.length) * 100) : 0
    : chapters.value.length ? Math.round(((chapterIndex.value + 1) / chapters.value.length) * 100) : 0,
);
const totalPages = computed(() => isComic.value ? comicPages.value.length : chapters.value.length);
const currentComicPage = computed(() => comicPages.value[chapterIndex.value] || '');
const canTranslate = computed(() => props.book.language === 'en');
const readerStyle = computed<Record<string, string>>(() => {
  const family = fontFamily.value === 'custom'
    ? "'YzReaderCustom', 'Songti SC', serif"
    : fontFamily.value === 'serif'
      ? "'Source Han Serif SC', 'Songti SC', 'SimSun', serif"
      : fontFamily.value === 'sans'
        ? "'Source Han Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif"
        : "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  return {
    '--reader-font-size': `${fontSize.value}px`,
    '--reader-line-height': String(lineHeight.value),
    '--reader-letter-spacing': `${letterSpacing.value}px`,
    '--reader-page-width': pageWidth.value === 'narrow' ? '640px' : pageWidth.value === 'wide' ? '900px' : '760px',
    '--comic-zoom': String(comicZoom.value / 100),
    '--reader-font-family': family,
    '--reader-text-align': textAlign.value === 'left' ? 'left' : 'justify',
    '--reader-brightness': String(brightness.value),
  };
});

const READER_THEMES: Array<{ key: ReaderTheme; label: string; hint: string }> = [
  { key: 'paper', label: '纸张', hint: '明亮纸白' },
  { key: 'sepia', label: '羊皮', hint: '暖色低刺激' },
  { key: 'green', label: '护眼', hint: '低饱和绿色' },
  { key: 'night', label: '夜间', hint: '深色低亮度' },
  { key: 'lights-off', label: '关灯', hint: '近黑阅读' },
];

function restorePreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem('yz.learning.v2.reader.preferences.v1') || '{}') as {
      theme?: ReaderTheme;
      fontSize?: number;
      lineHeight?: number;
      letterSpacing?: number;
      pageWidth?: ReaderPageWidth;
      comicZoom?: number;
      textAlign?: ReaderTextAlign;
      brightness?: number;
      traditional?: boolean;
      fontFamily?: ReaderFontFamily;
      customFontName?: string;
      customFontData?: string;
      autoScrollSpeed?: number;
    };
    if (READER_THEMES.some((item) => item.key === saved.theme)) theme.value = saved.theme as ReaderTheme;
    if (Number.isFinite(saved.fontSize)) fontSize.value = Math.min(26, Math.max(16, Number(saved.fontSize)));
    if (Number.isFinite(saved.lineHeight)) lineHeight.value = Math.min(2.5, Math.max(1.45, Number(saved.lineHeight)));
    if (Number.isFinite(saved.letterSpacing)) letterSpacing.value = Math.min(3, Math.max(0, Number(saved.letterSpacing)));
    if (saved.pageWidth === 'narrow' || saved.pageWidth === 'standard' || saved.pageWidth === 'wide') {
      pageWidth.value = saved.pageWidth;
    }
    if (Number.isFinite(saved.comicZoom)) comicZoom.value = Math.min(180, Math.max(70, Number(saved.comicZoom)));
    if (saved.textAlign === 'left' || saved.textAlign === 'justify') textAlign.value = saved.textAlign;
    if (Number.isFinite(saved.brightness)) brightness.value = Math.min(1, Math.max(0.6, Number(saved.brightness)));
    traditional.value = !!saved.traditional;
    if (saved.fontFamily === 'default' || saved.fontFamily === 'serif' || saved.fontFamily === 'sans' || saved.fontFamily === 'custom') {
      fontFamily.value = saved.fontFamily;
    }
    customFontName.value = String(saved.customFontName || '');
    customFontData.value = String(saved.customFontData || '');
    if (Number.isFinite(saved.autoScrollSpeed)) autoScrollSpeed.value = Math.min(80, Math.max(10, Number(saved.autoScrollSpeed)));
    restoreCustomFont();
  } catch {
    // Preferences are optional.
  }
}

function persistPreferences() {
  try {
    localStorage.setItem('yz.learning.v2.reader.preferences.v1', JSON.stringify({
      theme: theme.value,
      fontSize: fontSize.value,
      lineHeight: lineHeight.value,
      letterSpacing: letterSpacing.value,
      pageWidth: pageWidth.value,
      comicZoom: comicZoom.value,
      textAlign: textAlign.value,
      brightness: brightness.value,
      traditional: traditional.value,
      fontFamily: fontFamily.value,
      customFontName: customFontName.value,
      customFontData: customFontData.value,
      autoScrollSpeed: autoScrollSpeed.value,
    }));
  } catch {
    // Preferences are optional.
  }
}

function applyAsset(asset: BuiltinBookAsset) {
  chapters.value = asset.chapters;
  sourceMeta.value = `${asset.source} · ${asset.license}`;
}

async function loadSourceChapter(index: number) {
  const chapter = chapters.value[index];
  if (!props.book.source || !chapter?.url || chapter.paragraphs.length) return;
  chapterLoading.value = true;
  chapterError.value = '';
  try {
    const response = await api.post<{
      title?: string;
      paragraphs: string[];
    }>('/learning/library/source/content', {
      ...(props.book.source.provider
        ? { sourceId: props.book.source.id }
        : { source: props.book.source }),
      book: {
        title: props.book.title,
        author: props.book.author,
        bookUrl: props.book.bookUrl,
        contentUrl: props.book.contentUrl,
        description: '',
      },
      chapterUrl: chapter.url,
    });
    if ('error' in response) throw new Error(response.error);
    const paragraphs = Array.isArray(response.data.paragraphs)
      ? response.data.paragraphs.map((paragraph) => String(paragraph || '').trim()).filter(Boolean)
      : [];
    if (!paragraphs.length) throw new Error('这一章没有提取到可阅读正文。');
    chapters.value = chapters.value.map((item, itemIndex) => itemIndex === index
      ? {
          ...item,
          ...(response.data.title && item.title === props.book.title ? { title: response.data.title } : {}),
          paragraphs,
        }
      : item);
  } catch (e) {
    chapterError.value = e instanceof Error ? e.message : '章节正文加载失败。';
  } finally {
    chapterLoading.value = false;
  }
}

async function loadBook() {
  loading.value = true;
  error.value = '';
  chapters.value = [];
  comicPages.value = [];
  chapterIndex.value = 0;
  try {
    if (props.book.readingMode === 'builtin') {
      const loader = props.book.assetKey ? BUILTIN_BOOK_LOADERS[props.book.assetKey] : null;
      if (!loader) throw new Error('这本书还没有可读取的内置正文。');
      const module = await loader();
      applyAsset(module.default);
    } else if (props.book.readingMode === 'import') {
      if (!props.book.importedBookId) throw new Error('本地书籍标识缺失。');
      const record = await getImportedBook(props.book.importedBookId);
      if (!record) throw new Error('本地书籍文件已不存在，请重新导入。');
      if (record.kind === 'comic' && record.comicPages?.length) {
        comicPages.value = record.comicPages;
        sourceMeta.value = `本地漫画 · ${record.comicPages.length} 页`;
      } else {
        chapters.value = record.parsedChapters;
        sourceMeta.value = `本地导入 · ${record.characterCount.toLocaleString()} 字`;
      }
    } else if (props.book.readingMode === 'source') {
      if (!props.book.source || !props.book.bookUrl) throw new Error('书源配置或书籍地址缺失。');
      const response = await api.post<{
        title: string;
        author: string;
        chapters: Array<{ title: string; url: string }>;
      }>('/learning/library/source/book', {
        ...(props.book.source.provider
          ? { sourceId: props.book.source.id }
          : { source: props.book.source }),
        book: {
          title: props.book.title,
          author: props.book.author,
          bookUrl: props.book.bookUrl,
          contentUrl: props.book.contentUrl,
          description: '',
        },
      });
      if ('error' in response) throw new Error(response.error);
      chapters.value = (response.data.chapters || []).map((chapter) => ({
        title: chapter.title,
        url: chapter.url,
        paragraphs: [],
      }));
      sourceMeta.value = `${props.book.source.name} · 应用内正文${/^http:\/\//i.test(props.book.source.url) ? ' · HTTP 不安全' : ''}`;
    } else if (props.book.readingMode === 'publication') {
      if (!props.book.publicationId) throw new Error('图书馆发布版本标识缺失。');
      const response = await api.get<{ snapshot: StoryLibraryBookSnapshot }>(
        `/plugin/novel-studio/library/publications/${encodeURIComponent(props.book.publicationId)}`,
      );
      if ('error' in response) throw new Error(response.error);
      const snapshot = response.data.snapshot;
      chapters.value = (snapshot.chapters || []).map((chapter) => ({
        title: chapter.title,
        paragraphs: chapter.content.split(/\n+/u).map((paragraph) => paragraph.trim()).filter(Boolean),
      }));
      sourceMeta.value = [
        '小说工作室发布版',
        `第 ${snapshot.publication.revision} 版`,
        snapshot.publication.visibility === 'public'
          ? '公开'
          : snapshot.publication.visibility === 'unlisted' ? '仅链接' : '私有',
      ].join(' · ');
    }
    if (!usesExternalReader.value && !chapters.value.length && !comicPages.value.length) {
      throw new Error('正文为空或章节解析失败。');
    }
    const progress = readReaderProgress(props.book.id);
    if (progress) {
      const total = comicPages.value.length || chapters.value.length;
      chapterIndex.value = Math.min(Math.max(0, progress.chapterIndex), Math.max(0, total - 1));
      restoreScrollRatio = Math.min(1, Math.max(0, progress.scrollRatio));
    }
    if (props.book.readingMode === 'source' && chapters.value.length) {
      await loadSourceChapter(chapterIndex.value);
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '书籍加载失败。';
  } finally {
    loading.value = false;
    await nextTick();
    restoreScroll();
  }
}

function restoreScroll() {
  if (!contentRef.value) return;
  contentRef.value.scrollTop = restoreScrollRatio * Math.max(0, contentRef.value.scrollHeight - contentRef.value.clientHeight);
  restoreScrollRatio = 0;
}

function selectChapter(index: number) {
  if (index < 0 || index >= chapters.value.length) return;
  readingSessionChars += (currentChapter.value?.paragraphs || []).join('').length;
  flushReadingStats();
  stopAutoScroll();
  autoScroll.value = false;
  chapterIndex.value = index;
  translationOpen.value = false;
  translatedParagraphs.value = [];
  translationError.value = '';
  chapterError.value = '';
  chaptersOpen.value = false;
  nextTick(() => {
    if (contentRef.value) contentRef.value.scrollTop = 0;
    saveReaderProgress(props.book.id, { chapterIndex: index, scrollRatio: 0 });
    scheduleCloudState(index, 0);
  });
  if (props.book.readingMode === 'source') void loadSourceChapter(index);
}

function goComicPage(index: number) {
  if (index < 0 || index >= comicPages.value.length) return;
  chapterIndex.value = index;
  nextTick(() => {
    saveReaderProgress(props.book.id, { chapterIndex: index, scrollRatio: 0 });
    scheduleCloudState(index, 0);
  });
}

function translationCacheKey(): string {
  return `yz.learning.v2.reader.translation.v1:${props.book.id}:${chapterIndex.value}`;
}

function restoreTranslationCache(): boolean {
  try {
    const value = JSON.parse(localStorage.getItem(translationCacheKey()) || '[]');
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
      translatedParagraphs.value = value;
      return value.length === (currentChapter.value?.paragraphs.length || 0);
    }
  } catch {
    // Cache is optional.
  }
  translatedParagraphs.value = [];
  return false;
}

async function toggleTranslation() {
  if (translationOpen.value) {
    translationOpen.value = false;
    return;
  }
  translationOpen.value = true;
  translationError.value = '';
  if (restoreTranslationCache()) return;
  const paragraphs = currentChapter.value?.paragraphs || [];
  if (!paragraphs.length) return;
  if (paragraphs.length > 30 || paragraphs.join('').length > 16_000) {
    translationError.value = '本章较长，将按段落分批对照的能力还在后续任务中。';
    return;
  }
  translationLoading.value = true;
  try {
    const response = await api.post<{ translations: string[] }>('/learning/library/translate', {
      paragraphs,
    });
    if ('error' in response) throw new Error(response.error);
    const translations = response.data.translations || [];
    if (translations.length !== paragraphs.length) throw new Error('对照译文数量不完整，请重试');
    translatedParagraphs.value = translations;
    try {
      localStorage.setItem(translationCacheKey(), JSON.stringify(translations));
    } catch {
      // Reading remains available without the cache.
    }
  } catch (e) {
    translationError.value = e instanceof Error ? e.message : '中文对照生成失败';
  } finally {
    translationLoading.value = false;
  }
}

function persistScroll() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!contentRef.value) return;
    const range = Math.max(1, contentRef.value.scrollHeight - contentRef.value.clientHeight);
    const ratio = contentRef.value.scrollTop / range;
    saveReaderProgress(props.book.id, {
      chapterIndex: chapterIndex.value,
      scrollRatio: ratio,
    });
    scheduleCloudState(chapterIndex.value, ratio);
  }, 180);
}

function setTheme(next: ReaderTheme) {
  theme.value = next;
  persistPreferences();
}

function adjustFont(delta: number) {
  fontSize.value = Math.min(26, Math.max(16, fontSize.value + delta));
  persistPreferences();
}

function adjustLineHeight(delta: number) {
  lineHeight.value = Math.min(2.5, Math.max(1.45, Math.round((lineHeight.value + delta) * 100) / 100));
  persistPreferences();
}

function adjustLetterSpacing(delta: number) {
  letterSpacing.value = Math.min(3, Math.max(0, Math.round((letterSpacing.value + delta) * 10) / 10));
  persistPreferences();
}

function resetReaderPreferences() {
  theme.value = 'paper';
  fontSize.value = 19;
  lineHeight.value = 1.95;
  letterSpacing.value = 0;
  pageWidth.value = 'standard';
  comicZoom.value = 100;
  textAlign.value = 'justify';
  brightness.value = 1;
  traditional.value = false;
  fontFamily.value = 'default';
  autoScroll.value = false;
  autoScrollSpeed.value = 30;
  stopAutoScroll();
  persistPreferences();
}

function annotatedParts(text: string): Array<{ text: string; gloss?: string }> {
  const annotations = [...props.book.annotations]
    .filter((annotation) => annotation.term && text.includes(annotation.term))
    .sort((a, b) => b.term.length - a.term.length);
  if (!annotations.length) return [{ text }];
  const terms = annotations.map((annotation) => annotation.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const matcher = new RegExp(`(${terms.join('|')})`, 'g');
  return text.split(matcher).filter(Boolean).map((part) => ({
    text: part,
    gloss: annotations.find((annotation) => annotation.term === part)?.gloss,
  }));
}

function closeReader() {
  emit('close');
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (settingsOpen.value) settingsOpen.value = false;
    else if (notesOpen.value) notesOpen.value = false;
    else if (chaptersOpen.value) chaptersOpen.value = false;
    else closeReader();
    return;
  }
  if (event.key === 'ArrowLeft' && !event.metaKey && !event.ctrlKey) {
    if (isComic.value) goComicPage(chapterIndex.value - 1);
    else selectChapter(chapterIndex.value - 1);
  }
  if (event.key === 'ArrowRight' && !event.metaKey && !event.ctrlKey) {
    if (isComic.value) goComicPage(chapterIndex.value + 1);
    else selectChapter(chapterIndex.value + 1);
  }
}

watch(() => props.book.id, () => void loadBook());

onMounted(() => {
  bodyOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  restorePreferences();
  window.addEventListener('keydown', onKeydown);
  if (props.book.readingMode === 'publication' || props.book.readingMode === 'source') {
    // 已发布快照/规则书源：正文走外部/远端通道，不额外请求标注/云同步
    void loadBook();
  } else {
    void loadBook().then(() => syncCloudReadingState());
    void loadReadingAnnotations();
    void loadBookmarks();
    void loadReadingStats();
    void api.put(`/learning/reading/book-meta/${encodeURIComponent(props.book.id)}`, {
      sourceKind: props.book.readingMode,
      sourceUri: props.book.url || null,
      readonly: true,
    }).catch(() => { /* 离线忽略 */ });
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  if (saveTimer) clearTimeout(saveTimer);
  if (cloudSaveTimer) clearTimeout(cloudSaveTimer);
  stopAutoScroll();
  flushReadingStats();
  document.body.style.overflow = bodyOverflow;
});
</script>

<template>
  <section
    class="learning-book-reader"
    :class="[`theme-${theme}`, { 'external-mode': usesExternalReader }]"
    :style="readerStyle"
    role="dialog"
    aria-modal="true"
    :aria-label="`${book.title}阅读器`"
  >
    <header class="lbr-head">
      <button type="button" class="lbr-back" aria-label="返回图书馆" @click="closeReader">
        <ChevronLeft :size="18" /><span>返回书架</span>
      </button>
      <div class="lbr-title">
        <strong>{{ book.title }}</strong>
        <span>{{ book.author }}<template v-if="currentChapter"> · {{ currentChapter.title }}</template></span>
      </div>
      <div class="lbr-head-actions">
        <template v-if="!usesExternalReader">
          <button v-if="!isComic" type="button" :aria-label="chaptersOpen ? '关闭目录' : '打开目录'" @click="chaptersOpen = !chaptersOpen">
            <List :size="17" />
          </button>
          <button type="button" aria-label="阅读设置" :aria-expanded="settingsOpen" @click="settingsOpen = !settingsOpen">
            <SlidersHorizontal :size="17" /><span>设置</span>
          </button>
          <button type="button" :aria-label="notesOpen ? '关闭注释' : '打开注释'" :aria-pressed="notesOpen" @click="notesOpen = !notesOpen">
            <NotebookText :size="17" /><span>注释</span>
          </button>
          <button
            v-if="canTranslate"
            type="button"
            aria-label="切换简体中文对照"
            :aria-pressed="translationOpen"
            :disabled="translationLoading"
            @click="toggleTranslation"
          >
            <LoaderCircle v-if="translationLoading" class="lbr-spin" :size="17" />
            <Languages v-else :size="17" /><span>中文</span>
          </button>
          <button type="button" aria-label="加入知识库" @click="openKbPicker">
            <Library :size="17" /><span>加入知识库</span>
          </button>
        </template>
        <button type="button" aria-label="关闭阅读器" @click="closeReader"><X :size="18" /></button>
      </div>
    </header>

    <div v-if="loading" class="lbr-state" aria-live="polite">
      <span class="lbr-loader"></span>
      <b>正在打开《{{ book.title }}》</b>
      <p>正文和阅读进度都在本机处理。</p>
    </div>

    <div v-else-if="error" class="lbr-state lbr-error" role="alert">
      <BookOpen :size="30" />
      <b>这本书暂时打不开</b>
      <p>{{ error }}</p>
      <button type="button" @click="loadBook">重新加载</button>
    </div>

    <BrowserPanel
      v-else-if="usesExternalReader && book.url"
      :scope="`learning-reader:${book.id}`"
      :initial-url="book.url"
      reader-mode
    />

    <div v-else-if="isComic" class="lbr-comic-body">
      <main class="lbr-comic-stage" data-reader-content>
        <img
          v-if="currentComicPage"
          :src="currentComicPage"
          :alt="`${book.title} 第 ${chapterIndex + 1} 页`"
          class="lbr-comic-page"
        />
        <div v-else class="lbr-state">
          <BookOpen :size="30" />
          <b>漫画页面为空</b>
          <p>请重新导入图片并按页码顺序命名。</p>
        </div>
      </main>
      <footer class="lbr-comic-footer">
        <button type="button" :disabled="chapterIndex <= 0" @click="goComicPage(chapterIndex - 1)">
          <ChevronLeft :size="17" />上一页
        </button>
        <span>{{ chapterIndex + 1 }} / {{ comicPages.length }} · {{ progressPercent }}%</span>
        <button type="button" :disabled="chapterIndex >= comicPages.length - 1" @click="goComicPage(chapterIndex + 1)">
          下一页<ChevronRight :size="17" />
        </button>
      </footer>
    </div>

    <div v-else class="lbr-body" :class="{ 'chapters-closed': !chaptersOpen, 'notes-closed': !notesOpen }">
      <aside class="lbr-chapters" :class="{ open: chaptersOpen }" data-reader-chapters>
        <header>
          <span>目录</span>
          <b>{{ chapters.length }} 章</b>
          <button type="button" aria-label="关闭目录" @click="chaptersOpen = false"><X :size="16" /></button>
        </header>
        <nav aria-label="章节目录">
          <button
            v-for="(chapter, index) in chapters"
            :key="`${index}-${chapter.title}`"
            type="button"
            :class="{ active: index === chapterIndex }"
            :aria-current="index === chapterIndex ? 'page' : undefined"
            @click="selectChapter(index)"
          >
            <small>{{ String(index + 1).padStart(3, '0') }}</small>
            <span>{{ chapter.title }}</span>
          </button>
        </nav>
      </aside>

      <main ref="contentRef" class="lbr-content" data-reader-content @scroll.passive="persistScroll" @mouseup="onSelectText" @touchend="onSelectText">
        <article class="lbr-paper">
          <header>
            <span>{{ progressPercent }}% · {{ sourceMeta }}</span>
            <h1>{{ currentChapter?.title }}</h1>
            <p>{{ book.title }} · {{ book.author }}</p>
          </header>
          <div class="lbr-copy">
            <div v-if="chapterLoading" class="lbr-chapter-state" role="status">
              <LoaderCircle class="lbr-spin" :size="20" />
              <span>正在加载本章正文…</span>
            </div>
            <div v-else-if="chapterError" class="lbr-chapter-state error" role="alert">
              <b>本章暂时打不开</b>
              <span>{{ chapterError }}</span>
              <button type="button" @click="loadSourceChapter(chapterIndex)">重试本章</button>
            </div>
            <template v-for="(paragraph, index) in currentChapter?.paragraphs" :key="index">
              <p
                :data-para-index="index"
                :class="{ 'lbr-locate-hit': locateQuote && displayParagraph(paragraph).includes(locateQuote) }"
              >
                <template v-for="(part, partIndex) in annotatedParts(displayParagraph(paragraph))" :key="partIndex">
                  <abbr v-if="part.gloss" :title="part.gloss" tabindex="0">{{ part.text }}</abbr>
                  <template v-else>{{ part.text }}</template>
                </template>
              </p>
              <p v-if="translationOpen && translatedParagraphs[index]" class="lbr-translation">
                <b>中</b><span>{{ translatedParagraphs[index] }}</span>
              </p>
            </template>
            <p v-if="translationLoading" class="lbr-translation loading" role="status">正在生成简体中文对照…</p>
            <p v-else-if="translationError" class="lbr-translation error" role="alert">{{ translationError }}</p>
            <div v-if="selectionWord" class="lbr-dict-popup" data-dict-popup>
              <header>
                <b>{{ selectionWord }}</b>
                <button type="button" aria-label="关闭划词查询" @click="selectionWord = ''"><X :size="14" /></button>
              </header>
              <div v-if="dictionaryLoading" class="lbr-dict-hint">查询中…</div>
              <div v-else-if="dictionaryEntries.length" class="lbr-dict-entries">
                <div v-for="(entry, index) in dictionaryEntries" :key="index">
                  <p>{{ entry.definition }}</p>
                  <small>{{ entry.dictionaryName }}</small>
                </div>
              </div>
              <div v-else-if="dictionaryQueried" class="lbr-dict-hint">离线词典未命中（可在书源/词典导入 MDX 或 StarDict）</div>
              <textarea v-model="annotationNote" class="lbr-dict-note" rows="2" placeholder="批注（可选）" data-annotation-note />
              <div class="lbr-dict-actions">
                <button type="button" data-dict-collect @click="collectSelectedWord">收词到生词本</button>
                <button type="button" data-annotation-save :disabled="annotationBusy" @click="createAnnotationFromSelection">划线标注</button>
              </div>
            </div>
          </div>
          <footer>
            <button type="button" :disabled="chapterIndex <= 0 || chapterLoading" @click="selectChapter(chapterIndex - 1)">
              <ChevronLeft :size="16" />上一章
            </button>
            <span>{{ chapterIndex + 1 }} / {{ chapters.length }}</span>
            <button type="button" :disabled="chapterIndex >= chapters.length - 1 || chapterLoading" @click="selectChapter(chapterIndex + 1)">
              下一章<ChevronRight :size="16" />
            </button>
          </footer>
        </article>
      </main>

      <aside class="lbr-notes" :class="{ open: notesOpen }" aria-label="阅读注释">
        <header>
          <span>注释与阅读边界</span>
          <button type="button" aria-label="关闭注释" @click="notesOpen = false"><X :size="16" /></button>
        </header>
        <div class="lbr-notes-scroll">
          <p>{{ book.license }}</p>
          <dl>
            <div v-for="annotation in book.annotations" :key="annotation.term">
              <dt>{{ annotation.term }}</dt>
              <dd>{{ annotation.gloss }}</dd>
            </div>
          </dl>
          <section v-if="readingAnnotations.length" class="lbr-user-annotations" data-reader-annotations>
            <h4>我的标注</h4>
            <div v-for="item in readingAnnotations" :key="item.id" class="lbr-user-annotation">
              <blockquote>{{ item.quote }}</blockquote>
              <p v-if="item.note">{{ item.note }}</p>
              <div class="lbr-user-annotation-actions">
                <button type="button" data-annotation-locate @click="locateAnnotation(item)">定位</button>
                <button type="button" @click="promoteAnnotation(item)">沉淀到笔记</button>
                <button type="button" @click="removeAnnotation(item)">删除</button>
              </div>
            </div>
          </section>

          <section class="lbr-bookmarks" data-reader-bookmarks>
            <h4>书签</h4>
            <div class="lbr-bookmark-form">
              <input v-model="bookmarkNote" type="text" maxlength="200" placeholder="书签备注（可选）" data-bookmark-note />
              <input v-model="bookmarkColor" type="color" aria-label="书签颜色" data-bookmark-color />
              <button type="button" data-bookmark-add :disabled="bookmarkBusy" @click="addBookmark">
                <Bookmark :size="14" />加书签
              </button>
            </div>
            <input v-model="bookmarkQuery" type="search" placeholder="搜索书签备注" data-bookmark-search @input="loadBookmarks" />
            <div v-if="readingBookmarks.length" class="lbr-bookmark-list">
              <div v-for="item in readingBookmarks" :key="item.id" class="lbr-bookmark-item">
                <i :style="{ background: item.color || '#2563eb' }"></i>
                <button type="button" class="lbr-bookmark-jump" @click="jumpBookmark(item)">
                  <b>第 {{ item.chapterIndex + 1 }} 章</b>
                  <span>{{ item.note || '（无备注）' }}</span>
                </button>
                <button type="button" aria-label="删除书签" @click="removeBookmark(item)">删除</button>
              </div>
            </div>
            <p v-else class="lbr-dict-hint">还没有书签</p>
          </section>

          <section class="lbr-reading-stats" data-reader-stats>
            <h4>阅读统计 · 近 30 天</h4>
            <div class="lbr-stats-heat">
              <i
                v-for="d in readingStats"
                :key="d.date"
                :title="`${d.date} · ${Math.round(d.seconds / 60)} 分钟`"
                :style="{ opacity: d.seconds ? Math.min(1, 0.25 + d.seconds / 1800) : 0.12 }"
              ></i>
            </div>
          </section>
          <small v-if="cloudSyncNote">{{ cloudSyncNote }}</small>
          <small>{{ sourceMeta }} · 只读来源</small>
        </div>
      </aside>
      <button
        v-if="notesOpen"
        type="button"
        class="lbr-notes-mask"
        aria-label="关闭注释"
        @click="notesOpen = false"
      />
    </div>

    <button
      v-if="settingsOpen"
      type="button"
      class="lbr-settings-mask"
      aria-label="关闭阅读设置"
      @click="settingsOpen = false"
    />
    <aside v-if="settingsOpen" class="lbr-settings" aria-label="阅读设置">
      <header>
        <div><span>阅读设置</span><small>自动保存在本机</small></div>
        <button type="button" aria-label="关闭阅读设置" @click="settingsOpen = false"><X :size="17" /></button>
      </header>
      <div class="lbr-settings-scroll">
        <section>
          <h3>阅读背景</h3>
          <div class="lbr-theme-grid">
            <button
              v-for="item in READER_THEMES"
              :key="item.key"
              type="button"
              :class="{ active: theme === item.key }"
              :aria-pressed="theme === item.key"
              @click="setTheme(item.key)"
            >
              <i :data-reader-theme="item.key"></i>
              <span>{{ item.label }}</span>
              <small>{{ item.hint }}</small>
            </button>
          </div>
        </section>
        <section class="lbr-mode-actions">
          <button type="button" :class="{ active: theme === 'green' }" @click="setTheme('green')">护眼模式</button>
          <button type="button" :class="{ active: theme === 'lights-off' }" @click="setTheme('lights-off')">关灯模式</button>
        </section>
        <template v-if="!isComic">
          <section>
            <div class="lbr-setting-head"><h3>字号</h3><b>{{ fontSize }} px</b></div>
            <input v-model.number="fontSize" type="range" min="16" max="30" step="1" @change="persistPreferences" />
          </section>
          <section>
            <div class="lbr-setting-head"><h3>行距</h3><b>{{ lineHeight.toFixed(2) }}</b></div>
            <input v-model.number="lineHeight" type="range" min="1.45" max="2.5" step="0.05" @change="persistPreferences" />
          </section>
          <section>
            <div class="lbr-setting-head"><h3>字间距</h3><b>{{ letterSpacing.toFixed(1) }} px</b></div>
            <input v-model.number="letterSpacing" type="range" min="0" max="3" step="0.1" @change="persistPreferences" />
          </section>
          <section>
            <h3>字体</h3>
            <div class="lbr-width-options">
              <button type="button" :class="{ active: fontFamily === 'default' }" data-font-family="default" @click="fontFamily = 'default'; persistPreferences()">默认</button>
              <button type="button" :class="{ active: fontFamily === 'serif' }" data-font-family="serif" @click="fontFamily = 'serif'; persistPreferences()">宋体</button>
              <button type="button" :class="{ active: fontFamily === 'sans' }" data-font-family="sans" @click="fontFamily = 'sans'; persistPreferences()">黑体</button>
              <button type="button" :class="{ active: fontFamily === 'custom' }" data-font-family="custom" @click="fontFamily = 'custom'; persistPreferences()">导入字体</button>
            </div>
            <label class="lbr-font-upload">
              <input type="file" accept=".ttf,.otf,font/ttf,font/otf" data-font-upload @change="onPickCustomFont" />
              <span>{{ customFontName ? `已选：${customFontName}` : '选择 TTF / OTF 字体文件（≤1.5MB）' }}</span>
            </label>
          </section>
          <section>
            <h3>对齐与亮度</h3>
            <div class="lbr-width-options">
              <button type="button" :class="{ active: textAlign === 'left' }" data-text-align="left" @click="textAlign = 'left'; persistPreferences()">左对齐</button>
              <button type="button" :class="{ active: textAlign === 'justify' }" data-text-align="justify" @click="textAlign = 'justify'; persistPreferences()">两端对齐</button>
            </div>
            <div class="lbr-setting-head"><h3>亮度</h3><b>{{ Math.round(brightness * 100) }}%</b></div>
            <input v-model.number="brightness" type="range" min="0.6" max="1" step="0.05" data-reader-brightness @change="persistPreferences" />
            <label class="lbr-toggle-row">
              <input v-model="traditional" type="checkbox" data-reader-traditional @change="persistPreferences" />
              简繁转换（仅影响显示，不改原文）
            </label>
          </section>
          <section>
            <div class="lbr-setting-head">
              <h3>自动滚动</h3>
              <button type="button" class="lbr-autoscroll-btn" data-reader-autoscroll @click="toggleAutoScroll">
                <Pause v-if="autoScroll" :size="14" /><Play v-else :size="14" />{{ autoScroll ? '暂停' : '开始' }}
              </button>
            </div>
            <input v-model.number="autoScrollSpeed" type="range" min="10" max="80" step="5" data-autoscroll-speed @change="persistPreferences" />
            <small class="lbr-dict-hint">速度 {{ autoScrollSpeed }} px/s；翻章自动停止。</small>
          </section>
        </template>
        <section>
          <h3>{{ isComic ? '画面宽度' : '正文页宽' }}</h3>
          <div class="lbr-width-options">
            <button type="button" :class="{ active: pageWidth === 'narrow' }" @click="pageWidth = 'narrow'; persistPreferences()">窄</button>
            <button type="button" :class="{ active: pageWidth === 'standard' }" @click="pageWidth = 'standard'; persistPreferences()">标准</button>
            <button type="button" :class="{ active: pageWidth === 'wide' }" @click="pageWidth = 'wide'; persistPreferences()">宽</button>
          </div>
        </section>
        <section v-if="isComic">
          <div class="lbr-setting-head"><h3>画面缩放</h3><b>{{ comicZoom }}%</b></div>
          <input v-model.number="comicZoom" type="range" min="70" max="180" step="5" @change="persistPreferences" />
        </section>
        <button type="button" class="lbr-settings-reset" @click="resetReaderPreferences">
          <RotateCcw :size="15" />恢复默认阅读设置
        </button>
      </div>
    </aside>

    <el-dialog v-model="kbPickerOpen" title="加入知识库问答" width="440px" append-to="body">
      <p class="lbr-kb-hint">把《{{ book.title }}》的章节导入知识库，之后可在知识库里对它做语义检索与带出处问答。</p>
      <el-select v-model="selectedKbId" placeholder="选择目标知识库" :loading="kbLoading" style="width: 100%">
        <el-option v-for="kb in kbList" :key="kb.id" :label="kb.name" :value="kb.id" />
      </el-select>
      <p v-if="!kbLoading && !kbList.length" class="lbr-kb-hint">还没有知识库，请先到「知识」页新建一个。</p>
      <p v-if="kbImportNote" class="lbr-kb-note">{{ kbImportNote }}</p>
      <template #footer>
        <el-button @click="kbPickerOpen = false">关闭</el-button>
        <el-button type="primary" :loading="kbImporting" :disabled="!selectedKbId" @click="confirmKbImport">开始导入</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped src="./learning-book-reader.css"></style>
<style scoped>
.lbr-kb-hint { margin: 0 0 10px; font-size: 12.5px; line-height: 1.6; color: var(--color-text-secondary, #888); }
.lbr-kb-note { margin: 10px 0 0; font-size: 12.5px; line-height: 1.6; color: var(--el-color-primary); }
.lbr-dict-popup {
  margin: 14px 0 0;
  padding: 12px;
  border: 1px solid var(--color-border, #d6dae0);
  border-radius: 10px;
  background: var(--lv2-card, #fff);
  font-size: 13px;
  line-height: 1.6;
}
.lbr-dict-popup header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.lbr-dict-popup header button { border: 0; background: transparent; cursor: pointer; color: inherit; }
.lbr-dict-entries p { margin: 0 0 4px; white-space: pre-wrap; }
.lbr-dict-entries small { color: var(--color-text-tertiary, #6b7280); }
.lbr-dict-hint { color: var(--color-text-tertiary, #6b7280); font-size: 12px; }
.lbr-dict-note {
  width: 100%;
  margin-top: 8px;
  padding: 6px 8px;
  border: 1px solid var(--color-border, #d6dae0);
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  resize: vertical;
}
.lbr-dict-actions { display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
.lbr-dict-actions button,
.lbr-user-annotation-actions button {
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--color-border, #d6dae0);
  border-radius: 8px;
  background: var(--lv2-card, #fff);
  color: inherit;
  cursor: pointer;
  font-size: 12px;
}
.lbr-user-annotations { margin-top: 14px; }
.lbr-user-annotations h4 { margin: 0 0 8px; font-size: 13px; }
.lbr-user-annotation { padding: 8px; margin-bottom: 8px; border-radius: 8px; background: rgba(148, 163, 184, .12); }
.lbr-user-annotation blockquote { margin: 0 0 4px; padding-left: 8px; border-left: 3px solid var(--color-primary, #2563eb); font-size: 12.5px; }
.lbr-user-annotation p { margin: 0 0 6px; font-size: 12.5px; }
.lbr-user-annotation-actions { display: flex; gap: 6px; }
</style>
