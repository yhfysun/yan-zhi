<!--
  DiffHub.vue —— 对比中心（路由 /diff）

  形态（WinMerge / Beyond Compare 的工作台心智）：
    ┌ 顶部来源栏：A / B（勾「三路对比」再多一个 C）+ 浏览 + 开始对比 ┐
    │ 选项条：忽略空白 / 忽略换行 / 忽略大小写 / 附加忽略 glob / 只看差异 │
    ├ 左：来源与摘要 ┬ 中：条目列表（目录模式） ┬ 右：详情区 ┤
    └───────────────┴──────────────────────────┴──────────────┘

  ★ 后端契约（apps/server/src/routes/diff.ts，2026-12-14）：
    · 服务端只取两侧 + 算目录条目 + 写回，**不产 unified diff**；文本对比由
      DiffTextPane 里的 @codemirror/merge 渲染两侧原文（避免两套渲染口径漂移）。
    · 引用（Ref）四态全部接入（2026-12-14 多来源入口）：每侧可选
        {path} 本机路径 / {text} 直接文本 / {snapshot} file_change 快照 id /
        {git:{repo,path,ref}} git 版本；三路对比时 A/B/C 可以来源各异。
      目录对比仍只支持 {path}（后端要求两侧都是目录），其余组合按文本对比走。
    · 写回一律带 baseline（覆盖前盘上内容必须仍等于对比时的 A），冲突由后端 409 拒绝；
      只有 {path} 引用能覆盖写回（text / snapshot / git 是只读来源）。

  ★ 写回语义（2026-12-14 用户口径）：
    · 文本逐块接受 = 用 B 的**选中的改动块**更新 A：走 POST /diff/merge（带 hunk 坐标），
      未选中的块保持 A 原样；全部接受只是"选中所有未忽略的块"，仍享受基线校验；
    · 「另存为」= POST /diff/write + saveAs，**不碰原文件**。
    · 三路合并结果 resolve 带 target：overwrite → POST /diff/write + baseline
      （整份结果不是 B 的某个块子集，hunks 表达不了，理由见 onThreeWayResolve）；
      saveAs → POST /diff/write + saveAs。

  ★ 体验契约（2026-12-14，本轮优化）：
    · 写回成功后**自动重跑**当前对比（保留来源 / 选项 / 目录里选中的条目），并轻提示「已重新加载」；
      另存为不碰原文件，只有落点正好是被对比的 A/B 文件时才刷新。
    · 选项改动：目录模式 300ms 防抖自动重跑；文本 / 三路不自动重跑，改为主按钮高亮 + 一行提示。
    · 路径可手输，也可从每侧「最近」下拉回填（localStorage 只存 {ref, at}，不存正文）。
    · 首屏引导给三个"只摆类型、不写死路径"的示例 +「上次对比」一键恢复（文本正文不落盘）。
    · Ctrl / ⌘ + Enter = 开始对比；Esc = 关历史抽屉；文本框里的普通 Enter 仍是换行。
    · 加载中显示阶段与已用秒数；截断用 el-alert 醒目提示；后端错误映射为可操作中文，原文折叠保留。
    · ≤900px 单列、按钮 ≥44px、不横向溢出（移动端可直达本路由，入口不依赖侧栏）。

  ★ 文件分工（2026-12-14 拆分：3096 → ~2200 行，行为口径不变）：
    · components/diff/DiffSourceBar.vue    —— 来源栏（三侧来源的显示与输入收集，纯展示 + emits）
    · components/diff/DiffOptionsBar.vue   —— 选项条 + 主按钮（开始 / 重新对比 / 对比中…）
    · components/diff/DiffHistoryDrawer.vue—— 历史抽屉（加载 / 空 / 失败重试三态 + 行排版）
    · components/diff/DiffEmptyGuide.vue   —— 首屏三张示例卡 +「上次对比」
    · composables/diff/useDiffHubStorage.ts—— localStorage（yz_diff_hub_*：输入 / 偏好 / 最近来源 / 上次对比）
    · composables/diff/useDiffHubHistory.ts—— 历史的加载 / 恢复（重开语义）/ 删除
    · composables/diff/useDiffHubStats.ts  —— /diff/stats 批量行数（≤100 条、失败不清空、丢弃过期响应）
  本文件保留：对比主流程、详情区分派、写回、前置校验、键盘与展示格式化（这些彼此咬合，强拆会碎）。
-->
<template>
  <div class="dh-page">
    <!-- ===== 顶栏 ===== -->
    <header class="dh-top">
      <span class="dh-badge">
        <el-icon :size="13"><Files /></el-icon>对比中心
      </span>
      <span class="dh-hint">选两侧来源 → 开始对比（Ctrl / ⌘ + Enter）；文本按 F4 / F7 在差异间跳转</span>
      <span class="dh-spacer"></span>
      <button class="dh-btn" type="button" :disabled="loading" title="重新执行当前对比" @click="runCompare">
        <el-icon :size="13"><Refresh /></el-icon>重新对比
      </button>
    </header>

    <!-- ===== 来源栏（组件：只显示状态 + 收集输入，状态在本文件） ===== -->
    <DiffSourceBar
      :side-defs="sideDefs"
      :side-inputs="sideInputs"
      :source-types="SOURCE_TYPES"
      :source-labels="SOURCE_LABELS"
      :three-way="threeWay"
      :can-browse="canBrowse"
      :loading="loading"
      :history-loaded="historyLoaded"
      :history-count="sessions.length"
      :probe-info="probeInfo"
      :recent-options="recentOptions"
      :focus-request="focusRequest"
      @update:three-way="threeWay = $event"
      @update-field="onSideFieldUpdate"
      @type-change="onSideTypeChange"
      @probe="onProbeRequest"
      @browse="onBrowseRequest"
      @browse-git="onBrowseGitRequest"
      @recent-pick="onRecentPickRequest"
      @open-history="openHistory"
      @run="runCompare"
    />

    <!-- ===== 选项条（组件：忽略口径 + 主按钮） ===== -->
    <DiffOptionsBar
      :ignore-whitespace="optIgnoreWs"
      :ignore-eol="optIgnoreEol"
      :ignore-case="optIgnoreCase"
      :only-diff="optOnlyDiff"
      :glob="optGlob"
      :options-dirty="optionsDirty"
      :last-mode="lastMode"
      :loading="loading"
      @update:ignore-whitespace="optIgnoreWs = $event"
      @update:ignore-eol="optIgnoreEol = $event"
      @update:ignore-case="optIgnoreCase = $event"
      @update:only-diff="optOnlyDiff = $event"
      @update:glob="optGlob = $event"
      @run="runCompare"
    />

    <!-- ===== 主体三栏 ===== -->
    <div class="dh-body">
      <!-- 左：来源与摘要 -->
      <aside class="dh-left">
        <div class="dh-sec">来源</div>
        <div class="dh-src-item">
          <b>A · {{ SOURCE_LABELS[sideInputs.a.type] }}</b>
          <span :title="sourceLabel('a')">{{ sourceLabel('a') }}</span>
        </div>
        <div class="dh-src-item">
          <b>B · {{ SOURCE_LABELS[sideInputs.b.type] }}</b>
          <span :title="sourceLabel('b')">{{ sourceLabel('b') }}</span>
        </div>
        <div v-if="threeWay" class="dh-src-item">
          <b>C · {{ SOURCE_LABELS[sideInputs.c.type] }}</b>
          <span :title="sourceLabel('c')">{{ sourceLabel('c') }}</span>
        </div>

        <template v-if="dirResult">
          <div class="dh-sec">目录摘要</div>
          <div class="dh-stat-grid">
            <div class="dh-stat-cell"><span>新增</span><em class="add">{{ dirResult.summary.added }}</em></div>
            <div class="dh-stat-cell"><span>删除</span><em class="del">{{ dirResult.summary.removed }}</em></div>
            <div class="dh-stat-cell"><span>修改</span><em class="mod">{{ dirResult.summary.modified }}</em></div>
            <div class="dh-stat-cell"><span>相同</span><em>{{ dirResult.summary.unchanged }}</em></div>
            <div class="dh-stat-cell"><span>条目总数</span><em>{{ dirResult.summary.total }}</em></div>
          </div>
          <div class="dh-src-item"><b>A 根</b><span :title="dirResult.aRoot">{{ dirResult.aRoot }}</span></div>
          <div class="dh-src-item"><b>B 根</b><span :title="dirResult.bRoot">{{ dirResult.bRoot }}</span></div>
        </template>

        <template v-else-if="textResult">
          <div class="dh-sec">文本统计</div>
          <div class="dh-stat-grid">
            <div class="dh-stat-cell"><span>新增行</span><em class="add">{{ textResult.stat.truncated ? '—' : textResult.stat.added }}</em></div>
            <div class="dh-stat-cell"><span>删除行</span><em class="del">{{ textResult.stat.truncated ? '—' : textResult.stat.deleted }}</em></div>
          </div>
          <el-alert
            v-if="textResult.stat.truncated"
            class="dh-trunc-alert"
            type="warning"
            show-icon
            :closable="false"
            title="行数统计已截断"
            description="超过服务端统计上限（5000 行），未计算增删行数；并排对比仍可查看全文。"
          />
          <div class="dh-src-item"><b>A</b><span :title="textResult.a.path">{{ textResult.a.path || '（文本引用，无路径）' }}</span></div>
          <div class="dh-src-item"><b>B</b><span :title="textResult.b.path">{{ textResult.b.path || '（文本引用，无路径）' }}</span></div>
        </template>

        <template v-else-if="threeResult">
          <div class="dh-sec">三路统计</div>
          <div class="dh-src-item"><b>缺失</b><span>{{ threeResult.missingCount }} 侧</span></div>
          <div class="dh-src-item"><b>A</b><span :title="threeResult.a?.path">{{ threeResult.a?.path || '（缺失）' }}</span></div>
          <div class="dh-src-item"><b>B</b><span :title="threeResult.b?.path">{{ threeResult.b?.path || '（缺失）' }}</span></div>
          <div class="dh-src-item"><b>C</b><span :title="threeResult.c?.path">{{ threeResult.c?.path || '（缺失）' }}</span></div>
        </template>

        <!-- 目录遍历 / 大文件读取是一次性请求，后端没有进度流 → 至少让用户看到"还在跑、跑了多久" -->
        <div v-if="loading" class="dh-note dh-loading-note">
          <el-icon class="spin" :size="12"><Loading /></el-icon>
          {{ loadingStageText }}…<template v-if="elapsedSec >= 1">已用 {{ elapsedSec }} 秒</template>
        </div>

        <!-- 截断必须显式提示：目录很大时服务端只回前 N 条，用户不能以为"就这些" -->
        <el-alert
          v-if="dirResult?.truncated"
          class="dh-trunc-alert"
          type="warning"
          show-icon
          :closable="false"
          title="条目已截断"
          description="目录文件过多，列表只包含服务端返回的部分条目。可用「附加忽略 glob」或「只看差异」缩小范围。"
        />

        <div v-for="(w, i) in warningList" :key="'w' + i" class="dh-banner warn">
          <el-icon :size="12"><Warning /></el-icon>{{ w }}
        </div>

        <!-- 展示映射后的可操作文案；后端原文放 title，避免把长错误直接糊在界面上 -->
        <div v-if="compareError" class="dh-banner err" :title="compareErrorRaw || compareError">
          <el-icon :size="12"><Warning /></el-icon>{{ compareError }}
        </div>
      </aside>

      <!-- 中：条目列表（目录模式用 DirDiffTable；文本/三路用两侧摘要行） -->
      <section class="dh-list">
        <div class="dh-list-head">
          <template v-if="dirResult">条目（{{ dirResult.entries.length }}）</template>
          <template v-else-if="threeResult">三路来源（{{ sideRows.length }}）</template>
          <template v-else>两侧来源（{{ sideRows.length }}）</template>
        </div>

        <div v-if="dirResult?.truncated" class="dh-banner warn list">
          <el-icon :size="12"><Warning /></el-icon>条目已截断，列表不完整
        </div>

        <div class="dh-list-inner">
          <DirDiffTable
            v-if="dirResult"
            :entries="dirResult.entries"
            :selected="selectedRel"
            :loading="loading"
            :stats="dirStats"
            :stats-loading="statsLoading"
            @select="selectEntry"
            @request-stats="requestDirStats"
          />
          <div v-else-if="sideRows.length" class="dh-sides">
            <div v-for="s in sideRows" :key="s.label" class="dh-side-row">
              <span class="dh-side-tag">{{ s.label }}</span>
              <span class="dh-side-path" :title="s.path">{{ s.path || '（无路径）' }}</span>
              <span class="dh-side-meta">
                {{ s.exists ? `${fmtSize(s.size)}${s.encodingLabel ? ' · ' + s.encodingLabel : ''}` : '不存在' }}
              </span>
            </div>
          </div>
          <div v-else class="dh-empty-small">尚未对比，先在上方选择来源并点「开始对比」。</div>
        </div>
      </section>

      <!-- 右：详情区 -->
      <section class="dh-detail">
        <div class="dh-detail-head">
          <span class="dh-detail-name" :title="detailTitle">{{ detailTitle }}</span>
          <span v-if="detailStat && !detailStat.truncated" class="dh-detail-stat">
            <em class="add">+{{ detailStat.added }}</em>
            <em class="del">−{{ detailStat.deleted }}</em>
          </span>
          <span class="dh-spacer"></span>
          <button v-if="canSaveAs" class="dh-btn" type="button" :disabled="writing" @click="saveAs">
            另存为…
          </button>
        </div>

        <div class="dh-detail-body">
          <!-- 首屏引导（组件）：示例只摆来源类型、不写死路径；「上次对比」一键恢复 -->
          <DiffEmptyGuide
            v-if="detail.kind === 'empty' && firstRun"
            :hint="guideHint"
            :last-label="lastCompareLabel"
            :can-browse="canBrowse"
            @apply-example="applyExample"
            @restore-last="restoreLastCompare"
          />

          <!-- 空态 -->
          <div v-else-if="detail.kind === 'empty'" class="dh-placeholder">
            <el-icon :size="26"><Files /></el-icon>
            <p>{{ detail.hint }}</p>
          </div>

          <!-- 加载态 -->
          <div v-else-if="detail.kind === 'loading'" class="dh-placeholder">
            <el-icon :size="20" class="spin"><Loading /></el-icon>
            <p>{{ detail.hint }}</p>
            <p v-if="elapsedHint" class="dh-note">{{ elapsedHint }}</p>
          </div>

          <!-- 错误态：后端错误原文 + 明确提示，不静默 -->
          <div v-else-if="detail.kind === 'error'" class="dh-placeholder err">
            <el-icon :size="24"><Warning /></el-icon>
            <p>{{ detail.message }}</p>
            <!-- 原文保留但折叠：已知错误看映射文案，未知错误随时能展开原文排查 -->
            <details v-if="detail.raw && detail.raw !== detail.message" class="dh-raw-err">
              <summary>后端原始信息</summary>
              <pre>{{ detail.raw }}</pre>
            </details>
            <p class="dh-note">可以修改来源后重新对比；若目标是目录，请确认两侧都是目录。</p>
          </div>

          <!-- 说明态（二进制 / 超限等） -->
          <div v-else-if="detail.kind === 'notice'" class="dh-placeholder">
            <el-icon :size="24"><Warning /></el-icon>
            <p>{{ detail.message }}</p>
          </div>

          <!-- 文本对比 -->
          <div v-else-if="detail.kind === 'text'" class="dh-pane">
            <DiffTextPane
              ref="textPaneRef"
              :a-text="detail.data.a.text"
              :b-text="detail.data.b.text"
              :language="detail.title"
              :ignore-whitespace="optIgnoreWs"
              :read-only="true"
              @accept="onTextAccept"
              @notify="onNotify"
            />
          </div>

          <!-- 图片对比 -->
          <div v-else-if="detail.kind === 'image'" class="dh-pane">
            <ImageDiffPane
              :a-base64="detail.aBase64"
              :b-base64="detail.bBase64"
              :a-name="detail.aName"
              :b-name="detail.bName"
            />
          </div>

          <!-- 表格对比 -->
          <div v-else-if="detail.kind === 'table'" class="dh-pane">
            <TableDiffPane
              :a-text="detail.aText"
              :b-text="detail.bText"
              :delimiter="detail.delimiter"
            />
          </div>

          <!-- 三路合并 -->
          <div v-else-if="detail.kind === 'threeway'" class="dh-pane">
            <ThreeWayPane
              :base-text="detail.baseText"
              :ours-text="detail.oursText"
              :theirs-text="detail.theirsText"
              :ours-name="detail.oursName"
              :theirs-name="detail.theirsName"
              @resolve="onThreeWayResolve"
              @notify="onNotify"
            />
          </div>
        </div>
      </section>
    </div>

    <!-- ===== 历史抽屉（组件）：最近 30 次对比（服务端自动落库） =====
         点一条 = 把 A/B/C 引用与选项灌回来源栏并**重新对比**
         （重开语义与文本正文缺失的处理见 composables/diff/useDiffHubHistory.ts）。 -->
    <DiffHistoryDrawer
      v-model:open="historyOpen"
      :loading="historyLoading"
      :error="historyError"
      :rows="historyRows"
      :deleting-id="deletingId"
      @retry="loadHistory"
      @restore="onHistoryRestore"
      @remove="onHistoryRemove"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { ElAlert, ElIcon, ElMessage, ElMessageBox } from 'element-plus';
