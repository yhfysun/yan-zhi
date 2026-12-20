<!--
  ThinkTailLine.vue — 「深度思考」实时内容的单行“直播尾部”（2026-12-20 用户实报）

  ★ 为什么存在：用户先说「只有数字在变动没有文字」，随后明确「不要滚动，
    就动态加载、铺满一行停住就好」。所以这里**不是跑马灯**，也不只取一句：
    · 显示最近一段思考文字（约铺满一行，默认 46 字），随流式推进就地更新、停在原地；
    · 左对齐，与徽标/正文同一阅读起点，不在左边留大片空白；
    · 取尾部窗口，结尾（最新）始终在行内可见；超长右端渐隐收尾。
    想看全文仍点徽标展开（reasoning-body）。

  ★ 性能：思考正文可能十几万字，本组件只接收尾部窗口字符串（见 roundReasoningTail /
    getStreamingReasoning），不在内部拼全文，可安全进渲染热路径。
-->
<template>
  <div v-if="line" class="ttl" :class="{ 'is-live': live }">
    <div class="ttl-clip">
      <span class="ttl-text">{{ line }}</span>
      <span v-if="live" class="ttl-caret" aria-hidden="true"></span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
  /** 思考正文（已是尾部窗口，内部再压成一行显示） */
  text?: string;
  /** 是否“实时”态：思考中时显示闪烁光标 */
  live?: boolean;
  /** 单行长度上限：取最近这么多字，约等于铺满一行（中文约 46 字） */
  maxChars?: number;
}>(), { live: false, maxChars: 46 });

/**
 * 取“最近一行”：压平空白后，保留结尾 maxChars 字（最新思考始终在行内可见）。
 * 不再按句号切“最后一句”——那样常常只蹦几个字、整行空着。
 */
const line = computed(() => {
  const flat = String(props.text || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  const m = props.maxChars > 0 ? props.maxChars : 46;
  return flat.length > m ? flat.slice(-m) : flat;
});
</script>

<style scoped>
.ttl {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--color-text-secondary, #6b6b66);
  opacity: 0.9;
  /* 左对齐：与徽标、正文同一阅读起点，不会在左边留大片空白。
     句子通常一行放得下；万一超长，右端渐隐收尾，不强行右锚定。 */
  display: flex;
  justify-content: flex-start;
  overflow: hidden;
  white-space: nowrap;
  -webkit-mask-image: linear-gradient(90deg, #000 0, #000 90%, transparent 100%);
  mask-image: linear-gradient(90deg, #000 0, #000 90%, transparent 100%);
}
.ttl-clip {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
}
.ttl-text {
  white-space: nowrap;
}
/* 思考中的闪烁光标（轻量“活着”的证据，不做横向位移） */
.ttl-caret {
  width: 2px;
  height: 1em;
  margin-left: 3px;
  background: var(--color-primary, #c2410c);
  flex-shrink: 0;
  animation: ttl-blink 1.1s step-end infinite;
}
@keyframes ttl-blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .ttl-caret { animation: none; opacity: 0.6; }
}
</style>
