<template>
  <div class="dsb-wrap">
    <div class="dsb-head">
      <div>
        <strong>导演台</strong>
        <span>{{ stage.location }} · {{ stage.camera.axis }}</span>
      </div>
      <div class="dsb-camera">
        <span>{{ stage.camera.angle }}</span>
        <span>{{ stage.camera.movement }}</span>
      </div>
    </div>

    <div
      ref="boardRef"
      class="dsb-board"
      :style="{ aspectRatio: boardRatio }"
      role="group"
      aria-label="导演台角色站位，点击空白处移动当前角色"
      @click="placeSelected"
    >
      <span class="dsb-safe dsb-safe-top"></span>
      <span class="dsb-safe dsb-safe-bottom"></span>
      <span class="dsb-third dsb-third-x1"></span>
      <span class="dsb-third dsb-third-x2"></span>
      <span class="dsb-third dsb-third-y1"></span>
      <span class="dsb-third dsb-third-y2"></span>
      <span class="dsb-axis"></span>

      <button
        v-for="actor in stage.actors"
        :key="actor.characterId"
        type="button"
        class="dsb-actor"
        :class="{ active: actor.characterId === selectedCharacterId }"
        :style="actorStyle(actor)"
        :aria-label="`${characterName(actor.characterId)}，位于 ${Math.round(actor.x * 100)}% / ${Math.round(actor.y * 100)}%，${facingLabel(actor.facing)}`"
        @click.stop="selectActor(actor.characterId)"
        @keydown="nudgeActor($event, actor)"
      >
        <span class="dsb-actor-dot"></span>
        <span class="dsb-actor-name">{{ characterName(actor.characterId) }}</span>
        <span class="dsb-facing">{{ facingGlyph(actor.facing) }}</span>
      </button>

      <div v-if="!stage.actors.length" class="dsb-empty">
        <strong>当前镜头没有角色站位</strong>
        <span>这是空镜或特写镜头，可在左侧镜头数据中补充角色。</span>
      </div>
    </div>

    <p class="dsb-note">
      点击画面移动当前角色；选中角色后可用方向键微调。站位按归一化坐标保存。
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { DramaCharacter, DramaFacing, DramaStageActor, DramaStagePlan } from '@yan-zhi/shared';

const props = defineProps<{
  stage: DramaStagePlan;
  characters: DramaCharacter[];
  aspect: string;
  selectedCharacterId: string;
}>();

const emit = defineEmits<{
  (event: 'select-character', characterId: string): void;
  (event: 'move-actor', payload: { characterId: string; x: number; y: number }): void;
}>();

const boardRef = ref<HTMLElement | null>(null);

const boardRatio = computed(() => {
  if (props.aspect === '16:9') return '16 / 9';
  if (props.aspect === '1:1') return '1 / 1';
  return '9 / 16';
});

function characterName(id: string): string {
  return props.characters.find((character) => character.id === id)?.name || id;
}

function characterColor(id: string): string {
  return props.characters.find((character) => character.id === id)?.color || '#64748B';
}

function actorStyle(actor: DramaStageActor): Record<string, string> {
  return {
    left: `${actor.x * 100}%`,
    top: `${actor.y * 100}%`,
    borderColor: characterColor(actor.characterId),
  };
}

function facingLabel(facing: DramaFacing): string {
  return facing === 'left' ? '面朝左侧' : facing === 'camera' ? '面向镜头' : '面朝右侧';
}

function facingGlyph(facing: DramaFacing): string {
  return facing === 'left' ? '←' : facing === 'camera' ? '●' : '→';
}

function selectActor(characterId: string): void {
  emit('select-character', characterId);
}

function placeSelected(event: MouseEvent): void {
  const board = boardRef.value;
  const characterId = props.selectedCharacterId;
  if (!board || !characterId || !props.stage.actors.some((actor) => actor.characterId === characterId)) return;
  const rect = board.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  emit('move-actor', {
    characterId,
    x: (event.clientX - rect.left) / rect.width,
    y: (event.clientY - rect.top) / rect.height,
  });
}