import { Files, Loading, Refresh, Warning } from '@element-plus/icons-vue';
import { api } from '../api/client';
import DirDiffTable from '../components/diff/DirDiffTable.vue';
import DiffEmptyGuide from '../components/diff/DiffEmptyGuide.vue';
import DiffHistoryDrawer from '../components/diff/DiffHistoryDrawer.vue';
import DiffOptionsBar from '../components/diff/DiffOptionsBar.vue';
import DiffSourceBar from '../components/diff/DiffSourceBar.vue';
import { useDiffHubHistory, type DiffSessionItem } from '../composables/diff/useDiffHubHistory';
import { useDiffHubStats } from '../composables/diff/useDiffHubStats';
import {
  SOURCE_LABELS, SOURCE_TYPES, isTextBodyMissing, isTextRef, useDiffHubStorage,
  type DiffRef, type RecentSource, type Side, type SideField, type SourceType,
} from '../composables/diff/useDiffHubStorage';

import { chunkToHunk, rangeToLines } from '../components/diff/diffChunkLines';
import DiffTextPane from '../components/diff/DiffTextPane.vue';
import ImageDiffPane from '../components/diff/ImageDiffPane.vue';
import TableDiffPane from '../components/diff/TableDiffPane.vue';
import ThreeWayPane from '../components/diff/ThreeWayPane.vue';

// ============================ 后端契约类型 ============================
// 与 apps/server/src/services/diff-compare.ts / routes/diff.ts 返回体逐字段对齐。

type DiffStatus = 'added' | 'removed' | 'modified' | 'unchanged';

interface DirEntry {
  rel: string;
  status: DiffStatus;
  aSize?: number;
  bSize?: number;
  aMtime?: number;
  bMtime?: number;
  hashCompared?: boolean;
  hashSkipped?: boolean;
}

interface DirCompareResult {
  mode: 'dir';
  summary: { added: number; removed: number; modified: number; unchanged: number; total: number };
  entries: DirEntry[];
  truncated: boolean;
  aRoot: string;
  bRoot: string;
}

interface DiffSide {
  path: string;
  exists: boolean;
  size: number;
  mtimeMs: number;
  binary: boolean;
  text: string;
  encoding?: string;
  encodingLabel?: string;
}

interface TextCompareResult {
  mode: 'text';
  binary: boolean;
  tooLarge?: boolean;
  a: DiffSide;
  b: DiffSide;
  stat: { added: number; deleted: number; truncated: boolean };
  warnings?: string[];
}

interface ThreewayResult {
  mode: 'threeway';
  a: DiffSide | null;
  b: DiffSide | null;
  c: DiffSide | null;
  sides: Array<{ kind: string; exists: boolean; error: string; meta: unknown }>;
  missingCount: number;
}

type CompareResult = DirCompareResult | TextCompareResult | ThreewayResult;

interface WriteOk {
  ok: boolean;
  path: string;
  encoding: string;
  encodingLabel: string;
  bytes: number;
  size: number;
  mtime: number;
}

interface HunkRange { newStart: number; newEnd: number }

/**
 * 发给 POST /diff/merge 的 hunk（后端 2026-12-14 起同时接受新/老两套坐标）。
 * 纯删除块在 B 侧没有可见行，新坐标只能按上下文扩张、容易与后端 hunk 不相交 →
 * 有 A 侧区间时优先发老坐标（见 prepareMergeHunks）。
 */
type MergeHunk = { newStart: number; newEnd: number } | { oldStart: number; oldEnd: number };

/** @codemirror/merge 的 chunk 坐标（DiffTextPane 通过 defineExpose 暴露 chunks） */
interface TextPaneChunk {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

// ============================ 详情区状态机 ============================

interface TextDetail { kind: 'text'; data: TextCompareResult; title: string }
interface ImageDetail { kind: 'image'; aBase64: string; bBase64: string; aName: string; bName: string }
interface TableDetail { kind: 'table'; aText: string; bText: string; delimiter: string; title: string; bPath: string }
interface ThreewayDetail {
  kind: 'threeway';
  baseText: string;
  oursText: string;
  theirsText: string;
  oursName: string;
  theirsName: string;
  basePath: string;
}

type DetailView =
  | { kind: 'empty'; hint: string }
  | { kind: 'loading'; hint: string }
  /** raw：后端原文（message 是映射后的可操作文案；两者不同时详情里折叠展示原文） */
  | { kind: 'error'; message: string; raw?: string }
  | { kind: 'notice'; message: string }
  | TextDetail
  | ImageDetail
  | TableDetail
  | ThreewayDetail;

/** 图片扩展名（与后端 /diff/raw 的 mime 表一致；本版只放行常见位图） */
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);
const TABLE_EXTS = new Set(['csv', 'tsv']);

// ============================ 持久化 / 偏好（组合式：useDiffHubStorage） ============================
/**
 * 三侧输入、选项偏好、最近来源、「上次对比」都由 useDiffHubStorage 持有：
 * 键前缀 yz_diff_hub_，只记输入与引用、**不记对比结果**（结果依赖盘上当时内容，重进页面必须重对比）。
 * 视图只读这些状态、并在对比成功后触发写入 —— localStorage 键名与数据形状不在本文件里改。
 */
