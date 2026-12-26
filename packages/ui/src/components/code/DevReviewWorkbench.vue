<template>
  <section class="drw" aria-label="变更审查台">
    <header class="drw-topbar">
      <div class="drw-top-main">
        <el-select
          v-model="selectedId"
          filterable
          class="drw-cell-select"
          placeholder="选择任务工作区"
          @change="selectWorkcell"
        >
          <el-option
            v-for="cell in workcells"
            :key="cell.id"
            :label="`${cell.title} · ${cell.branch || cell.status}`"
            :value="cell.id"
          />
        </el-select>
        <div v-if="workcell" class="drw-top-meta">
          <el-tag size="small" :type="statusTag(workcell)">{{ statusLabel(workcell) }}</el-tag>
          <span :title="workcell.branch || ''">{{ workcell.branch || '无分支' }}</span>
          <span v-if="workcell.executionScope === 'remote'">节点执行</span>
        </div>
      </div>
      <div class="drw-top-actions">
        <div class="drw-scope" role="group" aria-label="差异范围">
          <button type="button" :class="{ active: diffScope === 'cumulative' }" @click="diffScope = 'cumulative'">
            累计差异
          </button>
          <button type="button" :class="{ active: diffScope === 'latest' }" @click="diffScope = 'latest'">
            最近一轮
          </button>
        </div>
        <button type="button" class="drw-icon-btn wide" title="打开完整编辑器" aria-label="打开完整编辑器" @click="emit('open-editor')">
          <FileCode2 :size="15" />
        </button>
        <button type="button" class="drw-icon-btn" title="刷新审查台" :disabled="loading" @click="refresh">
          <RefreshCw :size="15" :class="{ spinning: loading }" />
        </button>
      </div>
    </header>

    <div v-if="!workcell && !loading" class="drw-empty">
      <ClipboardCheck :size="30" />
      <strong>暂无任务工作区</strong>
      <span>在“工作”形态创建任务并完成一轮执行后，结果会出现在这里等待审查。</span>
    </div>

    <div v-else-if="workcell" class="drw-layout">
      <aside class="drw-files" aria-label="变更文件">
        <div class="drw-pane-head">
          <strong>变更文件</strong>
          <span>{{ parsedFiles.length }}</span>
        </div>
        <div class="drw-file-list">
          <button
            v-for="file in parsedFiles"
            :key="file.path"
            type="button"
            class="drw-file"
            :class="{ active: file.path === activeFile?.path }"
            :title="file.path"
            @click="activeFilePath = file.path"
          >
            <span class="drw-file-name">{{ basename(file.path) }}</span>
            <span class="drw-file-dir">{{ dirname(file.path) }}</span>
            <span class="drw-file-stat">
              <em>+{{ file.additions }}</em>
              <i>-{{ file.deletions }}</i>
            </span>
          </button>
          <div v-if="!parsedFiles.length" class="drw-small-empty">当前范围没有文本差异</div>
        </div>
        <section v-if="detail?.job" class="drw-job-brief">
          <div class="drw-pane-head"><strong>任务目标</strong></div>
          <p>{{ detail.job.instruction }}</p>
          <ul v-if="detail.job.acceptance.length">
            <li v-for="item in detail.job.acceptance" :key="item">{{ item }}</li>
          </ul>
        </section>
      </aside>

      <main class="drw-diff-pane">
        <div class="drw-diff-head">
          <div class="drw-diff-file">
            <strong :title="activeFile?.path">{{ activeFile?.path || '选择文件查看差异' }}</strong>
            <span v-if="activeFile">{{ activeFile.additions }} 增加 · {{ activeFile.deletions }} 删除</span>
          </div>
          <span v-if="activeDiffTruncated" class="drw-warn">差异过大，已截断显示</span>
        </div>

        <div v-if="activeFile?.status === 'binary'" class="drw-binary">二进制文件差异，请在编辑器中打开查看。</div>
        <div v-else-if="activeFile" class="drw-hunks">
          <section v-for="hunk in activeFile.hunks" :key="hunk.id" class="drw-hunk">
            <div class="drw-hunk-head">
              <code>{{ hunk.header }}</code>
            </div>
            <button
              v-for="(line, lineIndex) in hunk.lines"
              :key="`${hunk.id}:${lineIndex}`"
              type="button"
              class="drw-line"
              :class="[
                `is-${line.kind}`,
                { selected: isLineSelected(line, hunk.id) },
              ]"
              @click="selectLine(activeFile, hunk, line, $event)"
            >
              <span class="drw-ln old">{{ line.oldLine ?? '' }}</span>
              <span class="drw-ln new">{{ line.newLine ?? '' }}</span>
              <span class="drw-sign">{{ line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : line.kind === 'meta' ? '\\' : ' ' }}</span>
              <code class="drw-code">{{ line.content }}</code>
              <span v-if="lineCommentCount(activeFile.path, hunk, line)" class="drw-line-comments">
                {{ lineCommentCount(activeFile.path, hunk, line) }}
              </span>
            </button>
            <div v-if="selection && selection.hunkId === hunk.id" class="drw-composer">
              <div class="drw-composer-meta">
                <span>{{ selection.filePath }}</span>
                <code>{{ selection.side === 'old' ? '旧版本' : '新版本' }} L{{ selection.startLine }}{{ selection.endLine !== selection.startLine ? `-L${selection.endLine}` : '' }}</code>
                <button type="button" title="取消批注" @click="clearSelection"><X :size="13" /></button>
              </div>
              <textarea
                v-model="commentDraft"
                rows="3"
                placeholder="写明这里的问题和期望修改，支持 Markdown"
                @keydown.ctrl.enter.prevent="saveComment"
                @keydown.meta.enter.prevent="saveComment"
              ></textarea>
              <div class="drw-composer-actions">
                <span>点击另一行可修改范围；Shift 点击扩展为多行</span>
                <button type="button" class="drw-primary" :disabled="!commentDraft.trim() || saving" @click="saveComment">
                  <MessageSquarePlus :size="14" />
                  添加批注
                </button>
              </div>
            </div>
          </section>
        </div>
        <div v-else class="drw-small-empty large">选择左侧文件查看差异</div>
      </main>

      <aside class="drw-side">
        <section class="drw-side-section">
          <div class="drw-pane-head">
            <strong>审查批注</strong>
            <span>{{ openComments.length }} 条未解决</span>
          </div>
          <div v-if="openComments.length || resolvedComments.length" class="drw-comments">
            <article
              v-for="comment in sortedComments"
              :key="comment.id"
              class="drw-comment"
              :class="{ resolved: comment.status === 'resolved', lost: !commentAnchorCurrent(comment) }"
            >
              <header>
                <code :title="comment.filePath">{{ basename(comment.filePath) }}</code>
                <span>{{ comment.side === 'old' ? '旧' : '新' }} L{{ comment.startLine }}{{ comment.endLine !== comment.startLine ? `-${comment.endLine}` : '' }}</span>
                <em v-if="!commentAnchorCurrent(comment)">位置已变化</em>
              </header>
              <p>{{ comment.body }}</p>
              <footer>
                <span v-if="comment.batchId">已进入修订批次</span>
                <button
                  v-if="comment.status === 'open'"
                  type="button"
                  class="drw-link-btn"
                  :disabled="acting"
                  @click="resolveComment(comment, true)"
                >
                  <Check :size="13" /> 解决
                </button>
                <button
                  v-else
                  type="button"
                  class="drw-link-btn"
                  :disabled="acting"
                  @click="resolveComment(comment, false)"
                >
                  <RotateCcw :size="13" /> 重开
                </button>
              </footer>
            </article>
          </div>
          <div v-else class="drw-small-empty">在差异行上点击即可添加第一条批注</div>
          <div v-if="openComments.length" class="drw-batch-box">
            <el-input
              v-model="batchNote"
              type="textarea"
              :rows="2"
              placeholder="可选：补充本轮修订重点"
            />
            <button
              type="button"
              class="drw-primary full"
              :disabled="!canSendBatch || acting"
              @click="sendBatch"
            >
              <Send :size="14" />
              发送 {{ openComments.length }} 条批注给 Agent
            </button>
          </div>
        </section>

        <section class="drw-side-section">
          <div class="drw-pane-head">
            <strong>验证与独立审查</strong>
            <div class="drw-verify-actions">
              <button type="button" class="drw-link-btn" :disabled="verifyRunning || feedbackActing || !workcell" @click="runVerification">
                <Play :size="13" /> {{ verifyRunning ? '运行中' : '运行验证' }}
              </button>
              <button
                v-if="canStartFeedback"
                type="button"
                class="drw-link-btn"
                :disabled="feedbackActing || verifyRunning || !workcell"
                @click="startFeedback"
              >
                <Wrench :size="13" /> {{ feedbackActing ? '准备中' : '验证并修复' }}
              </button>
            </div>
          </div>
          <div class="drw-evidence-summary">
            <template v-if="activeEvidenceMetrics">
              <span>改动 {{ activeEvidenceMetrics.changedFiles }} 个文件</span>
              <span class="is-add">+{{ activeEvidenceMetrics.addedLines }}</span>
              <span class="is-del">-{{ activeEvidenceMetrics.removedLines }}</span>
              <span>新文件 {{ activeEvidenceMetrics.newFiles }} · 改旧文件 {{ activeEvidenceMetrics.existingFilesChanged }}</span>
              <span :class="{ 'is-warn': activeEvidenceMetrics.shortcutDebts > 0 }">
                shortcut 债务 {{ activeEvidenceMetrics.shortcutDebts }}
              </span>
              <span>验证 {{ activeEvidenceMetrics.passedEvidence }} 通过 · {{ activeEvidenceMetrics.failedEvidence }} 失败 · {{ activeEvidenceMetrics.staleEvidence }} 过期</span>
              <span :class="{ 'is-warn': activeEvidenceMetrics.latestReviewBlockers > 0 }">
                审查 {{ activeEvidenceMetrics.reviewCount }} 次 · 阻断 {{ activeEvidenceMetrics.latestReviewBlockers }}
              </span>
            </template>
            <template v-else>
              改动 {{ workcellEvidenceSummary.changedFiles }} 个文件 · {{ workcellEvidenceSummary.evidence }} 条证据 · {{ workcellEvidenceSummary.reviews }} 次审查
            </template>
          </div>
          <div
            v-if="feedbackLoop && feedbackLoop.workcellId === selectedId"
            class="drw-feedback-card"
            :class="`is-${feedbackLoop.status}`"
            aria-label="运行反馈"
          >
            <div class="drw-feedback-head">
              <span class="drw-feedback-state">{{ feedbackStatusLabel(feedbackLoop) }}</span>
              <small>{{ feedbackLoop.roundCount }}/{{ feedbackLoop.maxRounds }} 轮</small>
              <button
                v-if="feedbackActive"
                type="button"
                class="drw-link-btn"
                :disabled="feedbackActing"
                @click="cancelFeedback"
              >
                <Square :size="12" /> 取消
              </button>
              <button
                v-else-if="canContinueFeedback"
                type="button"
                class="drw-link-btn"
                :disabled="feedbackActing"
                @click="continueFeedback"
              >
                <RotateCcw :size="12" /> 继续一轮
              </button>
            </div>
            <p v-if="feedbackLoop.errorSummary" class="drw-feedback-summary">{{ feedbackLoop.errorSummary }}</p>
            <p v-else-if="feedbackLoop.status === 'succeeded'" class="drw-feedback-summary is-ok">
              稳定快照 {{ (feedbackLoop.passingSnapshot || '').slice(0, 8) || '-' }}
            </p>
            <div v-for="round in feedbackLoop.rounds" :key="round.id" class="drw-feedback-round">
              <span>第 {{ round.roundNo }} 轮</span>
              <strong>{{ feedbackRoundLabel(round) }}</strong>
              <small>{{ feedbackRoundDetail(round) }}</small>
            </div>
          </div>
          <div class="drw-evidence-list">
            <div v-for="review in reviews" :key="review.id" class="drw-evidence" :class="`is-${review.status === 'passed' ? 'passed' : 'failed'}`">
              <span>独立审查</span>
              <strong>{{ review.status === 'passed' ? '通过' : review.status === 'changes_requested' ? '有修改建议' : review.status }}</strong>
              <small>{{ reviewSummary(review.findings) }}</small>
            </div>
            <div v-for="item in evidence" :key="item.id" class="drw-evidence" :class="`is-${item.status}`">
              <span>{{ evidenceKind(item.kind) }}</span>
              <strong :title="item.label">{{ item.label }}</strong>
              <small>{{ item.status }}</small>
            </div>
            <div v-if="!evidence.length && !reviews.length" class="drw-small-empty">尚无测试、命令或独立审查证据</div>
          </div>
        </section>

        <section v-if="services.length" class="drw-side-section">
          <div class="drw-pane-head">
            <strong>预览服务</strong>
            <span>{{ services.length }} 个</span>
          </div>
          <div class="drw-services">
            <div v-for="service in services" :key="service.name" class="drw-service">
              <span>
                <strong>{{ service.name }}</strong>
                <small>端口 {{ service.port || '-' }} · {{ service.status }}</small>
              </span>
              <div>
                <button
                  v-if="service.status !== 'running'"
                  type="button"
                  class="drw-link-btn"
                  :disabled="serviceActing === service.name"
                  @click="startService(service.name)"
                >
                  <Play :size="12" /> 启动
                </button>
                <template v-else>
                  <a
                    v-if="service.proxyUrl"
                    class="drw-link-btn"
                    :href="previewUrl(service.proxyUrl)"
                    target="_blank"
                    rel="noopener noreferrer"
                  ><ExternalLink :size="12" /> 打开</a>
                  <button
                    type="button"
                    class="drw-link-btn"
                    :disabled="serviceActing === service.name"
                    @click="stopService(service.name)"
                  ><Square :size="12" /> 停止</button>
                </template>
              </div>
            </div>
          </div>
        </section>

        <section class="drw-side-section">
          <div class="drw-pane-head">
            <strong>检查点</strong>
            <button type="button" class="drw-link-btn" :disabled="workcell.executionScope === 'remote' || acting" @click="createCheckpoint">
              <History :size="13" /> 保存
            </button>
          </div>
          <div class="drw-checkpoints">
            <div v-for="cp in detail?.checkpoints || []" :key="cp.id" class="drw-checkpoint">
              <span>
                <strong>{{ checkpointLabel(cp.reason) }}</strong>
                <small>{{ formatTime(cp.createdAt ?? cp.created_at) }}</small>
              </span>
              <button
                type="button"
                class="drw-link-btn"
                :disabled="acting"
                @click="restoreCheckpoint(cp)"
              >
                恢复
              </button>
            </div>
          </div>
        </section>

        <footer class="drw-decision">
          <div>
            <strong>人工决策</strong>
            <span>默认不自动合入、不 push；只有你确认才会进入主仓库。</span>
          </div>
          <button
            type="button"
            class="drw-merge-btn"
            :disabled="!canAcceptMerge || acting"
            @click="acceptAndMerge"
          >
            <GitMerge :size="14" />
            采纳并合入
          </button>
        </footer>
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Check,
  ClipboardCheck,
  FileCode2,
  GitMerge,
  History,
  ExternalLink,
  MessageSquarePlus,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Wrench,
  X,
} from 'lucide-vue-next';
import {
  workcellsApi,
  type AgentWorkcellDiff,
  type WorkcellEvidenceMetrics,
  type AgentWorkcellItem,
  type AgentWorkcellDetail,
  type WorkcellFeedbackLoop,
  type WorkcellFeedbackRound,
  type WorkcellReviewComment,
  type WorkcellReview,
} from '../../api/workcells';
import { getToken } from '../../api/client';
import {
  anchorContextForRange,
  diffAnchorIsCurrent,
  lineContentForSide,
  parseUnifiedDiff,
  type WorkcellDiffFile,
  type WorkcellDiffHunk,
  type WorkcellDiffLine,
} from '../../utils/workcell-diff';

