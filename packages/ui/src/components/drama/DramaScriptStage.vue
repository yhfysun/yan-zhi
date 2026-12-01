<template>
  <section class="dss">
    <aside class="dss-directory" aria-label="剧集与镜头目录">
      <div class="dss-section-head">
        <span>剧集</span>
        <span>{{ project.episodes.length }} 集</span>
      </div>
      <button
        v-for="episode in project.episodes"
        :key="episode.id"
        type="button"
        class="dss-episode"
        :class="{ active: episode.id === project.selectedEpisodeId }"
        @click="selectEpisode(episode.id)"
      >
        <span class="dss-episode-no">{{ String(episode.no).padStart(2, '0') }}</span>
        <span class="dss-episode-copy">
          <b>{{ episode.title }}</b>
          <small>{{ episode.shots.length }} 镜 · {{ DRAMA_EPISODE_STATUS_LABEL[episode.status] }}</small>
        </span>
      </button>

      <div class="dss-section-head dss-shot-heading">
        <span>镜头</span>
        <span>{{ selectedEpisode?.shots.length || 0 }} 镜</span>
      </div>
      <div v-if="selectedEpisode?.shots.length" class="dss-shot-list">
        <button
          v-for="shot in selectedEpisode.shots"
          :key="shot.id"
          type="button"
          class="dss-shot-item"
          :class="{ active: shot.id === project.selectedShotId }"
          @click="selectShot(shot.id)"
        >
          <span class="dss-shot-no">SC-{{ String(shot.no).padStart(3, '0') }}</span>
          <span class="dss-shot-title">{{ shot.title }}</span>
          <span class="dss-status" :class="`is-${shot.status}`">{{ DRAMA_SHOT_STATUS_LABEL[shot.status] }}</span>
        </button>
      </div>
      <div v-else class="dss-empty">这一集还没有分镜。</div>
    </aside>

    <main v-if="selectedShot" class="dss-shot-main">
      <div class="dss-shot-titlebar">
        <div>
          <span>SC-{{ String(selectedShot.no).padStart(3, '0') }}</span>
          <h3>{{ selectedShot.title }}</h3>
        </div>
        <div class="dss-title-actions">
          <button type="button" class="dss-scene-button" @click="emit('open-scene-studio', selectedShot.id)">
            <Boxes :size="14" />
            3D 场景预演
            <span v-if="selectedShot.renderReferences?.some((item) => item.kind === 'still')">已存演播帧</span>
          </button>
          <select :value="selectedShot.status" aria-label="镜头状态" @change="patchStatus">
            <option v-for="status in SHOT_STATUSES" :key="status" :value="status">
              {{ DRAMA_SHOT_STATUS_LABEL[status] }}
            </option>
          </select>
        </div>
      </div>

      <div class="dss-form-grid">
        <label class="dss-field dss-field-wide">
          <span>镜头标题</span>
          <input :value="selectedShot.title" @change="patchText('title', $event)" />
        </label>
        <label class="dss-field">
          <span>时长</span>
          <input :value="selectedShot.duration" type="number" min="1" max="15" step="1" @change="patchDuration" />
        </label>
        <label class="dss-field">
          <span>景别</span>
          <input :value="selectedShot.shotSize" @change="patchText('shotSize', $event)" />
        </label>
        <label class="dss-field dss-field-wide">
          <span>场景</span>
          <select :value="selectedShot.sceneId" @change="patchScene">
            <option v-for="scene in project.scenes" :key="scene.id" :value="scene.id">{{ scene.name }} · {{ scene.time }}</option>
          </select>
        </label>
      </div>

      <label class="dss-textarea">
        <span>画面动作</span>
        <textarea :value="selectedShot.action" rows="5" @change="patchText('action', $event)"></textarea>
      </label>
      <label class="dss-textarea">
        <span>台词 / 旁白</span>
        <textarea :value="selectedShot.dialogue" rows="3" @change="patchText('dialogue', $event)"></textarea>
      </label>

      <div class="dss-cast">
        <span>本镜角色</span>
        <label v-for="character in project.characters" :key="character.id" class="dss-cast-item">
          <input
            type="checkbox"
            :checked="selectedShot.characterIds.includes(character.id)"
            @change="toggleCharacter(character.id, $event)"
          />
          <i :style="{ background: character.color }"></i>
          <span>{{ character.name }}</span>
          <small>{{ character.role }}</small>
        </label>
      </div>

      <div class="dss-stage-fields">
        <label class="dss-field">
          <span>机位角度</span>
          <input :value="selectedShot.stage.camera.angle" @change="patchCamera('angle', $event)" />
        </label>
        <label class="dss-field">
          <span>运镜</span>
          <input :value="selectedShot.stage.camera.movement" @change="patchCamera('movement', $event)" />
        </label>
        <label class="dss-field">
          <span>轴线</span>
          <input :value="selectedShot.stage.camera.axis" @change="patchCamera('axis', $event)" />
        </label>
        <label class="dss-field">
          <span>站位说明</span>
          <input :value="selectedShot.stage.notes" @change="patchStageNotes" />
        </label>
      </div>
    </main>

    <aside v-if="selectedShot" class="dss-inspector">
      <DramaStageBoard
        :stage="selectedShot.stage"
        :characters="project.characters"
        :aspect="project.aspect"
        :selected-character-id="project.selectedCharacterId"
        @select-character="emit('select-character', $event)"
        @move-actor="moveActor"
      />

      <div class="dss-prompt">
        <div class="dss-prompt-head">
          <strong>镜头提示词预览</strong>
          <button type="button" @click="copyPrompt">复制</button>
        </div>
        <pre>{{ prompt }}</pre>
      </div>
    </aside>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Boxes } from 'lucide-vue-next';