const {
  sideInputs,
  threeWay,
  optIgnoreWs,
  optIgnoreEol,
  optIgnoreCase,
  optGlob,
  optOnlyDiff,
  globList,
  recentSources,
  lastCompare,
  recordRecentSources,
  writeLastCompare,
} = useDiffHubStorage();

// ============================ 最近来源 / 上次对比（展示） ============================
/** 下拉里的一行：类型 + 名字 + 多久以前（完整路径放 tooltip，避免下拉被长路径撑开） */
function recentLabel(rs: RecentSource): string {
  return `${refShortLabel(rs.ref)} · ${relTime(rs.at)}`;
}

/** 引用的短名（最近来源下拉用）：路径取 basename，快照/Git 给可读标识 */
function refShortLabel(ref: DiffRef): string {
  if (isTextRef(ref)) return '文本';
  if (ref.snapshot) return `快照 ${ref.snapshot}`;
  if (ref.git) return `Git ${baseName(ref.git.path) || ref.git.path}`;
  const p = String(ref.path || '');
  return baseName(p) || p || '路径';
}

function onRecentPick(side: Side, command: unknown): void {
  const rs = recentSources.value[side][Number(command)];
  if (!rs) return;
  applyRefToSide(side, rs.ref);
  probes[side] = null;
  if (sideInputs[side].type === 'path') void probe(side);
  ElMessage.info(`已填入 ${side.toUpperCase()} 侧的上次来源，点「开始对比」生效`);
}

/** 一键恢复上次对比：复用历史会话的恢复逻辑（含缺正文时的重新粘贴提示），恢复完直接重跑 */
function restoreLastCompare(): void {
  const rec = lastCompare.value;
  if (!rec) return;
  void restoreSession({
    id: 'last-compare',
    kind: rec.threeWay ? 'threeway' : 'text',
    aRef: rec.a,
    bRef: rec.b,
    cRef: rec.c,
    options: rec.options,
    createdAt: rec.at,
  });
}

// ============================ 路径浏览 / 校验 ============================
/**
 * 原生选路只认 preload 里确实暴露过的方法（已核对 apps/desktop/preload.cjs:431-437）：
 *   dialog.showOpenDir({ title, directory:false }) → 选文件（主进程将 directory:false 映射为 openFile）
 *   dialog.showOpenDir({ title })                 → 选文件夹
 * 没有 Electron（Web / 移动端）就只留手输，不臆造 API。
 */
interface ElectronDialog {
  showOpenDir?: (opts?: { title?: string; directory?: boolean }) => Promise<string | null>;
}

const electronDialog: ElectronDialog | undefined = typeof window === 'undefined'
  ? undefined
  : ((window as unknown as { electronAPI?: { dialog?: ElectronDialog } }).electronAPI?.dialog);
const canBrowse = !!electronDialog?.showOpenDir;

function readPath(side: Side): string {
  return sideInputs[side].path;
}

function writePath(side: Side, value: string): void {
  sideInputs[side].path = value;
}

interface Probe {
  exists: boolean;
  isDir?: boolean;
  size?: number;
  loading?: boolean;
  error?: string;
}

const probes = reactive<Record<Side, Probe | null>>({ a: null, b: null, c: null });
const probeTokens: Record<Side, number> = { a: 0, b: 0, c: 0 };

/** 路径即时校验：blur 时问一次 /diff/stat，让"填错了/不存在"在点对比前就可见 */
async function probe(side: Side): Promise<void> {
  const target = readPath(side).trim();
  const token = ++probeTokens[side];
  if (!target) {
    probes[side] = null;
    return;
  }
  probes[side] = { exists: false, loading: true };
  const r = await api.get<{ exists?: boolean; isDir?: boolean; size?: number }>(
    `/diff/stat?path=${encodeURIComponent(target)}`,
  );
  if (token !== probeTokens[side]) return; // 期间又改了路径：丢弃过期结果
  if ('error' in r) {
    probes[side] = { exists: false, error: r.error };
    return;
  }
  probes[side] = {
    exists: Boolean(r.data.exists),
    isDir: Boolean(r.data.isDir),
    size: r.data.size,
  };
}

function probeLabel(side: Side): string {
  const p = probes[side];
  if (!p) return '';
  if (p.loading) return '检查中…';
  if (p.error) return p.error;
  if (!p.exists) return '不存在';
  if (p.isDir) return '目录';
  return `文件${p.size != null ? ' · ' + fmtSize(p.size) : ''}`;
}

function probeOk(side: Side): boolean {
  const p = probes[side];
  return !p || p.loading || p.exists;
}

function onBrowseCommand(side: Side, command: unknown): void {
  const kind: 'dir' | 'file' = command === 'dir' ? 'dir' : 'file';
  void browse(side, kind);
}

async function browse(side: Side, kind: 'dir' | 'file'): Promise<void> {
  if (!electronDialog?.showOpenDir) return;
  try {
    const picked = await electronDialog.showOpenDir(kind === 'dir'
      ? { title: `选择 ${side.toUpperCase()} 侧目录` }
      : { title: `选择 ${side.toUpperCase()} 侧文件`, directory: false });
    if (!picked) return;
    writePath(side, picked);
    void probe(side);
  } catch (e) {
    ElMessage.error(`打开文件选择器失败：${errText(e)}`);
  }
}

/** git 来源的仓库目录：只选目录，写进该侧的 gitRepo 字段 */
async function browseGitRepo(side: Side): Promise<void> {
  if (!electronDialog?.showOpenDir) return;
  try {
    const picked = await electronDialog.showOpenDir({ title: `选择 ${side.toUpperCase()} 侧的 Git 仓库目录` });
    if (!picked) return;
    sideInputs[side].gitRepo = picked;
  } catch (e) {
    ElMessage.error(`打开目录选择器失败：${errText(e)}`);
  }
}

// ============================ 首屏引导（示例只摆类型，不写死路径） ============================

/**
 * 聚焦请求（声明式）：路径框 / textarea 的 DOM 引用只在 DiffSourceBar 内部有效，
 * 父级只声明"要让哪一侧的哪类输入框聚焦"，seq 自增用于重复触发同一目标
 * （见 DiffSourceBar 里的 focusRequest watch）。
 */
const focusRequest = ref<{ side: Side; kind: 'path' | 'text'; seq: number } | null>(null);

function focusSide(side: Side, kind: 'path' | 'text'): void {
  focusRequest.value = { side, kind, seq: (focusRequest.value?.seq ?? 0) + 1 };
}

const guideHint = ref('');

type GuideExample = 'dirs' | 'files' | 'git';

/**
 * 示例卡：只把来源类型摆好并提示下一步，**不填任何路径**。
 * 写死示例路径会在用户机器上必然不存在，反而制造一次"路径不存在"的假失败。
 */
function applyExample(kind: GuideExample): void {
  if (kind === 'git') {
    sideInputs.a.type = 'git';
    sideInputs.b.type = 'path';
    probes.a = null;
    guideHint.value = '已把 A 切到「Git」、B 切到「路径」：填 A 的仓库目录 / 仓库内路径 / rev，再填 B 的盘上文件路径，然后点「开始对比」。';
    focusSide('a', 'path');
    return;
  }
  sideInputs.a.type = 'path';
  sideInputs.b.type = 'path';
  probes.a = null;
  probes.b = null;
  guideHint.value = kind === 'dirs'
    ? '已把 A / B 切到「路径」：分别填两个目录的绝对路径（桌面端点「浏览」更快），然后点「开始对比」。'
    : '已把 A / B 切到「路径」：分别填两个文件的绝对路径；图片按像素并排，csv / tsv 按行列对齐，其余按文本并排。';
  focusSide('a', 'path');
}

// ============================ 来源 → Ref ============================

/** 文本侧行数（空文本记 0 行，便于"0 行 = 对比新增文件"的语义） */
function textLineCount(side: Side): number {
  const s = sideInputs[side].text;
  return s === '' ? 0 : s.split('\n').length;
}

/** 左侧摘要/名称用的来源描述（不校验，只展示） */
function sourceLabel(side: Side): string {
  const s = sideInputs[side];
  if (s.type === 'path') return s.path || '（未填写）';
  if (s.type === 'text') return `直接文本（${textLineCount(side)} 行）`;
  if (s.type === 'snapshot') return s.snapshot ? `快照 ${s.snapshot}` : '（未填写快照 ID）';
  const repo = s.gitRepo.trim();
  const file = s.gitPath.trim();
  const rev = s.gitRef.trim() || 'HEAD';
  return repo && file ? `${repo}@${rev}:${file}` : '（git 引用未填全）';
}

/**
 * 把某一侧的输入换成后端 Ref 形态。
 * 必填项缺失时返回 error（调用方原样展示，不静默发一个空引用出去）。
 */
function resolveRefInput(side: Side): { ref: DiffRef; label: string } | { error: string } {
  const s = sideInputs[side];
  const tag = side.toUpperCase();
  if (s.type === 'path') {
    const p = s.path.trim();
    if (!p) return { error: `${tag} 侧未填写路径` };
    return { ref: { path: p }, label: p };
  }
  if (s.type === 'text') {
    // 空文本也是合法的一侧（对比"新增文件"：A 为空、B 有内容）
    return { ref: { text: s.text }, label: `${tag} 侧：直接文本（${textLineCount(side)} 行）` };
  }
  if (s.type === 'snapshot') {
    const id = s.snapshot.trim();
    if (!id) return { error: `${tag} 侧未填写快照 ID（file_change 的 id）` };
    return { ref: { snapshot: id }, label: `快照 ${id}` };
  }
  const repo = s.gitRepo.trim();
  const file = s.gitPath.trim();
  if (!repo || !file) return { error: `${tag} 侧 git 引用需要「仓库目录」与「仓库内路径」` };
  const rev = s.gitRef.trim() || 'HEAD';
  return { ref: { git: { repo, path: file, ref: rev } }, label: `${repo}@${rev}:${file}` };
}

/**
 * 切换来源类型：清空该侧**所有**输入，避免上一类型的值被当成新类型发出去
 * （要求：切类型不串味。宁可让用户重填，也不能把路径当快照 ID 发走）。
 */
function onTypeChange(side: Side): void {
  const s = sideInputs[side];
  s.path = '';
  s.text = '';
  s.snapshot = '';
  s.gitRepo = '';
  s.gitPath = '';
  s.gitRef = 'HEAD';
  probes[side] = null;
}

/** 来源栏要渲染的侧（勾了「三路对比」才有 C） */
const sideDefs = computed(() => {
  const list: Array<{ key: Side; label: string; pathPlaceholder: string }> = [
    { key: 'a', label: 'A', pathPlaceholder: 'A 侧：文件或目录的绝对路径' },
    { key: 'b', label: 'B', pathPlaceholder: 'B 侧：文件或目录的绝对路径' },
  ];
  if (threeWay.value) {
    list.push({
      key: 'c',
      label: 'C',
      pathPlaceholder: 'C 侧：文件绝对路径（A=基准 / B=我方 / C=对方，只支持文本文件）',
    });
  }
  return list;
});

// ============================ 对比主流程 ============================

const result = ref<CompareResult | null>(null);
/**
 * 上一次对比实际发出的引用（写回时判断 A 侧是不是磁盘路径来源）。
 * 不能拿结果里的 side.path 猜：git 引用的 path 是 `repo@rev:file` 伪路径，
 * 照它写回会凭空造出一个怪文件。
 */
