<template>
  <div class="exp">
    <!-- 来源切换：项目文件 / 会话文件 -->
    <div class="exp-head">
      <div class="exp-src">
        <button class="exp-src-btn" :class="{ on: source === 'project' }" title="项目文件" @click="source = 'project'">
          <el-icon :size="14"><Files /></el-icon>
        </button>
        <button class="exp-src-btn" :class="{ on: source === 'conv' }" title="任务文件" @click="source = 'conv'">
          <el-icon :size="14"><ChatRound /></el-icon>
        </button>
      </div>
      <div class="exp-head-actions">
        <el-tooltip content="折叠所有目录" placement="bottom" :show-after="400">
          <button class="exp-icon-btn" @click="collapseAll"><el-icon :size="13"><Fold /></el-icon></button>
        </el-tooltip>
        <el-tooltip content="定位当前打开的文件" placement="bottom" :show-after="400">
          <button class="exp-icon-btn" :class="{ off: !code.activePath }" :disabled="!code.activePath" @click="revealActiveFile"><el-icon :size="13"><Aim /></el-icon></button>
        </el-tooltip>
        <el-tooltip content="刷新" placement="bottom" :show-after="400">
          <button class="exp-icon-btn" :class="{ spin: treeLoading }" @click="reload"><el-icon :size="13"><Refresh /></el-icon></button>
        </el-tooltip>
        <el-tooltip content="在系统文件管理器中打开" placement="bottom" :show-after="400">
          <button class="exp-icon-btn" @click="revealRoot"><el-icon :size="13"><FolderOpened /></el-icon></button>
        </el-tooltip>
      </div>
    </div>

    <!-- 项目文件：目录树 -->
    <template v-if="source === 'project'">
      <div v-if="!code.projectDir" class="exp-empty">
        <el-icon :size="22"><Folder /></el-icon>
        <p>未选择项目目录</p>
        <button class="exp-btn" @click="emit('pick-dir')">选择项目目录</button>
      </div>

      <template v-else>
        <button class="exp-root" :title="code.projectDir ? '点击切换项目目录' : '点击选择项目目录'" @click.stop="emit('pick-dir')">
          <el-icon :size="12"><FolderOpened /></el-icon>
          <span class="exp-root-name">{{ code.projectName }}</span>
          <span class="exp-root-path">{{ code.projectDir }}</span>
          <el-icon :size="11" class="exp-root-caret"><ArrowDown /></el-icon>
        </button>

        <el-input
          v-model="filterText"
          size="small"
          placeholder="过滤文件名"
          clearable
          :prefix-icon="Search"
          class="exp-filter"
        />

        <!-- 新建条目输入行 -->
        <div v-if="creating" class="exp-create">
          <el-icon :size="13" class="exp-create-icon">
            <Folder v-if="creating.isDir" /><Document v-else />
          </el-icon>
          <input
            ref="createInputRef"
            v-model="creating.name"
            class="exp-create-input"
            :placeholder="creating.isDir ? '文件夹名称' : '文件名（含后缀）'"
            @keydown.enter="submitCreate"
            @keydown.esc="creating = null"
            @blur="submitCreate"
          />
        </div>

        <div ref="treeRef" class="exp-tree" @contextmenu.prevent="onBgMenu($event)" v-on="bindLongPress((ev) => onBgMenu(ev))">
          <div
            v-for="row in rows"
            v-show="rowMatch(row)"
            :key="row.relPath"
            class="exp-row"
            :class="{ 'is-dir': row.isDir, active: activeRel === row.relPath }"
            :style="{ paddingLeft: 4 + row.depth * 13 + 'px' }"
            :title="row.relPath"
            @click="onRowClick(row)"
            @contextmenu.prevent.stop="onRowMenu($event, row)"
            v-on="bindLongPress((ev) => onRowMenu(ev, row))"
          >
            <el-icon
              v-if="row.isDir"
              class="exp-caret"
              :class="{ expanded: expanded.has(row.relPath) }"
              @click.stop="toggleDir(row.relPath)"
            >
              <CaretRight />
            </el-icon>
            <span v-else class="exp-caret-ph"></span>
            <el-icon v-if="row.loading" class="exp-file-icon spin"><Loading /></el-icon>
            <el-icon v-else class="exp-file-icon" :style="{ color: meta(row.name, row.isDir).color }">
              <component :is="meta(row.name, row.isDir).icon" />
            </el-icon>
            <span class="exp-name">{{ row.name }}</span>
          </div>
          <div v-if="treeLoading" class="exp-hint">加载中…</div>
          <div v-else-if="treeError" class="exp-hint exp-hint-err">{{ treeError }}</div>
          <div v-else-if="rootLoaded && rows.length === 0" class="exp-hint">目录为空</div>
        </div>
      </template>
    </template>

    <!-- 会话文件：沿用聊天页三段分类（上传 / 中间 / 交付） -->
    <div v-else class="exp-conv">
      <template v-for="cat in convCats" :key="cat.key">
        <div class="exp-cat-head" @click="toggleCat(cat.key)">
          <el-icon :size="11" class="exp-cat-caret" :class="{ collapsed: !openCats[cat.key] }">
            <CaretBottom />
          </el-icon>
          <span class="exp-cat-name">{{ cat.label }}</span>
          <span class="exp-cat-count">{{ (fileStore.filesByCategory[cat.key] || []).length }}</span>
        </div>
        <template v-if="openCats[cat.key]">
          <div
            v-for="f in (fileStore.filesByCategory[cat.key] || [])"
            :key="f.id"
            class="exp-row is-file"
            :title="f.path"
            @click="openConvFile(f)"
          >
            <span class="exp-caret-ph"></span>
            <el-icon class="exp-file-icon" :style="{ color: meta(f.name).color }">
              <component :is="meta(f.name).icon" />
            </el-icon>
            <span class="exp-name">{{ f.name }}</span>
          </div>
          <div v-if="!(fileStore.filesByCategory[cat.key] || []).length" class="exp-hint exp-hint-sm">暂无{{ cat.label }}</div>
        </template>
      </template>
      <div v-if="!fileStore.files.length" class="exp-hint">当前任务还没有文件</div>
    </div>

    <!-- 行右键菜单 -->
    <Teleport to="body">
