<!-- OnboardingGuide.vue —— 首次启动三步引导（总方案 §六，批次 6，2027-01-02）
     首次启动弹出（isOnboardingDone()=false 且非 bare 路由），可跳过；
     完成后写标记 + emit('done')；样式全 token 化，弹窗不透明独立表面。 -->
<template>
  <Teleport to="body">
    <div v-if="visible" class="yz-onb-overlay" @mousedown.self="skip">
      <div class="yz-onb-panel" role="dialog" aria-modal="true" aria-label="新手引导">
        <div class="onb-head">
          <b>欢迎使用言智</b>
          <span>3 步上手 · 随时可跳过</span>
        </div>
        <div class="onb-steps">
          <div
            v-for="(step, i) in ONBOARDING_STEPS"
            :key="i"
            class="onb-step"
            :class="{ on: i === current }"
          >
            <span class="onb-no">{{ i + 1 }}</span>
            <div class="onb-body">
              <b>{{ step.title }}</b>
              <p>{{ step.desc }}</p>
              <i>{{ step.hint }}</i>
            </div>
          </div>
        </div>
        <div class="onb-foot">
          <button type="button" class="onb-btn ghost" @click="skip">跳过</button>
          <button
            v-if="current < ONBOARDING_STEPS.length - 1"
            type="button"
            class="onb-btn primary"
            @click="current++"
          >
            下一步
          </button>
          <button v-else type="button" class="onb-btn primary" @click="finish">开始使用</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import { ONBOARDING_STEPS, doneOnboarding } from '../../utils/onboarding';

const emit = defineEmits<{ (e: 'done'): void }>();
const visible = ref(true);
const current = ref(0);

function skip() {
  visible.value = false;
  doneOnboarding();
  emit('done');
}
function finish() {
  skip();
}
</script>

<style scoped>
.yz-onb-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-overlay, 3000);
  background: var(--viz-scrim, rgb(4 5 7 / 80%));
  display: flex;
  align-items: center;
  justify-content: center;
}
.yz-onb-panel {
  width: min(460px, calc(100vw - 48px));
  background: var(--surface-modal, var(--color-surface));
  border-radius: var(--radius-lg, 14px);
  box-shadow: var(--shadow-3);
  padding: var(--space-5, 24px);
}
.onb-head {
  display: flex;
  align-items: baseline;
  gap: var(--space-2, 8px);
  margin-bottom: var(--space-4, 16px);
}
.onb-head b {
  font-size: var(--font-size-lg, 16px);
  color: var(--color-text);
}
.onb-head span {
  font-size: var(--font-size-sm, 12px);
  color: var(--color-text-tertiary);
}
.onb-steps {
  display: flex;
  flex-direction: column;
  gap: var(--space-2, 8px);
}
.onb-step {
  display: flex;
  gap: var(--space-3, 12px);
  padding: var(--space-3, 12px);
  border-radius: var(--radius-card, 8px);
  border: var(--hairline, 1px) solid var(--color-border);
  transition: border-color var(--motion-fast, 120ms) var(--ease-standard), background var(--motion-fast, 120ms) var(--ease-standard);
}
.onb-step.on {
  border-color: var(--color-primary, rgb(59 130 246 / 100%));
  background: var(--state-info-soft, rgb(59 130 246 / 12%));
}
.onb-no {
  width: 24px;
  height: 24px;
  border-radius: var(--radius-pill, 999px);
  background: var(--color-primary, rgb(59 130 246 / 100%));
  color: rgb(255 255 255 / 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--font-size-sm, 12px);
  font-weight: 700;
  flex-shrink: 0;
}
.onb-body b {
  font-size: var(--font-size-base, 13px);
  color: var(--color-text);
}
.onb-body p {
  font-size: var(--font-size-sm, 12px);
  color: var(--color-text-secondary);
  margin: 2px 0;
}
.onb-body i {
  font-style: normal;
  font-size: var(--font-size-xs, 11px);
  color: var(--color-text-tertiary);
}
.onb-foot {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2, 8px);
  margin-top: var(--space-4, 16px);
}
.onb-btn {
  height: var(--ctl-h, 32px);
  padding: 0 var(--space-4, 16px);
  border-radius: var(--radius-card, 8px);
  font-size: var(--font-size-base, 13px);
  cursor: pointer;
  border: var(--hairline, 1px) solid var(--color-border-strong);
  background: var(--color-surface);
  color: var(--color-text);
  transition: background var(--motion-fast, 120ms) var(--ease-standard);
}
.onb-btn.primary {
  background: var(--color-primary, rgb(59 130 246 / 100%));
  border-color: var(--color-primary, rgb(59 130 246 / 100%));
  color: rgb(255 255 255 / 100%);
}
.onb-btn.primary:hover {
  filter: brightness(1.06);
}
.onb-btn.ghost:hover {
  background: var(--color-surface-hover);
}
</style>