const lastRefs = ref<{ a: DiffRef | null; b: DiffRef | null; c: DiffRef | null }>({ a: null, b: null, c: null });
const loading = ref(false);
const compareError = ref('');
/** 后端错误原文（展示映射文案时仍保留，放 tooltip / 详情折叠区） */
const compareErrorRaw = ref('');
const selectedRel = ref('');
const writing = ref(false);
const detail = ref<DetailView>({
  kind: 'empty',
  hint: '给 A / B 两侧选来源（路径 / 文本 / 快照 / Git）后点「开始对比」。目录对目录出条目列表，其余按文本对比。',
});

/** 还没跑过对比、也没有错误 → 右侧给首屏引导（"目录两一致"这类空态不走这里） */
const firstRun = computed(() => (
  !result.value && !loading.value && !compareError.value && detail.value.kind === 'empty'
));

/** 上一次成功的对比模式（''=还没对比过）：决定加载文案、选项是否自动重跑 */
const lastMode = ref<'dir' | 'text' | 'threeway' | ''>('');
/** 当前结果是不是用"旧选项"算出来的（改完选项还没重算） */
const optionsDirty = ref(false);

/** 加载耗时（目录遍历 / 大文件读取没有进度流，只能如实说"跑了多久"） */
const elapsedSec = ref(0);
let elapsedTimer: ReturnType<typeof setInterval> | null = null;

function startElapsedClock(): void {
  stopElapsedClock();
  const startedAt = Date.now();
  elapsedSec.value = 0;
  elapsedTimer = setInterval(() => {
    elapsedSec.value = Math.floor((Date.now() - startedAt) / 1000);
  }, 1000);
}

function stopElapsedClock(): void {
  if (elapsedTimer) clearInterval(elapsedTimer);
  elapsedTimer = null;
  elapsedSec.value = 0;
}

/** 本次对比是不是目录对目录（前置校验现探出来；加载文案据此说"遍历目录"还是"读取文件"） */
const comparingDirMode = ref(false);
const loadingStageText = computed(() => (
  comparingDirMode.value ? '正在遍历并比对目录' : '正在读取两侧内容并计算差异'
));

const elapsedHint = computed(() => {
  if (elapsedSec.value < 2) return '';
  const base = `${loadingStageText.value}…已用 ${elapsedSec.value} 秒`;
  return elapsedSec.value >= 8 ? `${base}；目录 / 文件很大时会慢一些，请稍候` : base;
});

// ============================ 选项变更反馈 ============================
/**
 * 选项（忽略空白 / 只看差异 / 忽略 glob …）只影响"算差异的口径"，改完必须重算才看得到。
 *
 * · 目录模式：300ms 防抖**自动重跑** —— 看列表本来就要重排，直接刷新最省事；
 * · 文本 / 三路：**不自动重跑**（会打断正在读的并排视图），改为按钮高亮 + 一行提示。
 */
const AUTO_RERUN_DELAY = 300;
let autoRerunTimer: ReturnType<typeof setTimeout> | null = null;
/** 防抖到点时上一次对比还没结束 → 等 loading 结束补跑一次，别把这次改动丢掉 */
let pendingAutoRerun = false;
/**
 * 恢复历史 / 上次对比时 option 会成批写入：这期间不触发"选项已改"与自动重跑。
 * 由 useDiffHubHistory 的 setRestoring 在恢复前后置位（见下方组合式调用）。
 */
let restoring = false;

function scheduleAutoRerun(): void {
  if (autoRerunTimer) clearTimeout(autoRerunTimer);
  autoRerunTimer = setTimeout(() => {
    autoRerunTimer = null;
    if (loading.value || preflighting) {
      pendingAutoRerun = true;
      return;
    }
    // 自动重跑（选项防抖）：不写历史，见 CompareRunOptions.saveHistory
    void doCompare({ keepSelection: true, saveHistory: false });
  }, AUTO_RERUN_DELAY);
}

watch(loading, (value) => {
  if (value || !pendingAutoRerun) return;
  pendingAutoRerun = false;
  void doCompare({ keepSelection: true, saveHistory: false });
});

watch([optIgnoreWs, optIgnoreEol, optIgnoreCase, optGlob, optOnlyDiff], () => {
  if (restoring || !lastMode.value) return; // 还没对比过：选项先攒着，不打扰
  optionsDirty.value = true;
  if (lastMode.value === 'dir') scheduleAutoRerun();
});

/** 只有 {path} 引用能覆盖写回（text / snapshot / git 都是只读来源）；返回可写路径，空串=不可写 */
const aWritablePath = computed(() => {
  const a = lastRefs.value.a;
  return a && typeof a.path === 'string' ? a.path : '';
});

/** 详情请求序号：快速连点目录条目时，只认最后一次的结果（防止旧响应覆盖新选择） */
let detailToken = 0;

const dirResult = computed<DirCompareResult | null>(() => {
  const r = result.value;
  return r && r.mode === 'dir' ? r : null;
});
const textResult = computed<TextCompareResult | null>(() => {
  const r = result.value;
  return r && r.mode === 'text' ? r : null;
});
const threeResult = computed<ThreewayResult | null>(() => {
  const r = result.value;
  return r && r.mode === 'threeway' ? r : null;
});

const warningList = computed<string[]>(() => {
  const out: string[] = [];
  if (textResult.value?.warnings?.length) out.push(...textResult.value.warnings);
  if (threeResult.value && threeResult.value.missingCount > 0) {
    out.push(`${threeResult.value.missingCount} 个引用不存在（缺失侧按空内容参与对比）`);
  }
  return out;
});

const sideRows = computed(() => {
  const r = result.value;
  if (!r) return [];
  if (r.mode === 'dir') return [];
  if (r.mode === 'text') {
    return [
      { label: 'A', path: r.a.path, exists: r.a.exists, size: r.a.size, encodingLabel: r.a.encodingLabel },
      { label: 'B', path: r.b.path, exists: r.b.exists, size: r.b.size, encodingLabel: r.b.encodingLabel },
    ];
  }
  return [
    { label: 'A（基准）', path: r.a?.path ?? '', exists: Boolean(r.a?.exists), size: r.a?.size ?? 0, encodingLabel: r.a?.encodingLabel },
    { label: 'B（我方）', path: r.b?.path ?? '', exists: Boolean(r.b?.exists), size: r.b?.size ?? 0, encodingLabel: r.b?.encodingLabel },
    { label: 'C（对方）', path: r.c?.path ?? '', exists: Boolean(r.c?.exists), size: r.c?.size ?? 0, encodingLabel: r.c?.encodingLabel },
  ];
});

const detailTitle = computed(() => {
  const d = detail.value;
  if (d.kind === 'text' || d.kind === 'table') return d.title;
  if (d.kind === 'image') return `${d.aName} ↔ ${d.bName}`;
  if (d.kind === 'threeway') return `三路合并：${d.oursName} ↔ ${d.theirsName}`;
  return '';
});

const detailStat = computed(() => {
  const d = detail.value;
  if (d.kind === 'text') return d.data.stat;
  if (textResult.value) return textResult.value.stat;
  return null;
});

const canSaveAs = computed(() => detail.value.kind === 'text' || detail.value.kind === 'table');

// ============================ 历史会话（组合式：useDiffHubHistory） ============================
/**
 * 加载 / 恢复 / 删除与「重开」语义都在 useDiffHubHistory：会话只存引用与选项，
 * 恢复一律重跑 /diff/compare；文本侧正文缺失时只提示重新粘贴、**不发请求**。
 * 本文件只留"把会话渲染成一行文字"的格式化函数（时间 / 类型 / 摘要 / 引用短名）。
 */
const {
  historyOpen,
  historyLoaded,
  historyLoading,
  historyError,
  sessions,
  deletingId,
  openHistory,
  loadHistory,
  removeSession,
  restoreSession,
  applyRefToSide,
} = useDiffHubHistory({
  sideInputs,
  threeWay,
  options: {
    ignoreWs: optIgnoreWs,
    ignoreEol: optIgnoreEol,
    ignoreCase: optIgnoreCase,
    glob: optGlob,
    onlyDiff: optOnlyDiff,
  },
  runCompare: () => runCompare(),
  focusSide,
  setRestoring: (value) => { restoring = value; },
});

/** 时间戳兼容秒/毫秒（部分后端表存秒），无效值返回 0 */
function normalizeTs(ts: unknown): number {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e12 ? n * 1000 : n;
}