<div
      v-if="menu"
      class="ctx-menu"
      :style="{ left: menu.x + 'px', top: menu.y + 'px' }"
      @click.stop
    >
      <button v-if="menu.row.isDir" class="exp-menu-item" @click="menuSearchHere">在此文件夹中搜索</button>
      <button class="exp-menu-item" @click="menuNewFile">新建文件</button>
      <button class="exp-menu-item" @click="menuNewFolder">新建文件夹</button>
      <button class="exp-menu-item" @click="menuOpen">{{ menu.row.isDir ? '打开 / 展开' : '打开' }}</button>
      <button class="exp-menu-item" @click="menuCopyPath">复制路径</button>
      <button class="exp-menu-item" @click="menuRename">重命名</button>
      <button class="exp-menu-item" @click="menuReveal">在文件管理器中显示</button>
      <button class="exp-menu-item danger" @click="menuDelete">删除</button>
    </div>
</Teleport>

    <!-- 空白区右键菜单 -->
    <Teleport to="body">
<div
      v-if="bgMenu"
      class="ctx-menu"
      :style="{ left: bgMenu.x + 'px', top: bgMenu.y + 'px' }"
      @click.stop
    >
      <button class="exp-menu-item" @click="bgNewFile">新建文件</button>
      <button class="exp-menu-item" @click="bgNewFolder">新建文件夹</button>
      <button class="exp-menu-item" @click="bgCollapse">折叠所有目录</button>
      <button class="exp-menu-item" @click="bgRefresh">刷新</button>
    </div>
</Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { clampMenuPos } from '../../../utils/menuPosition';
import { ElMessageBox, ElMessage } from 'element-plus';
import {
  Refresh, FolderOpened, Folder, Document, CaretRight, ArrowDown,
  CaretBottom, Search, Loading, Fold, Aim, Files, ChatRound,
} from '@element-plus/icons-vue';
import { useCodeStore } from '../../../stores/code';
import { useFileStore } from '../../../stores/file';
import { useChatStore } from '../../../stores/chat';
import { api } from '../../../api/client';
import { fileMeta } from '../fileMeta';
// 移动端：文件树没有右键，长按行 = 右键，长按空白 = 空白区菜单
import { bindLongPress } from '../../../composables/useLongPress';

const emit = defineEmits<{ 'pick-dir': []; 'scope-search': [{ rel: string; label: string }] }>();
const code = useCodeStore();
const fileStore = useFileStore();
const chatStore = useChatStore();

const source = ref<'project' | 'conv'>('project');
const filterText = ref('');
const meta = fileMeta;

// ======================== 目录树 ========================
interface TreeEntry { name: string; relPath: string; isDir: boolean; size: number }
interface TreeRow extends TreeEntry { depth: number; loading?: boolean }
interface LoadedDir { entries: TreeEntry[]; hasMore: boolean; loading: boolean; done: boolean }

const TREE_PAGE_SIZE = 2000;
const loaded = ref<Record<string, LoadedDir>>({});
const rootLoaded = ref(false);
const treeLoading = ref(false);
const treeError = ref('');
const expanded = ref<Set<string>>(new Set());
const activeRel = ref('');

const enc = (s: string) => encodeURIComponent(s);

function setLoaded(key: string, v: LoadedDir) {
  loaded.value = { ...loaded.value, [key]: v };
}

/** 拉取目录页：对瞬时失败（dev 服务重启 / 网络抖动）自动重试，避免误显「目录为空」 */
async function treeGet(parentRel: string, off: number): Promise<{ data: { entries: TreeEntry[]; hasMore: boolean } } | { error: string }> {
  let lastErr = '加载失败';
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await api.get<{ entries: TreeEntry[]; hasMore: boolean }>(
      `/workspace/tree?dir=${enc(code.projectDir)}&sub=${enc(parentRel)}&recursive=0&offset=${off}&limit=${TREE_PAGE_SIZE}`,
    );
    if ('data' in r) return r;
    lastErr = (r as { error: string }).error || '加载失败';
    if (attempt < 2) await new Promise((res) => setTimeout(res, 400));
  }
  return { error: lastErr };
}

async function loadDir(parentRel: string) {
  const prev = loaded.value[parentRel];
  if (prev?.loading) return;
  if (prev?.done && !prev.hasMore) return;
  setLoaded(parentRel, { entries: prev?.entries ?? [], hasMore: prev?.hasMore ?? false, loading: true, done: false });
  try {
    let collected: TreeEntry[] = prev?.entries ?? [];
    let off = collected.length;
    let hasMore = false;
    do {
      const r = await treeGet(parentRel, off);
      // 接口报错不再静默吞掉（否则根目录会误显示「目录为空」且不给任何提示）
      if ('error' in r) {
        setLoaded(parentRel, { entries: collected, hasMore: false, loading: false, done: true });
        if (!treeError.value) treeError.value = (r as { error: string }).error || '加载失败';
        return;
      }
      const page = r.data.entries || [];
      collected = off === 0 ? page : collected.concat(page);
      hasMore = r.data.hasMore;
      off += page.length;
    } while (hasMore && off < 50000);
    setLoaded(parentRel, { entries: collected, hasMore, loading: false, done: true });
  } catch (e: any) {
    setLoaded(parentRel, { entries: prev?.entries ?? [], hasMore: false, loading: false, done: true });
    if (!treeError.value) treeError.value = e?.message || '加载失败';
  }
}

