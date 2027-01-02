<!-- MobileHome.vue — 移动端首页「智能体指挥台」（2027-01-02）
     运行中智能体数量 + 任务列表（待确认/运行中/最近） + 自动派活（自动选模式与主智能体）。
     只在移动端壳的「工作」Tab 进入；点击任务进对话；发布后走真实任务链路（非演示数据）。 -->
<template>
  <div class="mh-page" data-yz-id="mobile-home">
    <header class="mh-head">
      <div class="mh-head-title">
        <h1>指挥台</h1>
        <p>{{ runningCount ? `${runningCount} 个智能体正在干活` : '智能体待命中，等你派活' }}</p>
      </div>
      <button type="button" class="mh-icon-btn" aria-label="刷新任务" title="刷新任务" @click="refresh">
        <el-icon :size="16"><Refresh /></el-icon>
      </button>
    </header>

    <div class="mh-scroll">
      <!-- 3D 园区主入口：移动端大厦 / 星系核心视图直达 -->
      <section class="mh-worlds" aria-label="3D 园区">
        <button type="button" class="mh-world is-tower" @click="openWorld('/tower')">
          <span class="mh-world-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 21V7l8-4 8 4v14" /><path d="M9 21v-6h6v6" /><path d="M8 10h.01M12 10h.01M16 10h.01" />
            </svg>
          </span>
          <span class="mh-world-txt">
            <b>大厦园区</b>
            <small>可拖动旋转 / 双指缩放</small>
          </span>
          <el-icon :size="14"><ArrowRight /></el-icon>
        </button>
        <button type="button" class="mh-world is-nebula" @click="openWorld('/nebula')">
          <span class="mh-world-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3.2" /><ellipse cx="12" cy="12" rx="9.5" ry="4.2" transform="rotate(-24 12 12)" /><circle cx="19" cy="8" r="1" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <span class="mh-world-txt">
            <b>星系办公</b>
            <small>模式星云 · 可缩放旋转</small>
          </span>
          <el-icon :size="14"><ArrowRight /></el-icon>
        </button>
      </section>

      <!-- 状态总览 -->
      <section class="mh-hero" aria-label="智能体运行概览">
        <div class="mh-hero-main">
          <span class="mh-hero-num">{{ runningCount }}</span>
          <span class="mh-hero-label">运行中智能体</span>
        </div>
        <div class="mh-hero-stats">
          <div><b>{{ waitingCount }}</b><span>待你确认</span></div>
          <div><b>{{ activeModeCount }}</b><span>涉及模式</span></div>
          <div><b>{{ recentTasks.length }}</b><span>任务</span></div>
        </div>
      </section>

      <!-- 待确认提醒 -->
      <section v-if="waitingTasks.length" class="mh-wait-card" aria-label="待确认任务">
        <div class="mh-sec-head">
          <b>待你确认</b><span>{{ waitingTasks.length }} 件</span>
        </div>
        <button
          v-for="t in waitingTasks.slice(0, 3)"
          :key="t.id"
          type="button"
          class="mh-row is-wait"
          @click="openTask(t.id)"
        >
          <span class="mh-dot amber"></span>
          <span class="mh-row-main">
            <b>{{ t.title || '未命名任务' }}</b>
            <small>{{ t.modeShort }} · {{ t.agentRole }}</small>
          </span>
          <span class="mh-row-status amber">待确认</span>
          <el-icon :size="13"><ArrowRight /></el-icon>
        </button>
      </section>

      <!-- 自动派活 -->
      <section class="mh-dispatch" aria-label="自动派活">
        <textarea
          v-model="dispatchText"
          rows="3"
          class="mh-input"
          placeholder="让 AI 做什么？例如：帮我整理今天的会议纪要、剪一条 30 秒口播视频…"
          aria-label="描述要派给智能体的任务"
          @keydown.enter.exact.prevent="submitDispatch"
        ></textarea>
        <div class="mh-pick-row">
          <button type="button" class="mh-pick-chip" :title="`自动选择：${pick.modeShort} · ${pick.agentRole}（点击可改）`" @click="pickerOpen = true">
            <span class="mh-pick-tag">自动指派</span>
            <b>{{ pick.modeShort }}</b>
            <span class="mh-pick-agent">{{ pick.agentRole }}</span>
            <el-icon :size="12"><ArrowDown /></el-icon>
          </button>
          <button type="button" class="mh-send-btn" :disabled="!dispatchText.trim() || sending" @click="submitDispatch">
            <el-icon v-if="!sending" :size="14"><Promotion /></el-icon>
            <span>{{ sending ? '发布中…' : '发布任务' }}</span>
          </button>
        </div>
        <p class="mh-dispatch-hint">自动选择对应模式与智能体，发布后直接开始执行；可在左侧标签手动改。</p>
      </section>

      <!-- 运行中 / 最近任务 -->
      <section class="mh-tasks" aria-label="任务列表">
        <div class="mh-sec-head">
          <b>任务</b>
          <span>{{ recentTasks.length ? `共 ${recentTasks.length} 个` : '' }}</span>
        </div>
        <div v-if="!recentTasks.length" class="mh-empty">
          <p>还没有任务</p>
          <small>在上面输入一句话，自动派给最合适的智能体</small>
        </div>
        <button
          v-for="t in recentTasks"
          :key="t.id"
          type="button"
          class="mh-row"
          :class="{ 'is-run': t.status === 'running' }"
          @click="openTask(t.id)"
        >
          <span class="mh-dot" :class="t.status"></span>
          <span class="mh-row-main">
            <b>{{ t.title || '未命名任务' }}</b>
            <small>{{ t.modeShort }} · {{ t.agentRole }} · {{ formatTime(t.updatedAt || t.createdAt) }}</small>
          </span>
          <span class="mh-row-status" :class="t.status">{{ statusLabel[t.status] }}</span>
        </button>
      </section>
    </div>

    <!-- 手动改模式底部弹层 -->
    <div v-if="pickerOpen" class="mh-sheet-mask" @click.self="pickerOpen = false">
      <section class="mh-sheet" role="dialog" aria-modal="true" aria-label="选择模式">
        <header>
          <b>选择模式</b>
          <button type="button" aria-label="关闭" @click="pickerOpen = false">✕</button>
        </header>
        <p class="mh-sheet-tip">不选则按任务内容自动判断</p>
        <div class="mh-sheet-list">
          <button
            v-for="m in allModes"
            :key="m.key"
            type="button"
            class="mh-mode-opt"
            :class="{ on: manualMode === m.key }"
            @click="chooseMode(m.key)"
          >
            <b>{{ m.short }}</b>
            <small>{{ m.desc }}</small>
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { ArrowDown, ArrowRight, Promotion, Refresh } from '@element-plus/icons-vue';
import { useChat } from '../composables/chat/useChat';
import { ALL_WORKFORCE_MODES } from '../utils/workforce-modes';
import { workforceRoleLabel } from '../utils/workforce-runtime';
import { inferMobileTaskMode, isWorkforceModeKey } from '../utils/mobile-dispatch';
import { setForm, setMode } from '../stores/mode';