const props = withDefaults(defineProps<{ repoDir?: string; active?: boolean }>(), {
  repoDir: '',
  active: false,
});
const emit = defineEmits<{ 'open-editor': [] }>();

interface LineSelection {
  filePath: string;
  hunkId: string;
  side: 'old' | 'new';
  startLine: number;
  endLine: number;
  hunkHeader: string;
  anchorContext: string;
}

const loading = ref(false);
const acting = ref(false);
const saving = ref(false);
const verifyRunning = ref(false);
const feedbackActing = ref(false);
const serviceActing = ref('');
const workcells = ref<AgentWorkcellItem[]>([]);
const selectedId = ref('');
const detail = ref<AgentWorkcellDetail | null>(null);
const diffData = ref<AgentWorkcellDiff | null>(null);
const feedbackLoop = ref<WorkcellFeedbackLoop | null>(null);
const diffScope = ref<'cumulative' | 'latest'>('cumulative');
const activeFilePath = ref('');
const selection = ref<LineSelection | null>(null);
const commentDraft = ref('');
const batchNote = ref('');
let pollTimer: ReturnType<typeof setInterval> | null = null;

const workcell = computed(() => workcells.value.find((item) => item.id === selectedId.value) || detail.value?.workcell || null);
const parsedCumulative = computed(() => parseUnifiedDiff(diffData.value?.diff || ''));
const parsedLatest = computed(() => parseUnifiedDiff(diffData.value?.latestRunDiff || ''));
const parsedFiles = computed(() => diffScope.value === 'latest' ? parsedLatest.value : parsedCumulative.value);
const activeDiffTruncated = computed(() =>
  diffScope.value === 'latest' ? diffData.value?.latestRunDiffTruncated === true : diffData.value?.diffTruncated === true,
);
const activeFile = computed(() =>
  parsedFiles.value.find((item) => item.path === activeFilePath.value) || parsedFiles.value[0] || null,
);
const comments = computed(() => detail.value?.comments || []);
const openComments = computed(() => comments.value.filter((item) => item.status === 'open'));
const resolvedComments = computed(() => comments.value.filter((item) => item.status === 'resolved'));
const sortedComments = computed(() => [...openComments.value, ...resolvedComments.value]);
const evidence = computed(() => detail.value?.evidence || []);
const reviews = computed(() => detail.value?.reviews || []);
const workcellEvidenceSummary = computed(() => ({
  changedFiles: diffData.value?.changedFiles?.length || parsedCumulative.value.length,
  evidence: evidence.value.length,
  reviews: reviews.value.length,
}));
const activeEvidenceMetrics = computed<WorkcellEvidenceMetrics | null>(() => {
  const metrics = diffScope.value === 'latest'
    ? diffData.value?.latestRunMetrics
    : diffData.value?.metrics;
  return metrics || null;
});
const services = computed(() => detail.value?.services || []);
const canSendBatch = computed(() =>
  openComments.value.length > 0 && ['awaiting_review', 'failed'].includes(detail.value?.job?.status || ''),
);
const canAcceptMerge = computed(() =>
  ['review_pending', 'merge_pending'].includes(workcell.value?.status || ''),
);
const feedbackActive = computed(() =>
  ['verifying', 'repairing', 'reverifying'].includes(feedbackLoop.value?.status || ''),
);
const canStartFeedback = computed(() =>
  !!workcell.value
  && workcell.value.executionScope === 'local'
  && ['awaiting_review', 'failed'].includes(workcell.value.jobStatus || '')
  && !feedbackActive.value,
);
const canContinueFeedback = computed(() =>
  !!feedbackLoop.value
  && ['exhausted', 'needs_human'].includes(feedbackLoop.value.status)
  && !['integrity', 'recipe_changed', 'cancelled'].includes(feedbackLoop.value.stopReason || '')
  && ['awaiting_review', 'failed'].includes(workcell.value?.jobStatus || ''),
);

