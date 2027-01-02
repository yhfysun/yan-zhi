<!-- FilterBar.vue —— 插槽式筛选栏（应用全面重构总方案 §四，批次 3，2027-01-02）
     架构审查 §八-16：插槽式，不做 filters schema 配置驱动万能组件。
     默认插槽：筛选控件（select / input / segmented 等）；actions：右侧操作按钮；summary：可选结果计数。
     契约：筛选条件固定顶部（sticky 默认开）+ 列表区独立滚动；控高走 --ctl-h，发丝线分隔。 -->
<template>
  <div
    class="yz-filterbar"
    :class="{ 'is-sticky': sticky, 'is-compact': compact }"
    data-yz-id="filter-bar"
    role="search"
    :aria-label="ariaLabel"
  >
    <div class="fb-main">
      <slot />
    </div>
    <div v-if="$slots.summary" class="fb-summary">
      <slot name="summary" />
    </div>
    <div v-if="$slots.actions" class="fb-actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<script lang="ts" setup>
withDefaults(
  defineProps<{
    /** 筛选区吸顶固定（默认开）：放在独立滚动容器内时随滚动固定在顶部，不把筛选条件滚走 */
    sticky?: boolean;
    /** 紧凑档：内嵌在面板/抽屉里时收窄上下留白 */
    compact?: boolean;
    /** 无障碍名称 */
    ariaLabel?: string;
  }>(),
  { sticky: true, compact: false, ariaLabel: '筛选栏' },
);
</script>

<style scoped>
.yz-filterbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  flex: none;
  gap: var(--space-2, 8px);
  min-height: var(--ctl-h, 32px);
  padding: var(--space-2, 8px) var(--space-3, 12px);
  background: var(--surface-panel, var(--color-surface));
  border-bottom: var(--hairline, 1px) solid var(--color-border);
}
.yz-filterbar.is-sticky {
  position: sticky;
  top: 0;
  z-index: 2;
}
.yz-filterbar.is-compact {
  padding: var(--space-1, 4px) var(--space-2, 8px);
}
.fb-main {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  flex: 1 1 auto;
  gap: var(--space-2, 8px);
  min-width: 0;
  min-height: var(--ctl-h, 32px);
}
.fb-summary {
  flex-shrink: 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-sm, 12px);
  white-space: nowrap;
}
.fb-actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: var(--space-2, 8px);
  margin-left: auto;
}
@media (max-width: 767px) {
  .yz-filterbar {
    padding: var(--space-1, 4px) var(--space-2, 8px);
  }
}
</style>
