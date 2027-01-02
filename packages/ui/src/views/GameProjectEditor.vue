<template>
  <section class="gs-editor-workspace" aria-label="游戏工程编辑器">
    <header class="gs-editor-head">
      <div class="gs-editor-title">
        <button type="button" class="gs-editor-back" aria-label="返回工作室" @click="handleClose">
          <el-icon><ArrowLeft /></el-icon>
          <span>返回工作室</span>
        </button>
        <span class="gs-editor-divider" aria-hidden="true" />
        <span class="gs-editor-project">
          <strong>{{ project.title }}</strong>
          <small>{{ runtimeLabel }} · {{ targetLabel }} · {{ project.orientation === 'portrait' ? '9:16' : '16:9' }}</small>
        </span>
        <span class="gs-editor-rev" :class="{ 'is-dirty': anyDirty }">
          rev {{ revision }}<template v-if="anyDirty"> · 未保存</template>
        </span>
      </div>
      <div class="gs-editor-pane-toggles" role="tablist" aria-label="创作模式">
        <button type="button" role="tab" :aria-selected="editorMode === 'play'" :class="{ active: editorMode === 'play' }" @click="setEditorMode('play')">
          <el-icon><VideoPlay /></el-icon>试玩
        </button>
        <button type="button" role="tab" :aria-selected="editorMode === 'build'" :class="{ active: editorMode === 'build' }" @click="setEditorMode('build')">
          <el-icon><EditPen /></el-icon>制作
        </button>
        <button type="button" role="tab" :aria-selected="editorMode === 'assets'" :class="{ active: editorMode === 'assets' }" @click="setEditorMode('assets')">
          <el-icon><FolderOpened /></el-icon>素材
        </button>
        <button type="button" role="tab" data-test="release-trigger" :aria-selected="editorMode === 'release'" :class="{ active: editorMode === 'release' }" @click="setEditorMode('release')">
          <el-icon><Promotion /></el-icon>发布
        </button>
        <button type="button" role="tab" data-test="ai-trigger" :aria-selected="editorMode === 'ai'" :class="{ active: editorMode === 'ai' }" @click="toggleAiMode">
          <el-icon><ChatDotRound /></el-icon>AI
        </button>
      </div>
      <div v-if="editorMode !== 'release'" class="gs-editor-actions">
        <el-button :disabled="!dirty || saving" :loading="saving" type="primary" @click="saveCurrentFile">
          <el-icon><Check /></el-icon>保存
        </el-button>
        <el-button :disabled="anyDirty" :loading="previewLoading" @click="refreshPreview">
          <el-icon><Refresh /></el-icon>重置试玩
        </el-button>
      </div>
    </header>

    <div class="gs-editor-body" :style="bodyGridStyle">
      <aside v-show="treeVisible" class="gs-file-tree" aria-label="工程文件">
        <template v-for="row in treeRows" :key="row.path">
          <!-- 目录行：折叠/展开 -->
          <button
            v-if="row.isDir"
            type="button"
            class="gs-tree-dir"
            :style="{ paddingLeft: 8 + row.depth * 14 + 'px' }"
            @click="toggleDir(row.path)"
          >
            <el-icon :size="12" class="gs-tree-caret" :class="{ 'is-open': row.expanded }"><ArrowRight /></el-icon>
            <span class="gs-tree-name">{{ row.name }}</span>
          </button>
          <!-- 文件行 -->
          <button
            v-else
            type="button"
            class="gs-tree-file"
            :class="{ 'is-active': row.path === activePath }"
            :style="{ paddingLeft: 8 + row.depth * 14 + 'px' }"
            :title="row.path"
            @click="openFile(row.path)"
          ><span class="gs-tree-name">{{ row.name }}</span></button>
        </template>
        <div v-if="!treeRows.length" class="gs-tree-empty">工程还没有文件</div>
      </aside>

      <div
        v-show="treeVisible && (editorVisible || previewVisible || chatOpen)"
        class="gs-resizer"
        role="separator"
        aria-orientation="vertical"
        title="拖动调整宽度"
        @pointerdown="startResize($event, 'tree')"
      />

      <main v-show="editorVisible" class="gs-editor-main">
        <div v-if="openPaths.length" class="gs-file-tabs">
          <button
            v-for="p in openPaths"
            :key="p"
            type="button"
            class="gs-file-tab"
            :class="{ 'is-active': p === activePath }"
            :title="p"
            @click="openFile(p)"
            @click.middle.prevent="closeTab(p)"
          ><span class="gs-tab-name">{{ fileNameOf(p) }}</span><span v-if="isTabDirty(p)" class="gs-tab-dot" /><span class="gs-tab-close" @click.stop="closeTab(p)">×</span></button>
        </div>
        <div v-if="!activePath" class="gs-editor-placeholder">选择左侧文件开始编辑</div>
        <div v-else-if="activeIsBinary" class="gs-editor-placeholder">
          <el-icon :size="22"><Picture /></el-icon>
          <strong>二进制文件不在文本编辑器中打开</strong>
          <span>{{ activePath }}（预览中直接引用）</span>
        </div>
        <template v-else>
          <!-- 与开发模式代码工作台同款加强编辑器：活动行高亮 / Ctrl+S 保存 -->
          <CodeEditorPane
            :value="activeContent"
            :file-name="activePath"
            class="gs-code-editor"
            @update:value="activeContent = $event"
            @save="saveCurrentFile"
          />
        </template>
      </main>

      <main v-show="releaseVisible" class="gs-release-main">
        <GameReleaseCenter
          v-if="releaseVisible"
          :project="project"
          @open-ai="askAi"
          @open-build="setEditorMode('build')"
        />
      </main>

      <div
        v-show="editorVisible && (previewVisible || chatOpen)"
        class="gs-resizer"
        role="separator"
        aria-orientation="vertical"
        title="拖动调整宽度"
        @pointerdown="startResize($event, 'preview')"
      />

      <aside v-show="previewVisible" class="gs-preview-pane">
        <div class="gs-preview-toolbar">
          <span class="gs-preview-view-tabs" role="group" aria-label="试玩视图">
            <button type="button" :class="{ active: stageView === 'game' }" @click="stageView = 'game'">游戏</button>
            <button type="button" :class="{ active: stageView === 'scene' }" @click="stageView = 'scene'">场景预演</button>
          </span>
          <span class="gs-preview-actions">
            <button
              type="button"
              class="gs-live-toggle"
              :class="{ active: liveDanmakuOn }"
              :title="liveDanmakuOn ? '关闭直播互动' : '把直播弹幕投递进游戏'"
              :disabled="!previewUrl || !webPreviewAvailable"
              @click="toggleLiveDanmaku"
            >
              <span class="gs-live-dot" />
              直播互动
              <span v-if="liveDanmakuOn && danmakuSent" class="gs-live-count">{{ danmakuSent }}</span>
            </button>
            <el-button size="small" text :loading="previewLoading" :disabled="!webPreviewAvailable" @click="openPreview">{{ previewUrl ? '重启预览' : '启动预览' }}</el-button>
          </span>
        </div>
        <div v-if="liveDanmakuOn" class="gs-live-drill">
          <span class="gs-live-drill-label">
            <i :class="{ ready: danmakuForward.ready.value }" />
            互动演练
          </span>
          <button type="button" @click="sendLiveDrill('a')">左方评论 + 礼物</button>
          <button type="button" @click="sendLiveDrill('b')">右方评论 + 礼物</button>
          <button type="button" @click="sendLiveDrill('keyword')">触发「{{ previewDemoKeyword }}」</button>
          <small>{{ danmakuForward.ready.value ? '游戏弹幕桥已连接' : '等待游戏弹幕桥连接' }}</small>
        </div>
        <div class="gs-preview-frame-wrap" :class="{ 'is-portrait': project.orientation === 'portrait' }">
          <template v-if="stageView === 'game'">
            <div v-if="!webPreviewAvailable" class="gs-preview-external">
              <strong>{{ runtimeLabel }} 工程</strong>
              <span>源码、版本、构建和发布在当前工作台完成；运行画面由官方引擎或构建产物验证。</span>
            </div>
            <template v-else>
              <iframe
                v-if="previewUrl"
                ref="previewFrameRef"
                :key="previewKey"
                :src="previewUrl"
                class="gs-preview-frame"
                sandbox="allow-scripts allow-same-origin allow-pointer-lock"
                title="游戏预览"
              />
              <GameStagePreview
                v-else
                class="gs-editor-stage-previs"
                :variant="stageVariant"
                :label="project.title"
                :caption="previewLoading ? '正在启动试玩服务' : '准备试玩'"
              />
            </template>
          </template>
          <GameStagePreview
            v-else
            class="gs-editor-stage-previs"
            :variant="stageVariant"
            :label="project.title"
            caption="3D 场景预演引擎 · 空间与镜头预演"
          />
        </div>
        <div class="gs-qa">
          <div class="gs-qa-toolbar gs-qa-summary">
            <strong>质量与证据</strong>
            <span>{{ latestEvidenceLabel }}</span>
            <span class="gs-qa-spacer" />
            <el-button
              v-if="webPreviewAvailable"
              size="small"
              type="primary"
              :loading="autoCheckRunning"
              :disabled="!!qaRunning || !!aggregateRunning || exporting || autoCheckRunning"
              title="自动跑静态校验、无头试玩、封面与规则/可复现检查，硬门通过后直接导出 ZIP"
              @click="runAutoVerifyAndExport"
            >
              一键验收
            </el-button>
            <el-button
              v-else
              size="small"
              type="primary"
              @click="setEditorMode('release')"
            >
              去发布构建
            </el-button>
            <el-button size="small" text @click="qaExpanded = !qaExpanded">
              {{ qaExpanded ? '收起' : '展开' }}
            </el-button>
          </div>
          <div v-show="qaExpanded">
            <div class="gs-qa-toolbar">
              <el-button
                v-if="webPreviewAvailable"
                size="small"
                type="primary"
                :loading="autoCheckRunning"
                :disabled="!!qaRunning || !!aggregateRunning || exporting || autoCheckRunning"
                @click="runAutoVerifyAndExport"
              >
                <el-icon><MagicStick /></el-icon>{{ autoCheckRunning ? '自动验收中…' : '验收并打包' }}
              </el-button>
              <span v-else class="gs-qa-external-hint">
                {{ runtimeLabel }} 工程请在发布中心构建并验证产物；源码检查可在下方单独运行。
              </span>
              <el-button size="small" :loading="exporting" :disabled="!!qaRunning || autoCheckRunning" @click="exportPackage">导出 ZIP</el-button>
              <el-button v-if="!shareUrl" size="small" :loading="sharing" :disabled="!!qaRunning || autoCheckRunning" @click="toggleShare(true)">开启分享</el-button>
              <el-button v-else size="small" type="warning" @click="toggleShare(false)">停止分享</el-button>
              <el-button size="small" text @click="qaAdvancedOpen = !qaAdvancedOpen">
                {{ qaAdvancedOpen ? '收起单项' : '更多单项检查' }}
              </el-button>
            </div>
            <div v-show="qaAdvancedOpen" class="gs-qa-toolbar">
              <el-button size="small" :loading="qaRunning === 'validate'" :disabled="!!qaRunning || autoCheckRunning" @click="runQa('validate')">静态校验</el-button>
              <el-button size="small" :loading="qaRunning === 'groundTruth'" :disabled="!!qaRunning || autoCheckRunning" @click="runQa('groundTruth')">知识规则</el-button>
              <el-button size="small" :loading="aggregateRunning === 'verify'" :disabled="!!qaRunning || !!aggregateRunning || autoCheckRunning" @click="runAggregateCheck('verify')">集体验收</el-button>
              <el-button size="small" :loading="aggregateRunning === 'arena'" :disabled="!!qaRunning || !!aggregateRunning || autoCheckRunning" @click="runAggregateCheck('arena')">Agent 擂台</el-button>
              <el-button size="small" :loading="qaRunning === 'playtest'" :disabled="!!qaRunning || autoCheckRunning" @click="runQa('playtest')">无头试玩</el-button>
              <el-button size="small" :loading="qaRunning === 'simulate'" :disabled="!!qaRunning || autoCheckRunning" @click="runQa('simulate')">仿真</el-button>
              <el-button size="small" :loading="qaRunning === 'cover'" :disabled="!!qaRunning || autoCheckRunning" @click="runQa('cover')">封面</el-button>
              <el-button size="small" :loading="qaRunning === 'trailer'" :disabled="!!qaRunning || autoCheckRunning" @click="runQa('trailer')">预告片</el-button>
              <el-button v-if="qaRunning" size="small" type="danger" :loading="cancelingQa" @click="cancelQa">取消{{ evidenceKindLabel(qaRunning) }}</el-button>
            </div>
            <div v-if="exportInfo" class="gs-share-info">已导出：{{ exportInfo }}</div>
            <!-- 集体验收（ga verify 六道）与 Agent 擂台（人机共用训练环境）结果 -->
            <div v-if="verifyReport" class="gs-aggregate-report" role="group" aria-label="集体验收结果">
              <div class="gs-aggregate-head">
                <strong>六道验收：{{ verifyReport.ok ? '硬门全部通过' : '有硬门未通过' }}</strong>
              </div>
              <div v-for="c in verifyReport.checks" :key="c.id" class="gs-aggregate-row" :class="`is-${c.status}`">
                <span class="gs-evidence-kind">{{ c.label }}</span>
                <span class="gs-evidence-status">{{ c.status === 'passed' ? '通过' : c.status === 'failed' ? '未通过' : '待办' }}</span>
                <span v-if="c.diagnostics[0]" class="gs-evidence-diag">{{ c.diagnostics[0].code }}</span>
              </div>
            </div>
            <div v-if="arenaReport" class="gs-aggregate-report" role="group" aria-label="Agent 擂台结果">
              <div class="gs-aggregate-head">
                <strong>擂台：{{ arenaReport.status === 'passed' ? '规则在奖励知识（mastery ' + arenaReport.mastery.toFixed(2) + '）' : arenaReport.status === 'pending' ? '待补 env.json / nextAction' : '留出集上未胜过基线（mastery ' + arenaReport.mastery.toFixed(2) + '）' }}</strong>
              </div>
              <div v-for="p in arenaReport.policies" :key="p.policy" class="gs-aggregate-row">
                <span class="gs-evidence-kind">{{ p.policy }}</span>
                <span>训练 {{ Math.round(p.trainWinRate * 100) }}%</span>
                <span>留出 {{ Math.round(p.heldoutWinRate * 100) }}%</span>
              </div>
              <div v-if="arenaReport.difficultyWindow.length" class="gs-share-info">有效难度档（胜率20–80%）：{{ arenaReport.difficultyWindow.join('、') }}</div>
              <div v-if="arenaReport.diagnostics[0]" class="gs-evidence-diag">{{ arenaReport.diagnostics[0].message }}</div>
            </div>
            <!-- AI 试玩员：绑定真实游戏窗口按目标自动试玩，结果写回 game_evidence -->
            <GamePilotPanel :project-id="props.project.id" :revision="revision" />
            <div v-if="shareUrl" class="gs-share-info">
              分享地址（仅本机可访问）：
              <code class="gs-share-url">{{ shareUrl }}</code>
              <el-button size="small" text @click="copyShareUrl">复制</el-button>
            </div>
            <div class="gs-evidence-list" role="log">
              <div v-if="!evidenceList.length" class="gs-console-empty">还没有质量证据，点击上方按钮生成</div>
              <div v-for="ev in evidenceList.slice(0, 8)" :key="ev.id" class="gs-evidence-row" :class="`is-${ev.status}`">
                <span class="gs-evidence-kind">{{ evidenceKindLabel(ev.kind) }}</span>
                <span class="gs-evidence-status">{{ ev.status === 'passed' ? '通过' : ev.status === 'failed' ? '未通过' : ev.status }}</span>
                <span class="gs-evidence-rev">rev {{ ev.revision }}</span>
                <span v-if="ev.diagnostics.length" class="gs-evidence-diag">{{ ev.diagnostics.length }} 条诊断</span>
                <span v-if="ev.artifacts.length" class="gs-evidence-artifact">{{ ev.artifacts[0] }}</span>
              </div>
            </div>
          </div>
        </div>
        <div v-show="qaExpanded" class="gs-console">
          <div class="gs-console-head">
            <strong>运行诊断</strong>
            <span>{{ fpsDisplay }}</span>
            <el-button size="small" text @click="consoleLines = []">清空</el-button>
          </div>
          <div class="gs-console-list" role="log" aria-live="polite">
            <div v-if="!consoleLines.length" class="gs-console-empty">等待运行，游戏启动后会显示控制台输出</div>
            <div
              v-for="(line, i) in consoleLines"
              :key="i"
              class="gs-console-line"
              :class="`is-${line.level}`"
            >{{ line.message }}</div>
          </div>
        </div>
      </aside>

      <div
        v-show="chatOpen && (treeVisible || editorVisible || previewVisible)"
        class="gs-resizer"
        role="separator"
        aria-orientation="vertical"
        title="拖动调整宽度"
        @pointerdown="startResize($event, 'chat')"
      />

      <aside v-show="chatOpen" class="gs-ai-pane" aria-label="AI 对话">
        <div class="gs-ai-head">
          <el-icon :size="13" class="gs-ai-icon"><ChatDotRound /></el-icon>
          <span class="gs-ai-title">{{ currentConvTitle }}</span>
          <span class="gs-ai-spacer"></span>
          <button class="gs-ai-btn" title="收起对话" @click="toggleAiMode">
            <el-icon :size="12"><ArrowRight /></el-icon>
          </button>
        </div>
        <div class="gs-ai-msgs"><ChatMessageList /></div>
        <ChatInputArea />
      </aside>
    </div>

    <el-dialog
      v-model="leaveDialogOpen"
      class="gs-leave-dialog"
      title="返回游戏工作室"
      width="440px"
      append-to-body
      :close-on-click-modal="false"
    >
      <p class="gs-leave-copy">
        有 {{ dirtyPaths.length }} 个文件尚未保存。你可以先保存再返回，也可以放弃这次修改。
      </p>
      <div class="gs-leave-files">
        <code v-for="path in dirtyPaths.slice(0, 5)" :key="path">{{ path }}</code>
        <span v-if="dirtyPaths.length > 5">另有 {{ dirtyPaths.length - 5 }} 个文件</span>
      </div>
      <template #footer>
        <el-button @click="leaveDialogOpen = false">继续编辑</el-button>
        <el-button @click="discardAndClose">放弃修改</el-button>
        <el-button type="primary" :loading="saving" @click="saveAndClose">保存并返回</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  ArrowLeft,
  ArrowRight,
  ChatDotRound,
  Check,
  EditPen,
  FolderOpened,
  MagicStick,
  Picture,
  Promotion,
  Refresh,
  VideoPlay,
} from '@element-plus/icons-vue';
import CodeEditorPane from '../components/code/CodeEditorPane.vue';
import ChatMessageList from '../components/chat/ChatMessageList.vue';
import ChatInputArea from '../components/chat/ChatInputArea.vue';
import GameStagePreview from '../components/game/GameStagePreview.vue';
import GamePilotPanel from '../components/game/GamePilotPanel.vue';
import GameReleaseCenter from '../components/game/GameReleaseCenter.vue';
import { api } from '../api/client';
import { activeMode, setLead, setMode } from '../stores/mode';
import { conversationVisibleInMode } from '../utils/task-mode-visibility';
import { useChatStore } from '../stores/chat';
import { useAgentStore } from '../stores/agent';
import { useGameDanmakuForward } from '../composables/useGameDanmakuForward';
import { formatExportInfo, verifyAndExportGame } from '../utils/gameVerifyExport';