function unwrap<T>(result: { data: T } | { error: string }): T | null {
  return 'data' in result ? result.data : null;
}

function basename(path: string): string {
  return String(path || '').split('/').pop() || path;
}

function dirname(path: string): string {
  const parts = String(path || '').split('/');
  parts.pop();
  return parts.join('/');
}

function statusTag(cell: AgentWorkcellItem): 'primary' | 'success' | 'warning' | 'danger' | 'info' {
  if (cell.jobStatus === 'awaiting_review' || cell.status === 'review_pending') return 'warning';
  if (cell.jobStatus === 'completed' || cell.status === 'merged') return 'success';
  if (cell.jobStatus === 'failed' || cell.status === 'failed') return 'danger';
  if (cell.jobStatus === 'running') return 'primary';
  return 'info';
}

function statusLabel(cell: AgentWorkcellItem): string {
  if (cell.status === 'merged') return '已合入';
  if (cell.status === 'review_pending') return '待审查';
  if (cell.status === 'merge_pending') return '待合入';
  if (cell.jobStatus === 'awaiting_review') return '待审查';
  if (cell.jobStatus === 'running') return '执行中';
  if (cell.jobStatus === 'failed') return '失败';
  if (cell.jobStatus === 'completed') return '已采纳';
  return cell.status;
}