function fmtClock(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前；超过 30 天直接给日期 */
function relTime(ts: unknown): string {
  const value = normalizeTs(ts);
  if (!value) return '—';
  const diff = Date.now() - value;
  if (diff < 0) return fmtClock(value);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return fmtClock(value);
}

/** 会话类型：文本 / 目录 / 三路 */
function kindLabel(kind: string): string {
  if (kind === 'dir' || kind === 'directory') return '目录';
  if (kind === 'threeway' || kind === 'three-way') return '三路';
  return '文本';
}

/**
 * 一侧引用的短名：路径取 basename；非路径来源显示「文本 / 快照 / Git」
 * （统一用这几个中文词，避免把 git 的 `repo@rev:file` 伪路径当成文件名）。
 */
function refName(ref: DiffRef | null | undefined): string {
  if (!ref) return '—';
  if (isTextRef(ref)) return '文本';
  if (ref.snapshot) return '快照';
  if (ref.git) return 'Git';
  const p = String(ref.path || '');
  return baseName(p) || p || '—';
}

/** 一行的摘要：目录 +N −M ~K；文本 +added −deleted；三路给缺失侧数 */
function summaryLabel(s: DiffSessionItem): string {
  const sum = (s.summary ?? {}) as Record<string, unknown>;
  const num = (v: unknown): number | null => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  if (s.kind === 'dir' || s.kind === 'directory') {
    const added = num(sum.added) ?? 0;
    const deleted = num(sum.removed) ?? num(sum.deleted) ?? 0;
    const modified = num(sum.modified) ?? 0;
    return `+${added} −${deleted} ~${modified}`;
  }
  if (s.kind === 'threeway' || s.kind === 'three-way') {
    // 后端三路 summary 形状是 {sides, missingCount}（不是 added/removed）→ 文案单独处理
    const missing = num(sum.missingCount) ?? num(sum.missing);
    return missing == null ? '三路' : `三路 · 缺失 ${missing} 侧`;
  }
  if (sum.truncated === true) return '大改动';
  return `+${num(sum.added) ?? 0} −${num(sum.deleted) ?? 0}`;
}

/** 一行的完整 tooltip：时间 + 各侧引用原文 */
function sessionTitle(s: DiffSessionItem): string {
  const refs = [s.aRef, s.bRef, s.cRef].filter((r): r is DiffRef => Boolean(r)).map((r) => refDesc(r));
  return [
    fmtClock(normalizeTs(s.createdAt)),
    ...refs,
    '点击：恢复这组来源与选项并重新对比',
  ].join('\n');
}

function refDesc(ref: DiffRef): string {
  if (isTextRef(ref)) {
    // 正文不入库的文本侧要写清"为什么点开还得重新粘贴"
    if (isTextBodyMissing(ref)) return '文本（正文未随会话保存，重开需重新粘贴）';
    const body = typeof ref.text === 'string' ? ref.text : '';
    return `文本（${body === '' ? 0 : body.split('\n').length} 行）`;
  }
  if (ref.snapshot) return `快照 ${ref.snapshot}`;
  if (ref.git) return `git ${ref.git.repo}@${ref.git.ref || 'HEAD'}:${ref.git.path}`;
  return String(ref.path || '');
}

// ============================ 子组件事件的父级落点 ============================
/**
 * 四个展示型子组件（来源栏 / 选项条 / 历史抽屉 / 首屏引导）只"显示 + 发事件"：
 * 状态仍然只有父级这一份，写入这里统一落地，对比 / 写回 / 持久化的口径不变。
 */


function onSideFieldUpdate(p: { side: Side; field: SideField; value: string }): void {
  sideInputs[p.side][p.field] = p.value;
}

/** 切来源类型：先落 type，再按原逻辑清空该侧不适用字段（切类型不串味） */
function onSideTypeChange(p: { side: Side; value: SourceType }): void {
  sideInputs[p.side].type = p.value;
  onTypeChange(p.side);
}

/** 每侧路径校验的展示文案（子组件只贴标签，不判断探针语义） */
const probeInfo = computed<Record<Side, { label: string; ok: boolean }>>(() => ({
  a: { label: probeLabel('a'), ok: probeOk('a') },
  b: { label: probeLabel('b'), ok: probeOk('b') },
  c: { label: probeLabel('c'), ok: probeOk('c') },
}));

/** 每侧「最近」下拉的可显示行（完整引用原文进 tooltip，正文从不落盘） */
const recentOptions = computed<Record<Side, Array<{ label: string; title: string }>>>(() => {
  const map = (list: RecentSource[]) => list.map((rs) => ({ label: recentLabel(rs), title: refDesc(rs.ref) }));
  return { a: map(recentSources.value.a), b: map(recentSources.value.b), c: map(recentSources.value.c) };
});

function onProbeRequest(side: Side): void {
  void probe(side);
}

function onBrowseRequest(p: { side: Side; kind: 'dir' | 'file' }): void {
  void browse(p.side, p.kind);
}

function onBrowseGitRequest(side: Side): void {
  void browseGitRepo(side);
}

function onRecentPickRequest(p: { side: Side; index: number }): void {
  onRecentPick(p.side, p.index);
}

/** 「上次对比」的相对时间文案；空串 = 还没有成功的对比（引导里显示占位说明） */
const lastCompareLabel = computed(() => (lastCompare.value ? relTime(lastCompare.value.at) : ''));

/**
 * 历史抽屉的行：时间 / 类型 / 摘要 / 整行 tooltip / 两侧名字都在这儿算好，
 * 抽屉只负责排版 —— 它不需要知道 DiffRef 与会话 summary 的形状。
 */
const historyRows = computed(() => sessions.value.map((s) => ({
  id: s.id,
  when: relTime(s.createdAt),
  kind: kindLabel(s.kind),
  summary: summaryLabel(s),
  title: sessionTitle(s),
  aName: refName(s.aRef),
  bName: refName(s.bRef),
  cName: s.cRef ? refName(s.cRef) : '',
})));

function findSession(id: string): DiffSessionItem | undefined {
  return sessions.value.find((item) => item.id === id);
}

/** 抽屉点了恢复：按 id 找回会话再走 restoreSession（重开语义不变） */
async function onHistoryRestore(id: string): Promise<void> {
  const s = findSession(id);
  if (!s) return;
  await restoreSession(s);
}

/** 抽屉点了删除：按 id 找回会话再走 removeSession（只删记录，不动磁盘） */
async function onHistoryRemove(id: string): Promise<void> {
  const s = findSession(id);
  if (!s) return;
  await removeSession(s);
}

// ============================ 目录条目行数统计（组合式：useDiffHubStats） ============================
/**
 * 请求细节（一次 ≤100 条、失败不清空已算结果、来源变更丢弃过期响应）在 useDiffHubStats 里；
 * "来源根没变就保留其它条目行数"这类与对比流程绑定的时机仍在本文件（见 doCompare）。
 */
const { dirStats, statsLoading, requestDirStats, clearStats } = useDiffHubStats(
  () => (dirResult.value ? { aRoot: dirResult.value.aRoot, bRoot: dirResult.value.bRoot } : null),
);

// ============================ 对比前置校验 ============================

type SideShape = 'dir' | 'file' | 'missing' | 'non-path';

/**
 * 当前输入的"形态"：非路径来源 → non-path；路径现探 /diff/stat 再分类。
 * 必须现探：用户可能改完路径直接按 Enter，blur 时的探针可能对应**旧输入**。
 */
async function readSideShape(side: Side): Promise<SideShape> {
  if (sideInputs[side].type !== 'path') return 'non-path';
  await probe(side);
  const p = probes[side];
  if (!p || p.error || !p.exists) return 'missing';
  return p.isDir ? 'dir' : 'file';
}

/**
 * 对比前置拦截：把"来源形态对不上"在前端说清楚，**不发请求**（后端 400 不该是常态）。
 * 规则与后端 /diff/compare 的判定一致：
 *   · 目录对比 = 两侧都必须是「路径」且都是目录；一侧目录 + 另一侧文件/文本/快照/git 直接拒绝；
 *   · 三路对比 = 只支持文本，任何一侧是目录都拒绝；
 *   · 其余（文件 / 文本 / 快照 / git / 不存在的路径）按文本对比走 —— 后端允许"缺失侧按空内容"。
 * 返回空串 = 放行；非空 = 给用户看的提示文案。
 */
async function preflightCompare(): Promise<string> {
  const a = await readSideShape('a');
  const b = await readSideShape('b');

  if (threeWay.value) {
    comparingDirMode.value = false;
    const c = await readSideShape('c');
    const shapes: Array<[string, SideShape]> = [['A', a], ['B', b], ['C', c]];
    const dirSide = shapes.find(([, shape]) => shape === 'dir');
    if (dirSide) {
      return `${dirSide[0]} 侧是目录：三路对比只支持文件 / 文本来源，请改用文件路径或文本。`;
    }
    return '';
  }

  const aDir = a === 'dir';
  const bDir = b === 'dir';
  comparingDirMode.value = aDir && bDir;
  // 都是目录（目录对比）或都不是目录（文本对比）→ 放行
  if (aDir === bDir) return '';

  const dirSide: Side = aDir ? 'a' : 'b';
  const otherSide: Side = aDir ? 'b' : 'a';
  const otherShape = aDir ? b : a;
  const otherText = otherShape === 'non-path'
    ? `「${SOURCE_LABELS[sideInputs[otherSide].type]}」来源`
    : otherShape === 'missing'
      ? '路径（不存在或不可读）'
      : '文件';
  return `${dirSide.toUpperCase()} 侧是目录，${otherSide.toUpperCase()} 侧是${otherText}：`
    + '目录对比要求两侧都是「路径」且都是目录。请把另一侧改成目录路径，或把这一侧改成文件 / 文本来源。';
}

/** 前置校验正在进行（它会发 /diff/stat）：占位防止连点导致重复对比/重复落库 */
let preflighting = false;

/** 这次对比要发出的选项（也是历史 / "上次对比"里记录的口径） */
function currentOptions(): Record<string, unknown> {
  return {
    ignoreWhitespace: optIgnoreWs.value,
    ignoreEol: optIgnoreEol.value,
    ignoreCase: optIgnoreCase.value,
    ignorePatterns: globList.value,
    includeUnchanged: !optOnlyDiff.value,
  };
}

interface CompareRunOptions {
  /** 写回后重跑 / 选项自动重跑：目录模式保持当前选中的条目，别把用户甩回第一条 */
  keepSelection?: boolean;
  /**
   * 是否把这次对比写进历史（服务端 `noHistory`）。
   * ★ 自动触发的重跑（选项防抖、写回后刷新）**不写** —— 否则用户勾两下「忽略空白」，
   *   历史里就多出七八条一模一样的记录，真正想回看的那次被挤到看不见。
   */
  saveHistory?: boolean;
}

/** 模板入口：不带参数（@click 会把 MouseEvent 传进来，不能直接当选项用） */
async function runCompare(): Promise<void> {
  await doCompare({});
}

/**
 * 执行一次对比。返回是否成功（写回后的自动重跑据此决定要不要提示「已重新加载」）。
 * ★ keepSelection 只影响目录模式打开哪一条：写回 a/b.txt 后刷新，用户还应该停在 a/b.txt。
 */
async function doCompare(opts: CompareRunOptions): Promise<boolean> {
  if (loading.value || preflighting) return false;
  // 已经有对比要跑（手动重跑 / 写回刷新）：撤掉排队的"选项自动重跑"，
  // 否则它会在 loading 结束时再补一次，多打一个请求、多落一条历史。
  if (autoRerunTimer) {
    clearTimeout(autoRerunTimer);
    autoRerunTimer = null;
  }
  pendingAutoRerun = false;
  const keepRel = opts.keepSelection ? selectedRel.value : '';
  const a = resolveRefInput('a');
  if ('error' in a) {
    compareError.value = a.error;
    compareErrorRaw.value = a.error;
    ElMessage.warning(compareError.value);
    return false;
  }
  const b = resolveRefInput('b');
  if ('error' in b) {
    compareError.value = b.error;
    compareErrorRaw.value = b.error;
    ElMessage.warning(compareError.value);
    return false;
  }
  let cRef: DiffRef | null = null;
  if (threeWay.value) {
    const c = resolveRefInput('c');
    if ('error' in c) {
      compareError.value = c.error;
      compareErrorRaw.value = c.error;
      ElMessage.warning(compareError.value);
      return false;
    }
    cRef = c.ref;
  }

  // 前置拦截：目录 vs 文件/文本这类形态冲突在中栏列表出来之前就说清楚，一个 /diff/compare 都不发。
  // （旧行为是照发对比，让后端 400 "两侧类型不一致"兜底；错误信息既晚又难懂。）
  preflighting = true;
  let blocked = '';
  try {
    blocked = await preflightCompare();
  } finally {
    preflighting = false;
  }
  if (blocked) {
    compareError.value = blocked;
    compareErrorRaw.value = blocked;
    ElMessage.warning(blocked);
    return false;
  }

  // 目录根在刷新前后可能不变：写回后重跑时要据此保留其余条目的行数（见下方 dirStats 处理）
  const prevRoots = dirResult.value
    ? { a: dirResult.value.aRoot, b: dirResult.value.bRoot }
    : null;
  loading.value = true;
  startElapsedClock();
  compareError.value = '';
  compareErrorRaw.value = '';
  result.value = null;
  lastRefs.value = { a: null, b: null, c: null };
  selectedRel.value = '';
  // 本次请求已经按当前选项发出 → 「选项已改」的提示从这一刻起算过期
  optionsDirty.value = false;
  detailToken += 1;
  const token = detailToken;
  detail.value = { kind: 'loading', hint: `${loadingStageText.value}…` };

  let loaded: CompareResult | null = null;
  try {
    const r = await api.post<CompareResult>('/diff/compare', {
      a: a.ref,
      b: b.ref,
      ...(cRef ? { c: cRef } : {}),
      mode: threeWay.value ? 'threeway' : 'auto',
      options: currentOptions(),
      ...(opts.saveHistory === false ? { noHistory: true } : {}),
    });
    if ('error' in r) {
      compareErrorRaw.value = r.error;
      compareError.value = explainCompareError(r.error);
      clearStats(); // 结果已清空，旧行数不再有对应的条目
      detail.value = { kind: 'error', message: compareError.value, raw: r.error };
      return false;
    }
    // 只有请求成功才记住引用：失败时写回守卫必须保持"不可写"
    lastRefs.value = { a: a.ref, b: b.ref, c: cRef };
    loaded = r.data as CompareResult;
    result.value = loaded;
    lastMode.value = loaded.mode;
    // 记下"最近来源"与"上次对比"（只存引用与选项，正文不落盘）
    recordRecentSources(lastRefs.value);
    writeLastCompare(lastRefs.value, threeWay.value, currentOptions());

    // 目录行数：来源根没变（写回后的刷新）就保留其它条目的行数，只丢掉刚写过那条；
    // 来源/选项变了则整体清空（旧行数会张冠李戴）。
    if (loaded.mode === 'dir' && prevRoots && prevRoots.a === loaded.aRoot && prevRoots.b === loaded.bRoot) {
      const next = { ...dirStats.value };
      if (keepRel) delete next[keepRel];
      dirStats.value = next;
    } else {
      clearStats();
    }
  } finally {
    // 先收掉"对比中"再打开详情：详情加载（图片 base64 等）是另一段等待，
    // 不该让中栏列表一直转圈
    loading.value = false;
    stopElapsedClock();
  }
  if (token !== detailToken || !loaded) return false;
  await openResult(loaded, token, keepRel);
  return true;
}

/** 对比结果 → 详情区。目录模式自动打开第一条差异（省一次点击） */
async function openResult(data: CompareResult, token: number, keepRel = ''): Promise<void> {
  if (data.mode === 'dir') {
    if (!data.entries.length) {
      detail.value = {
        kind: 'empty',
        hint: optOnlyDiff.value
          ? '两侧目录没有差异（已按「只看差异」过滤；取消该选项可看到相同文件）。'
          : '两侧目录内容一致或均为空。',
      };
      return;
    }
    // 刷新后保持原位：写回的文件若因此变成"相同"，在「只看差异」下会消失 → 明确说一句
    const keep = keepRel ? data.entries.find((e) => e.rel === keepRel) : undefined;
    if (keep) {
      await selectEntry(keep.rel, token);
      return;
    }
    const first = data.entries.find((e) => e.status !== 'unchanged') ?? data.entries[0];
    if (keepRel) {
      ElMessage.info(first.status === 'unchanged'
        ? `${keepRel} 在最新对比中已没有差异，列表已刷新`
        : `${keepRel} 在最新对比中已没有差异，已定位到第一条差异`);
    }
    await selectEntry(first.rel, token);
    return;
  }
  if (data.mode === 'text') {
    await showSidePair(data, '', token);
    return;
  }
  openThreeway(data);
}

/** 目录里点开一条：单文件对走 /diff/file（同 text 形状，但不带 mode） */
async function selectEntry(rel: string, token?: number): Promise<void> {
  const dir = dirResult.value;
  if (!dir) return;
  const reqToken = token ?? ++detailToken;
  if (reqToken !== detailToken) return; // 外层对比已作废
  selectedRel.value = rel;
  detail.value = { kind: 'loading', hint: `正在读取 ${rel}…` };
  const r = await api.post<Omit<TextCompareResult, 'mode'>>('/diff/file', {
    aRoot: dir.aRoot,
    bRoot: dir.bRoot,
    rel,
  });
  if (reqToken !== detailToken) return;
  if ('error' in r) {
    compareErrorRaw.value = r.error;
    detail.value = { kind: 'error', message: explainCompareError(r.error), raw: r.error };
    return;
  }
  await showSidePair({ ...r.data, mode: 'text' }, rel, reqToken);
}

/**
 * 按扩展名分派详情面板：
 *   · binary + 图片扩展 → 取两侧原始字节走 ImageDiffPane
 *   · csv/tsv → TableDiffPane（仍按文本给，便于按分隔符对齐）
 *   · 其它 binary → 明确说明"不参与文本对比"（不静默留白）
 *   · 其余 → DiffTextPane
 */
async function showSidePair(data: TextCompareResult, rel: string, token: number): Promise<void> {
  const name = data.a.path || data.b.path || rel;
  const ext = extOf(name || rel);
  if (data.binary) {
    if (IMAGE_EXTS.has(ext)) {
      detail.value = { kind: 'loading', hint: '正在读取图片内容…' };
      const [ab, bb] = await Promise.all([
        rawBase64(data.a.path, data.a.exists),
        rawBase64(data.b.path, data.b.exists),
      ]);
      if (token !== detailToken) return;
      if (!ab && !bb) {
        detail.value = { kind: 'notice', message: '两侧都无法读取图片内容（文件不存在，或超过服务端 24MB 内嵌上限）。' };
        return;
      }
      detail.value = {
        kind: 'image',
        aBase64: ab,
        bBase64: bb,
        aName: baseName(data.a.path) || 'A',
        bName: baseName(data.b.path) || 'B',
      };
      return;
    }
    detail.value = {
      kind: 'notice',
      message: `二进制文件不参与文本对比${data.tooLarge ? '（文件超过服务端文本上限 8MB，只返回大小/时间）' : ''}。`,
    };
    return;
  }
  if (TABLE_EXTS.has(ext)) {
    detail.value = {
      kind: 'table',
      aText: data.a.text,
      bText: data.b.text,
      delimiter: ext === 'tsv' ? '\t' : ',',
      title: name || rel || '表格对比',
      bPath: data.b.path,
    };
    return;
  }
  detail.value = { kind: 'text', data, title: name || rel || '文本对比' };
}

function openThreeway(data: ThreewayResult): void {
  const { a, b, c } = data;
  if (data.missingCount > 0) {
    ElMessage.warning(`${data.missingCount} 个引用不存在，缺失侧按空内容参与对比`);
  }
  if ([a, b, c].some((s) => s?.binary)) {
    detail.value = { kind: 'notice', message: '三路对比只支持文本文件（检测到二进制）。' };
    return;
  }
  detail.value = {
    kind: 'threeway',
    baseText: a?.text ?? '',
    oursText: b?.text ?? '',
    theirsText: c?.text ?? '',
    // 名称用来源描述（文本/快照/git 引用没有本机路径，不能显示成空）
    oursName: b?.path || sourceLabel('b') || 'B（我方）',
    theirsName: c?.path || sourceLabel('c') || 'C（对方）',
    basePath: a?.path || '',
  };
}

async function rawBase64(path: string | undefined, exists: boolean): Promise<string> {
  if (!path || !exists) return ''; // 一侧不存在 → 传空串（面板据此显示"缺失"）
  const r = await api.get<{ base64?: string }>(`/diff/raw?path=${encodeURIComponent(path)}`);
  if ('error' in r) {
    ElMessage.warning(`读取图片失败：${r.error}`);
    return '';
  }
  return r.data?.base64 || '';
}

// ============================ 写回 ============================

/**
 * DiffTextPane 实例（只为读它 `defineExpose` 出来的 `chunks`）。
 * hunks 只带 B 侧坐标；纯删除块需要 A 侧区间时，只能从 chunk 的 fromA/toA 换算。
 */
const textPaneRef = ref<unknown>(null);

function paneChunks(): TextPaneChunk[] {
  const exposed = textPaneRef.value as { chunks?: TextPaneChunk[] } | null;
  const list = exposed?.chunks;
  return Array.isArray(list) ? list : [];
}

/**
 * 把 DiffTextPane 给的新坐标 hunks 换成"纯删除块优先老坐标"的形态。
 *
 * ★ 为什么纯删除块要用 A 侧坐标（后端 2026-12-14）：删除块在 B 侧是空区间，
 *   DiffTextPane 的 chunkToHunk 只能按 3 行上下文扩张出一个近似区间；CM 与后端行级
 *   LCS 的边界口径不完全一致时这个区间可能与后端 hunk 不相交 → 400。
 *   `chunks` 保留了 fromA/toA（被删掉的 A 侧内容），换算出的 oldStart/oldEnd
 *   正好落在后端 hunk 的老侧区间内（后端是"有交集即整块命中"）。
 *
 * 映射方式：用与 DiffTextPane 相同的纯函数 chunkToHunk 复算每个纯删除块的新坐标，
 * 与收到的 hunk 逐一对上（新坐标正是它的输出，必然一致）。对不上的保持新坐标；
 * 混合选择时逐块决定，只有**全部** hunk 都换成老坐标时才带 useOldCoords:true。
 * 任何一步换算出问题都退回原新坐标 —— 后端 400 时仍有 /diff/write 降级，不会卡死。
 */
function prepareMergeHunks(
  ranges: HunkRange[],
  aText: string,
  bText: string,
): { hunks: MergeHunk[]; useOldCoords: boolean } {
  const oldByNew = new Map<string, { oldStart: number; oldEnd: number }>();
  for (const chunk of paneChunks()) {
    // 只看纯删除块：B 侧空区间、A 侧仍有内容
    if (chunk.fromB !== chunk.toB || chunk.fromA === chunk.toA) continue;
    const mapped = chunkToHunk(bText, chunk);
    // chunk 的 A 侧是半开区间 [fromA, toA)：行号闭区间要取"最后一个被删字符"所在行，
    // 否则 toA 正好落在下一行行首时（删除以换行结尾很常见）会把下一行也算进删除范围。
    const oldRange = rangeToLines(aText, chunk.fromA, Math.max(chunk.fromA, chunk.toA - 1));
    oldByNew.set(`${mapped.newStart}:${mapped.newEnd}`, {
      oldStart: oldRange.start,
      oldEnd: oldRange.end,
    });
  }
  let oldCount = 0;
  const hunks: MergeHunk[] = ranges.map((h) => {
    const old = oldByNew.get(`${h.newStart}:${h.newEnd}`);
    if (!old) return { newStart: h.newStart, newEnd: h.newEnd };
    oldCount += 1;
    return old;
  });
  return { hunks, useOldCoords: oldCount > 0 && oldCount === hunks.length };
}

/**
 * 文本「接受这块 / 接受选中 / 全部接受」→ 二次确认 → POST /diff/merge。
 *
 * 为什么用 merge 而不是 write：hunks 是「只接受这些改动块」的显式契约 ——
 * 逐块接受时它让后端把未选中的块回退成 A；全部接受只是"选中所有未忽略的块"，
 * 仍走同一条路径，顺带享受后端重算 hunk + baseline 校验两道保险。
 * 后端对 hunk 坐标与文本不匹配（400）时退回 write 用合并预览落盘（见下），不静默失败。
 */
async function onTextAccept(content: string, hunks: HunkRange[]): Promise<void> {
  const view = detail.value;
  if (view.kind !== 'text') return;
  const side = view.data;
  const target = side.a.path;
  // ★ 只有「路径」来源能覆盖写回：text / snapshot / git 都是只读引用。
  //   git 侧后端给的 side.path 是 `repo@rev:file` 伪路径，照它写会凭空造出怪文件。
  if (!target || !aWritablePath.value) {
    ElMessage.error('A 侧不是本机路径来源（文本 / 快照 / git 引用只读），无法覆盖写回；请改用「另存为…」。');
    return;
  }
  const ranges = Array.isArray(hunks) ? hunks : [];
  const ok = await confirmBox(
    `${ranges.length ? `接受 ${ranges.length} 处改动块` : '用合并预览'}并写回 A？目标：${target}。`
      + '未选中的差异保持 A 原样；覆盖前会校验盘上内容仍等于对比时的 A，不一致会拒绝写入。',
    '确认写回',
  );
  if (!ok) return;

  writing.value = true;
  try {
    // 纯删除块优先用 A 侧坐标（新坐标只是上下文扩张的近似值，易与后端 hunk 错位）
    const prepared = prepareMergeHunks(ranges, side.a.text, side.b.text);
    let r: { data: WriteOk } | { error: string; status?: number } = ranges.length
      ? await api.post<WriteOk>('/diff/merge', {
        baseText: side.a.text,
        incomingText: side.b.text,
        hunks: prepared.hunks,
        ...(prepared.useOldCoords ? { useOldCoords: true } : {}),
        path: target,
        baseline: side.a.text,
      })
      : await api.post<WriteOk>('/diff/write', {
        content,
        path: target,
        baseline: side.a.text,
      });

    // hunk 坐标对不上时后端会 400：典型是纯删除块在 B 侧没有可见行（CM 与后端行级
    // LCS 的边界差异），或差异被忽略规则"吃掉"一部分。content 就是「只合并选中块」
    // 的结果（DiffTextPane 用 mergePreview 算的），语义等价 → 退回 /diff/write，别让用户卡死。
    if ('error' in r && r.status === 400 && ranges.length) {
      r = await api.post<WriteOk>('/diff/write', {
        content,
        path: target,
        baseline: side.a.text,
      });
    }
    if ('error' in r) {
      ElMessage.error(r.error);
      return;
    }
    ElMessage.success(`已写回 ${r.data.path}（${r.data.encodingLabel}，${r.data.size} 字节）`);
    // 盘上 A 已变：必须重新对比（否则界面还是旧正文、旧基线，下次写回会被 409 拒绝）。
    // 不弹确认框 —— 写回本身刚确认过一次，这里只是刷新视图。
    await rerunAfterWrite();
  } finally {
    writing.value = false;
  }
}

/**
 * 三路合并结果 → 按 target 写回。
 *
 * ★ overwrite 为什么选 POST /diff/write 而不是 /diff/merge（二选一，选 write）：
 *   /diff/merge 的 hunks 是「incoming（B 侧）新文件的行号区间」，而三路结果不是
 *   "B 的某几个块" —— 它是用户逐块选 ours/theirs/手写后拼出的**第三方全文**，
 *   与 B 没有可比较的坐标。要用 hunks 表达「整份采用结果」，只能发
 *   hunks=[{newStart:1, newEnd:结果行数}]（覆盖整个新文件），等价于整文件写入，
 *   却多两层风险：① 结果为空或与 A 完全一致时后端 computeHunks 为空 →
 *   mergeByHunks 返回 null → 400；② 后端 applyHunkSelection 按 after 的行尾风格重拼
 *   全文（混合行尾会被归一化）。write + baseline 的语义正好是
 *   "用这份全文替换 A，写前校验盘上内容仍等于对比时的 A"，编码保真也走同一个
 *   writeTextFilePreservingEncoding 出口，所以这里选 write。
 *
 * ★ saveAs 用同一条 write 出口带 saveAs：不碰 A，不传 baseline。
 */
async function onThreeWayResolve(
  content: string,
  target: 'overwrite' | 'saveAs',
): Promise<void> {
  const view = detail.value;
  if (view.kind !== 'threeway') return;

  if (target === 'saveAs') {
    const savePath = await promptSavePath(suggestSavePath(view.basePath || ''));
    if (!savePath) return; // 用户取消
    writing.value = true;
    try {
      const r = await api.post<WriteOk>('/diff/write', { content, saveAs: savePath });
      if ('error' in r) {
        ElMessage.error(`另存为失败：${r.error}`);
        return;
      }
      ElMessage.success(`已另存为 ${r.data.path}（${r.data.encodingLabel}，${r.data.size} 字节）`);
      // 另存为通常不碰被对比的文件；但若用户正好存回 A/B 的路径，界面里的正文就过期了
      await refreshIfSaveTargetCompared(r.data.path);
    } finally {
      writing.value = false;
    }
    return;
  }

  if (!view.basePath || !aWritablePath.value) {
    ElMessage.error('A 侧（基准）不是本机路径来源，无法覆盖写回；请用「另存为…」。');
    return;
  }
  const ok = await confirmBox(
    `把三路合并结果写回 A（基准）？目标：${view.basePath}。覆盖前会校验盘上内容仍等于对比时的 A。`,
    '确认写回',
  );
  if (!ok) return;
  writing.value = true;
  try {
    const r = await api.post<WriteOk>('/diff/write', {
      content,
      path: view.basePath,
      baseline: view.baseText,
    });
    if ('error' in r) {
      ElMessage.error(r.error);
      return;
    }
    ElMessage.success(`已写回 ${r.data.path}（${r.data.encodingLabel}，${r.data.size} 字节）`);
    // 盘上 A 已变：必须重新对比（否则界面还是旧正文、旧基线，下次写回会被 409 拒绝）
    await rerunAfterWrite();
  } finally {
    writing.value = false;
  }
}

/**
 * 「另存为」的路径输入（文本 / 表格 / 三路结果共用）。
 *
 * 为什么用输入框要路径而不是系统保存框：桌面端 preload 的 dialog.saveFile 是
 * "**写文件**的保存框"（内部 copyFile / 写 dataUrl，见 main.cjs:12394），
 * 拿它当纯选路径会顺手复制一份原文件；而真正的落盘要走后端 /diff/write
 * （编码保真、目录创建都在服务端唯一出口）。所以这里用路径输入框，落盘仍走 API。
 */
async function promptSavePath(suggested: string): Promise<string> {
  try {
    const res = await ElMessageBox.prompt('另存为（完整路径；不覆盖原文件）', '另存为', {
      inputValue: suggested,
      confirmButtonText: '保存',
      cancelButtonText: '取消',
      inputPlaceholder: '例如 D:\\对比结果\\merged.txt',
      inputValidator: (v: string) => (String(v || '').trim() ? true : '请填写保存路径'),
    });
    return String((res as unknown as { value?: string }).value || '').trim();
  } catch {
    return ''; // 用户取消
  }
}

/** 另存为（文本 / 表格）：POST /diff/write + saveAs，不碰原文件 */
async function saveAs(): Promise<void> {
  const d = detail.value;
  let content = '';
  let suggested = '';
  if (d.kind === 'text') {
    content = d.data.b.text;
    suggested = suggestSavePath(d.data.b.path || d.data.a.path);
  } else if (d.kind === 'table') {
    content = d.bText;
    suggested = suggestSavePath(d.bPath);
  } else {
    return;
  }

  const target = await promptSavePath(suggested);
  if (!target) return;

  writing.value = true;
  try {
    const r = await api.post<WriteOk>('/diff/write', { content, saveAs: target });
    if ('error' in r) {
      ElMessage.error(`另存为失败：${r.error}`);
      return;
    }
    ElMessage.success(`已另存为 ${r.data.path}（${r.data.encodingLabel}，${r.data.size} 字节）`);
    // 落点就是被对比的 A/B 文件时，界面里的正文已过期（另存为不传 baseline，必须自己发现）
    await refreshIfSaveTargetCompared(r.data.path);
  } finally {
    writing.value = false;
  }
}

/**
 * 写回 / 三路覆盖成功后自动重跑当前对比（保留选项、来源与目录里选中的条目）。
 *
 * ★ 为什么必须重跑：写回改的是盘上 A，界面里的正文与"写回基线"都还是旧值 ——
 *   用户会以为"没生效"，而下一次写回必然被基线校验 409 拒绝。
 * ★ 为什么不弹确认框：写回本身刚确认过一次，这里只是刷新视图，弹窗只会打断。
 */
async function rerunAfterWrite(): Promise<void> {
  // 写回后的刷新同样不写历史（用户真正想留档的是"改之前/改之后"那两次显式对比）
  const ok = await doCompare({ keepSelection: true, saveHistory: false });
  // 对比失败时 doCompare 已经把错误放进 compareError / 详情区，不再叠一条"已重新加载"
  if (ok) ElMessage.info('已重新加载对比结果');
}

/** 路径比较：Windows 不区分大小写、正反斜杠等价、忽略结尾分隔符 */
function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.trim().replace(/[\\/]+/g, '\\').replace(/\\$/, '').toLowerCase();
  return Boolean(a) && Boolean(b) && norm(a) === norm(b);
}

