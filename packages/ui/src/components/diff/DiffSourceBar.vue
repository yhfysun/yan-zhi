<!--
  DiffSourceBar.vue —— 对比中心「来源栏」：A / B / C 三侧的来源输入

  为什么拆出来：
    · 三侧来源（路径 / 文本 / 快照 / Git）的输入控件 + 布局占了 DiffHub 模板近三分之一，
      与"对比流程 / 详情区 / 写回"没有任何关系；混在 3000 行的视图里，改个来源栏要在别人的
      代码里翻半天。
    · 这里只负责「显示状态 + 收集输入」：状态仍在 DiffHub 父级，任何变更都 emit 回父级。
      **不含请求、不含对比、不含持久化**（runCompare / localStorage 都不在这一层）——
      所以它不是"把父级代码挪个文件"，而是真的只描述来源栏。
    · DOM 类名（.dh-sources / .dh-src-row / .dh-input / .dh-type / .dh-recent-item …）与文案
      原样保留：它们是样式与集成测试的锚点，重构不改口径。
    · 聚焦是"父级请求 → 子级执行"：路径框 / textarea 的 DOM 引用只在本组件内有效，
      父级通过 focusRequest（带自增 seq 的声明式请求）让某一侧聚焦，避免向外 defineExpose
      一堆内部方法给父级乱调。
