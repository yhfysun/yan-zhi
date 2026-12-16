<template>
  <div
    v-if="phase !== 'idle'"
    class="dz-root"
    :class="{ 'is-selecting': phase === 'selecting' }"
    data-yz-designer-eye
  >
    <template v-if="phase === 'selecting'">
      <div
        v-if="hoverRect.width > 0"
        class="dz-highlight"
        :style="{
          left: `${hoverRect.x}px`,
          top: `${hoverRect.y}px`,
          width: `${hoverRect.width}px`,
          height: `${hoverRect.height}px`,
        }"
      ></div>
      <div
        v-if="hoverLabel"
        class="dz-hover-label"
        :style="{
          left: `${Math.min(windowWidth - 260, Math.max(8, hoverRect.x))}px`,
          top: `${Math.max(8, hoverRect.y - 34)}px`,
        }"
      >
        {{ hoverLabel }}
      </div>
      <div class="dz-select-hint">
        <Crosshair :size="15" />
        <span>点击要修改的界面元素</span>
        <kbd>Esc</kbd>
      </div>
    </template>

    <div v-else class="dz-compose-backdrop" @click.self="close">
      <section class="dz-compose-panel" role="dialog" aria-modal="true" aria-label="界面改进">
        <header class="dz-panel-head">
          <div class="dz-panel-title">
            <ScanSearch :size="16" />
            <strong>界面改进</strong>
          </div>
          <div class="dz-head-actions">
            <button
              type="button"
              class="dz-history-btn"
              :class="{ active: historyOpen }"
              title="自进化提案"
              aria-label="自进化提案"
              @click="toggleHistory"
            >
              <History :size="14" />
              <span>提案</span>
            </button>
            <button type="button" class="dz-icon-btn" title="关闭" aria-label="关闭" @click="close">
              <X :size="16" />
            </button>
          </div>
        </header>

        <div class="dz-panel-body">
          <SelfEvolutionProposalPanel
            v-if="historyOpen"
            :proposals="proposals"
            :loading="proposalsLoading"
            :busy-key="proposalBusy"
            @refresh="loadProposals"
            @open="openProposalTask"
            @resume="resumeProposal"
            @verify="verifyProposal"
            @apply="applyProposal"
            @reject="rejectProposal"
          />

          <template v-else>
          <div class="dz-selected">
            <div class="dz-selected-main">
              <span class="dz-tag">{{ selectedSnapshot?.element.tag || '元素' }}</span>
              <strong>{{ selectedSnapshot?.element.text || '未读取到可见文字' }}</strong>
            </div>
            <div class="dz-selected-meta">
              <span>{{ selectedSnapshot?.page.path }}</span>
              <span v-if="selectedSnapshot?.element.selector">{{ selectedSnapshot.element.selector }}</span>
            </div>
          </div>

          <label class="dz-field">
            <span>修改要求</span>
            <textarea
              ref="requirementRef"
              v-model="requirement"
              rows="4"
              placeholder="描述要改什么"
              @keydown.ctrl.enter.prevent="sendToDevAgent"
              @keydown.meta.enter.prevent="sendToDevAgent"
            ></textarea>
          </label>

          <section class="dz-candidates">
            <div class="dz-section-title">
              <LocateFixed :size="14" />
              <span>源码候选</span>
              <span v-if="sourceRoot" class="dz-root-path">{{ sourceRoot }}</span>
            </div>
            <div v-if="locating" class="dz-state-line">
              <LoaderCircle :size="14" class="dz-spin" />
              <span>正在定位源码…</span>
            </div>
            <div v-else-if="locateError" class="dz-state-line is-error">
              <AlertTriangle :size="14" />
              <span>{{ locateError }}</span>
            </div>
            <div v-else-if="!candidates.length" class="dz-state-line">
              <span>没有直接命中。仍可发送，开发助手会继续搜索源码。</span>
            </div>
            <ol v-else class="dz-candidate-list">
              <li v-for="(item, index) in candidates" :key="`${item.file}:${item.line}`">
                <button type="button" class="dz-candidate" @click="openCandidate(item)">
                  <span class="dz-candidate-index">{{ index + 1 }}</span>
                  <span class="dz-candidate-copy">
                    <strong>{{ item.file }}:{{ item.line }}</strong>
                    <code>{{ item.preview }}</code>
                  </span>
                  <span class="dz-confidence" :class="`is-${item.confidence}`">
                    {{ confidenceLabel(item.confidence) }}
                  </span>
                </button>
              </li>
            </ol>
          </section>
          </template>
        </div>

        <footer v-if="!historyOpen" class="dz-panel-foot">
          <span class="dz-shortcut">Ctrl+Enter</span>
          <div class="dz-foot-actions">
            <button type="button" class="dz-btn" @click="close">取消</button>
            <button
              type="button"
              class="dz-btn is-primary"
              :disabled="sending || !requirement.trim()"
              @click="sendToDevAgent"
            >
              <LoaderCircle v-if="sending" :size="14" class="dz-spin" />
              <Send v-else :size="14" />
              <span>{{ sending ? '正在启动…' : '发送给开发助手' }}</span>
            </button>
          </div>
        </footer>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  AlertTriangle,
  Crosshair,
  History,
  LoaderCircle,
  LocateFixed,
  ScanSearch,
  Send,
  X,
} from 'lucide-vue-next';
import { api } from '../../api/client';
import { useCodeStore } from '../../stores/code';
import { useChatStore } from '../../stores/chat';
import { useChat } from '../../composables/chat/useChat';
import { isModeBuilt, modeRoute, setMode } from '../../stores/mode';
import {
  buildDesignerEyeSnapshot,
  describeDesignerEyeElement,
  findSelectableElementAt,
  isSensitiveDesignerEyeTarget,
  type DesignerEyeSnapshot,
  type DesignerEyeSourceCandidate,
} from '../../utils/designer-eye';
import SelfEvolutionProposalPanel from './SelfEvolutionProposalPanel.vue';

