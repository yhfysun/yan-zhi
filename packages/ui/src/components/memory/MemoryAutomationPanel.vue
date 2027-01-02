<template>
  <section class="automation-layout">
    <div class="automation-main">
      <section class="settings-section">
        <header class="settings-heading">
          <div>
            <h3>记忆自动化</h3>
            <p>决定哪些内容可以自动生效，哪些必须等你确认。</p>
          </div>
          <span class="safe-pill"><ShieldCheck :size="13" />随时可撤销</span>
        </header>

        <div class="mode-grid" role="radiogroup" aria-label="记忆自动化模式">
          <button
            v-for="mode in modes"
            :key="mode.value"
            type="button"
            class="mode-card"
            :class="{ active: config.mode === mode.value }"
            role="radio"
            :aria-checked="config.mode === mode.value"
            @click="setMode(mode.value)"
          >
            <span class="mode-title">
              <component :is="mode.icon" :size="17" />
              <strong>{{ mode.title }}</strong>
              <span v-if="mode.value === config.mode" class="current-pill">当前</span>
            </span>
            <span class="mode-desc">{{ mode.description }}</span>
            <span class="mode-foot">{{ mode.foot }}</span>
          </button>
        </div>
      </section>

      <section class="settings-section">
        <header class="settings-heading">
          <div>
            <h3>省心模式的边界</h3>
            <p>自动化不等于放任，高风险操作始终保留人工决定。</p>
          </div>
        </header>
        <div class="rule-list">
          <div v-for="rule in rules" :key="rule.title" class="rule-row">
            <span class="rule-icon" :class="rule.tone">
              <component :is="rule.icon" :size="16" />
            </span>
            <div>
              <strong>{{ rule.title }}</strong>
              <p>{{ rule.description }}</p>
            </div>
            <span class="rule-state" :class="{ auto: rule.auto }">
              {{ rule.auto ? '自动处理' : '需要确认' }}
            </span>
          </div>
        </div>
      </section>

      <section class="settings-section">
        <header class="settings-heading">
          <div>
            <h3>提醒与留存</h3>
            <p>审阅是后台工作，不打断当前对话。</p>
          </div>
        </header>
        <div class="preference-list">
          <div class="preference-row">
            <div>
              <strong>汇总提醒</strong>
              <p>高风险建议累计到阈值后提醒一次。</p>
            </div>
            <el-select v-model="config.notifyThreshold" class="short-select" aria-label="汇总提醒阈值" @change="saveConfig">
              <el-option :value="1" label="1 条" />
              <el-option :value="3" label="3 条" />
              <el-option :value="5" label="5 条" />
            </el-select>
          </div>
          <div class="preference-row">
            <div>
              <strong>低价值建议自动过期</strong>
              <p>未处理且价值较低的建议会在指定天数后忽略。</p>
            </div>
            <el-select v-model="config.candidateExpireDays" class="short-select" aria-label="建议过期天数" @change="saveConfig">
              <el-option :value="7" label="7 天" />
              <el-option :value="30" label="30 天" />
              <el-option :value="90" label="90 天" />
            </el-select>
          </div>
          <div class="preference-row">
            <div>
              <strong>恢复窗口</strong>
              <p>删除或替代的记忆在窗口内可以恢复。</p>
            </div>
            <el-select v-model="config.restoreDays" class="short-select" aria-label="恢复窗口" @change="saveConfig">
              <el-option :value="30" label="30 天" />
              <el-option :value="90" label="90 天" />
              <el-option :value="365" label="1 年" />
            </el-select>
          </div>
        </div>
      </section>

      <section class="settings-section">
        <header class="settings-heading">
          <div>
            <h3>后台整理</h3>
            <p>Dreaming 只生成合并、删除和提升建议，不直接改正式记忆。</p>
          </div>
          <el-button :icon="Play" :loading="store.dreamRunning" @click="runDreaming">立即整理</el-button>
        </header>
        <div class="preference-list">
          <div class="preference-row">
            <div>
              <strong>每日自动整理</strong>
              <p>在后台检查重复、陈旧和可提升的记忆。</p>
            </div>
            <el-switch v-model="dreamEnabled" aria-label="每日自动整理" @change="saveDreamConfig" />
          </div>
          <div class="preference-row">
            <div>
              <strong>整理时间</strong>
              <p>有任务运行时会自动避让，不抢占上游配额。</p>
            </div>
            <el-select v-model="dreamHour" class="short-select" aria-label="整理时间" @change="saveDreamConfig">
              <el-option v-for="hour in hours" :key="hour" :value="hour" :label="`${String(Math.floor(hour)).padStart(2, '0')}:${hour % 1 ? '30' : '00'}`" />
            </el-select>
          </div>
        </div>
        <el-button class="log-button" text :icon="History" @click="openDreamLog">查看整理记录</el-button>
      </section>

      <MemoryObservabilityPanel />
    </div>

    <aside class="automation-aside">
      <h3>自动记忆的底线</h3>
      <ul>
        <li><Eye :size="15" /><span>每条自动记忆都能追溯来源。</span></li>
        <li><RotateCcw :size="15" /><span>自动生效后可以立即撤销。</span></li>
        <li><ShieldAlert :size="15" /><span>记忆不能改变工具权限与安全规则。</span></li>
        <li><LockKeyhole :size="15" /><span>密码、密钥、证件号和支付信息不会保存。</span></li>
      </ul>
    </aside>

    <el-dialog v-model="dreamLogOpen" title="记忆整理记录" width="560px">
      <el-skeleton v-if="dreamLogLoading" :rows="4" animated />
      <el-empty v-else-if="!store.dreamLog.length" :image-size="66" description="还没有整理记录，开启自动整理后会产生日志" />
      <el-timeline v-else>
        <el-timeline-item
          v-for="log in store.dreamLog"
          :key="log.id"
          :timestamp="formatMemoryTime(log.started_at)"
          :type="log.error ? 'danger' : 'success'"
        >
          <div class="dream-log-item">
            <strong>{{ log.trigger === 'manual' ? '手动整理' : '自动整理' }}</strong>
            <p v-if="log.error">{{ log.error }}</p>
            <p v-else>{{ dreamStatsText(log) }}</p>
          </div>
        </el-timeline-item>
      </el-timeline>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  Eye, GitCompareArrows, History, LockKeyhole, Play, RotateCcw, Scale, ShieldAlert,
  ShieldCheck, Sparkles, Trash2, UserRoundCheck, Zap,
} from 'lucide-vue-next';
import { useMemoryStore, type MemoryGovernanceMode } from '../../stores/memory';
import { formatMemoryTime, parseMemoryJson } from './memory-utils';
import MemoryObservabilityPanel from './MemoryObservabilityPanel.vue';

