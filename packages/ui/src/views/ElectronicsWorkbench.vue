<template>
  <div class="elab-page" :class="`is-lead-${lead}`">
    <header class="elab-appbar">
      <div class="elab-project-id">
        <span class="elab-mark"><Cpu :size="18" /></span>
        <div class="elab-project-copy">
          <span>电子工坊 / ELECTRONICS LAB · PRO</span>
          <input v-model="projectTitle" aria-label="创客项目名称" maxlength="48" />
        </div>
        <span class="elab-revision">rev {{ revision }}</span>
      </div>

      <nav class="elab-tabs" role="tablist" aria-label="电子工坊工作面">
        <button
          v-for="item in TABS"
          :key="item.key"
          type="button"
          role="tab"
          :aria-selected="activeTab === item.key"
          :class="{ active: activeTab === item.key }"
          @click="setTab(item.key)"
        >
          <component :is="item.icon" :size="14" />{{ item.label }}
        </button>
      </nav>

      <div class="elab-actions">
        <span class="elab-save"><i />本地已保存</span>
        <button type="button" class="elab-secondary" title="导出三个工作面与关联 CNC 项目的总包" @click="exportProjectBundle">
          <FileJson :size="14" />项目总包
        </button>
        <button type="button" class="elab-secondary" title="去嵌入式模式烧录和串口调试" @click="goEmbedded">
          <Usb :size="14" />烧录调试
        </button>
        <button type="button" class="elab-primary" title="去数控工作室制作外壳、底盘和支架" @click="goCncStudio">
          <Boxes :size="14" />去 CNC 做外壳
        </button>
      </div>
    </header>

    <div class="elab-commandbar">
      <div class="elab-command-title">
        <span class="elab-tab-mark"><component :is="currentTabMeta.icon" :size="14" /></span>
        <div>
          <strong>{{ currentTabMeta.label }}</strong>
          <span>{{ currentTabMeta.description }}</span>
        </div>
      </div>
      <div class="elab-command-status">
        <span class="elab-status-dot" :class="{ warn: !currentSummary.ready }" />
        <span>{{ currentSummary.stats }}</span>
        <a href="https://www.kicad.org/" target="_blank" rel="noopener"><ExternalLink :size="12" />KiCad</a>
        <a href="https://esphome.io/" target="_blank" rel="noopener"><ExternalLink :size="12" />ESPHome</a>
        <a href="https://www.home-assistant.io/" target="_blank" rel="noopener"><ExternalLink :size="12" />Home Assistant</a>
      </div>
    </div>

    <SplitPane
      v-if="lead === 'human'"
      class="elab-workspace"
      storage-key="electronics-right-rail"
      :default-size="342"
      :min="260"
      :max="520"
      reverse
      aria-label="调整摘要与助手栏宽度"
    >
      <template #first>
      <main class="elab-main" @dragover.prevent>
        <ElectronicsCircuitStudio
          v-show="activeTab === 'board'"
          @summary="updateSummary('board', $event)"
          @notice="showNotice"
          @ai-context="boardAiContext = $event"
        />
        <ElectronicsRobotLab
          v-show="activeTab === 'robot'"
          @summary="updateSummary('robot', $event)"
          @notice="showNotice"
        />
        <ElectronicsSmartSwitch
          v-show="activeTab === 'switch'"
          @summary="updateSummary('switch', $event)"
          @notice="showNotice"
        />
      </main>

      </template>
      <template #second>
      <aside class="elab-right" aria-label="当前工作面摘要与 AI 硬件工程师">
        <div class="elab-panel-head">
          <div><strong>当前工作面</strong><span>{{ currentTabMeta.label }} · 不把不同验证边界混在一起</span></div>
        </div>
        <section class="elab-summary" :class="{ warn: !currentSummary.ready }">
          <header>
            <span><component :is="currentTabMeta.icon" :size="14" />{{ currentSummary.title }}</span>
            <small>{{ currentSummary.ready ? '可继续交付' : '需要复核' }}</small>
          </header>
          <strong>{{ currentSummary.stats }}</strong>
          <p>{{ currentSummary.detail }}</p>
        </section>
        <div class="elab-project-links">
          <button type="button" @click="goCncStudio"><Boxes :size="14" /><span><strong>结构件</strong><small>在数控工作室做外壳、底盘和支架</small></span></button>
          <button type="button" @click="goEmbedded"><Usb :size="14" /><span><strong>烧录与串口</strong><small>进入嵌入式模式编译、烧录和实验记录</small></span></button>
        </div>
        <ElectronicsAssistant
          class="elab-assistant-embedded"
          compact
          :tab="activeTab"
          :title="currentSummary.title"
          :stats="currentSummary.stats"
          :detail="currentSummary.detail"
          :ready="currentSummary.ready"
          :context="activeTab === 'board' ? boardAiContext : ''"
        />
      </aside>
      </template>
    </SplitPane>

    <div v-else class="elab-ai-workspace">
      <ElectronicsAssistant
        main
        :tab="activeTab"
        :title="currentSummary.title"
        :stats="currentSummary.stats"
        :detail="currentSummary.detail"
        :ready="currentSummary.ready"
        :context="activeTab === 'board' ? boardAiContext : ''"
      />
      <aside class="elab-ai-context">
        <div class="elab-panel-head"><div><strong>创客项目上下文</strong><span>{{ projectTitle }} · rev {{ revision }}</span></div></div>
        <div class="elab-ai-stage">
          <component :is="currentTabMeta.icon" :size="30" />
          <span>{{ currentTabMeta.label }}</span>
          <strong>{{ currentSummary.title }}</strong>
          <small>{{ currentSummary.stats }}</small>
        </div>
        <div class="elab-ai-facts">
          <div v-for="item in TABS" :key="item.key">
            <span><component :is="item.icon" :size="12" />{{ item.label }}</span>
            <strong>{{ summaries[item.key].title }}</strong>
            <small>{{ summaries[item.key].stats }}</small>
          </div>
        </div>
        <div class="elab-ai-actions">
          <button type="button" @click="goCncStudio"><Boxes :size="14" />去 CNC 做结构件</button>
          <button type="button" @click="goEmbedded"><Usb :size="14" />去嵌入式烧录调试</button>
        </div>
      </aside>
    </div>

    <transition name="elab-notice">
      <div v-if="notice" class="elab-notice" role="status">{{ notice }}</div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  Bot,
  Boxes,
  Cpu,
  ExternalLink,
  FileJson,
  ToggleRight,
  Usb,
} from 'lucide-vue-next';
import SplitPane from '../components/common/SplitPane.vue';
import ElectronicsAssistant from '../components/electronics/ElectronicsAssistant.vue';
import ElectronicsCircuitStudio from '../components/electronics/ElectronicsCircuitStudio.vue';
import ElectronicsRobotLab from '../components/electronics/ElectronicsRobotLab.vue';
import ElectronicsSmartSwitch from '../components/electronics/ElectronicsSmartSwitch.vue';
import { leadOf, type LeadMode } from '../stores/mode';