type Phase = 'idle' | 'selecting' | 'composing';

interface SelfEvolutionProposalSummary {
  id: string;
  status: string;
  title: string;
  requirement: string;
  workcellId: string | null;
  conversationId: string | null;
  error: string | null;
  updatedAt: number;
}

const router = useRouter();
const codeStore = useCodeStore();
const chatStore = useChatStore();

const phase = ref<Phase>('idle');
const hoverRect = ref({ x: 0, y: 0, width: 0, height: 0 });
const hoverLabel = ref('');
const windowWidth = ref(window.innerWidth);
const selectedSnapshot = ref<DesignerEyeSnapshot | null>(null);
const requirement = ref('');
const requirementRef = ref<HTMLTextAreaElement>();
const candidates = ref<DesignerEyeSourceCandidate[]>([]);
const sourceRoot = ref('');
const locating = ref(false);
const locateError = ref('');
const sending = ref(false);
const historyOpen = ref(false);
const proposals = ref<SelfEvolutionProposalSummary[]>([]);
const proposalsLoading = ref(false);
const proposalBusy = ref('');

function updateWindowWidth() {
  windowWidth.value = window.innerWidth;
}

function addSelectionListeners() {
  document.addEventListener('pointermove', onPointerMove, true);
  document.addEventListener('pointerdown', blockSelectionPointer, true);
  document.addEventListener('pointerup', onPickPointer, true);
}

function removeSelectionListeners() {
  document.removeEventListener('pointermove', onPointerMove, true);
  document.removeEventListener('pointerdown', blockSelectionPointer, true);
  document.removeEventListener('pointerup', onPickPointer, true);
}

