import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const WORKBENCH = readFileSync(resolve(__dirname, 'NovelWorkbench.vue'), 'utf8');
const LIBRARY = readFileSync(resolve(__dirname, '../components/novel/NovelLibraryView.vue'), 'utf8');
const PICKER = readFileSync(resolve(__dirname, '../components/novel/NovelLibraryPicker.vue'), 'utf8');
const PUBLISH = readFileSync(resolve(__dirname, '../components/novel/NovelPublishDialog.vue'), 'utf8');
const PROJECT = readFileSync(resolve(__dirname, '../components/novel/NovelProjectView.vue'), 'utf8');
const READER = readFileSync(resolve(__dirname, '../components/novel/NovelFoundationReader.vue'), 'utf8');
const ASSISTANT = readFileSync(resolve(__dirname, '../components/novel/NovelAssistantPanel.vue'), 'utf8');
const ADAPT = readFileSync(resolve(__dirname, '../components/novel/NovelAdaptDialog.vue'), 'utf8');
const AI_ENTRY = readFileSync(resolve(__dirname, '../components/novel/NovelAiEntry.vue'), 'utf8');
const CSS = readFileSync(resolve(__dirname, '../components/novel/novel.css'), 'utf8');
const MOBILE = readFileSync(resolve(__dirname, '../../../../build/mobile.catalog.json'), 'utf8');

