<template>
  <div class="traj-page" :class="{ 'is-embedded': embedded }">
    <!-- 头部：仅抽屉（全屏）模式需要。内嵌时标题/用户/模型聊天顶栏已给过，
         搜索与导出并进维度那一行 → 整行去掉，省出一行高度（用户实反馈）。 -->
    <div v-if="!embedded" class="traj-header">
      <div class="th-left">
        <el-button text :icon="Back" size="small" @click="$emit('back')">返回</el-button>
        <div class="th-title-wrap">
          <h3 class="th-title">{{ conv?.title || '（无标题会话）' }}</h3>
          <div class="th-meta">
            <span v-if="live" class="live-chip">● 实时跟随</span>
            <span v-if="conv?.username">{{ conv.username }}</span>
            <span v-if="conv?.model_name">· {{ conv.model_name }}</span>
            <span v-if="conv?.platform_name">· {{ conv.platform_name }}</span>
          </div>
        </div>
      </div>
      <div class="th-right">
        <div class="view-switch">
          <button :class="{ on: viewMode === 'traj' }" @click="viewMode = 'traj'">轨迹</button>
          <button :class="{ on: viewMode === 'chat' }" @click="viewMode = 'chat'">对话</button>
        </div>
        <div class="th-search">
          <el-icon><Search /></el-icon>
          <input v-model="search" placeholder="在轨迹中搜索…" @keyup.enter="jumpSearch(1)" />
          <button v-if="searchHits.length" class="sh-nav" @click="jumpSearch(-1)">▲</button>
          <button v-if="searchHits.length" class="sh-nav" @click="jumpSearch(1)">▼</button>
          <span v-if="search" class="sh-count">{{ searchHits.length }}</span>
        </div>
        <el-button size="small" text :icon="Download" @click="exportMd">导出</el-button>
      </div>
    </div>

    <!-- 维度切换 -->
    <!-- 控件条：只在「真的有事可做」时出现。没有泳道就不给维度按钮，
         没有子智能体就不给树形/平铺（几步的会话摆一排灰按钮很吵）。
         内嵌时右端再承担 搜索 / 导出 / 实时指示，替代被去掉的整行头部。 -->
    <div v-if="!loadError && steps.length" class="dim-row">
      <template v-if="summary.subAgents?.length">
        <span class="dim-label">布局</span>
        <button :class="{ on: layout === 'tree' }" @click="layout = 'tree'">树形</button>
        <button :class="{ on: layout === 'flat' }" @click="layout = 'flat'">平铺</button>
      </template>
      <template v-if="hasTimeline">
        <span v-if="summary.subAgents?.length" class="dim-sep"></span>
        <span class="dim-label">维度</span>
        <button v-for="d in dims" :key="d.k" :class="{ on: dim === d.k, dis: d.k === 'duration' && !hasDurData }"
          :title="d.k === 'duration' && !hasDurData ? '该会话早于耗时埋点版本，没有逐次时长数据' : ''" @click="dim = d.k">{{ d.t }}</button>
      </template>
      <template v-if="summary.subAgents?.length">
        <span class="dim-sep"></span>
        <span class="dim-label">子智能体</span>
        <button v-for="sa in summary.subAgents" :key="sa.id" :class="{ on: focusSub === sa.id }"
          @click="focusSubAgent(sa.id)">{{ sa.name }} ({{ sa.calls }})</button>
      </template>
      <button v-if="focusSub" class="dim-clear" @click="focusSub = ''">✕ 看全部</button>
      <span class="dim-total">共 {{ totalTurns }} 轮</span>
      <div v-if="embedded" class="dim-right">
        <span v-if="live" class="live-chip">● 实时跟随</span>
        <div class="th-search">
          <el-icon><Search /></el-icon>
          <input v-model="search" placeholder="搜索步骤…" @keyup.enter="jumpSearch(1)" />
          <button v-if="searchHits.length" class="sh-nav" @click="jumpSearch(-1)">▲</button>
          <button v-if="searchHits.length" class="sh-nav" @click="jumpSearch(1)">▼</button>
          <span v-if="search" class="sh-count">{{ searchHits.length }}</span>
        </div>
        <el-button size="small" text :icon="Download" @click="exportMd">导出</el-button>
      </div>
    </div>

    <!-- 泳道时间轴：收起后整块只剩一个小图标（不占一行）；缩放去掉 −/＋/还原 按钮，
         改为底部概览窗 —— 拖窗体=平移，拖左右边缘=拉宽/拉窄（即缩放），Ctrl+滚轮保留 -->
    <button v-if="viewMode === 'traj' && hasTimeline && tlCollapsed" type="button" class="tl-mini"
      title="展开时间轴" @click="tlCollapsed = false"><el-icon><Clock /></el-icon></button>
    <div v-else-if="viewMode === 'traj' && hasTimeline" class="timeline" ref="tlRef" @wheel="onTlWheel">
      <div class="tl-bar">
        <button type="button" class="tl-toggle" title="收起（只剩一个图标）" @click="tlCollapsed = true">
          <span class="tl-arrow">▾</span><span>时间轴</span>
        </button>
      </div>
      <div class="tl-scroll" ref="tlScrollRef" @scroll.passive="onTlScroll">
        <div class="tl-inner" :style="{ width: tlZoom * 100 + '%' }">
          <div class="tl-lanes">
            <div class="tl-lane">
              <span class="tl-tag in">输入<i>{{ timeline.counts.input }}</i></span>
              <div class="tl-track">
                <span v-for="(b, i) in timeline.input" :key="'i' + i" class="tl-blk in"
                  :style="blkStyle(b)" :title="b.tip" @click="focusStep(b.id)"></span>
              </div>
            </div>
            <div class="tl-lane">
              <span class="tl-tag model">模型<i>{{ timeline.counts.model }}</i></span>
              <div class="tl-track">
                <span v-for="(b, i) in timeline.model" :key="'m' + i" class="tl-blk model"
                  :style="blkStyle(b)" :title="b.tip" @click="focusStep(b.id)"></span>
              </div>
            </div>
            <div class="tl-lane">
              <span class="tl-tag tool">工具<i>{{ timeline.counts.tool }}</i></span>
              <div class="tl-track">
                <span v-for="(b, i) in timeline.tool" :key="'t' + i" class="tl-blk tool" :class="{ exec: b.exec }"
                  :style="blkStyle(b)" :title="b.tip" @click="focusStep(b.id)"></span>
              </div>
            </div>
            <div v-if="timeline.gaps.length" class="tl-lane gap-lane">
              <span class="tl-tag gapw">等待<i>{{ timeline.gaps.length }}</i></span>
              <div class="tl-track">
                <span v-for="(g, i) in timeline.gaps" :key="'g' + i" class="tl-blk gap" :class="{ wait: g.waitingUser }"
                  :style="{ left: g.left + '%', width: g.width + '%' }" :title="g.tip" @click="focusStep(g.id)"></span>
              </div>
            </div>
          </div>
          <!-- 时间刻度：随缩放倍数加密，保证任何视窗下都有可读刻度 -->
          <div class="tl-ruler">
            <span class="tl-ruler-pad"></span>
            <div class="tl-ruler-track">
              <span v-for="(t, ti) in tlTicks" :key="'tk' + ti" class="tr-t" :class="t.cls" :style="t.style">{{ fmtTime(t.at) }}</span>
            </div>
          </div>
        </div>
      </div>
      <!-- 概览窗：轨道=全时段，窗体=当前视窗。拖窗体平移、拖左右边缘拉宽/拉窄（缩放），双击还原 1:1 -->
      <div v-if="dim === 'duration'" class="tl-overview" @pointerdown="onOverviewTrackDown">
        <div class="tl-win" :style="{ left: tlWinLeft + '%', width: tlWinWidth + '%' }"
          @pointerdown.stop="onWinPan" @dblclick="resetTlZoom">
          <span class="tl-grip grip-l" @pointerdown.stop.prevent="onGripDown($event, 'l')"></span>
          <span class="tl-grip grip-r" @pointerdown.stop.prevent="onGripDown($event, 'r')"></span>
        </div>
      </div>
      <div v-if="tlHint || tlAggregated" class="tl-hint">
        <span v-if="tlHint">{{ tlHint }}</span>
        <span v-if="tlHint && tlAggregated" class="tl-hint-sep">·</span>
        <span v-if="tlAggregated">步数较多，已按密度聚合为离散柱：柱越实＝该段步数越密</span>
      </div>
    </div>

    <!-- 步骤流 + 右侧详情栏（对标 DSH：点步骤不就地展开，改为右侧固定详情，流保持可扫） -->
    <div class="tv-main">
    <div class="steps" ref="stepsRef" @scroll="onScroll">
        <EmptyState v-if="!loading && !loadError && steps.length === 0" compact title="该会话暂无可展示的轨迹" />
        <div v-else-if="!loading && loadError" class="tv-error">
          <div class="te-title">轨迹加载失败</div>
          <div class="te-msg">{{ loadError }}</div>
          <button class="te-retry" @click="load">重试</button>
        </div>

      <!-- 对话视图：仅 user/assistant 文本 -->
      <template v-if="viewMode === 'chat'">
        <div v-for="s in chatSteps" :key="s.id" class="chat-row" :data-step="s.id">
          <div class="chat-bubble" :class="s.type">
            <div class="chat-role">
              {{ s.type === 'user' ? '用户' : '助手' }}
              <span v-if="s.type !== 'user' && stepModelChip(s)" class="tv-model-chip" :title="stepModelChip(s)!.tooltip">{{ stepModelChip(s)!.name }}</span>
            </div>
            <div class="chat-text">{{ s.text || '（空）' }}</div>
          </div>
        </div>
      </template>

      <!-- 轨迹视图：树形（主流程 + 折叠的子智能体流程）/ 平铺 -->
      <template v-else>
        <div v-if="focusSub" class="focus-bar">正在查看子智能体「{{ focusSubName }}」的 {{ displaySteps.length }} 步 · <span class="fb-link" @click="focusSub = ''">返回全部</span></div>
        <template v-for="row in visibleRows" :key="row.kind === 'sub' ? 'g' + row.g.id : row.s.id">
          <!-- 子智能体分组头 -->
          <div v-if="row.kind === 'sub'" class="sub-group" :style="{ marginLeft: row.depth * 18 + 'px' }"
            @click="toggleGroup(row.g.id)">
            <span class="sg-arrow">{{ subCollapsed[row.g.id] ? '▸' : '▾' }}</span>
            <span class="sg-name">子智能体 · {{ row.g.name }}</span>
            <span class="sg-meta">{{ row.g.steps.length }} 步 · {{ fmtNum(row.g.tokens) }} tok<template v-if="subDurPct(row.g) !== null"> · 占全程 {{ subDurPct(row.g) }}%</template></span>
            <span v-if="parentStepOf(row.g)" class="sg-parent" title="跳到发起这次子调用的工具步骤"
              @click.stop="jumpToParent(row.g)">↗ 父调用</span>
            <span class="sg-hint">{{ subCollapsed[row.g.id] ? '展开完整子流程' : '折叠' }}</span>
          </div>
          <!-- 步骤行：一行一条（徽标 + 摘要 + 弱化的 tok/耗时/时间），详情在右侧栏 -->
          <div v-else class="step" :data-step="row.s.id"
            :style="{ marginLeft: row.depth * 18 + 'px' }"
            :class="['type-' + row.s.type, { 'sub-step': row.depth > 0, 'hit': row.s.id === activeHit, 'sel': row.s.id === selId }]"
            @click="selectStep(row.s)">
            <span v-if="waitBefore[row.s.id]" class="step-wait" :title="'距上一步结束等待 ' + fmtDur(waitBefore[row.s.id]) + '（多为等待用户输入）'">⏳ {{ fmtDur(waitBefore[row.s.id]) }}</span>
            <span class="step-badge" :class="row.s.type">{{ typeLabel(row.s) }}</span>
            <span v-if="row.s.subAgent" class="step-sub" :title="'只看 ' + row.s.subAgent.name" @click.stop="focusSubAgent(row.s.subAgent.id)">{{ row.s.subAgent.name }}</span>
            <span v-if="row.s.type !== 'user' && stepModelChip(row.s)" class="tv-model-chip" :title="stepModelChip(row.s)!.tooltip">{{ stepModelChip(row.s)!.name }}</span>
            <span class="sh-sum">{{ stepSummary(row.s) }}</span>
            <!-- ★ 2026-12-31 用户实报「都是第 1 轮没啥好显示的」：轮号只在轮首（用户行）标注，
                 工具/助手行改标全局步骤号 —— 行内不再重复轮号，第 N 步与右侧详情「第 X 轮 · 第 Y 步」同口径 -->
            <span v-if="row.s.type === 'user'" class="sh-round">第 {{ stepPos[row.s.id]?.turn || 1 }} 轮</span>
            <span v-else class="sh-round">第 {{ stepPos[row.s.id]?.idx || 1 }} 步</span>
            <span v-if="row.s.tokens" class="sh-tok">{{ fmtNum(row.s.tokens) }}</span>
            <span v-if="row.s.durationMs" class="sh-dur">{{ (row.s.durationMs / 1000).toFixed(1) }}s</span>
            <span class="sh-time">{{ fmtTime(row.s.createdAt) }}</span>
          </div>
        </template>
        <div v-if="visibleCount < renderRows.length" class="steps-more" @click="grow()">
          加载更多（还有 {{ renderRows.length - visibleCount }} 项）
        </div>
        <div v-if="live && streamingText" class="step streaming type-assistant">
          <span class="step-badge assistant">助手</span>
          <span v-if="stepModelChip()" class="tv-model-chip" :title="stepModelChip()!.tooltip">{{ stepModelChip()!.name }}</span>
          <span class="sh-sum">正在输出… {{ head(streamingText, 70) }}</span>
        </div>
      </template>
    </div>

      <!-- 右侧详情栏：概述 / 参数 / 结果 / 计时（按步骤类型给页签） -->
      <aside v-if="selStep" class="tv-detail">
        <div class="td-head">
          <span class="step-badge" :class="selStep.type">{{ typeLabel(selStep) }}</span>
          <span class="td-pos">第 {{ selPos.turn }} 轮 · 第 {{ selPos.idx }} 步</span>
          <button type="button" class="td-close" aria-label="关闭详情" @click="selId = ''">✕</button>
        </div>
        <div v-if="selToolCalls.length > 1" class="td-chips">
          <button v-for="(tc, i) in selToolCalls" :key="'c' + i" type="button" :class="{ on: selCallIdx === i }"
            @click="selCallIdx = i">{{ i + 1 }} · {{ tc.name }}</button>
        </div>
        <div class="td-tabs">
          <button v-for="t in selTabs" :key="t.k" type="button" :class="{ on: tdTab === t.k }" @click="tdTab = t.k">{{ t.t }}</button>
        </div>
        <div class="td-body">
          <template v-if="tdTab === 'overview'">
            <div class="td-kv"><span>时间</span><b>{{ fmtTime(selStep.createdAt) }}</b></div>
            <div v-if="selStep.tokens" class="td-kv"><span>Token</span><b>{{ fmtNum(selStep.tokens) }} tok</b></div>
            <div v-if="selStep.durationMs" class="td-kv"><span>耗时</span><b>{{ (selStep.durationMs / 1000).toFixed(2) }} 秒</b></div>
            <div v-if="selCall" class="td-kv"><span>来源</span><b>{{ selCall.name }}</b></div>
            <div v-if="selCall" class="td-kv"><span>状态</span><b>{{ selCall.result == null ? '未执行 / 无返回' : '已完成' }}</b></div>
            <div v-if="selStep.subAgent" class="td-kv"><span>子智能体</span><b>{{ selStep.subAgent.name }}</b></div>
            <div v-if="selStep.text" class="td-sec">
              <div class="td-sec-t">预览</div>
              <pre class="sb-pre">{{ selStep.text }}</pre>
            </div>
            <button v-if="selStep.type === 'assistant' || selStep.type === 'tool'" class="sb-snap" @click="openSnapshot(selStep.id)">查看提示词快照</button>
          </template>
          <pre v-else-if="tdTab === 'args'" class="sb-pre args">{{ selCall ? fmtArgs(selCall.args) : '（无工具调用）' }}</pre>
          <template v-else-if="tdTab === 'result'">
            <pre class="sb-pre result" :class="{ empty: !selCall || selCall.result == null }">{{ selCall && selCall.result != null ? selCall.result : '（无返回 / 未执行）' }}</pre>
            <button v-if="selCall && selCall.resultTruncated" class="sb-full" @click="loadFullResult(selCall)">查看完整结果（{{ fmtNum(selCall.resultLen) }} 字符）</button>
          </template>
          <pre v-else-if="tdTab === 'reasoning'" class="sb-pre">{{ selStep.reasoning || '（无）' }}</pre>
          <pre v-else-if="tdTab === 'text'" class="sb-pre">{{ selStep.text || '（空）' }}</pre>
          <div v-else-if="tdTab === 'timing'" class="td-timing">
            <div class="td-kv"><span>开始时间</span><b>{{ fmtTime(selStep.createdAt) }}</b></div>
            <div class="td-kv"><span>总时长</span><b>{{ selStep.durationMs ? (selStep.durationMs / 1000).toFixed(2) + ' 秒' : '未记录' }}</b></div>
            <div v-if="selStep.completionTokens && selStep.durationMs" class="td-kv">
              <span>吞吐量</span><b>{{ Math.round(selStep.completionTokens / (selStep.durationMs / 1000)) }} tok/s</b>
            </div>
          </div>
        </div>
      </aside>
    </div>

    <button v-if="live && !atBottom" class="jump-latest" @click="scrollToBottom()">↓ 跳到最新</button>

    <!-- 状态栏：抽屉模式留在视图内；内嵌时由聊天页渲染到窗口最底部（输入框之下），
         否则它会夹在步骤流和输入框之间，成了页面中间的孤儿行 -->
    <div v-if="!embedded" class="status-bar">
      <span v-if="summary.turns">{{ summary.turns }} 轮</span>
      <span>{{ steps.length }} 步</span>
      <span v-if="summary.calls">{{ summary.calls }} 次调用</span>
      <span v-if="summary.toolCalls">{{ summary.toolCalls }} 工具</span>
      <span v-if="summary.totalTokens">{{ fmtNum(summary.totalTokens) }} tok</span>
      <span v-if="tps">{{ tps }} tok/s</span>
      <span v-if="cacheHitPct !== null">缓存命中 {{ cacheHitPct }}%</span>
      <span v-if="summary.subAgents?.length">{{ summary.subAgents.length }} 个子智能体</span>
    </div>

    <!-- 快照查看器（2026-12-31 用户实报渲染格式差）：JSON 格式化/原始切换 + 复制 + 全屏；
         pre 自带 resize:both（拖右下角自由改大小）＋ 86vw/4vh 大画布小边距 -->
    <el-dialog v-model="snapVisible" :width="snapMax ? '96vw' : '86vw'" :top="snapMax ? '2vh' : '4vh'" class="snap-dialog">
      <template #header>
        <div class="snap-head">
          <span class="snap-title">系统提示词快照</span>
          <div class="snap-head-actions">
            <el-button size="small" text @click="snapPretty = !snapPretty">{{ snapPretty ? '原始' : '格式化' }}</el-button>
            <el-button size="small" text @click="snapMax = !snapMax">{{ snapMax ? '还原' : '全屏' }}</el-button>
            <el-button size="small" text @click="copySnapshot">复制</el-button>
          </div>
        </div>
      </template>
      <pre class="snap-pre">{{ snapDisplay || '（未记录）' }}</pre>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { Back, Search, Download, Clock } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { api } from '../api/client';