// 与 apps/server/src/plugins/game-studio/seed.ts 的 GAME_DESIGNER_AGENT_ID 同源
const GAME_DESIGNER_AGENT_ID = 'a_builtin_game_designer';

export interface GameProjectSummary {
  id: string;
  title: string;
  runtime: string;
  engine?: string;
  targets?: Array<{ id: string; status: string }>;
  orientation: 'landscape' | 'portrait';
  status: string;
  currentRevision: number;
  createdAt: number;
  updatedAt: number;
}

const props = defineProps<{
  project: GameProjectSummary;
  onClose: () => void;
  onProjectUpdated?: (revision: number) => void;
}>();

interface WorkspaceFileInfo { path: string; size: number; updatedAt: number }
interface ConsoleLine { level: string; message: string; at: number }
interface GameEvidenceSummary {
  id: string;
  kind: string;
  status: string;
  revision: number;
  artifacts: string[];
  diagnostics: Array<{ code: string; message: string }>;
  createdAt: number;
}

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp',
  '.mp3', '.ogg', '.wav', '.m4a', '.mp4', '.webm',
  '.glb', '.gltf', '.bin', '.wasm', '.woff', '.woff2', '.ttf', '.otf',
]);

const revision = ref(props.project.currentRevision);
const files = ref<WorkspaceFileInfo[]>([]);
const activePath = ref('');
const activeContent = ref('');
const savedContent = ref('');
const saving = ref(false);
const previewUrl = ref('');
const previewFrameRef = ref<HTMLIFrameElement | null>(null);
const previewKey = ref(0);
const editorMode = ref<'play' | 'build' | 'assets' | 'release' | 'ai'>('build');
const stageView = ref<'game' | 'scene'>('game');
const qaExpanded = ref(false);
const qaAdvancedOpen = ref(false);
// 直播互动：把弹幕源投递进预览 iframe（游戏侧接 window.__yzDanmakuHandler）
const liveDanmakuOn = ref(false);
const danmakuForward = useGameDanmakuForward({ target: previewFrameRef, enabled: liveDanmakuOn });
const danmakuSent = danmakuForward.sent;

