<template>
  <section class="dcb" :class="`dcb--${layout}`" aria-label="岗位卡流水线看板">
    <header class="dcb-head">
      <span class="dcb-title">岗位流水线</span>
      <span class="dcb-count">{{ doneCount }}/{{ stages.length }} 已完成</span>
    </header>

    <!-- 桌面端：等距 3D 大楼（楼层=组织层级，岗位=员工，点员工派活） -->
    <div v-if="layout === 'building'" class="dcb-scene">
      <div class="dcb-tower">
        <div
          v-for="floor in floors"
          :key="floor.level"
          class="dcb-floor"
          :class="`dcb-floor--${floor.level}`"
        >
          <span class="dcb-floor-label">{{ floor.level }}F {{ floor.label }}</span>
          <button
            v-for="stage in floor.stages"
            :key="stage.key"
            type="button"
            class="dcb-card dcb-station"
            :class="`is-${stage.status}`"
            :data-crew="stage.key"
            :title="`派活给「${stage.label}」：${stage.model}`"
            @click="emit('dispatch', stage)"
          >
            <span class="dcb-top">
              <span class="dcb-label">{{ stage.label }}</span>
              <span class="dcb-status">{{ stage.statusLabel }}</span>
            </span>
            <span class="dcb-role">{{ stage.role }}</span>
            <span class="dcb-model" :title="stage.model">{{ stage.model }}</span>
            <span class="dcb-foot">
              <span class="dcb-detail">{{ stage.detail }}</span>
              <span class="dcb-go">派活</span>
            </span>
          </button>
        </div>
      </div>
    </div>

    <!-- 移动端 / 列表：按楼层分组 -->
    <div v-else class="dcb-groups">
      <section v-for="floor in floors" :key="floor.level" class="dcb-group">
        <header class="dcb-group-head">{{ floor.level }}F {{ floor.label }}</header>
        <div class="dcb-track">
          <button
            v-for="stage in floor.stages"
            :key="stage.key"
            type="button"
            class="dcb-card"
            :class="`is-${stage.status}`"
            :data-crew="stage.key"
            :title="`派活给「${stage.label}」`"
            @click="emit('dispatch', stage)"
          >
            <span class="dcb-top">
              <span class="dcb-label">{{ stage.label }}</span>
              <span class="dcb-status">{{ stage.statusLabel }}</span>
            </span>
            <span class="dcb-role">{{ stage.role }}</span>
            <span class="dcb-model" :title="stage.model">{{ stage.model }}</span>
            <span class="dcb-foot">
              <span class="dcb-detail">{{ stage.detail }}</span>
              <span class="dcb-go">派活</span>
            </span>
          </button>
        </div>
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { DramaProject } from '@yan-zhi/shared';
import {
  buildDramaCrewStages, DRAMA_CREW_FLOORS,
  type DramaCrewStage, type DramaCrewFloorLevel,
} from './dramaCrewBoard';

const props = withDefaults(defineProps<{
  project: DramaProject;
  modelLabel?: string;
  /** building=桌面端等距 3D 大楼；list=移动端按楼层分组列表。 */
  layout?: 'building' | 'list';
}>(), { layout: 'list' });

const emit = defineEmits<{
  (event: 'dispatch', stage: DramaCrewStage): void;
}>();

const stages = computed(() => buildDramaCrewStages(props.project, { modelLabel: props.modelLabel }));
const doneCount = computed(() => stages.value.filter((stage) => stage.status === 'done').length);

const floors = computed(() => DRAMA_CREW_FLOORS.map((floor) => ({
  level: floor.level as DramaCrewFloorLevel,
  label: floor.label,
  stages: stages.value.filter((stage) => stage.floor === floor.level),
})));
</script>

<style scoped>
.dcb {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin-bottom: var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 12px;
  background: var(--el-bg-color);
}

.dcb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--el-text-color-secondary);
}