import EmptyState from '../components/common/EmptyState.vue';
import { computeTrajGaps } from '../utils/traj-timeline';

const props = defineProps<{
  conversationId: string; live?: boolean; refreshSignal?: number; streamingText?: string;
  /** 内嵌到聊天页（外层已有「对话 | 轨迹」页签）时关掉自带的视图切换与返回，避免两套同名控件叠着 */
  embedded?: boolean;
}>();
defineEmits<{ (e: 'back'): void }>();

const loading = ref(false);
const loadError = ref('');
const conv = ref<any>(null);
const steps = ref<any[]>([]);
const summary = reactive<any>({ turns: 0, calls: 0, toolCalls: 0, totalTokens: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, subAgents: [] });
/* 右侧详情栏（2026-12-11 对标 DSH）：点步骤不再就地展开（那会把整条流挤乱），
   改为「选中该行 + 右侧详情栏分页签看」。 */
const selId = ref('');
const selCallIdx = ref(0);
const tdTab = ref('overview');
const viewMode = ref<'traj' | 'chat'>('traj');
const dim = ref('duration');
const dims = [
  { k: 'duration', t: '时长' }, { k: 'turn', t: '轮次' }, { k: 'call', t: '调用' }, { k: 'sub', t: '子调用' },
];
const search = ref('');
const activeHit = ref('');
const focusSub = ref('');
const visibleCount = ref(120);
const stepsRef = ref<HTMLElement | null>(null);
const tlRef = ref<HTMLElement | null>(null);