async function reload() {
  if (!code.projectDir) return;
  treeLoading.value = true;
  treeError.value = '';
  rootLoaded.value = false;
  loaded.value = {};
  expanded.value = new Set();
  try {
    await loadDir('');
    rootLoaded.value = true;
  } catch (e: any) {
    treeError.value = e?.message || '加载失败';
  } finally {
    treeLoading.value = false;
  }
}

function toggleDir(relPath: string) {
  const next = new Set(expanded.value);
  if (next.has(relPath)) next.delete(relPath);
  else { next.add(relPath); void loadDir(relPath); }
  expanded.value = next;
}

const rows = computed<TreeRow[]>(() => {
  const out: TreeRow[] = [];
  const walk = (parentRel: string, depth: number) => {
    const ld = loaded.value[parentRel];
    if (!ld) return;
    for (const e of ld.entries) {
      out.push({ ...e, depth });
      if (e.isDir && expanded.value.has(e.relPath)) {
        const child = loaded.value[e.relPath];
        if (!child || !child.done) {
          out.push({ name: '加载中…', relPath: e.relPath + '/__loading__', isDir: true, size: 0, depth: depth + 1, loading: true });
        } else walk(e.relPath, depth + 1);
      }
    }
  };
  walk('', 0);
  return out;
});

function rowMatch(row: TreeRow): boolean {
  if (row.loading) return true;
  const q = filterText.value.trim().toLowerCase();
  if (!q) return true;
  return row.name.toLowerCase().includes(q);
}

function joinPath(rel: string): string {
  const base = code.projectDir.replace(/[\\/]+$/, '');
  const sep = code.projectDir.includes('\\') && !code.projectDir.includes('/') ? '\\' : '/';
  return base + sep + rel.split('/').join(sep);
}

function onRowClick(row: TreeRow) {
  if (row.loading) return;
  if (row.isDir) { toggleDir(row.relPath); return; }
  activeRel.value = row.relPath;
  void code.openFile(joinPath(row.relPath), row.name);
}

// ======================== 新建 / 重命名 / 删除 ========================
interface Creating { parentRel: string; isDir: boolean; name: string }
const creating = ref<Creating | null>(null);
const createInputRef = ref<HTMLInputElement | null>(null);

function startCreate(isDir: boolean, parentRel = '') {
  if (!code.projectDir) { emit('pick-dir'); return; }
  creating.value = { parentRel, isDir, name: '' };
  void nextTick(() => createInputRef.value?.focus());
}

/** 一键折叠所有目录 */
function collapseAll() {
  expanded.value = new Set();
}

/** 定位当前打开的文件：切到项目源、展开祖先目录、高亮并滚动到可视区 */
async function revealActiveFile() {
  const ap = code.activePath;
  if (!ap || !code.projectDir) return;
  const base = code.projectDir.replace(/[\\/]+$/, '');
  if (!ap.startsWith(base)) return;
  let rel = ap.slice(base.length).replace(/^[\\/]+/, '');
  if (!rel) return;
  rel = rel.split(/[\\/]/).join('/');
  if (source.value !== 'project') source.value = 'project';
  const next = new Set(expanded.value);
  const parts = rel.split('/');
  let acc = '';
  for (let i = 0; i < parts.length - 1; i++) {
    acc = acc ? acc + '/' + parts[i] : parts[i];
    next.add(acc);
    await loadDir(acc);
  }
  expanded.value = next;
  activeRel.value = rel;
  await nextTick();
  treeRef.value?.querySelector('.exp-row.active')?.scrollIntoView({ block: 'center' });
}

async function submitCreate() {
  const c = creating.value;
  if (!c) return;
  const name = c.name.trim();
  creating.value = null;
  if (!name) return;
  const target = joinPath(c.parentRel ? `${c.parentRel}/${name}` : name);
  const r = c.isDir
    ? await api.post<{ ok: boolean }>('/workspace/mkdir', { path: target })
    : await api.post<{ ok: boolean }>('/workspace/create', { path: target, isDir: false });
  if ('error' in r) { ElMessage.error(r.error); return; }
  ElMessage.success(`已创建 ${name}`);
  await reload();
  if (!c.isDir) void code.openFile(target, name);
}