function sideForLine(line: WorkcellDiffLine): 'old' | 'new' {
  return line.kind === 'del' ? 'old' : 'new';
}

function lineNumber(line: WorkcellDiffLine, side: 'old' | 'new'): number | null {
  return side === 'old' ? line.oldLine : line.newLine;
}

function selectLine(file: WorkcellDiffFile, hunk: WorkcellDiffHunk, line: WorkcellDiffLine, event: MouseEvent): void {
  if (line.kind === 'meta') return;
  const side = sideForLine(line);
  const num = lineNumber(line, side);
  if (!num) return;
  const existing = selection.value;
  const extend = event.shiftKey && existing
    && existing.filePath === file.path
    && existing.hunkId === hunk.id
    && existing.side === side;
  const anchor = extend ? existing.startLine : num;
  const startLine = Math.min(anchor, num);
  const endLine = Math.max(anchor, num);
  selection.value = {
    filePath: file.path,
    hunkId: hunk.id,
    side,
    startLine,
    endLine,
    hunkHeader: hunk.header,
    anchorContext: anchorContextForRange(hunk, side, startLine, endLine),
  };
  commentDraft.value = '';
  activeFilePath.value = file.path;
}

function clearSelection(): void {
  selection.value = null;
  commentDraft.value = '';
}

function isLineSelected(line: WorkcellDiffLine, hunkId: string): boolean {
  if (!selection.value || selection.value.hunkId !== hunkId) return false;
  const side = sideForLine(line);
  if (side !== selection.value.side) return false;
  const num = lineNumber(line, side);
  return num != null && num >= selection.value.startLine && num <= selection.value.endLine;
}

function commentsAtLine(filePath: string, hunk: WorkcellDiffHunk, line: WorkcellDiffLine) {
  return comments.value.filter((comment) => {
    if (comment.filePath !== filePath) return false;
    if (line.kind === 'add' && comment.side !== 'new') return false;
    if (line.kind === 'del' && comment.side !== 'old') return false;
    const num = lineNumber(line, comment.side);
    return num != null && num >= comment.startLine && num <= comment.endLine;
  });
}

function lineCommentCount(filePath: string, hunk: WorkcellDiffHunk, line: WorkcellDiffLine): number {
  return commentsAtLine(filePath, hunk, line).filter((item) => item.status === 'open').length;
}

function commentAnchorCurrent(comment: WorkcellReviewComment): boolean {
  return diffAnchorIsCurrent(parsedCumulative.value, {
    filePath: comment.filePath,
    side: comment.side,
    startLine: comment.startLine,
    endLine: comment.endLine,
    anchorContext: comment.anchorContext,
  });
}

function evidenceKind(kind: string): string {
  return {
    setup: '环境准备',
    diff: '差异证据',
    test: '测试',
    build: '构建',
    review: '审查',
    command: '命令',
  }[kind] || kind;
}

function reviewSummary(findings: Record<string, unknown>): string {
  const blocking = Array.isArray(findings.blockingFindings) ? findings.blockingFindings.length : 0;
  const missing = Array.isArray(findings.missingTests) ? findings.missingTests.length : 0;
  const gaps = Array.isArray(findings.evidenceGaps) ? findings.evidenceGaps.length : 0;
  const parts = [
    blocking ? `${blocking} 个阻断项` : '',
    missing ? `${missing} 项缺失测试` : '',
    gaps ? `${gaps} 个证据缺口` : '',
  ].filter(Boolean);
  return parts.join(' · ') || '未报告阻断项';
}

function checkpointLabel(reason: string): string {
  if (reason === 'manual') return '手动检查点';
  if (reason.startsWith('before_restore:')) return '恢复前保护现场';
  const match = String(reason || '').match(/^run_(\d+)_start$/);
  return match ? `第 ${match[1]} 轮开始前` : reason;
}

function formatTime(value?: number | null): string {
  return value ? new Date(value).toLocaleString() : '-';
}

async function loadList(): Promise<void> {
  if (!props.repoDir) {
    workcells.value = [];
    selectedId.value = '';
    detail.value = null;
    return;
  }
  const data = unwrap(await workcellsApi.list(props.repoDir));
  workcells.value = data?.workcells || [];
  if (!selectedId.value || !workcells.value.some((item) => item.id === selectedId.value)) {
    const preferred = workcells.value.find((item) => item.status === 'review_pending' || item.jobStatus === 'awaiting_review')
      || workcells.value[0];
    selectedId.value = preferred?.id || '';
  }
  if (selectedId.value) await loadDetail();
}