.dcb-title {
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.dcb-track {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.dcb-card {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-primary);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.dcb-card:hover,
.dcb-card:focus-visible {
  border-color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 6%, var(--el-bg-color));
  outline: none;
}

.dcb-top {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.dcb-label {
  font-size: var(--font-size-base);
  font-weight: 600;
}

.dcb-status {
  margin-left: auto;
  padding: 0 var(--space-1);
  border-radius: 999px;
  font-size: var(--font-size-xs);
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  white-space: nowrap;
}

.dcb-card.is-done .dcb-status {
  color: var(--el-color-success);
}

.dcb-card.is-working .dcb-status {
  color: var(--el-color-primary);
}

.dcb-card.is-review .dcb-status {
  color: var(--el-color-warning);
}

.dcb-card.is-unconnected .dcb-status {
  color: var(--el-text-color-placeholder);
}

.dcb-role,
.dcb-model {
  font-size: var(--font-size-xs);
  color: var(--el-text-color-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dcb-model {
  color: var(--el-text-color-primary);
}

.dcb-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1);
  margin-top: 2px;
}

.dcb-detail {
  font-size: var(--font-size-xs);
  color: var(--el-text-color-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dcb-go {
  font-size: var(--font-size-xs);
  color: var(--el-color-primary);
  white-space: nowrap;
}

.dcb-card.is-unconnected {
  border-style: dashed;
}

/* ===== 移动端 / 列表：按楼层分组 ===== */
.dcb-groups {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.dcb-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.dcb-group-head {
  font-size: var(--font-size-xs);
  font-weight: 600;
  color: var(--el-text-color-secondary);
}

/* ===== 桌面端：等距 3D 大楼 ===== */
.dcb-scene {
  position: relative;
  height: 360px;
  overflow: hidden;
  border-radius: 12px;
  background:
    radial-gradient(circle at 50% 40%, color-mix(in srgb, var(--el-color-primary) 10%, transparent), transparent 62%),
    var(--el-fill-color-lighter);
  perspective: 1400px;
}

.dcb-tower {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 0;
  height: 0;
  transform-style: preserve-3d;
  transform: translate(-50%, -50%) rotateX(58deg) rotateZ(-42deg);
}

.dcb-floor {
  position: absolute;
  left: -190px;
  top: -130px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  width: 380px;
  height: 260px;
  padding: var(--space-4);
  border: 1px solid var(--el-border-color);
  border-radius: 12px;
  background: color-mix(in srgb, var(--el-color-primary) 6%, var(--el-bg-color));
  box-shadow: 0 18px 40px color-mix(in srgb, var(--el-color-primary) 12%, transparent);
  transform-style: preserve-3d;
}

.dcb-floor--1 {
  transform: translateZ(0px);
}

.dcb-floor--2 {
  transform: translateZ(78px);
}

.dcb-floor--3 {
  transform: translateZ(156px);
}

.dcb-floor::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -12px;
  height: 12px;
  border-radius: 0 0 12px 12px;
  background: color-mix(in srgb, var(--el-color-primary) 18%, var(--el-bg-color));
  transform-origin: top center;
  transform: rotateX(-90deg);
}

.dcb-floor-label {
  position: absolute;
  left: 10px;
  top: 10px;
  font-size: var(--font-size-xs);
  font-weight: 600;
  color: var(--el-color-primary);
  white-space: nowrap;
  transform: rotateZ(42deg) rotateX(-58deg);
}

.dcb-station {
  width: 132px;
  flex: 0 0 auto;
  background: var(--el-bg-color);
  box-shadow: 0 6px 16px color-mix(in srgb, var(--el-text-color-primary) 10%, transparent);
  transform: rotateZ(42deg) rotateX(-58deg);
}

.dcb-station:hover,
.dcb-station:focus-visible {
  background: color-mix(in srgb, var(--el-color-primary) 8%, var(--el-bg-color));
}

@media (max-width: 900px) {
  .dcb-scene {
    display: none;
  }
}
</style>
