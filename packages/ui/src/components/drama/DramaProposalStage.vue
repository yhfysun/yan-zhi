<template>
  <section class="dps">
    <header class="dps-intro">
      <div>
        <span>先试拍，再批量</span>
        <h3>用一集代表镜头验证画风、角色和声音</h3>
        <p>提案阶段只生成样片。确认后再进入分集批量生产，避免整部剧做完才发现方向不对。</p>
      </div>
      <div class="dps-budget">
        <span>当前选择</span>
        <strong>¥{{ selectedProposal?.estimatedCost.toFixed(1) || '0.0' }}</strong>
        <small>约 {{ selectedProposal?.estimatedMinutes || 0 }} 分钟</small>
      </div>
    </header>

    <DramaProductionPlanPanel
      v-if="selectedProposal"
      :project="project"
      :tier="selectedProposal.tier"
    />

    <div class="dps-proposals">
      <article
        v-for="proposal in project.proposals"
        :key="proposal.id"
        class="dps-card"
        :class="{ active: proposal.id === project.selectedProposalId, recommended: proposal.recommended }"
      >
        <div class="dps-card-head">
          <div>
            <span class="dps-tier">{{ tierLabel(proposal.tier) }}</span>
            <h4>{{ proposal.title }}</h4>
          </div>
          <span v-if="proposal.recommended" class="dps-recommend">推荐</span>
        </div>
        <p>{{ proposal.description }}</p>
        <dl class="dps-metrics">
          <div><dt>预计成本</dt><dd>¥{{ proposal.estimatedCost.toFixed(1) }}</dd></div>
          <div><dt>预计用时</dt><dd>{{ proposal.estimatedMinutes }} 分钟</dd></div>
          <div><dt>试拍集数</dt><dd>{{ proposal.recipe.sampleEpisodes }} 集</dd></div>
        </dl>
        <div class="dps-model-list">
          <span>{{ proposal.recipe.imageModel }}</span>
          <span>{{ proposal.recipe.videoModel }}</span>
          <span>{{ proposal.recipe.voiceEngine }}</span>
        </div>
        <div class="dps-card-foot">
          <span class="dps-state" :class="`is-${proposal.status}`">{{ proposalStatusLabel(proposal.status) }}</span>
          <button type="button" class="dps-select" @click="emit('select-proposal', proposal.id)">
            {{ proposal.id === project.selectedProposalId ? '当前方案' : '选择方案' }}
          </button>
        </div>
      </article>
    </div>

    <!-- 方案 §5.1：执行引擎选择，未连接时给一键 OAuth，不藏进设置 -->
    <DramaEngineSelector
      :project="project"
      :is-connected="libtvConnected ?? false"
      :connection-detail="libtvDetail || '未连接。LibTV 是可选执行引擎，需完成 OAuth 授权后使用。'"
      :authorizing="libtvAuthorizing ?? false"
      :happywan-status="happywanStatus"
      :happywan-busy="happywanBusy"
      @select-engine="(engine) => emit('select-engine', engine)"
      @connect-libtv="emit('connect-libtv')"
      @refresh-happywan="emit('refresh-happywan')"
    />

    <!-- P2 · 项目受控同步：剧本/分镜/角色/时间线/节点 → LibTV，只报告差异、不静默删远端 -->
    <DramaProjectSyncPanel
      v-if="libtv && libtvConnected"
      :libtv="libtv"
      :project-id="project.id"
      :connected="true"
      @notify="emit('notify', $event)"
    />

    <div class="dps-web-channel">
      <div>
        <span>网页模型通道</span>
        <p>支持豆包、千问、WorkBuddy、天材 AI 和自定义网页连接器。文本模型接收整集生产包，图片模型只处理当前关键帧。</p>
      </div>
      <template v-if="webConnectors?.length">
        <label>
          <span>连接器</span>
          <select :value="selectedWebConnectorId" @change="onConnectorChange">
            <option v-for="connector in webConnectors" :key="connector.id" :value="connector.id">{{ connector.name }}</option>
          </select>
        </label>
        <label>
          <span>模型</span>
          <select :value="selectedWebModelRowId" @change="onModelChange">
            <option v-for="model in selectedModels" :key="model.id" :value="model.id">{{ model.name }} · {{ model.type }}</option>
          </select>
        </label>
      </template>
      <span v-else class="dps-web-empty">尚未配置网页连接器，请先到“模型平台”添加。</span>
    </div>

    <footer v-if="selectedProposal" class="dps-recipe">
      <div class="dps-recipe-copy">
        <span>制作配方</span>
        <strong>{{ selectedProposal.title }}</strong>
        <p>
          先出 {{ selectedProposal.recipe.draftFirst ? '低成本试片' : '正式试片' }}，
          确认后沿用角色、场景与音色，不重新随机资产。
        </p>
      </div>
      <div class="dps-recipe-steps">
        <span><b>1</b> 代表镜头</span>
        <span><b>2</b> 单集样片</span>
        <span><b>3</b> 锁定配方</span>
        <span><b>4</b> 批量生产</span>
      </div>
      <div class="dps-actions">
        <button
          type="button"
          class="dps-secondary"
          :class="{ locked: project.proposalLocked }"
          @click="emit('toggle-lock')"
        >
          {{ project.proposalLocked ? '已锁定配方' : '锁定此配方' }}
        </button>
        <button
          type="button"
          class="dps-secondary"
          :disabled="selectedProposal.status === 'generating'"
          @click="emit('generate-proposal', selectedProposal.id)"
        >
          {{ selectedProposal.status === 'generating' ? '正在预演…' : '流程预演' }}
        </button>
        <button
          type="button"
          class="dps-secondary"
          :disabled="!project.proposalLocked || !selectedWebConnectorId || !selectedWebModelRowId"
          title="把生产包作为提示词直接提交给已配置的豆包/网页模型连接器"
          @click="emit('start-production', 'web')"
        >
          网页模型
        </button>
        <button
          type="button"
          class="dps-primary"
          :disabled="!project.proposalLocked"
          :title="project.proposalLocked ? '创建 AI 短剧导演任务并真实生成' : '先锁定制作配方'"
          @click="emit('start-production', 'agent')"
        >
          启动真实生产
        </button>
      </div>
    </footer>

    <p class="dps-disclaimer">
      “流程预演”只推进界面状态。“网页模型”直接提交给已配置的豆包/网页连接器；“启动真实生产”交给可调用媒体工具的 AI 短剧导演。
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { DramaProposalStatus, DramaProposalTier, DramaProject } from '@yan-zhi/shared';
import DramaEngineSelector from './DramaEngineSelector.vue';
import DramaProductionPlanPanel from './DramaProductionPlanPanel.vue';
import DramaProjectSyncPanel from './DramaProjectSyncPanel.vue';
import type { DramaEngineProbeState, DramaLibtvChannel } from './useDramaLibtvChannel';
import type { DramaEngineId } from '@yan-zhi/shared';