async function loadDetail(): Promise<void> {
  if (!selectedId.value) return;
  loading.value = true;
  try {
    const [detailResult, diffResult, feedbackResult] = await Promise.all([
      workcellsApi.detail(selectedId.value),
      workcellsApi.diff(selectedId.value),
      workcellsApi.latestFeedback(selectedId.value),
    ]);
    detail.value = unwrap(detailResult);
    diffData.value = unwrap(diffResult);
    feedbackLoop.value = unwrap(feedbackResult) || null;
    if (!parsedFiles.value.some((file) => file.path === activeFilePath.value)) {
      activeFilePath.value = parsedFiles.value[0]?.path || '';
    }
    clearSelection();
  } finally {
    loading.value = false;
  }
}

async function selectWorkcell(id: string): Promise<void> {
  selectedId.value = id;
  activeFilePath.value = '';
  await loadDetail();
}

async function refresh(): Promise<void> {
  try {
    await loadList();
  } catch (error: any) {
    ElMessage.error(String(error?.message || error || '刷新审查台失败'));
  }
}

async function saveComment(): Promise<void> {
  if (!workcell.value || !selection.value || !commentDraft.value.trim()) return;
  saving.value = true;
  try {
    const result = await workcellsApi.createComment(workcell.value.id, {
      filePath: selection.value.filePath,
      side: selection.value.side,
      startLine: selection.value.startLine,
      endLine: selection.value.endLine,
      hunkHeader: selection.value.hunkHeader,
      anchorContext: selection.value.anchorContext,
      body: commentDraft.value.trim(),
    });
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success('批注已保存');
    clearSelection();
    await loadDetail();
  } finally {
    saving.value = false;
  }
}

async function resolveComment(comment: WorkcellReviewComment, resolved: boolean): Promise<void> {
  if (!workcell.value) return;
  acting.value = true;
  try {
    const result = await workcellsApi.resolveComment(workcell.value.id, comment.id, resolved);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    await loadDetail();
  } finally {
    acting.value = false;
  }
}

async function sendBatch(): Promise<void> {
  if (!workcell.value || !canSendBatch.value) return;
  acting.value = true;
  try {
    const result = await workcellsApi.sendReviewBatch(workcell.value.id, {
      commentIds: openComments.value.map((item) => item.id),
      extraInstruction: batchNote.value.trim(),
    });
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    batchNote.value = '';
    ElMessage.success(`已发送 ${openComments.value.length} 条批注，Agent 正在同一工作区修订`);
    await refresh();
  } finally {
    acting.value = false;
  }
}