function toggleLiveDanmaku(): void {
  if (!previewUrl.value) {
    ElMessage.warning('先启动预览，再开直播互动');
    return;
  }
  liveDanmakuOn.value = !liveDanmakuOn.value;
  if (liveDanmakuOn.value) ElMessage.success('直播互动已开：弹幕会实时投递给游戏');
}

function sendLiveDrill(kind: 'a' | 'b' | 'keyword'): void {
  if (!previewUrl.value || !liveDanmakuOn.value) {
    ElMessage.warning('先启动预览并开启直播互动');
    return;
  }
  const at = Date.now();
  const side = kind === 'a' || kind === 'b' ? kind : null;
  const user = side === 'a' ? '左方演练' : side === 'b' ? '右方演练' : '关键词演练';
  const text = side ? (side === 'a' ? '1' : '2') : previewDemoKeyword.value;
  if (!danmakuForward.pushLocal({ kind: 'comment', user, text, at })) {
    ElMessage.warning('预览窗口尚未连接，稍后再试');
    return;
  }
  if (side) {
    danmakuForward.pushLocal({
      kind: 'gift',
      user,
      text: '',
      giftId: 'super',
      giftName: '超级空投',
      value: 888,
      count: 1,
      at: at + 1,
    });
  }
}
const previewLoading = ref(false);
const consoleLines = ref<ConsoleLine[]>([]);
const fpsDisplay = ref('FPS —');
const qaRunning = ref('');
const cancelingQa = ref(false);
const evidenceList = ref<GameEvidenceSummary[]>([]);
const exporting = ref(false);
const autoCheckRunning = ref(false);
const sharing = ref(false);
const shareUrl = ref('');
const exportInfo = ref('');

const dirty = computed(() => activeContent.value !== savedContent.value);
const activeIsBinary = computed(() => BINARY_EXTS.has(extOf(activePath.value)));

// 对话栏标题与开发工作台同源：取当前 game-studio 会话标题
const chatStore = useChatStore();
const agentStore = useAgentStore();
const currentConvTitle = computed(
  () => chatStore.conversations.find((c) => c.id === chatStore.currentConvId)?.title || '任务',
);
const runtimeLabel = computed(() => {
  const key = props.project.engine || props.project.runtime;
  if (key === 'three' || key === 'three3d') return '3D 场景';
  if (key === 'canvas' || key === 'canvas2d') return 'Canvas 2D';
  if (key === 'cocos') return 'Cocos Creator';
  if (key === 'godot') return 'Godot';
  if (key === 'unity') return 'Unity';
  if (key === 'unreal') return 'Unreal';
  return props.project.runtime;
});
const webPreviewAvailable = computed(() => {
  const key = props.project.engine || props.project.runtime;
  return ['canvas', 'canvas2d', 'three', 'three3d'].includes(key);
});
const targetLabel = computed(() => {
  const labels: Record<string, string> = {
    web: 'Web',
    'wechat-minigame': '微信小游戏',
    'alipay-minigame': '支付宝小游戏',
    'steam-windows': 'Steam Windows',
    'steam-linux': 'Steam Linux',
    'steam-macos': 'Steam macOS',
  };
  const ids = (props.project.targets || []).map((target) => target.id);
  return ids.length ? ids.map((id) => labels[id] || id).join(' / ') : 'Web';
});
const previewDemoKeyword = computed(() => {
  const title = props.project.title;
  if (title.includes('赤壁')) return '东风';
  if (title.includes('观星')) return '点灯';
  if (title.includes('甜咸')) return '甜';
  if (title.includes('百家姓')) return '王';
  if (title.includes('MBTI')) return 'INFP';
  return '1';
});
type StageVariant = 'chibi' | 'neon' | 'stars' | 'studio';
const stageVariant = computed<StageVariant>(() => {
  const text = `${props.project.title} ${props.project.runtime}`.toLowerCase();
  if (/霓虹|赛博|neon|racing|漂移|太空|space/.test(text)) return 'neon';
  if (/观星|mbti|人格|姓氏|甜咸|星空|stars/.test(text)) return 'stars';
  if (/赤壁|三国|chibi|three3d|3d/.test(text)) return 'chibi';
  return 'studio';
});
const latestEvidenceLabel = computed(() => {
  const latest = evidenceList.value[0];
  if (!latest) return '尚未生成证据';
  return `${evidenceKindLabel(latest.kind)} · ${latest.status === 'passed' ? '通过' : latest.status === 'failed' ? '未通过' : latest.status}`;
});

