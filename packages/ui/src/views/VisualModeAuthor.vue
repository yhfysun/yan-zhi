<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Download,
  Eye,
  FileUp,
  Plus,
  Save,
  Trash2,
  TriangleAlert,
} from 'lucide-vue-next';
import {
  Cpu,
  DataAnalysis,
  Grid,
  Histogram,
  MagicStick,
  Monitor,
  Platform,
  Reading,
  Star,
  Suitcase,
} from '@element-plus/icons-vue';
import {
  CUSTOM_VISUAL_MODE_ICONS,
  CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES,
  VISUAL_LEARNING_SCENES,
  buildCustomVisualModePackage,
  createCustomVisualModeId,
  createKnowledgeGameVisualModeActivity,
  createSceneVisualModeActivity,
  normalizeCustomVisualMode,
  parseCustomVisualModePackage,
  visualModeActivityTitle,
  type CustomVisualMode,
  type CustomVisualModeIcon,
  type KnowledgeGameRef,
  type VisualLearningSceneId,
  type VisualLearningSubject,
  type VisualModeActivity,
} from '@yan-zhi/shared';
import {
  customVisualModes,
  customVisualModeRoute,
  getCustomVisualMode,
  removeCustomVisualMode,
  upsertCustomVisualMode,
} from '../components/learning/visual/custom-visual-modes';

const route = useRoute();
const router = useRouter();
const selectedId = ref('');
const message = ref('');
const error = ref('');
const deleteArmed = ref(false);
const draft = reactive<CustomVisualMode>(createDraft());

const ICON_COMPONENTS = {
  DataAnalysis,
  Reading,
  MagicStick,
  Monitor,
  Grid,
  Suitcase,
  Platform,
  Cpu,
  Histogram,
  Star,
} as const;

const ICON_LABELS: Record<CustomVisualModeIcon, string> = {
  DataAnalysis: '分析',
  Reading: '阅读',
  MagicStick: '灵感',
  Monitor: '屏幕',
  Grid: '网格',
  Suitcase: '任务',
  Platform: '平台',
  Cpu: '计算',
  Histogram: '图表',
  Star: '收藏',
};

const SUBJECTS: readonly VisualLearningSubject[] = ['数学', '物理', '医学'];
const groupedScenes = computed(() =>
  SUBJECTS.map((subject) => ({
    subject,
    scenes: VISUAL_LEARNING_SCENES.filter((scene) => scene.subject === subject),
  })),
);
const selectedScenes = computed(() => {
  const selected = new Set(draft.activities
    .filter((activity): activity is Extract<VisualModeActivity, { kind: 'scene' }> =>
      activity.kind === 'scene')
    .map((activity) => activity.sceneId));
  return VISUAL_LEARNING_SCENES.filter((scene) => selected.has(scene.id));
});

function createDraft(): CustomVisualMode {
  const now = Date.now();
  const activities = (['quadratic', 'kinematics'] as const)
    .map((sceneId) => createSceneVisualModeActivity(sceneId));
  return {
    id: createCustomVisualModeId('mode', now),
    name: '我的视觉模式',
    icon: 'DataAnalysis',
    description: '从白名单场景中组合自己的学习工作区。',
    activities,
    sceneIds: activities
      .filter((activity): activity is Extract<VisualModeActivity, { kind: 'scene' }> =>
        activity.kind === 'scene')
      .map((activity) => activity.sceneId),
    createdAt: now,
    updatedAt: now,
  };
}

function replaceDraft(mode: CustomVisualMode): void {
  Object.assign(draft, {
    ...mode,
    activities: mode.activities.map((activity) => ({ ...activity })),
    sceneIds: [...mode.sceneIds],
  });
  selectedId.value = mode.id;
  deleteArmed.value = false;
  error.value = '';
}

function createNew(): void {
  const next = createDraft();
  replaceDraft(next);
  message.value = '已创建空白模式，保存后会进入顶层模式切换器';
}

function selectMode(id: string): void {
  const mode = getCustomVisualMode(id);
  if (mode) replaceDraft(mode);
  message.value = '';
}

