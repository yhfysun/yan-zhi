<template>
  <!-- 方案 §5.1：提案阶段的「执行引擎」选择。
       LibTV 走一键 OAuth；HappyWan 走官方 CLI 检测与登录提示。 -->
  <section class="des" aria-label="执行引擎">
    <header class="des-head">
      <span class="des-kicker">执行引擎</span>
      <p>决定镜头视频由哪个通道真实生成。引擎配方（模型、时长、画幅、语言、原生音频与参考预算）来自运行时动态发现。</p>
    </header>

    <div class="des-options" role="radiogroup" aria-label="执行引擎选择">
      <button
        type="button"
        class="des-option"
        :class="{ 'is-active': engine === 'native' }"
        role="radio"
        :aria-checked="engine === 'native'"
        @click="emit('select-engine', 'native')"
      >
        <Cpu :size="14" />
        <span>言智原生</span>
        <small>媒体工具通道，无需外部授权</small>
      </button>

      <button
        type="button"
        class="des-option"
        :class="{ 'is-active': engine === 'libtv' }"
        role="radio"
        :aria-checked="engine === 'libtv'"
        @click="emit('select-engine', 'libtv')"
      >
        <Clapperboard :size="14" />
        <span>LibTV 连接器</span>
        <small>外部视频创作引擎，按实时契约生成</small>
      </button>

      <button
        type="button"
        class="des-option"
        :class="{ 'is-active': engine === 'happywan' }"
        role="radio"
        :aria-checked="engine === 'happywan'"
        @click="emit('select-engine', 'happywan')"
      >
        <Terminal :size="14" />
        <span>HappyWan 官方 CLI</span>
        <small>本机官方 Agent CLI，不读取浏览器登录态</small>
      </button>
    </div>

    <div v-if="engine === 'libtv'" class="des-connection">
      <template v-if="isConnected">
        <span class="des-pill is-ok"><PlugZap :size="12" /> 已连接</span>
        <span class="des-detail">{{ connectionDetail }}</span>
      </template>
      <template v-else>
        <span class="des-pill is-blocked"><Unplug :size="12" /> 未连接</span>
        <span class="des-detail">{{ connectionDetail }}</span>
        <button type="button" class="des-connect" @click="emit('connect-libtv')">
          <PlugZap :size="13" />
          {{ authorizing ? '授权中…' : '连接 LibTV' }}
        </button>
      </template>
    </div>

    <div v-else-if="engine === 'happywan'" class="des-connection">
      <span class="des-pill" :class="happywanReady ? 'is-ok' : 'is-blocked'">
        <PlugZap v-if="happywanReady" :size="12" />
        <Unplug v-else :size="12" />
        {{ happywanPill }}
      </span>
      <span class="des-detail">{{ happywanStatus?.detail || '尚未检测 HappyWan CLI' }}</span>
      <button type="button" class="des-connect" :disabled="happywanBusy" @click="emit('refresh-happywan')">
        <RefreshCw :size="13" :class="{ 'des-spin': happywanBusy }" />
        {{ happywanBusy ? '检测中…' : '重新检测' }}
      </button>
      <div v-if="!happywanReady" class="des-happywan-guide">
        <span v-for="(line, index) in happywanGuidance" :key="index">{{ line }}</span>
      </div>
    </div>

    <dl v-if="engine === 'libtv' || engine === 'happywan'" class="des-recipe" aria-label="引擎配方">
      <div><dt>模型</dt><dd>{{ recipe?.modelKey || '连接后由运行时发现' }}</dd></div>
      <div><dt>单次时长</dt><dd>{{ recipe?.maxDurationSec ? `${recipe.maxDurationSec} 秒` : '待发现' }}</dd></div>
      <div><dt>参考上限</dt><dd>{{ recipe?.maxReferences ?? '待发现' }}</dd></div>
      <div><dt>原生音频</dt><dd>{{ recipe?.nativeAudio === true ? '支持' : recipe?.nativeAudio === false ? '不支持' : '待发现' }}</dd></div>
      <div><dt>语言</dt><dd>{{ recipe?.supportedLanguages?.length ? recipe.supportedLanguages.join(' / ') : '待发现' }}</dd></div>
      <div><dt>价格</dt><dd>{{ priceText }}</dd></div>
    </dl>
    <p v-else class="des-native-note">原生通道沿用提案配方中的媒体模型与制作档位，引擎信息随派发任务交给 AI 短剧导演。</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Clapperboard, Cpu, PlugZap, RefreshCw, Terminal, Unplug } from 'lucide-vue-next';