const router = useRouter();
const chat = useChat();
const store = chat.store;

const dispatchText = ref('');
const sending = ref(false);
const manualMode = ref('');
const pickerOpen = ref(false);
const allModes = ALL_WORKFORCE_MODES;

const conversations = computed(() => [...(store?.conversations || [])]
  .filter((t) => !t.archivedAt && !t.deletedAt && t.source !== 'browser-page')
  .sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0)));

const runningIds = computed(() => store?.runningConvIds || new Set<string>());
const waitingIds = computed(() => new Set(conversations.value.filter((t) => (
  !runningIds.value.has(t.id)
  && (t.taskPlan?.steps || []).some((s) => ['waiting', 'pending', 'blocked', 'paused'].includes(String(s.status)))
)).map((t) => t.id)));

const modeMeta = (modeKey: string | null | undefined) =>
  ALL_WORKFORCE_MODES.find((m) => m.key === (modeKey || 'office')) || ALL_WORKFORCE_MODES.find((m) => m.key === 'office');
const modeShortOf = (modeKey: string | null | undefined) => modeMeta(modeKey)?.short || '办公模式';
const agentRoleOf = (modeKey: string | null | undefined, agentId?: string | null) => workforceRoleLabel(modeKey || 'office', agentId || null);

const recentTasks = computed(() => conversations.value.slice(0, 40).map((t) => ({
  id: t.id,
  title: t.title || '',
  updatedAt: t.updatedAt,
  createdAt: t.createdAt,
  modeShort: modeShortOf(t.mode),
  agentRole: agentRoleOf(t.mode, t.agentId),
  status: (runningIds.value.has(t.id) ? 'running' : waitingIds.value.has(t.id) ? 'waiting' : 'done') as 'running' | 'waiting' | 'done',
})));
const waitingTasks = computed(() => recentTasks.value.filter((t) => t.status === 'waiting'));
const waitingCount = computed(() => waitingTasks.value.length);
const runningCount = computed(() => recentTasks.value.filter((t) => t.status === 'running').length);
const activeModeCount = computed(() => new Set(recentTasks.value.filter((t) => t.status !== 'done').map((t) => t.modeShort)).size);
const statusLabel = { running: '运行中', waiting: '待确认', done: '已完成' } as const;

