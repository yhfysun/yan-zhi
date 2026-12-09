<template>
  <!-- 方案 §5.4 生产前确认：消费 production_confirm 的确认单。
       试拍与批量分开授权；budgetExceeded 时必须勾选二次确认才能继续。 -->
  <div class="dpc-mask" @click.self="emit('cancel')">
    <section class="dpc" role="dialog" aria-modal="true" aria-labelledby="dpc-title">
      <header class="dpc-head">
        <span class="dpc-kicker">生产前确认</span>
        <h2 id="dpc-title">{{ plan.authorizationScope === 'batch' ? '批量生产授权' : '单镜试拍授权' }}</h2>
        <button type="button" class="dpc-close" aria-label="关闭" @click="emit('cancel')">
          <X :size="14" />
        </button>
      </header>

      <dl class="dpc-facts">
        <div><dt>执行引擎</dt><dd>{{ plan.engineLabel }}</dd></div>
        <div><dt>真实模型</dt><dd>{{ plan.modelLabel }}</dd></div>
        <div><dt>生产范围</dt><dd>{{ scopeLabel }} · {{ plan.shotCount }} 镜</dd></div>
        <div><dt>预计时长</dt><dd>{{ plan.totalDurationSec }} 秒</dd></div>
        <div><dt>参考数量</dt><dd>{{ plan.referenceCount }} 项</dd></div>
        <div v-if="plan.size"><dt>输出规格</dt><dd>{{ plan.size }}</dd></div>
        <div><dt>原生音频</dt><dd>{{ plan.nativeAudio ? '开启' : '关闭' }}</dd></div>
        <div v-if="plan.languages.length"><dt>语言</dt><dd>{{ plan.languages.join(' / ') }}</dd></div>
        <div><dt>当前 Skill</dt><dd>{{ plan.skill || '默认导演流程' }}</dd></div>
      </dl>

      <div class="dpc-cost">
        <span>
          <strong>{{ plan.estimatedCostCny !== undefined ? `¥${plan.estimatedCostCny.toFixed(2)}` : '价格待实时询价' }}</strong>
          <small>
            {{ plan.pricingSource === 'provider-live' ? '实时价' : plan.pricingSource === 'manual' ? '手工价' : '价格来源未知，以实际账单为准' }}
            <template v-if="plan.budgetRemainingCny !== undefined"> · 预算余量 ¥{{ plan.budgetRemainingCny.toFixed(2) }}</template>
          </small>
        </span>
        <span v-if="plan.budgetExceeded" class="dpc-over">预计费用超出预算余量</span>
      </div>

      <ul v-if="plan.warnings.length" class="dpc-warnings">
        <li v-for="warning in plan.warnings" :key="warning">{{ warning }}</li>
      </ul>

      <p class="dpc-fallback">失败回退：{{ plan.fallback }}</p>

      <label v-if="plan.budgetExceeded" class="dpc-confirm-over">
        <input v-model="overBudgetConfirmed" type="checkbox" />
        我知道本次会超出预算余量，仍要求继续付费生成。
      </label>

      <footer class="dpc-actions">
        <button type="button" class="dpc-btn" @click="emit('cancel')">取消</button>
        <button
          type="button"
          class="dpc-btn dpc-btn-primary"
          :disabled="plan.budgetExceeded && !overBudgetConfirmed"
          @click="emit('confirm', plan.authorizationScope)"
        >
          {{ plan.authorizationScope === 'batch' ? '授权批量生产' : '授权试拍' }}
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { X } from 'lucide-vue-next';
import type { DramaProductionConfirmPlan } from '@yan-zhi/shared';

const props = defineProps<{ plan: DramaProductionConfirmPlan }>();

const emit = defineEmits<{
  (event: 'confirm', scope: DramaProductionConfirmPlan['authorizationScope']): void;
  (event: 'cancel'): void;
}>();

const overBudgetConfirmed = ref(false);

const scopeLabel = computed(() =>
  ({ shot: '单镜', scene: '整场', episode: '整集' })[props.plan.scope] || props.plan.scope);
</script>

<style scoped>
.dpc-mask {
  position: absolute;
  inset: 0;
  z-index: var(--z-modal, 40);
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--surface-canvas) 72%, transparent);
}

.dpc {
  width: min(520px, calc(100% - 32px));
  max-height: 86%;
  overflow-y: auto;
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
  color: var(--color-text);
}

.dpc-head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}

.dpc-kicker {
  color: var(--color-primary);
  font-size: var(--font-size-xs);
  font-weight: 700;
}

.dpc-head h2 {
  flex: 1 1 auto;
  margin: 2px 0 0;
  font-size: var(--font-size-md);
  font-weight: 600;
}

.dpc-close {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
}

.dpc-facts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2) var(--space-3);
  margin: var(--space-3) 0 0;
}

.dpc-facts dt {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.dpc-facts dd {
  margin: 1px 0 0;
  color: var(--color-text);
  font-size: var(--font-size-xs);
  font-variant-numeric: tabular-nums;
  word-break: break-all;
}

.dpc-cost {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  margin-top: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
}

.dpc-cost strong {
  font-size: var(--font-size-md);
  font-variant-numeric: tabular-nums;
}

.dpc-cost small {
  display: block;
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.dpc-over {
  color: var(--color-danger);
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.dpc-warnings {
  margin: var(--space-2) 0 0;
  padding-left: 18px;
  color: var(--color-warning, var(--color-text-secondary));
  font-size: var(--font-size-xs);
  line-height: var(--line-height-sm);
}

.dpc-fallback {
  margin: var(--space-2) 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  line-height: var(--line-height-xs);
}

.dpc-confirm-over {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin-top: var(--space-2);
  color: var(--color-text);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.dpc-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-3);
}

.dpc-btn {
  min-height: 30px;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.dpc-btn-primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--viz-on-solid);
}

.dpc-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
</style>
