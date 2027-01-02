<!-- CompositionReferencePanel.vue —— 构图参考编号库（2027-01-02）
     依据 350 种排版分类图鉴目录；只输出构图编号提示词，不返回参考图冒充结果，
     不触碰生图模型选项/额度链路（见 docs/CodeGraph与智造设计生图稳定性规范.md）。 -->
<template>
  <el-dialog v-model="visible" title="构图参考 · 按编号试排" width="760px" append-to-body>
    <div class="crp-bar">
      <el-input v-model="keyword" size="small" clearable placeholder="搜索编号 / 名称 / 主题" class="crp-search" />
      <el-select v-model="category" size="small" class="crp-cat">
        <el-option label="全部分类" value="全部" />
        <el-option v-for="c in COMPOSITION_CATEGORIES" :key="c" :label="c" :value="c" />
      </el-select>
      <span class="crp-selected">已选 {{ selectedCodes.length }} 个编号</span>
    </div>
    <div class="crp-grid" role="listbox" aria-label="构图编号列表">
      <button
        v-for="item in filtered"
        :key="item.code"
        type="button"
        class="crp-item"
        :class="{ 'is-selected': selectedCodes.includes(item.code) }"
        :aria-selected="selectedCodes.includes(item.code)"
        @click="toggle(item.code)"
      >
        <span class="crp-code">{{ String(item.code).padStart(3, '0') }}</span>
        <span class="crp-name">{{ item.name }}</span>
        <span class="crp-hint">{{ item.hint }}</span>
      </button>
      <div v-if="!filtered.length" class="crp-empty">没有匹配的构图编号，换个关键词试试</div>
    </div>
    <div v-if="prompt" class="crp-prompt">{{ prompt }}</div>
    <template #footer>
      <el-button size="small" @click="selectedCodes = []">清空</el-button>
      <el-button size="small" @click="visible = false">取消</el-button>
      <el-button size="small" type="primary" :disabled="!selectedCodes.length" @click="apply">注入提示词</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  COMPOSITION_CATEGORIES,
  buildCompositionPrompt,
  searchCompositions,
} from '../../utils/composition-catalog';

const visible = defineModel<boolean>('visible', { default: false });
const emit = defineEmits<{ apply: [prompt: string] }>();
const keyword = ref('');
const category = ref('全部');
const selectedCodes = ref<number[]>([]);

const filtered = computed(() => searchCompositions(keyword.value, category.value));
const prompt = computed(() => buildCompositionPrompt(selectedCodes.value));

function toggle(code: number): void {
  const idx = selectedCodes.value.indexOf(code);
  if (idx >= 0) selectedCodes.value.splice(idx, 1);
  else selectedCodes.value.push(code);
}
function apply(): void {
  if (!prompt.value) return;
  emit('apply', prompt.value);
  visible.value = false;
}
</script>

<style scoped>
.crp-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.crp-search { flex: 1; }
.crp-cat { width: 140px; }
.crp-selected { font-size: 11px; color: var(--color-text-tertiary); }
.crp-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; max-height: 340px; overflow-y: auto; }
.crp-item { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; text-align: left; padding: 8px 10px; border: 1px solid var(--color-border); border-radius: var(--radius-xs); background: var(--color-surface); color: var(--color-text); cursor: pointer; }
.crp-item:hover, .crp-item.is-selected { background: var(--color-primary-soft); border-color: var(--color-primary-ring); }
.crp-code { font-size: 10px; color: var(--color-primary); font-weight: 700; }
.crp-name { font-size: 12px; font-weight: 600; }
.crp-hint { font-size: 11px; color: var(--color-text-secondary); }
.crp-empty { grid-column: 1 / -1; padding: 20px; text-align: center; color: var(--color-text-tertiary); font-size: 12px; }
.crp-prompt { margin-top: 10px; padding: 8px; border: 1px solid var(--color-border); border-radius: var(--radius-xs); background: var(--color-surface-hover); font-size: 11px; white-space: pre-wrap; max-height: 110px; overflow: auto; color: var(--color-text-secondary); }
</style>