function openPicker() {
  if (document.documentElement.classList.contains('yz-learning-study')) {
    ElMessage.info('学习沉浸中不启动界面圈选');
    return;
  }
  removeSelectionListeners();
  historyOpen.value = false;
  selectedSnapshot.value = null;
  candidates.value = [];
  sourceRoot.value = '';
  locateError.value = '';
  requirement.value = '';
  hoverLabel.value = '';
  phase.value = 'selecting';
  addSelectionListeners();
}

function close() {
  removeSelectionListeners();
  phase.value = 'idle';
  hoverLabel.value = '';
  historyOpen.value = false;
  locatersCloseReset();
}

function locatersCloseReset() {
  locating.value = false;
  sending.value = false;
}

function blockSelectionPointer(event: PointerEvent) {
  if (phase.value !== 'selecting') return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
}

function onPointerMove(event: PointerEvent) {
  if (phase.value !== 'selecting') return;
  const el = findSelectableElementAt(event.clientX, event.clientY);
  if (!el) {
    hoverLabel.value = '';
    return;
  }
  const rect = el.getBoundingClientRect();
  hoverRect.value = {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
  if (!isSensitiveDesignerEyeTarget(el)) {
    hoverLabel.value = describeDesignerEyeElement(el);
  } else {
    hoverLabel.value = '敏感输入区域';
  }
}

function onPickPointer(event: PointerEvent) {
  if (phase.value !== 'selecting') return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  const el = findSelectableElementAt(event.clientX, event.clientY);
  if (!el) return;
  if (isSensitiveDesignerEyeTarget(el)) {
    ElMessage.warning('这个区域包含密码或敏感输入，不会采集内容');
    return;
  }
  selectedSnapshot.value = buildDesignerEyeSnapshot(el);
  removeSelectionListeners();
  phase.value = 'composing';
  void nextTick(() => requirementRef.value?.focus());
  void locateSources();
}

async function locateSources() {
  const snapshot = selectedSnapshot.value;
  if (!snapshot) return;
  locating.value = true;
  locateError.value = '';
  try {
    const res = await api.post<{
      sourceRoot: string;
      candidates: DesignerEyeSourceCandidate[];
    }>('/self-evolution/locate', { snapshot });
    if ('error' in res) {
      locateError.value = res.error;
      candidates.value = [];
      return;
    }
    sourceRoot.value = res.data.sourceRoot || '';
    candidates.value = res.data.candidates || [];
  } catch (error) {
    locateError.value = error instanceof Error ? error.message : String(error);
  } finally {
    locating.value = false;
  }
}

function confidenceLabel(level: DesignerEyeSourceCandidate['confidence']): string {
  if (level === 'high') return '高';
  if (level === 'medium') return '中';
  return '低';
}

function openCandidate(item: DesignerEyeSourceCandidate) {
  const target = `${item.file}:${item.line}`;
  void navigator.clipboard?.writeText?.(target).then(() => {
    ElMessage.success(`已复制 ${target}`);
  }).catch(() => {});
}

async function waitFor(check: () => boolean, timeoutMs = 2500): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return true;
    await new Promise((resolve) => window.setTimeout(resolve, 40));
  }
  return check();
}

async function toggleHistory() {
  historyOpen.value = !historyOpen.value;
  if (historyOpen.value) await loadProposals();
}

async function loadProposals() {
  proposalsLoading.value = true;
  try {
    const res = await api.get<SelfEvolutionProposalSummary[]>('/self-evolution/proposals');
    if ('error' in res) {
      ElMessage.error(res.error);
      return;
    }
    proposals.value = Array.isArray(res.data) ? res.data : [];
  } finally {
    proposalsLoading.value = false;
  }
}

