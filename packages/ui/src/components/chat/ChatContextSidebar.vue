<template>
  <aside class="context-sidebar" data-yz-id="chat-context-sidebar" :class="{ open: contextSidebarOpen }" aria-label="任务上下文栏">
    <header class="context-sidebar-header">
      <div class="context-sidebar-title">上下文</div>
      <el-button size="small" circle @click="toggleContextSidebar" aria-label="关闭上下文栏">
        <el-icon><Close /></el-icon>
      </el-button>
    </header>

    <div class="context-sidebar-body">
      <ChatContextQuickView
        v-if="quickView"
        :view="quickView"
        @back="quickView = ''"
        @open-route="openRoute"
      />
      <template v-else>
      <!-- 工作台快捷：定时任务真实列表 + 看板/发布/审计在面板内直接查看 -->
      <section class="context-section">
        <div class="context-section-heading">
          <el-icon><Timer /></el-icon>
          <span>工作台快捷</span>
          <button
            type="button"
            class="ctx-head-action"
            title="在面板内查看全部定时任务"
            aria-label="在面板内查看全部定时任务"
            @click="quickView = 'scheduled'"
          >
            <ArrowRight :size="13" />
          </button>
        </div>
        <div v-if="scheduledLoading" class="context-empty">正在读取定时任务…</div>
        <div v-else-if="!recentScheduledTasks.length" class="context-empty">
          暂无定时任务。点右上角进入定时任务页创建。
        </div>
        <div v-else class="context-item-list">
          <button
            v-for="t in recentScheduledTasks"
            :key="t.id"
            type="button"
            class="context-item ctx-scheduled-item"
            @click="openScheduledTasks"
          >
            <span class="context-item-name">{{ t.name }}</span>
            <span class="context-item-desc">{{ scheduleLabel(t) }}</span>
          </button>
        </div>
        <div class="ctx-quick-links">
          <button type="button" @click="quickView = 'task-board'">任务看板</button>
          <button type="button" @click="quickView = 'publish-queue'">发布中心</button>
          <button type="button" @click="quickView = 'audit'">审计时间线</button>
        </div>
      </section>

      <!-- 子智能体执行详情：点右侧栏条目即可看见它干了啥（按需拉取步骤树，不进主对话 DOM） -->
      <section class="context-section">
        <ChatSubAgentPanel />
      </section>

      <section class="context-section">
        <div class="context-section-heading">
          <el-icon><Collection /></el-icon>
          <span>项目上下文</span>
          <span v-if="contextPreview" class="ctx-token-badge">≈{{ contextPreview.estimatedTokens }} tok</span>
        </div>
        <div v-if="contextLoading" class="context-empty">正在读取项目上下文…</div>
        <div v-else-if="!contextPreview" class="context-empty">切到会话后展示当前项目生效上下文</div>
        <div v-else-if="!contextPreview.space" class="context-empty">当前会话未绑定项目空间</div>
        <template v-else>
          <div class="ctx-count-row">
            <span>规则 {{ contextPreview.counts.rule }}</span>
            <span>Skill {{ contextPreview.counts.skill }}</span>
            <span>记忆 {{ contextPreview.counts.memory }}</span>
            <span>团队 {{ contextPreview.counts.team }}</span>
          </div>
          <div class="context-item-list">
            <div v-for="item in contextPreview.items.slice(0, 8)" :key="item.id" class="context-item ctx-preview-item" :title="item.summary">
              <span class="ctx-type-dot" :class="`is-${item.type}`"></span>
              <div class="context-item-copy">
                <span class="context-item-name">{{ item.title }}</span>
                <span class="context-item-desc">{{ contextTypeLabel(item.type) }} · {{ item.source }} · ≈{{ item.estimatedTokens }} tok</span>
              </div>
            </div>
          </div>
        </template>
      </section>

      <section class="context-section">
        <div class="context-section-heading">
          <el-icon><Collection /></el-icon>
          <span>知识库</span>
        </div>
        <div v-if="mountedKnowledge.length === 0" class="context-empty">还没有挂载知识库，点下方「知识库」添加</div>
        <div v-else class="context-item-list">
          <div v-for="item in mountedKnowledge" :key="item.id" class="context-item">
            <el-icon><Collection /></el-icon>
            <span class="context-item-name">{{ item.name }}</span>
          </div>
        </div>
      </section>

      <section class="context-section">
        <div class="context-section-heading">
          <el-icon><Files /></el-icon>
          <span>已挂载 Skill</span>
          <button
            type="button"
            class="ctx-head-action"
            title="追加 Skill"
            aria-label="追加 Skill"
            @click="showSkills = true"
          >
            <Plus :size="13" />
          </button>
        </div>
        <div v-if="mountedSkills.length === 0" class="context-empty">暂无已挂载 Skill</div>
        <div v-else class="context-item-list">
          <div v-for="skill in mountedSkills" :key="skill.id" class="context-item">
            <el-icon><Files /></el-icon>
            <div class="context-item-copy">
              <span class="context-item-name">{{ skill.name }}</span>
              <span class="context-item-desc">{{ skill.description }}</span>
            </div>
            <button
              v-if="taskRunning"
              type="button"
              class="ctx-item-action"
              :class="{ 'is-done': emphasizedSkillIds.has(skill.id) }"
              title="强调到当前任务"
              aria-label="强调到当前任务"
              @click="emphasizeSkill(skill.id)"
            >
              <BellRing :size="13" />
            </button>
          </div>
        </div>
      </section>

      <section v-if="taskRunning" class="context-section">
        <div class="context-section-heading">
          <BellRing :size="12" class="ctx-section-icon" />
          <span>强调约束</span>
        </div>
        <div class="ctx-emphasis-row">
          <input
            v-model="emphasisText"
            type="text"
            placeholder="输入规则或记忆重点"
            @keyup.enter="emphasizeTextContent"
          />
          <button
            type="button"
            class="ctx-head-action"
            :disabled="!emphasisText.trim() || emphasizing"
            title="下一步生效"
            aria-label="强调约束"
            @click="emphasizeTextContent"
          >
            <ArrowRight :size="13" />
          </button>
        </div>
      </section>

      <section class="context-section">
        <div class="context-section-heading">
          <el-icon><Connection /></el-icon>
          <span>已挂载工具</span>
        </div>
        <div v-if="mountedTools.length === 0" class="context-empty">暂无已挂载 MCP 工具</div>
        <div v-else class="context-item-list">
          <div v-for="tool in mountedTools" :key="tool.serverId + ':' + tool.name" class="context-item">
            <el-icon><Connection /></el-icon>
            <div class="context-item-copy">
              <span class="context-item-name">{{ tool.serverName }} / {{ tool.name }}</span>
              <span class="context-item-desc">{{ tool.description }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- ★★★ 上下文压缩（D3-转，2026-10-10）：手动压一下 + 压缩历史 -->
      <section class="context-section">
        <div class="context-section-heading">
          <el-icon><MagicStick /></el-icon>
          <span>上下文压缩</span>
          <el-button
            class="ctx-compact-btn"
            size="small"
            text
            :loading="compacting"
            :disabled="!canCompact"
            @click="onCompact"
          >立即压缩</el-button>
        </div>
        <div class="ctx-compact-hint">
          自动压缩只在接近窗口上限时触发；此处可**主动**压一次（摘要会记入下方历史，可回退）。
        </div>
        <div v-if="summaries.length === 0" class="context-empty">还没有压缩记录，对话较长时会自动生成摘要</div>
        <div v-else class="context-item-list">
          <div v-for="s in summaries" :key="s.id" class="context-item">
            <div class="context-item-copy">
              <span class="context-item-name">
                {{ s.active ? '当前生效' : '' }} 覆盖 {{ s.coveredCount }} 条
              </span>
              <span class="context-item-desc">{{ fmtTime(s.createdAt) }} · {{ s.preview }}</span>
            </div>
          </div>
        </div>
      </section>
      </template>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Close, Collection, Connection, Files, MagicStick, Timer } from '@element-plus/icons-vue';
