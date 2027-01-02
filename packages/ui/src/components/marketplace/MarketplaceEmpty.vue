<template>
  <el-empty :description="description" :image-size="imageSize">
    <slot />
  </el-empty>
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    description?: string;
    imageSize?: number;
  }>(),
  {
    description: '这里还没有内容',
    imageSize: 80,
  },
);
</script>