const pick = computed(() => {
  const text = dispatchText.value;
  const modeKey = manualMode.value || inferMobileTaskMode(text);
  const meta = ALL_WORKFORCE_MODES.find((m) => m.key === modeKey) || ALL_WORKFORCE_MODES.find((m) => m.key === 'office');
  return {
    modeKey,
    modeShort: meta?.short || '办公模式',
    agentRole: workforceRoleLabel(modeKey),
  };
});

function chooseMode(modeKey: string) {
  manualMode.value = isWorkforceModeKey(modeKey) ? modeKey : '';
  pickerOpen.value = false;
}
function openTask(id: string) {
  void router.push(`/chat/${id}`);
}
function openWorld(path: string) {
  void router.push(path);
}
function formatTime(ts: unknown): string {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n < 1e12 ? n * 1000 : n);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
async function refresh() {
  try {
    await (store as any)?.loadConversations?.();
    ElMessage.success('任务已刷新');
  } catch { /* 静默 */ }
}
async function submitDispatch() {
  const text = dispatchText.value.trim();
  if (!text || sending.value) return;
  sending.value = true;
  try {
    const modeKey = pick.value.modeKey;
    setMode(modeKey as any);
    setForm(modeKey as any, 'work');
    await chat.startNewChat();
    if (chat.store) {
      chat.store.petAutoSend = true;
      chat.store.prefillInput(text);
    }
    dispatchText.value = '';
    manualMode.value = '';
    await router.push('/chat');
  } catch (e: any) {
    ElMessage.error(e?.message || '发布任务失败');
  } finally {
    sending.value = false;
  }
}

onMounted(() => {
  void (store as any)?.loadConversations?.();
});
</script>