type ElectronicsTab = 'board' | 'robot' | 'switch';

interface WorkSummary {
  tab: string;
  title: string;
  ready: boolean;
  stats: string;
  detail: string;
}

const STORAGE_KEY = 'yz.electronics-studio.workspace.v1';
const TABS = [
  { key: 'board' as const, label: '电路设计', description: '自由原理图 · ERC · PCB 布局 · Gerber / BOM', icon: Cpu },
  { key: 'robot' as const, label: '机器人工坊', description: '动作程序 · 行为仿真 · 固件 · 物料', icon: Bot },
  { key: 'switch' as const, label: '懒人开关', description: 'ESPHome · 离线按键 · 断电恢复 · 安全边界', icon: ToggleRight },
];

const router = useRouter();
const lead = computed<LeadMode>(() => leadOf('electronics-studio'));
const activeTab = ref<ElectronicsTab>('board');
const projectTitle = ref('创客项目 · 懒人开关与桌面机器人');
const revision = ref(1);
const notice = ref('');
const boardAiContext = ref('');
const hydrating = ref(true);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;

const summaries = reactive<Record<ElectronicsTab, WorkSummary>>({
  board: {
    tab: 'board',
    title: '低电压智能开关控制板',
    ready: true,
    stats: '7 器件 · 8 网络',
    detail: '可导出原型 Gerber，投板前仍需 KiCad/DFM',
  },
  robot: {
    tab: 'robot',
    title: '避障小车',
    ready: true,
    stats: '避障小车 · 5 步程序',
    detail: '已生成固件与行为仿真；真机仍须验收',
  },
  switch: {
    tab: 'switch',
    title: '懒人开关',
    ready: true,
    stats: 'ALWAYS_OFF · 单路开关 · 离线可操作',
    detail: 'ESPHome YAML 已生成；负载侧必须由认证继电器模块与现场电气人员处理',
  },
});