import {
  DRAMA_EPISODE_STATUS_LABEL,
  DRAMA_SHOT_STATUS_LABEL,
  buildDramaShotPrompt,
  findDramaEpisode,
  findDramaShot,
  type DramaProject,
  type DramaShot,
  type DramaShotStatus,
  type DramaStagePlan,
} from '@yan-zhi/shared';
import DramaStageBoard from './DramaStageBoard.vue';

const props = defineProps<{ project: DramaProject }>();

const emit = defineEmits<{
  (event: 'select-episode', episodeId: string): void;
  (event: 'select-shot', shotId: string): void;
  (event: 'select-character', characterId: string): void;
  (event: 'patch-shot', payload: { shotId: string; patch: Partial<DramaShot> }): void;
  (event: 'patch-stage', payload: { shotId: string; stage: DramaStagePlan }): void;
  (event: 'open-scene-studio', shotId: string): void;
  (event: 'notify', message: string): void;
}>();

const SHOT_STATUSES: DramaShotStatus[] = ['draft', 'ready', 'queued', 'generating', 'review', 'approved', 'failed'];

const selectedEpisode = computed(() => findDramaEpisode(props.project, props.project.selectedEpisodeId));
const selectedShot = computed(() => findDramaShot(props.project, props.project.selectedShotId));
const prompt = computed(() => selectedShot.value ? buildDramaShotPrompt(props.project, selectedShot.value) : '');

function selectEpisode(episodeId: string): void {
  emit('select-episode', episodeId);
}

function selectShot(shotId: string): void {
  emit('select-shot', shotId);
}

function patch(patchValue: Partial<DramaShot>): void {
  if (!selectedShot.value) return;
  emit('patch-shot', { shotId: selectedShot.value.id, patch: patchValue });
}