-->
<template>
  <section class="dh-sources">
    <div v-for="def in sideDefs" :key="def.key" class="dh-src-block">
      <div class="dh-src-row">
        <span class="dh-src-label">{{ def.label }}</span>
        <el-select
          :model-value="sideInputs[def.key].type"
          class="dh-type"
          size="small"
          title="来源类型：路径 / 文本 / 快照 / Git"
          @update:model-value="(v) => onTypePick(def.key, v)"
        >
          <el-option v-for="t in sourceTypes" :key="t" :label="sourceLabels[t]" :value="t" />
        </el-select>

        <!-- 路径：本机文件或目录 -->
        <template v-if="sideInputs[def.key].type === 'path'">
          <input
            v-model="models[def.key].path"
            :ref="(el) => registerPathField(def.key, el)"
            class="dh-input"
            :placeholder="def.pathPlaceholder"
            spellcheck="false"
            @blur="emit('probe', def.key)"
            @keyup.enter="emit('run')"
          />
          <!-- 最近用过的来源（localStorage，只存 {ref, at}，正文不落盘）：
               手输绝对路径门槛高，先把这一侧上次用的目录/文件一键填回来。 -->
          <el-dropdown
            v-if="recentOptions[def.key].length"
            trigger="click"
            @command="(c) => emit('recent-pick', { side: def.key, index: Number(c) })"
          >
            <button class="dh-btn ghost" type="button" :title="`最近 ${recentOptions[def.key].length} 条来源（只记引用，不记正文）`">
              <el-icon :size="13"><Clock /></el-icon>最近
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item
                  v-for="(r, i) in recentOptions[def.key]"
                  :key="`${def.key}-rec-${i}`"
                  :command="String(i)"
                  :title="r.title"
                >
                  <span class="dh-recent-item">{{ r.label }}</span>
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-dropdown
            v-if="canBrowse"
            trigger="click"
            @command="(c) => emit('browse', { side: def.key, kind: c === 'dir' ? 'dir' : 'file' })"
          >
            <button class="dh-btn ghost" type="button" title="从本机选择路径">
              <el-icon :size="13"><FolderOpened /></el-icon>浏览
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-if="def.key !== 'c'" command="dir">
                  <el-icon><FolderOpened /></el-icon>选择文件夹
                </el-dropdown-item>
                <el-dropdown-item command="file"><el-icon><Document /></el-icon>选择文件</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <span class="dh-probe" :class="{ err: !probeInfo[def.key].ok }" :title="probeInfo[def.key].label">
            {{ probeInfo[def.key].label }}
          </span>
        </template>

        <!-- 快照：file_change 的 id -->
        <template v-else-if="sideInputs[def.key].type === 'snapshot'">
          <input
            v-model="models[def.key].snapshot"
            class="dh-input"
            placeholder="快照 ID：file_change 表里的 id（模型改动快照）"
            spellcheck="false"
            @keyup.enter="emit('run')"
          />
          <span class="dh-src-note">按快照的 after 内容参与比对</span>
        </template>

        <!-- Git：repo 目录 + 仓库内路径 + rev -->
        <template v-else-if="sideInputs[def.key].type === 'git'">
          <input
            v-model="models[def.key].gitRepo"
            :ref="(el) => registerPathField(def.key, el)"
            class="dh-input dh-input-git"
            placeholder="Git 仓库目录"
            spellcheck="false"
            @keyup.enter="emit('run')"
          />
          <input
            v-model="models[def.key].gitPath"
            class="dh-input dh-input-git"
            placeholder="仓库内路径，如 src/index.ts"
            spellcheck="false"
            @keyup.enter="emit('run')"
          />
          <input
            v-model="models[def.key].gitRef"
            class="dh-input dh-input-rev"
            placeholder="rev（默认 HEAD）"
            spellcheck="false"
            @keyup.enter="emit('run')"
          />
          <button
            v-if="canBrowse"
            class="dh-btn ghost"
            type="button"
            title="选择 Git 仓库目录"
            @click="emit('browse-git', def.key)"
          >
            <el-icon :size="13"><FolderOpened /></el-icon>仓库
          </button>
        </template>

        <!-- 文本：在下方文本框里输入/粘贴，直接参与比对 -->
        <template v-else>
          <span class="dh-src-note">
            在下方文本框输入/粘贴文本参与比对（{{ textLineCount(def.key) }} 行）
          </span>
        </template>
      </div>

      <!-- 文本来源的编辑区：可编辑 + 行数提示（改完点「开始对比」重新比对） -->
      <div v-if="sideInputs[def.key].type === 'text'" class="dh-src-text">
        <textarea
          v-model="models[def.key].text"
          :ref="(el) => registerTextarea(def.key, el)"
          class="dh-textarea"
          rows="4"
          spellcheck="false"
          :placeholder="`${def.label} 侧文本：粘贴或直接输入；空文本也合法（用于对比新增文件）`"
        ></textarea>
        <div class="dh-text-meta">
          <span>{{ textLineCount(def.key) }} 行 · {{ sideInputs[def.key].text.length }} 字符</span>
          <span class="dh-src-note">修改后点「开始对比」才会按新文本重算差异</span>
        </div>
      </div>
    </div>

    <div class="dh-src-actions">
      <el-checkbox
        :model-value="threeWay"
        @update:model-value="(v) => emit('update:threeWay', Boolean(v))"
      >三路对比</el-checkbox>
      <span v-if="threeWay" class="dh-src-note">A=基准，B=我方，C=对方（只支持文本文件）</span>
      <span class="dh-spacer"></span>
      <!-- Web / 移动端没有原生文件选择器：说清"要手输"而不是给一个点了没反应的按钮 -->
      <span v-if="!canBrowse" class="dh-src-note">
        当前环境没有原生选路径（Web / 移动端）：请直接填写绝对路径，或用「最近」回填
      </span>
      <!-- 历史（2026-12-14）：每次「开始对比」服务端都会落库一条会话，这里列最近 30 条。
           按钮上的 N = 上次打开面板时取到的条数（未打开过时不显示数字，避免进页面就多发一次请求）。 -->
      <button class="dh-btn" type="button" :disabled="loading" title="最近 30 次对比记录" @click="emit('open-history')">
        <el-icon :size="13"><Clock /></el-icon>历史{{ historyLoaded ? ` ${historyCount}` : '' }}
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 来源栏：props 收状态、emits 抛变更。
 * 每个文本字段是一个 writable computed（get 读父级 / set 抛 update-field），模板里仍是
 * v-model —— 这样输入法组词（v-model 的 composition 守卫）与父级原来的行为完全一致，
 * 而不是退化成裸 @input（中文路径、粘贴大段文本时行为会变）。
 */