async function openPreparedConversation(
  prepared: {
    conversation: { id: string };
    space: { id: string; dirPath: string };
    prompt: string;
  },
  autoSend: boolean,
) {
  codeStore.setProjectDir(prepared.space.dirPath);
  codeStore.setProjectSpaceId(prepared.space.id);
  if (!isModeBuilt('dev')) {
    throw new Error('当前构建未包含开发模式，无法进入隔离工作区');
  }
  setMode('dev');
  await router.push(modeRoute('dev'));
  await waitFor(() => !!document.querySelector('.code-page'));
  await new Promise((resolve) => window.setTimeout(resolve, 180));
  await chatStore.loadConversations();
  const chat = useChat();
  await chat.selectConv(prepared.conversation.id);
  if (autoSend) {
    chatStore.pendingPrefill = prepared.prompt;
    chatStore.petAutoSend = true;
  }
}

async function prepareAndOpenProposal(proposal: SelfEvolutionProposalSummary, autoSend: boolean) {
  const res = await api.post<{
    conversation: { id: string };
    space: { id: string; dirPath: string };
    prompt: string;
  }>(`/self-evolution/proposals/${encodeURIComponent(proposal.id)}/prepare`, {});
  if ('error' in res) throw new Error(res.error);
  await openPreparedConversation(res.data, autoSend);
}

