<!-- KbSegmentCardList.vue —— 知识库分段卡片（2027-01-02；依据 MaxKB 透明分段管理）
     字数可见、边界可微调（合并相邻分段）；召回统计来自真实数据，无数据显示「—」。 -->
<template>
  <div class="kbs" data-yz-id="kb-segment-cards">
    <div class="kbs-head">
      <span>分段 {{ segments.length }} 段</span>
      <span class="kbs-dim">字数可见 · 边界可微调</span>
    </div>
    <div v-if="!segments.length" class="kbs-empty">当前文档尚未分段，请先导入内容</div>
    <div v-else class="kbs-list">
      <div v-for="(seg, i) in segments" :key="seg.id" class="kbs-row" :class="{ 'is-active': i === activeIndex }">
        <div class="kbs-text" :title="seg.text">{{ seg.text }}</div>
        <div class="kbs-meta">
          <b>{{ seg.chars }} 字</b>
          <span>召回 {{ seg.recallCount ?? '—' }}</span>
          <span>最近 {{ seg.lastRecallAt || '—' }}</span>
          <button v-if="i + 1 < segments.length" type="button" class="kbs-btn" @click="merge(i)">合并下一段</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { mergeSegments, type KbSegment } from '../../utils/kb-segments';

const props = defineProps<{ segments: KbSegment[] }>();
const emit = defineEmits<{ 'update:segments': [segments: KbSegment[]] }>();
const activeIndex = ref(0);
function merge(i: number) {
  emit('update:segments', mergeSegments(props.segments, i));
}
</script>

<style scoped>
.kbs { border: 1px solid var(--color-border); border-radius: var(--radius-card); overflow: hidden; color: var(--color-text); }
.kbs-head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--color-border); background: var(--color-surface-hover); font-size: 12px; font-weight: 650; }
.kbs-dim { margin-left: auto; font-size: 11px; color: var(--color-text-tertiary); font-weight: 400; }
.kbs-empty { padding: 20px; text-align: center; font-size: 12px; color: var(--color-text-tertiary); }
.kbs-list { max-height: 420px; overflow-y: auto; }
.kbs-row { padding: 8px 12px; border-bottom: 1px solid var(--color-border); }
.kbs-row.is-active { background: var(--color-primary-soft); }
.kbs-text { font-size: 12px; color: var(--color-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kbs-meta { display: flex; align-items: center; gap: 10px; margin-top: 4px; font-size: 11px; color: var(--color-text-tertiary); }
.kbs-meta b { color: var(--color-primary); }
.kbs-btn { border: 0; background: transparent; color: var(--color-primary); font-size: 11px; cursor: pointer; margin-left: auto; }
</style>