import { computed, reactive, watch } from 'vue';
import {
  ElCheckbox, ElDropdown, ElDropdownItem, ElDropdownMenu, ElIcon, ElOption, ElSelect,
} from 'element-plus';
import { Clock, Document, FolderOpened } from '@element-plus/icons-vue';

type Side = 'a' | 'b' | 'c';
/** 与 DiffHub / 后端 Ref 四态一致 */
type SourceType = 'path' | 'text' | 'snapshot' | 'git';
type SideField = 'path' | 'text' | 'snapshot' | 'gitRepo' | 'gitPath' | 'gitRef';

interface SideInput {
  type: SourceType;
  path: string;
  text: string;
  snapshot: string;
  gitRepo: string;
  gitPath: string;
  gitRef: string;
}

interface SideDef {
  key: Side;
  label: string;
  pathPlaceholder: string;
}

interface RecentOption {
  /** 下拉里显示的一行（类型 + 名字 + 多久以前） */
  label: string;
  /** 完整引用原文，放 tooltip（避免下拉被长路径撑开） */
  title: string;
}

interface ProbeInfo {
  label: string;
  ok: boolean;
}

const props = defineProps<{
  /** 要渲染的侧（勾了「三路对比」才有 C） */
  sideDefs: SideDef[];
  /** 各侧输入状态（父级持有，本组件只读 + 通过事件回写） */
  sideInputs: Record<Side, SideInput>;
  sourceTypes: readonly SourceType[];
  sourceLabels: Record<SourceType, string>;
  threeWay: boolean;
  canBrowse: boolean;
  loading: boolean;
  /** 是否成功取到过一次历史：决定按钮上显不显示条数 */
  historyLoaded: boolean;
  historyCount: number;
  probeInfo: Record<Side, ProbeInfo>;
  recentOptions: Record<Side, RecentOption[]>;
  /** 父级请求"聚焦某侧某个输入框"：seq 自增用来重复触发同一目标 */
  focusRequest: { side: Side; kind: 'path' | 'text'; seq: number } | null;
}>();

const emit = defineEmits<{
  (e: 'update:threeWay', value: boolean): void;
  (e: 'update-field', payload: { side: Side; field: SideField; value: string }): void;
  /** 切换来源类型（父级负责落 type 并清空旧类型字段） */
  (e: 'type-change', payload: { side: Side; value: SourceType }): void;
  (e: 'probe', side: Side): void;
  (e: 'browse', payload: { side: Side; kind: 'dir' | 'file' }): void;
  (e: 'browse-git', side: Side): void;
  (e: 'recent-pick', payload: { side: Side; index: number }): void;
  (e: 'open-history'): void;
  (e: 'run'): void;
}>();

/** 每侧 6 个文本字段各一个 writable computed：get 读父级状态，set 抛 update-field */
function makeModels(side: Side) {
  const fieldModel = (field: SideField) => computed<string>({
    get: () => props.sideInputs[side][field],
    set: (value) => emit('update-field', { side, field, value }),
  });
  return {
    path: fieldModel('path'),
    text: fieldModel('text'),
    snapshot: fieldModel('snapshot'),
    gitRepo: fieldModel('gitRepo'),
    gitPath: fieldModel('gitPath'),
    gitRef: fieldModel('gitRef'),
  };
}

/**
 * reactive 会把嵌套的 computed ref 拆包 ⇒ 模板里直接 v-model="models[side].path"，
 * 赋值仍走 computed 的 setter（已实测），不需要在每个输入框手写 @input。
 */
const models = reactive({
  a: makeModels('a'),
  b: makeModels('b'),
  c: makeModels('c'),
});

function onTypePick(side: Side, value: unknown): void {
  // el-select 的 update:modelValue 是 any：这里收紧成后端 Ref 的四态之一
  const next: SourceType = (props.sourceTypes as readonly string[]).includes(String(value))
    ? (value as SourceType)
    : 'path';
  emit('type-change', { side, value: next });
}

/** 文本侧行数（空文本记 0 行，便于"0 行 = 对比新增文件"的语义） */
function textLineCount(side: Side): number {
  const s = props.sideInputs[side].text;
  return s === '' ? 0 : s.split('\n').length;
}

