<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { PencilRuler, TriangleAlert } from 'lucide-vue-next';
import VisualLearningMode from '../components/learning/visual/VisualLearningMode.vue';
import { getCustomVisualMode } from '../components/learning/visual/custom-visual-modes';

const route = useRoute();
const router = useRouter();
const modeKey = computed(() => String(route.params.modeKey || ''));
const customMode = computed(() => getCustomVisualMode(modeKey.value));

function editMode(): void {
  void router.push({
    path: '/visual-mode-author',
    query: customMode.value ? { mode: customMode.value.id } : undefined,
  });
}

function openAuthor(): void {
  void router.push('/visual-mode-author');
}
</script>

<template>
  <section v-if="customMode" class="custom-visual-workbench" aria-label="自定义视觉学习模式">
    <header class="custom-visual-context">
      <span>{{ customMode.description || `${customMode.sceneIds.length} 个自定义视觉场景` }}</span>
      <button type="button" @click="editMode">
        <PencilRuler :size="15" />编辑模式
      </button>
    </header>
    <VisualLearningMode
      embedded
      profile-mode
      :show-authoring-entry="false"
      :activities="customMode.activities"
      :mode-title="customMode.name"
      :mode-description="customMode.description"
    />
  </section>

  <section v-else class="custom-visual-missing" role="alert">
    <TriangleAlert :size="28" />
    <h1>自定义模式不存在</h1>
    <p>模式可能已被删除，或当前配置包尚未导入。</p>
    <button type="button" @click="openAuthor">打开模式作者台</button>
  </section>
</template>

<style scoped>
.custom-visual-workbench {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  overflow: hidden;
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--color-primary-light-9, #edf5f1) 78%, transparent), transparent 42%),
    var(--color-bg, #eef2ef);
}

.custom-visual-context {
  display: flex;
  min-height: 38px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--color-primary, #2f6d54) 20%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-surface, #fff) 90%, transparent);
  color: var(--color-text-secondary, #52615c);
  font-size: 11px;
}

.custom-visual-context span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.custom-visual-context button,
.custom-visual-missing button {
  display: inline-flex;
  min-height: 30px;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary, #2f6d54) 28%, transparent);
  border-radius: 6px;
  background: transparent;
  color: var(--color-primary, #2f6d54);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.custom-visual-workbench > :deep(.visual-learning-mode) {
  flex: 1;
}

.custom-visual-missing {
  display: grid;
  min-height: 100%;
  place-content: center;
  justify-items: center;
  gap: 10px;
  padding: 24px;
  color: var(--color-text-secondary, #52615c);
  text-align: center;
}

.custom-visual-missing h1 {
  margin: 0;
  color: var(--color-text, #17211e);
  font-size: 22px;
}

.custom-visual-missing p {
  margin: 0;
  font-size: 13px;
}

@media (max-width: 760px) {
  .custom-visual-workbench {
    padding: 8px;
  }

  .custom-visual-context {
    min-height: 44px;
  }
}
</style>
