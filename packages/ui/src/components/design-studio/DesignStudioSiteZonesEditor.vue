<template>
  <section class="ds-zones-editor" aria-label="院子分区编辑">
    <header>
      <span>COURTYARD ZONES</span>
      <strong>{{ plan.zones.filter((zone) => zone.areaM2 > 0).length }} 个分区</strong>
    </header>
    <svg :viewBox="viewBox" role="img" aria-label="院子分区拖拽编辑">
      <rect
        v-if="!plan.outline"
        :x="0"
        :y="0"
        :width="plan.plot.w"
        :height="plan.plot.h"
        fill="var(--color-bg)"
        stroke="var(--color-border-strong)"
        stroke-width="60"
      />
      <polygon
        v-else
        :points="outlinePoints"
        fill="var(--color-bg)"
        stroke="var(--color-border-strong)"
        stroke-width="60"
      />
      <rect
        :x="plan.building.x"
        :y="plan.building.y"
        :width="plan.building.w"
        :height="plan.building.h"
        fill="var(--color-text-tertiary)"
        opacity="0.35"
      />
      <g
        v-for="zone in editableZones"
        :key="zone.id"
        :data-zone-id="zone.id"
        class="zone-group"
        :class="{ selected: selectedId === zone.id }"
        tabindex="0"
        role="button"
        :aria-label="`${zone.label}，拖动或方向键移动`"
        @pointerdown.stop="startDrag(zone.id, $event)"
        @keydown.stop="nudgeZone(zone.id, $event)"
      >
        <rect
          :x="zone.x"
          :y="zone.y"
          :width="zone.w"
          :height="zone.h"
          :fill="zoneFill(zone.kind)"
          stroke="var(--color-primary-ring)"
          stroke-width="45"
        />
        <text
          :x="zone.x + zone.w / 2"
          :y="zone.y + zone.h / 2"
          text-anchor="middle"
          dominant-baseline="middle"
          font-size="260"
          fill="var(--color-text-secondary)"
        >
          {{ zone.label }}
        </text>
      </g>
    </svg>
    <div class="ds-zones-actions">
      <small>{{ selectedId ? '拖动选中分区，Shift + 方向键移动 500mm' : '点选分区后可拖动' }}</small>
      <button type="button" :disabled="!plan.input.manualZones" @click="resetZones">
        <RotateCcw :size="12" />恢复自动
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { RotateCcw } from 'lucide-vue-next';
import type { SiteRect, SiteZoneKind } from '@yan-zhi/shared';
import { currentSitePlan } from './designStudioSitePlan';
import { designSiteState, setDesignSiteZoneRect } from './designStudioSiteStore';

const emit = defineEmits<{
  (event: 'before-change'): void;
  (event: 'changed'): void;
}>();

const site = designSiteState();
const plan = computed(() => currentSitePlan());
const selectedId = ref('');
let drag: { id: string; rect: SiteRect; offsetX: number; offsetY: number } | null = null;

const editableZones = computed(() => plan.value.zones.filter((zone) => zone.areaM2 > 0));
const viewBox = computed(() => {
  const pad = Math.max(800, Math.round(Math.max(plan.value.plot.w, plan.value.plot.h) * 0.08));
  return `${-pad} ${-pad} ${plan.value.plot.w + pad * 2} ${plan.value.plot.h + pad * 2}`;
});
const outlinePoints = computed(() => (plan.value.outline ?? [])
  .map((point) => `${point.x},${point.y}`)
  .join(' '));

