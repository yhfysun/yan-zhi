<!--
  DiffOptionsBar.vue —— 对比中心「选项条」：忽略口径 + 主按钮

  为什么拆出来：
    · 选项条是"改差异口径"的独立开关组，跟来源栏、详情区、写回都没有耦合；
      它和主按钮（开始 / 重新对比 / 对比中…）一起构成"发起一次对比"的唯一入口，
      放在同一个组件里，改文案或加选项时不用碰 DiffHub 的其它 2000 行。
    · 组件只负责显示与发事件：选项值仍在父级（要持久化、要参与 /diff/compare 的 options、
      要按目录模式 300ms 自动重跑），本组件不持有任何业务状态、不发请求。
    · 文案「选项已改…」「开始对比 / 重新对比 / 对比中…」原样保留 —— 集成测试按这些文字断言。
-->
<template>
  <section class="dh-options">
    <el-checkbox
      :model-value="ignoreWhitespace"
      @update:model-value="(v) => emit('update:ignoreWhitespace', Boolean(v))"
    >忽略空白</el-checkbox>
    <el-checkbox
      :model-value="ignoreEol"
      @update:model-value="(v) => emit('update:ignoreEol', Boolean(v))"
    >忽略换行(CRLF)</el-checkbox>
    <el-checkbox
      :model-value="ignoreCase"
      @update:model-value="(v) => emit('update:ignoreCase', Boolean(v))"
    >忽略大小写</el-checkbox>
    <el-checkbox
      :model-value="onlyDiff"
      @update:model-value="(v) => emit('update:onlyDiff', Boolean(v))"
    >只看差异</el-checkbox>
    <label class="dh-opt">
      附加忽略 glob
      <input
        v-model="globModel"
        class="dh-glob"
        placeholder="逗号分隔，如 *.log, dist/*"
        spellcheck="false"
        @keyup.enter="emit('run')"
      />
    </label>
    <!-- 选项只改口径、不重算就看不到效果 → 改完必须给显式反馈（目录模式会自动重跑） -->
    <span v-if="optionsDirty && !loading" class="dh-opt-dirty">
      <el-icon :size="12"><Warning /></el-icon>
      {{ lastMode === 'dir' ? '选项已改，正在自动重新对比…' : '选项已改，点「重新对比」才会生效' }}
    </span>
    <span class="dh-spacer"></span>
    <button
      class="dh-btn primary"
      :class="{ dirty: optionsDirty && !loading }"
      type="button"
      :disabled="loading"
      title="开始 / 重新对比（Ctrl / ⌘ + Enter）"
      @click="emit('run')"
    >
      <el-icon :size="13"><View /></el-icon>{{ loading ? '对比中…' : optionsDirty ? '重新对比' : '开始对比' }}
    </button>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ElCheckbox, ElIcon } from 'element-plus';
import { View, Warning } from '@element-plus/icons-vue';

const props = defineProps<{
  ignoreWhitespace: boolean;
  ignoreEol: boolean;
  ignoreCase: boolean;
  onlyDiff: boolean;
  glob: string;
  /** 当前结果是不是用"旧选项"算出来的（改完选项还没重算） */
  optionsDirty: boolean;
  /** 上一次成功的对比模式（''=还没对比过）：决定「选项已改」的文案 */
  lastMode: 'dir' | 'text' | 'threeway' | '';
  loading: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:ignoreWhitespace', value: boolean): void;
  (e: 'update:ignoreEol', value: boolean): void;
  (e: 'update:ignoreCase', value: boolean): void;
  (e: 'update:onlyDiff', value: boolean): void;
  (e: 'update:glob', value: string): void;
  (e: 'run'): void;
}>();

/**
 * glob 用 writable computed 走 v-model：与父级原来的输入行为（含输入法组词守卫）一致。
 * 其它四项是 checkbox，用 :model-value + 显式 update 事件，避免布尔/字符串混型的隐式转换。
 */
const globModel = computed<string>({
  get: () => props.glob,
  set: (value) => emit('update:glob', value),
});
</script>

<style scoped>
.dh-options {
  flex: none;
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding: 4px 14px;
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
  background: var(--el-fill-color-lighter, rgba(0, 0, 0, 0.02));
}
.dh-opt {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--el-text-color-regular);
}
.dh-glob {
  width: 210px;
  height: 24px;
  padding: 0 8px;
  font-size: 12px;
  border-radius: 6px;
  border: 1px solid var(--el-border-color, #d1d5db);
  background: var(--el-bg-color, #fff);
  color: var(--el-text-color-primary);
  outline: none;
}
.dh-glob:focus { border-color: var(--el-color-primary); }
.dh-opt-dirty {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 11px;
  color: #92400e;
  background: color-mix(in srgb, #f59e0b 14%, transparent);
}
.dh-spacer { flex: 1; }

/* 移动端（≤900px）：选项条换行 + 触控目标放大 */
@media (max-width: 900px) {
  .dh-options { gap: 8px 12px; padding: 6px 10px; }
  /* el-checkbox 默认高度偏小：给整行留出可点区域 */
  .dh-options :deep(.el-checkbox) { height: 40px; margin-right: 0; }
  .dh-glob { width: 100%; height: 40px; font-size: 14px; }
}
</style>