// ---- 聚焦：父级声明式请求，本组件执行（DOM 引用不外泄） ----
const pathFieldRefs: Partial<Record<Side, HTMLInputElement>> = {};
const textareaRefs: Partial<Record<Side, HTMLTextAreaElement>> = {};

function registerPathField(side: Side, el: unknown): void {
  if (el instanceof HTMLInputElement) pathFieldRefs[side] = el;
  else delete pathFieldRefs[side];
}

function registerTextarea(side: Side, el: unknown): void {
  if (el instanceof HTMLTextAreaElement) textareaRefs[side] = el;
  else delete textareaRefs[side];
}

watch(
  () => props.focusRequest,
  (req) => {
    if (!req) return;
    if (req.kind === 'path') {
      const el = pathFieldRefs[req.side];
      if (!el) return;
      el.focus();
      el.select?.();
      el.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    const el = textareaRefs[req.side];
    if (!el) return;
    el.focus();
    // 老浏览器 / 测试环境可能没有 scrollIntoView：有就滚到可见，没有也不影响聚焦
    el.scrollIntoView?.({ block: 'nearest' });
  },
  // flush: 'post' —— 等 v-if 分支（切类型）渲染完再取元素
  { flush: 'post' },
);
</script>

<style scoped>
.dh-sources {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
}
.dh-src-block { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dh-src-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dh-src-label {
  flex: none;
  width: 14px;
  font-size: 12px;
  font-weight: 700;
  color: var(--el-text-color-regular);
}
.dh-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 10px;
  font-size: 12px;
  border-radius: 6px;
  border: 1px solid var(--el-border-color, #d1d5db);
  background: var(--el-bg-color, #fff);
  color: var(--el-text-color-primary);
  outline: none;
}
.dh-input:focus { border-color: var(--el-color-primary); }
.dh-probe {
  flex: none;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--el-text-color-placeholder);
}
.dh-probe.err { color: var(--el-color-danger); }
.dh-src-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dh-src-note { font-size: 11px; color: var(--el-text-color-secondary); }
.dh-spacer { flex: 1; }
/* 来源类型下拉：固定窄宽，把空间留给路径/文本输入 */
.dh-type { flex: none; width: 96px; }
.dh-input-git { flex: 1 1 0; min-width: 90px; }
.dh-input-rev { flex: 0 0 108px; width: 108px; }
/* 文本来源：可编辑 textarea + 行数提示（缩进对齐到输入框起点） */
.dh-src-text { display: flex; flex-direction: column; gap: 3px; padding-left: 22px; }
.dh-textarea {
  width: 100%;
  box-sizing: border-box;
  min-height: 64px;
  padding: 6px 9px;
  font-family: var(--font-mono, "JetBrains Mono", "Consolas", monospace);
  font-size: 12px;
  line-height: 1.5;
  border-radius: 6px;
  border: 1px solid var(--el-border-color, #d1d5db);
  background: var(--el-bg-color, #fff);
  color: var(--el-text-color-primary);
  resize: vertical;
  outline: none;
}
.dh-textarea:focus { border-color: var(--el-color-primary); }
.dh-text-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--el-text-color-placeholder);
}
.dh-recent-item {
  display: inline-block;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 移动端（≤900px）：来源栏自身换行、输入框触控目标 ≥44px
   （.dh-btn 的 44px 规则在 DiffHub 的全局媒体查询里，因为按钮在多个子组件里共用） */
@media (max-width: 900px) {
  .dh-sources { padding: 6px 10px; }
  .dh-src-row { flex-wrap: wrap; gap: 6px; }
  .dh-src-block { min-width: 0; }
  .dh-src-text { padding-left: 0; }
  .dh-input { flex: 1 1 100%; height: 44px; font-size: 14px; }
  .dh-type { width: 96px; }
  .dh-input-rev { flex: 1 1 100%; width: auto; }
  .dh-probe { max-width: none; }
  .dh-textarea { min-height: 96px; font-size: 13px; }
}
</style>