const currentTabMeta = computed(() => TABS.find((item) => item.key === activeTab.value) || TABS[0]);
const currentSummary = computed(() => summaries[activeTab.value]);

function updateSummary(tab: ElectronicsTab, value: Record<string, unknown>): void {
  summaries[tab] = {
    tab,
    title: String(value.title || summaries[tab].title),
    ready: value.ready !== false,
    stats: String(value.stats || summaries[tab].stats),
    detail: String(value.detail || summaries[tab].detail),
  };
}

function setTab(tab: ElectronicsTab): void {
  activeTab.value = tab;
  persistWorkspace();
}

function showNotice(message: string): void {
  notice.value = message;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = ''; }, 2800);
}

function goCncStudio(): void {
  void router.push('/cnc-studio');
}

function goEmbedded(): void {
  void router.push('/embedded');
}

function readStorage(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function exportProjectBundle(): void {
  const bundle = {
    format: 'yanzhi.electronics-studio.project',
    version: 1,
    exportedAt: new Date().toISOString(),
    title: projectTitle.value,
    revision: revision.value,
    activeTab: activeTab.value,
    summaries,
    schematic: readStorage('yz.electronics-studio.schematic.v1'),
    board: readStorage('yz.electronics-studio.board.v1'),
    robot: readStorage('yz.electronics-studio.robot.v1'),
    smartSwitch: readStorage('yz.electronics-studio.smart-switch.v1'),
    linkedCncWorkspace: readStorage('yz.cnc-studio.workspace.v1'),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'maker-project.yzmaker.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
  showNotice('已导出打板、机器人、懒人开关和关联 CNC 项目总包');
}

function persistWorkspace(): void {
  if (hydrating.value) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      title: projectTitle.value,
      revision: revision.value,
      activeTab: activeTab.value,
    }));
  } catch { /* ignore */ }
}

function restoreWorkspace(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as { title?: string; revision?: number; activeTab?: ElectronicsTab };
    if (typeof saved.title === 'string' && saved.title.trim()) projectTitle.value = saved.title.trim();
    if (Number.isFinite(Number(saved.revision))) revision.value = Math.max(1, Number(saved.revision));
    if (['board', 'robot', 'switch'].includes(String(saved.activeTab))) activeTab.value = saved.activeTab as ElectronicsTab;
  } catch { /* ignore */ }
}

watch([projectTitle, activeTab], () => {
  if (hydrating.value) return;
  revision.value += 1;
  persistWorkspace();
});

onMounted(() => {
  restoreWorkspace();
  hydrating.value = false;
  persistWorkspace();
});

onBeforeUnmount(() => {
  if (noticeTimer) clearTimeout(noticeTimer);
});
</script>

