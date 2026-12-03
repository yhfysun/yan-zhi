<template>
  <div class="page">
    <header class="page-header">
      <div>
        <h2 class="page-title">记忆中心</h2>
        <div class="page-sub">管理五维记忆、待确认建议和自动记忆规则，让助手记得更久，也让你始终可控。</div>
      </div>
    </header>
    <MemoryManage />
  </div>
</template>

<script setup lang="ts">
import MemoryManage from '../components/memory/MemoryManage.vue';
</script>
