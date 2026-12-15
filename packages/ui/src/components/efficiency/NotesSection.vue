<!-- 笔记段：直接懒加载现有 Notes.vue -->
<template>
  <div class="notes-section">
    <component :is="NotesView" v-if="NotesView" />
  </div>
</template>

<script setup lang="ts">
import { defineAsyncComponent, shallowRef, onMounted } from 'vue';

const NotesView = shallowRef<any>(null);
onMounted(() => {
  NotesView.value = defineAsyncComponent(() => import('../../views/Notes.vue'));
});
</script>

<style scoped>
.notes-section {
  height: 100%;
  overflow: hidden;
}
</style>