const props = defineProps<{
  project: DramaProject;
  webConnectors?: Array<{
    id: string;
    name: string;
    models: Array<{ id: string; modelId: string; name: string; type: string }>;
  }>;
  selectedWebConnectorId?: string;
  selectedWebModelRowId?: string;
  /** LibTV 连接器状态（方案 §5.1）：未连接时引擎选择器给一键 OAuth 入口。 */
  libtvConnected?: boolean;
  libtvDetail?: string;
  libtvAuthorizing?: boolean;
  happywanStatus?: DramaEngineProbeState;
  happywanBusy?: boolean;
  /** P2：LibTV 通道（提供时展示项目受控同步面板）。 */
  libtv?: DramaLibtvChannel;
}>();

const emit = defineEmits<{
  (event: 'select-proposal', proposalId: string): void;
  (event: 'toggle-lock'): void;
  (event: 'generate-proposal', proposalId: string): void;
  (event: 'start-production', channel: 'agent' | 'web'): void;
  (event: 'update:web-connector', connectorId: string): void;
  (event: 'update:web-model', modelRowId: string): void;
  (event: 'select-engine', engine: DramaEngineId): void;
  (event: 'connect-libtv'): void;
  (event: 'refresh-happywan'): void;
  (event: 'notify', message: string): void;
}>();

const selectedProposal = computed(() => props.project.proposals.find((proposal) => proposal.id === props.project.selectedProposalId));
const selectedModels = computed(() => props.webConnectors?.find((connector) => connector.id === props.selectedWebConnectorId)?.models || []);

function tierLabel(tier: DramaProposalTier): string {
  return tier === 'fast' ? '快速' : tier === 'balanced' ? '均衡' : '精品';
}

function proposalStatusLabel(status: DramaProposalStatus): string {
  return status === 'generating' ? '预演中' : status === 'ready' ? '可审阅' : '未生成';
}

function onConnectorChange(event: Event): void {
  emit('update:web-connector', (event.target as HTMLSelectElement).value);
}

function onModelChange(event: Event): void {
  emit('update:web-model', (event.target as HTMLSelectElement).value);
}
</script>

<style scoped>
.dps {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 18px 20px 28px;
  border-top: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}

.dps-intro {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.dps-intro > div:first-child {
  max-width: 680px;
}

.dps-intro span {
  color: var(--el-color-primary);
  font-size: 10px;
  font-weight: 700;
}

.dps-intro h3 {
  margin: 3px 0 4px;
  color: var(--el-text-color-primary);
  font-size: 18px;
  font-weight: 600;
}

.dps-intro p {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.6;
}

.dps-budget {
  flex: 0 0 150px;
  padding-left: 16px;
  border-left: 1px solid var(--el-border-color-lighter);
}

.dps-budget span,
.dps-budget strong,
.dps-budget small {
  display: block;
}

.dps-budget span {
  color: var(--el-text-color-secondary);
}

.dps-budget strong {
  margin-top: 3px;
  color: var(--el-text-color-primary);
  font-size: 24px;
  font-variant-numeric: tabular-nums;
  font-weight: 650;
}

.dps-budget small {
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.dps-proposals {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-top: 16px;
}

.dps-web-channel {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) minmax(150px, 220px) minmax(170px, 240px);
  align-items: end;
  gap: 10px;
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 28%, var(--el-border-color-lighter));
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-primary) 4%, var(--el-bg-color));
}

