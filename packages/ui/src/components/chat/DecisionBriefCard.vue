<!-- DecisionBriefCard.vue —— 聊天内嵌决策简报卡（2027-01-02）
     三层结构：仪表盘 → 舆情/风险/催化 → 点位/来源；红涨绿跌（tokens --up/--down）；
     常驻免责声明，参考图/占位数据绝不冒充真实结果。 -->
<template>
  <section class="dbc" data-yz-id="decision-brief-card" aria-label="决策简报">
    <header class="dbc-head">
      <b>{{ brief.title }}</b>
      <span class="dbc-meta">{{ brief.dataSource }}{{ brief.generatedAt ? ' · ' + brief.generatedAt : '' }}</span>
    </header>
    <div class="dbc-items">
      <div v-for="item in brief.items" :key="item.code" class="dbc-row">
        <span class="dbc-code">{{ item.code }}</span>
        <span class="dbc-signal" :class="item.signal">{{ signalLabel(item.signal) }}</span>
        <div class="dbc-bar"><i :class="item.signal" :style="{ width: item.score + '%' }"></i></div>
        <span class="dbc-score">{{ item.score }}</span>
        <button v-if="item.sources?.length" type="button" class="dbc-src" @click="toggleSource(item.code)">来源 ▾</button>
      </div>
      <div v-if="openSource && sourceList.length" class="dbc-sources">{{ sourceList.join(' · ') }}</div>
    </div>
    <div v-if="brief.risks.length || brief.catalysts.length" class="dbc-notes">
      <div v-for="r in brief.risks" :key="r" class="dbc-risk">风险：{{ r }}</div>
      <div v-for="c in brief.catalysts" :key="c" class="dbc-cat">催化：{{ c }}</div>
    </div>
    <div v-if="brief.marketReview" class="dbc-market">大盘：{{ brief.marketReview }}</div>
    <div class="dbc-disclaim">{{ DISCLAIMER }}</div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { DISCLAIMER, signalLabel, type DecisionBrief } from '../../utils/decision-brief';

const props = defineProps<{ brief: DecisionBrief }>();
const openSource = ref('');
const sourceList = computed(() => props.brief.items.find((i) => i.code === openSource.value)?.sources || []);
function toggleSource(code: string) { openSource.value = openSource.value === code ? '' : code; }
</script>

<style scoped>
.dbc { border: 1px solid var(--color-border); border-radius: var(--radius-card); background: var(--color-surface); overflow: hidden; color: var(--color-text); }
.dbc-head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--color-border); background: var(--color-surface-hover); }
.dbc-meta { margin-left: auto; font-size: 11px; color: var(--color-text-tertiary); }
.dbc-items { padding: 8px 12px; }
.dbc-row { display: flex; align-items: center; gap: 8px; padding: 4px 0; font-size: 12px; }
.dbc-code { width: 76px; font-weight: 600; }
.dbc-signal { width: 64px; font-size: 11px; font-weight: 600; }
.dbc-signal.buy { color: var(--up); }
.dbc-signal.watch { color: var(--color-warning); }
.dbc-signal.sell { color: var(--down); }
.dbc-bar { flex: 1; height: 6px; border-radius: 999px; background: var(--color-surface-hover); overflow: hidden; }
.dbc-bar i { display: block; height: 100%; border-radius: 999px; }
.dbc-bar i.buy { background: var(--up); }
.dbc-bar i.watch { background: var(--color-warning); }
.dbc-bar i.sell { background: var(--down); }
.dbc-score { width: 28px; text-align: right; color: var(--color-text-secondary); }
.dbc-src { border: 0; background: transparent; color: var(--color-primary); font-size: 11px; cursor: pointer; }
.dbc-sources { padding: 4px 0; font-size: 11px; color: var(--color-text-tertiary); }
.dbc-notes, .dbc-market { padding: 6px 12px; border-top: 1px solid var(--color-border); font-size: 11px; }
.dbc-risk { color: var(--color-danger); }
.dbc-cat { color: var(--color-success); }
.dbc-market { color: var(--color-text-secondary); }
.dbc-disclaim { padding: 6px 12px; border-top: 1px solid var(--color-border); background: var(--color-surface-hover); font-size: 11px; color: var(--color-text-tertiary); }
</style>
