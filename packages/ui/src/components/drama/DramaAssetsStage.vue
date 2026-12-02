<template>
  <section class="das" :style="{ '--das-roster-w': rosterR.width.value + 'px', '--das-scenes-w': scenesR.width.value + 'px' }">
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

    <div
      class="das-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="拖动调整角色列表宽度"
      :class="{ dragging: rosterR.dragging.value }"
      @mousedown="rosterR.startDrag($event, 'left')"
    ></div>

    <main v-if="selectedCharacter" class="das-detail">
      <div class="das-titlebar">
        <div>
          <span>{{ selectedCharacter.role }}</span>
          <h3>{{ selectedCharacter.name }}</h3>
        </div>
        <button type="button" class="das-secondary" @click="emit('add-variant', selectedCharacter.id)">新增造型</button>
      </div>

      <section class="das-model-card" aria-label="角色建模依据">
        <!-- ★ 2026-12-02 重做：缩略图固定 16:10 横幅，模型绑定后常驻实时渲染。
             此前是「156×396 的竖条 + 点按撑开成 740px 双栏」，窄条浪费空间、
             撑开又撑破容器压住场景栏（用户实拍两次）。现在缩略图只负责「看一眼」，
             真正的 3D 编辑走「进入 3D 预演」→ 该角色所在镜头的演播台。 -->
        <button
          type="button"
          class="das-model-thumb"
          :class="{ 'is-empty': !hasRigModel }"
          :disabled="!hasRigModel"
          :title="hasRigModel ? '进入 3D 预演（角色所在镜头）' : '先绑定 VRM / GLB 模型'"
          @click="openCharacterScene"
        >
          <DramaCharacterRig
            v-if="hasRigModel"
            :asset-id="modelAsset.assetId"
            :source="modelAsset.source || 'builtin'"
            :format="modelAsset.format || 'vrm'"
            :label="modelAsset.label"
            :name="selectedCharacter.name"
            :appearance="rigAppearance"
            :active="true"
          />
          <span v-else class="das-model-thumb-empty">
            <ScanFace :size="26" />
            尚未绑定 3D 模型
          </span>
          <span class="das-model-badge" :class="`is-${modelAsset.status}`">{{ modelStatusLabel }}</span>
          <span v-if="hasRigModel" class="das-model-thumb-hint">进入 3D 预演</span>
        </button>
        <div class="das-model-copy">
          <div class="das-model-head">
            <div>
              <strong>建模依据</strong>
              <span>真实 VRM / GLB 会作为角色模型载入；内置样例只用于走位与镜头预演。</span>
            </div>
            <div class="das-model-actions">
              <button type="button" class="das-secondary" @click="openCharacterGenerator">
                <Sparkles :size="13" />
                AI 生成 3D
              </button>
              <button type="button" class="das-secondary" @click="characterModelInput?.click()">
                <Upload :size="13" />
                导入真实模型
              </button>
              <button
                v-if="hasRigModel"
                type="button"
                class="das-secondary"
                :disabled="!characterShot"
                :title="characterShot ? `在 3D 演播台打开（${characterShot.title}）` : '该角色还没有镜头，先在剧本页拆分分镜'"
                @click="openCharacterScene"
              >
                <Box :size="13" />
                进入 3D 预演
              </button>
            </div>
          </div>
          <label class="das-field">
            <span>角色 3D 模型</span>
            <select :value="modelAsset.assetId" @change="selectModelAsset">
              <option value="">不绑定模型，仅用参考图与文字锚点</option>
              <option v-if="modelAsset.source === 'local' && modelAsset.assetId" :value="modelAsset.assetId">
                {{ modelAsset.fileName || modelAsset.label }}
              </option>
              <option v-for="vrm in availableVrms" :key="vrm.id" :value="vrm.id">
                站位样例 · {{ vrm.label }} · {{ vrm.license }}
              </option>
            </select>
          </label>
          <label class="das-field">
            <span>建模依据（脸型、体型、发型、服装、标志特征）</span>
            <textarea :value="modelAsset.basis || selectedCharacter.baseAnchor" rows="3" @change="patchModelBasis"></textarea>
          </label>
          <div class="das-model-checks" aria-label="建模依据完整度">
            <span :class="{ ready: (selectedCharacter.baseAnchor || '').trim().length >= 12 }">
              <CircleCheck v-if="(selectedCharacter.baseAnchor || '').trim().length >= 12" :size="12" />
              <CircleAlert v-else :size="12" />
              基础外观锚点
            </span>
            <span :class="{ ready: !!selectedVariant?.anchor?.trim() }">
              <CircleCheck v-if="selectedVariant?.anchor?.trim()" :size="12" />
              <CircleAlert v-else :size="12" />
              当前造型锚点
            </span>
            <span :class="{ ready: selectedVariant?.referenceStatus === 'ready' }">
              <CircleCheck v-if="selectedVariant?.referenceStatus === 'ready'" :size="12" />
              <CircleAlert v-else :size="12" />
              角色参考图
            </span>
            <span :class="{ ready: !!(selectedCharacter.voiceName || '').trim() }">
              <CircleCheck v-if="(selectedCharacter.voiceName || '').trim()" :size="12" />
              <CircleAlert v-else :size="12" />
              固定音色
            </span>
          </div>
          <p class="das-model-note">
            {{ modelAsset.source === 'local'
              ? `真实模型已存入本机 3D 资产库：${modelAsset.fileName || modelAsset.label}`
              : '内置 VRM 只作为构图、朝向和镜头轴线的站位替身，不会冒充最终角色模型。' }}
          </p>
          <p v-if="modelImportError" class="das-model-error" role="alert">{{ modelImportError }}</p>
          <input
            ref="characterModelInput"
            class="das-file-input"
            type="file"
            accept=".vrm,.glb"
            @change="importCharacterModel"
          />
        </div>
      </section>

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

    <div
      class="das-resizer is-scenes"
      role="separator"
      aria-orientation="vertical"
      aria-label="拖动调整场景列表宽度"
      :class="{ dragging: scenesR.dragging.value }"
      @mousedown="scenesR.startDrag($event, 'right')"
    ></div>

    <aside class="das-scenes" aria-label="场景资产">
      <div class="das-head">
        <span>场景资产</span>
        <span>{{ project.scenes.length }} 个</span>
      </div>
      <p v-if="sceneImportError" class="das-scene-error" role="alert">{{ sceneImportError }}</p>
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
        <div class="das-scene-model">
          <span :class="{ ready: scene.modelAsset?.status === 'ready' }">
            {{ scene.modelAsset?.status === 'ready' ? '真实场景模型' : '未接入场景模型' }}
          </span>
          <button
            type="button"
            class="das-scene-ai"
            title="AI 生成场景 3D 模型"
            aria-label="AI 生成场景 3D 模型"
            @click="openSceneGenerator(scene)"
          >
            <Sparkles :size="13" />
          </button>
          <button
            v-if="scene.modelAsset?.status === 'ready'"
            type="button"
            title="预览场景模型"
            aria-label="预览场景模型"
            @click="openSceneRig(scene.id)"
          >
            <Eye :size="13" />
          </button>
          <button
            type="button"
            :title="firstShotOfScene(scene.id)
              ? `在 3D 演播台打开（${firstShotOfScene(scene.id)?.title}）`
              : '还没有镜头使用该场景，先在剧本页拆分分镜'"
            :aria-label="`在 3D 演播台打开场景 ${scene.name}`"
            :disabled="!firstShotOfScene(scene.id)"
            @click="openSceneStudioFor(scene.id)"
          >
            <Boxes :size="13" />
          </button>
          <button
            type="button"
            :title="scene.modelAsset?.status === 'ready' ? '替换场景模型' : '导入场景模型'"
            :aria-label="scene.modelAsset?.status === 'ready' ? '替换场景模型' : '导入场景模型'"
            @click="triggerSceneImport(scene.id)"
          >
            <Upload :size="13" />
          </button>
        </div>
      </article>
      <input
        ref="sceneModelInput"
        class="das-file-input"
        type="file"
        accept=".glb"
        @change="importSceneModel"
      />
    </aside>
  </section>

  <Teleport to="body">
    <div v-if="sceneRigOpen && selectedScene" class="das-rig-dialog" role="dialog" aria-modal="true" aria-label="场景模型预演">
      <div class="das-rig-dialog-head">
        <div>
          <span>场景 3D 预演</span>
          <strong>{{ selectedScene.name }}</strong>
        </div>
        <button type="button" aria-label="关闭场景模型预演" @click="closeSceneRig">
          <X :size="16" />
        </button>
      </div>
      <div class="das-rig-dialog-stage">
        <DramaCharacterRig
          v-if="selectedScene.modelAsset?.assetId"
          :asset-id="selectedScene.modelAsset.assetId"
          source="local"
          format="glb"
          :label="selectedScene.modelAsset.label"
          :name="selectedScene.name"
          :appearance="selectedScene.anchor"
          :active="true"
        />
      </div>
    </div>
  </Teleport>

  <Drama3dGenerator
    v-if="generatorTarget"
    :open="generatorOpen"
    :project-id="project.id"
    :target-kind="generatorTarget.kind"
    :target-id="generatorTarget.id"
    :target-name="generatorTarget.name"
    :default-prompt="generatorTarget.prompt"
    @close="generatorOpen = false"
    @generated="applyGenerated3d"
  />
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue';
import { Box, Boxes, CircleAlert, CircleCheck, Eye, ScanFace, Sparkles, Upload, X } from 'lucide-vue-next';
import {
  findDramaCharacter,
  selectedCharacterVariant,
  type DramaCharacter,
  type DramaCharacterModelAsset,
  type DramaProject,
  type DramaScene,
  type DramaSceneModelAsset,
} from '@yan-zhi/shared';
import { PET_VRM_MODELS } from '../pet/pet-assets';
import { useResizable } from '../../composables/useResizable';
import { importDrama3dFile } from './drama3dAssets';
import Drama3dGenerator from './Drama3dGenerator.vue';

