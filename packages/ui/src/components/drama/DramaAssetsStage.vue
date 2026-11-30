<template>
  <section class="das">
    <aside class="das-roster" aria-label="角色资产">
      <div class="das-head">
        <span>角色资产</span>
        <span>{{ project.characters.length }} 人</span>
      </div>
      <button
        v-for="character in project.characters"
        :key="character.id"
        type="button"
        class="das-character"
        :class="{ active: character.id === project.selectedCharacterId }"
        @click="emit('select-character', character.id)"
      >
        <span class="das-avatar" :style="{ background: character.color }">{{ character.name.slice(0, 1) }}</span>
        <span class="das-character-copy">
          <b>{{ character.name }}</b>
          <small>{{ character.role }} · {{ character.variants.length }} 个造型</small>
        </span>
        <span class="das-voice-ok" :title="`固定音色：${character.voiceName}`">音色</span>
      </button>
    </aside>

    <main v-if="selectedCharacter" class="das-detail">
      <div class="das-titlebar">
        <div>
          <span>{{ selectedCharacter.role }}</span>
          <h3>{{ selectedCharacter.name }}</h3>
        </div>
        <button type="button" class="das-secondary" @click="emit('add-variant', selectedCharacter.id)">新增造型</button>
      </div>

      <label class="das-field">
        <span>基础人物锚点</span>
        <textarea :value="selectedCharacter.baseAnchor" rows="3" @change="patchCharacter({ baseAnchor: inputValue($event) })"></textarea>
      </label>

      <div class="das-block">
        <div class="das-block-head">
          <div>
            <strong>造型变体</strong>
            <span>剧情换装或状态变化时切换，不覆盖基础锚点。</span>
          </div>
        </div>
        <div class="das-variant-list">
          <button
            v-for="variant in selectedCharacter.variants"
            :key="variant.id"
            type="button"
            class="das-variant"
            :class="{ active: variant.id === selectedCharacter.selectedVariantId }"
            @click="emit('select-variant', { characterId: selectedCharacter.id, variantId: variant.id })"
          >
            <span class="das-variant-name">{{ variant.name }}</span>
            <span class="das-variant-outfit">{{ variant.outfit }}</span>
            <span class="das-reference" :class="{ ready: variant.referenceStatus === 'ready' }">
              {{ variant.referenceStatus === 'ready' ? '参考图就绪' : '缺参考图' }}
            </span>
          </button>
        </div>
        <label class="das-field das-variant-anchor">
          <span>当前造型锚点</span>
          <textarea :value="selectedVariant?.anchor || ''" rows="2" @change="patchVariant"></textarea>
        </label>
      </div>

      <div class="das-voice-card">
        <div class="das-voice-mark" :style="{ borderColor: selectedCharacter.color }">
          <span>VO</span>
        </div>
        <div class="das-voice-copy">
          <span>项目固定音色</span>
          <strong>{{ selectedCharacter.voiceName }}</strong>
          <small>{{ selectedCharacter.voiceStyle }}</small>
        </div>
        <div class="das-voice-fields">
          <label class="das-field">
            <span>音色名称</span>
            <input :value="selectedCharacter.voiceName" @change="patchCharacter({ voiceName: inputValue($event) })" />
          </label>
          <label class="das-field">
            <span>表演说明</span>
            <input :value="selectedCharacter.voiceStyle" @change="patchCharacter({ voiceStyle: inputValue($event) })" />
          </label>
        </div>
      </div>
    </main>

    <aside class="das-scenes" aria-label="场景资产">
      <div class="das-head">
        <span>场景资产</span>
        <span>{{ project.scenes.length }} 个</span>
      </div>
      <article v-for="scene in project.scenes" :key="scene.id" class="das-scene">
        <div class="das-scene-head">
          <strong>{{ scene.name }}</strong>
          <button type="button" :class="{ ready: scene.referenceStatus === 'ready' }" @click="toggleScene(scene.id)">
            {{ scene.referenceStatus === 'ready' ? '参考就绪' : '标记参考' }}
          </button>
        </div>
        <div class="das-scene-meta">{{ scene.time }} · {{ scene.light }}</div>
        <p>{{ scene.anchor }}</p>
        <span>{{ scene.palette }}</span>
      </article>
    </aside>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import {
  findDramaCharacter,
  selectedCharacterVariant,
  type DramaCharacter,
  type DramaProject,
} from '@yan-zhi/shared';

const props = defineProps<{ project: DramaProject }>();

const emit = defineEmits<{
  (event: 'select-character', characterId: string): void;
  (event: 'patch-character', payload: { characterId: string; patch: Partial<DramaCharacter> }): void;
  (event: 'select-variant', payload: { characterId: string; variantId: string }): void;
  (event: 'add-variant', characterId: string): void;
  (event: 'patch-scene', payload: { sceneId: string; patch: { referenceStatus: 'missing' | 'ready' } }): void;
}>();

const selectedCharacter = computed(() => findDramaCharacter(props.project, props.project.selectedCharacterId));
const selectedVariant = computed(() => selectedCharacter.value ? selectedCharacterVariant(selectedCharacter.value) : undefined);

function inputValue(event: Event): string {
  return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
}

function patchCharacter(patch: Partial<DramaCharacter>): void {
  if (!selectedCharacter.value) return;
  emit('patch-character', { characterId: selectedCharacter.value.id, patch });
}

function patchVariant(event: Event): void {
  if (!selectedCharacter.value || !selectedVariant.value) return;
  const variants = selectedCharacter.value.variants.map((variant) => variant.id === selectedVariant.value!.id
    ? { ...variant, anchor: inputValue(event) }
    : variant);
  patchCharacter({ variants });
}

