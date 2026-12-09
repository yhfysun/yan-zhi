<template>
  <!-- 方案 §10 七态徽章：未配置/待试拍/生成中/待验收/需重做/已通过/已失效。 -->
  <span class="dspb" :class="`is-${tone}`">
    <component :is="icon" :size="12" />
    {{ PRODUCTION_STATE_LABEL[state] }}
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import {
  AlertTriangle, CheckCircle2, CircleDashed, Loader2, RefreshCcw, ScanSearch, Settings2,
} from 'lucide-vue-next';
import {
  productionStateTone,
  PRODUCTION_STATE_LABEL,
} from './dramaLibtvUi';
import type { DramaShotProductionState } from '@yan-zhi/shared';

const props = defineProps<{ state: DramaShotProductionState }>();

const tone = computed(() => productionStateTone(props.state));

const ICONS = {
  unconfigured: Settings2,
  'ready-to-trial': CircleDashed,
  generating: Loader2,
  'pending-review': ScanSearch,
  'needs-redo': RefreshCcw,
  approved: CheckCircle2,
  stale: AlertTriangle,
} as const;

const icon = computed(() => ICONS[props.state]);
</script>

<style scoped>
.dspb {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px var(--space-2);
  border-radius: 999px;
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.dspb.is-ok {
  color: var(--color-success, var(--color-primary));
  background: color-mix(in srgb, var(--color-success, var(--color-primary)) 12%, transparent);
}

.dspb.is-busy {
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.dspb.is-warn {
  color: var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 12%, transparent);
}

.dspb.is-danger {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 12%, transparent);
}

.dspb.is-muted {
  color: var(--color-text-tertiary);
  background: var(--color-surface-hover);
}
</style>
