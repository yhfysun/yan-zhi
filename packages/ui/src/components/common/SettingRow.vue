<template>
  <div class="setting-row" :class="{ 'is-label-less': !label || !label.trim(), 'has-tip-after': !!tip && tipAfter }">
    <label v-if="label && label.trim()" class="setting-row-label">{{ label }}</label>
    <div class="setting-row-body">
      <div class="setting-row-content">
        <slot />
      </div>
      <!-- tipAfter 只控制间距紧凑度，不再把说明塞进控件行：所有说明统一落在控件下方，
           与控件列左对齐，避免不同宽度的控件让说明起点飘忽或长说明随机折行。 -->
      <p v-if="tip" class="setting-row-tip setting-row-tip-block" :class="{ 'is-tip-after': tipAfter }">{{ tip }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 设置行：label + 控件（默认插槽）+ 说明文字。
 * - 默认布局对齐 el-form-item（label 右对齐、宽 160px、控件在右侧内容区），
 *   用于替换 Settings 等页的 el-form-item 手写行；
 * - tipAfter：该行的说明更贴近控件（间距更紧凑），但仍统一排在控件下方并与控件列左对齐，
 *   避免同一表单里「开关 + 提示」同行、长说明换行后错位；
 * - 垂直布局（label 在上）等特殊形态由使用方 scoped 样式覆盖（见 EnvConfig.vue）。
 */
withDefaults(
  defineProps<{
    label: string;
    /** 说明文字 */
    tip?: string;
    /** true：说明内联跟在控件后；false（默认）：说明独占一行在控件下方 */
    tipAfter?: boolean;
  }>(),
  { tip: '', tipAfter: false },
);
</script>

<style scoped>
.setting-row {
  display: flex;
  align-items: flex-start;
  margin-bottom: 18px;
}
.setting-row-label {
  flex: none;
  width: var(--setting-row-label-width, 160px);
  padding: 6px 12px 6px 0;
  font-size: 14px;
  line-height: 1.45;
  color: var(--el-text-color-regular);
  text-align: var(--setting-row-label-align, right);
  /* 不拆英文/数字单词（曾把 USD→CNY 断成 CN / Y）；长标签在自然断点换行且垂直居中 */
  overflow-wrap: break-word;
}
.setting-row-body {
  flex: 1;
  min-width: 0;
}
.setting-row-content {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  min-height: 32px;
}
.setting-row-tip {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  line-height: 1.5;
}
.setting-row-tip-block {
  margin: 5px 0 0;
}
.setting-row-tip-block.is-tip-after {
  margin-top: 2px;
}
</style>