import { ArrowRight, BellRing, Plus } from 'lucide-vue-next';
import { ElMessage } from 'element-plus';
import { useChat } from '../../composables/chat/useChat';
import { useScheduledTaskStore } from '../../stores/scheduledTask';
import ChatSubAgentPanel from './ChatSubAgentPanel.vue';
import ChatContextQuickView, { type QuickViewKey } from './ChatContextQuickView.vue';
import type { Skill } from '../../stores/skill';
import { api } from '../../api/client';

const {
  contextSidebarOpen,
  toggleContextSidebar,
  store,
  mcpStore,
  mountedSkillIds,
  skillStore,
  showSkills,
} = useChat();

const router = useRouter();
const quickView = ref<QuickViewKey | ''>('');
const scheduledStore = useScheduledTaskStore();
const scheduledLoading = computed(() => scheduledStore.loading);
const recentScheduledTasks = computed(() => scheduledStore.tasks.slice(0, 3));
function scheduleLabel(t: { cronExpr?: string | null; intervalMinutes?: number | null }): string {
  if (t.cronExpr) return `周期 ${t.cronExpr}`;
  if (t.intervalMinutes) return `每 ${t.intervalMinutes} 分钟`;
  return '单次 / 未设周期';
}
function openRoute(path: string): void {
  void router.push(path);
}
function openScheduledTasks(): void {
  openRoute('/scheduled-tasks');
}
onMounted(() => {
  void scheduledStore.loadTasks();
});