/* 时间轴折叠 / 缩放（2026-12-31 用户定稿：① 收起后不占整行 —— 只剩一个小图标；
   ② 删掉 −/＋/还原 三个缩放按钮；③ 缩放/平移全走底部概览窗（主流 minimap 惯例）：
   拖窗体=平移，拖左右边缘=拉宽/拉窄（即缩放），双击窗体还原 1:1，Ctrl+滚轮保留。 */
const tlCollapsed = ref(false);
const tlZoom = ref(1);
const tlScrollRef = ref<HTMLElement | null>(null);
/** 概览窗左缘在轨道上的位置（%）；窗宽 = 100 / zoom，互为倒数 */
const tlWinLeft = ref(0);
const tlWinWidth = computed(() => 100 / tlZoom.value);
const TL_ZOOM_MAX = 24;
function clampWinLeft(v: number) { return Math.max(0, Math.min(100 - tlWinWidth.value, v)); }
/** 概览窗位置 → 原生 scrollLeft（窗体与视窗一一映射） */
function scrollFromWin(left: number) {
  const el = tlScrollRef.value; if (!el) return;
  const max = el.scrollWidth - el.clientWidth;
  const span = 100 - tlWinWidth.value;
  el.scrollLeft = span > 0 ? (left / span) * max : 0;
}
/** 原生滚动（键盘/触控拖内容）→ 回写概览窗位置 */
function onTlScroll() {
  const el = tlScrollRef.value; if (!el) return;
  const max = el.scrollWidth - el.clientWidth;
  tlWinLeft.value = max > 0 ? (el.scrollLeft / max) * (100 - tlWinWidth.value) : 0;
}
function applyZoom(next: number, keepLeft = tlWinLeft.value) {
  tlZoom.value = Math.max(1, Math.min(TL_ZOOM_MAX, next));
  tlWinLeft.value = clampWinLeft(keepLeft);
  // scrollWidth 随 tlZoom 变化，等 DOM 更新后再按窗体位置对齐视窗
  nextTick(() => scrollFromWin(tlWinLeft.value));
}
function zoomStep(dir: number) { applyZoom(dir > 0 ? tlZoom.value * 1.3 : tlZoom.value / 1.3); }
function resetTlZoom() { applyZoom(1, 0); }
function onTlWheel(e: WheelEvent) {
  if (tlCollapsed.value || dim.value !== 'duration') return;
  if (!(e.ctrlKey || e.metaKey)) return; // 普通滚动留给页面；触控板捏合 = ctrl+wheel
  e.preventDefault();
  zoomStep(e.deltaY < 0 ? 1 : -1);
}
/** 拖窗体 = 平移视图（窗体在轨道上移动的百分比等比映射为 scrollLeft） */
function onWinPan(e: PointerEvent) {
  if (tlZoom.value <= 1.02) return; // 1:1 无可平移
  const track = (e.currentTarget as HTMLElement).parentElement as HTMLElement;
  const target = e.currentTarget as HTMLElement;
  const startX = e.clientX, startLeft = tlWinLeft.value;
  try { target.setPointerCapture(e.pointerId); } catch { /* jsdom/老浏览器无实现，不影响拖拽 */ }
  const move = (ev: PointerEvent) => {
    const dxPct = ((ev.clientX - startX) / track.clientWidth) * 100;
    tlWinLeft.value = clampWinLeft(startLeft + dxPct);
    scrollFromWin(tlWinLeft.value);
  };
  const up = () => {
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', up);
    target.removeEventListener('pointercancel', up);
  };
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
}
/** 拖左右边缘 = 拉宽/拉窄窗体（即缩放）；左缘拖动锚定右缘，右缘拖动锚定左缘 */
function onGripDown(e: PointerEvent, side: 'l' | 'r') {
  const grip = e.currentTarget as HTMLElement;
  const track = grip.parentElement!.parentElement as HTMLElement;
  const startX = e.clientX;
  const sLeft = tlWinLeft.value, sWidth = tlWinWidth.value;
  const minW = 100 / TL_ZOOM_MAX;
  try { grip.setPointerCapture(e.pointerId); } catch { /* jsdom/老浏览器无实现，不影响拖拽 */ }
  const move = (ev: PointerEvent) => {
    const dxPct = ((ev.clientX - startX) / track.clientWidth) * 100;
    if (side === 'r') {
      const width = Math.max(minW, Math.min(100 - sLeft, sWidth + dxPct));
      tlZoom.value = 100 / width;
      tlWinLeft.value = clampWinLeft(sLeft); // 左缘锚定
    } else {
      const rightEdge = sLeft + sWidth;
      const newLeft = Math.max(0, Math.min(sLeft + dxPct, rightEdge - minW));
      tlZoom.value = 100 / Math.max(minW, rightEdge - newLeft);
      tlWinLeft.value = newLeft; // 右缘锚定
    }
    nextTick(() => scrollFromWin(tlWinLeft.value));
  };
  const up = () => {
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', up);
    grip.removeEventListener('pointercancel', up);
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', up);
  grip.addEventListener('pointercancel', up);
}
/** 点轨道空白 = 窗体居中跳到该处（minimap 惯例） */
function onOverviewTrackDown(e: PointerEvent) {
  if (tlZoom.value <= 1.02) return;
  const track = e.currentTarget as HTMLElement;
  const cxPct = (e.offsetX / track.clientWidth) * 100;
  tlWinLeft.value = clampWinLeft(cxPct - tlWinWidth.value / 2);
  scrollFromWin(tlWinLeft.value);
}
// 缩放只对线性时间轴（时长维度）有意义，切维度即还原
watch(dim, () => {
  tlZoom.value = 1; tlWinLeft.value = 0;
  nextTick(() => { const el = tlScrollRef.value; if (el) el.scrollLeft = 0; });
});

const snapVisible = ref(false);
const snapRaw = ref('');
const snapPretty = ref(true);
const snapMax = ref(false);
/** 格式化优先：JSON 能解析就缩进渲染（渲染格式好点，2026-12-31 用户实报）；解析不了退原始文本 */
const snapDisplay = computed(() => {
  const s = snapRaw.value;
  if (!s || s === '加载中…' || s === '（未记录）') return s;
  if (!snapPretty.value) return s;
  try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; }
});
async function copySnapshot(): Promise<void> {
  if (!snapDisplay.value) return;
  try {
    await navigator.clipboard.writeText(snapDisplay.value);
    ElMessage.success('已复制');
  } catch { ElMessage.warning('复制失败，请手动选择文本'); }
}

