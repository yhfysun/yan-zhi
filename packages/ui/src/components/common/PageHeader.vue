<!-- PageHeader.vue —— 统一页头（应用全面重构总方案 §四，批次 3，2027-01-02）
     收敛各页自写的标题区：左侧标题/副题，右侧动作区（slot），下方工具条（slot）。
     密度走 tokens v2（--ctl-h / --font-size-*），发丝线分隔，不做卡片套卡片。 -->
<template>
  <header class="yz-page-header" :class="{ 'is-titleless': hideTitle }" :aria-label="hideTitle ? title : undefined" data-yz-id="page-header">
    <div class="ph-row">
      <div v-if="!hideTitle" class="ph-title-wrap">
        <h2 class="ph-title">{{ title }}</h2>
        <span v-if="subtitle" class="ph-sub">{{ subtitle }}</span>
        <slot name="meta" />
      </div>
      <div v-else class="ph-title-wrap"><slot name="meta" /></div>
      <div class="ph-actions">
        <slot name="actions" />
      </div>
    </div>
    <div v-if="$slots.toolbar" class="ph-toolbar">
      <slot name="toolbar" />
    </div>
  </header>
</template>

<script lang="ts" setup>
defineProps<{ title: string; subtitle?: string; hideTitle?: boolean }>();
</script>

<style scoped>
.yz-page-header {
  display: flex;
  flex-direction: column;
  gap: var(--space-2, 8px);
  padding: var(--space-3, 12px) var(--space-4, 16px);
  border-bottom: var(--hairline, 1px) solid var(--color-border);
  background: var(--surface-panel, var(--color-surface));
}
/* 标题不要时**不占任何纵向空间**：仅把 actions 悬浮到页面右上角，
   不渲染标题/副题/面包屑，真正把空间让给内容（2027-01-02 用户反馈「不要标题是为了节省空间」） */
.yz-page-header.is-titleless {
  height: 0;
  padding: 0;
  border-bottom: 0;
  gap: 0;
  position: relative;
  z-index: 4;
}
.yz-page-header.is-titleless .ph-row {
  position: absolute;
  top: 4px;
  right: 8px;
  min-height: 0;
}
.yz-page-header.is-titleless .ph-title-wrap { display: none; }
.yz-page-header.is-titleless .ph-actions { margin-left: 0; }
.ph-row {
  display: flex;
  align-items: center;
  gap: var(--space-3, 12px);
  min-height: var(--ctl-h, 32px);
}
.ph-title-wrap {
  display: flex;
  align-items: baseline;
  gap: var(--space-2, 8px);
  min-width: 0;
}
.ph-title {
  font-size: var(--font-size-lg, 16px);
  line-height: var(--line-height-lg, 1.5);
  font-weight: 600;
  color: var(--color-text);
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ph-sub {
  font-size: var(--font-size-sm, 12px);
  color: var(--color-text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ph-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: var(--space-2, 8px);
  flex-shrink: 0;
}
.ph-toolbar {
  display: flex;
  align-items: center;
  gap: var(--space-2, 8px);
  min-height: var(--ctl-h, 32px);
}
</style>