const mountedKnowledge = computed<Array<{ id: string; name: string }>>(() => []);

const mountedSkills = computed(() =>
  mountedSkillIds.value
    .map((id) => skillStore.skills.find((skill) => skill.id === id))
    .filter((skill): skill is Skill => Boolean(skill)),
);

const mountedTools = computed(() =>
  store.mountedMcpServers.flatMap((serverId) => {
    const server = mcpStore.servers.find((item) => item.id === serverId);
    const tools = mcpStore.tools[serverId] || [];
    return tools.map((tool) => ({
      serverId,
      serverName: server?.name || serverId,
      name: tool.name,
      description: tool.description || '',
    }));
  }),
);

// ── ★★★ 上下文压缩（D3-转，2026-10-10）────────────────────────────────────
const summaries = ref<Array<{ id: string; preview: string; coveredCount: number; tokens: number; createdAt: number; active: boolean }>>([]);
const compacting = ref(false);
const currentConvId = computed(() => store.currentConvId);
/** 任务运行中不提供手动压缩（与服务端的 409 防护同源，避免无谓请求） */
const canCompact = computed(() => !!currentConvId.value && !store.isConvStreaming(currentConvId.value));
const taskRunning = computed(() => !!currentConvId.value && store.isConvStreaming(currentConvId.value));
const emphasizedSkillIds = ref<Set<string>>(new Set());
const emphasisText = ref('');
const emphasizing = ref(false);
interface ContextPreviewItem {
  id: string;
  type: 'rule' | 'skill' | 'memory' | 'team';
  title: string;
  source: string;
  summary: string;
  estimatedTokens: number;
}
interface ContextPreview {
  conversationId: string;
  space: { id: string; name: string; dirs: string[] } | null;
  items: ContextPreviewItem[];
  counts: { rule: number; skill: number; memory: number; team: number };
  estimatedTokens: number;
}
const contextPreview = ref<ContextPreview | null>(null);
const contextLoading = ref(false);

async function postContextUpdate(payload: Record<string, unknown>) {
  const cid = currentConvId.value;
  if (!cid) return null;
  const res = await api.post<{ status: string; updateId?: string; duplicate?: boolean }>(
    `/runtime-context/conversations/${encodeURIComponent(cid)}/updates`,
    payload,
  );
  if ('error' in res) {
    ElMessage.error(res.error);
    return null;
  }
  return res.data;
}

async function emphasizeSkill(skillId: string) {
  if (!taskRunning.value) {
    ElMessage.info('当前没有运行中的任务');
    return;
  }
  const data = await postContextUpdate({ action: 'emphasize-skill', skillId });
  if (data?.status !== 'queued') return;
  emphasizedSkillIds.value = new Set([...emphasizedSkillIds.value, skillId]);
  ElMessage.success(data.duplicate ? '这个强调已在下一步队列中' : '已强调，下一步生效');
}

async function emphasizeTextContent() {
  const content = emphasisText.value.trim();
  if (!content || !taskRunning.value || emphasizing.value) return;
  emphasizing.value = true;
  try {
    const data = await postContextUpdate({ action: 'emphasize-text', content });
    if (data?.status !== 'queued') return;
    emphasisText.value = '';
    ElMessage.success(data.duplicate ? '这条约束已在下一步队列中' : '已强调，下一步生效');
  } finally {
    emphasizing.value = false;
  }
}

async function loadSummaries() {
  const cid = currentConvId.value;
  if (!cid) { summaries.value = []; return; }
  try {
    const r = await api.get<any>(`/conversations/${encodeURIComponent(cid)}/summaries`);
    summaries.value = Array.isArray((r as any)?.items) ? (r as any).items : [];
  } catch { summaries.value = []; }
}

async function loadContextPreview() {
  const cid = currentConvId.value;
  if (!cid) {
    contextPreview.value = null;
    return;
  }
  contextLoading.value = true;
  try {
    const res = await api.get<ContextPreview>(`/context-preview/conversations/${encodeURIComponent(cid)}`);
    if ('error' in res) {
      contextPreview.value = null;
      return;
    }
    contextPreview.value = res.data;
  } finally {
    contextLoading.value = false;
  }
}

