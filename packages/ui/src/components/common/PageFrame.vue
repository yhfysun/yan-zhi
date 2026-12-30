<!--
  PageFrame.vue — 桌面应用统一页面骨架（2026-11-02）

  结构：固定页头（标题 + 说明 + 右侧操作）→ 固定工具条（搜索/筛选）→ 内容区自滚。
  目的：所有管理页共享同一副"不会整页上下滚"的框架，滚动时页头与工具条不动。

  用法：
    <PageFrame title="模型平台管理" subtitle="…">
      <template #actions>…右侧操作按钮…</template>
      <template #toolbar>…搜索/筛选工具条…</template>
      …内容…
    </PageFrame>

  两栏工作区（列表 + 详情）用 :scroll="false" + 内容内部各自滚动；
  全出血布局（贴边分栏）用 :pad="false"。
-->
<template>
  <section class="page-frame" :class="{ 'is-flush': !pad }" data-page-frame>
    <header
      v-if="title || subtitle || $slots.back || $slots.actions"
      class="pf-header"
      :class="{ compact, 'has-back': !!$slots.back, 'has-actions': !!$slots.actions }"
    >
      <div class="pf-heading">
        <slot name="back" />
        <div class="pf-text">
          <h2 v-if="title" class="pf-title">{{ title }}</h2>
          <!-- compact 模式不渲染副标题：工作台类页面垂直空间优先给有效内容 -->
          <p v-if="subtitle && !compact" class="pf-subtitle">{{ subtitle }}</p>
        </div>
      </div>
      <div v-if="$slots.actions" class="pf-actions">
        <slot name="actions" />
      </div>
    </header>

    <div v-if="$slots.toolbar" class="pf-toolbar">
      <slot name="toolbar" />
    </div>

    <div class="pf-body" :class="{ 'no-scroll': !scroll, 'no-pad': !pad }">
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    title?: string;
    subtitle?: string;
    /** 内容区是否自滚（默认 true）。false = 交给内部各栏自己滚（列表 + 详情）。 */
    scroll?: boolean;
    /** 内容区是否带页边距（默认 true）。false = 贴边（全出血分栏）。 */
    pad?: boolean;
    /** 紧凑页头：单行小标题、无副标题、收窄 padding —— 工作台类页面用（2026-12-05 用户反馈页头过高挤占内容）。 */
    compact?: boolean;
  }>(),
  { title: '', subtitle: '', scroll: true, pad: true, compact: false },
);
</script>

<style scoped>
.page-frame {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* ===== 页头：常驻，不参与滚动 ===== */
.pf-header {
  flex: 0 0 auto;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 36px 12px;
}
/* 紧凑页头：高度约为默认的一半（2026-12-05 知识工作台实报：大标题+副标题挤占内容区） */
.pf-header.compact { padding: 10px 36px 6px; gap: 10px; }
.pf-header.compact .pf-title { font-size: 15px; line-height: 1.2; }
.pf-heading {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}
.pf-text { min-width: 0; }
.pf-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.3;
  color: var(--color-text);
}
.pf-subtitle {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--color-text-tertiary);
  overflow-wrap: anywhere;
}
.pf-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  flex-wrap: wrap;
}

/* ===== 工具条：常驻，不参与滚动 ===== */
.pf-toolbar {
  flex: 0 0 auto;
  padding: 0 36px 10px;
  min-width: 0;
}

/* ===== 内容区：唯一滚动容器 ===== */
.pf-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 0 36px 28px;
}
.pf-body.no-scroll { overflow: hidden; }
.pf-body.no-pad { padding: 0; }

/* 内容只有一个空态时填满整个内容区居中（2026-12-29 空间审计：通讯录/审计等
   空态顶部贴一小坨、下方 3/4 全空）。el-empty 自带水平居中，这里补垂直。
   ★ 必须 :deep：插槽内容属于父组件，不带 PageFrame 的 scope 属性，普通 scoped 命不中。 */
:deep(.pf-body > .el-empty) {
  min-height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

@media (max-width: 900px) {
  .pf-header { padding: 9px 16px 6px; flex-direction: row; align-items: center; gap: 8px; }
  .pf-heading { flex: 1 1 auto; align-items: center; }
  .pf-actions {
    width: auto;
    max-width: 66%;
    margin-left: auto;
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .pf-actions::-webkit-scrollbar { display: none; }
  .pf-actions .el-button { min-height: 36px; margin-left: 0; flex: 0 0 auto; }
  .pf-toolbar { padding: 0 16px 7px; }
  .pf-body { padding: 0 16px 20px; }
  .pf-body.no-pad { padding: 0; }
}
</style>