async function acceptAndMerge(): Promise<void> {
  if (!workcell.value || !canAcceptMerge.value) return;
  try {
    await ElMessageBox.confirm(
      '将把当前任务改动合入主仓库。此操作不会 push，但会改变主仓库文件；冲突或基线变化时会停止。确认继续？',
      '采纳并合入',
      { confirmButtonText: '确认合入', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  acting.value = true;
  try {
    const result = await workcellsApi.acceptAndMerge(workcell.value.id);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    if (!result.data.merged) {
      ElMessage.warning(result.data.merge?.decision?.reason || '当前无法合入');
    } else {
      ElMessage.success('已合入主仓库，未 push');
    }
    await refresh();
  } finally {
    acting.value = false;
  }
}

async function createCheckpoint(): Promise<void> {
  if (!workcell.value) return;
  acting.value = true;
  try {
    const result = await workcellsApi.checkpoint(workcell.value.id);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success('已保存检查点');
    await loadDetail();
  } finally {
    acting.value = false;
  }
}

async function runVerification(): Promise<void> {
  if (!workcell.value) return;
  verifyRunning.value = true;
  try {
    const result = await workcellsApi.verify(workcell.value.id);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    if (result.data.queued) {
      ElMessage.info('验证任务已下发到运行节点');
    } else if (!result.data.ran) {
      ElMessage.info('项目配置中没有 verify 命令');
    } else if (result.data.failed) {
      ElMessage.warning(`验证完成：${result.data.passed || 0} 通过，${result.data.failed} 失败`);
    } else {
      ElMessage.success(`验证通过 ${result.data.passed || 0} 项`);
    }
    await loadDetail();
  } finally {
    verifyRunning.value = false;
  }
}

function feedbackStatusLabel(loop: WorkcellFeedbackLoop): string {
  return {
    verifying: '验证中',
    repairing: `修复中 ${loop.roundCount}/${loop.maxRounds}`,
    reverifying: '复验中',
    succeeded: '验证通过',
    exhausted: '轮数耗尽',
    needs_human: '需人工处理',
    cancelled: '已取消',
  }[loop.status] || loop.status;
}

function feedbackCategoryLabel(category: unknown): string {
  return {
    code: '代码错误',
    dependency: '依赖问题',
    runtime: '运行时错误',
    environment: '环境问题',
    flaky: '不稳定测试',
    integrity: '完整性风险',
    unknown: '未知失败',
  }[String(category || '')] || String(category || '失败');
}

function feedbackRoundLabel(round: WorkcellFeedbackRound): string {
  return {
    repairing: 'Agent 修复中',
    repair_done: '修复完成，待复验',
    passed: '复验通过',
    failed: '复验仍失败',
    failed_next_round: '失败，进入下一轮',
    integrity_stopped: '完整性风险',
    verify_unavailable: '无可用验证',
    snapshot_failed: '快照失败',
    verify_failed: '复验异常',
  }[round.status] || round.status;
}

function feedbackRoundDetail(round: WorkcellFeedbackRound): string {
  const summary = round.summary || {};
  const rawBrief = summary.postFailure || summary.failure;
  const brief = rawBrief && typeof rawBrief === 'object' ? rawBrief as Record<string, any> : null;
  const category = feedbackCategoryLabel(brief?.category || round.category);
  const primary = brief?.primary && typeof brief.primary === 'object' ? brief.primary as Record<string, any> : null;
  const file = primary?.file ? `${primary.file}${primary.line ? `:${primary.line}` : ''}` : '';
  const integrity = summary.integrity && typeof summary.integrity === 'object'
    ? summary.integrity as Record<string, any>
    : null;
  if (integrity?.risky) return `${category} · 已阻止自动复验`;
  return file ? `${category} · ${file}` : category;
}

async function startFeedback(): Promise<void> {
  if (!workcell.value || !canStartFeedback.value) return;
  feedbackActing.value = true;
  try {
    const result = await workcellsApi.startFeedback(workcell.value.id, {
      mode: 'manual',
      maxRounds: 2,
    });
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    feedbackLoop.value = result.data;
    if (result.data.status === 'succeeded') {
      ElMessage.success('验证已通过，无需修复');
    } else if (result.data.status === 'repairing') {
      ElMessage.info(`已进入第 ${result.data.roundCount}/${result.data.maxRounds} 轮修复`);
    } else {
      ElMessage.warning(result.data.errorSummary || '验证失败，需要人工处理');
    }
    await loadDetail();
  } finally {
    feedbackActing.value = false;
  }
}

async function cancelFeedback(): Promise<void> {
  if (!workcell.value || !feedbackLoop.value) return;
  feedbackActing.value = true;
  try {
    const result = await workcellsApi.cancelFeedback(workcell.value.id, feedbackLoop.value.id);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    feedbackLoop.value = result.data;
    ElMessage.success('已取消运行反馈环');
    await refresh();
  } finally {
    feedbackActing.value = false;
  }
}

async function continueFeedback(): Promise<void> {
  if (!workcell.value || !feedbackLoop.value || !canContinueFeedback.value) return;
  feedbackActing.value = true;
  try {
    const result = await workcellsApi.continueFeedback(workcell.value.id, feedbackLoop.value.id);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    feedbackLoop.value = result.data;
    ElMessage.info(`已追加第 ${result.data.roundCount} 轮修复`);
    await loadDetail();
  } finally {
    feedbackActing.value = false;
  }
}

async function startService(name: string): Promise<void> {
  if (!workcell.value) return;
  serviceActing.value = name;
  try {
    const result = await workcellsApi.startService(workcell.value.id, name);
    if ('error' in result) { ElMessage.error(result.error); return; }
    ElMessage.success(result.data.queued ? '启动任务已下发到运行节点' : `服务 ${name} 已启动`);
    await loadDetail();
  } finally {
    serviceActing.value = '';
  }
}

async function stopService(name: string): Promise<void> {
  if (!workcell.value) return;
  serviceActing.value = name;
  try {
    const result = await workcellsApi.stopService(workcell.value.id, name);
    if ('error' in result) { ElMessage.error(result.error); return; }
    ElMessage.success(`服务 ${name} 已停止`);
    await loadDetail();
  } finally {
    serviceActing.value = '';
  }
}

function previewUrl(path: string): string {
  const token = getToken();
  if (!token) return path;
  return `${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

async function restoreCheckpoint(checkpoint: { id: string; reason: string }): Promise<void> {
  if (!workcell.value) return;
  try {
    await ElMessageBox.confirm(
      '将恢复任务工作区到该检查点，恢复前会自动保留当前现场。主仓库不受影响。',
      '恢复检查点',
      { confirmButtonText: '恢复', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  acting.value = true;
  try {
    const result = await workcellsApi.restoreCheckpoint(workcell.value.id, checkpoint.id);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    const data = unwrap(result);
    ElMessage.success(data?.queued ? '恢复任务已下发到运行节点' : '检查点已恢复');
    await refresh();
  } finally {
    acting.value = false;
  }
}

function startPolling(): void {
  stopPolling();
  if (!props.active) return;
  pollTimer = setInterval(() => {
    if (props.active && !loading.value && !acting.value) {
      void loadList().catch(() => {});
    }
  }, 4_000);
}

function stopPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

watch(() => props.repoDir, () => { if (props.active) void refresh(); });
watch(() => props.active, (active) => {
  if (active) {
    void refresh();
    startPolling();
  } else {
    stopPolling();
  }
});
watch(diffScope, () => {
  if (!parsedFiles.value.some((file) => file.path === activeFilePath.value)) {
    activeFilePath.value = parsedFiles.value[0]?.path || '';
  }
  clearSelection();
});

onMounted(() => {
  if (props.active) {
    void refresh();
    startPolling();
  }
});
onBeforeUnmount(stopPolling);
</script>

<style scoped>
.drw {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  background: var(--color-bg, #f6f7f9);
  color: var(--color-text, #1b1f24);
}
.drw * { box-sizing: border-box; }
.drw-topbar {
  display: flex;
  min-height: 48px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--color-border, #dfe3e8);
  background: var(--color-surface, #fff);
}
.drw-top-main, .drw-top-actions, .drw-top-meta, .drw-composer-meta, .drw-composer-actions {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}
.drw-cell-select { width: 300px; max-width: 34vw; }
.drw-top-meta { min-width: 0; color: var(--color-text-secondary, #6b7280); font-size: 11px; }
.drw-top-meta > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drw-scope {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--color-border, #dfe3e8);
  border-radius: 7px;
  background: var(--color-surface-muted, #f1f3f5);
}
.drw-scope button {
  min-height: 26px;
  padding: 0 9px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--color-text-secondary, #6b7280);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.drw-scope button.active { background: var(--color-surface, #fff); color: var(--color-text, #111827); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.drw-icon-btn {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--color-text-secondary, #6b7280);
  cursor: pointer;
}
.drw-icon-btn:hover { background: var(--color-surface-muted, #f1f3f5); }
.drw-icon-btn.wide { width: 34px; }
.drw-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--color-text-secondary, #6b7280);
  text-align: center;
}
.drw-empty strong { color: var(--color-text, #111827); }
.drw-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(170px, 220px) minmax(360px, 1fr) minmax(270px, 330px);
}
.drw-files, .drw-side {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--color-surface, #fff);
}
.drw-files { border-right: 1px solid var(--color-border, #dfe3e8); }
.drw-side { overflow-y: auto; border-left: 1px solid var(--color-border, #dfe3e8); }
.drw-pane-head {
  display: flex;
  min-height: 34px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 10px;
  border-bottom: 1px solid var(--color-border-subtle, #edf0f3);
}
.drw-pane-head strong { font-size: 11px; font-weight: 650; }
.drw-pane-head span { color: var(--color-text-secondary, #6b7280); font-size: 10px; }
.drw-file-list { flex: 1; min-height: 100px; overflow-y: auto; padding: 5px; }
.drw-file {
  width: 100%;
  min-height: 42px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 1px 7px;
  padding: 6px 7px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.drw-file:hover, .drw-file.active { background: var(--color-surface-muted, #f1f3f5); }
.drw-file.active { box-shadow: inset 2px 0 0 var(--color-primary, #2563eb); }
.drw-file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; font-weight: 600; }
.drw-file-dir { grid-column: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-secondary, #8a94a3); font-size: 9px; }
.drw-file-stat { grid-column: 2; grid-row: 1 / span 2; align-self: center; display: flex; gap: 4px; font-size: 9px; font-style: normal; }
.drw-file-stat em { color: #16803c; font-style: normal; }
.drw-file-stat i { color: #c4314b; font-style: normal; }
.drw-job-brief { max-height: 38%; overflow-y: auto; padding: 9px 10px 12px; border-top: 1px solid var(--color-border, #dfe3e8); }
.drw-job-brief p { margin: 7px 0; white-space: pre-wrap; color: var(--color-text-secondary, #5f6b7a); font-size: 10px; line-height: 1.55; }
.drw-job-brief ul { margin: 6px 0 0; padding-left: 16px; color: var(--color-text-secondary, #5f6b7a); font-size: 10px; line-height: 1.55; }
.drw-diff-pane { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--color-bg, #f6f7f9); }
.drw-diff-head {
  min-height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--color-border, #dfe3e8);
  background: var(--color-surface, #fff);
}
.drw-diff-file { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.drw-diff-file strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
.drw-diff-file span { color: var(--color-text-secondary, #6b7280); font-size: 10px; }
.drw-warn { color: #b45309; font-size: 10px; }
.drw-hunks { flex: 1; min-height: 0; overflow: auto; padding-bottom: 30px; }
.drw-hunk { margin: 10px 0; border-top: 1px solid var(--color-border, #dfe3e8); border-bottom: 1px solid var(--color-border, #dfe3e8); background: var(--color-surface, #fff); }
.drw-hunk-head { padding: 5px 10px; background: #eef3f8; color: #536170; font-size: 10px; }
.drw-hunk-head code { font-family: Consolas, Monaco, monospace; }
.drw-line {
  width: 100%;
  min-height: 22px;
  display: grid;
  grid-template-columns: 38px 38px 20px minmax(0, 1fr) auto;
  align-items: stretch;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-text, #1f2937);
  text-align: left;
  cursor: text;
}
.drw-line:hover { filter: brightness(.98); }
.drw-line.is-add { background: rgba(22, 128, 60, .09); }
.drw-line.is-del { background: rgba(196, 49, 75, .09); }
.drw-line.is-meta { color: var(--color-text-secondary, #6b7280); background: #f5f6f8; cursor: default; }
.drw-line.selected { box-shadow: inset 3px 0 0 var(--color-primary, #2563eb); }
.drw-ln { padding: 3px 5px; border-right: 1px solid rgba(0,0,0,.06); color: rgba(95, 107, 122, .72); font-family: Consolas, Monaco, monospace; font-size: 9px; text-align: right; user-select: none; }
.drw-sign { padding-top: 3px; text-align: center; font-family: Consolas, Monaco, monospace; font-size: 11px; user-select: none; }
.drw-line.is-add .drw-sign { color: #16803c; }
.drw-line.is-del .drw-sign { color: #c4314b; }
.drw-code { display: block; overflow-x: auto; padding: 3px 8px; white-space: pre; font-family: Consolas, Monaco, monospace; font-size: 11px; line-height: 16px; }
.drw-line-comments { align-self: center; margin-right: 6px; padding: 1px 5px; border-radius: 9px; background: color-mix(in srgb, var(--color-primary, #2563eb) 13%, transparent); color: var(--color-primary, #2563eb); font-size: 9px; }
.drw-composer { margin: 5px 8px 10px 48px; padding: 8px; border: 1px solid color-mix(in srgb, var(--color-primary, #2563eb) 28%, var(--color-border, #dfe3e8)); border-radius: 8px; background: var(--color-surface, #fff); box-shadow: 0 4px 14px rgba(0,0,0,.06); }
.drw-composer-meta { min-height: 24px; color: var(--color-text-secondary, #6b7280); font-size: 10px; }
.drw-composer-meta span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.drw-composer-meta code { color: var(--color-text, #374151); }
.drw-composer-meta button { border: 0; background: transparent; color: var(--color-text-secondary, #6b7280); cursor: pointer; }
.drw-composer textarea, .drw-batch-box textarea {
  width: 100%;
  resize: vertical;
  border: 1px solid var(--color-border, #d8dde3);
  border-radius: 6px;
  background: var(--color-surface, #fff);
  color: inherit;
  font: inherit;
  font-size: 11px;
  line-height: 1.5;
}
.drw-composer textarea { padding: 7px 8px; }
.drw-composer-actions { justify-content: space-between; margin-top: 7px; color: var(--color-text-secondary, #8a94a3); font-size: 9px; }
.drw-primary, .drw-merge-btn, .drw-link-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 0;
  font: inherit;
  cursor: pointer;
}
.drw-primary { min-height: 30px; padding: 0 10px; border-radius: 7px; background: var(--color-primary, #2563eb); color: #fff; font-size: 10px; font-weight: 600; }
.drw-primary.full { width: 100%; }
.drw-primary:disabled, .drw-merge-btn:disabled, .drw-link-btn:disabled { opacity: .48; cursor: default; }
.drw-link-btn { min-height: 26px; padding: 0 4px; background: transparent; color: var(--color-primary, #2563eb); font-size: 10px; }
.drw-side-section { border-bottom: 1px solid var(--color-border, #dfe3e8); padding-bottom: 8px; }
.drw-evidence-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  padding: 6px 8px 0;
  color: var(--color-text-secondary, #6b7280);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
}
.drw-evidence-summary span {
  padding: 1px 5px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--color-text) 4%, transparent);
  white-space: nowrap;
}
.drw-evidence-summary .is-add { color: var(--el-color-success); }
.drw-evidence-summary .is-del { color: var(--el-color-danger); }
.drw-evidence-summary .is-warn { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.drw-comments, .drw-evidence-list, .drw-checkpoints { padding: 7px 8px 0; }
.drw-verify-actions { display: flex; align-items: center; gap: 2px; }
.drw-feedback-card {
  margin: 7px 8px 0;
  padding: 8px;
  border: 1px solid var(--color-border-subtle, #e8ecf0);
  border-radius: 7px;
  background: var(--color-surface, #fff);
}
.drw-feedback-card.is-repairing, .drw-feedback-card.is-verifying, .drw-feedback-card.is-reverifying {
  border-color: color-mix(in srgb, var(--color-primary, #2563eb) 30%, var(--color-border, #dfe3e8));
  background: color-mix(in srgb, var(--color-primary, #2563eb) 4%, var(--color-surface, #fff));
}
.drw-feedback-card.is-succeeded { border-color: rgba(22, 128, 60, .28); background: rgba(22, 128, 60, .05); }
.drw-feedback-card.is-needs_human, .drw-feedback-card.is-exhausted { border-color: rgba(180, 83, 9, .28); background: rgba(180, 83, 9, .05); }
.drw-feedback-card.is-cancelled { opacity: .72; }
.drw-feedback-head { display: flex; min-height: 24px; align-items: center; gap: 6px; }
.drw-feedback-state { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; font-weight: 650; }
.drw-feedback-head small { color: var(--color-text-secondary, #6b7280); font-size: 9px; }
.drw-feedback-summary { margin: 6px 0 0; color: var(--color-text-secondary, #5f6b7a); font-size: 9px; line-height: 1.5; overflow-wrap: anywhere; }
.drw-feedback-summary.is-ok { color: #146c43; }
.drw-feedback-round {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr);
  gap: 1px 6px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--color-border-subtle, #edf0f3);
  font-size: 9px;
}
.drw-feedback-round > span { grid-row: 1 / span 2; color: var(--color-text-secondary, #6b7280); }
.drw-feedback-round strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; }
.drw-feedback-round small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-secondary, #6b7280); }
.drw-comment { padding: 8px; border: 1px solid var(--color-border-subtle, #e8ecf0); border-radius: 7px; background: var(--color-surface, #fff); }
.drw-comment + .drw-comment { margin-top: 6px; }
.drw-comment.resolved { opacity: .63; }
.drw-comment.lost { border-color: #f59e0b; }
.drw-comment header { display: flex; align-items: center; gap: 6px; color: var(--color-text-secondary, #6b7280); font-size: 9px; }
.drw-comment header code { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text, #374151); font-size: 10px; }
.drw-comment header em { color: #b45309; font-style: normal; }
.drw-comment p { margin: 6px 0; white-space: pre-wrap; font-size: 10px; line-height: 1.55; }
.drw-comment footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--color-text-secondary, #8a94a3); font-size: 9px; }
.drw-batch-box { margin: 8px 8px 0; padding-top: 8px; border-top: 1px solid var(--color-border-subtle, #e8ecf0); }
.drw-batch-box textarea { padding: 6px 7px; }
.drw-batch-box .drw-primary { margin-top: 6px; }
.drw-evidence { display: grid; grid-template-columns: 66px minmax(0, 1fr) auto; gap: 6px; align-items: center; min-height: 29px; padding: 4px 6px; border-radius: 6px; font-size: 9px; }
.drw-evidence + .drw-evidence { margin-top: 3px; }
.drw-evidence span { color: var(--color-text-secondary, #6b7280); }
.drw-evidence strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; }
.drw-evidence small { color: var(--color-text-secondary, #6b7280); }
.drw-evidence.is-passed, .drw-evidence.is-succeeded { background: rgba(22, 128, 60, .07); }
.drw-evidence.is-failed { background: rgba(196, 49, 75, .08); }
.drw-services { padding: 7px 8px 0; }
.drw-service { display: flex; min-height: 36px; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 2px; }
.drw-service + .drw-service { border-top: 1px solid var(--color-border-subtle, #edf0f3); }
.drw-service > span { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.drw-service strong { font-size: 10px; }
.drw-service small { color: var(--color-text-secondary, #8a94a3); font-size: 9px; }
.drw-service > div { display: flex; align-items: center; gap: 5px; }
.drw-service a.drw-link-btn { text-decoration: none; }
.drw-checkpoint { display: flex; min-height: 34px; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 2px; }
.drw-checkpoint + .drw-checkpoint { border-top: 1px solid var(--color-border-subtle, #edf0f3); }
.drw-checkpoint > span { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.drw-checkpoint strong { font-size: 10px; }
.drw-checkpoint small { color: var(--color-text-secondary, #8a94a3); font-size: 9px; }
.drw-decision { display: flex; flex-direction: column; gap: 9px; padding: 12px 10px 16px; }
.drw-decision > div { display: flex; flex-direction: column; gap: 3px; }
.drw-decision strong { font-size: 11px; }
.drw-decision span { color: var(--color-text-secondary, #6b7280); font-size: 9px; line-height: 1.5; }
.drw-merge-btn { min-height: 34px; border-radius: 7px; background: #146c43; color: #fff; font-size: 11px; font-weight: 650; }
.drw-small-empty { padding: 18px 12px; color: var(--color-text-secondary, #8a94a3); font-size: 10px; line-height: 1.5; text-align: center; }
.drw-small-empty.large { flex: 1; display: flex; align-items: center; justify-content: center; }
.drw-binary { flex: 1; display: flex; align-items: center; justify-content: center; color: var(--color-text-secondary, #6b7280); font-size: 11px; }
.spinning { animation: drw-spin .8s linear infinite; }
@keyframes drw-spin { to { transform: rotate(360deg); } }
/* 开发模式审查形态还会并排显示左侧 CodeSidebar（260px），
   所以断点要比纯审查台视口更早触发，避免 1024/1100 窗口出现横向挤压。 */
@media (max-width: 1180px) {
  .drw-layout { grid-template-columns: 180px minmax(0, 1fr); }
  .drw-side { grid-column: 1 / -1; max-height: 42vh; border-left: 0; border-top: 1px solid var(--color-border, #dfe3e8); }
}
@media (max-width: 820px) {
  .drw-topbar { align-items: stretch; flex-direction: column; }
  .drw-top-actions { justify-content: space-between; }
  .drw-cell-select { width: 100%; max-width: none; }
  .drw-layout { display: flex; flex-direction: column; }
  .drw-files { max-height: 25vh; border-right: 0; border-bottom: 1px solid var(--color-border, #dfe3e8); }
  .drw-diff-pane { min-height: 48vh; }
  .drw-side { max-height: none; }
  .drw-line { grid-template-columns: 32px 32px 18px minmax(0, 1fr) auto; }
  .drw-composer { margin-left: 8px; }
}
</style>
