<!-- CommerceWorkflowBoard.vue —— 电商出海 7 步工作流模板（2027-01-02）
     依据 WorkBuddy+PixTV 案例；落在 shop / video-commerce 现有模式内，不新增顶层模式。
     ★ 数据为模板口径，示例一律模拟，禁用真实商品/经营数据。 -->
<template>
  <section class="cwb" data-yz-id="commerce-workflow-board" aria-label="出海工作流模板">
    <div class="cwb-head">
      <b>出海 7 步工作流</b>
      <span class="cwb-dim">模板可裁剪 · 示例数据均为模拟</span>
    </div>
    <div class="cwb-steps">
      <button
        v-for="step in steps"
        :key="step.key"
        type="button"
        class="cwb-step"
        :class="{ 'is-on': activeKey === step.key }"
        @click="activeKey = step.key"
      >
        <span class="cwb-no">{{ String(step.index).padStart(2, '0') }}</span>
        <b>{{ step.label }}</b>
        <small>{{ step.detail }}</small>
      </button>
    </div>
    <div v-if="active" class="cwb-active">
      <div class="cwb-sub">第 {{ active.index }} 步 · {{ active.label }}</div>
      <div class="cwb-tools">
        <span v-for="t in active.tools" :key="t" class="cwb-chip">{{ t }}</span>
      </div>
      <template v-if="active.key === 'shots'">
        <div class="cwb-sub">四类展示图并行</div>
        <div class="cwb-chips">
          <span v-for="s in COMMERCE_SHOT_TYPES" :key="s" class="cwb-chip">{{ s }}</span>
        </div>
      </template>
      <template v-if="active.key === 'video'">
        <div class="cwb-sub">8 大营销分镜模板</div>
        <div class="cwb-chips">
          <span v-for="t in COMMERCE_VIDEO_TEMPLATES" :key="t" class="cwb-chip">{{ t }}</span>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  COMMERCE_SHOT_TYPES,
  COMMERCE_VIDEO_TEMPLATES,
  buildCommerceWorkflow,
} from '../../utils/commerce-workflow';

const steps = buildCommerceWorkflow();
const activeKey = ref(steps[0].key);
const active = computed(() => steps.find((s) => s.key === activeKey.value) || null);
</script>

<style scoped>
.cwb { border: 1px solid var(--color-border); border-radius: var(--radius-card); background: var(--color-surface); overflow: hidden; color: var(--color-text); }
.cwb-head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--color-border); background: var(--color-surface-hover); font-size: 12px; }
.cwb-dim { margin-left: auto; font-size: 11px; color: var(--color-text-tertiary); font-weight: 400; }
.cwb-steps { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; padding: 10px; }
.cwb-step { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; padding: 8px; border: 1px solid var(--color-border); border-radius: var(--radius-xs); background: var(--color-surface); color: var(--color-text); cursor: pointer; text-align: left; }
.cwb-step.is-on { background: var(--color-primary-soft); border-color: var(--color-primary-ring); }
.cwb-no { font-size: 10px; color: var(--color-primary); font-weight: 700; }
.cwb-step b { font-size: 12px; }
.cwb-step small { font-size: 10px; color: var(--color-text-tertiary); line-height: 1.4; }
.cwb-active { padding: 0 12px 12px; }
.cwb-sub { font-size: 11px; font-weight: 650; color: var(--color-text-secondary); margin: 6px 0; }
.cwb-chips, .cwb-tools { display: flex; flex-wrap: wrap; gap: 5px; }
.cwb-chip { font-size: 11px; padding: 2px 7px; border-radius: var(--radius-xs); background: var(--color-primary-soft); color: var(--color-primary); }
@media (max-width: 900px) { .cwb-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