describe('NovelWorkbench', () => {
  it('connects the real project and chapter APIs with optimistic revisions', () => {
    expect(WORKBENCH).toContain("'/plugin/novel-studio/projects'");
    expect(WORKBENCH).toContain('/chapters/');
    expect(WORKBENCH).toContain('/plugin/novel-studio/projects/from-library');
    expect(WORKBENCH).toContain('/plugin/novel-studio/projects/from-example');
    expect(WORKBENCH).toContain('/publications');
    expect(WORKBENCH).toContain('/plugin/novel-studio/library/public');
    expect(WORKBENCH).toContain('LearningBookReader');
    expect(WORKBENCH).toContain('expectedRevision: project.revision');
    expect(WORKBENCH).toContain('版本冲突');
    expect(WORKBENCH).toContain('saveNovelDraft');
    expect(WORKBENCH).toContain('serverState');
    expect(WORKBENCH).toContain('NovelConflictDialog');
    expect(WORKBENCH).toContain('/versions');
    expect(WORKBENCH).toContain('saveProjectPatch');
    expect(PROJECT).toContain('NovelMemorySheet');
    expect(PROJECT).toContain('NovelReviewSheet');
    expect(PROJECT).toContain('NovelHistorySheet');
    expect(PROJECT).toContain('NovelPublicationSheet');
    expect(PROJECT).toContain('move-chapter');
    expect(LIBRARY).toContain("emit('delete'");
    expect(PUBLISH).toContain('coverAssetId');
    expect(LIBRARY).toContain("emit('import')");
    expect(LIBRARY).toContain('默认案例');
    expect(PICKER).toContain('BUILTIN_BOOK_LOADERS');
    expect(PICKER).toContain("usageMode: candidate.usageMode");
    expect(PUBLISH).toContain('rightsDeclaration');
    expect(PUBLISH).toContain('我确认作品及来源声明真实');
  });

  it('uses the app design token layer and has a mobile writing dock', () => {
    expect(PROJECT).toContain('novel-mobile-dock');
    expect(PROJECT).toContain('NovelGenerateSheet');
    expect(PROJECT).toContain("emit('generated'");
    expect(WORKBENCH).toContain('@generated');
    expect(LIBRARY).toContain("emit('open-public'");
    expect(CSS).toContain('novel-public-card');
    expect(CSS).toContain('var(--color-primary)');
    expect(CSS).toContain('var(--radius-card)');
    expect(CSS).toContain('env(safe-area-inset-bottom)');
    expect(CSS).toContain('min-height: 48px');
    expect(CSS).toContain('transform: translateY(calc(100% + 20px))');
  });

  it('enters an immersive mobile writing shell without the global top bar or tab bar', () => {
    expect(PROJECT).toContain("document.body.classList.add('novel-writing-active')");
    expect(PROJECT).toContain("document.body.classList.remove('novel-writing-active')");
    expect(CSS).toContain('body.novel-writing-active .tab-bar');
    expect(CSS).toContain('body.novel-writing-active .platform-mobile .mobile-topbar');
    expect(CSS).toContain('body.novel-writing-active .platform-mobile .main-content');
  });

  it('links the learning library foundations into the studio', () => {
    expect(WORKBENCH).toContain("'/plugin/novel-studio/foundations'");
    expect(WORKBENCH).toContain('/foundations/${encodeURIComponent(book.libraryBookId)}/projects');
    expect(WORKBENCH).toContain('NovelFoundationReader');
    expect(LIBRARY).toContain("emit('read-foundation'");
    expect(LIBRARY).toContain("emit('adapt-foundation'");
    expect(LIBRARY).toContain('平台底本');
    expect(CSS).toContain('novel-foundation-card');
  });

  it('loads the foundation shelf through the real server route', () => {
    expect(WORKBENCH).toContain("'/plugin/novel-studio/foundations'");
    expect(WORKBENCH).toContain('loadFoundations()');
    expect(WORKBENCH).toContain(':foundations="foundations"');
  });

  it('renders the foundation reader inline instead of a modal', () => {
    expect(READER).not.toContain('novel-sheet-mask');
    expect(READER).toContain('novel-reader-toc');
    expect(READER).toContain('novel-reader-page');
    expect(READER).toContain('novel-reader-side');
    expect(READER).toContain("emit('back'");
    expect(CSS).toContain('.novel-reader-body');
    expect(CSS).toContain('.novel-foundation-filters');
  });

  it('gives the AI lead its own layout instead of reusing the human one', () => {
    expect(WORKBENCH).toContain('is-lead-');
    expect(WORKBENCH).toContain('NovelAssistantPanel');
    expect(WORKBENCH).toContain('leadOf(\'novel\')');
    expect(WORKBENCH).toContain('setLead(\'novel\'');
    expect(CSS).toContain('.novel-root.is-lead-ai');
    expect(CSS).toContain('grid-template-columns: minmax(0, 1fr) clamp(380px, 34%, 460px)');
    expect(CSS).toContain('.novel-lead-doc.is-drawer');
    expect(ASSISTANT).toContain('ChatInputArea');
    expect(WORKBENCH).toContain('NovelAiEntry');
    expect(ASSISTANT).toContain("emit('takeover')");
  });

  it('keeps the shelf full width in both leads and never clips the foundation grid', () => {
    // ★ 实测回归：AI 主导曾把作品库压成 320px 窄缝、底本卡片竖排挤成一条。
    expect(CSS).toContain('.novel-lead-body');
    expect(CSS).toContain('grid-column: 1 / -1');
    const gridRule = CSS.slice(CSS.indexOf('.novel-foundation-grid {'));
    expect(gridRule.slice(0, gridRule.indexOf('}'))).not.toContain('max-height');
  });

  it('uses a compact horizontally scrollable foundation shelf and an opaque adapt dialog', () => {
    // ★ 实测回归：宽高卡片 + 半透明弹窗导致文字重叠，桌面截图里完全不可用。
    expect(CSS).toContain('.novel-foundation-grid');
    expect(CSS).toContain('overflow-x: auto');
    expect(CSS).toContain('scrollbar-width: none');
    expect(LIBRARY).toContain('onFoundationWheel');
    expect(LIBRARY).toContain('novel-mini-button');
    expect(ADAPT).toContain('.nad-dialog');
    expect(ADAPT).toContain('background: var(--color-surface)');
  });

  it('gives the AI lead a distinct entry screen instead of the human library', () => {
    // ★ 实测回归：AI/人工入口曾完全一样，都是作品库网格。
    expect(WORKBENCH).toContain('NovelAiEntry');
    expect(WORKBENCH).toContain("!activeProject && lead === 'ai'");
    expect(AI_ENTRY).toContain('ChatMessageList');
    expect(AI_ENTRY).toContain('ChatInputArea');
    expect(AI_ENTRY).toContain('nai-side');
  });

  it('is included in the mobile mode and plugin catalogs', () => {    expect(MOBILE).toContain('"novel"');
    expect(MOBILE).toContain('"novel-studio"');
  });

  it('lays the writing desk out as directory | editor | live assistant, both side panes adjustable', () => {
    // ★ 实测回归：右栏曾是静态卡片列表，模型改的正文根本看不到；目录折叠按钮也另画了一套。
    expect(PROJECT).toContain('NovelAssistantPanel');
    expect(PROJECT).toContain('class="novel-chat-pane"');
    expect(PROJECT).toContain('novel-assistant-resizer');
    expect(PROJECT).toContain('novel-assistant-reopen');
    expect(PROJECT).toContain('startResize');
    expect(PROJECT).toContain('assistantCollapsed');
    expect(PROJECT).toContain('assistantWidth');
    // 折叠状态与全站侧栏同源 + 同一套 Element Plus Fold 图标
    expect(PROJECT).toContain("from '../../composables/useSidebarState'");
    expect(PROJECT).toContain('useSidebarState()');
    expect(PROJECT).toContain("from '@element-plus/icons-vue'");
    // 三栏顺序：目录 → 编辑器 → 助手
    const body = PROJECT.slice(PROJECT.indexOf('class="novel-workspace-body"'));
    expect(body.indexOf('class="novel-directory"')).toBeLessThan(body.indexOf('class="novel-editor"'));
    expect(body.indexOf('class="novel-editor"')).toBeLessThan(body.indexOf('class="novel-chat-pane"'));
  });

  it('keeps the seven sheet flags wired (regression: three-column refactor dropped them)', () => {
    for (const flag of [
      'assistantOpen',
      'memoryOpen',
      'reviewOpen',
      'historyOpen',
      'generateOpen',
      'publicationOpen',
    ]) {
      expect(PROJECT).toContain(`const ${flag} = ref(false)`);
    }
    expect(PROJECT).toContain(':open="generateOpen"');
    expect(PROJECT).toContain(':open="memoryOpen"');
    expect(PROJECT).toContain(':open="publicationOpen"');
    expect(PROJECT).toContain(':open="reviewOpen"');
    expect(PROJECT).toContain(':open="historyOpen"');
    expect(CSS).toContain('.novel-chat-pane');
    expect(CSS).toContain('cursor: col-resize');
  });
});