function fmtNum(n: any): string {
  const v = Number(n) || 0;
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'k';
  return String(v);
}
function fmtTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}
function fmtDur(ms: number): string {
  if (!ms || ms < 1000) return ms ? (ms / 1000).toFixed(1) + ' 秒' : '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return s + ' 秒';
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m < 60) return rs ? `${m} 分 ${rs} 秒` : `${m} 分`;
  const h = Math.floor(m / 60);
  return `${h} 时 ${m % 60} 分`;
}
function fmtArgs(a: any): string {
  if (a == null) return '（无参数）';
  if (typeof a === 'string') { try { return JSON.stringify(JSON.parse(a), null, 2); } catch { return a; } }
  try { return JSON.stringify(a, null, 2); } catch { return String(a); }
}
function typeLabel(s: any): string {
  return s.type === 'user' ? '用户' : s.type === 'tool' ? '工具' : '助手';
}
/** 每条工具/助手记录旁的真实模型名 + hover 平台明细（优先该步实际执行的模型，回退会话模型） */
function stepModelChip(s?: any): { name: string; tooltip: string } | null {
  const m = s?.model;
  const fallback = conv.value;
  const name = String(m?.name || m?.modelId || fallback?.model_alias || fallback?.model_name || '').trim();
  if (!name) return null;
  const modelId = String(m?.modelId || fallback?.model_name || '').trim();
  const platformName = String(m?.platformName || fallback?.platform_name || '').trim();
  const apiUrl = String(m?.apiUrl || fallback?.platform_api_url || '').trim();
  const protocol = String(m?.protocol || fallback?.platform_protocol || '').trim();
  const lines = [`模型：${name}`];
  if (modelId && modelId !== name) lines.push(`模型 ID：${modelId}`);
  if (platformName) lines.push(`平台：${platformName}`);
  if (protocol) lines.push(`协议：${protocol}`);
  if (apiUrl) lines.push(`接口：${apiUrl}`);
  return { name, tooltip: lines.join('\n') };
}
function stepSummary(s: any): string {
  if (s.type === 'tool' && s.toolCalls?.length) {
    return s.toolCalls.map((t: any) => t.name).join('、') + (s.text ? ' — ' + head(s.text) : '');
  }
  return head(s.text || s.reasoning || '（空）');
}
function head(t: string, n = 90): string {
  const s = (t || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/* ===== 详情栏数据 ===== */
const selStep = computed<any>(() => steps.value.find((s: any) => s.id === selId.value) || null);
const selToolCalls = computed<any[]>(() => selStep.value?.toolCalls || []);
const selCall = computed<any>(() => selToolCalls.value[selCallIdx.value] || null);
/** 页签按步骤类型给：工具看参数/结果/计时，助手看思考/正文，用户只看正文 */
const selTabs = computed<{ k: string; t: string }[]>(() => {
  const s = selStep.value;
  if (!s) return [];
  if (s.type === 'tool' && selToolCalls.value.length) {
    const t = [{ k: 'overview', t: '概述' }, { k: 'args', t: '参数' }, { k: 'result', t: '结果' }];
    if (s.reasoning) t.push({ k: 'reasoning', t: '思考' });
    if (s.text) t.push({ k: 'text', t: '正文' });
    t.push({ k: 'timing', t: '计时' });
    return t;
  }
  const t: { k: string; t: string }[] = [{ k: 'overview', t: '概述' }];
  if (s.reasoning) t.push({ k: 'reasoning', t: '思考' });
  t.push({ k: 'text', t: '正文' });
  return t;
});
/** 「第 N 轮 · 第 M 步」：轮 = 到该步为止的 user 消息数，步 = 全局序号 */
const stepPos = computed<Record<string, { turn: number; idx: number }>>(() => {
  const map: Record<string, { turn: number; idx: number }> = {};
  let turn = 0, idx = 0;
  for (const s of steps.value) {
    if (s.type === 'user') turn += 1;
    idx += 1;
    map[s.id] = { turn: Math.max(1, turn), idx };
  }
  return map;
});
const selPos = computed(() => stepPos.value[selId.value] || { turn: 0, idx: 0 });
/** 会话总轮次（= user 消息数），控件条右侧展示 */
const totalTurns = computed(() => {
  let t = 0;
  for (const s of steps.value) if (s.type === 'user') t += 1;
  return Math.max(t, 1);
});

function selectStep(s: any) {
  selId.value = s.id;
  selCallIdx.value = 0;
  tdTab.value = 'overview';
}

const displaySteps = computed(() => focusSub.value ? steps.value.filter((s) => s.subAgent?.id === focusSub.value) : steps.value);
const focusSubName = computed(() => (summary.subAgents || []).find((a: any) => a.id === focusSub.value)?.name || focusSub.value);
function focusSubAgent(id: string) { focusSub.value = id; visibleCount.value = 120; activeHit.value = ''; }
const visibleSteps = computed(() => displaySteps.value.slice(0, visibleCount.value));
const chatSteps = computed(() => displaySteps.value.filter((s) => s.type === 'user' || s.type === 'assistant' || (s.type === 'tool' && s.text)));
function grow() { visibleCount.value += 120; }
const atBottom = ref(true);
function onScroll() {
  const el = stepsRef.value;
  if (!el) return;
  atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 400 && visibleCount.value < renderRows.value.length) grow();
}
function scrollToBottom() {
  const el = stepsRef.value;
  if (el) el.scrollTop = el.scrollHeight;
  atBottom.value = true;
}
async function loadFullResult(tc: any) {
  if (!tc.toolMsgId) return;
  const r = await api.get(`/llm/logs/message/${encodeURIComponent(tc.toolMsgId)}/content`);
  if (r && (r as any).data) {
    tc.result = (r as any).data.content;
    tc.resultTruncated = false;
  }
}

// ★ 树形装配（默认）：主流程按时间序，每个 call_agent 调用下面挂出它的子智能体流程，可折叠。
//   平铺模式 / 聚焦某子智能体时退化为单层列表。
const layout = ref<'tree' | 'flat'>('tree');
const subCollapsed = reactive<Record<string, boolean>>({});
function toggleGroup(id: string) { subCollapsed[id] = !subCollapsed[id]; }

const subGroups = computed(() => {
  const m = new Map<string, { id: string; name: string; parent: string | null; steps: any[]; tokens: number }>();
  for (const s of steps.value) {
    if (!s.subAgent) continue;
    const g: { id: string; name: string; parent: string | null; steps: any[]; tokens: number } =
      m.get(s.subAgent.id) || { id: s.subAgent.id, name: s.subAgent.name, parent: s.subAgent.parentToolCallId || null, steps: [], tokens: 0 };
    g.steps.push(s); g.tokens += s.tokens || 0;
    m.set(s.subAgent.id, g);
  }
  return m;
});
const byParent = computed(() => {
  const m = new Map<string, any[]>();
  for (const g of subGroups.value.values()) {
    if (!g.parent) continue;
    let arr = m.get(g.parent);
    if (!arr) { arr = []; m.set(g.parent, arr); }
    arr.push(g);
  }
  return m;
});
const renderRows = computed(() => {
  if (layout.value === 'flat' || focusSub.value) {
    return displaySteps.value.map((s) => ({ kind: 'step', s, depth: 0 }));
  }
  const rows: any[] = [];
  const placed = new Set<string>();
  for (const s of steps.value) {
    if (s.subAgent) continue;
    rows.push({ kind: 'step', s, depth: 0 });
    for (const tc of s.toolCalls || []) {
      const gs = byParent.value.get(tc.id);
      if (!gs) continue;
      for (const g of gs) {
        if (placed.has(g.id)) continue;
        placed.add(g.id);
        rows.push({ kind: 'sub', g, depth: 1 });
        if (!subCollapsed[g.id]) for (const cs of g.steps) rows.push({ kind: 'step', s: cs, depth: 2 });
      }
    }
  }
  for (const g of subGroups.value.values()) {
    if (placed.has(g.id)) continue;
    rows.push({ kind: 'sub', g, depth: 1 });
    if (!subCollapsed[g.id]) for (const cs of g.steps) rows.push({ kind: 'step', s: cs, depth: 2 });
  }
  return rows;
});
const visibleRows = computed(() => renderRows.value.slice(0, visibleCount.value));
function expandGroupOf(s: any) { if (s.subAgent) subCollapsed[s.subAgent.id] = false; }

// ★ 双向链接 + 子流程耗时占比（完整流程导航）
const totalSpanMs = computed(() => {
  const l = steps.value;
  if (!l.length) return 0;
  const last = l[l.length - 1];
  return Math.max((last.createdAt + (last.durationMs || 0)) - l[0].createdAt, 0);
});
// ★ 时间轴退化保护（2026-12-11 真实应用实测）：耗时埋点是后加的，旧会话整段 durationMs 为空，
//   「时长」维度会退化成一片等宽条形码，节奏信息为零。这里量化覆盖率，给出中位数兜底宽度，
//   无数据时自动切到「轮次」维度并提示，避免呈现一条既看不懂又难看的时间轴。
const durStats = computed(() => {
  const ds = steps.value.map((s: any) => s.durationMs).filter((v: any) => typeof v === 'number' && v > 0).sort((a: number, b: number) => a - b);
  return {
    coverage: steps.value.length ? ds.length / steps.value.length : 0,
    median: ds.length
      ? (ds.length % 2 ? ds[(ds.length - 1) / 2] : (ds[ds.length / 2 - 1] + ds[ds.length / 2]) / 2)
      : 0,
  };
});
const hasDurData = computed(() => durStats.value.coverage >= 0.25);
const dimLabel = computed(() => (dims.find((d) => d.k === dim.value) || { t: dim.value }).t);

function parentStepOf(g: any) {
  return steps.value.find((s) => !s.subAgent && (s.toolCalls || []).some((tc: any) => tc.id === g.parent)) || null;
}
function subDurPct(g: any) {
  const sum = (g.steps || []).reduce((n: number, s: any) => n + (s.durationMs || 0), 0);
  return totalSpanMs.value > 0 ? Math.min(99, Math.max(1, Math.round(sum / totalSpanMs.value * 100))) : null;
}
function jumpToParent(g: any) {
  const p = parentStepOf(g);
  if (!p) return;
  selectStep(p);
  requestAnimationFrame(() => {
    const el = stepsRef.value?.querySelector(`[data-step="${p.id}"]`) as HTMLElement | null;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

// ★ 时间轴密度聚合（2026-12-11 实测）：千步级会话单条泳道曾有 ~989 个块、每块仅 1.27px、
//   覆盖率 65%，视觉上是一条实心色带（且白造近 2000 个 DOM 节点）。超过阈值就按位置分桶，
//   渲染成“等宽离散柱”，用透明度表达该段步数密度：既数得出段数、又不糊。
const TL_MAX = 140;
function bucketizeLane(arr: any[]): { blocks: any[]; aggregated: boolean } {
  if (arr.length <= TL_MAX) return { blocks: arr, aggregated: false };
  const K = TL_MAX;
  const bw = 100 / K;
  const map = new Map<number, any>();
  for (const b of arr) {
    const bi = Math.min(K - 1, Math.max(0, Math.floor(b.left / bw)));
    const cur = map.get(bi);
    if (!cur) map.set(bi, { ...b, count: 1, rgt: b.left + b.width });
    else { cur.count += 1; cur.left = Math.min(cur.left, b.left); cur.rgt = Math.max(cur.rgt, b.left + b.width); }
  }
  const blocks = Array.from(map.values());
  const maxC = Math.max(1, ...blocks.map((x: any) => x.count));
  const unit = (100 / K) * 0.56;
  for (const x of blocks as any[]) {
    const mid = (x.left + x.rgt) / 2;
    x.left = Math.max(0, mid - unit / 2);
    x.width = unit;
    x.density = x.count / maxC;
    // 工具执行窗不是"步"，不叠加「N 步 ·」前缀
    x.tip = x.exec ? x.tip : `${x.count} 步 · ${x.tip}`;
  }
  return { blocks, aggregated: true };
}

// 泳道时间轴：按维度（时长=时间比例；轮次/调用/子调用=序号布局）从展示步骤派生
const timeline = computed(() => {
  const out = { input: [] as any[], model: [] as any[], tool: [] as any[], gaps: [] as any[], aggregated: false, counts: { input: 0, model: 0, tool: 0 } };
  const list = displaySteps.value;
  if (!list.length) return out;
  const n = list.length;
  const t0 = list[0].createdAt;
  const last = list[n - 1];
  const tEnd = (last.createdAt + (last.durationMs || 0)) || t0 + 1;
  const span = Math.max(tEnd - t0, 1);
  const counts = { input: 0, model: 0, tool: 0 };
  let callNo = -1;
  const totalTurns = list.filter((s) => s.type === 'user').length || 1;
  const totalCalls = list.filter((s) => s.type !== 'user').length || 1;
  // ★ 轮次维度按「轮内序号」细分：同一步全部落在同一 left 会叠成一根粗条（实测 146 块同位）
  const turnIdx: number[] = [];
  const turnSeq: number[] = [];
  {
    let t = -1; const seen: number[] = [];
    for (const s of list) {
      if (s.type === 'user') t += 1;
      const ti = Math.max(0, t);
      seen[ti] = (seen[ti] || 0) + 1;
      turnIdx.push(ti); turnSeq.push(seen[ti] - 1);
    }
  }
  const turnCount = new Array(totalTurns).fill(0);
  turnIdx.forEach((ti) => { turnCount[ti] = (turnCount[ti] || 0) + 1; });
  list.forEach((s, idx) => {
    let left: number, width: number;
    if (dim.value === 'duration') {
      left = (s.createdAt - t0) / span * 100;
      // 缺埋点的步骤用中位数兜底，否则整条退化成等宽条纹
      width = (s.durationMs || durStats.value.median || span * 0.006) / span * 100;
      // ★ 钳到「距下一步的时间间隔」：单次耗时可能大于相邻步间隔，不钳会互相覆盖成一坨
      const nextLeft = idx < n - 1 ? (list[idx + 1].createdAt - t0) / span * 100 : 100;
      width = Math.max(0.4, Math.min(width, nextLeft - left));
    } else if (dim.value === 'turn') {
      const ti = turnIdx[idx];
      const cnt = Math.max(1, turnCount[ti] || 1);
      const seg = 100 / totalTurns;
      left = ti * seg + (turnSeq[idx] / cnt) * seg;
      width = seg / cnt * 0.82;
    } else if (dim.value === 'call') {
      if (s.type !== 'user') callNo += 1;
      left = Math.max(0, callNo) / totalCalls * 100;
      width = 100 / totalCalls * 0.85;
    } else { // sub：等宽序号，子智能体步骤额外标记
      left = idx / n * 100;
      width = 100 / n * 0.85;
    }
    const tag = dim.value === 'sub' && s.subAgent ? ` ${s.subAgent.name}` : '';
    const blk = { id: s.id, left: Math.max(0, Math.min(99, left)), width: Math.max(0.5, Math.min(100 - left, width)), idx, tip: `${typeLabel(s)}${tag} ${fmtTime(s.createdAt)} ${stepSummary(s).slice(0, 40)}` };
    if (s.type === 'user') { out.input.push(blk); counts.input++; }
    else if (s.type === 'tool') { out.tool.push(blk); counts.tool++; }
    else { out.model.push(blk); counts.model++; }
  });
  // ★ 同泳道消叠（2026-12-14 用户实测截图：块叠在一起糊成一坨）。时长维度按绝对时间布局，
  //   相邻步 createdAt 可能相等（工具回执与助手消息同秒落库），钳宽下限会让多块叠在同一
  //   left 上。此前还把工具步同时塞进「模型」泳道，同泳道混色叠加更乱。修法：
  //   ① 每个类型只进自己的泳道；② 逐泳道按 left 单调推进，碰撞者右移首尾相接——
  //   保证每条泳道的块拼成一条不重叠的线。若排完超出 100%，等比压缩回轨道内。
  function deoverlapLane(arr: any[]) {
    if (!arr.length) return;
    arr.sort((a, b) => a.left - b.left);
    let cursor = 0;
    for (const b of arr) {
      if (b.left < cursor) b.left = cursor;
      cursor = b.left + b.width;
    }
    if (cursor > 100) {
      const k = 100 / cursor;
      for (const b of arr) { b.left = b.left * k; b.width = Math.max(0.3, b.width * k); }
    }
  }
  deoverlapLane(out.input); deoverlapLane(out.model); deoverlapLane(out.tool);
  // ★ 间隙归类（2026-12-31 用户实报：等待泳道把工具执行时间也画成“等待”）。口径见 utils/traj-timeline.ts：
  //   工具步 [生成结束 → 结果落库] = 工具执行（浅色斜纹，画进工具泳道）；其后到下一步开始才是空闲/等待用户。
  //   位置直接按线性时间轴算（时长维度），不借用消叠后的块位置——消叠会挪块，快照必然错位。
  if (dim.value === 'duration') {
    const g = computeTrajGaps(list, {
      t0, span,
      minGapMs: Math.max(15000, span * 0.015),
      minToolMs: Math.max(5000, span * 0.005),
      fmtTime, fmtDur,
    });
    out.tool.push(...g.exec);
    out.gaps.push(...g.gaps);
  }
  const bIn = bucketizeLane(out.input); const bM = bucketizeLane(out.model); const bT = bucketizeLane(out.tool);
  return {
    input: bIn.blocks, model: bM.blocks, tool: bT.blocks, gaps: out.gaps, counts,
    aggregated: bIn.aggregated || bM.aggregated || bT.aggregated,
  };
});
const hasTimeline = computed(() => {
  const t = timeline.value;
  const n = t.input.length + t.model.length + t.tool.length;
  // 只有几步的会话画不出“节奏”：三条泳道里两条是空的、剩下一根长条，看着像控件坏了
  // （用户实反馈的图就是这种）。数据量不足以表达密度时，整块不显示。
  if (steps.value.length < 12) return false;
  const lanes = [t.input, t.model, t.tool].filter((l) => l.length).length;
  return n > 0 && lanes >= 2;
});
function blkStyle(b: any) {
  const s: Record<string, string> = { left: b.left + '%', width: b.width + '%' };
  if (typeof b.density === 'number') s.opacity = (0.34 + 0.66 * b.density).toFixed(2);
  return s;
}
const tlAggregated = computed(() => !!timeline.value.aggregated);
// 说明统一收进时间轴内部，不再塞进控件条打断按钮组对齐
const tlHint = computed(() => {
  if (!steps.value.length || hasDurData.value) return '';
  return dim.value === 'duration' ? '无逐次耗时数据，柱位按发生位置表示' : `旧会话无耗时埋点，已按${dimLabel.value}展示`;
});
const tlRange = computed(() => {
  const l = displaySteps.value;
  if (!l.length) return { start: 0, q1: 0, mid: 0, q3: 0, end: 0 };
  const a = l[0].createdAt;
  const last = l[l.length - 1];
  const b = (last.createdAt + (last.durationMs || 0)) || a + 1;
  return { start: a, q1: Math.round(a + (b - a) * 0.25), mid: Math.round((a + b) / 2), q3: Math.round(a + (b - a) * 0.75), end: b };
});
// 时间刻度：随缩放倍数加密（1x → 5 格，n 倍 → ~4n 格，上限 25 防糊）。
// 线性时间轴，等分位置 = 等分时刻；刻度在缩放容器内，跟着一起放大 → 任何视窗都有可读刻度。
const tlTicks = computed(() => {
  const r = tlRange.value;
  if (!r.start || !r.end || r.end <= r.start) return [] as { at: number; cls: string; style: Record<string, string> }[];
  const n = Math.max(5, Math.min(25, Math.round(tlZoom.value * 4) + 1));
  const out: { at: number; cls: string; style: Record<string, string> }[] = [];
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    out.push({
      at: Math.round(r.start + (r.end - r.start) * f),
      cls: i === 0 ? 'start' : i === n - 1 ? 'end' : i === Math.round((n - 1) / 2) ? 'mid' : 'qt',
      style: i === 0 ? { left: '0%' }
        : i === n - 1 ? { left: '100%', transform: 'translateX(-100%)' }
        : { left: (f * 100).toFixed(4) + '%', transform: 'translateX(-50%)' },
    });
  }
  return out;
});
// 与维度无关：每条 user 消息距上一步结束等了多久（≥15s 才标）。让人一眼看出「停这么久是在等人」
const waitBefore = computed(() => {
  const map: Record<string, number> = {};
  const l = steps.value;
  for (let i = 1; i < l.length; i++) {
    if (l[i].type !== 'user') continue;
    const gap = l[i].createdAt - (l[i - 1].createdAt + (l[i - 1].durationMs || 0));
    if (gap >= 15000) map[l[i].id] = gap;
  }
  return map;
});
function focusStep(id: string) {
  const s = steps.value.find((x) => x.id === id);
  if (!s) return;
  if (focusSub.value && s.subAgent?.id !== focusSub.value) focusSub.value = '';
  expandGroupOf(s);
  const di = renderRows.value.findIndex((r) => r.s && r.s.id === id);
  if (di >= visibleCount.value) visibleCount.value = di + 40;
  selectStep(s);
  requestAnimationFrame(() => {
    const el = stepsRef.value?.querySelector(`[data-step="${s.id}"]`) as HTMLElement | null;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

// 搜索命中
const searchHits = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return [];
  return steps.value.filter((s) =>
    (s.text || '').toLowerCase().includes(q) || (s.reasoning || '').toLowerCase().includes(q) ||
    (s.toolCalls || []).some((t: any) => (t.name || '').toLowerCase().includes(q) || (t.result || '').toLowerCase().includes(q))
  );
});
let hitCursor = -1;
function jumpSearch(dir: number) {
  const hits = searchHits.value;
  if (!hits.length) { activeHit.value = ''; return; }
  hitCursor = (hitCursor + dir + hits.length) % hits.length;
  const s = hits[hitCursor];
  focusStep(s.id);
  activeHit.value = s.id;
}

// 状态栏指标
const tps = computed(() => {
  const dur = (summary.lastAt && summary.firstAt) ? (summary.lastAt - summary.firstAt) : 0;
  if (dur > 1000 && summary.completionTokens > 0) return Math.round(summary.completionTokens / (dur / 1000));
  return 0;
});
const cacheHitPct = computed(() => {
  if (!summary.promptTokens) return null;
  return Math.round((summary.cachedTokens / summary.promptTokens) * 100);
});

// 注：底部状态栏的指标不再由本视图写入全局 bridge。
// 原因：状态栏要在「对话」「轨迹」两个页签都常驻，而本视图只在轨迹态挂载、卸载即清空，
// 会让状态栏“只有轨迹才显示、切回对话就没了”。现由 trajectoryBridge 按当前会话独立拉取（见 Chat.vue）。
// 本视图自己的抽屉态内部底栏（!embedded 时）仍用本地 summary 渲染，互不影响。

async function openSnapshot(msgId: string) {
  snapVisible.value = true;
  snapRaw.value = '加载中…';
  const r = await api.get(`/llm/logs/${msgId}/detail`);
  const snap = r && (r as any).data ? (r as any).data.systemPromptSnapshot : null;
  snapRaw.value = typeof snap === 'string' ? snap : JSON.stringify(snap, null, 2);
}

function exportMd() {
  const list = displaySteps.value;
  const lines: string[] = [];
  lines.push(`# 会话轨迹：${conv.value?.title || '（无标题）'}`);
  lines.push('');
  lines.push(`- 用户：${conv.value?.username || 'guest'}｜模型：${conv.value?.model_name || '未知'}｜平台：${conv.value?.platform_name || '-'}`);
  lines.push(`- 汇总：${summary.turns || 0} 轮 · ${list.length} 步 · ${summary.calls || 0} 次调用 · ${summary.toolCalls || 0} 工具 · ${fmtNum(summary.totalTokens)} tok` + (cacheHitPct.value !== null ? ` · 缓存命中 ${cacheHitPct.value}%` : ''));
  lines.push('');
  for (const s of list) {
    const who = s.subAgent ? `${typeLabel(s)}（子智能体 ${s.subAgent.name}）` : typeLabel(s);
    lines.push(`## ${who} · ${fmtTime(s.createdAt)}${s.durationMs ? ` · ${(s.durationMs / 1000).toFixed(1)}s` : ''}${s.tokens ? ` · ${s.tokens} tok` : ''}`);
    if (s.reasoning) { lines.push(''); lines.push('**思考**'); lines.push(''); lines.push('```'); lines.push(String(s.reasoning)); lines.push('```'); }
    if (s.text) { lines.push(''); lines.push(s.text); }
    for (const tc of s.toolCalls || []) {
      lines.push('');
      lines.push(`**工具 · ${tc.name}**`);
      lines.push('');
      lines.push('```');
      lines.push(fmtArgs(tc.args));
      lines.push('```');
      lines.push('');
      lines.push('**结果**');
      lines.push('');
      lines.push('```');
      lines.push(tc.result == null ? '（无返回 / 未执行）' : String(tc.result));
      lines.push('```');
    }
    lines.push('');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `trajectory-${props.conversationId}-${Date.now()}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

async function load() {
  loading.value = true;
  loadError.value = '';
  steps.value = [];
  try {
    const r = await api.get(`/llm/trajectory?conversationId=${encodeURIComponent(props.conversationId)}&limit=3000`);
    if (r && (r as any).data) {
      const d = (r as any).data;
      conv.value = d.conversation;
      steps.value = d.steps || [];
      Object.assign(summary, d.summary || {});
      visibleCount.value = Math.max(120, Math.min(steps.value.length, 120));
      // 旧会话无耗时埋点 → 自动改用「轮次」维度，别呈现一条看不懂的等宽时间轴
      if (steps.value.length && !hasDurData.value && dim.value === 'duration') dim.value = 'turn';
    } else {
      // 之前这里静默留白：接口 404（会话已删 / 无权 / 误传非会话 id）时页面只显示
      // 「（无标题会话）」+ 全 0，用户无从判断是空会话还是出错。改为显式报错并可重试。
      loadError.value = '未能读取该会话的轨迹：会话可能已被删除，或当前账号无权查看。';
    }
  } catch (e: any) {
    loadError.value = '轨迹加载失败：' + (e?.message || String(e));
  }
  loading.value = false;
}

// ★ 实时跟随（2026-12-10，事件驱动版）：
//   · refreshSignal 由宿主（聊天顶栏）在「新消息进 store / 任务结束」时自增 → 去抖拉一次全量轨迹（含工具结果）。
//   · live 期间再挂一个 10s 慢兜底轮询，防 SSE 重连漏事件。非 live 完全不轮询。
async function pollLive() {
  const r = await api.get(`/llm/trajectory?conversationId=${encodeURIComponent(props.conversationId)}&limit=3000`);
  if (r && (r as any).data) {
    const d = (r as any).data;
    steps.value = d.steps || [];
    Object.assign(summary, d.summary || {});
  }
}
let liveTimer: ReturnType<typeof setInterval> | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;
function scheduleRefetch(immediate = false) {
  if (immediate) { void pollLive(); return; }
  if (debounce) return;
  debounce = setTimeout(() => { debounce = null; void pollLive(); }, 400);
}
watch(() => props.live, (v) => {
  if (v && !liveTimer) {
    scheduleRefetch(true);
    liveTimer = setInterval(() => void pollLive(), 10000);
  } else if (!v && liveTimer) {
    clearInterval(liveTimer);
    liveTimer = null;
  }
});
watch(() => props.refreshSignal, () => { if (props.live) scheduleRefetch(); });
// ★ 内嵌聊天页页签时会随会话切换复用同一实例：必须重载并清掉上条会话的瞬时状态，
//   否则会出现“切了会话但轨迹还是旧的”、搜索命中/子智能体聚焦串台。
watch(() => props.conversationId, (v, old) => {
  if (!v || v === old) return;
  steps.value = [];
  conv.value = null;
  loadError.value = '';
  focusSub.value = '';
  search.value = '';
  activeHit.value = '';
  hitCursor = -1;
  selId.value = ''; selCallIdx.value = 0; tdTab.value = 'overview';
  // subCollapsed 是 reactive 对象，不能整体赋 .value
  Object.keys(subCollapsed).forEach((k) => delete subCollapsed[k]);
  summary.turns = 0; summary.calls = 0; summary.toolCalls = 0;
  summary.totalTokens = 0; summary.promptTokens = 0; summary.completionTokens = 0;
  summary.cachedTokens = 0; summary.subAgents = [];
  summary.modelMs = 0; summary.toolMs = 0; summary.lastPromptTokens = 0;
  visibleCount.value = 120;
  dim.value = 'duration';
  void load();
});
// 新步骤到达且用户本就贴底 → 自动跟随到最新
watch(() => steps.value.length, () => { if (props.live && atBottom.value) nextTick(scrollToBottom); });
onBeforeUnmount(() => {
  if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
  if (debounce) { clearTimeout(debounce); debounce = null; }
  // 不再 clearTrajSummary：底部状态栏现由聊天页/bridge 拥有，切回对话要保留它。
});

onMounted(load);
</script>

<style scoped>
.traj-page {
  --u: #3b82f6; --a: #7c3aed; --t: #f59e0b; --s: #10b981;
  display: flex; flex-direction: column; height: 100%; overflow: hidden; position: relative;
  font-feature-settings: "tnum";
}

/* ── 头部 ── */
.traj-header { display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap; padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid var(--glass-border); }
.traj-header { flex: none; }
.th-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
.th-title-wrap { min-width: 0; }
.th-title { font-size: 17px; font-weight: 700; margin: 0; letter-spacing: .2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 480px; color: var(--color-text); }
.th-meta { font-size: 12px; color: var(--color-text-secondary); margin-top: 2px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.th-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }

/* 分段控件 */
.view-switch { display: inline-flex; padding: 3px; border-radius: 10px; background: var(--el-fill-color-light, rgba(0,0,0,.04)); }
.view-switch button { border: none; background: transparent; padding: 5px 16px; font-size: 13px; font-weight: 600; cursor: pointer; color: var(--color-text-secondary); border-radius: 8px; transition: all .16s ease; }
.view-switch button.on { background: var(--color-primary); color: #fff; box-shadow: 0 1px 4px rgba(124,58,237,.35); }

.th-search { display: flex; align-items: center; gap: 7px; padding: 0 12px; height: var(--ctl-h); border: 1px solid var(--glass-border); border-radius: 10px; background: var(--el-bg-color, #fff); transition: border-color .16s ease, box-shadow .16s ease; }
.th-search:focus-within { border-color: var(--color-primary); box-shadow: 0 0 0 3px rgba(124,58,237,.12); }
.th-search .el-icon { color: var(--color-text-secondary); }
.th-search input { border: none; outline: none; background: transparent; width: 170px; font-size: 13px; color: var(--color-text); }
.sh-nav { border: none; background: transparent; cursor: pointer; color: var(--color-text-secondary); font-size: 10px; padding: 2px; }
.sh-nav:hover { color: var(--color-primary); }
.sh-count { font-size: 12px; font-weight: 600; color: var(--color-primary); min-width: 16px; text-align: center; }

/* ── 工具条（布局/维度/子智能体） ── */
.dim-row { display: flex; align-items: center; gap: 2px; margin-bottom: 10px; flex-wrap: wrap; border-bottom: 1px solid var(--glass-border); }
.dim-row { flex: none; }
/* 经典下划线页签：按钮比容器线高 1px（margin-bottom:-1px），选中态 2px 下划线正好
   盖在容器线上，不再「指示条和分隔线挤成一坨」；悬停加浅底给反馈。 */
.dim-label { font-size: 11.5px; font-weight: 600; color: var(--color-text-secondary); display: inline-flex; align-items: center; height: 32px; margin-right: 2px; }
.dim-row button { display: inline-flex; align-items: center; height: 32px; line-height: 1; border: 0; border-bottom: 2px solid transparent; background: transparent; padding: 0 12px; margin-bottom: -1px; font-size: 12.5px; font-weight: 500; cursor: pointer; color: var(--color-text-secondary); border-radius: 8px 8px 0 0; transition: color .15s ease, border-color .15s ease, background .15s ease; }
.dim-row button:hover { color: var(--color-primary); background: var(--el-fill-color-light, rgba(124,58,237,.06)); }
.dim-row button.on { color: var(--color-primary); border-bottom-color: var(--color-primary); font-weight: 600; background: transparent; }
.dim-row button.dis { opacity: .38; }
.dim-row button.dis:hover { background: transparent; }
/* 内嵌态并进行：搜索 / 导出靠右，与维度 tab 同一行（总轮次占用推右的 auto 边距） */
.dim-total { margin-left: auto; flex: none; padding: 0 4px; font-size: 12px; font-weight: 600; color: var(--color-text-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.dim-right { display: flex; align-items: center; gap: 8px; }
.dim-right .th-search { height: 32px; padding: 0 10px; }
.dim-right .th-search input { width: 148px; font-size: 12px; }
.dim-sep { width: 1px; height: 18px; background: var(--glass-border); margin: 0 8px; }
.dim-clear { border: none !important; color: #e6a23c !important; background: transparent !important; }
.focus-bar { font-size: 12.5px; color: var(--color-text-secondary); padding: 7px 12px; margin-bottom: 8px; border-radius: 10px; background: rgba(16,185,129,.1); border: 1px solid rgba(16,185,129,.25); }
.fb-link { color: var(--color-primary); cursor: pointer; font-weight: 600; }
.fb-link:hover { text-decoration: underline; }

/* ── 泳道时间轴 ── */
.timeline { border: 1px solid var(--glass-border); border-radius: 14px; padding: 14px 16px 11px; margin-bottom: 14px; background: var(--glass-bg, var(--el-bg-color, #fff)); box-shadow: 0 1px 3px rgba(0,0,0,.04); }
.timeline { flex: none; }
.tl-lane { display: flex; align-items: center; gap: 12px; height: 22px; }
.tl-lane + .tl-lane { margin-top: 4px; }
.tl-tag { font-size: 11px; font-weight: 600; width: 54px; flex-shrink: 0; letter-spacing: .3px; display: flex; align-items: center; gap: 4px; }
.tl-tag i { font-style: normal; font-size: 10.5px; font-weight: 600; opacity: .72; font-variant-numeric: tabular-nums; }
.tl-tag.in { color: var(--s); } .tl-tag.model { color: var(--a); } .tl-tag.tool { color: var(--t); }
.tl-track { position: relative; flex: 1; height: 14px; background: var(--el-fill-color-light, rgba(0,0,0,.04)); border-radius: 999px; }
.tl-blk { position: absolute; top: 2px; height: 10px; border-radius: 3px; cursor: pointer; min-width: 4px; transition: transform .12s ease, filter .12s ease; }
.tl-blk.in { background: linear-gradient(180deg, #34d399, var(--s)); }
.tl-blk.model { background: linear-gradient(180deg, #a78bfa, var(--a)); }
.tl-blk.tool { background: linear-gradient(180deg, #f59e0b, #b45309); }
.tl-blk:hover { transform: scaleY(1.5); filter: brightness(1.1); z-index: 1; }
/* 空闲/等待泳道：把时间轴上的空白显式标出来，避免看着像卡死 */
.tl-tag.gapw { color: #94a3b8; }
.tl-blk.gap { background: repeating-linear-gradient(45deg, rgba(148,163,184,.28), rgba(148,163,184,.28) 4px, rgba(148,163,184,.14) 4px, rgba(148,163,184,.14) 8px); }
.tl-blk.gap.wait { background: repeating-linear-gradient(45deg, rgba(59,130,246,.32), rgba(59,130,246,.32) 4px, rgba(59,130,246,.16) 4px, rgba(59,130,246,.16) 8px); }
.tl-lane.gap-lane { opacity: .92; }
/* 折叠/缩放工具条 + 横向滚动容器：收起后只剩 .tl-mini 一个图标；
   原生横向滚动条隐藏 —— 平移/缩放统一走下方概览窗，两套滚动条叠着丑 */
.tl-bar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 7px; }
.tl-toggle { display: inline-flex; align-items: center; gap: 5px; border: 0; background: transparent; cursor: pointer; padding: 1px 4px; font-size: 11.5px; font-weight: 700; letter-spacing: .4px; color: var(--color-text-secondary); }
.tl-toggle:hover { color: var(--color-primary); }
.tl-toggle .tl-arrow { font-size: 10px; }
.tl-mini { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; margin-bottom: 8px; border: 1px solid var(--glass-border); background: transparent; border-radius: 8px; cursor: pointer; color: var(--color-text-secondary); }
.tl-mini:hover { color: var(--color-primary); border-color: var(--color-primary); }
.tl-scroll { overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
.tl-inner { min-width: 100%; }
.tl-scroll::-webkit-scrollbar { display: none; }
/* 概览窗（对标 minimap / 可拉宽拉窄的滚动条）：
   轨道=全时段；窗体=当前视窗。拖窗体=平移，拖左右边缘=拉宽/拉窄（缩放），双击窗体还原 1:1 */
.tl-overview { position: relative; height: 14px; margin-top: 6px; border-radius: 999px; background: var(--el-fill-color-light, rgba(0,0,0,.04)); cursor: pointer; touch-action: none; user-select: none; }
.tl-win { position: absolute; top: 1px; bottom: 1px; min-width: 6px; border-radius: 999px; background: var(--glass-border); cursor: grab; touch-action: none; user-select: none; }
.tl-win:hover, .tl-win:active { background: var(--color-text-secondary); }
.tl-win:active { cursor: grabbing; }
.tl-grip { position: absolute; top: -3px; bottom: -3px; width: 8px; border-radius: 4px; cursor: ew-resize; touch-action: none; }
.tl-grip::after { content: ''; position: absolute; top: 3px; bottom: 3px; left: 3px; width: 2px; border-radius: 1px; background: var(--color-text-secondary); opacity: 0; transition: opacity .12s ease; }
.tl-overview:hover .tl-grip::after { opacity: .9; }
.grip-l { left: -3px; }
.grip-r { right: -3px; }
/* 工具执行窗：模型发出调用 → 结果落库的真实执行时间（斜纹浅色，区别于实心的「生成调用」块） */
.tl-blk.tool.exec { background: repeating-linear-gradient(45deg, rgba(245,158,11,.42), rgba(245,158,11,.42) 4px, rgba(180,83,9,.2) 4px, rgba(180,83,9,.2) 8px); }
.traj-page.is-embedded {
  /* 内嵌聊天页：必须让位给同列的输入区。原 height:100% 是给全屏抽屉写的，
     在外层用 .chat-column .chat-traj-embed 覆盖会和这条同特异性、谁赢取决于样式注入顺序
     → 一旦 height:100% 生效，轨迹按整列高度撑开，把输入框顶出折叠线（用户看到的“不在同一图层/高度算错”）。
     这里在组件内部用更高特异性（0,3,0）且同文件后置，确定性地赢。 */
  height: auto;
  flex: 1 1 auto;
  min-height: 0;
}
/* 时间刻度 + 说明（收在时间轴内部，保证与轨道同宽对齐） */
.tl-ruler { display: flex; align-items: center; gap: 12px; margin-top: 7px; }
.tl-ruler-pad { width: 54px; flex-shrink: 0; }
.tl-ruler-track { position: relative; flex: 1; height: 13px; font-size: 10.5px; color: var(--color-text-secondary); opacity: .9; font-variant-numeric: tabular-nums; }
.tr-t { position: absolute; top: 0; white-space: nowrap; }
.tr-t.start { left: 0; } .tr-t.mid { left: 50%; transform: translateX(-50%); } .tr-t.end { right: 0; }
.tr-t.q1 { left: 25%; transform: translateX(-50%); opacity: .62; } .tr-t.q3 { left: 75%; transform: translateX(-50%); opacity: .62; }
@media (max-width: 1180px) { .tr-t.q1, .tr-t.q3, .tr-t.qt { display: none; } }
.tl-hint { margin-top: 3px; font-size: 11.5px; color: var(--color-text-secondary); display: flex; gap: 6px; flex-wrap: wrap; }
.tl-hint-sep { opacity: .5; }

/* ── 步骤流 ── */
/* 两栏：左=可扫的步骤流，右=选中步的详情栏（对标 DSH，不再行内展开） */
.tv-main { display: flex; flex: 1 1 auto; min-height: 0; overflow: hidden; position: relative; }
.steps { flex: 1; min-width: 0; overflow-y: auto; min-height: 0; display: flex; flex-direction: column; gap: 1px; padding: 2px 0 10px; }
.steps-more { text-align: center; padding: 12px; color: var(--color-primary); cursor: pointer; font-size: 13px; font-weight: 600; border-radius: 10px; }
.steps-more:hover { background: rgba(124,58,237,.06); }

/* 密集单行：无边框、无阴影、34px 一行 —— 长会话一屏能扫三十步。
   层级靠「左侧 2px 色条（选中时）+ 徽标色 + 极浅底」表达，不再靠卡片边框堆网格墙。 */
.step {
  display: flex; align-items: center; gap: 10px; min-height: 34px; padding: 0 12px;
  border: 0; border-left: 2px solid transparent; background: transparent;
  cursor: pointer; font-size: 13px; transition: background .12s ease, border-color .12s ease;
}
.step.type-user { --acc: var(--u); } .step.type-assistant { --acc: var(--a); } .step.type-tool { --acc: var(--t); }
.step.sub-step { --acc: var(--s); }
.step:hover { background: var(--el-fill-color-light, rgba(0,0,0,.035)); }
.step.sel { background: var(--el-fill-color-light, rgba(0,0,0,.05)); border-left-color: var(--acc, var(--color-primary)); }
.step.hit { background: rgba(124,58,237,.10); }

.step-badge { flex: none; font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 5px; white-space: nowrap; letter-spacing: .3px; }
.step-badge.user { background: rgba(59,130,246,.13); color: var(--u); }
.step-badge.assistant { background: rgba(124,58,237,.12); color: var(--a); }
.step-badge.tool { background: rgba(217,119,6,.11); color: #92400e; }
.step-wait { flex: none; font-size: 10.5px; font-weight: 600; color: #64748b; background: rgba(100,116,139,.1); border-left: 2px solid rgba(100,116,139,.5); padding: 1px 6px; border-radius: 0 5px 5px 0; white-space: nowrap; font-variant-numeric: tabular-nums; }
.step-sub { flex: none; font-size: 11px; font-weight: 600; color: var(--s); cursor: pointer; }
.step-sub:hover { text-decoration: underline; }
.sh-sum { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text); font-size: 13px; }
.sh-tok, .sh-dur { flex: none; font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; padding: 0; border-radius: 0; }
.sh-round { flex: none; font-size: 11px; color: var(--color-text-secondary); opacity: .8; font-variant-numeric: tabular-nums; white-space: nowrap; }
.sh-tok { color: var(--color-text-secondary); opacity: .85; }
.sh-dur { color: #92400e; }
.sh-time { flex: none; width: 62px; text-align: right; font-size: 11px; color: var(--color-text-secondary); opacity: .7; font-variant-numeric: tabular-nums; white-space: nowrap; }
/* 加载失败态（不再静默留白） */
.tv-error { margin: 26px auto; max-width: 460px; text-align: center; padding: 26px 24px; border: 1px solid var(--glass-border); border-radius: 14px; background: var(--glass-bg, var(--el-bg-color, #fff)); }
.tv-error .te-title { font-size: 15px; font-weight: 700; color: var(--color-text); margin-bottom: 8px; }
.tv-error .te-msg { font-size: 12.5px; line-height: 1.6; color: var(--color-text-secondary); margin-bottom: 16px; }
.tv-error .te-retry { border: none; background: var(--color-primary); color: #fff; border-radius: 999px; padding: 7px 22px; font-size: 12.5px; font-weight: 600; cursor: pointer; }
.tv-error .te-retry:hover { filter: brightness(1.06); }
.sb-pre { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--el-bg-color, #fff); border: 1px solid var(--glass-border); font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 12.5px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; max-height: 320px; overflow: auto; color: var(--color-text); }
.sb-pre.args { border-left: 3px solid var(--t); }
.sb-pre.result { border-left: 3px solid var(--s); }
.sb-pre.empty { color: var(--color-text-secondary); font-style: italic; }
.sb-snap { align-self: flex-start; border: 1px solid var(--glass-border); background: var(--el-bg-color, #fff); border-radius: 8px; padding: 4px 14px; font-size: 12px; font-weight: 500; cursor: pointer; color: var(--color-primary); transition: all .15s ease; }
.sb-snap:hover { background: rgba(124,58,237,.08); border-color: var(--color-primary); }
.sb-full { align-self: flex-start; border: none; background: transparent; padding: 2px 0; font-size: 12px; cursor: pointer; color: var(--color-primary); font-weight: 600; }
.sb-full:hover { text-decoration: underline; }

/* 子智能体分组 */
.sub-group { display: flex; align-items: center; gap: 10px; padding: 9px 14px; border-radius: 11px; cursor: pointer; font-size: 12.5px; background: linear-gradient(90deg, rgba(16,185,129,.12), rgba(16,185,129,.04)); border: 1px solid rgba(16,185,129,.28); transition: all .15s ease; }
.sub-group:hover { border-color: var(--s); box-shadow: 0 2px 8px rgba(16,185,129,.15); }
.sg-arrow { color: var(--s); width: 12px; font-size: 11px; }
.sg-name { font-weight: 700; color: #047857; }
.sg-meta { color: var(--color-text-secondary); }
.sg-hint { margin-left: auto; color: var(--color-text-secondary); font-size: 11px; }
.sg-parent { color: var(--color-primary); cursor: pointer; font-size: 11px; font-weight: 600; white-space: nowrap; padding: 1px 8px; border-radius: 999px; background: rgba(124,58,237,.1); }
.sg-parent:hover { background: rgba(124,58,237,.18); }
.live-chip { color: #ef4444; font-weight: 700; margin-right: 6px; }
.live-chip::before { content: ''; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #ef4444; margin-right: 5px; animation: livePulse 1.4s ease-in-out infinite; }
@keyframes livePulse { 0%, 100% { opacity: .35; box-shadow: 0 0 0 0 rgba(239,68,68,.5); } 50% { opacity: 1; box-shadow: 0 0 0 4px rgba(239,68,68,0); } }

/* 流式进行中 */
.step.streaming { border-left-color: var(--a); }
.step.streaming .step-badge.assistant { animation: livePulse 1.4s ease-in-out infinite; }
.jump-latest { position: absolute; left: 50%; transform: translateX(-50%); bottom: 14px; z-index: 5; border: none; background: var(--color-primary); color: #fff; padding: 7px 18px; border-radius: 999px; font-size: 12.5px; font-weight: 600; cursor: pointer; box-shadow: 0 4px 14px rgba(124,58,237,.4); }
.jump-latest:hover { filter: brightness(1.06); }

/* 对话视图 */
.chat-row { display: flex; }
.chat-bubble { max-width: 78%; padding: 11px 15px; border-radius: 14px; font-size: 13px; line-height: 1.55; box-shadow: 0 1px 2px rgba(0,0,0,.04); }
.chat-bubble.user { background: rgba(59,130,246,.1); border-bottom-left-radius: 4px; }
.chat-bubble.assistant { background: var(--el-bg-color, #fff); border: 1px solid var(--glass-border); border-bottom-left-radius: 4px; }
.chat-role { font-size: 11px; font-weight: 600; color: var(--color-text-secondary); margin-bottom: 4px; }
.chat-text { white-space: pre-wrap; word-break: break-word; color: var(--color-text); }

/* 状态栏 */
.status-bar { display: flex; align-items: center; justify-content: center; gap: 0; flex-wrap: wrap; padding: 7px 2px 2px; font-size: 11.5px; color: var(--color-text-secondary); border-top: 1px solid var(--glass-border); font-variant-numeric: tabular-nums; }
.status-bar span { padding: 0 11px; background: transparent; border-right: 1px solid var(--glass-border); line-height: 1.5; }
.status-bar span:last-child { border-right: 0; }
/* ── 右侧详情栏 ── */
.tv-detail {
  width: 384px; flex: none; display: flex; flex-direction: column; min-height: 0;
  border-left: 1px solid var(--glass-border); background: var(--glass-bg, var(--el-bg-color, #fff));
}
.td-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--glass-border); }
.td-pos { font-size: 12px; color: var(--color-text-secondary); font-variant-numeric: tabular-nums; }
.td-close { margin-left: auto; width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent; cursor: pointer; color: var(--color-text-secondary); font-size: 13px; line-height: 1; }
.td-close:hover { background: var(--el-fill-color-light, rgba(0,0,0,.05)); color: var(--color-text); }
.td-chips { display: flex; gap: 6px; flex-wrap: wrap; padding: 9px 12px 0; }
.td-chips button { border: 1px solid var(--glass-border); background: transparent; border-radius: 999px; padding: 2px 10px; font-size: 11.5px; cursor: pointer; color: var(--color-text-secondary); }
.td-chips button.on { border-color: var(--color-primary); color: var(--color-primary); background: rgba(124,58,237,.08); }
.td-tabs { display: flex; gap: 2px; padding: 8px 12px 0; border-bottom: 1px solid var(--glass-border); }
.td-tabs button { border: 0; border-bottom: 2px solid transparent; margin-bottom: -1px; background: transparent; padding: 6px 10px; font-size: 12.5px; cursor: pointer; color: var(--color-text-secondary); border-radius: 8px 8px 0 0; transition: color .15s ease, border-color .15s ease, background .15s ease; }
.td-tabs button:hover { color: var(--color-primary); background: var(--el-fill-color-light, rgba(124,58,237,.06)); }
.td-tabs button:hover { color: var(--color-primary); }
.td-tabs button.on { color: var(--color-primary); border-bottom-color: var(--color-primary); font-weight: 600; }
.td-body { flex: 1; overflow-y: auto; min-height: 0; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.td-kv { display: flex; align-items: baseline; gap: 12px; font-size: 12.5px; }
.td-kv > span { flex: none; min-width: 64px; color: var(--color-text-secondary); }
.td-kv > b { font-weight: 600; color: var(--color-text); font-variant-numeric: tabular-nums; word-break: break-all; }
.td-sec { display: flex; flex-direction: column; }
.td-sec-t { font-size: 11px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase; color: var(--color-text-secondary); margin-bottom: 6px; }
@media (max-width: 1180px) {
  .tv-detail { position: absolute; right: 0; top: 0; bottom: 0; width: 360px; z-index: 6; box-shadow: -6px 0 20px rgba(0, 0, 0,.12); }
}

@media (max-width: 767px) {
  .traj-page { padding: 10px 12px 0; }
  .traj-header { align-items: flex-start; gap: 8px; margin-bottom: 8px; padding-bottom: 8px; }
  .th-left { width: 100%; align-items: flex-start; }
  .th-title { max-width: none; white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.35; }
  .th-right { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 6px; }
  .view-switch { height: 40px; }
  .view-switch button { padding: 5px 10px; }
  .th-search { min-width: 0; height: 40px; padding: 0 8px; }
  .th-search input { width: 100%; min-width: 0; }
  .th-right > .el-button { margin: 0; padding: 0 6px; }
  .dim-row { flex-wrap: nowrap; overflow-x: auto; }
  .dim-row > * { flex: none; }
  .dim-row button { min-height: 40px; padding: 0 8px; }
  .dim-right { margin-left: 0; }
  .timeline { margin-bottom: 10px; padding: 10px; }
  .step { min-height: 48px; flex-wrap: wrap; gap: 5px 6px; padding: 6px 8px; }
  .step-badge { padding: 1px 5px; font-size: 10px; }
  .sh-sum { flex: 1 1 calc(100% - 50px); white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.45; }
  .sh-tok, .sh-dur, .sh-time { display: none; }
  .tv-detail { width: 100%; border-left: 0; }
  .td-head { min-height: 48px; }
  .status-bar { gap: 4px 0; padding-top: 6px; }
  .status-bar span { padding: 0 8px; font-size: 10.5px; }
}
.snap-pre { max-height: calc(92vh - 110px); min-height: 40vh; resize: both; overflow: auto; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12.5px; line-height: 1.55; margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--el-fill-color-lighter, rgba(0,0,0,.03)); }
/* 快照查看器头部：标题 + 工具钮（格式化/全屏/复制） */
.snap-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-right: 20px; }
.snap-title { font-size: 16px; font-weight: 700; color: var(--color-text); }
.snap-head-actions { display: flex; align-items: center; gap: 2px; }

/* 每条记录旁的真实模型名（hover 看平台/接口/协议明细） */
.tv-model-chip {
  display: inline-flex; align-items: center; max-width: 180px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; flex: 0 0 auto;
  font-size: 10.5px; line-height: 1.5; padding: 0 7px; border-radius: 999px;
  color: var(--color-primary, #6366f1); background: var(--color-primary-soft, rgba(99,102,241,.1));
  border: 1px solid color-mix(in srgb, var(--color-primary, #6366f1) 20%, transparent);
  cursor: help;
}
.chat-role { display: flex; align-items: center; gap: 6px; }

/* 深色模式 */
[data-theme="dark"] .timeline, [data-theme="dark"] .chat-bubble.assistant, [data-theme="dark"] .th-search, [data-theme="dark"] .sb-pre, [data-theme="dark"] .sb-snap { background: var(--el-fill-color-blank, #181a24); }
[data-theme="dark"] .sb-pre { border-color: var(--el-border-color); }
[data-theme="dark"] .tv-detail { background: var(--el-fill-color-blank, #181a24); }
[data-theme="dark"] .step-badge.tool, [data-theme="dark"] .sh-dur { color: #fbbf24; }
[data-theme="dark"] .sg-name { color: #34d399; }
[data-theme="dark"] .step:hover { background: rgba(255,255,255,.045); }
[data-theme="dark"] .step.sel { background: rgba(255,255,255,.07); }
[data-theme="dark"] .step-badge.tool { background: rgba(245,158,11,.14); }
[data-theme="dark"] .tl-hint { opacity: .8; }
</style>

<!-- 快照弹窗的壳层样式：el-dialog teleport 到 body，scoped 够不到，必须全局 -->
<style>
.snap-dialog .el-dialog__header { padding: 14px 18px 6px; margin-right: 0; }
.snap-dialog .el-dialog__body { padding: 6px 14px 14px; }
</style>
