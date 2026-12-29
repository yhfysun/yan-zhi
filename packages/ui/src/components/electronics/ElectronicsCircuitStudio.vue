<template>
  <div class="ecs-wrap">
    <nav class="ecs-modebar" role="tablist" aria-label="电路设计阶段">
      <div class="ecs-mode-copy">
        <span>电路设计</span>
        <strong>{{ activeView === 'schematic' ? '自由原理图' : 'PCB 布局' }}</strong>
      </div>
      <div class="ecs-steps" role="tablist">
        <button
          type="button"
          role="tab"
          :aria-selected="activeView === 'schematic'"
          :class="{ active: activeView === 'schematic' }"
          @click="activeView = 'schematic'"
        >
          <span>01</span><Waypoints :size="13" />原理图
        </button>
        <i />
        <button
          type="button"
          role="tab"
          :aria-selected="activeView === 'pcb'"
          :class="{ active: activeView === 'pcb' }"
          @click="activeView = 'pcb'"
        >
          <span>02</span><CircuitBoard :size="13" />PCB 布局
        </button>
      </div>
      <span class="ecs-hint">{{ activeView === 'schematic'
        ? '器件、引脚与导线实时形成网络表'
        : '原型布局与 Gerber 仍需 KiCad/DFM 复核' }}</span>
    </nav>

    <div class="ecs-body">
      <ElectronicsSchematicStudio
        v-show="activeView === 'schematic'"
        @summary="schematicSummary = $event"
        @notice="emit('notice', $event)"
        @ai-context="emit('ai-context', $event)"
        @open-board="openBoard"
      />
      <ElectronicsBoardStudio
        v-show="activeView === 'pcb'"
        :key="boardKey"
        @summary="boardSummary = $event"
        @notice="emit('notice', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { CircuitBoard, Waypoints } from 'lucide-vue-next';
import ElectronicsSchematicStudio from './ElectronicsSchematicStudio.vue';
import ElectronicsBoardStudio from './ElectronicsBoardStudio.vue';

const emit = defineEmits<{
  summary: [summary: Record<string, unknown>];
  notice: [message: string];
  'ai-context': [context: string];
}>();

const activeView = ref<'schematic' | 'pcb'>('schematic');
const schematicSummary = ref<Record<string, unknown>>({
  tab: 'board',
  title: '低电压智能开关原理图',
  ready: true,
  stats: '7 器件 · 8 网络 · 0 ERC 错误',
  detail: '原理图 ERC 通过；可生成可读网表并同步到 PCB 原型',
});
const boardSummary = ref<Record<string, unknown>>({
  tab: 'board',
  title: '低电压智能开关控制板',
  ready: true,
  stats: '7 器件 · 8 网络 · 3 类 BOM',
  detail: '可导出原型 Gerber，投板前仍需 KiCad/DFM',
});
const boardKey = ref(0);

const currentSummary = computed(() => (
  activeView.value === 'schematic' ? schematicSummary.value : boardSummary.value
));

function openBoard(): void {
  boardKey.value += 1;
  activeView.value = 'pcb';
}

watch(currentSummary, (summary) => emit('summary', summary), { immediate: true, deep: true });
</script>

<style scoped>
.ecs-wrap {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: 45px minmax(0, 1fr);
  overflow: hidden;
  background: var(--surface-canvas);
}

.ecs-modebar {
  display: grid;
  grid-template-columns: minmax(130px, 1fr) auto minmax(180px, 1fr);
  align-items: center;
  gap: 10px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.ecs-mode-copy {
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.ecs-mode-copy span { color: var(--color-text-tertiary); font-size: 8px; }
.ecs-mode-copy strong { font-size: 10px; }

.ecs-steps {
  display: flex;
  align-items: center;
  gap: 4px;
}

.ecs-steps button {
  min-height: 31px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 4px;
  color: var(--color-text-tertiary);
  background: transparent;
  font-size: 9px;
  cursor: pointer;
}

.ecs-steps button span {
  display: grid;
  width: 17px;
  height: 17px;
  place-items: center;
  border-radius: 50%;
  color: var(--color-text-tertiary);
  background: var(--color-bg);
  font: 700 7px/1 var(--font-mono);
}

.ecs-steps button.active {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
  font-weight: 650;
}

.ecs-steps button.active span { color: #fff; background: var(--color-primary); }
.ecs-steps > i { width: 28px; height: 1px; background: var(--color-border); }

.ecs-hint {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 8px;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ecs-body {
  position: relative;
  min-height: 0;
  overflow: hidden;
}

.ecs-body > * {
  position: absolute;
  inset: 0;
}

@media (max-width: 980px) {
  .ecs-modebar { grid-template-columns: auto 1fr; }
  .ecs-mode-copy { display: none; }
  .ecs-steps { justify-self: start; }
  .ecs-hint { display: none; }
}
</style>