.dps-web-channel > div > span {
  color: var(--el-color-primary);
  font-size: 10px;
  font-weight: 700;
}

.dps-web-channel p {
  margin: 3px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 9px;
  line-height: 1.5;
}

.dps-web-channel label {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}

.dps-web-channel label > span {
  color: var(--el-text-color-secondary);
  font-size: 8px;
}

.dps-web-channel select {
  width: 100%;
  min-height: 32px;
  padding: 5px 7px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  outline: none;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 10px;
}

.dps-web-empty {
  grid-column: 2 / -1;
  align-self: center;
  color: var(--el-color-warning);
  font-size: 9px;
}

.dps-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 280px;
  padding: 14px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-fill-color-lighter);
}

.dps-card.active {
  border-color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 6%, var(--el-bg-color));
  box-shadow: inset 0 0 0 1px var(--el-color-primary);
}

.dps-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.dps-tier {
  color: var(--el-color-primary);
  font-size: 9px;
  font-weight: 700;
}

.dps-card h4 {
  margin: 2px 0 0;
  font-size: 16px;
  font-weight: 600;
}

.dps-recommend {
  padding: 2px 5px;
  border: 1px solid color-mix(in srgb, var(--el-color-success) 40%, var(--el-border-color));
  border-radius: 3px;
  color: var(--el-color-success);
  font-size: 9px;
}

.dps-card > p {
  min-height: 48px;
  margin: 10px 0 12px;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.55;
}

.dps-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin: 0;
}

.dps-metrics div {
  padding: 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  background: var(--el-bg-color);
}

.dps-metrics dt {
  color: var(--el-text-color-placeholder);
  font-size: 8px;
}

.dps-metrics dd {
  margin: 2px 0 0;
  color: var(--el-text-color-primary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.dps-model-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 10px;
}

.dps-model-list span {
  padding: 2px 5px;
  border-radius: 3px;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  font-size: 8px;
}

.dps-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding-top: 12px;
}

.dps-state {
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.dps-state.is-ready {
  color: var(--el-color-success);
}

.dps-state.is-generating {
  color: var(--el-color-primary);
}

.dps-select,
.dps-secondary,
.dps-primary {
  min-height: 32px;
  padding: 0 10px;
  border-radius: 4px;
  font-size: 11px;
  cursor: pointer;
}

.dps-select,
.dps-secondary {
  border: 1px solid var(--el-border-color);
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-regular);
}

.dps-primary {
  border: 1px solid var(--el-color-primary);
  background: var(--el-color-primary);
  color: var(--viz-on-solid);
}

.dps-primary:disabled {
  cursor: wait;
  opacity: 0.6;
}

.dps-secondary:disabled {
  cursor: wait;
  opacity: 0.6;
}

.dps-secondary.locked {
  border-color: color-mix(in srgb, var(--el-color-success) 45%, var(--el-border-color));
  color: var(--el-color-success);
}

.dps-recipe {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(280px, 1.4fr) auto;
  align-items: center;
  gap: 18px;
  margin-top: 16px;
  padding: 14px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
}

.dps-recipe-copy span,
.dps-recipe-copy strong {
  display: block;
}

.dps-recipe-copy span {
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.dps-recipe-copy strong {
  margin-top: 2px;
  font-size: 13px;
}

.dps-recipe-copy p {
  margin: 4px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.5;
}

.dps-recipe-steps {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}

.dps-recipe-steps span {
  display: flex;
  align-items: center;
  gap: 5px;
  min-height: 30px;
  padding: 4px 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.dps-recipe-steps b {
  color: var(--el-color-primary);
  font-size: 9px;
}

.dps-actions {
  display: flex;
  gap: 8px;
}

.dps-disclaimer {
  margin: 10px 0 0;
  color: var(--el-text-color-placeholder);
  font-size: 9px;
  text-align: right;
}

@media (max-width: 1050px) {
  .dps-proposals {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dps-card:last-child {
    grid-column: 1 / -1;
  }

  .dps-web-channel {
    grid-template-columns: 1fr 1fr;
  }

  .dps-web-channel > div {
    grid-column: 1 / -1;
  }

  .dps-recipe {
    grid-template-columns: 1fr;
  }

  .dps-actions {
    justify-content: flex-end;
  }
}

@media (max-width: 680px) {
  .dps-intro {
    flex-direction: column;
  }

  .dps-budget {
    flex: 0 0 auto;
    width: 100%;
    padding-top: 8px;
    padding-left: 0;
    border-top: 1px solid var(--el-border-color-lighter);
    border-left: 0;
  }

  .dps-proposals {
    grid-template-columns: 1fr;
  }

  .dps-web-channel {
    grid-template-columns: 1fr;
  }

  .dps-web-channel > div,
  .dps-web-empty {
    grid-column: auto;
  }

  .dps-card:last-child {
    grid-column: auto;
  }

  .dps-recipe-steps {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 440px) {
  .dps {
    padding-right: 12px;
    padding-left: 12px;
  }

  .dps-actions {
    flex-direction: column;
  }
}
</style>