// ===== 右键菜单（自绘浮动菜单，避免 Element 弹窗打断操作节奏）=====
interface RowMenu { x: number; y: number; row: TreeRow; abs: string }
const menu = ref<RowMenu | null>(null);
const bgMenu = ref<{ x: number; y: number } | null>(null);
const treeRef = ref<HTMLElement | null>(null);

function parentRelOf(row: TreeRow): string {
  if (row.isDir) return row.relPath;
  const idx = row.relPath.lastIndexOf('/');
  return idx > 0 ? row.relPath.slice(0, idx) : '';
}

function onRowMenu(e: MouseEvent, row: TreeRow) {
  if (row.loading) return;
  // 再次右击同一行 = 收起（toggle）；点击关闭监听只吃 click，不影响右键判据
  if (menu.value?.row.relPath === row.relPath) { closeMenu(); return; }
  bgMenu.value = null;
  menu.value = { ...clampMenuPos(e), row, abs: joinPath(row.relPath) };
}
function onBgMenu(e: MouseEvent) {
  if (!code.projectDir) return;
  if (bgMenu.value) { closeBgMenu(); return; }
  menu.value = null;
  bgMenu.value = { ...clampMenuPos(e) };
}
function closeMenu() { menu.value = null; }
function closeBgMenu() { bgMenu.value = null; }
function closeAll() { menu.value = null; bgMenu.value = null; }

// ===== 行右键动作 =====
function menuSearchHere() {
  const m = menu.value;
  if (!m) return;
  closeMenu();
  emit('scope-search', { rel: m.row.relPath, label: m.row.name });
}
function menuNewFile() {
  const m = menu.value;
  if (!m) return;
  closeMenu();
  startCreate(false, parentRelOf(m.row));
}
function menuNewFolder() {
  const m = menu.value;
  if (!m) return;
  closeMenu();
  startCreate(true, parentRelOf(m.row));
}

// ===== 空白区右键动作 =====
function bgNewFile() { closeBgMenu(); startCreate(false, ''); }
function bgNewFolder() { closeBgMenu(); startCreate(true, ''); }
function bgCollapse() { closeBgMenu(); collapseAll(); }
function bgRefresh() { closeBgMenu(); void reload(); }

async function menuOpen() {
  const m = menu.value;
  if (!m) return;
  closeMenu();
  if (m.row.isDir) { activeRel.value = m.row.relPath; toggleDir(m.row.relPath); return; }
  activeRel.value = m.row.relPath;
  await code.openFile(m.abs, m.row.name);
}

async function menuCopyPath() {
  const m = menu.value;
  if (!m) return;
  closeMenu();
  try {
    await navigator.clipboard.writeText(m.abs);
    ElMessage.success('路径已复制');
  } catch {
    ElMessage.warning('复制失败，请手动复制：' + m.abs);
  }
}

async function menuRename() {
  const m = menu.value;
  if (!m) return;
  closeMenu();
  try {
    const { value } = await ElMessageBox.prompt('输入新名称', '重命名', {
      confirmButtonText: '确定', cancelButtonText: '取消', inputValue: m.row.name,
    });
    const newName = (value || '').trim();
    if (!newName || newName === m.row.name) return;
    const idx = m.row.relPath.lastIndexOf('/');
    const parentRel = idx > 0 ? m.row.relPath.slice(0, idx) : '';
    const to = joinPath(parentRel ? `${parentRel}/${newName}` : newName);
    const r = await api.post<{ ok: boolean }>('/workspace/rename', { from: m.abs, to });
    if ('error' in r) { ElMessage.error(r.error); return; }
    ElMessage.success('已重命名');
    code.closeFile(m.abs);
    await reload();
  } catch { /* 取消 */ }
}