// ===== 文件树：折叠目录树（evidence/ 产物不进源码树） =====
const EVIDENCE_PREFIX = 'evidence/';
interface TreeRow { path: string; name: string; depth: number; isDir: boolean; expanded: boolean }

const expandedDirs = ref<Set<string>>(new Set());

const sourceFiles = computed(() => files.value.filter((f) => !f.path.startsWith(EVIDENCE_PREFIX)));

const treeRows = computed<TreeRow[]>(() => {
  // 由扁平文件列表构建折叠树：目录行 + 展开后可见的子孙行，目录优先、字母序
  const dirs = new Set<string>();
  for (const f of sourceFiles.value) {
    const segs = f.path.split('/');
    for (let i = 1; i < segs.length; i++) dirs.add(segs.slice(0, i).join('/'));
  }
  const rows: TreeRow[] = [];
  const emitDir = (path: string, depth: number): void => {
    const expanded = expandedDirs.value.has(path);
    rows.push({ path, name: path.split('/').pop() || path, depth, isDir: true, expanded });
    if (!expanded) return;
    const children = [
      ...[...dirs].filter((d) => d.startsWith(path + '/') && !d.slice(path.length + 1).includes('/'))
        .map((d) => ({ p: d, dir: true })),
      ...sourceFiles.value.filter((f) => {
        const rel = f.path.slice(path.length + 1);
        return f.path.startsWith(path + '/') && rel && !rel.includes('/');
      }).map((f) => ({ p: f.path, dir: false })),
    ].sort((a, b) => (a.dir !== b.dir) ? (a.dir ? -1 : 1) : a.p.localeCompare(b.p));
    for (const child of children) {
      if (child.dir) emitDir(child.p, depth + 1);
      else rows.push({ path: child.p, name: child.p.split('/').pop() || child.p, depth: depth + 1, isDir: false, expanded: false });
    }
  };
  const rootDirs = [...dirs].filter((d) => !d.includes('/')).sort();
  for (const d of rootDirs) emitDir(d, 0);
  const rootFiles = sourceFiles.value.filter((f) => !f.path.includes('/')).sort((a, b) => a.path.localeCompare(b.path));
  for (const f of rootFiles) rows.push({ path: f.path, name: f.path, depth: 0, isDir: false, expanded: false });
  return rows;
});

function toggleDir(path: string): void {
  const next = new Set(expandedDirs.value);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  expandedDirs.value = next;
}

// 默认展开全部目录：首屏即见完整结构
watch(sourceFiles, (list) => {
  const dirs = new Set<string>();
  for (const f of list) {
    const segs = f.path.split('/');
    for (let i = 1; i < segs.length; i++) dirs.add(segs.slice(0, i).join('/'));
  }
  expandedDirs.value = dirs;
}, { immediate: true });

// ===== 四栏布局：每栏可独立折叠；网格列按可见栏拼装（隐藏元素 display:none 不占列） =====
const treeWidth = ref(200);
const previewWidth = ref(440);
const chatWidth = ref(380);
const treeVisible = ref(true);
const editorVisible = ref(true);
const previewVisible = ref(true);
const releaseVisible = ref(false);
const chatOpen = ref(false);
const leaveDialogOpen = ref(false);
const compactLayout = ref(false);
let compactMedia: MediaQueryList | null = null;
const bodyGridStyle = computed(() => {
  if (releaseVisible.value) return { gridTemplateColumns: 'minmax(0, 1fr)' };
  const cols: string[] = [];
  const add = (width: string): void => { if (cols.length) cols.push('5px'); cols.push(width); };
  if (treeVisible.value) add(`${treeWidth.value}px`);
  if (editorVisible.value) add('minmax(0, 1fr)');
  if (previewVisible.value) add(editorVisible.value ? `${previewWidth.value}px` : 'minmax(0, 1fr)');
  if (chatOpen.value) add(`${chatWidth.value}px`);
  return { gridTemplateColumns: cols.join(' ') || 'minmax(0, 1fr)' };
});

function applyEditorSurface(mode: 'play' | 'build' | 'assets' | 'release' | 'ai'): void {
  chatOpen.value = mode === 'ai';
  releaseVisible.value = mode === 'release';
  if (mode === 'release') {
    treeVisible.value = false;
    editorVisible.value = false;
    previewVisible.value = false;
    chatOpen.value = false;
    return;
  }
  if (compactLayout.value) {
    treeVisible.value = mode === 'assets';
    editorVisible.value = mode === 'build';
    previewVisible.value = mode === 'play';
    return;
  }
  treeVisible.value = mode !== 'play';
  editorVisible.value = mode === 'build';
  previewVisible.value = mode === 'play' || mode === 'build' || mode === 'assets';
}

function syncCompactLayout(matches: boolean): void {
  if (compactLayout.value === matches) return;
  compactLayout.value = matches;
  applyEditorSurface(editorMode.value);
}

function setEditorMode(mode: 'play' | 'build' | 'assets' | 'release' | 'ai'): void {
  if (mode === 'ai') {
    askAi();
    return;
  }
  editorMode.value = mode;
  applyEditorSurface(mode);
  if (mode === 'play') {
    previewWidth.value = Math.max(previewWidth.value, 520);
  } else if (mode === 'build') {
    previewWidth.value = 420;
  } else if (mode === 'release') {
    // 发布中心独占主区域，让目标、构建与操作记录保持同一阅读顺序。
  } else {
    previewWidth.value = Math.max(previewWidth.value, 520);
  }
}

function toggleAiMode(): void {
  if (chatOpen.value) {
    setEditorMode('build');
    return;
  }
  setEditorMode('ai');
}

// ===== 多文件标签页：每份文件独立保存脏状态，切换不丢修改 =====
const openPaths = ref<string[]>([]);
const tabStates = ref<Record<string, { content: string; saved: string }>>({});
const anyDirty = computed(() => dirty.value
  || Object.values(tabStates.value).some((s) => s.content !== s.saved));
const dirtyPaths = computed(() => {
  const paths = new Set<string>();
  if (dirty.value && activePath.value) paths.add(activePath.value);
  for (const [path, state] of Object.entries(tabStates.value)) {
    if (state.content !== state.saved) paths.add(path);
  }
  return [...paths];
});

function fileNameOf(path: string): string {
  return path.split('/').pop() || path;
}
function isTabDirty(path: string): boolean {
  if (path === activePath.value) return dirty.value;
  const s = tabStates.value[path];
  return !!s && s.content !== s.saved;
}
function stashCurrent(): void {
  if (activePath.value) {
    tabStates.value[activePath.value] = { content: activeContent.value, saved: savedContent.value };
  }
}
function closeTab(path: string): void {
  const wasActive = path === activePath.value;
  if (wasActive) stashCurrent();
  delete tabStates.value[path];
  openPaths.value = openPaths.value.filter((p) => p !== path);
  if (!wasActive) return;
  const next = openPaths.value[openPaths.value.length - 1];
  if (next) {
    activePath.value = next;
    activeContent.value = tabStates.value[next].content;
    savedContent.value = tabStates.value[next].saved;
  } else {
    activePath.value = '';
    activeContent.value = '';
    savedContent.value = '';
  }
}
let resizing: 'tree' | 'preview' | 'chat' | null = null;
let resizeStartX = 0;
let resizeStartW = 0;

function startResize(event: PointerEvent, which: 'tree' | 'preview' | 'chat'): void {
  resizing = which;
  resizeStartX = event.clientX;
  resizeStartW = which === 'tree' ? treeWidth.value : which === 'preview' ? previewWidth.value : chatWidth.value;
  (event.currentTarget as HTMLElement).classList.add('is-dragging');
  window.addEventListener('pointermove', onResizeMove);
  window.addEventListener('pointerup', onResizeEnd);
  document.body.classList.add('gs-resizing');
}

function onResizeMove(event: PointerEvent): void {
  if (!resizing) return;
  const delta = event.clientX - resizeStartX;
  if (resizing === 'tree') {
    treeWidth.value = Math.min(440, Math.max(150, resizeStartW + delta));
  } else if (resizing === 'preview') {
    previewWidth.value = Math.min(720, Math.max(300, resizeStartW - delta));
  } else if (resizing === 'chat') {
    chatWidth.value = Math.min(560, Math.max(300, resizeStartW - delta));
  }
}

function onResizeEnd(): void {
  document.querySelectorAll('.gs-resizer.is-dragging').forEach((el) => el.classList.remove('is-dragging'));
  resizing = null;
  window.removeEventListener('pointermove', onResizeMove);
  window.removeEventListener('pointerup', onResizeEnd);
  document.body.classList.remove('gs-resizing');
}