const DramaCharacterRig = defineAsyncComponent(() => import('./DramaCharacterRig.vue'));

const props = defineProps<{ project: DramaProject }>();

// ★ 三栏可拖拽（与剪辑台 / 工作流台同一套 useResizable）。
//   此前导演台的三栏是写死像素，用户无法调整 —— 而左右两栏装的是"角色列表"和
//   "场景列表"，中栏装的是当前角色详情，三者的合理比例因人而异。
const rosterR = useResizable('drama_assets_roster', 220, 168, 360);
const scenesR = useResizable('drama_assets_scenes', 300, 240, 460);

const emit = defineEmits<{
  (event: 'select-character', characterId: string): void;
  (event: 'patch-character', payload: { characterId: string; patch: Partial<DramaCharacter> }): void;
  (event: 'select-variant', payload: { characterId: string; variantId: string }): void;
  (event: 'add-variant', characterId: string): void;
  (event: 'patch-scene', payload: { sceneId: string; patch: Partial<DramaScene> }): void;
  (event: 'open-scene-studio', shotId: string): void;
}>();

/** 找到第一个使用该场景的镜头，供「打开 3D 演播台」直达。 */
function firstShotOfScene(sceneId: string): { id: string; title: string } | null {
  for (const episode of props.project.episodes || []) {
    for (const shot of episode.shots || []) {
      if (shot.sceneId === sceneId) return { id: shot.id, title: `SC-${String(shot.no).padStart(3, '0')}` };
    }
  }
  return null;
}