async function menuDelete() {
  const m = menu.value;
  if (!m) return;
  closeMenu();
  try {
    await ElMessageBox.confirm(
      `确定删除「${m.row.name}」？${m.row.isDir ? '（含目录内全部内容，不可恢复）' : '（不可恢复）'}`,
      '删除确认',
      { confirmButtonText: '删除', confirmButtonClass: 'yz-confirm-danger', cancelButtonText: '取消', type: 'warning' },
    );
  } catch { return; }
  const r = await api.post<{ ok: boolean }>('/workspace/delete', { path: m.abs, confirm: true });
  if ('error' in r) { ElMessage.error(r.error); return; }
  code.closeFile(m.abs);
  ElMessage.success('已删除');
  await reload();
}

function menuReveal() {
  const m = menu.value;
  if (!m) return;
  closeMenu();
  void api.post('/workspace/reveal', { path: m.abs });
}

onMounted(() => document.addEventListener('click', closeAll));
onBeforeUnmount(() => document.removeEventListener('click', closeAll));

function revealRoot() {
  if (!code.projectDir) return;
  void api.post('/workspace/reveal', { path: code.projectDir });
}

// ======================== 会话文件 ========================
const convCats = [
  { key: 'upload' as const, label: '上传文件' },
  { key: 'intermediate' as const, label: '中间文件' },
  { key: 'deliverable' as const, label: '交付文件' },
];
const openCats = ref<Record<string, boolean>>({ upload: true, intermediate: true, deliverable: true });
function toggleCat(k: string) { openCats.value[k] = !openCats.value[k]; }
function openConvFile(f: { name: string; path: string }) {
  void code.openFile(f.path, f.name);
}

onMounted(() => {
  if (code.projectDir) void reload();
  if (chatStore.currentConvId) void fileStore.loadConversationFiles(chatStore.currentConvId);
});

watch(() => code.projectDir, () => {
  filterText.value = '';
  void reload();
});

// 命令面板触发的资源管理器动作
watch(() => code.explorerCommand, (c) => {
  if (!c) return;
  if (c.kind === 'collapse-all') collapseAll();
  else if (c.kind === 'refresh') void reload();
});
</script>

<style scoped>
.exp { display: flex; flex-direction: column; height: 100%; min-height: 0; }