// ===== AI 入口：浮层内嵌对话（不再关浮层切走），保留 dirty 拦截与场景主导标记 =====
function askAi(): void {
  if (anyDirty.value) {
    ElMessage.warning('有未保存修改，先保存再让 AI 接手');
    return;
  }
  // 会话按 mode 隔离：确保对话面板读到的是 game-studio 场景（游戏制作人）
  // game-studio 是运行时插件模式，静态类型不含它 → 用字符串比较
  if (String(activeMode.value) !== 'game-studio') setMode('game-studio');
  setLead('game-studio', 'ai');
  // 从别的模式进入时 currentConvId 可能仍指旧场景会话：退回草稿态，
  // 发送时按当前 mode 新建会话 → 自动挂 game-studio 的游戏制作人智能体
  const picked = chatStore.conversations.find((c) => c.id === chatStore.currentConvId);
  if (picked && !conversationVisibleInMode(picked, 'game-studio')) chatStore.currentConvId = '';
  // 草稿态的发送目标跟随所选智能体：预置游戏制作人（不持久化，避免污染其他模式）
  if (agentStore.agents.some((a) => a.id === GAME_DESIGNER_AGENT_ID)) {
    agentStore.selectedId = GAME_DESIGNER_AGENT_ID;
  }
  editorMode.value = 'ai';
  applyEditorSurface('ai');
}

function extOf(path: string): string {
  const idx = path.lastIndexOf('.');
  return idx >= 0 ? path.slice(idx).toLowerCase() : '';
}

function apiError(result: unknown): string {
  const row = result as { error?: { message?: string }; data?: { error?: { message?: string }; message?: string } };
  return String(row?.data?.error?.message || row?.data?.message || row?.error?.message || '');
}

async function loadFiles(): Promise<void> {
  const result = await api.get<{ project: { currentRevision: number; entry?: string }; files: WorkspaceFileInfo[]; recentEvidence: GameEvidenceSummary[] }>(
    `/plugin/game-studio/projects/${props.project.id}`,
  );
  if ('data' in result && result.data) {
    files.value = result.data.files || [];
    revision.value = result.data.project?.currentRevision ?? revision.value;
    evidenceList.value = result.data.recentEvidence || [];
    // 首屏自动打开入口文件（默认 index.html），避免中栏大空白占位
    if (!activePath.value) {
      const entry = result.data.project?.entry || 'index.html';
      if (files.value.some((f) => f.path === entry)) await openFile(entry);
    }
  } else {
    ElMessage.error(apiError(result) || '读取工程文件失败');
  }
}

// ===== 外部改动同步：AI 在对话里写盘（或别处 restore）后服务端 revision 前进 =====
// 只刷新文件树与「没有本地未保存改动」的已打开文件：
//   - 有脏改动的 tab 保持用户内容（不吞掉草稿），tab 上的脏点会提醒与磁盘不一致；
//   - 当前文件若干净 → 直接同步为新内容（含 AI 改完立刻看到效果）。
let syncing = false;
async function reloadProject(): Promise<void> {
  if (syncing) return;
  syncing = true;
  try {
    const result = await api.get<{ project: { currentRevision: number; entry?: string }; files: WorkspaceFileInfo[]; recentEvidence: GameEvidenceSummary[] }>(
      `/plugin/game-studio/projects/${props.project.id}`,
    );
    if (!('data' in result) || !result.data) return;
    files.value = result.data.files || [];
    revision.value = result.data.project?.currentRevision ?? revision.value;
    evidenceList.value = result.data.recentEvidence || [];

    const exists = new Set(files.value.map((f) => f.path));
    // 已删除的文件：从 tab 里剔除
    openPaths.value = openPaths.value.filter((p) => exists.has(p));
    for (const p of Object.keys(tabStates.value)) if (!exists.has(p)) delete tabStates.value[p];

    for (const path of [...openPaths.value]) {
      if (BINARY_EXTS.has(extOf(path))) continue;
      const state = tabStates.value[path];
      const hasLocalEdit = state ? state.content !== state.saved : path === activePath.value && dirty.value;
      if (hasLocalEdit) continue; // 本地有未保存改动：不覆盖
      const r = await api.get<{ path: string; content: string }>(
        `/plugin/game-studio/projects/${props.project.id}/files/${path}`,
      );
      if (!('data' in r) || !r.data) continue;
      tabStates.value[path] = { content: r.data.content, saved: r.data.content };
      if (path === activePath.value && !dirty.value) {
        activeContent.value = r.data.content;
        savedContent.value = r.data.content;
      }
    }
    if (!activePath.value) {
      const entry = result.data.project?.entry || 'index.html';
      if (exists.has(entry)) await openFile(entry);
    }
    props.onProjectUpdated?.(revision.value);
  } finally {
    syncing = false;
  }
}

async function openFile(path: string, opts: { force?: boolean } = {}): Promise<void> {
  // force：外部（AI 写盘）已更新该文件 → 必须重读，不能走 tab 缓存
  if (path === activePath.value) {
    if (!opts.force) return;
    delete tabStates.value[path];
  } else {
    stashCurrent();
    if (!openPaths.value.includes(path)) openPaths.value.push(path);
    activePath.value = path;
    if (opts.force) delete tabStates.value[path];
  }
  if (compactLayout.value && editorMode.value !== 'play') {
    editorMode.value = 'build';
    applyEditorSurface('build');
  }
  if (BINARY_EXTS.has(extOf(path))) return; // 二进制：不进编辑器
  const cached = tabStates.value[path];
  if (cached) {
    activeContent.value = cached.content;
    savedContent.value = cached.saved;
    return;
  }
  const result = await api.get<{ path: string; content: string }>(
    `/plugin/game-studio/projects/${props.project.id}/files/${path}`,
  );
  if ('data' in result && result.data) {
    activeContent.value = result.data.content;
    savedContent.value = result.data.content;
    tabStates.value[path] = { content: result.data.content, saved: result.data.content };
  } else {
    ElMessage.error(apiError(result) || '读取文件失败');
    activePath.value = '';
  }
}

