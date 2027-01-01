<template>
  <div class="setting-row" :class="{ 'is-label-less': !label || !label.trim() }">
    <div v-if="label && label.trim()" class="setting-row-label">
      <span class="setting-row-label-text">{{ label }}</span>
      <!-- 说明收进 hover 图标，不占行高、不换行（2027-01-01 用户拍板） -->
      <el-tooltip v-if="tip" :content="tip" placement="top" :show-after="100" :hide-after="0">
        <el-icon class="setting-row-tip-icon"><QuestionFilled /></el-icon>
      </el-tooltip>
    </div>
    <div class="setting-row-body">
      <div class="setting-row-content">
        <slot />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { QuestionFilled } from '@element-plus/icons-vue';

/**
 * 设置行：label（+ 说明图标）+ 控件。
 * - 默认布局对齐 el-form-item（label 右对齐、宽 160px、控件在右侧内容区），
 *   用于替换 Settings 等页的 el-form-item 手写行；
 * - tip 不再作为独立段落占行：统一挂在 label 末尾的问号图标上，hover 显示完整说明；
 * - 垂直布局（label 在上）等特殊形态由使用方 scoped 样式覆盖（见 EnvConfig.vue）。
 */
withDefaults(
  defineProps<{
    label: string;
    /** 说明文字（hover 图标展示） */
    tip?: string;
    /** 兼容旧调用：说明已统一走图标，不再改变排版 */
    tipAfter?: boolean;
  }>(),
  { tip: '', tipAfter: false },
);
</script>

<style scoped>
.setting-row {
  display: flex;
  align-items: flex-start;
  margin-bottom: 8px;
}
.setting-row-label {
  flex: none;
  width: var(--setting-row-label-width, 160px);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  padding: 2px 0;
  font-size: 14px;
  line-height: 1.35;
  color: var(--el-text-color-regular);
  text-align: right;
  /* 不拆英文/数字单词（曾把 USD→CNY 断成 CN / Y）；长标签在自然断点换行且垂直居中 */
  overflow-wrap: break-word;
}
.setting-row-label-text { min-width: 0; }
.setting-row-tip-icon {
  flex: none;
  font-size: 13px;
  color: var(--el-text-color-placeholder);
  cursor: help;
  transition: color .15s;
}
.setting-row-tip-icon:hover { color: var(--el-color-primary); }
.setting-row-body {
  flex: 1;
  min-width: 0;
}
.setting-row-content {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  min-height: 28px;
}
</style>