function openSceneStudioFor(sceneId: string): void {
  const shot = firstShotOfScene(sceneId);
  if (shot) emit('open-scene-studio', shot.id);
}

/** 当前角色已绑定可渲染的 3D 模型 */
const hasRigModel = computed(() => {
  const m = modelAsset.value;
  return (m.kind === 'vrm' || m.kind === 'mesh') && !!m.assetId;
});

/**
 * 该角色出现的第一个镜头（3D 演播台以**镜头**为单位）。
 * 角色本身没有独立的 3D 空间：站位、机位、灯光都是镜头的属性。
 */
const characterShot = computed(() => {
  const characterId = props.project.selectedCharacterId;
  if (!characterId) return null;
  for (const episode of props.project.episodes) {
    for (const shot of episode.shots) {
      if (shot.characterIds.includes(characterId)) return shot;
    }
  }
  return null;
});

function openCharacterScene(): void {
  if (characterShot.value) emit('open-scene-studio', characterShot.value.id);
}

const selectedCharacter = computed(() => findDramaCharacter(props.project, props.project.selectedCharacterId));
const selectedVariant = computed(() => selectedCharacter.value ? selectedCharacterVariant(selectedCharacter.value) : undefined);
const availableVrms = PET_VRM_MODELS;
const characterModelInput = ref<HTMLInputElement | null>(null);
const sceneModelInput = ref<HTMLInputElement | null>(null);
const pendingSceneId = ref('');
const sceneRigOpen = ref(false);
const selectedSceneId = ref('');
const modelImportError = ref('');
const sceneImportError = ref('');
const generatorOpen = ref(false);
const generatorTarget = ref<{
  kind: 'character' | 'scene';
  id: string;
  name: string;
  prompt: string;
} | null>(null);
const fallbackModelAsset: DramaCharacterModelAsset = {
  kind: 'none',
  status: 'unbound',
  assetId: '',
  label: '尚未绑定 3D 站位替身',
  basis: '',
};
const modelAsset = computed(() => selectedCharacter.value?.modelAsset || fallbackModelAsset);
const rigAppearance = computed(() => [
  selectedCharacter.value?.baseAnchor || '',
  selectedVariant.value?.anchor || '',
  modelAsset.value.basis || '',
].join(' '));
const modelStatusLabel = computed(() => {
  if (modelAsset.value.status === 'ready') return modelAsset.value.source === 'local' ? '真实模型' : '建模就绪';
  if (modelAsset.value.status === 'proxy') return '站位替身';
  if (modelAsset.value.status === 'missing') return '待补依据';
  return '未绑定';
});
const selectedScene = computed(() => props.project.scenes.find((scene) => scene.id === selectedSceneId.value));