function contextTypeLabel(type: string): string {
  const labels: Record<string, string> = { rule: '规则', skill: 'Skill', memory: '记忆', team: '团队' };
  return labels[type] || type;
}

async function onCompact() {
  if (!canCompact.value || compacting.value) return;
  compacting.value = true;
  try {
    const r = await store.compactNow();
    ElMessage[r.ok ? 'success' : 'warning'](r.msg);
    if (r.ok) await loadSummaries();   // 压完刷新历史（能立刻看到"当前生效"那条）
  } finally {
    compacting.value = false;
  }
}

/** 时间戳 → 简短可读（只用于列表展示，够用即可） */
function fmtTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 切会话 / 侧栏打开时刷新一次（数据量小，直接拉）
watch([currentConvId, () => contextSidebarOpen.value], ([cid, open]) => {
  emphasizedSkillIds.value = new Set();
  if (open && cid) {
    void loadSummaries();
    void loadContextPreview();
  }
}, { immediate: true });
</script>

<style scoped>
.context-sidebar {
  flex: 0 0 0;
  min-width: 0;
  width: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--glass-border, color-mix(in srgb, var(--color-text) 10%, transparent));
  background: var(--glass-bg, rgba(255, 255, 255, 0.72));
  backdrop-filter: var(--glass-filter, blur(14px));
  -webkit-backdrop-filter: var(--glass-filter, blur(14px));
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
  transition:
    flex-basis var(--motion-panel) var(--ease-out),
    min-width var(--motion-panel) var(--ease-out),
    width var(--motion-panel) var(--ease-out),
    opacity var(--motion-fast) var(--ease-standard);
}

.context-sidebar.open {
  flex: 0 0 var(--chat-context-w, 286px);
  min-width: var(--chat-context-w, 286px);
  width: var(--chat-context-w, 286px);
  opacity: 1;
  pointer-events: auto;
}

.context-sidebar-header {
  height: 52px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px 0 16px;
  border-bottom: 1px solid var(--glass-border, color-mix(in srgb, var(--color-text) 10%, transparent));
}

.context-sidebar-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--skin-text, var(--el-text-color-primary, #1e293b));
}

.context-sidebar-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 12px 20px;
}

.context-section + .context-section {
  margin-top: 18px;
}

.context-section-heading {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 8px;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 12px;
  font-weight: 700;
}