function inputValue(event: Event): string {
  return (event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
}

function patchText(key: 'title' | 'shotSize' | 'action' | 'dialogue', event: Event): void {
  patch({ [key]: inputValue(event) });
}

function patchDuration(event: Event): void {
  patch({ duration: Math.max(1, Math.min(15, Number(inputValue(event)) || 3)) });
}

function patchStatus(event: Event): void {
  patch({ status: inputValue(event) as DramaShotStatus });
}

function patchScene(event: Event): void {
  const sceneId = inputValue(event);
  const scene = props.project.scenes.find((item) => item.id === sceneId);
  if (!selectedShot.value) return;
  emit('patch-stage', {
    shotId: selectedShot.value.id,
    stage: { ...selectedShot.value.stage, location: scene?.name || sceneId },
  });
  patch({ sceneId });
}

function toggleCharacter(characterId: string, event: Event): void {
  if (!selectedShot.value) return;
  const checked = (event.target as HTMLInputElement).checked;
  const next = checked
    ? Array.from(new Set([...selectedShot.value.characterIds, characterId]))
    : selectedShot.value.characterIds.filter((id) => id !== characterId);
  patch({ characterIds: next });
}

function patchStage(stage: DramaStagePlan): void {
  if (!selectedShot.value) return;
  emit('patch-stage', { shotId: selectedShot.value.id, stage });
}

function patchCamera(key: 'angle' | 'movement' | 'axis', event: Event): void {
  if (!selectedShot.value) return;
  patchStage({
    ...selectedShot.value.stage,
    camera: { ...selectedShot.value.stage.camera, [key]: inputValue(event) },
  });
}

function patchStageNotes(event: Event): void {
  if (!selectedShot.value) return;
  patchStage({ ...selectedShot.value.stage, notes: inputValue(event) });
}

function moveActor(payload: { characterId: string; x: number; y: number }): void {
  if (!selectedShot.value) return;
  const stage = {
    ...selectedShot.value.stage,
    actors: selectedShot.value.stage.actors.map((actor) => actor.characterId === payload.characterId
      ? { ...actor, x: Math.max(0, Math.min(1, payload.x)), y: Math.max(0, Math.min(1, payload.y)) }
      : actor),
  };
  patchStage(stage);
}

async function copyPrompt(): Promise<void> {
  try {
    await navigator.clipboard.writeText(prompt.value);
    emit('notify', '镜头提示词已复制');
  } catch {
    emit('notify', '复制失败，请手动选择提示词文本');
  }
}
</script>

<style scoped>
.dss {
  display: grid;
  grid-template-columns: 224px minmax(320px, 1fr) minmax(300px, 360px);
  min-height: 0;
  flex: 1;
  border-top: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}

.dss-directory,
.dss-inspector {
  min-height: 0;
  overflow: auto;
}

.dss-directory {
  padding: 12px;
  border-right: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-lighter);
}

.dss-section-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6px;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  font-weight: 600;
}

