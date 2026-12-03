<template>
  <div class="career-lead-switch" role="group" aria-label="求职工作方式">
    <button
      type="button"
      :class="{ active: currentLead === 'ai' }"
      :aria-pressed="currentLead === 'ai'"
      @click="pick('ai')"
    >
      <Sparkles :size="16" aria-hidden="true" />
      <span>
        <strong>AI 协作</strong>
        <small>筛选、核对、起草</small>
      </span>
    </button>
    <button
      type="button"
      :class="{ active: currentLead === 'human' }"
      :aria-pressed="currentLead === 'human'"
      @click="pick('human')"
    >
      <BriefcaseBusiness :size="16" aria-hidden="true" />
      <span>
        <strong>人工工作台</strong>
        <small>浏览、编辑、确认</small>
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { BriefcaseBusiness, Sparkles } from 'lucide-vue-next';
import { activeMode, leadOf, setLead, setMode, type LeadMode } from '../../stores/mode';

const currentLead = computed(() => leadOf('career'));

function pick(next: LeadMode): void {
  if (next === currentLead.value) return;
  if (activeMode.value !== 'career') setMode('career');
  setLead('career', next);
}
</script>