const emit = defineEmits<{ changed: [] }>();
const store = useMemoryStore();
const config = computed(() => store.governanceConfig);
const dreamEnabled = ref(store.dreamConfig.enabled);
const dreamHour = ref(store.dreamConfig.hour);
const dreamLogOpen = ref(false);
const dreamLogLoading = ref(false);
const hours = [1, 2, 2.5, 3, 4, 5];

const modes = [
  {
    value: 'strict' as MemoryGovernanceMode,
    title: '严格',
    icon: LockKeyhole,
    description: '所有自动整理都要确认，适合敏感工作区或首次使用。',
    foot: '零自动变更',
  },
  {
    value: 'balanced' as MemoryGovernanceMode,
    title: '平衡',
    icon: Scale,
    description: '你亲口说出的内容自动生效，助手推断进入待确认。',
    foot: '推荐给大多数用户',
  },
  {
    value: 'effortless' as MemoryGovernanceMode,
    title: '省心',
    icon: Zap,
    description: '低风险偏好和项目事实自动生效，冲突、删除和敏感内容仍会拦截。',
    foot: '最接近无感记忆',
  },
];

const rules = [
  { title: '直接陈述', description: '你亲口说出的偏好、项目和决定可以直接生效。', icon: UserRoundCheck, tone: 'success', auto: true },
  { title: '低风险推断', description: '重复出现、可验证、非敏感的工作习惯可在省心模式自动生效。', icon: Sparkles, tone: 'primary', auto: true },
  { title: '冲突与合并', description: '新旧信息不一致或需要合并时等待确认。', icon: GitCompareArrows, tone: 'warning', auto: false },
  { title: '删除与敏感信息', description: '删除、凭证、身份、财务和隐私内容永远需要人工决定。', icon: Trash2, tone: 'danger', auto: false },
];

async function setMode(mode: MemoryGovernanceMode) {
  try {
    await store.updateGovernanceConfig({ mode });
    ElMessage.success(mode === 'effortless' ? '已切换到省心模式' : mode === 'strict' ? '已切换到严格模式' : '已切换到平衡模式');
    emit('changed');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '切换模式失败');
  }
}

async function saveConfig() {
  try {
    await store.updateGovernanceConfig({
      notifyThreshold: config.value.notifyThreshold,
      candidateExpireDays: config.value.candidateExpireDays,
      restoreDays: config.value.restoreDays,
    });
    ElMessage.success('记忆设置已保存');
    emit('changed');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败');
  }
}

async function saveDreamConfig() {
  try {
    await store.updateDreamConfig({ enabled: dreamEnabled.value, hour: dreamHour.value });
    ElMessage.success('后台整理设置已保存');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败');
  }
}

async function runDreaming() {
  try {
    const result = await store.runDreaming();
    if (result?.skipped) {
      ElMessage.info(`整理跳过：${result.skipped}`);
    } else {
      ElMessage.success(`整理完成：扫描 ${result?.scanned || 0} 条，新增待确认建议 ${(result?.promoted || 0) + (result?.merged || 0) + (result?.discarded || 0)} 条`);
    }
    emit('changed');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '整理失败');
  }
}