watch(selectedCharacter, () => {
  modelImportError.value = '';
});

function inputValue(event: Event): string {
  return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
}

function patchCharacter(patch: Partial<DramaCharacter>): void {
  if (!selectedCharacter.value) return;
  emit('patch-character', { characterId: selectedCharacter.value.id, patch });
}

function patchModelAsset(patch: Partial<DramaCharacterModelAsset>): void {
  if (!selectedCharacter.value) return;
  const current = selectedCharacter.value.modelAsset || fallbackModelAsset;
  patchCharacter({
    modelAsset: {
      ...current,
      ...patch,
      basis: patch.basis ?? current.basis ?? selectedCharacter.value.baseAnchor,
      updatedAt: Date.now(),
    },
  });
}

function selectModelAsset(event: Event): void {
  if (!selectedCharacter.value) return;
  const assetId = (event.target as HTMLSelectElement).value;
  if (!assetId) {
    patchModelAsset({
      kind: selectedVariant.value?.referenceStatus === 'ready' ? 'reference' : 'none',
      status: selectedVariant.value?.referenceStatus === 'ready' ? 'ready' : 'unbound',
      assetId: '',
      label: `${selectedCharacter.value.name} · 仅参考图`,
      source: undefined,
      format: undefined,
      fileName: undefined,
      size: undefined,
    });
    return;
  }
  const vrm = availableVrms.find((item) => item.id === assetId);
  patchModelAsset({
    kind: 'vrm',
    status: 'proxy',
    assetId,
    label: `${selectedCharacter.value.name} · ${vrm?.label || assetId} 站位替身`,
    source: 'builtin',
    format: 'vrm',
    fileName: undefined,
    size: undefined,
  });
}

function patchModelBasis(event: Event): void {
  patchModelAsset({ basis: inputValue(event) });
}

function openCharacterGenerator(): void {
  if (!selectedCharacter.value) return;
  generatorTarget.value = {
    kind: 'character',
    id: selectedCharacter.value.id,
    name: selectedCharacter.value.name,
    prompt: [
      selectedCharacter.value.baseAnchor,
      selectedVariant.value?.anchor || '',
      modelAsset.value.basis || '',
    ].filter(Boolean).join('；'),
  };
  generatorOpen.value = true;
}