import { normalizeDramaEngineRecipe, type DramaEngineId, type DramaProject } from '@yan-zhi/shared';
import type { DramaEngineProbeState } from './useDramaLibtvChannel';

const props = defineProps<{
  project: DramaProject;
  isConnected: boolean;
  connectionDetail: string;
  authorizing?: boolean;
  happywanStatus?: DramaEngineProbeState;
  happywanBusy?: boolean;
}>();

const emit = defineEmits<{
  (event: 'select-engine', engine: DramaEngineId): void;
  (event: 'connect-libtv'): void;
  (event: 'refresh-happywan'): void;
}>();

const selectedProposal = computed(() => props.project.proposals.find(
  (proposal) => proposal.id === props.project.selectedProposalId,
) || props.project.proposals[0]);

const engine = computed<DramaEngineId>(() => selectedProposal.value
  ? normalizeDramaEngineRecipe(selectedProposal.value.recipe?.engineRecipe)?.engine || 'native'
  : 'native');

const recipe = computed(() => selectedProposal.value
  ? normalizeDramaEngineRecipe(selectedProposal.value.recipe?.engineRecipe)
  : undefined);

const priceText = computed(() => {
  const pricing = recipe.value?.pricing;
  if (!pricing || pricing.source === 'unknown' || !Number.isFinite(pricing.perSecond)) {
    return '以平台实时结果为准';
  }
  return `约 ¥${(pricing.perSecond as number).toFixed(2)} / 秒（${pricing.source === 'provider-live' ? '实时' : '手工录入'}）`;
});

const happywanReady = computed(() => props.happywanStatus?.status === 'ready');
const happywanPill = computed(() => ({
  ready: '已登录',
  installed: '未登录',
  needs_auth: '未登录',
  not_installed: '未安装',
  not_connected: '未接入',
  error: '检测失败',
}[props.happywanStatus?.status || 'error'] || '待检测'));
const happywanGuidance = computed(() => {
  const guidance = props.happywanStatus?.guidance || [];
  return guidance.length ? guidance : ['安装或登录后再点“重新检测”。'];
});
</script>

<style scoped>
.des {
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-bg-color);
}

.des-head span {
  color: var(--el-color-primary);
  font-size: 10px;
  font-weight: 700;
}

.des-head p {
  margin: 3px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.6;
}

.des-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-top: 10px;
}

.des-option {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
  font: inherit;
  cursor: pointer;
  text-align: left;
}

.des-option:hover {
  border-color: var(--el-color-primary);
}

.des-option.is-active {
  border-color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 6%, var(--el-bg-color));
}

.des-option span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
}

.des-option small {
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.des-connection {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.des-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
}

.des-pill.is-ok {
  color: var(--el-color-success);
  background: color-mix(in srgb, var(--el-color-success) 12%, transparent);
}

.des-pill.is-blocked {
  color: var(--el-color-warning);
  background: color-mix(in srgb, var(--el-color-warning) 12%, transparent);
}

.des-detail {
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.des-connect {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border: 1px solid var(--el-color-primary);
  border-radius: 6px;
  background: var(--el-color-primary);
  color: var(--el-color-white);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.des-connect:disabled {
  opacity: .55;
  cursor: wait;
}

.des-spin {
  animation: des-spin .8s linear infinite;
}

@keyframes des-spin {
  to { transform: rotate(360deg); }
}

.des-happywan-guide {
  flex: 1 1 100%;
  display: grid;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 5px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.5;
}

.des-recipe {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px 14px;
  margin: 10px 0 0;
}

.des-recipe div {
  display: flex;
  flex-direction: column;
}

.des-recipe dt {
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.des-recipe dd {
  margin: 1px 0 0;
  color: var(--el-text-color-primary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.des-native-note {
  margin: 8px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

@media (max-width: 760px) {
  .des-options { grid-template-columns: 1fr; }
  .des-recipe { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