/**
 * 当前详情区里"被对比的文件路径"（A 可写路径 + B 侧路径）。
 * 另存为的落点若命中其中之一，界面里的正文就过期了 → 需要刷新。
 */
function comparedPaths(): string[] {
  const d = detail.value;
  const out: string[] = [];
  if (aWritablePath.value) out.push(aWritablePath.value);
  if (d.kind === 'text') {
    out.push(d.data.a.path, d.data.b.path);
  } else if (d.kind === 'table') {
    out.push(d.bPath);
  } else if (d.kind === 'threeway') {
    out.push(d.basePath);
  }
  return out.filter((p) => typeof p === 'string' && p.length > 0);
}

async function refreshIfSaveTargetCompared(savedPath: string): Promise<void> {
  if (!comparedPaths().some((p) => samePath(savedPath, p))) return;
  await rerunAfterWrite();
}

async function confirmBox(message: string, title: string): Promise<boolean> {
  try {
    await ElMessageBox.confirm(message, title, {
      type: 'warning',
      confirmButtonText: '确定',
      cancelButtonText: '取消',
    });
    return true;
  } catch {
    return false; // 取消 / 关闭都视为放弃
  }
}

// ============================ 小工具 ============================

/**
 * 后端 `{error}` → 可操作中文（2026-12-14 体验要求：别把长错误原文糊在界面上）。
 *
 * ★ 只映射"能确定怎么处置"的几类；其余**原样返回**（原文同时留在 compareErrorRaw /
 *   详情区折叠里）。猜错的提示比原文更难排查，所以宁可少映射，不做二次臆测。
 * ★ 前缀型接口错误（404/401/5xx）走 client.ts 的 friendlyHttpError，这里只补 diff 业务错误。
 */