function nudgeActor(event: KeyboardEvent, actor: DramaStageActor): void {
  const step = event.shiftKey ? 0.05 : 0.015;
  let dx = 0;
  let dy = 0;
  if (event.key === 'ArrowLeft') dx = -step;
  else if (event.key === 'ArrowRight') dx = step;
  else if (event.key === 'ArrowUp') dy = -step;
  else if (event.key === 'ArrowDown') dy = step;
  else return;
  event.preventDefault();
  emit('move-actor', { characterId: actor.characterId, x: actor.x + dx, y: actor.y + dy });
}
</script>

<style scoped>
.dsb-wrap {
  min-width: 0;
}

.dsb-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.dsb-head > div:first-child {
  min-width: 0;
}

.dsb-head strong,
.dsb-head span {
  display: block;
}

.dsb-head strong {
  color: var(--el-text-color-primary);
  font-size: 13px;
  font-weight: 600;
}

.dsb-head span {
  margin-top: 2px;
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsb-camera {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

.dsb-camera span {
  padding: 2px 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  background: var(--el-fill-color-light);
  font-size: 10px;
}

.dsb-board {
  position: relative;
  width: 100%;
  max-height: 440px;
  overflow: hidden;
  border: 1px solid var(--viz-line-strong);
  border-radius: var(--radius-sm);
  background: var(--viz-bg-raised);
  cursor: crosshair;
}

.dsb-board::before {
  position: absolute;
  inset: 8px;
  border: 1px dashed var(--viz-guide);
  content: '';
  pointer-events: none;
}

.dsb-safe {
  position: absolute;
  right: 12%;
  left: 12%;
  z-index: 1;
  height: 10%;
  border-top: 1px solid var(--viz-safe);
  border-bottom: 1px solid var(--viz-safe);
  pointer-events: none;
}

.dsb-safe-top {
  top: 8%;
}

.dsb-safe-bottom {
  bottom: 8%;
}

.dsb-third {
  position: absolute;
  z-index: 1;
  background: var(--viz-guide-soft);
  pointer-events: none;
}

.dsb-third-x1,
.dsb-third-x2 {
  top: 0;
  bottom: 0;
  width: 1px;
}

.dsb-third-x1 {
  left: 33.333%;
}

.dsb-third-x2 {
  left: 66.666%;
}

.dsb-third-y1,
.dsb-third-y2 {
  right: 0;
  left: 0;
  height: 1px;
}

.dsb-third-y1 {
  top: 33.333%;
}

.dsb-third-y2 {
  top: 66.666%;
}

.dsb-axis {
  position: absolute;
  top: 50%;
  left: 8%;
  z-index: 1;
  width: 84%;
  border-top: 1px dashed var(--viz-axis);
  pointer-events: none;
}

.dsb-actor {
  position: absolute;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 3px 6px;
  border: 2px solid;
  border-radius: 4px;
  background: var(--viz-bg-raised);
  color: var(--viz-text-strong);
  cursor: pointer;
  transform: translate(-50%, -50%);
}

.dsb-actor:focus-visible {
  outline: 2px solid var(--viz-warning);
  outline-offset: 2px;
}

.dsb-actor.active {
  box-shadow: 0 0 0 2px var(--viz-warning-soft);
}

.dsb-actor-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}

.dsb-actor-name {
  max-width: 80px;
  overflow: hidden;
  font-size: 11px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsb-facing {
  color: var(--viz-warning);
  font-size: 11px;
}

.dsb-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 24px;
  color: var(--viz-text-secondary);
  text-align: center;
}

.dsb-empty strong {
  font-size: 12px;
}

.dsb-empty span,
.dsb-note {
  color: var(--viz-text-tertiary);
  font-size: 11px;
  line-height: 1.5;
}

.dsb-note {
  margin: 6px 0 0;
}
</style>