async function importCharacterModel(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !selectedCharacter.value) return;
  modelImportError.value = '';
  try {
    const asset = await importDrama3dFile(file);
    patchModelAsset({
      kind: asset.format === 'vrm' ? 'vrm' : 'mesh',
      status: 'ready',
      assetId: asset.id,
      label: `${selectedCharacter.value.name} · 真实 ${asset.format.toUpperCase()} 模型`,
      source: 'local',
      format: asset.format,
      fileName: asset.name,
      size: asset.size,
    });
  } catch (cause) {
    modelImportError.value = cause instanceof Error ? cause.message : '角色模型导入失败';
  }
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

function triggerSceneImport(sceneId: string): void {
  pendingSceneId.value = sceneId;
  sceneModelInput.value?.click();
}

async function importSceneModel(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const sceneId = pendingSceneId.value;
  pendingSceneId.value = '';
  if (!file || !sceneId) return;
  sceneImportError.value = '';
  try {
    const asset = await importDrama3dFile(file);
    if (asset.format !== 'glb') throw new Error('场景模型请使用 .glb 文件');
    const patch: Partial<DramaSceneModelAsset> = {
      kind: 'mesh',
      status: 'ready',
      assetId: asset.id,
      label: `${props.project.scenes.find((scene) => scene.id === sceneId)?.name || '场景'} · 真实 GLB 模型`,
      format: 'glb',
      fileName: asset.name,
      size: asset.size,
      updatedAt: Date.now(),
    };
    emit('patch-scene', {
      sceneId,
      patch: {
        modelAsset: {
          assetId: '',
          label: '真实场景模型',
          ...patch,
        } as DramaSceneModelAsset,
      },
    });
    selectedSceneId.value = sceneId;
    sceneRigOpen.value = true;
  } catch (cause) {
    sceneImportError.value = cause instanceof Error ? cause.message : '场景模型导入失败';
  }
}

function openSceneRig(sceneId: string): void {
  selectedSceneId.value = sceneId;
  sceneRigOpen.value = true;
}

function closeSceneRig(): void {
  sceneRigOpen.value = false;
  selectedSceneId.value = '';
}

function openSceneGenerator(scene: DramaScene): void {
  generatorTarget.value = {
    kind: 'scene',
    id: scene.id,
    name: scene.name,
    prompt: [scene.anchor, scene.time, scene.light, scene.palette].filter(Boolean).join('；'),
  };
  generatorOpen.value = true;
}

async function applyGenerated3d(asset: { id: string; name: string; format: 'glb'; size: number }): Promise<void> {
  const target = generatorTarget.value;
  if (!target) return;
  if (target.kind === 'character') {
    patchModelAsset({
      kind: 'mesh',
      status: 'ready',
      assetId: asset.id,
      label: `${selectedCharacter.value?.name || target.name} · AI 3D 模型`,
      source: 'local',
      format: 'glb',
      fileName: asset.name,
      size: asset.size,
    });
  } else {
    emit('patch-scene', {
      sceneId: target.id,
      patch: {
        modelAsset: {
          kind: 'mesh',
          status: 'ready',
          assetId: asset.id,
          label: `${target.name} · AI 3D 模型`,
          format: 'glb',
          fileName: asset.name,
          size: asset.size,
          updatedAt: Date.now(),
        },
      },
    });
    selectedSceneId.value = target.id;
    sceneRigOpen.value = true;
  }
  await nextTick();
}
</script>

<style scoped>
.das {
  display: grid;
  /* 五列：左栏 · 分隔条 · 中栏 · 分隔条 · 右栏。宽度走 useResizable 的变量。 */
  grid-template-columns:
    var(--das-roster-w, 220px) 6px minmax(0, 1fr) 6px var(--das-scenes-w, 300px);
  flex: 1;
  min-height: 0;
  border-top: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}

/* ===== 栏间拖拽条（与开发模式 / 工作流台 / 剪辑台同一观感）=====
   :before 是 hover 前就可见的细线，:hover/:dragging 时加粗并染主色。 */