.dss-shot-heading {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.dss-episode,
.dss-shot-item {
  width: 100%;
  border: 1px solid transparent;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.dss-episode {
  display: flex;
  gap: 8px;
  min-height: 48px;
  padding: 6px;
  border-radius: 4px;
}

.dss-episode:hover,
.dss-shot-item:hover {
  background: var(--el-fill-color-light);
}

.dss-episode.active,
.dss-shot-item.active {
  border-color: color-mix(in srgb, var(--el-color-primary) 45%, var(--el-border-color));
  background: color-mix(in srgb, var(--el-color-primary) 8%, var(--el-bg-color));
}

.dss-episode-no {
  color: var(--el-color-primary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}

.dss-episode-copy {
  min-width: 0;
}

.dss-episode-copy b,
.dss-episode-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dss-episode-copy b {
  font-size: 12px;
  font-weight: 600;
}

.dss-episode-copy small {
  margin-top: 2px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.dss-shot-list {
  display: grid;
  gap: 3px;
}

.dss-shot-item {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 5px 6px;
  border-radius: 4px;
}

.dss-shot-no {
  color: var(--el-text-color-placeholder);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
}

.dss-shot-title {
  overflow: hidden;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dss-status {
  padding: 1px 5px;
  border-radius: 3px;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  font-size: 9px;
  white-space: nowrap;
}

.dss-status.is-approved,
.dss-status.is-ready {
  color: var(--el-color-success);
}

.dss-status.is-generating,
.dss-status.is-queued {
  color: var(--el-color-primary);
}

.dss-status.is-failed {
  color: var(--el-color-danger);
}

.dss-shot-main {
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: 18px 20px 32px;
}

.dss-shot-titlebar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.dss-shot-titlebar > div > span {
  color: var(--el-color-primary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}

.dss-shot-titlebar h3 {
  margin: 2px 0 0;
  color: var(--el-text-color-primary);
  font-size: 18px;
  font-weight: 600;
}

.dss-shot-titlebar select,
.dss-field input,
.dss-field select,
.dss-textarea textarea {
  width: 100%;
  min-height: 34px;
  padding: 6px 8px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  outline: none;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 12px;
}

.dss-shot-titlebar select {
  width: 100px;
}

.dss-title-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dss-scene-button {
  display: inline-flex;
  min-height: 34px;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 34%, var(--el-border-color));
  border-radius: 4px;
  background: color-mix(in srgb, var(--el-color-primary) 7%, var(--el-bg-color));
  color: var(--el-color-primary);
  font: inherit;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
}

.dss-scene-button span {
  padding-left: 6px;
  border-left: 1px solid color-mix(in srgb, var(--el-color-primary) 24%, transparent);
  color: var(--el-color-success);
  font-size: 8px;
  font-weight: 500;
}

.dss-field input:focus,
.dss-field select:focus,
.dss-textarea textarea:focus,
.dss-shot-titlebar select:focus {
  border-color: var(--el-color-primary);
}

.dss-form-grid,
.dss-stage-fields {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.dss-field,
.dss-textarea {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.dss-field-wide {
  grid-column: span 2;
}

.dss-field > span,
.dss-textarea > span,
.dss-cast > span {
  color: var(--el-text-color-secondary);
  font-size: 10px;
  font-weight: 600;
}

.dss-textarea {
  margin-top: 12px;
}

.dss-textarea textarea {
  resize: vertical;
  line-height: 1.6;
}

.dss-cast {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
}

.dss-cast > span {
  width: 100%;
}

.dss-cast-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 32px;
  padding: 4px 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  background: var(--el-fill-color-lighter);
  font-size: 11px;
}

.dss-cast-item i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}

.dss-cast-item small {
  color: var(--el-text-color-secondary);
}

.dss-stage-fields {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.dss-inspector {
  padding: 14px;
  border-left: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-lighter);
}

.dss-prompt {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.dss-prompt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.dss-prompt-head strong {
  font-size: 12px;
}

.dss-prompt-head button {
  border: 0;
  background: transparent;
  color: var(--el-color-primary);
  font-size: 11px;
  cursor: pointer;
}

.dss-prompt pre {
  max-height: 210px;
  margin: 0;
  overflow: auto;
  padding: 9px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  background: var(--el-bg-color);
  color: var(--el-text-color-regular);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 10px;
  line-height: 1.55;
  white-space: pre-wrap;
}

.dss-empty {
  padding: 20px 4px;
  color: var(--el-text-color-placeholder);
  font-size: 11px;
  text-align: center;
}

@media (max-width: 1180px) {
  .dss {
    grid-template-columns: 200px minmax(280px, 1fr) 300px;
  }
}

@media (max-width: 900px) {
  .dss {
    display: flex;
    flex-direction: column;
    overflow: auto;
  }

  .dss-directory,
  .dss-shot-main,
  .dss-inspector {
    flex: 0 0 auto;
    min-height: auto;
    overflow: visible;
  }

  .dss-directory {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    border-right: 0;
    border-bottom: 1px solid var(--el-border-color-lighter);
  }

  .dss-section-head,
  .dss-shot-list {
    grid-column: 1 / -1;
  }

  .dss-shot-list {
    display: flex;
    overflow-x: auto;
    padding-bottom: 4px;
  }

  .dss-shot-item {
    flex: 0 0 170px;
  }

  .dss-shot-main {
    overflow: visible;
  }

  .dss-inspector {
    border-top: 1px solid var(--el-border-color-lighter);
    border-left: 0;
  }
}

@media (max-width: 620px) {
  .dss-directory {
    grid-template-columns: 1fr;
  }

  .dss-form-grid,
  .dss-stage-fields {
    grid-template-columns: 1fr 1fr;
  }

  .dss-field-wide {
    grid-column: 1 / -1;
  }

  .dss-shot-titlebar {
    flex-direction: column;
  }

  .dss-title-actions {
    width: 100%;
  }

  .dss-scene-button {
    flex: 1;
    justify-content: center;
  }
}
</style>
