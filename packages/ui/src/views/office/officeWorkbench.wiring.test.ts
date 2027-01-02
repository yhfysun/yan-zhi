// P2 办公工作台守门测试（2026-11-02）
//   ① /office 路由 + 顶栏入口 + 状态栏 AI/人工同步；
//   ② 三栏骨架与人工模式（右栏收窄、发送入口消失）；
//   ③ 工作区树对「绝对 relPath」的处理（服务端非递归 tree 的既定口径）；
//   ④ 后端 office 接口与 Python 脚本仍在，且路径必须过允许根守卫。
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(__dirname, '../../../../..');
const readRepo = (p: string) => readFileSync(resolve(REPO, p), 'utf8');
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const ROUTER = strip(readRepo('packages/ui/src/router/index.ts'));
const APP = strip(readRepo('packages/ui/src/App.vue'));
const TOPBAR = strip(readRepo('packages/ui/src/components/WebTopBar.vue'));
const STATUSBAR = strip(readRepo('packages/ui/src/components/AppStatusBar.vue'));
const WORKBENCH = strip(readRepo('packages/ui/src/views/office/OfficeWorkbench.vue'));
const OFFICE_AI = strip(readRepo('packages/ui/src/components/office/OfficeAiSidebar.vue'));
const PET_SETTINGS = strip(readRepo('packages/ui/src/views/PetSettings.vue'));
const SETTINGS = strip(readRepo('packages/ui/src/views/Settings.vue'));
const TREE = strip(readRepo('packages/ui/src/components/office/WorkspaceFileTree.vue'));
const DOCVIEW = strip(readRepo('packages/ui/src/components/office/OfficeDocumentView.vue'));
const WS_FILES = strip(readRepo('packages/ui/src/composables/office/useWorkspaceFiles.ts'));
const OFFICE_ROUTE = strip(readRepo('apps/server/src/routes/office.ts'));
const ALLOWED = strip(readRepo('apps/server/src/services/allowed-roots.ts'));
const CHAT_CSS = readRepo('packages/ui/src/views/chat.css');