async function saveCurrentFile(): Promise<void> {
  if (!activePath.value || !dirty.value) return;
  saving.value = true;
  try {
    const result = await api.put<{ created: boolean; revision: { revision: number } }>(
      `/plugin/game-studio/projects/${props.project.id}/files`,
      {
        expectedRevision: revision.value,
        summary: `编辑 ${activePath.value}`,
        requestId: `edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        files: [{ path: activePath.value, content: activeContent.value }],
      },
    );
    if ('data' in result && result.data?.revision) {
      savedContent.value = activeContent.value;
      revision.value = result.data.revision.revision;
      props.onProjectUpdated?.(revision.value);
      ElMessage.success(`已保存 · rev ${revision.value}`);
      if (previewUrl.value) refreshPreview(); // 热刷新：保存成功才触发
    } else {
      ElMessage.error(apiError(result) || '保存失败');
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function openPreview(): Promise<void> {
  if (!webPreviewAvailable.value) return;
  previewLoading.value = true;
  try {
    const result = await api.post<{ url: string }>(
      '/plugin/game-studio/preview/start',
      { projectId: props.project.id },
    );
    if ('data' in result && result.data?.url) {
      previewUrl.value = result.data.url;
      previewKey.value += 1;
      consoleLines.value = [];
    } else {
      ElMessage.error(apiError(result) || '启动预览失败');
    }
  } finally {
    previewLoading.value = false;
  }
}

const QA_ENDPOINT: Record<string, string> = {
  validate: 'validate',
  groundTruth: 'ground-truth',
  playtest: 'playtest',
  simulate: 'simulate',
  cover: 'cover',
  trailer: 'trailer',
};

function evidenceKindLabel(kind: string): string {
  const map: Record<string, string> = {
    validate: '静态校验', groundTruth: '知识规则', simulate: '仿真', playtest: '无头试玩',
    visual: '视觉', performance: '性能', cover: '封面', trailer: '预告片',
  };
  return map[kind] || kind;
}

async function exportPackage(): Promise<void> {
  if (anyDirty.value) {
    ElMessage.warning('有未保存修改，先保存再导出');
    return;
  }
  await performExport('独立游戏包已导出');
}

async function performExport(successMessage: string): Promise<boolean> {
  exporting.value = true;
  try {
    const result = await api.post<{ sha256: string; zipPath: string }>(
      `/plugin/game-studio/projects/${props.project.id}/export`, {},
    );
    if ('data' in result && result.data?.sha256) {
      exportInfo.value = `rev ${revision.value} · sha256 ${result.data.sha256.slice(0, 12)}…（${result.data.zipPath}）`;
      ElMessage.success(successMessage);
      return true;
    } else {
      ElMessage.error(apiError(result) || '导出失败');
      return false;
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '导出失败');
    return false;
  } finally {
    exporting.value = false;
  }
}

/**
 * 一键验收并打包：先跑聚合验收（六道检查），仅当硬门全部通过后才导出独立游戏包。
 * 任一硬门未通过时保留报告并停止导出，不把失败或待办项包装成“已验收”。
 */
async function runAutoVerifyAndExport(): Promise<void> {
  if (autoCheckRunning.value || qaRunning.value || aggregateRunning.value || exporting.value) return;
  if (anyDirty.value) {
    ElMessage.warning('有未保存修改，先保存再验收和打包');
    return;
  }
  autoCheckRunning.value = true;
  qaExpanded.value = true;
  try {
    const outcome = await verifyAndExportGame(props.project.id);
    const report = 'report' in outcome ? outcome.report : null;
    if (report) {
      verifyReport.value = {
        ok: report.ok,
        checks: report.checks.map((check) => ({
          id: check.id,
          label: check.label,
          status: check.status,
          diagnostics: check.diagnostics || [],
        })),
      };
    }
    await reloadProject().catch(() => {});
    if (!outcome.ok) {
      if (outcome.stage === 'verify' && report) {
        ElMessage.warning('验收未通过：有硬门未通过，已停止导出，请先处理下方问题');
      } else {
        ElMessage.error(outcome.error || (outcome.stage === 'verify' ? '一键验收执行失败' : '导出失败'));
      }
      return;
    }
    exportInfo.value = formatExportInfo(outcome.exported, revision.value);
    ElMessage.success('验收通过，独立游戏包已导出');
  } finally {
    autoCheckRunning.value = false;
  }
}

async function toggleShare(enable: boolean): Promise<void> {
  sharing.value = true;
  try {
    if (enable) {
      const result = await api.post<{ url: string; token: string }>(
        `/plugin/game-studio/projects/${props.project.id}/share`, {},
      );
      if ('data' in result && result.data?.url) {
        shareUrl.value = result.data.url;
        ElMessage.success('分享已开启（仅本机可访问，令牌门禁）');
      } else {
        ElMessage.error(apiError(result) || '开启分享失败');
      }
    } else {
      await api.post(`/plugin/game-studio/projects/${props.project.id}/share/stop`, {});
      shareUrl.value = '';
      ElMessage.success('分享已停止');
    }
  } finally {
    sharing.value = false;
  }
}

function copyShareUrl(): void {
  void navigator.clipboard?.writeText(shareUrl.value)
    .then(() => ElMessage.success('已复制分享地址'))
    .catch(() => ElMessage.info(shareUrl.value));
}

async function runQa(kind: string): Promise<void> {
  if (qaRunning.value || autoCheckRunning.value) return;
  if (anyDirty.value) {
    ElMessage.warning('有未保存修改，先保存再生成质量证据');
    return;
  }
  qaRunning.value = kind;
  try {
    const endpoint = QA_ENDPOINT[kind];
    const result = await api.post<GameEvidenceSummary>(`/plugin/game-studio/projects/${props.project.id}/${endpoint}`, {});
    if ('data' in result && result.data) {
      evidenceList.value = [result.data, ...evidenceList.value];
      if (result.data.status === 'passed') ElMessage.success(`${evidenceKindLabel(kind)}通过`);
      else {
        // 失败时 toast 带上首个诊断的 code + 原因；完整诊断列表在下方证据面板可查
        const first = result.data.diagnostics?.[0];
        ElMessage.warning(`${evidenceKindLabel(kind)}未通过${first ? ` [${first.code}] ${first.message.slice(0, 120)}` : ''}`);
      }
    } else {
      ElMessage.error(apiError(result) || `${evidenceKindLabel(kind)}执行失败`);
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '质量检查执行失败');
  } finally {
    qaRunning.value = '';
  }
}

// 集体验收（POST /verify）与 Agent 擂台（POST /arena）：返回结构不是 GameEvidence，独立展示。
interface AggregateDiagnostic { code: string; message: string }
interface VerifyCheckView { id: string; label: string; status: string; diagnostics: AggregateDiagnostic[] }
interface VerifyReportView { ok: boolean; checks: VerifyCheckView[] }
interface ArenaPolicyView { policy: string; trainWinRate: number; heldoutWinRate: number }
interface ArenaReportView {
  status: string;
  mastery: number;
  masteryConfirmed: boolean;
  difficultyWindow: string[];
  policies: ArenaPolicyView[];
  diagnostics: AggregateDiagnostic[];
}

const aggregateRunning = ref('');
const verifyReport = ref<VerifyReportView | null>(null);
const arenaReport = ref<ArenaReportView | null>(null);

async function runAggregateCheck(kind: 'verify' | 'arena'): Promise<void> {
  if (aggregateRunning.value || qaRunning.value || autoCheckRunning.value) return;
  if (anyDirty.value) {
    ElMessage.warning('有未保存修改，先保存再跑验收');
    return;
  }
  aggregateRunning.value = kind;
  try {
    if (kind === 'verify') {
      const result = await api.post<VerifyReportView>(
        `/plugin/game-studio/projects/${props.project.id}/verify`, {},
      );
      if ('data' in result && result.data?.checks) {
        verifyReport.value = result.data;
        if (result.data.ok) ElMessage.success('集体验收：已实装硬门全部通过');
        else ElMessage.warning('集体验收：有硬门未通过，明细见下方六道表');
      } else {
        ElMessage.error(apiError(result) || '集体验收执行失败');
      }
    } else {
      const result = await api.post<ArenaReportView>(
        `/plugin/game-studio/projects/${props.project.id}/arena`, {},
      );
      if ('data' in result && result.data?.status) {
        arenaReport.value = result.data;
        if (result.data.status === 'passed') ElMessage.success('擂台：informed 在留出集显著胜过基线');
        else if (result.data.status === 'pending') ElMessage.info(`擂台暂缓：${result.data.diagnostics[0]?.message || '需补 design/env.json 或 nextAction 钩子'}`);
        else ElMessage.warning('擂台：留出集未胜过基线，规则可能没有奖励知识');
      } else {
        ElMessage.error(apiError(result) || '擂台执行失败');
      }
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '验收执行失败');
  } finally {
    aggregateRunning.value = '';
  }
}

// 取消当前运行中的 QA 任务；在飞的 runQa 请求会拿到 cancelled 证据并复位状态。
async function cancelQa(): Promise<void> {
  if (!qaRunning.value) return;
  cancelingQa.value = true;
  try {
    const result = await api.post<{ cancelled: boolean }>(
      `/plugin/game-studio/projects/${props.project.id}/qa/cancel`, {},
    );
    if ('data' in result && result.data?.cancelled) {
      ElMessage.info(`${evidenceKindLabel(qaRunning.value)}已取消`);
    } else {
      ElMessage.info('该任务已结束，无需取消');
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '取消失败');
  } finally {
    cancelingQa.value = false;
  }
}

function refreshPreview(): void {
  if (!previewUrl.value) return;
  previewKey.value += 1; // 重设 key 强制 iframe 重载（no-store + rev 参数双保险）
}

function onMessage(event: MessageEvent): void {
  const data = event.data as { source?: string; level?: string; message?: string; at?: number };
  if (!data || data.source !== 'yz-game-console') return;
  if (data.level === 'fps') {
    fpsDisplay.value = `FPS ${data.message}`;
    return;
  }
  consoleLines.value.push({ level: data.level || 'log', message: data.message || '', at: data.at || Date.now() });
  if (consoleLines.value.length > 300) consoleLines.value.splice(0, consoleLines.value.length - 300);
}

async function handleClose(): Promise<void> {
  if (!anyDirty.value) {
    props.onClose();
    return;
  }
  leaveDialogOpen.value = true;
}

function discardAndClose(): void {
  leaveDialogOpen.value = false;
  props.onClose();
}

async function saveDirtyFiles(): Promise<boolean> {
  const paths = dirtyPaths.value;
  if (!paths.length) return true;
  saving.value = true;
  try {
    const payloadFiles = paths.map((path) => ({
      path,
      content: path === activePath.value
        ? activeContent.value
        : tabStates.value[path]?.content ?? '',
    }));
    const result = await api.put<{ created: boolean; revision: { revision: number } }>(
      `/plugin/game-studio/projects/${props.project.id}/files`,
      {
        expectedRevision: revision.value,
        summary: `返回工作室前保存 ${payloadFiles.length} 个文件`,
        requestId: `leave-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        files: payloadFiles,
      },
    );
    if (!('data' in result) || !result.data?.revision) {
      ElMessage.error(apiError(result) || '保存失败，尚未返回工作室');
      return false;
    }
    for (const file of payloadFiles) {
      if (file.path === activePath.value) {
        savedContent.value = file.content;
      }
      tabStates.value[file.path] = { content: file.content, saved: file.content };
    }
    revision.value = result.data.revision.revision;
    props.onProjectUpdated?.(revision.value);
    if (previewUrl.value) refreshPreview();
    ElMessage.success(`已保存 ${payloadFiles.length} 个文件 · rev ${revision.value}`);
    return true;
  } catch (error) {
    ElMessage.error((error as Error)?.message || '保存失败，尚未返回工作室');
    return false;
  } finally {
    saving.value = false;
  }
}