.exp-head {
  display: flex; align-items: center; gap: 4px;
  padding: 6px 8px; flex-shrink: 0;
  border-bottom: 1px solid var(--glass-border, #e7e4dc);
}
.exp-src { display: flex; gap: 2px; flex: 1; min-width: 0; }
.exp-src-btn {
  width: 24px; height: 22px; display: inline-flex; align-items: center; justify-content: center;
  padding: 0; border: none; border-radius: 6px; background: transparent;
  color: var(--color-text-secondary, #6b6b66); cursor: pointer;
  transition: all 0.15s ease;
}
.exp-src-btn:hover { background: var(--glass-bg-hover, #f1efe9); }
.exp-src-btn.on {
  background: color-mix(in srgb, var(--color-primary, #c2410c) 12%, transparent);
  color: var(--color-primary, #c2410c);
}
.exp-head-actions { display: flex; gap: 1px; flex-shrink: 0; }
.exp-icon-btn {
  width: 22px; height: 22px; display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: 6px; background: transparent;
  color: var(--color-text-secondary, #6b6b66); cursor: pointer; transition: all 0.15s ease;
}
.exp-icon-btn:hover { background: var(--glass-bg-hover, #f1efe9); color: var(--color-primary, #c2410c); }
.exp-icon-btn.off { opacity: 0.35; cursor: default; }
.exp-icon-btn.off:hover { background: transparent; color: var(--color-text-secondary, #6b6b66); }
.spin { animation: exp-spin 0.9s linear infinite; }
@keyframes exp-spin { to { transform: rotate(360deg); } }

/* 项目切换器（2026-12-16 按钮化）：删掉开发模式顶栏后，这里是唯一的项目切换入口，
   给它常驻淡底 + 描边，让它一眼是「可点的切换按钮」而不是纯标签 */
.exp-root {
  display: flex; align-items: center; gap: 5px;
  padding: 6px 9px; flex-shrink: 0; width: 100%;
  margin: 2px 0 4px; box-sizing: border-box;
  border: 1px solid var(--glass-border, #e7e4dc); border-radius: 8px;
  background: var(--glass-bg, #fff);
  font-size: 11px; color: var(--color-text-tertiary, #9c9b94);
  font-family: inherit; text-align: left; cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.exp-root:hover { background: var(--glass-bg-hover, #f1efe9); border-color: var(--color-primary, #4080ff); color: var(--color-text-secondary, #6b6b66); }
.exp-root-name {
  font-size: 12px; font-weight: 700; color: var(--color-text, #1a1a1a); flex-shrink: 0;
}
.exp-root-path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
.exp-root-caret { flex-shrink: 0; opacity: 0.65; }

.exp-filter { flex-shrink: 0; padding: 0 8px 6px; }

.exp-create {
  display: flex; align-items: center; gap: 5px;
  padding: 3px 10px; flex-shrink: 0;
}
.exp-create-icon { color: var(--color-text-tertiary, #9c9b94); flex-shrink: 0; }
.exp-create-input {
  flex: 1; min-width: 0; height: 22px; padding: 0 6px;
  font-size: 12px; font-family: inherit;
  border: 1px solid var(--color-primary, #c2410c); border-radius: 5px;
  background: var(--color-surface, #fff); color: var(--color-text, #1a1a1a); outline: none;
}

.exp-tree { flex: 1; min-height: 0; overflow: auto; padding: 0 4px 8px; }

.exp-row {
  display: flex; align-items: center; gap: 4px;
  height: 25px; padding-right: 6px; border-radius: 6px;
  font-size: 12px; color: var(--color-text, #1a1a1a);
  cursor: pointer; user-select: none; white-space: nowrap;
}
.exp-row:hover { background: var(--glass-bg-hover, #f1efe9); }
.exp-row.active { background: color-mix(in srgb, var(--color-primary, #c2410c) 10%, transparent); color: var(--color-primary, #c2410c); }
.exp-caret { flex-shrink: 0; color: var(--color-text-tertiary, #9c9b94); transition: transform 0.15s ease; }
.exp-caret.expanded { transform: rotate(90deg); }
.exp-caret-ph { flex: 0 0 14px; }
.exp-file-icon { flex-shrink: 0; font-size: 14px; }
.exp-name { overflow: hidden; text-overflow: ellipsis; }

.exp-hint {
  padding: 10px 6px; font-size: 11.5px; text-align: center;
  color: var(--color-text-tertiary, #9c9b94);
}
.exp-hint-err { color: var(--el-color-danger); }
.exp-hint-sm { padding: 4px 6px; }

.exp-empty {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  color: var(--color-text-tertiary, #9c9b94); font-size: 12px; padding: 20px;
}
.exp-empty p { margin: 0; }
.exp-btn {
  height: 28px; padding: 0 12px; font-size: 12px;
  border: 1px solid var(--glass-border-strong, #d8d5cc); border-radius: 8px;
  background: var(--color-surface, #fff); color: var(--color-text, #1a1a1a); cursor: pointer;
}
.exp-btn:hover { border-color: var(--color-primary, #c2410c); color: var(--color-primary, #c2410c); }

.exp-conv { flex: 1; min-height: 0; overflow: auto; padding: 4px; }
.exp-cat-head {
  display: flex; align-items: center; gap: 5px;
  height: 24px; padding: 0 6px; border-radius: 6px; cursor: pointer;
  font-size: 11.5px; font-weight: 600; color: var(--color-text-secondary, #6b6b66);
}
.exp-cat-head:hover { background: var(--glass-bg-hover, #f1efe9); }
.exp-cat-caret { transition: transform 0.15s ease; }
.exp-cat-caret.collapsed { transform: rotate(-90deg); }
.exp-cat-name { flex: 1; }
.exp-cat-count { font-size: 10.5px; color: var(--color-text-tertiary, #9c9b94); }


</style>