async function openProposalTask(proposal: SelfEvolutionProposalSummary) {
  proposalBusy.value = proposal.id;
  try {
    await prepareAndOpenProposal(proposal, false);
    close();
  } catch (error) {
    ElMessage.error(`打开任务失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    proposalBusy.value = '';
  }
}

async function resumeProposal(proposal: SelfEvolutionProposalSummary) {
  proposalBusy.value = proposal.id;
  try {
    await prepareAndOpenProposal(proposal, !proposal.conversationId);
    close();
    ElMessage.success(proposal.conversationId ? '已打开隔离任务' : '已在隔离 Workcell 启动自迭代任务');
  } catch (error) {
    ElMessage.error(`启动失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    proposalBusy.value = '';
  }
}

async function verifyProposal(proposal: SelfEvolutionProposalSummary) {
  proposalBusy.value = proposal.id;
  try {
    const res = await api.post<{ verification: { ok?: boolean }; proposal: SelfEvolutionProposalSummary }>(
      `/self-evolution/proposals/${encodeURIComponent(proposal.id)}/verify`,
      {},
    );
    if ('error' in res) {
      ElMessage.error(res.error);
      return;
    }
    ElMessage[res.data.verification?.ok ? 'success' : 'warning'](
      res.data.verification?.ok ? '验证通过，可以应用' : '验证未通过，查看提案详情',
    );
    await loadProposals();
  } finally {
    proposalBusy.value = '';
  }
}

async function applyProposal(proposal: SelfEvolutionProposalSummary) {
  try {
    await ElMessageBox.confirm(
      '将把隔离 Workcell 的补丁应用到当前源码目录。应用前已通过验证，但仍建议确认当前仓库没有同文件未提交改动。',
      '应用自进化改动',
      { type: 'warning', confirmButtonText: '应用补丁', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  proposalBusy.value = proposal.id;
  try {
    const res = await api.post(`/self-evolution/proposals/${encodeURIComponent(proposal.id)}/apply`, {});
    if ('error' in res) {
      ElMessage.error(res.error);
      return;
    }
    ElMessage.success('补丁已应用到源码目录');
    await loadProposals();
  } finally {
    proposalBusy.value = '';
  }
}

async function rejectProposal(proposal: SelfEvolutionProposalSummary) {
  try {
    await ElMessageBox.confirm('放弃后会清理隔离 Workcell；已保留提案记录。', '放弃提案', {
      type: 'warning',
      confirmButtonText: '放弃并清理',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  proposalBusy.value = proposal.id;
  try {
    const res = await api.post(`/self-evolution/proposals/${encodeURIComponent(proposal.id)}/reject`, { cleanup: true });
    if ('error' in res) {
      ElMessage.error(res.error);
      return;
    }
    ElMessage.success('提案已放弃，隔离工作区已清理');
    await loadProposals();
  } finally {
    proposalBusy.value = '';
  }
}

async function sendToDevAgent() {
  const snapshot = selectedSnapshot.value;
  const text = requirement.value.trim();
  if (!snapshot || !text || sending.value) return;
  sending.value = true;
  try {
    const created = await api.post<SelfEvolutionProposalSummary>('/self-evolution/proposals', {
      snapshot,
      requirement: text,
      kind: 'ui',
    });
    if ('error' in created) {
      ElMessage.error(created.error);
      return;
    }
    await prepareAndOpenProposal(created.data, true);
    close();
    ElMessage.success('已创建提案，并在隔离 Workcell 启动自迭代任务');
  } catch (error) {
    ElMessage.error(`启动失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    sending.value = false;
  }
}

function onGlobalKeydown(event: KeyboardEvent) {
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && event.shiftKey && event.key.toLowerCase() === 'e') {
    event.preventDefault();
    event.stopPropagation();
    if (phase.value === 'idle') openPicker();
    else close();
    return;
  }
  if (event.key === 'Escape' && phase.value !== 'idle') {
    event.preventDefault();
    event.stopPropagation();
    close();
  }
}

function onOpenEvent() {
  openPicker();
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown, true);
  window.addEventListener('resize', updateWindowWidth);
  window.addEventListener('yz:open-designer-eye', onOpenEvent);
  (window as any).__yzOpenDesignerEye = openPicker;
});

onUnmounted(() => {
  removeSelectionListeners();
  window.removeEventListener('keydown', onGlobalKeydown, true);
  window.removeEventListener('resize', updateWindowWidth);
  window.removeEventListener('yz:open-designer-eye', onOpenEvent);
  if ((window as any).__yzOpenDesignerEye === openPicker) {
    delete (window as any).__yzOpenDesignerEye;
  }
});
</script>

<style scoped>
.dz-root {
  position: fixed;
  inset: 0;
  z-index: 6000;
  font-family: var(--font-body, inherit);
}

.dz-root.is-selecting {
  pointer-events: none;
  background: rgba(8, 12, 18, 0.08);
}

.dz-highlight {
  position: fixed;
  border: 2px solid var(--el-color-primary, #d84a2b);
  background: color-mix(in srgb, var(--el-color-primary, #d84a2b) 12%, transparent);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.85), 0 4px 18px rgba(0, 0, 0, 0.18);
  border-radius: 3px;
  pointer-events: none;
  transition: left 45ms linear, top 45ms linear, width 45ms linear, height 45ms linear;
}

.dz-hover-label {
  position: fixed;
  max-width: 360px;
  padding: 5px 8px;
  border-radius: 5px;
  background: #1f2937;
  color: #f8fafc;
  font-size: 11px;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
}

.dz-select-hint {
  position: fixed;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 999px;
  background: rgba(17, 24, 39, 0.92);
  color: #f8fafc;
  font-size: 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
  pointer-events: none;
}

.dz-select-hint kbd {
  padding: 1px 5px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 4px;
  font-size: 10px;
  color: #cbd5e1;
}

.dz-compose-backdrop {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(8, 12, 18, 0.36);
  backdrop-filter: blur(2px);
}

.dz-compose-panel {
  width: min(720px, 100%);
  max-height: min(86vh, 760px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--el-color-primary, #d84a2b) 18%, var(--el-border-color, #d8dee7));
  border-radius: 10px;
  background: var(--el-bg-color-overlay, #ffffff);
  color: var(--el-text-color-primary, #1f2937);
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.28);
}

.dz-panel-head,
.dz-panel-foot {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--el-border-color-lighter, #ebeef5);
}

.dz-panel-foot {
  border-top: 1px solid var(--el-border-color-lighter, #ebeef5);
  border-bottom: 0;
}

.dz-panel-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}

.dz-head-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.dz-history-btn {
  height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 11px;
  cursor: pointer;
}

.dz-history-btn:hover,
.dz-history-btn.active {
  background: var(--el-fill-color-light, #f5f7fa);
  color: var(--el-color-primary, #d84a2b);
}

.dz-icon-btn {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--el-text-color-secondary, #64748b);
  cursor: pointer;
}

.dz-icon-btn:hover {
  background: var(--el-fill-color-light, #f5f7fa);
}

.dz-panel-body {
  min-height: 0;
  overflow-y: auto;
  padding: 14px;
}

.dz-selected {
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter, #ebeef5);
  border-radius: 7px;
  background: var(--el-fill-color-lighter, #fafafa);
}

.dz-selected-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 13px;
}

.dz-selected-main strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.dz-tag {
  flex-shrink: 0;
  padding: 2px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--el-color-primary, #d84a2b) 12%, transparent);
  color: var(--el-color-primary, #d84a2b);
  font: 600 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
}

.dz-selected-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 6px;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 11px;
  line-height: 1.45;
  word-break: break-all;
}

.dz-field {
  display: grid;
  gap: 6px;
  margin-top: 14px;
  font-size: 12px;
  font-weight: 600;
}

.dz-field textarea {
  width: 100%;
  min-height: 96px;
  resize: vertical;
  padding: 9px 10px;
  border: 1px solid var(--el-border-color, #d8dee7);
  border-radius: 7px;
  outline: none;
  background: var(--el-fill-color-blank, #ffffff);
  color: inherit;
  font: 13px/1.55 var(--font-body, inherit);
}

.dz-field textarea:focus {
  border-color: var(--el-color-primary, #d84a2b);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--el-color-primary, #d84a2b) 16%, transparent);
}

.dz-candidates {
  margin-top: 14px;
}

.dz-section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 7px;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 12px;
  font-weight: 600;
}

.dz-root-path {
  margin-left: auto;
  max-width: 60%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
  font-weight: 400;
}

.dz-state-line {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 0;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 12px;
}

.dz-state-line.is-error {
  color: var(--el-color-warning, #b45309);
}

.dz-candidate-list {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dz-candidate {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 9px;
  border: 1px solid var(--el-border-color-lighter, #ebeef5);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.dz-candidate:hover {
  border-color: color-mix(in srgb, var(--el-color-primary, #d84a2b) 36%, var(--el-border-color, #d8dee7));
  background: var(--el-fill-color-lighter, #fafafa);
}

.dz-candidate-index {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--el-fill-color, #f0f2f5);
  color: var(--el-text-color-secondary, #64748b);
  font-size: 10px;
}

.dz-candidate-copy {
  min-width: 0;
  flex: 1;
  display: grid;
  gap: 3px;
}

.dz-candidate-copy strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  font-weight: 600;
}

.dz-candidate-copy code {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 10.5px;
}

.dz-confidence {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  background: var(--el-fill-color, #f0f2f5);
}

.dz-confidence.is-high {
  color: #15803d;
  background: #dcfce7;
}

.dz-confidence.is-medium {
  color: #a16207;
  background: #fef3c7;
}

.dz-shortcut {
  color: var(--el-text-color-secondary, #64748b);
  font-size: 10px;
}

.dz-foot-actions {
  display: flex;
  gap: 8px;
}

.dz-btn {
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 12px;
  border: 1px solid var(--el-border-color, #d8dee7);
  border-radius: 6px;
  background: var(--el-fill-color-blank, #ffffff);
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}

.dz-btn.is-primary {
  border-color: var(--el-color-primary, #d84a2b);
  background: var(--el-color-primary, #d84a2b);
  color: #ffffff;
  font-weight: 600;
}

.dz-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.dz-spin {
  animation: dz-spin 0.8s linear infinite;
}

@keyframes dz-spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 600px) {
  .dz-compose-backdrop {
    padding: 10px;
    align-items: end;
  }
  .dz-compose-panel {
    max-height: 90vh;
  }
  .dz-shortcut,
  .dz-root-path {
    display: none;
  }
  .dz-select-hint {
    max-width: calc(100vw - 24px);
  }
}
</style>
