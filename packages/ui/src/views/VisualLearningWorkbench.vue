<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  visualLearningSceneForCourse,
  visualLearningSubjectForKey,
  type VisualLearningSceneId,
} from '@yan-zhi/shared';
import VisualLearningMode from '../components/learning/visual/VisualLearningMode.vue';

const route = useRoute();
const router = useRouter();
const subjectKey = computed(() => typeof route.query.subject === 'string' ? route.query.subject : '');
const courseName = computed(() => typeof route.query.course === 'string' ? route.query.course : '');
const initialSubject = computed(() => visualLearningSubjectForKey(subjectKey.value) || undefined);
const requestedScene = computed<VisualLearningSceneId | undefined>(() =>
  typeof route.query.scene === 'string'
    ? route.query.scene as VisualLearningSceneId
    : undefined,
);
const initialSceneId = computed(() =>
  requestedScene.value || visualLearningSceneForCourse(subjectKey.value, courseName.value) || undefined,
);
const fromLearning = computed(() => route.query.from === 'learning');

function returnToLearning(): void {
  void router.push('/learning-v2');
}
</script>

<template>
  <section class="visual-learning-workbench" aria-label="视觉学习模式">
    <div v-if="fromLearning" class="visual-learning-context">
      <span>从学习模式进入 · {{ courseName }}</span>
      <button type="button" @click="returnToLearning">返回原课程</button>
    </div>
    <VisualLearningMode
      embedded
      :initial-subject="initialSubject"
      :initial-scene-id="initialSceneId"
      :context-course="courseName"
    />
  </section>
</template>

<style scoped>
.visual-learning-workbench {
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  overflow: hidden;
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--color-primary-light-9, #edf5f1) 78%, transparent), transparent 42%),
    var(--color-bg, #eef2ef);
}

.visual-learning-context {
  display: flex;
  min-height: var(--ctl-h);
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--color-primary, #2f6d54) 20%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-surface, #fff) 88%, transparent);
  color: var(--color-text-secondary, #52615c);
  font-size: 11px;
}

.visual-learning-context button {
  min-height: var(--ctl-h);
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary, #2f6d54) 28%, transparent);
  border-radius: 6px;
  background: transparent;
  color: var(--color-primary, #2f6d54);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.visual-learning-workbench > :deep(.visual-learning-mode) {
  flex: 1;
}

@media (max-width: 760px) {
  .visual-learning-workbench {
    padding: 8px;
  }
}
</style>