.context-section-heading .el-icon {
  color: var(--el-color-primary, #7c3aed);
}

.ctx-section-icon {
  color: var(--el-color-primary, #7c3aed);
}

.ctx-token-badge {
  margin-left: auto;
  color: var(--el-text-color-tertiary, #94a3b8);
  font-size: 10px;
  font-weight: 500;
}

.ctx-count-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 8px;
}

.ctx-count-row span {
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--el-fill-color-light, #f5f7fa);
  color: var(--el-text-color-secondary, #64748b);
  font-size: 10px;
}

.ctx-preview-item {
  padding: 7px 8px;
}

.ctx-type-dot {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  margin-top: 4px;
  border-radius: 50%;
  background: #94a3b8;
}

.ctx-type-dot.is-rule { background: #d97706; }
.ctx-type-dot.is-skill { background: #7c3aed; }
.ctx-type-dot.is-memory { background: #2563eb; }
.ctx-type-dot.is-team { background: #16a34a; }

.ctx-head-action,
.ctx-item-action {
  display: inline-grid;
  place-items: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--el-text-color-secondary, #64748b);
  cursor: pointer;
}

.ctx-head-action {
  width: 24px;
  height: 24px;
  margin-left: auto;
}

.ctx-head-action:hover:not(:disabled),
.ctx-item-action:hover:not(:disabled) {
  background: var(--el-fill-color, #f0f2f5);
  color: var(--el-color-primary, #7c3aed);
}

.ctx-head-action:disabled,
.ctx-item-action:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.ctx-item-action {
  width: 25px;
  height: 25px;
  flex-shrink: 0;
  margin-left: auto;
}

.ctx-item-action.is-done {
  color: var(--el-color-primary, #7c3aed);
  background: color-mix(in srgb, var(--el-color-primary, #7c3aed) 10%, transparent);
}

.ctx-emphasis-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ctx-emphasis-row input {
  min-width: 0;
  flex: 1;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--el-border-color, #d8dee7);
  border-radius: 6px;
  outline: none;
  background: var(--el-fill-color-blank, #ffffff);
  color: inherit;
  font-size: 12px;
}

.ctx-emphasis-row input:focus {
  border-color: var(--el-color-primary, #7c3aed);
}

.ctx-emphasis-row input:disabled {
  opacity: 0.55;
}

/* ★ 上下文压缩区块（D3-转）：按钮靠右、提示行与列表复用既有样式 */
.ctx-compact-btn {
  margin-left: auto;
  padding: 2px 6px;
  font-weight: 600;
}
.ctx-compact-hint {
  margin-bottom: 8px;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 11px;
  line-height: 1.5;
}

.context-item-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.ctx-scheduled-item {
  width: 100%;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  text-align: left;
  cursor: pointer;
}
.ctx-scheduled-item:hover {
  border-color: var(--color-primary);
}
.ctx-quick-links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.ctx-quick-links button {
  padding: 5px 9px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-secondary);
  font-size: 11px;
  cursor: pointer;
}
.ctx-quick-links button:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}
.context-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 10px;
  border: 1px solid var(--glass-border, color-mix(in srgb, var(--color-text) 10%, transparent));
  border-radius: 9px;
  background: var(--el-fill-color-blank, rgba(255, 255, 255, 0.66));
  color: var(--skin-text, var(--el-text-color-primary, #1e293b));
}

.context-item > .el-icon {
  flex-shrink: 0;
  margin-top: 1px;
  color: var(--el-text-color-secondary, #64748b);
}

.context-item-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.context-item-name {
  font-size: 12px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.context-item-desc {
  font-size: 11px;
  color: var(--el-text-color-secondary, #64748b);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

@media (max-width: 767px) {
  .context-sidebar {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 250;
    width: min(320px, 86vw);
    min-width: 0;
    flex-basis: auto;
    transform: translateX(100%);
    transition: transform 0.26s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s ease;
    box-shadow: -18px 0 36px color-mix(in srgb, var(--color-text) 18%, transparent);
  }

  .context-sidebar.open {
    flex-basis: auto;
    min-width: min(320px, 86vw);
    width: min(320px, 86vw);
    transform: translateX(0);
  }
}

/* ★ 过渡断点（768–1199px）：上下文栏同样改为右侧覆盖式抽屉（不挤压消息列），
   与 chat.css 中 .right-panel 的同区间抽屉化配套；>1200px 恢复常驻分栏。
   Capacitor 横屏（视口 800px+ 且 .platform-mobile 在）由下方专属分支接管，
   两处规则方向一致，仅宽度取 platform-mobile 的固定 320px。 */
@media (min-width: 768px) and (max-width: 1199px) {
  .context-sidebar {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 250;
    width: min(320px, 44vw);
    min-width: 0;
    flex-basis: auto;
    transform: translateX(100%);
    transition: transform 0.26s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s ease;
    box-shadow: -18px 0 36px color-mix(in srgb, var(--color-text) 18%, transparent);
  }

  .context-sidebar.open {
    flex-basis: auto;
    min-width: min(320px, 44vw);
    width: min(320px, 44vw);
    transform: translateX(0);
  }
}

/* ★★ 移动外壳专属样式**必须再写一份 `.platform-mobile`**。
   `@media (max-width:767px)` 按视口宽判定，而 Capacitor **横屏视口常 800px+**
   → 媒体查询不命中，但移动外壳（TabBar 由 v-if 渲染、与宽度无关）明明在。
   实测横屏 880×420：本组件回落到底态 `flex: 0 0 0; width: 0`（只有 1px 宽），
   内部文字被挤成 **22×153 的竖排单条**（「暂无已挂载知识库」等 4 处）——
   属于 ADAPTATION-NOTES 五号坑「文字竖排」+ 十四号坑「只挂媒体查询」的叠加。
   竖屏分支里的字号/间距微调不必搬过来（横屏退回桌面值可接受），
   这里只放**与屏幕方向无关、必须生效**的结构性定位。 */
.platform-mobile .context-sidebar {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 250;
  width: min(320px, 86vw);
  min-width: 0;
  flex-basis: auto;
  transform: translateX(100%);
  transition: transform 0.26s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s ease;
  box-shadow: -18px 0 36px color-mix(in srgb, var(--color-text) 18%, transparent);
}

.platform-mobile .context-sidebar.open {
  flex-basis: auto;
  min-width: min(320px, 86vw);
  width: min(320px, 86vw);
  transform: translateX(0);
}
</style>