.das-resizer {
  position: relative;
  flex: 0 0 6px;
  width: 6px;
  cursor: col-resize;
  background: transparent;
  transition: background-color var(--motion-fast) var(--ease-standard);
}

.das-resizer::after {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 2px;
  border-radius: 999px;
  background: var(--color-border);
  content: '';
  transform: translateX(-50%);
  transition: background-color var(--motion-fast) var(--ease-standard),
              width var(--motion-fast) var(--ease-standard);
}

.das-resizer:hover,
.das-resizer.dragging {
  background: var(--color-primary-soft);
}

.das-resizer:hover::after,
.das-resizer.dragging::after {
  width: 3px;
  background: var(--color-primary);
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
  color: var(--viz-on-solid);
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
.das-field textarea,
.das-field select {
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
.das-field textarea:focus,
.das-field select:focus {
  border-color: var(--el-color-primary);
}

/* ★ 2026-12-02 重做：单栏竖排（缩略图在上、建模依据在下）。
   之前是 156px + 1fr 的双栏，点开预演后切成 minmax(360)+minmax(380)=740px，
   而卡片实际只有 462px → 子项撑破容器、压住右侧场景栏。
   现在彻底移除「展开态」，缩略图固定 16:10，表单在下方自然换行。 */
.das-model-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: 16px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 24%, var(--el-border-color-lighter));
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-primary) 4%, var(--el-bg-color));
}

/* 缩略图：16:10 横幅，绑定模型后常驻实时渲染（点击进入 3D 演播台） */
.das-model-thumb {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--viz-line-strong);
  border-radius: var(--radius-sm);
  background: var(--viz-bg-canvas);
  cursor: pointer;
}

.das-model-thumb:not(.is-empty):hover {
  border-color: var(--viz-accent);
}

.das-model-thumb.is-empty {
  cursor: default;
}

.das-model-thumb-empty {
  display: flex;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--viz-text-tertiary);
  font-size: 12px;
}

.das-model-thumb-hint {
  position: absolute;
  right: 8px;
  bottom: 8px;
  padding: 3px 8px;
  border-radius: var(--radius-xs);
  background: var(--viz-plate);
  color: var(--viz-text);
  font-size: 11px;
  opacity: 0;
  transition: opacity var(--motion-fast) var(--ease-standard);
}

.das-model-thumb:hover .das-model-thumb-hint {
  opacity: 1;
}

.das-model-placeholder {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 218px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 18px;
  box-sizing: border-box;
  color: var(--viz-text-tertiary);
  font-size: 10px;
  line-height: 1.45;
  text-align: center;
}

.das-model-badge {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 2;
  padding: 2px 6px;
  border: 1px solid var(--viz-guide);
  border-radius: 3px;
  background: var(--viz-bg-raised);
  color: var(--viz-text-secondary);
  font-size: 9px;
}

.das-model-badge.is-proxy {
  border-color: var(--viz-warning);
  color: var(--viz-warning);
}

.das-model-badge.is-ready {
  border-color: var(--viz-success);
  color: var(--viz-success);
}

.das-model-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 9px;
}

/* ★ 标题行改为可换行：右侧按钮组在窄列里最多 312px，而检查器列常只有 ~260px。
   原先 `flex-shrink:0` + 不换行 → 左侧文案被压成 0 宽，「建模依据」竖排成一列字
   （2026-12-02 实拍）。允许 wrap 后窄列会自动把按钮组折到第二行，文案保持横排。 */
.das-model-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

/* 左侧文案列必须能收缩，否则 flex 的 min-width:auto 仍会把它撑到内容最窄宽 */
.das-model-head > div:first-child {
  min-width: 0;
  flex: 1 1 180px;
}

.das-model-head strong,
.das-model-head span {
  display: block;
}

.das-model-head strong {
  font-size: 13px;
}

.das-model-head span {
  margin-top: 2px;
  color: var(--el-text-color-secondary);
  font-size: 9px;
  line-height: 1.5;
}

.das-model-head button {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
}

/* 按钮组作为一个整体：容器够宽时与标题同行靠右；容器窄时整组折到第二行并撑满。
   仍保留 flex-wrap 让 3 个按钮在更窄时自行换行，避免溢出容器。 */