function explainCompareError(raw: string): string {
  const text = String(raw || '').trim();
  if (!text) return '对比失败，但服务端没有返回原因。请重试；若持续失败请查看后端日志。';
  if (text === 'NETWORK_UNREACHABLE') {
    return '后端不可达：请确认服务已启动、网络与端口正常，然后重试。';
  }
  if (/类型不一致|一侧是目录|一侧是文件|must be (both )?(a )?(dir|file)|both (sides? )?(must be )?(dir|file)/i.test(text)) {
    return '两侧类型对不上：请把两侧都选成目录，或都选成文件 / 文本；目录只能和目录对比。';
  }
  if (/快照|snapshot/i.test(text) && /不存在|未找到|not found|missing|无效/i.test(text)) {
    return '快照 ID 不存在（记录可能已被清理）：请换一个 file_change 快照，或改用路径 / 文本来源。';
  }
  if (/git|仓库|repo/i.test(text) && /不是|未找到|no such|not found|not a|invalid|无效/i.test(text)) {
    return 'Git 引用无效：请检查「仓库目录」是不是 Git 仓库、「仓库内路径」是否在仓库内、rev 是否存在。';
  }
  if (/过大|超过.*(上限|限制|大小)|too large|exceeds?|LIMIT_EXCEEDED/i.test(text)) {
    return '文件超过服务端大小上限：可改用更小的文件，或只对比目录摘要 / 用忽略 glob 缩小范围。';
  }
  if (/超时|timeout|ETIMEDOUT/i.test(text)) {
    return '对比超时：目录或文件过大时可能发生。可加「附加忽略 glob」、缩小范围后重试。';
  }
  if (/权限|EACCES|EPERM|access denied|permission/i.test(text)) {
    return '没有读取权限：请换一个有权限的路径，或用管理员权限运行。';
  }
  if (/不存在|ENOENT|no such file|not exist/i.test(text)) {
    return '路径不存在或不可读：请检查路径是否写错、盘符是否可用、文件是否被移走。';
  }
  return text;
}