async function saveAndClose(): Promise<void> {
  if (await saveDirtyFiles()) {
    leaveDialogOpen.value = false;
    props.onClose();
  }
}

onMounted(async () => {
  window.addEventListener('message', onMessage);
  if (typeof window.matchMedia === 'function') {
    compactMedia = window.matchMedia('(max-width: 720px)');
    syncCompactLayout(compactMedia.matches);
    compactMedia.addEventListener('change', onCompactMediaChange);
  }
  await loadFiles();
  // 试玩优先：真实运行环境进入编辑器即启动本机预览；失败时保留 3D 舞台兜底。
  if (!/jsdom/i.test(navigator.userAgent) && webPreviewAvailable.value) void openPreview();
  // AI 在对话里写盘后编辑器要跟着变：轮询工程 revision（低频，仅浮层打开期间）
  pollTimer = window.setInterval(() => { void pollRevision(); }, 3000);
});

/** 轮询：服务端 revision 与本地不一致 → 全量同步；一致则不动（无请求浪费可接受，3s 一次） */
let pollTimer = 0;
let pollInflight = false;
async function pollRevision(): Promise<void> {
  if (pollInflight || syncing) return;
  pollInflight = true;
  try {
    const r = await api.get<{ project: { currentRevision: number } }>(
      `/plugin/game-studio/projects/${props.project.id}`,
    );
    if (!('data' in r) || !r.data?.project) return;
    const remote = Number(r.data.project.currentRevision || 0);
    if (remote !== revision.value) await reloadProject();
  } catch { /* 单次失败忽略：下一轮自然重试 */ } finally {
    pollInflight = false;
  }
}

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage);
  if (compactMedia) compactMedia.removeEventListener('change', onCompactMediaChange);
  compactMedia = null;
  if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
  // 拖拽进行中卸载：清掉窗口级监听，避免泄漏
  onResizeEnd();
});

function onCompactMediaChange(event: MediaQueryListEvent): void {
  syncCompactLayout(event.matches);
}
</script>

<style scoped>
.gs-editor-workspace {
  --gs-editor-bg: var(--el-bg-color-overlay, var(--glass-bg, var(--color-bg)));
  --gs-editor-panel: var(--glass-bg-panel-sm, var(--glass-bg, var(--color-surface)));
  --gs-editor-line: var(--color-border);
  --gs-editor-text: var(--color-text);
  --gs-editor-text-2: var(--color-text-secondary);
  --gs-editor-accent: var(--color-primary);
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--gs-editor-line);
  border-radius: 8px;
  color: var(--gs-editor-text);
  background:
    radial-gradient(circle at 88% 8%, color-mix(in srgb, var(--el-color-warning) 7%, transparent), transparent 22%),
    var(--gs-editor-bg);
  font-family: 'IBM Plex Sans', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}

.gs-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-height: 60px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--gs-editor-line);
  background: color-mix(in srgb, var(--gs-editor-panel) 92%, transparent);
}
.gs-editor-title { display: flex; align-items: center; gap: 10px; min-width: 0; }
.gs-editor-back {
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  flex: none;
  border: 1px solid var(--gs-editor-line);
  border-radius: 6px;
  color: var(--gs-editor-text);
  background: transparent;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.gs-editor-back:hover {
  border-color: var(--gs-editor-accent);
  background: color-mix(in srgb, var(--gs-editor-accent) 7%, transparent);
}
.gs-editor-divider {
  width: 1px;
  height: 28px;
  flex: none;
  background: var(--gs-editor-line);
}
.gs-editor-project {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.gs-editor-project strong {
  overflow: hidden;
  color: var(--gs-editor-text);
  font-size: 14px;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-editor-project small { color: var(--gs-editor-text-2); font-size: 10px; }
.gs-editor-rev {
  padding: 3px 7px;
  border: 1px solid var(--gs-editor-line);
  border-radius: 999px;
  color: var(--gs-editor-text-2);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 10px;
  white-space: nowrap;
}
.gs-editor-rev.is-dirty {
  color: var(--el-color-warning);
  border-color: color-mix(in srgb, var(--el-color-warning) 45%, var(--gs-editor-line));
  background: color-mix(in srgb, var(--el-color-warning) 8%, transparent);
}
.gs-editor-actions { display: flex; gap: 8px; flex: none; }
.gs-editor-pane-toggles {
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--gs-editor-line);
  border-radius: 8px;
  flex: none;
  background: color-mix(in srgb, var(--gs-editor-panel) 78%, transparent);
}
.gs-editor-pane-toggles button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 30px;
  border: 0;
  background: transparent;
  color: var(--gs-editor-text-2);
  font: inherit;
  font-size: 12px;
  padding: 3px 11px;
  border-radius: 6px;
  cursor: pointer;
}
.gs-editor-pane-toggles button:hover {
  color: var(--gs-editor-text);
  background: color-mix(in srgb, var(--gs-editor-accent) 7%, transparent);
}
.gs-editor-pane-toggles button.active {
  background: color-mix(in srgb, var(--gs-editor-accent) 12%, transparent);
  color: var(--gs-editor-accent);
  box-shadow: inset 0 -2px 0 currentColor;
}
.gs-file-tabs {
  display: flex;
  align-items: stretch;
  height: 32px;
  flex: none;
  overflow-x: auto;
  overflow-y: hidden;
  border-bottom: 1px solid var(--gs-editor-line);
  background: var(--gs-editor-panel);
  scrollbar-width: none;
}
.gs-file-tabs::-webkit-scrollbar { display: none; }
.gs-file-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 180px;
  padding: 0 10px;
  flex: none;
  border: 0;
  border-right: 1px solid var(--gs-editor-line);
  background: transparent;
  color: var(--gs-editor-text-2);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.gs-file-tab:hover { color: var(--gs-editor-text); background: rgba(108, 224, 202, 0.06); }
.gs-file-tab.is-active {
  background: rgba(108, 224, 202, 0.1);
  color: var(--gs-editor-accent);
}
.gs-tab-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gs-tab-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--el-color-primary); flex: none; }
.gs-tab-close {
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 3px;
  color: var(--el-text-color-placeholder);
  font-size: 13px;
  line-height: 1;
  flex: none;
}
.gs-tab-close:hover { background: var(--el-fill-color); color: var(--el-text-color-primary); }
.gs-editor-body {
  flex: 1;
  min-height: 0;
  display: grid;
  /* 实际列宽由内联 style 驱动（可拖拽）；这里只是兜底：树|分隔|编辑器|分隔|预览 */
  grid-template-columns: 200px 5px minmax(0, 1fr) 5px 380px;
}
.gs-file-tree {
  overflow: auto;
  padding: 10px 8px;
  border-right: 1px solid var(--gs-editor-line);
  background: var(--gs-editor-panel);
}
/* 目录行：折叠 caret + 名称，样式与开发工作台文件面板一致 */
.gs-tree-dir {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--gs-editor-text-2);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.gs-tree-dir:hover { color: var(--gs-editor-text); background: rgba(108, 224, 202, 0.06); }
.gs-tree-caret { color: var(--el-text-color-placeholder); transition: transform 0.15s; }
.gs-tree-caret.is-open { transform: rotate(90deg); }
.gs-tree-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gs-tree-empty { padding: 10px 12px; color: var(--el-text-color-placeholder); font-size: 12px; }
.gs-tree-file {
  display: block;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--gs-editor-text);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-tree-file:hover { background: rgba(108, 224, 202, 0.06); }
.gs-tree-file.is-active { background: rgba(108, 224, 202, 0.12); color: var(--gs-editor-accent); font-weight: 600; }
/* 拖拽分隔条：悬停/拖拽高亮 */
.gs-resizer {
  flex: none;
  width: 5px;
  margin: 0 -2px;
  cursor: col-resize;
  border-radius: 3px;
  background: transparent;
  transition: background 0.15s;
  z-index: 1;
}
.gs-resizer:hover, .gs-resizer.is-dragging { background: var(--el-color-primary-light-5, var(--el-color-primary)); }
:global(body.gs-resizing) { cursor: col-resize; user-select: none; }
.gs-editor-main { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.gs-release-main { min-width: 0; min-height: 0; display: flex; overflow: hidden; }
.gs-code-editor { flex: 1; }
.gs-editor-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.gs-editor-placeholder strong { color: var(--el-text-color-primary); font-size: 13px; }
.gs-editor-placeholder span { font-size: 12px; }
.gs-preview-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-left: 1px solid var(--gs-editor-line);
  background: #0b1114;
}
.gs-preview-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 38px;
  padding: 5px 10px;
  font-size: 12px;
  color: var(--gs-editor-text-2);
  border-bottom: 1px solid var(--gs-editor-line);
  background: var(--gs-editor-panel);
}
.gs-preview-view-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--gs-editor-line);
  border-radius: 6px;
}
.gs-preview-view-tabs button {
  min-height: 24px;
  padding: 2px 8px;
  border: 0;
  border-radius: 4px;
  color: var(--gs-editor-text-2);
  background: transparent;
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}
.gs-preview-view-tabs button.active {
  color: var(--gs-editor-accent);
  background: rgba(108, 224, 202, 0.1);
}
.gs-preview-actions { display: inline-flex; align-items: center; gap: 6px; }
.gs-live-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--gs-editor-line);
  border-radius: 11px;
  background: transparent;
  color: var(--gs-editor-text-2);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.gs-live-toggle:disabled { opacity: 0.45; cursor: not-allowed; }