describe('P2-1 办公工作台骨架', () => {
  it('/office 路由存在且归属 office 模式', () => {
    expect(ROUTER).toMatch(/path: '\/office'/);
    expect(ROUTER).toMatch(/office-workbench/);
    expect(ROUTER).toMatch(/'\/office': 'office'/);
    expect(ROUTER).toMatch(/path: '\/office'[\s\S]*mobilePageShell: true/);
  });

  it('不再单独出「工作台」入口；AI/人工由顶部切换，旧悬浮入口默认隐藏', () => {
    expect(TOPBAR).not.toMatch(/to="\/office"/);
    const CHAT = strip(readRepo('packages/ui/src/views/Chat.vue'));
    expect(CHAT).toMatch(/<LeadToggle/);
    expect(CHAT).toMatch(/mode="office"/);
    expect(CHAT).toMatch(/onOfficeLead/);
    expect(TOPBAR).toMatch(/<WorkspaceModeSwitch/);
  });

  it('三栏：文件树 / 画布；AI 形态就是聊天页', () => {
    expect(WORKBENCH).toMatch(/<WorkspaceFileTree/);
    expect(WORKBENCH).toMatch(/<OfficeDocumentView/);
    expect(WORKBENCH).toMatch(/<FilePreview/);
    expect(WORKBENCH).toMatch(/<LeadToggle/);
    // 工作台不再内嵌聊天：AI = /chat，人工 = 这里
    expect(WORKBENCH).not.toMatch(/<ChatMessageList \/>/);
    expect(WORKBENCH).not.toMatch(/<ChatInputArea \/>/);
  });

  it('办公 AI 侧栏保留完整空间/子目录/任务树，并支持调整最近任务高度', () => {
    const CHAT = strip(readRepo('packages/ui/src/views/Chat.vue'));
    expect(OFFICE_AI).toMatch(/<ChatSidebar/);
    expect(OFFICE_AI).toMatch(/\.oai-directory/);
    expect(OFFICE_AI).not.toMatch(/class="oai-conv"/);
    expect(CHAT).toMatch(/<ChatSidebar v-if="!isOfficeShell" \/>/);
    expect(CHAT).toMatch(/const isOfficeShell = computed\([\s\S]{0,100}activeMode\.value === 'office'/);
    expect(CHAT).not.toContain("officePanel.value === 'ai'");
    expect(CHAT).not.toContain('class="conv-toggle"');
    expect(CHAT_CSS).not.toMatch(/\.conv-toggle\s*\{/);
    expect(OFFICE_AI).toContain('<div class="oai-directory">');
    expect(OFFICE_AI).toContain('oai-recent-resize');
    expect(APP).toContain('officeAiSidebarR');
    expect(APP).toContain('office-ai-sidebar-resize');
    expect(CHAT_CSS).toMatch(/\.conv-main\s*\{[^}]*display:\s*grid/);
    expect(CHAT_CSS).toMatch(/\.conv-meta\s*\{[^}]*max-width:\s*76px/);
    expect(CHAT_CSS).toMatch(/\.conv-dot\.run\s*\{[\s\S]*?animation:\s*conv-run-spin/);
  });

  it('办公人工模式同时提供任务台、工作区概览和文件编辑器', () => {
    expect(WORKBENCH).toMatch(/class="wb-desk"/);
    expect(WORKBENCH).toMatch(/class="wb-task-board"/);
    expect(WORKBENCH).toMatch(/class="wb-desk-inspector"/);
    expect(WORKBENCH).toMatch(/class="wb-surface-tabs"/);
    expect(WORKBENCH).toMatch(/workSurface === 'tasks'/);
    expect(WORKBENCH).toMatch(/workSurface === 'editor'/);
    expect(WORKBENCH).toMatch(/class="wb-editor-pulse"/);
    expect(WORKBENCH).toMatch(/<WorkspaceFileTree/);
    expect(WORKBENCH).toMatch(/<OfficeDocumentView/);
  });

  it('办公壳不再用六个快捷按钮重复承载全局面板入口', () => {
    expect(ROUTER).toContain("path: '/scheduled-tasks'");
    expect(ROUTER).toContain("path: '/publish-queue'");
    expect(OFFICE_AI).not.toContain('class="oai-nav"');
    expect(OFFICE_AI).not.toContain("router.push('/scheduled-tasks')");
    expect(OFFICE_AI).not.toContain("router.push('/publish-queue')");
    expect(OFFICE_AI).not.toContain("router.push('/memory')");
  });

  it('宠物页仍保留办公壳左侧栏，但不再占用侧栏快捷入口', () => {
    expect(ROUTER).toMatch(/path: '\/pet-settings'[\s\S]{0,160}PetSettings\.vue/);
    expect(APP).toMatch(/officeAiShellActive[\s\S]{0,220}\/pet-settings/);
    expect(OFFICE_AI).not.toContain("router.push('/pet-settings')");
    expect(PET_SETTINGS).toContain('<Settings embedded pane="pet"');
    expect(PET_SETTINGS).not.toContain('宠物伴星');
    expect(PET_SETTINGS).not.toContain('pet-settings-page-head');
    expect(SETTINGS).toMatch(/tab !== 'pet'/);
    expect(OFFICE_AI).not.toMatch(/pet\?\.toggle/);
  });

  it('移动端把文件树收成抽屉，编辑区独占首屏且文件操作一键可达', () => {
    expect(WORKBENCH).toContain('useMobileShell');
    expect(WORKBENCH).toContain('fileDrawerOpen');
    expect(WORKBENCH).toMatch(/class="office-mobile-bar"/);
    expect(WORKBENCH).toContain('office-mobile-cockpit');
    expect(WORKBENCH).not.toContain('<MobileModeSwitch');
    expect(WORKBENCH).not.toContain('<WorkspaceModeSwitch');
    expect(WORKBENCH).toMatch(/data-action="open-file-drawer"/);
    expect(WORKBENCH).toMatch(/class="wb-file-drawer-mask"/);
    expect(WORKBENCH).toMatch(/watch\(selectedPath[\s\S]*fileDrawerOpen\.value = false/);
    expect(WORKBENCH).toMatch(/@select="onWorkspaceFileSelected"/);
    expect(TREE).toMatch(/select:\s*\[path: string\]/);
    expect(TREE).toMatch(/openTemplates:\s*\[kind\?: OfficeDocKind \| 'all'\]/);
    expect(WORKBENCH).toMatch(/@media \(max-width: 900px\)[\s\S]*\.office-mobile-bar/);
    expect(WORKBENCH).toMatch(/@media \(max-width: 900px\)[\s\S]*\.wb-tree-shell[\s\S]*position: absolute/);
  });

  it('移动端任务台把所有空列收成一条紧凑空态，避免三张大空卡占满首屏', () => {
    expect(WORKBENCH).toMatch(/const allOfficeTasksEmpty = computed/);
    expect(WORKBENCH).toMatch(/mobileShell && allOfficeTasksEmpty/);
    expect(WORKBENCH).toMatch(/v-if="!mobileShell \|\| column\.tasks\.length"/);
    expect(WORKBENCH).toMatch(/\.wb-task-board-empty\s*\{[\s\S]*?min-height:\s*64px/);
  });

  it('状态栏在 /office 下同步 工作/审查 形态', () => {
    expect(STATUSBAR).toMatch(/formLabel/);
    expect(STATUSBAR).toMatch(/MODE_FORM_LABELS/);
    expect(STATUSBAR).toMatch(/formOf/);
    expect(STATUSBAR).toMatch(/形态/);
    expect(STATUSBAR).not.toMatch(/leadLabel/);
    expect(STATUSBAR).not.toMatch(/'AI'[\s\S]*'人工'/);
  });
});

describe('P2-2 工作 / 审查切换', () => {
  it('审查形态是独立形态：右下角兼容按钮切回工作形态', () => {
    expect(WORKBENCH).toMatch(/<LeadToggle[^>]*mode="office"/);
    expect(WORKBENCH).toMatch(/function goWork/);
  });
});

describe('P2-4 文件树与三套视图', () => {
  it('服务端 tree 的绝对 relPath 不能被拼成双路径（2026-11-02 实测缺陷）', () => {
    // absOf 必须先判断「已是绝对路径」再原样返回
    const fn = WS_FILES.slice(WS_FILES.indexOf('function absOf'), WS_FILES.indexOf('async function fetchDir'));
    expect(fn).toMatch(/\^\[a-zA-Z\]:/);
    expect(fn).toMatch(/rel\.startsWith\('\/'\)/);
  });

  it('树支持新建 / 重命名 / 复制 / 删除入口', () => {
    expect(TREE).toMatch(/createDoc/);
    expect(TREE).toMatch(/renameNode/);
    expect(TREE).toMatch(/duplicateNode/);
    expect(TREE).toMatch(/deleteNode/);
    expect(WS_FILES).toMatch(/\/workspace\/copy/);
    expect(strip(readRepo('apps/server/src/routes/workspace.ts'))).toMatch(/router\.post\('\/copy'/);
  });

  it('三套视图各自渲染（文档 / 表格 / 演示）', () => {
    expect(DOCVIEW).toMatch(/odv-doc-wrap/);
    expect(DOCVIEW).toMatch(/odv-sheet-wrap/);
    expect(DOCVIEW).toMatch(/odv-slides-wrap/);
    expect(DOCVIEW).toMatch(/\/office\/content/);
  });

  it('文本类复用 FilePreview，pptx 支持文字回写', () => {
    expect(WORKBENCH).toMatch(/<FilePreview/);
    expect(WORKBENCH).toMatch(/useFilePreview/);
    expect(DOCVIEW).toMatch(/\/office\/save/);
    expect(DOCVIEW).toMatch(/startSlideEdit/);
    expect(strip(readRepo('apps/server/src/routes/office.ts'))).toMatch(/router\.post\('\/save'/);
  });

  it('右键可新建（空白处 / 目录），支持 md / txt', () => {
    const TREE = strip(readRepo('packages/ui/src/components/office/WorkspaceFileTree.vue'));
    expect(TREE).toMatch(/openBlankMenu/);
    expect(TREE).toMatch(/新建 Markdown/);
    expect(TREE).toMatch(/workspace\/create/);
  });

  it('文件树支持拖拽移动与行内重命名', () => {
    const TREE = strip(readRepo('packages/ui/src/components/office/WorkspaceFileTree.vue'));
    expect(TREE).toMatch(/onDragStart/);
    expect(TREE).toMatch(/async function onDrop/);
    expect(TREE).toMatch(/ws-rename-input/);
    expect(TREE).toMatch(/function startRename/);
  });

  it('重命名 / 移动可撤销', () => {
    const TREE = strip(readRepo('packages/ui/src/components/office/WorkspaceFileTree.vue'));
    expect(TREE).toMatch(/undoStack/);
    expect(TREE).toMatch(/async function undoLast/);
    expect(TREE).toMatch(/ws-undo/);
    expect(TREE).toMatch(/pushUndo\(`重命名/);
    expect(TREE).toMatch(/pushUndo\(`移动/);
  });

  it('文件树键盘操作与文件大小', () => {
    const TREE = strip(readRepo('packages/ui/src/components/office/WorkspaceFileTree.vue'));
    expect(TREE).toMatch(/onTreeKeydown/);
    expect(TREE).toMatch(/e\.key === 'F2'/);
    expect(TREE).toMatch(/e\.key === 'Delete'/);
    expect(TREE).toMatch(/humanSize/);
    expect(TREE).toMatch(/ws-size/);
  });

  it('移动端文件树和文档查看器使用触控尺寸并处理横向内容', () => {
    expect(TREE).toMatch(/@media \(max-width: 900px\)[\s\S]*\.ws-row[\s\S]*min-height: 48px/);
    expect(TREE).toMatch(/@media \(max-width: 900px\)[\s\S]*\.ws-icon-btn[\s\S]*width: 44px; height: 44px/);
    expect(DOCVIEW).toMatch(/@media \(max-width: 900px\)[\s\S]*\.odv-page[\s\S]*padding: 24px 18px 36px/);
    expect(DOCVIEW).toMatch(/@media \(max-width: 900px\)[\s\S]*\.odv-table[\s\S]*overflow-x: auto/);
    expect(DOCVIEW).toMatch(/@media \(max-width: 900px\)[\s\S]*\.odv-sheet-tab[\s\S]*min-height: 44px/);
  });

  it('工作台记住上次文件与目录展开状态', () => {
    const WS = strip(readRepo('packages/ui/src/composables/office/useWorkspaceFiles.ts'));
    expect(WS).toMatch(/yz:office:tree:expanded/);
    expect(WS).toMatch(/function revealPath/);
    expect(WS).toMatch(/officeSelectedFile/);
    expect(WORKBENCH).toMatch(/revealPath/);
  });

  it('自定义 .ydoc 导出直接是 Word（复用 DocumentCard 的导出）', () => {
    expect(WORKBENCH).toMatch(/exportYdocWord/);
    expect(WORKBENCH).toMatch(/\.ydoc/);
    const PREVIEW = strip(readRepo('packages/ui/src/components/FilePreview.vue'));
    expect(PREVIEW).toMatch(/defineExpose\(\{ exportYdocWord \}\)/);
    expect(readRepo('packages/ui/src/components/chat/DocumentCard.vue')).toMatch(/defineExpose\(\{ exportWord \}\)/);
  });
});

describe('P2-3 后端办公文档接口', () => {
  it('生成 / 解析 / 导出三个端点与 Python 脚本都在', () => {
    expect(OFFICE_ROUTE).toMatch(/router\.post\('\/create'/);
    expect(OFFICE_ROUTE).toMatch(/router\.get\('\/content'/);
    expect(OFFICE_ROUTE).toMatch(/router\.get\('\/export'/);
    expect(OFFICE_ROUTE).toMatch(/office\/office_docs\.py/);
    expect(existsSync(resolve(REPO, 'packages/core/src/tool/builtin/python-scripts/office/office_docs.py'))).toBe(true);
  });

  it('读写路径都必须过允许根守卫', () => {
    expect(OFFICE_ROUTE).toMatch(/isAllowedPathForUser/);
    expect(ALLOWED).toMatch(/export function isAllowedPathForUser/);
    // workspace/file-stream 必须复用同一份判定（两处各写一套必然漂移）
    expect(strip(readRepo('apps/server/src/routes/workspace-files.ts'))).toMatch(/isAllowedPathForUser/);
  });
});

describe('办公模板中心与 AI 模板工具', () => {
  it('工作台桌面和移动端都能打开模板中心，工作区树也提供入口', () => {
    expect(WORKBENCH).toContain('<OfficeTemplateDialog');
    expect(WORKBENCH).toContain('@open-templates="openTemplateDialog"');
    expect(WORKBENCH).toContain("@click=\"openTemplateDialog('all')\"");
    expect(TREE).toContain('title="从模板新建"');
    expect(TREE).toContain("emit('openTemplates'");
    expect(TREE).toContain('从模板新建');
  });

  it('模板弹层默认 AI 代填，同时保留直接填写与移动全屏交互', () => {
    const DIALOG = strip(readRepo('packages/ui/src/components/office/OfficeTemplateDialog.vue'));
    expect(DIALOG).toContain("formMode.value = 'ai'");
    expect(DIALOG).toContain('AI 帮我写');
    expect(DIALOG).toContain('直接填写');
    expect(DIALOG).toContain('AI 自由生成');
    expect(DIALOG).toContain('生成新模板');
    expect(DIALOG).toContain(':fullscreen="mobileShell"');
    expect(DIALOG).toContain('env(safe-area-inset-bottom');
    expect(DIALOG).toContain("emit('ai-generate'");
  });

  it('服务端提供模板清单与渲染接口，并由统一 Python 渲染器生成真实 Office 文件', () => {
    expect(OFFICE_ROUTE).toContain("router.get('/templates'");
    expect(OFFICE_ROUTE).toContain("router.post('/templates/render'");
    expect(OFFICE_ROUTE).toContain('renderBuiltinOfficeTemplateFile');
    expect(OFFICE_ROUTE).toContain('listWorkspaceOfficeTemplates');
    expect(existsSync(resolve(REPO, 'packages/core/src/office/office-template-catalog.ts'))).toBe(true);
    expect(existsSync(resolve(REPO, 'packages/core/src/tool/builtin/python-scripts/office/office_templates.py'))).toBe(true);
  });
});