<style scoped>
.elab-page {
  position: relative;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-canvas);
  color: var(--color-text);
}

.elab-appbar {
  flex: none;
  min-height: var(--ctl-h);
  display: grid;
  grid-template-columns: minmax(270px, 1fr) auto minmax(330px, 1fr);
  align-items: center;
  gap: var(--space-3);
  padding: 4px 12px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.elab-project-id {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.elab-mark {
  width: 35px;
  height: 35px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid color-mix(in srgb, var(--color-primary) 28%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.elab-project-copy {
  min-width: 0;
  flex: 1;
}

.elab-project-copy span {
  display: block;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.elab-project-copy input {
  width: min(300px, 100%);
  display: block;
  margin-top: 1px;
  padding: 0;
  border: 0;
  outline: none;
  color: var(--color-text);
  background: transparent;
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: 650;
}

.elab-revision {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.elab-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.elab-tabs button {
  min-height: var(--ctl-h);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.elab-tabs button:hover { color: var(--color-text); background: var(--color-surface-hover); }
.elab-tabs button.active { color: var(--color-primary); border-bottom-color: var(--color-primary); background: var(--color-surface); }

.elab-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
}

.elab-save {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-right: 2px;
  color: var(--color-text-secondary);
  font-size: 9px;
  white-space: nowrap;
}

.elab-save i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-success);
}

.elab-secondary,
.elab-primary {
  min-height: var(--ctl-h);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  font-size: 9px;
  white-space: nowrap;
  cursor: pointer;
}

.elab-secondary {
  border: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  background: var(--color-surface);
}

.elab-secondary:hover { color: var(--color-primary); border-color: var(--color-primary); }
.elab-primary { border: 1px solid var(--color-primary); color: #fff; background: var(--color-primary); font-weight: 650; }

.elab-commandbar {
  flex: none;
  min-height: var(--ctl-h);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 2px 12px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.elab-command-title {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
}

.elab-tab-mark {
  width: 27px;
  height: 27px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.elab-command-title strong { font-size: 10px; white-space: nowrap; }
.elab-command-title > div > span { display: inline-block; max-width: 260px; margin-left: 6px; overflow: hidden; color: var(--color-text-tertiary); font-size: 8px; text-overflow: ellipsis; vertical-align: baseline; white-space: nowrap; }

.elab-command-status {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--color-text-secondary);
  font-size: 8px;
}

.elab-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-success);
}

.elab-status-dot.warn { background: var(--color-warning); }

.elab-command-status a {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--color-text-tertiary);
  text-decoration: none;
}

.elab-command-status a:hover { color: var(--color-primary); }

.elab-workspace,
.elab-ai-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.elab-ai-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
}

.elab-main {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.elab-main > * {
  height: 100%;
}

.elab-right,
.elab-ai-context {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-left: 1px solid var(--color-border);
  background: var(--color-surface);
}

.elab-panel-head {
  flex: none;
  min-height: var(--ctl-h);
  display: flex;
  align-items: center;
  padding: 3px 12px;
  border-bottom: 1px solid var(--color-border);
}

.elab-panel-head strong,
.elab-panel-head span { display: block; }
.elab-panel-head strong { font-size: var(--font-size-sm); }
.elab-panel-head span { margin-top: 1px; color: var(--color-text-tertiary); font-size: 8px; }

.elab-summary {
  flex: none;
  margin: 8px;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--color-success) 26%, var(--color-border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-success) 6%, var(--color-bg));
}

.elab-summary.warn {
  border-color: color-mix(in srgb, var(--color-warning) 30%, var(--color-border));
  background: color-mix(in srgb, var(--color-warning) 7%, var(--color-bg));
}

.elab-summary header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.elab-summary header span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-primary);
  font-size: 8px;
  font-weight: 650;
}

