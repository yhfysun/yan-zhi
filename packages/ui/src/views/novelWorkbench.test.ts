import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const WORKBENCH = readFileSync(resolve(__dirname, 'NovelWorkbench.vue'), 'utf8');
const LIBRARY = readFileSync(resolve(__dirname, '../components/novel/NovelLibraryView.vue'), 'utf8');
const PICKER = readFileSync(resolve(__dirname, '../components/novel/NovelLibraryPicker.vue'), 'utf8');
const PUBLISH = readFileSync(resolve(__dirname, '../components/novel/NovelPublishDialog.vue'), 'utf8');
const PROJECT = readFileSync(resolve(__dirname, '../components/novel/NovelProjectView.vue'), 'utf8');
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

  it('is included in the mobile mode and plugin catalogs', () => {    expect(MOBILE).toContain('"novel"');
    expect(MOBILE).toContain('"novel-studio"');
  });
});