.gs-live-toggle:hover:not(:disabled) { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.gs-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--el-text-color-placeholder);
}
.gs-live-toggle.active {
  border-color: var(--el-color-danger, #f56c6c);
  color: var(--el-color-danger, #f56c6c);
  background: color-mix(in srgb, var(--el-color-danger, #f56c6c) 8%, transparent);
}
.gs-live-toggle.active .gs-live-dot {
  background: var(--el-color-danger, #f56c6c);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--el-color-danger, #f56c6c) 25%, transparent);
  animation: gs-live-pulse 1.6s ease-in-out infinite;
}
.gs-live-count { font-variant-numeric: tabular-nums; opacity: 0.85; }
.gs-live-drill {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--gs-editor-line);
  background: color-mix(in srgb, var(--gs-editor-panel) 88%, #1c3131);
}
.gs-live-drill-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-right: 2px;
  color: var(--gs-editor-text-2);
  font-size: 10px;
}
.gs-live-drill-label i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--el-text-color-placeholder);
}
.gs-live-drill-label i.ready {
  background: #5fe0b0;
  box-shadow: 0 0 0 2px rgba(95, 224, 176, 0.16);
}
.gs-live-drill button {
  min-height: 24px;
  padding: 2px 7px;
  border: 1px solid var(--gs-editor-line);
  border-radius: 4px;
  color: var(--gs-editor-text);
  background: rgba(255, 255, 255, 0.035);
  font: inherit;
  font-size: 9px;
  cursor: pointer;
}
.gs-live-drill button:hover {
  color: var(--gs-editor-accent);
  border-color: color-mix(in srgb, var(--gs-editor-accent) 48%, transparent);
}
.gs-live-drill button:focus-visible {
  outline: 2px solid var(--gs-editor-accent);
  outline-offset: 1px;
}
.gs-live-drill small {
  margin-left: auto;
  color: var(--el-text-color-placeholder);
  font-size: 9px;
}
@keyframes gs-live-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}
@media (prefers-reduced-motion: reduce) {
  .gs-live-toggle.active .gs-live-dot { animation: none; }
}
.gs-preview-frame-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background:
    radial-gradient(circle at 50% 15%, rgba(108, 224, 202, 0.06), transparent 30%),
    #090d10;
  overflow: hidden;
}
.gs-preview-frame { width: 100%; height: 100%; border: 0; }
.gs-preview-external {
  max-width: 280px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 20px;
  color: var(--el-text-color-secondary);
  text-align: center;
}
.gs-preview-external strong { color: var(--el-text-color-primary); font-size: 13px; }
.gs-preview-external span { font-size: 11px; line-height: 1.65; }
.gs-preview-frame-wrap.is-portrait .gs-preview-frame { width: auto; aspect-ratio: 9 / 16; }
.gs-editor-stage-previs { width: 100%; height: 100%; }
.gs-preview-frame-wrap.is-portrait .gs-editor-stage-previs {
  width: auto;
  aspect-ratio: 9 / 16;
  max-width: 100%;
  max-height: 100%;
}
.gs-console { height: 180px; display: flex; flex-direction: column; border-top: 1px solid var(--el-border-color-lighter); }
.gs-console-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  font-size: 12px;
  border-bottom: 1px solid var(--el-border-color-extra-light);
}
.gs-console-head strong { font-size: 12px; }
.gs-console-head span { color: var(--el-text-color-secondary); }
.gs-console-list { flex: 1; overflow: auto; padding: 4px 0; font-size: 12px; }
.gs-console-empty { padding: 10px 12px; color: var(--el-text-color-placeholder); }
.gs-console-line { padding: 3px 12px; word-break: break-all; }
.gs-console-line.is-error { color: var(--el-color-danger); }
.gs-console-line.is-warn, .gs-console-line.is-resource, .gs-console-line.is-csp { color: var(--el-color-warning); }
.gs-qa {
  border-top: 1px solid var(--gs-editor-line);
  background: var(--gs-editor-panel);
}
.gs-qa-toolbar { display: flex; align-items: center; gap: 6px; padding: 6px 12px; flex-wrap: wrap; }
.gs-qa-external-hint { flex: 1 1 220px; min-width: 0; color: var(--gs-editor-text-2); font-size: 11px; line-height: 1.5; }
.gs-qa-toolbar strong { font-size: 12px; margin-right: 4px; }
.gs-qa-summary {
  min-height: 34px;
  flex-wrap: nowrap;
  color: var(--gs-editor-text-2);
  font-size: 10px;
}
.gs-qa-summary strong { color: var(--gs-editor-text); }
.gs-qa-spacer { flex: 1; }
.gs-evidence-list { max-height: 110px; overflow: auto; font-size: 11px; }
.gs-aggregate-report { margin: 6px 12px; padding: 6px 0; border-top: 1px dashed rgba(15, 158, 143, 0.35); font-size: 11px; }
.gs-aggregate-head { padding: 0 0 4px 2px; }
.gs-aggregate-row { display: flex; align-items: center; gap: 10px; padding: 2px 2px; }
.gs-aggregate-row.is-passed .gs-evidence-status { color: #0f966e; }
.gs-aggregate-row.is-failed .gs-evidence-status { color: var(--el-color-danger); }
.gs-aggregate-row.is-pending .gs-evidence-status { color: var(--el-color-info); }
.gs-evidence-row { display: flex; align-items: center; gap: 10px; padding: 3px 12px; }
.gs-evidence-kind { color: var(--el-text-color-primary); flex: none; }
.gs-evidence-row.is-passed .gs-evidence-status { color: #0f966e; }
.gs-evidence-row.is-failed .gs-evidence-status { color: var(--el-color-danger); }
.gs-evidence-rev, .gs-evidence-diag { color: var(--el-text-color-secondary); }
.gs-evidence-artifact { color: var(--el-text-color-placeholder); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gs-share-info {
  padding: 4px 12px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
  word-break: break-all;
}
.gs-share-url { font-size: 10px; }
.gs-editor-actions .el-button.is-active {
  background: var(--el-color-primary-light-9, var(--el-fill-color-light));
  color: var(--el-color-primary);
}
/* ===== 内嵌 AI 对话栏：与 CodeWorkbench 的 .cp-chat 同构，v-show 保活草稿 ===== */
.gs-ai-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-left: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
  overflow: hidden;
}
.gs-ai-head {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  flex: none;
  border-bottom: 1px solid var(--el-border-color-extra-light);
}
.gs-ai-icon { color: var(--el-color-primary); }
.gs-ai-title {
  font-size: 12px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-ai-spacer { flex: 1; }
.gs-ai-btn {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--el-text-color-secondary);
  cursor: pointer;
}
.gs-ai-btn:hover { background: var(--el-fill-color-light); color: var(--el-color-primary); }
.gs-ai-msgs { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
/* 四栏宽度由内联 gridTemplateColumns 驱动（可拖拽），不再用断点写死 */
.gs-leave-copy {
  margin: 0;
  color: var(--el-text-color-primary);
  line-height: 1.7;
}
.gs-leave-files {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 14px;
}
.gs-leave-files code,
.gs-leave-files span {
  padding: 4px 7px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 5px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-lighter);
  font-size: 11px;
}
@media (max-width: 1060px) {
  .gs-editor-head {
    flex-wrap: wrap;
  }
  .gs-editor-title {
    flex: 1 1 420px;
  }
  .gs-editor-pane-toggles {
    order: 3;
  }
  .gs-editor-actions {
    margin-left: auto;
  }
}
@media (max-width: 720px) {
  .gs-editor-workspace {
    border-right: 0;
    border-left: 0;
    border-radius: 0;
  }
  .gs-editor-head {
    gap: 8px;
    padding: 8px 10px;
  }
  .gs-editor-title {
    flex-basis: 100%;
  }
  .gs-editor-back span,
  .gs-editor-rev {
    display: none;
  }
  .gs-editor-pane-toggles {
    order: initial;
    overflow-x: auto;
  }
  .gs-editor-pane-toggles button {
    padding-right: 8px;
    padding-left: 8px;
  }
}
</style>
