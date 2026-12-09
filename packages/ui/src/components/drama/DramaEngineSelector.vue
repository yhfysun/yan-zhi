<template>
  <!-- 方案 §5.1：提案阶段的「执行引擎」选择。
       未完成 LibTV 授权时显示「未连接」+ 一键 OAuth，不把连接按钮藏进设置深处。 -->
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

    <dl v-if="engine === 'libtv'" class="des-recipe" aria-label="引擎配方">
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
import { Clapperboard, Cpu, PlugZap, Unplug } from 'lucide-vue-next';
import { normalizeDramaEngineRecipe, type DramaEngineId, type DramaProject } from '@yan-zhi/shared';

const props = defineProps<{
  project: DramaProject;
  isConnected: boolean;
  connectionDetail: string;
  authorizing?: boolean;
}>();

const emit = defineEmits<{
  (event: 'select-engine', engine: DramaEngineId): void;
  (event: 'connect-libtv'): void;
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
  grid-template-columns: repeat(2, minmax(0, 1fr));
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
  .des-recipe { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
