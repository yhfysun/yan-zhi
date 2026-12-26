<script setup lang="ts">
import { computed } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import {
  Camera,
  CheckCircle2,
  CircleAlert,
  Clapperboard,
  FileText,
  Image,
  Layers,
  LoaderCircle,
  Play,
  Sparkles,
  Upload,
} from 'lucide-vue-next';
import type { DramaCanvasNode } from '@yan-zhi/shared';

const props = defineProps<{
  data?: { node?: DramaCanvasNode };
  selected?: boolean;
}>();

const ICONS = {
  input: Upload,
  skill: Sparkles,
  script: FileText,
  camera: Camera,
  'image-process': Image,
  'video-generate': Play,
  review: Clapperboard,
  output: Layers,
};
const node = computed(() => props.data?.node);
const icon = computed(() => node.value ? ICONS[node.value.type] : Layers);
</script>

<template>
  <div v-if="node" class="dcn" :class="[`is-${node.status}`, { selected }]">
    <Handle type="target" :position="Position.Left" />
    <header>
      <span><component :is="icon" :size="12" /></span>
      <small>{{ node.type }}</small>
      <CheckCircle2 v-if="node.status === 'done'" :size="12" class="ok" />
      <CircleAlert v-else-if="node.status === 'error'" :size="12" class="bad" />
      <LoaderCircle v-else-if="node.status === 'running'" :size="12" class="spin" />
    </header>
    <strong>{{ node.label }}</strong>
    <p v-if="node.error">{{ node.error }}</p>
    <p v-else-if="node.output?.file">{{ String(node.output.file).split(/[\\/]/).pop() }}</p>
    <p v-else-if="node.output?.url">{{ String(node.output.url).split(/[\\/]/).pop() }}</p>
    <p v-else-if="node.output?.taskId">任务 {{ node.output.taskId }}</p>
    <Handle type="source" :position="Position.Right" />
  </div>
</template>

<style scoped>
.dcn {
  width: 170px;
  min-height: 62px;
  padding: 8px 9px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sm);
}
.dcn.selected { border-color: var(--color-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 16%, transparent); }
.dcn.is-error { border-color: var(--color-danger); }
.dcn header { display: flex; align-items: center; gap: 5px; color: var(--color-text-tertiary); font-size: 9px; }
.dcn header > span { display: grid; place-items: center; width: 18px; height: 18px; border-radius: 5px; background: var(--color-primary-soft); color: var(--color-primary); }
.dcn header small { flex: 1; text-transform: uppercase; letter-spacing: .04em; }
.dcn strong { display: block; margin-top: 5px; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dcn p { margin: 3px 0 0; color: var(--color-text-tertiary); font-size: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dcn.is-error p { color: var(--color-danger); white-space: normal; }
.ok { color: var(--color-success); }
.bad { color: var(--color-danger); }
.spin { color: var(--color-primary); animation: spin .8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
</style>