.das-model-actions {
  display: flex;
  flex-wrap: wrap;
  flex: 0 1 auto;
  min-width: 0;
  gap: 6px;
}

.das-model-actions button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.das-file-input {
  display: none;
}

.das-model-error {
  margin: 0;
  color: var(--el-color-danger);
  font-size: 10px;
  line-height: 1.5;
}

/* ★ 建模依据完整度 chip：原先固定 4 列，窄列（266px）下每列只剩 ~65px，
   「基础外观锚点」6 个字被折成两行且挤成竖排（2026-12-02 实拍）。
   改成按可用宽度自适应：够宽 4 列，不够就折成 2 列 / 1 列。 */
.das-model-checks {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(112px, 1fr));
  gap: 5px;
}

.das-model-checks span {
  display: flex;
  min-height: 28px;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  background: var(--el-fill-color-lighter);
  color: var(--el-color-warning);
  font-size: 9px;
  line-height: 1.3;
  white-space: nowrap;
}

.das-model-checks span.ready {
  color: var(--el-color-success);
}

.das-model-note {
  margin: 0;
  color: var(--el-text-color-placeholder);
  font-size: 9px;
  line-height: 1.5;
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

.das-scene-model {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.das-scene-model > span {
  min-width: 0;
  flex: 1;
  color: var(--el-text-color-placeholder);
  font-size: 9px;
}

.das-scene-model > span.ready {
  color: var(--el-color-success);
}

.das-scene-model button {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  padding: 0;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-secondary);
  cursor: pointer;
}

.das-scene-model button:hover,
.das-scene-model button:focus-visible {
  border-color: var(--el-color-primary);
  outline: none;
  color: var(--el-color-primary);
}

.das-scene-error {
  margin: 0 0 8px;
  color: var(--el-color-danger);
  font-size: 9px;
  line-height: 1.5;
}

.das-rig-dialog {
  position: fixed;
  inset: 5vh 5vw;
  z-index: 6400;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--viz-line-accent);
  border-radius: 8px;
  background: var(--viz-bg-canvas);
  box-shadow: var(--viz-shadow-soft);
}

.das-rig-dialog-head {
  display: flex;
  min-height: 52px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--viz-line);
  background: var(--viz-bg-base);
}

.das-rig-dialog-head span,
.das-rig-dialog-head strong {
  display: block;
}

.das-rig-dialog-head span {
  color: var(--viz-accent);
  font-size: 9px;
}

.das-rig-dialog-head strong {
  margin-top: 2px;
  color: var(--viz-text);
  font-size: 13px;
}

.das-rig-dialog-head button {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  padding: 0;
  border: 1px solid var(--viz-line-strong);
  border-radius: 4px;
  background: transparent;
  color: var(--viz-text-secondary);
  cursor: pointer;
}

.das-rig-dialog-head button:hover,
.das-rig-dialog-head button:focus-visible {
  outline: none;
  border-color: var(--viz-line-accent);
  color: var(--viz-text-strong);
}

.das-rig-dialog-stage {
  min-height: 0;
  flex: 1;
}

@media (max-width: 1050px) {
  /* 窄屏：场景栏折到第二行，两条竖向分隔条都失效 —— 隐藏，避免出现无意义的拖拽把手。 */
  .das {
    grid-template-columns: var(--das-roster-w, 200px) 6px minmax(0, 1fr);
  }

  .das-resizer.is-scenes {
    display: none;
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

  .das-resizer {
    display: none;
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

  .das-model-preview,
  .das-model-placeholder {
    min-height: 190px;
  }

  .das-model-checks {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .das-voice-card {
    grid-template-columns: 40px minmax(0, 1fr);
  }

  .das-voice-fields {
    grid-column: 1 / -1;
  }
}

@media (max-width: 520px) {
  .das-model-preview,
  .das-model-placeholder {
    min-height: 180px;
  }

  .das-model-head {
    flex-direction: column;
  }

  .das-model-actions {
    width: 100%;
    flex-wrap: wrap;
  }

  .das-variant-list,
  .das-voice-fields {
    grid-template-columns: 1fr;
  }
}
</style>