function zoneFill(kind: SiteZoneKind): string {
  const fills: Record<SiteZoneKind, string> = {
    entry: 'color-mix(in srgb, var(--color-primary-soft) 42%, var(--color-bg))',
    sidePassage: 'color-mix(in srgb, var(--color-border) 22%, var(--color-bg))',
    frontCourt: 'color-mix(in srgb, var(--color-success-soft, #e3f0e0) 70%, var(--color-bg))',
    parking: 'color-mix(in srgb, var(--color-info-soft, #e7eef6) 70%, var(--color-bg))',
    drying: 'color-mix(in srgb, var(--color-warning-soft, #f7f0dc) 70%, var(--color-bg))',
    circulation: 'color-mix(in srgb, var(--color-border) 18%, var(--color-bg))',
    rearGarden: 'color-mix(in srgb, var(--color-success-soft, #e3f0e0) 82%, var(--color-bg))',
    farmYard: 'color-mix(in srgb, var(--color-warning-soft, #efe7dc) 70%, var(--color-bg))',
  };
  return fills[kind];
}

function startDrag(id: string, event: PointerEvent): void {
  const zone = editableZones.value.find((item) => item.id === id);
  if (!zone) return;
  selectedId.value = id;
  emit('before-change');
  const svg = (event.currentTarget as SVGGElement).ownerSVGElement;
  const point = svg?.getScreenCTM()
    ? new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM()!.inverse())
    : { x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 };
  drag = {
    id,
    rect: { x: zone.x, y: zone.y, w: zone.w, h: zone.h },
    offsetX: point.x - (zone.x + zone.w / 2),
    offsetY: point.y - (zone.y + zone.h / 2),
  };
  window.addEventListener('pointermove', moveZone);
  window.addEventListener('pointerup', finishDrag, { once: true });
}

function moveZone(event: PointerEvent): void {
  if (!drag) return;
  const svg = document.querySelector<SVGSVGElement>(`[data-zone-id="${drag.id}"]`)?.ownerSVGElement;
  if (!svg?.getScreenCTM()) return;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
  setDesignSiteZoneRect(drag.id, {
    x: point.x - drag.offsetX - drag.rect.w / 2,
    y: point.y - drag.offsetY - drag.rect.h / 2,
    w: drag.rect.w,
    h: drag.rect.h,
  });
}

function finishDrag(): void {
  window.removeEventListener('pointermove', moveZone);
  if (!drag) return;
  drag = null;
  emit('changed');
}

function nudgeZone(id: string, event: KeyboardEvent): void {
  const zone = editableZones.value.find((item) => item.id === id);
  if (!zone) return;
  const delta = event.shiftKey ? 500 : 100;
  const direction = event.key === 'ArrowLeft' ? [-delta, 0]
    : event.key === 'ArrowRight' ? [delta, 0]
      : event.key === 'ArrowUp' ? [0, -delta]
        : event.key === 'ArrowDown' ? [0, delta]
          : null;
  if (!direction) return;
  event.preventDefault();
  emit('before-change');
  selectedId.value = id;
  setDesignSiteZoneRect(id, {
    x: zone.x + direction[0],
    y: zone.y + direction[1],
    w: zone.w,
    h: zone.h,
  });
  emit('changed');
}

function resetZones(): void {
  emit('before-change');
  delete site.zoneRects;
  selectedId.value = '';
  emit('changed');
}
</script>

<style scoped>
.ds-zones-editor {
  margin-top: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-border);
}

.ds-zones-editor > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.ds-zones-editor > header span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-zones-editor > header strong {
  color: var(--color-text-secondary);
  font-size: 9px;
}

.ds-zones-editor svg {
  width: 100%;
  height: 170px;
  display: block;
  margin-top: 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg);
  touch-action: none;
}

.zone-group {
  cursor: grab;
  outline: none;
}

.zone-group.selected rect {
  stroke-width: 100;
  filter: drop-shadow(0 0 8px var(--color-primary));
}

.zone-group:focus-visible rect {
  stroke-width: 100;
}

.ds-zones-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  margin-top: 5px;
}

.ds-zones-actions small {
  min-width: 0;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.35;
}

.ds-zones-actions button {
  flex: none;
  min-height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 8px;
  cursor: pointer;
}

.ds-zones-actions button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