function syncSceneIds(): void {
  draft.sceneIds = draft.activities
    .filter((activity): activity is Extract<VisualModeActivity, { kind: 'scene' }> =>
      activity.kind === 'scene')
    .map((activity) => activity.sceneId);
}

function hasSceneActivity(sceneId: VisualLearningSceneId): boolean {
  return draft.activities.some((activity) =>
    activity.kind === 'scene' && activity.sceneId === sceneId);
}

function addActivity(activity: VisualModeActivity): void {
  if (draft.activities.some((item) => item.activityId === activity.activityId)) return;
  draft.activities = [...draft.activities, activity];
  syncSceneIds();
  error.value = '';
}

function removeActivity(activityId: string): void {
  if (!draft.activities.some((item) => item.activityId === activityId)) return;
  if (draft.activities.length === 1) {
    error.value = '自定义模式至少需要保留一个活动';
    return;
  }
  draft.activities = draft.activities.filter((item) => item.activityId !== activityId);
  syncSceneIds();
  error.value = '';
}

function moveActivity(index: number, delta: number): void {
  const target = index + delta;
  if (index < 0 || index >= draft.activities.length) return;
  if (target < 0 || target >= draft.activities.length) return;
  const next = [...draft.activities];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  draft.activities = next;
  syncSceneIds();
  error.value = '';
}

function toggleScene(sceneId: VisualLearningSceneId): void {
  if (hasSceneActivity(sceneId)) {
    removeActivity(`scene.${sceneId}`);
    return;
  }
  addActivity(createSceneVisualModeActivity(sceneId));
}

function hasGameActivity(gameRef: KnowledgeGameRef): boolean {
  return draft.activities.some((activity) =>
    activity.kind === 'knowledge-game' && activity.gameRef === gameRef);
}

function toggleKnowledgeGame(gameRef: KnowledgeGameRef): void {
  if (hasGameActivity(gameRef)) {
    removeActivity(gameRef);
    return;
  }
  addActivity(createKnowledgeGameVisualModeActivity(gameRef));
}

function validateDraft(): CustomVisualMode | null {
  const result = normalizeCustomVisualMode(draft);
  if (!result.ok) {
    error.value = result.error;
    message.value = '';
    return null;
  }
  return result.mode;
}

function save(): CustomVisualMode | null {
  const mode = validateDraft();
  if (!mode) return null;
  upsertCustomVisualMode(mode);
  replaceDraft(mode);
  message.value = `已保存「${mode.name}」，顶层模式切换器已同步`;
  error.value = '';
  return mode;
}

function preview(): void {
  const mode = save();
  if (!mode) return;
  void router.push(customVisualModeRoute(mode.id));
}

