<template>
  <div class="page memory-page">
    <MemoryManage />
  </div>
</template>

<script setup lang="ts">
import MemoryManage from '../components/memory/MemoryManage.vue';
</script>

<style scoped>
/* 页头已删，收紧顶部留白（0,3,0 特异性压过 App.vue 的 .platform-desktop .page） */
.page.memory-page {
  padding-top: 10px;
}

/* ★ 2026-12-08：记忆中心整页不滚动。.page 在 App.vue 里默认 overflow-y:auto（外层滚动条
   来源），这里改为隐藏溢出，让 .memory-manage 吃满可视高度，滚动下沉到各面板表格区 */
.page.memory-page {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-bottom: 10px;
}

.page.memory-page > .memory-manage {
  flex: 1;
  min-height: 0;
}
</style>