function onNotify(msg: { type: 'success' | 'error' | 'warning'; text: string }): void {
  if (msg.type === 'success') ElMessage.success(msg.text);
  else if (msg.type === 'warning') ElMessage.warning(msg.text);
  else ElMessage.error(msg.text);
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function baseName(p: string | undefined): string {
  if (!p) return '';
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

function extOf(name: string): string {
  const base = baseName(name || '').toLowerCase();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1) : '';
}

function fmtSize(bytes?: number): string {
  if (bytes == null || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** 另存为默认名：原路径 + .merged（已带后缀就不叠加） */
function suggestSavePath(p: string): string {
  const s = (p || '').trim();
  if (!s) return '';
  return s.endsWith('.merged') ? s : `${s}.merged`;
}

// ============================ 键盘 ============================
/**
 * · Ctrl / ⌘ + Enter = 开始（重新）对比：在路径框、文本域里都生效；
 *   文本域里的**普通 Enter 仍是换行**（不劫持，否则没法输入多行文本）；
 * · Esc = 关闭历史抽屉：Element Plus 抽屉本身支持，这里兜住焦点在自定义输入框 /
 *   抽屉外时的场景；确认框、另存为输入框开着时只关那一层，不顺手关抽屉。
 * 差异跳转（F4 / F7）归 DiffTextPane，目录行选择归 DirDiffTable，这里不抢。
 */
function onGlobalKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    if (document.querySelector('.el-message-box')) return;
    if (historyOpen.value) historyOpen.value = false;
    return;
  }
  if ((e.key === 'Enter' || e.key === 'NumpadEnter') && (e.ctrlKey || e.metaKey)) {
    if (e.isComposing) return; // 输入法组词中：不要当成快捷键
    e.preventDefault();
    // 确认框 / 另存为输入框开着时，快捷键不该绕过它去重跑对比
    if (document.querySelector('.el-message-box')) return;
    if (loading.value || writing.value || historyOpen.value) return;
    void runCompare();
  }
}

onMounted(() => {
  // 恢复上次的路径后立即校验一次，用户一进来就能看到"路径还在不在"
  // （只有 path 类型才有 /diff/stat 可校验；文本/快照/git 不做本地探测）
  if (sideInputs.a.type === 'path' && sideInputs.a.path) void probe('a');
  if (sideInputs.b.type === 'path' && sideInputs.b.path) void probe('b');
  if (threeWay.value && sideInputs.c.type === 'path' && sideInputs.c.path) void probe('c');
  window.addEventListener('keydown', onGlobalKeydown);
});

onBeforeUnmount(() => {
  if (autoRerunTimer) clearTimeout(autoRerunTimer);
  stopElapsedClock();
  window.removeEventListener('keydown', onGlobalKeydown);
});
</script>

<style scoped>
.dh-page {
  display: flex;
  flex-direction: column;
  /* 根节点用 flex:1 而不是 height:100%：上层 .main-content 是 flex 列容器（与 ClipWorkbench 同因） */
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}
.dh-top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding: 8px 14px;
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
}
.dh-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 12px;
  background: var(--el-fill-color);
  color: var(--el-text-color-regular);
}
.dh-hint { font-size: 12px; color: var(--el-text-color-secondary); }
.dh-spacer { flex: 1; }

/* ===== 按钮基元（跨子组件复用） =====
   来源栏 / 选项条 / 首屏引导 / 详情头都用同一套 .dh-btn，样式留在父级用 :deep() 下发，
   子组件不再各抄一份；历史抽屉 append-to-body 到 <body>（不在 .dh-page 里），自带一份最小样式。 */
.dh-page :deep(.dh-btn) {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
  border: 1px solid var(--el-border-color, #d1d5db);
  border-radius: 6px;
  background: var(--el-bg-color, #fff);
  color: var(--el-text-color-regular, #1a1a1a);
  cursor: pointer;
  white-space: nowrap;
}
.dh-page :deep(.dh-btn:hover:not(:disabled)) { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dh-page :deep(.dh-btn.primary) {
  background: var(--el-color-primary, #4f46e5);
  border-color: var(--el-color-primary, #4f46e5);
  color: #fff;
}
.dh-page :deep(.dh-btn.primary:hover:not(:disabled)) { color: #fff; filter: brightness(1.06); }
/* 选项改完但还没重算：把主按钮"抬"出来，让用户知道现在该点它 */
.dh-page :deep(.dh-btn.primary.dirty) {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--el-color-primary) 30%, transparent);
}
.dh-page :deep(.dh-btn.ghost) { background: transparent; }
.dh-page :deep(.dh-btn:disabled) { opacity: 0.55; cursor: not-allowed; }

.dh-body { flex: 1; min-height: 0; display: flex; }

.dh-left {
  flex: 0 0 236px;
  width: 236px;
  min-width: 0;
  overflow: auto;
  padding: 6px 10px 12px;
  border-right: 1px solid var(--el-border-color-lighter, #e5e7eb);
  font-size: 12px;
}
.dh-sec {
  margin: 8px 0 6px;
  font-size: 11px;
  letter-spacing: 0.4px;
  color: var(--el-text-color-secondary);
}
.dh-src-item { display: flex; align-items: baseline; gap: 6px; margin-bottom: 4px; }
.dh-src-item b {
  flex: none;
  min-width: 34px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
  font-weight: 600;
}
.dh-src-item span { word-break: break-all; font-size: 11px; color: var(--el-text-color-regular); }
.dh-stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-bottom: 6px; }
.dh-stat-cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 3px 7px;
  border-radius: 5px;
  background: var(--el-fill-color-light);
  font-size: 11px;
  color: var(--el-text-color-secondary);
}
.dh-stat-cell em { font-style: normal; font-weight: 700; color: var(--el-text-color-primary); }
.dh-stat-cell em.add, .dh-detail-stat em.add { color: #10b981; }
.dh-stat-cell em.del, .dh-detail-stat em.del { color: #ef4444; }
.dh-stat-cell em.mod { color: #d97706; }
.dh-note { margin: 4px 0 0; font-size: 11px; color: var(--el-text-color-secondary); line-height: 1.6; }

.dh-banner {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 8px 0 0;
  padding: 5px 8px;
  border-radius: 6px;
  font-size: 11px;
  line-height: 1.55;
}
.dh-banner.warn {
  color: #92400e;
  background: color-mix(in srgb, #f59e0b 12%, transparent);
  border: 1px solid color-mix(in srgb, #f59e0b 30%, transparent);
}
.dh-banner.err {
  color: var(--el-color-danger);
  background: color-mix(in srgb, var(--el-color-danger) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--el-color-danger) 30%, transparent);
}
.dh-banner.list { margin: 0; border-radius: 0; border-left: none; border-right: none; }
.dh-trunc-alert { margin: 8px 0 0; }
.dh-loading-note { display: flex; align-items: center; gap: 4px; }

.dh-list {
  flex: 0 0 320px;
  width: 320px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-right: 1px solid var(--el-border-color-lighter, #e5e7eb);
}
.dh-list-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
}
.dh-list-inner { flex: 1; min-height: 0; overflow: auto; }
.dh-sides { padding: 4px 0; }
.dh-side-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 10px;
  border-bottom: 1px dashed var(--el-border-color-lighter, #e5e7eb);
}
.dh-side-tag { font-size: 11px; font-weight: 700; color: var(--el-text-color-secondary); }
.dh-side-path {
  font-family: "JetBrains Mono", "Consolas", monospace;
  font-size: 11px;
  word-break: break-all;
  color: var(--el-text-color-primary);
}
.dh-side-meta { font-size: 11px; color: var(--el-text-color-placeholder); }
.dh-empty-small {
  padding: 14px 12px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--el-text-color-placeholder);
}

.dh-detail { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; overflow: hidden; }
.dh-detail-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 10px;
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
}
.dh-detail-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}
.dh-detail-stat {
  flex: none;
  display: inline-flex;
  gap: 6px;
  font-family: "JetBrains Mono", "Consolas", monospace;
  font-size: 11px;
}
.dh-detail-stat em { font-style: normal; font-weight: 700; }
.dh-detail-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.dh-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }

.dh-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px;
  text-align: center;
  font-size: 13px;
  line-height: 1.7;
  color: var(--el-text-color-placeholder);
}
.dh-placeholder p { margin: 0; }
.dh-placeholder.err { color: var(--el-color-danger); }
.dh-placeholder.err .dh-note { color: var(--el-text-color-secondary); }
/* 后端原文折叠区：默认收起，需要排查时展开（不把长错误糊满屏） */
.dh-raw-err {
  width: min(680px, 100%);
  text-align: left;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}
.dh-raw-err summary { cursor: pointer; }
.dh-raw-err pre {
  margin: 6px 0 0;
  padding: 6px 8px;
  max-height: 160px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  font-family: var(--font-mono, "JetBrains Mono", "Consolas", monospace);
}

.spin { animation: dh-spin 0.9s linear infinite; }
@keyframes dh-spin { to { transform: rotate(360deg); } }

@media (max-width: 1100px) {
  .dh-body { flex-direction: column; overflow: auto; }
  .dh-left {
    flex: none;
    width: auto;
    max-height: 30vh;
    border-right: none;
    border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
  }
  .dh-list {
    flex: none;
    width: auto;
    max-height: 34vh;
    border-right: none;
    border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
  }
  .dh-detail { min-height: 320px; }
}

/**
 * 移动端（≤900px）：路由 /diff 可直接访问（侧栏入口在移动端隐藏），所以这里不能只靠侧栏。
 * 三栏在 1100px 起就变单列，这里再保证：不横向溢出、触控目标 ≥44px、按钮都点得着。
 * 按钮是跨子组件复用的基元，所以 44px 这条用 :deep(.dh-btn) 一次覆盖来源栏 / 选项条 / 引导。
 */
@media (max-width: 900px) {
  .dh-page { max-width: 100%; overflow-x: hidden; }
  .dh-top { flex-wrap: wrap; padding: 6px 10px; gap: 6px; }
  .dh-hint { display: none; } /* 顶部长提示在窄屏只会把按钮挤掉 */
  .dh-page :deep(.dh-btn) {
    /* 触控目标 ≥44px（WCAG 2.5.5 / iOS HIG 的常用下限） */
    height: 44px;
    min-width: 44px;
    padding: 0 12px;
    font-size: 13px;
  }
  .dh-body { flex-direction: column; overflow-x: hidden; overflow-y: auto; }
  .dh-left {
    flex: none;
    width: auto;
    max-height: none;
    border-right: none;
    border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
  }
  .dh-list {
    flex: none;
    width: auto;
    max-height: 50vh;
    border-right: none;
    border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
  }
  .dh-detail { min-height: 60vh; }
  .dh-detail-head { height: auto; min-height: 44px; flex-wrap: wrap; padding: 4px 8px; }
  .dh-placeholder { padding: 18px 12px; }
}
</style>