function toggleScene(sceneId: string): void {
  const scene = props.project.scenes.find((item) => item.id === sceneId);
  if (!scene) return;
  emit('patch-scene', {
    sceneId,
    patch: { referenceStatus: scene.referenceStatus === 'ready' ? 'missing' : 'ready' },
  });
}
</script>

<style scoped>
.das {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr) 300px;
  flex: 1;
  min-height: 0;
  border-top: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}

.das-roster,
.das-scenes {
  min-height: 0;
  overflow: auto;
}

.das-roster {
  padding: 12px;
  border-right: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-lighter);
}

.das-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  font-weight: 600;
}

.das-character {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 52px;
  padding: 6px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.das-character:hover,
.das-character.active {
  border-color: var(--el-border-color);
  background: var(--el-bg-color);
}

.das-character.active {
  border-color: color-mix(in srgb, var(--el-color-primary) 45%, var(--el-border-color));
}

.das-avatar {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 4px;
  color: #FFF;
  font-size: 13px;
  font-weight: 700;
}

.das-character-copy {
  min-width: 0;
  flex: 1;
}

.das-character-copy b,
.das-character-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.das-character-copy b {
  font-size: 12px;
  font-weight: 600;
}

.das-character-copy small {
  margin-top: 2px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.das-voice-ok {
  flex-shrink: 0;
  color: var(--el-color-success);
  font-size: 9px;
}

.das-detail {
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: 18px 20px 32px;
}

.das-titlebar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.das-titlebar span {
  color: var(--el-color-primary);
  font-size: 10px;
  font-weight: 600;
}

.das-titlebar h3 {
  margin: 2px 0 0;
  font-size: 18px;
  font-weight: 600;
}

.das-secondary,
.das-block-head button {
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-regular);
  font-size: 11px;
  cursor: pointer;
}

.das-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.das-field > span {
  color: var(--el-text-color-secondary);
  font-size: 10px;
  font-weight: 600;
}

.das-field input,
.das-field textarea {
  width: 100%;
  padding: 7px 8px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  outline: none;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1.55;
  resize: vertical;
}

.das-field input:focus,
.das-field textarea:focus {
  border-color: var(--el-color-primary);
}

.das-block {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.das-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.das-block-head strong,
.das-block-head span {
  display: block;
}

.das-block-head strong {
  font-size: 13px;
}

.das-block-head span {
  margin-top: 2px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.das-variant-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 10px;
}

.das-variant {
  display: grid;
  gap: 3px;
  min-height: 74px;
  padding: 9px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 5px;
  background: var(--el-fill-color-lighter);
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.das-variant.active {
  border-color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 7%, var(--el-bg-color));
}

.das-variant-name {
  font-size: 12px;
  font-weight: 600;
}

.das-variant-outfit {
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.45;
}

.das-reference {
  color: var(--el-color-warning);
  font-size: 9px;
}

.das-reference.ready {
  color: var(--el-color-success);
}

.das-variant-anchor {
  margin-top: 8px;
}

.das-voice-card {
  display: grid;
  grid-template-columns: 44px minmax(130px, 180px) minmax(0, 1fr);
  gap: 12px;
  align-items: center;
  margin-top: 16px;
  padding: 13px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-lighter);
}

.das-voice-mark {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 2px solid;
  border-radius: 4px;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  font-weight: 700;
}

.das-voice-copy span,
.das-voice-copy strong,
.das-voice-copy small {
  display: block;
}

.das-voice-copy span {
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.das-voice-copy strong {
  margin-top: 2px;
  font-size: 13px;
}

.das-voice-copy small {
  margin-top: 2px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.das-voice-fields {
  display: grid;
  grid-template-columns: 1fr 1.4fr;
  gap: 8px;
}

.das-scenes {
  padding: 12px;
  border-left: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-lighter);
}

.das-scene {
  padding: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 5px;
  background: var(--el-bg-color);
}

.das-scene + .das-scene {
  margin-top: 8px;
}

.das-scene-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.das-scene-head strong {
  font-size: 12px;
}

.das-scene-head button {
  min-height: 24px;
  padding: 0 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 3px;
  background: transparent;
  color: var(--el-text-color-secondary);
  font-size: 9px;
  cursor: pointer;
}

.das-scene-head button.ready {
  color: var(--el-color-success);
}

.das-scene-meta {
  margin-top: 5px;
  color: var(--el-color-primary);
  font-size: 9px;
}

.das-scene p {
  margin: 6px 0;
  color: var(--el-text-color-regular);
  font-size: 10px;
  line-height: 1.5;
}

.das-scene > span {
  color: var(--el-text-color-placeholder);
  font-size: 9px;
}

@media (max-width: 1050px) {
  .das {
    grid-template-columns: 200px minmax(0, 1fr);
  }

  .das-scenes {
    grid-column: 1 / -1;
    max-height: 300px;
    border-top: 1px solid var(--el-border-color-lighter);
    border-left: 0;
  }
}

@media (max-width: 760px) {
  .das {
    display: block;
    overflow: auto;
  }

  .das-roster,
  .das-scenes {
    overflow: visible;
  }

  .das-roster {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    border-right: 0;
    border-bottom: 1px solid var(--el-border-color-lighter);
  }

  .das-head {
    flex: 0 0 90px;
    align-self: center;
  }

  .das-character {
    flex: 0 0 170px;
  }

  .das-detail {
    overflow: visible;
  }

  .das-voice-card {
    grid-template-columns: 40px minmax(0, 1fr);
  }

  .das-voice-fields {
    grid-column: 1 / -1;
  }
}

@media (max-width: 520px) {
  .das-variant-list,
  .das-voice-fields {
    grid-template-columns: 1fr;
  }
}
</style>