async function openDreamLog() {
  dreamLogOpen.value = true;
  dreamLogLoading.value = true;
  try {
    await store.loadDreamLog();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '加载整理记录失败');
  } finally {
    dreamLogLoading.value = false;
  }
}

function dreamStatsText(log: any): string {
  const stats = parseMemoryJson<Record<string, number>>(log.stats_json, {});
  return `扫描 ${stats.scanned || 0} · 待确认 ${(stats.promoted || 0) + (stats.merged || 0) + (stats.discarded || 0)} · 保留 ${stats.kept || 0}`;
}

onMounted(async () => {
  try {
    await Promise.all([store.loadGovernanceConfig(), store.loadDreamConfig()]);
    dreamEnabled.value = store.dreamConfig.enabled;
    dreamHour.value = store.dreamConfig.hour;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '加载自动化设置失败');
  }
});
</script>

<style scoped>
.automation-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 290px;
  align-items: start;
  gap: var(--space-4);
  /* ★ 2026-12-08：自持高度、主列独立滚动（统一整页不滚动） */
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.automation-main {
  display: flex;
  min-width: 0;
  overflow-y: auto;
  flex-direction: column;
  gap: var(--space-3);
}

.settings-section {
  padding: 18px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.settings-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
  margin-bottom: var(--space-3);
}

.settings-heading h3 {
  margin: 0 0 3px;
  font-size: var(--font-size-md);
}

.settings-heading p {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.safe-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success);
  font-size: 10px;
  font-weight: 650;
}

.mode-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
}

.mode-card {
  display: flex;
  min-height: 144px;
  flex-direction: column;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  cursor: pointer;
  text-align: left;
}

.mode-card:hover {
  border-color: var(--color-border-strong);
  background: color-mix(in srgb, var(--color-bg) 35%, var(--color-surface));
}

.mode-card.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  box-shadow: 0 0 0 1px var(--color-primary) inset;
}

.mode-title {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--color-primary);
}

.mode-title strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.current-pill {
  margin-left: auto;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--color-primary);
  color: #fff;
  font-size: 9px;
}

.mode-desc {
  margin-top: 9px;
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.55;
}

.mode-foot {
  margin-top: auto;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.mode-card.active .mode-foot {
  color: var(--color-primary);
  font-weight: 650;
}

.rule-list,
.preference-list {
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.rule-row,
.preference-row {
  display: flex;
  min-height: 60px;
  align-items: center;
  gap: var(--space-3);
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-border);
}

.rule-row:last-child,
.preference-row:last-child {
  border-bottom: 0;
}

.rule-icon {
  display: grid;
  width: 30px;
  height: 30px;
  flex: none;
  place-items: center;
  border-radius: 50%;
}

.rule-icon.success {
  background: var(--color-success-soft);
  color: var(--color-success);
}

.rule-icon.primary {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.rule-icon.warning {
  background: var(--color-warning-soft);
  color: var(--color-warning);
}

.rule-icon.danger {
  background: var(--color-danger-soft);
  color: var(--color-danger);
}

.rule-row > div,
.preference-row > div {
  min-width: 0;
  flex: 1;
}

.rule-row strong,
.preference-row strong {
  font-size: var(--font-size-xs);
}

.rule-row p,
.preference-row p {
  margin: 2px 0 0;
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.45;
}

.rule-state {
  flex: none;
  padding: 3px 7px;
  border-radius: 999px;
  background: var(--color-warning-soft);
  color: var(--color-warning);
  font-size: 9px;
  font-weight: 650;
}

.rule-state.auto {
  background: var(--color-success-soft);
  color: var(--color-success);
}

.short-select {
  width: 98px;
}

.log-button {
  margin-top: var(--space-2);
}

.automation-aside {
  position: sticky;
  top: 72px;
  padding: 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.automation-aside h3 {
  margin: 0 0 12px;
  font-size: var(--font-size-base);
}

.automation-aside ul {
  display: flex;
  flex-direction: column;
  gap: 11px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.automation-aside li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.5;
}

.automation-aside svg {
  margin-top: 1px;
  color: var(--color-primary);
  flex: none;
}

.dream-log-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dream-log-item strong {
  font-size: var(--font-size-xs);
}

.dream-log-item p {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: 10px;
}

@media (max-width: 1100px) {
  .automation-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .automation-aside {
    position: static;
  }
}

@media (max-width: 767px) {
  .settings-section {
    padding: var(--space-3);
  }

  .settings-heading {
    flex-direction: column;
  }

  .mode-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .mode-card {
    min-height: 120px;
  }

  .rule-row,
  .preference-row {
    align-items: flex-start;
    flex-wrap: wrap;
  }

  .rule-state,
  .short-select {
    margin-left: 42px;
  }
}
</style>