function exportPackage(): void {
  const mode = save();
  if (!mode) return;
  const payload = buildCustomVisualModePackage(mode);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${mode.name.replace(/[\\/:*?"<>|]+/g, '-') || 'visual-mode'}.yzvisual-mode.json`;
  anchor.click();
  URL.revokeObjectURL(url);
  message.value = `已导出「${mode.name}」模式包`;
}

async function importPackage(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  error.value = '';
  message.value = '';
  try {
    const parsed = JSON.parse(await file.text());
    const result = parseCustomVisualModePackage(parsed);
    if (!result.ok) throw new Error(result.error);
    const imported = {
      ...result.mode,
      id: getCustomVisualMode(result.mode.id)
        ? createCustomVisualModeId(result.mode.name)
        : result.mode.id,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    upsertCustomVisualMode(imported);
    replaceDraft(imported);
    message.value = `已导入「${imported.name}」，与现有模式并存`;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '模式包导入失败';
  }
}

function deleteMode(): void {
  if (!selectedId.value || !getCustomVisualMode(selectedId.value)) return;
  if (!deleteArmed.value) {
    deleteArmed.value = true;
    return;
  }
  removeCustomVisualMode(selectedId.value);
  const first = customVisualModes.value[0];
  if (first) replaceDraft(first);
  else createNew();
  message.value = '自定义模式已删除';
  error.value = '';
}

function backToVisualLearning(): void {
  void router.push('/visual-learning');
}

onMounted(() => {
  const requested = typeof route.query.mode === 'string' ? route.query.mode : '';
  const initial = (requested && getCustomVisualMode(requested)) || customVisualModes.value[0];
  if (initial) replaceDraft(initial);
});
</script>

<template>
  <section class="visual-author" aria-labelledby="visual-author-title">
    <header class="visual-author-head">
      <div>
        <button type="button" class="visual-author-back" @click="backToVisualLearning">
          <ArrowLeft :size="16" />返回视觉学习
        </button>
        <span>场景组合与数据包</span>
        <h1 id="visual-author-title">视觉模式作者台</h1>
        <p>创建独立顶层模式；模式只组合内置白名单场景，不执行导入包中的任何脚本。</p>
      </div>
      <div class="visual-author-head-actions">
        <label class="visual-author-import">
          <FileUp :size="16" />导入模式包
          <input
            type="file"
            accept=".json,.yzvisual-mode.json,application/json"
            @change="importPackage"
          />
        </label>
        <button type="button" class="visual-author-new" @click="createNew">
          <Plus :size="16" />新建模式
        </button>
      </div>
    </header>

    <p v-if="message" class="visual-author-message is-success" role="status">
      <Check :size="15" />{{ message }}
    </p>
    <p v-if="error" class="visual-author-message is-error" role="alert">
      <TriangleAlert :size="15" />{{ error }}
    </p>

    <main class="visual-author-layout">
      <aside class="visual-author-list" aria-label="自定义视觉模式列表">
        <header>
          <div>
            <span>我的模式</span>
            <b>{{ customVisualModes.length }} 个</b>
          </div>
          <button type="button" aria-label="新建模式" title="新建模式" @click="createNew">
            <Plus :size="16" />
          </button>
        </header>
        <button
          v-for="mode in customVisualModes"
          :key="mode.id"
          type="button"
          class="visual-author-list-item"
          :class="{ active: selectedId === mode.id }"
          @click="selectMode(mode.id)"
        >
          <span><component :is="ICON_COMPONENTS[mode.icon]" /></span>
          <span>
            <b>{{ mode.name }}</b>
            <small>{{ mode.sceneIds.length }} 个场景</small>
          </span>
        </button>
        <div v-if="!customVisualModes.length" class="visual-author-empty">
          还没有自定义模式。右侧填写后保存即可创建。
        </div>
      </aside>

      <section class="visual-author-editor" aria-label="模式编辑区">
        <div class="visual-author-section">
          <header>
            <div>
              <span>模式元数据</span>
              <h2>名称、说明与图标</h2>
            </div>
            <small>{{ selectedScenes.length }} 个场景已选择</small>
          </header>
          <div class="visual-author-fields">
            <label>
              <span>模式名称</span>
              <input v-model.trim="draft.name" maxlength="24" aria-label="自定义模式名称" />
            </label>
            <label class="visual-author-description">
              <span>模式说明</span>
              <textarea
                v-model.trim="draft.description"
                maxlength="160"
                rows="3"
                aria-label="自定义模式说明"
              ></textarea>
            </label>
          </div>
          <div class="visual-author-icons" role="group" aria-label="选择模式图标">
            <button
              v-for="icon in CUSTOM_VISUAL_MODE_ICONS"
              :key="icon"
              type="button"
              :class="{ active: draft.icon === icon }"
              :aria-pressed="draft.icon === icon"
              :title="ICON_LABELS[icon]"
              @click="draft.icon = icon"
            >
              <component :is="ICON_COMPONENTS[icon]" />
              <span>{{ ICON_LABELS[icon] }}</span>
            </button>
          </div>
        </div>

        <div class="visual-author-section">
          <header>
            <div>
              <span>活动顺序</span>
              <h2>按顺序呈现的学习活动</h2>
            </div>
            <small>{{ draft.activities.length }} 个活动</small>
          </header>
          <ol class="visual-author-activities" aria-label="模式活动顺序">
            <li
              v-for="(activity, index) in draft.activities"
              :key="activity.activityId"
              :data-activity-id="activity.activityId"
            >
              <span class="visual-author-activity-order">{{ String(index + 1).padStart(2, '0') }}</span>
              <span class="visual-author-activity-copy">
                <b>{{ visualModeActivityTitle(activity) }}</b>
                <small>{{ activity.kind === 'scene' ? '视觉场景' : '知识游戏' }}</small>
              </span>
              <span class="visual-author-activity-actions">
                <button
                  type="button"
                  :data-activity-up="activity.activityId"
                  :disabled="index === 0"
                  :aria-label="`上移${visualModeActivityTitle(activity)}`"
                  @click="moveActivity(index, -1)"
                >
                  <ArrowUp :size="14" />上移
                </button>
                <button
                  type="button"
                  :data-activity-down="activity.activityId"
                  :disabled="index === draft.activities.length - 1"
                  :aria-label="`下移${visualModeActivityTitle(activity)}`"
                  @click="moveActivity(index, 1)"
                >
                  <ArrowDown :size="14" />下移
                </button>
                <button
                  type="button"
                  :data-activity-remove="activity.activityId"
                  :aria-label="`移除${visualModeActivityTitle(activity)}`"
                  @click="removeActivity(activity.activityId)"
                >
                  <Trash2 :size="14" />移除
                </button>
              </span>
            </li>
          </ol>
          <p v-if="!draft.activities.length" class="visual-author-empty">
            还没有活动；从下方白名单场景中勾选加入。
          </p>
        </div>

        <div class="visual-author-section">
          <header>
            <div>
              <span>场景组合</span>
              <h2>选择这个模式包含的知识点</h2>
            </div>
            <small>至少 1 个</small>
          </header>
          <div class="visual-author-scenes">
            <section v-for="group in groupedScenes" :key="group.subject">
              <h3>{{ group.subject }}<span>{{ group.scenes.length }}</span></h3>
              <label v-for="scene in group.scenes" :key="scene.id">
                <input
                  type="checkbox"
                  :checked="hasSceneActivity(scene.id)"
                  @change="toggleScene(scene.id)"
                />
                <span>
                  <b>{{ scene.title }}</b>
                  <small>{{ scene.label }} · {{ scene.kind === 'three' ? '3D' : scene.kind === 'simulation' ? '动态' : '2D' }}</small>
                </span>
              </label>
            </section>
          </div>
        </div>

        <div class="visual-author-section">
          <header>
            <div>
              <span>知识游戏活动</span>
              <h2>在模式中穿插可验证的判断游戏</h2>
            </div>
            <small>可选</small>
          </header>
          <div class="visual-author-games">
            <label v-for="game in CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES" :key="game.gameRef">
              <input
                type="checkbox"
                :checked="hasGameActivity(game.gameRef)"
                @change="toggleKnowledgeGame(game.gameRef)"
              />
              <span>
                <b>{{ game.title }}</b>
                <small>{{ game.gameRef }}</small>
              </span>
            </label>
          </div>
        </div>

        <footer class="visual-author-footer">
          <div>
            <button
              type="button"
              class="visual-author-delete"
              :data-selected-mode="selectedId"
              :data-delete-armed="deleteArmed ? 'true' : 'false'"
              :disabled="!getCustomVisualMode(selectedId)"
              @click="deleteMode"
            >
              <Trash2 :size="15" />{{ deleteArmed ? '再次点击确认删除' : '删除模式' }}
            </button>
          </div>
          <div>
            <button type="button" @click="exportPackage">
              <Download :size="15" />导出模式包
            </button>
            <button type="button" @click="preview">
              <Eye :size="15" />保存并预览
            </button>
            <button type="button" class="primary" @click="save">
              <Save :size="15" />保存模式
            </button>
          </div>
        </footer>
      </section>
    </main>
  </section>
</template>

<style scoped src="./visual-mode-author.css"></style>