.elab-summary header small { color: var(--color-text-tertiary); font-size: 8px; }
.elab-summary > strong { display: block; margin-top: 7px; font-size: 11px; }
.elab-summary p { margin: 4px 0 0; color: var(--color-text-secondary); font-size: 8px; line-height: 1.5; }

.elab-project-links {
  flex: none;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
  padding: 0 8px 8px;
}

.elab-project-links button {
  min-width: 0;
  min-height: var(--ctl-h);
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.elab-project-links button:hover { color: var(--color-primary); border-color: var(--color-primary-ring); }
.elab-project-links span { min-width: 0; }
.elab-project-links strong,
.elab-project-links small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.elab-project-links strong { color: var(--color-text); font-size: 9px; }
.elab-project-links small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 7px; }

.elab-assistant-embedded {
  flex: 1 1 280px;
  min-height: 260px;
  border-top: 1px solid var(--color-border);
}

.elab-ai-stage {
  flex: none;
  display: grid;
  justify-items: center;
  gap: 5px;
  margin: 10px;
  padding: 22px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  color: var(--color-primary);
  background:
    radial-gradient(circle at 50% 20%, var(--color-primary-soft), transparent 58%),
    var(--color-bg);
  text-align: center;
}

.elab-ai-stage span { color: var(--color-text-tertiary); font-size: 8px; }
.elab-ai-stage strong { color: var(--color-text); font-size: 13px; }
.elab-ai-stage small { color: var(--color-text-secondary); font-size: 9px; }

.elab-ai-facts {
  min-height: 0;
  flex: 1;
  display: grid;
  align-content: start;
  gap: 6px;
  margin: 0 10px;
  overflow-y: auto;
  scrollbar-width: thin;
}

.elab-ai-facts > div {
  padding: 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.elab-ai-facts span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.elab-ai-facts strong,
.elab-ai-facts small { display: block; }
.elab-ai-facts strong { margin-top: 3px; font-size: 10px; }
.elab-ai-facts small { margin-top: 2px; color: var(--color-text-secondary); font-size: 8px; }

.elab-ai-actions {
  flex: none;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
  padding: 10px;
}

.elab-ai-actions button {
  min-height: var(--ctl-h);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 9px;
  cursor: pointer;
}

.elab-ai-actions button:hover { color: var(--color-primary); border-color: var(--color-primary); }

.elab-notice {
  position: absolute;
  z-index: 30;
  left: 50%;
  bottom: 18px;
  max-width: min(540px, calc(100% - 32px));
  padding: 9px 14px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 32%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-text);
  background: color-mix(in srgb, var(--color-surface) 94%, transparent);
  box-shadow: var(--shadow-2);
  font-size: var(--font-size-xs);
  transform: translateX(-50%);
  backdrop-filter: blur(12px);
}

.elab-notice-enter-active,
.elab-notice-leave-active { transition: opacity 160ms ease, transform 160ms ease; }
.elab-notice-enter-from,
.elab-notice-leave-to { opacity: 0; transform: translate(-50%, 8px); }

@media (max-width: 1260px) {
  .elab-actions .elab-secondary { width: 31px; padding: 0; font-size: 0; }
  .elab-save { display: none; }
  .elab-command-status a { display: none; }
}

@media (max-width: 1040px) {
  .elab-appbar { grid-template-columns: minmax(230px, 1fr) auto; }
  .elab-tabs { grid-column: 1 / -1; grid-row: 2; justify-self: center; }
  .elab-appbar { padding-bottom: 6px; }
  .elab-actions .elab-primary { width: var(--ctl-h); padding: 0; font-size: 0; }
  .elab-workspace { grid-template-columns: minmax(0, 1fr) 290px; }
  .elab-command-status > span:not(.elab-status-dot) { display: none; }
}

@media (max-width: 820px) {
  .elab-workspace > .yz-split-handle,
  .elab-workspace > .yz-split-second { display: none; }
  .elab-right { display: none; }
}
</style>