<style scoped>
.mh-page {
  display: flex; flex-direction: column; height: 100%; min-height: 0;
  background: var(--color-bg); color: var(--color-text);
  padding-top: env(safe-area-inset-top, 0px);
}
.mh-head {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 14px 8px; flex-shrink: 0;
}
.mh-head-title { flex: 1; min-width: 0; }
.mh-head-title h1 { margin: 0; font-size: 16px; font-weight: 600; line-height: 1.3; letter-spacing: -.01em; }
.mh-head-title p { margin: 2px 0 0; font-size: 11.5px; color: var(--color-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mh-icon-btn {
  width: 36px; height: 36px; flex: none; border: 0; border-radius: 10px;
  background: var(--color-surface); color: var(--color-text-secondary);
  display: inline-flex; align-items: center; justify-content: center;
}
.mh-icon-btn:active { background: var(--color-surface-hover, var(--color-bg-secondary)); }

.mh-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 2px 12px 20px; display: flex; flex-direction: column; gap: 10px; }

/* 3D 园区入口：大厦 / 星系（移动端核心视图直达） */
.mh-worlds { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.mh-world {
  min-width: 0; display: flex; align-items: center; gap: 8px;
  padding: 10px 8px 10px 10px; border-radius: 12px;
  border: 1px solid var(--color-border-light, var(--color-border));
  background: var(--color-surface); color: var(--color-text);
  text-align: left; cursor: pointer;
  box-shadow: 0 1px 2px color-mix(in srgb, var(--color-text) 6%, transparent);
}
.mh-world.is-tower {
  background: linear-gradient(135deg, color-mix(in srgb, var(--color-primary) 14%, var(--color-surface)), var(--color-surface));
  border-color: color-mix(in srgb, var(--color-primary) 30%, var(--color-border));
}
.mh-world.is-nebula {
  background: linear-gradient(135deg, color-mix(in srgb, var(--color-warning, rgb(217, 119, 6)) 12%, var(--color-surface)), var(--color-surface));
  border-color: color-mix(in srgb, var(--color-warning, rgb(217, 119, 6)) 30%, var(--color-border));
}
.mh-world:active { transform: scale(.98); }
.mh-world-ico {
  width: 32px; height: 32px; flex: none; border-radius: 9px;
  display: grid; place-items: center;
  background: color-mix(in srgb, var(--color-primary) 16%, transparent);
  color: var(--color-primary);
}
.mh-world.is-nebula .mh-world-ico {
  background: color-mix(in srgb, var(--color-warning, rgb(217, 119, 6)) 16%, transparent);
  color: color-mix(in srgb, var(--color-warning, rgb(217, 119, 6)) 82%, var(--color-text));
}
.mh-world-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.mh-world-txt b { font-size: 13px; font-weight: 600; white-space: nowrap; }
.mh-world-txt small { font-size: 9.5px; color: var(--color-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mh-world > .el-icon { flex: none; color: var(--color-text-tertiary); }

.mh-hero {
  display: flex; align-items: stretch; gap: 10px;
  padding: 14px; border-radius: 14px;
  background: var(--color-surface);
  border: 1px solid var(--color-border-light, var(--color-border));
}
.mh-hero-main { display: flex; flex-direction: column; justify-content: center; min-width: 110px; padding-right: 12px; border-right: 1px solid var(--color-border-light, var(--color-border)); }
.mh-hero-num { font-size: 30px; font-weight: 700; line-height: 1.05; color: var(--color-primary); font-variant-numeric: tabular-nums; }
.mh-hero-label { margin-top: 4px; font-size: 11.5px; color: var(--color-text-secondary); }
.mh-hero-stats { flex: 1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; align-items: center; }
.mh-hero-stats div { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.mh-hero-stats b { font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
.mh-hero-stats span { font-size: 10px; color: var(--color-text-secondary); white-space: nowrap; }

.mh-sec-head { display: flex; align-items: baseline; gap: 6px; padding: 2px 2px 6px; }
.mh-sec-head b { font-size: 12.5px; font-weight: 600; }
.mh-sec-head span { font-size: 11px; color: var(--color-text-secondary); }

.mh-wait-card, .mh-dispatch, .mh-tasks {
  background: var(--color-surface); border: 1px solid var(--color-border-light, var(--color-border));
  border-radius: 14px; padding: 10px;
}
.mh-wait-card { border-color: color-mix(in srgb, var(--color-warning, rgb(217, 119, 6)) 38%, transparent); background: color-mix(in srgb, var(--color-warning, rgb(217, 119, 6)) 7%, var(--color-surface)); }

.mh-dispatch { padding: 10px; }
.mh-input {
  width: 100%; box-sizing: border-box; resize: none; border: 1px solid transparent;
  border-radius: 10px; padding: 9px 10px; font: inherit; font-size: 13px; line-height: 1.5;
  background: var(--color-bg-secondary, var(--color-bg)); color: var(--color-text);
  outline: none;
}
.mh-input::placeholder { color: var(--color-text-secondary); opacity: .85; }
.mh-input:focus { border-color: color-mix(in srgb, var(--color-primary) 45%, transparent); background: var(--color-surface); }
.mh-pick-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.mh-pick-chip {
  flex: 1; min-width: 0; height: 36px; padding: 0 9px;
  display: inline-flex; align-items: center; gap: 5px;
  border: 1px solid var(--color-border-light, var(--color-border)); border-radius: 10px;
  background: var(--color-bg-secondary, var(--color-bg)); color: var(--color-text);
  font-size: 11.5px; text-align: left; overflow: hidden;
}
.mh-pick-tag { flex: none; font-size: 10px; padding: 1px 5px; border-radius: 5px; background: color-mix(in srgb, var(--color-primary) 12%, transparent); color: var(--color-primary); font-weight: 600; }
.mh-pick-chip b { font-weight: 600; white-space: nowrap; }
.mh-pick-agent { flex: 1; min-width: 0; color: var(--color-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mh-send-btn {
  flex: none; height: 36px; padding: 0 14px; border: 0; border-radius: 10px;
  display: inline-flex; align-items: center; gap: 5px;
  background: var(--color-primary); color: rgb(255, 255, 255);
  font-size: 12.5px; font-weight: 600;
}
.mh-send-btn:disabled { opacity: .45; }
.mh-dispatch-hint { margin: 6px 2px 0; font-size: 10.5px; color: var(--color-text-secondary); line-height: 1.45; }

.mh-row {
  width: 100%; min-height: 48px; padding: 8px 8px; border: 0; border-radius: 10px;
  display: flex; align-items: center; gap: 9px; text-align: left;
  background: transparent; color: var(--color-text);
}
.mh-row:active { background: var(--color-surface-hover, var(--color-bg-secondary)); }
.mh-row.is-wait { background: color-mix(in srgb, var(--color-warning, rgb(217, 119, 6)) 6%, transparent); }
.mh-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--color-text-secondary); opacity: .55; }
.mh-dot.running { background: var(--color-primary); opacity: 1; box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 16%, transparent); }
.mh-dot.waiting { background: var(--color-warning, rgb(217, 119, 6)); opacity: 1; }
.mh-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.mh-row-main b { font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mh-row-main small { font-size: 10.5px; color: var(--color-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mh-row-status { flex: none; font-size: 10.5px; color: var(--color-text-secondary); white-space: nowrap; }
.mh-row-status.running { color: var(--color-primary); font-weight: 600; }
.mh-row-status.waiting, .mh-row-status.amber { color: color-mix(in srgb, var(--color-warning, rgb(217, 119, 6)) 85%, var(--color-text)); font-weight: 600; }
.mh-empty { padding: 22px 10px; text-align: center; color: var(--color-text-secondary); }
.mh-empty p { margin: 0; font-size: 13px; }
.mh-empty small { display: block; margin-top: 4px; font-size: 11px; }

.mh-sheet-mask { position: fixed; inset: 0; z-index: 80; background: rgba(0, 0, 0, .35); display: flex; align-items: flex-end; }
.mh-sheet {
  width: 100%; max-height: 72dvh; background: var(--color-surface); color: var(--color-text);
  border-radius: 16px 16px 0 0; padding: 12px 12px calc(12px + env(safe-area-inset-bottom, 0px));
  display: flex; flex-direction: column;
}
.mh-sheet header { display: flex; align-items: center; gap: 8px; padding: 2px 4px 6px; }
.mh-sheet header b { font-size: 14px; font-weight: 600; }
.mh-sheet header button { margin-left: auto; width: 32px; height: 32px; border: 0; background: transparent; color: var(--color-text-secondary); font-size: 14px; }
.mh-sheet-tip { margin: 0 4px 8px; font-size: 11px; color: var(--color-text-secondary); }
.mh-sheet-list { overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
.mh-mode-opt {
  display: flex; flex-direction: column; align-items: flex-start; gap: 1px;
  min-height: 46px; padding: 7px 8px; border: 0; border-radius: 9px;
  background: transparent; color: var(--color-text); text-align: left;
}
.mh-mode-opt b { font-size: 13px; font-weight: 500; }
.mh-mode-opt small { font-size: 10.5px; color: var(--color-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.mh-mode-opt.on { background: color-mix(in srgb, var(--color-primary) 10%, transparent); color: var(--color-primary); }
</style>
