<template>
  <div class="fmw" :class="`is-${context}`">
    <aside class="fmw-side fmw-side--left">
      <header class="fmw-side-head">
        <div>
          <strong>场景对象</strong>
          <span>{{ model.objects.length }} 个对象 · {{ stats.triangles.toLocaleString() }} 三角面</span>
        </div>
        <button type="button" title="居中显示" aria-label="居中显示模型" @click="fit">
          <Maximize2 :size="14" />
        </button>
      </header>

      <div class="fmw-left-scroll">
        <section class="fmw-section">
          <div class="fmw-section-title">
            <span>项目模板</span>
            <small>点击切换</small>
          </div>
          <div class="fmw-template-grid">
            <button
              v-for="item in templateOptions"
              :key="item.key"
              type="button"
              :class="{ active: model.template === item.key }"
              @click="applyTemplate(item.key)"
            >
              <component :is="item.icon" :size="15" />
              <span><strong>{{ item.label }}</strong><small>{{ item.detail }}</small></span>
            </button>
          </div>
        </section>

        <section class="fmw-section">
          <div class="fmw-section-title">
            <span>基础体</span>
            <small>毫米</small>
          </div>
          <div class="fmw-primitives">
            <button v-for="item in primitiveActions" :key="item.kind" type="button" :title="`添加${item.label}`" @click="addPrimitive(item.kind)">
              <component :is="item.icon" :size="17" />
              <span>{{ item.label }}</span>
            </button>
          </div>
        </section>

        <section class="fmw-section fmw-object-section">
          <div class="fmw-section-title">
            <span>对象栈</span>
            <small>点击选择</small>
          </div>
          <div v-if="!model.objects.length" class="fmw-empty">
            <Box :size="22" />
            <strong>场景还是空的</strong>
            <span>从上方添加一个基础体开始建模。</span>
          </div>
          <div v-else class="fmw-object-list">
            <div
              v-for="object in model.objects"
              :key="object.id"
              class="fmw-object-row"
              :class="{ selected: object.id === model.selectedObjectId }"
            >
              <button type="button" class="fmw-object-main" @click="selectObject(object.id)">
                <span class="fmw-object-dot" :style="{ background: object.color }" />
                <span>
                  <strong>{{ object.name }}</strong>
                  <small>{{ objectLabel(object) }} · {{ object.mesh ? `${object.mesh.faces.length} 面` : '生成器' }}</small>
                </span>
              </button>
              <button
                type="button"
                :title="object.visible ? '隐藏对象' : '显示对象'"
                :aria-label="object.visible ? '隐藏对象' : '显示对象'"
                @click.stop="toggleVisibility(object.id)"
              >
                <Eye v-if="object.visible" :size="13" />
                <EyeOff v-else :size="13" />
              </button>
            </div>
          </div>
        </section>
      </div>
    </aside>

    <main class="fmw-main">
      <header class="fmw-toolbar">
        <div class="fmw-toolbar-group">
          <button
            v-for="item in componentModes"
            :key="item.key"
            type="button"
            :class="{ active: componentMode === item.key }"
            :title="item.title"
            :aria-label="item.title"
            @click="setComponentMode(item.key)"
          >
            <component :is="item.icon" :size="14" />
            <span>{{ item.label }}</span>
          </button>
        </div>
        <span class="fmw-toolbar-divider" />
        <div class="fmw-toolbar-group">
          <button
            v-for="item in transformModes"
            :key="item.key"
            type="button"
            :class="{ active: transformMode === item.key }"
            :disabled="componentMode !== 'object' && item.key !== 'translate'"
            :title="item.title"
            :aria-label="item.title"
            @click="transformMode = item.key"
          >
            <component :is="item.icon" :size="14" />
          </button>
        </div>
        <span class="fmw-toolbar-divider" />
        <div class="fmw-toolbar-group fmw-toolbar-actions">
          <button type="button" :disabled="!canEditSelected" @click="convertSelected">
            <Sparkles :size="14" /><span>转为多边形</span>
          </button>
          <button v-if="componentMode === 'face'" type="button" :disabled="!selection.indices.length" @click="extrudeSelected">
            <ArrowUpToLine :size="14" /><span>挤出 12</span>
          </button>
          <button v-if="componentMode === 'face'" type="button" :disabled="!selection.indices.length" @click="insetSelected">
            <SquareDashed :size="14" /><span>内插 4</span>
          </button>
          <button v-if="componentMode === 'edge'" type="button" :disabled="!selection.indices.length" @click="loopCutSelected">
            <Scissors :size="14" /><span>循环切线</span>
          </button>
          <button v-if="componentMode === 'vertex'" type="button" :disabled="selection.indices.length < 2" @click="weldSelected">
            <Combine :size="14" /><span>焊接</span>
          </button>
          <button v-if="componentMode === 'edge'" type="button" :disabled="selection.indices.length < 3" @click="fillSelected">
            <PanelsTopLeft :size="14" /><span>封口</span>
          </button>
          <button v-if="componentMode !== 'object'" type="button" :disabled="!canSmoothSelected" @click="smoothSelected">
            <Waves :size="14" /><span>平滑</span>
          </button>
          <button type="button" :disabled="!selection.indices.length" class="is-danger" @click="deleteSelection">
            <Trash2 :size="14" /><span>删除</span>
          </button>
        </div>
        <div class="fmw-toolbar-spacer" />
        <div class="fmw-toolbar-group">
          <button type="button" :disabled="!undoStack.length" title="撤销 (Ctrl+Z)" aria-label="撤销" @click="undo">
            <Undo2 :size="14" />
          </button>
          <button type="button" :disabled="!redoStack.length" title="重做 (Ctrl+Y)" aria-label="重做" @click="redo">
            <Redo2 :size="14" />
          </button>
          <button type="button" title="居中显示 (F)" aria-label="居中显示" @click="fit">
            <Focus :size="14" />
          </button>
        </div>
      </header>

      <section class="fmw-stage">
        <FreeModelViewport
          ref="viewportRef"
          :document="model"
          :selected-object-id="model.selectedObjectId"
          :component-mode="componentMode"
          :transform-mode="transformMode"
          :selected-indices="selection.indices"
          @select-object="selectObject"
          @select-component="onSelectComponent"
          @commit-object="onCommitObject"
          @commit-components="onCommitComponents"
        />
        <div class="fmw-stage-top">
          <span class="fmw-stage-chip">
            <i />
            {{ model.name || '未命名模型' }}
          </span>
          <span v-if="componentMode !== 'object'" class="fmw-stage-chip is-accent">
            {{ selection.indices.length }} 个{{ componentLabel(componentMode) }}已选择
          </span>
        </div>
        <div class="fmw-stage-stats">
          <span><b>{{ stats.vertices.toLocaleString() }}</b> 点</span>
          <span><b>{{ stats.edges.toLocaleString() }}</b> 边</span>
          <span><b>{{ stats.faces.toLocaleString() }}</b> 面</span>
          <span><b>{{ formatDimensions(stats.sizeMm) }}</b></span>
        </div>
      </section>
    </main>

    <aside class="fmw-side fmw-side--right">
      <header class="fmw-side-head">
        <div>
          <strong>{{ selectedObject ? selectedObject.name : '对象属性' }}</strong>
          <span>{{ selectedObject ? objectLabel(selectedObject) : '选择对象后可编辑属性' }}</span>
        </div>
        <button
          v-if="selectedObject"
          type="button"
          class="fmw-delete-object"
          title="删除对象"
          aria-label="删除对象"
          @click="deleteSelectedObject"
        >
          <Trash2 :size="14" />
        </button>
      </header>

      <div v-if="!selectedObject" class="fmw-inspector-empty">
        <MousePointer2 :size="24" />
        <strong>没有选中对象</strong>
        <span>在视口或左侧对象栈中选择一个对象。</span>
      </div>

      <div v-else class="fmw-right-scroll">
        <section class="fmw-section">
          <label class="fmw-field">
            <span>对象名称</span>
            <input :value="selectedObject.name" maxlength="60" @change="renameSelected" />
          </label>
          <div class="fmw-color-row">
            <button
              v-for="color in palette"
              :key="color"
              type="button"
              class="fmw-swatch"
              :class="{ active: selectedObject.color.toLowerCase() === color }"
              :style="{ '--swatch': color }"
              :aria-label="`颜色 ${color}`"
              @click="setObjectColor(color)"
            />
          </div>
        </section>

        <section v-if="selectedObject.generator" class="fmw-section">
          <div class="fmw-section-title">
            <span>生成器参数</span>
            <small>实时预览</small>
          </div>
          <div v-if="selectedObject.generator.kind === 'box'" class="fmw-vector-grid">
            <label v-for="field in boxFields" :key="field.key">
              <span>{{ field.label }}</span>
              <input
                type="number"
                min="0.5"
                step="1"
                :value="selectedObject.generator[field.key]"
                @change="setGeneratorValue(field.key, $event)"
              />
            </label>
          </div>
          <template v-else>
            <label v-if="selectedObject.generator.kind !== 'torus'" class="fmw-field">
              <span>高度</span>
              <input
                type="number"
                min="0.5"
                step="1"
                :value="selectedObject.generator.heightMm"
                @change="setGeneratorValue('heightMm', $event)"
              />
            </label>
            <label class="fmw-field">
              <span>{{ selectedObject.generator.kind === 'torus' ? '主半径' : '半径' }}</span>
              <input
                type="number"
                min="0.5"
                step="1"
                :value="selectedObject.generator.radiusMm"
                @change="setGeneratorValue('radiusMm', $event)"
              />
            </label>
            <label v-if="selectedObject.generator.kind === 'torus'" class="fmw-field">
              <span>管半径</span>
              <input
                type="number"
                min="0.25"
                step="0.5"
                :value="selectedObject.generator.tubeMm"
                @change="setGeneratorValue('tubeMm', $event)"
              />
            </label>
            <label class="fmw-field">
              <span>分段</span>
              <input
                type="number"
                min="6"
                max="64"
                step="1"
                :value="selectedObject.generator.segments"
                @change="setGeneratorValue('segments', $event)"
              />
            </label>
          </template>
        </section>

        <section class="fmw-section">
          <div class="fmw-section-title">
            <span>位置与变换</span>
            <small>mm / °</small>
          </div>
          <div class="fmw-transform-label">位置</div>
          <div class="fmw-vector-grid">
            <label v-for="(axis, index) in axes" :key="`p-${axis}`">
              <span>{{ axis }}</span>
              <input
                type="number"
                step="1"
                :value="roundInput(selectedObject.positionMm[index])"
                @change="setVector('positionMm', index, $event)"
              />
            </label>
          </div>
          <div class="fmw-transform-label">旋转</div>
          <div class="fmw-vector-grid">
            <label v-for="(axis, index) in axes" :key="`r-${axis}`">
              <span>{{ axis }}</span>
              <input
                type="number"
                step="5"
                :value="roundInput(selectedObject.rotationDeg[index])"
                @change="setVector('rotationDeg', index, $event)"
              />
            </label>
          </div>
          <div class="fmw-transform-label">缩放</div>
          <div class="fmw-vector-grid">
            <label v-for="(axis, index) in axes" :key="`s-${axis}`">
              <span>{{ axis }}</span>
              <input
                type="number"
                min="0.01"
                step="0.05"
                :value="roundInput(selectedObject.scale[index], 2)"
                @change="setVector('scale', index, $event)"
              />
            </label>
          </div>
        </section>

        <section class="fmw-section">
          <div class="fmw-section-title">
            <span>修改器</span>
            <small>{{ selectedObject.modifiers.length }} 个</small>
          </div>
          <div class="fmw-modifier-add">
            <button type="button" @click="addModifier('subdivision')">
              <Layers3 :size="13" />细分曲面
            </button>
            <button type="button" @click="addModifier('mirror')">
              <FlipHorizontal2 :size="13" />镜像
            </button>
            <button type="button" @click="addModifier('array')">
              <Copy :size="13" />阵列
            </button>
          </div>
          <div v-if="!selectedObject.modifiers.length" class="fmw-modifier-empty">
            参数对象仍可继续调整，添加修改器后保持非破坏预览。
          </div>
          <div v-for="modifier in selectedObject.modifiers" :key="modifier.id" class="fmw-modifier-row">
            <button
              type="button"
              class="fmw-modifier-toggle"
              :class="{ active: modifier.enabled }"
              :aria-label="modifier.enabled ? '停用修改器' : '启用修改器'"
              @click="toggleModifier(modifier.id)"
            >
              <i />
            </button>
            <div>
              <strong>{{ modifierLabel(modifier) }}</strong>
              <template v-if="modifier.kind === 'subdivision'">
                <select :value="modifier.levels" @change="setModifierLevel(modifier.id, $event)">
                  <option :value="1">1 级</option>
                  <option :value="2">2 级</option>
                </select>
              </template>
              <template v-else>
                <div class="fmw-modifier-inline">
                  <select :value="modifier.axis" @change="setModifierAxis(modifier.id, $event)">
                    <option value="X">X</option>
                    <option value="Y">Y</option>
                    <option value="Z">Z</option>
                  </select>
                  <input
                    v-if="modifier.kind === 'mirror'"
                    type="number"
                    step="1"
                    title="镜像偏移"
                    :value="modifier.offsetMm"
                    @change="setModifierNumber(modifier.id, 'offsetMm', $event)"
                  />
                  <template v-else>
                    <input
                      type="number"
                      min="2"
                      max="8"
                      title="阵列数量"
                      :value="modifier.count"
                      @change="setModifierNumber(modifier.id, 'count', $event)"
                    />
                    <input
                      type="number"
                      min="0.1"
                      step="5"
                      title="阵列间距"
                      :value="modifier.spacingMm"
                      @change="setModifierNumber(modifier.id, 'spacingMm', $event)"
                    />
                  </template>
                </div>
              </template>
            </div>
            <button type="button" title="移除修改器" aria-label="移除修改器" @click="removeModifier(modifier.id)">
              <X :size="12" />
            </button>
          </div>
        </section>

        <section v-if="context === 'print'" class="fmw-print-note">
          <AlertTriangle :size="15" />
          <div>
            <strong>自由建模已进入打印链路</strong>
            <span>最终仍需切片器确认闭合性、悬垂与支撑；这里的面数不是切片结果。</span>
          </div>
        </section>

        <section class="fmw-export-actions">
          <button type="button" class="fmw-action-primary" :disabled="!stats.triangles" @click="downloadStl">
            <Download :size="14" />导出 STL
          </button>
          <button v-if="context === 'studio'" type="button" class="fmw-action-secondary" @click="sendToCnc">
            <Send :size="14" />发送到数控
          </button>
        </section>
      </div>
    </aside>

    <transition name="fmw-notice">
      <div v-if="notice" class="fmw-notice" role="status">{{ notice }}</div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';
import {
  AlertTriangle,
  ArrowUpToLine,
  Box,
  Circle,
  CircleDot,
  Combine,
  Copy,
  Cylinder,
  Download,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Focus,
  Layers3,
  Maximize2,
  Move,
  MousePointer2,
  PersonStanding,
  Plus,
  PanelsTopLeft,
  Redo2,
  Rotate3D,
  Scaling,
  Scissors,
  Send,
  Sparkles,
  Spline,
  SquareDashed,
  Square,
  Trash2,
  Undo2,
  Waves,
  X,
} from 'lucide-vue-next';
import FreeModelViewport from './FreeModelViewport.vue';
import {
  convertObjectToEditable,
  createFreeModelDocument,
  createFreeModelObject,
  createModifier,
  deleteMeshFaces,
  extrudeMeshFace,
  fillMeshEdges,
  freeModelStats,
  insetMeshFace,
  loopCutMeshEdge,
  meshEdges,
  moveMeshVertices,
  objectCanEditComponents,
  removeModifier as removeModifierFromDocument,
  smoothMeshVertices,
  updateModifier,
  weldMeshVertices,
  type FreeComponentMode,
  type FreeModelDocument,
  type FreeModelObject,
  type FreePrimitiveKind,
  type FreeSelectionState,
  type FreeTransformMode,
  type FreeVec3,
} from './freeModelDocument';
import { serializeFreeModelAsciiStl } from './freeModelExport';

const props = withDefaults(defineProps<{
  document?: FreeModelDocument;
  context?: 'studio' | 'print';
}>(), {
  document: () => createFreeModelDocument('general'),
  context: 'studio',
});

const emit = defineEmits<{
  'update:document': [document: FreeModelDocument];
  metrics: [payload: {
    vertices: number;
    faces: number;
    triangles: number;
    sizeMm: FreeVec3;
  }];
  'send-to-cnc': [document: FreeModelDocument];
  notice: [message: string];
}>();

const viewportRef = ref<InstanceType<typeof FreeModelViewport> | null>(null);
const model = ref<FreeModelDocument>(cloneDocument(props.document));
const componentMode = ref<FreeComponentMode>('object');
const transformMode = ref<FreeTransformMode>('translate');
const selection = ref<FreeSelectionState>({
  mode: 'object',
  objectId: model.value.selectedObjectId,
  indices: [],
});
const undoStack = ref<FreeModelDocument[]>([]);
const redoStack = ref<FreeModelDocument[]>([]);
const notice = ref('');
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let propApplying = false;

const axes = ['X', 'Y', 'Z'] as const;
const palette = ['#58a99b', '#e4965d', '#6e9bd1', '#d4bd65', '#b67cc8', '#d87e7e', '#e7e6df', '#4b5358'];

const componentModes: Array<{
  key: FreeComponentMode;
  label: string;
  title: string;
  icon: typeof MousePointer2;
}> = [
  { key: 'object', label: '对象', title: '对象模式 (1)', icon: MousePointer2 },
  { key: 'vertex', label: '点', title: '点模式 (2)', icon: CircleDot },
  { key: 'edge', label: '边', title: '边模式 (3)', icon: Spline },
  { key: 'face', label: '面', title: '面模式 (4)', icon: Square },
];

const transformModes: Array<{
  key: FreeTransformMode;
  title: string;
  icon: typeof MousePointer2;
}> = [
  { key: 'translate', title: '移动 (W)', icon: Move },
  { key: 'rotate', title: '旋转 (E)', icon: Rotate3D },
  { key: 'scale', title: '缩放 (R)', icon: Scaling },
];

const primitiveActions: Array<{ kind: FreePrimitiveKind; label: string; icon: typeof Box }> = [
  { kind: 'box', label: '立方体', icon: Box },
  { kind: 'cylinder', label: '圆柱', icon: Cylinder },
  { kind: 'sphere', label: '球体', icon: Circle },
  { kind: 'torus', label: '圆环', icon: CircleDot },
];

const templateOptions: Array<{
  key: FreeModelDocument['template'];
  label: string;
  detail: string;
  icon: typeof Box;
}> = [
  { key: 'empty', label: '空场景', detail: '从零开始', icon: Plus },
  { key: 'general', label: '通用模型', detail: '基础体与修改器', icon: Box },
  { key: 'character', label: '人物体块', detail: 'Q 版比例', icon: PersonStanding },
  { key: 'print', label: '打印件', detail: '毫米尺度', icon: Layers3 },
];

const boxFields = [
  { key: 'widthMm' as const, label: '宽' },
  { key: 'heightMm' as const, label: '高' },
  { key: 'depthMm' as const, label: '深' },
];

const stats = computed(() => freeModelStats(model.value));
const selectedObject = computed(() => (
  model.value.objects.find((object) => object.id === model.value.selectedObjectId) || null
));
const canEditSelected = computed(() => (
  !!selectedObject.value && !selectedObject.value.mesh
));
const canSmoothSelected = computed(() => (
  !!selectedObject.value
  && objectCanEditComponents(selectedObject.value)
  && selection.value.indices.length > 0
));

function cloneDocument(document: FreeModelDocument): FreeModelDocument {
  return JSON.parse(JSON.stringify(document)) as FreeModelDocument;
}

function documentSignature(document: FreeModelDocument): string {
  return JSON.stringify(document);
}

function touch(next: FreeModelDocument): FreeModelDocument {
  return { ...next, updatedAt: new Date().toISOString() };
}

function commit(next: FreeModelDocument, history = true): void {
  const updated = touch(next);
  if (history && documentSignature(updated) !== documentSignature(model.value)) {
    undoStack.value = [...undoStack.value.slice(-39), cloneDocument(model.value)];
    redoStack.value = [];
  }
  model.value = updated;
  if (!next.objects.some((object) => object.id === next.selectedObjectId)) {
    next.selectedObjectId = next.objects[0]?.id || '';
    model.value = { ...next, selectedObjectId: next.selectedObjectId };
  }
  emit('update:document', cloneDocument(model.value));
}

function patchObject(id: string, updater: (object: FreeModelObject) => FreeModelObject, history = true): void {
  commit({
    ...model.value,
    objects: model.value.objects.map((object) => (object.id === id ? updater(object) : object)),
  }, history);
}

function showNotice(message: string): void {
  notice.value = message;
  emit('notice', message);
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = ''; }, 2400);
}

function objectLabel(object: FreeModelObject): string {
  if (object.mesh) return '可编辑多边形';
  if (object.generator?.kind === 'box') return '立方体生成器';
  if (object.generator?.kind === 'cylinder') return '圆柱生成器';
  if (object.generator?.kind === 'sphere') return '球体生成器';
  if (object.generator?.kind === 'torus') return '圆环生成器';
  return '网格对象';
}

function componentLabel(mode: FreeComponentMode): string {
  return ({ object: '对象', vertex: '顶点', edge: '边', face: '面' } as const)[mode];
}

function modifierLabel(modifier: FreeModelObject['modifiers'][number]): string {
  if (modifier.kind === 'subdivision') return '细分曲面';
  if (modifier.kind === 'mirror') return '镜像';
  return '阵列';
}

function roundInput(value: number, digits = 2): number {
  return Number(Number(value).toFixed(digits));
}

function formatDimensions(size: [number, number, number]): string {
  return `${Math.round(size[0])} × ${Math.round(size[1])} × ${Math.round(size[2])} mm`;
}

function selectObject(id: string): void {
  if (!model.value.objects.some((object) => object.id === id)) return;
  commit({ ...model.value, selectedObjectId: id }, false);
  selection.value = { mode: componentMode.value, objectId: id, indices: [] };
}

function setComponentMode(mode: FreeComponentMode): void {
  componentMode.value = mode;
  selection.value = {
    mode,
    objectId: model.value.selectedObjectId,
    indices: [],
  };
  if (mode !== 'object') transformMode.value = 'translate';
}

function onSelectComponent(payload: { indices: number[]; additive: boolean }): void {
  selection.value = {
    mode: componentMode.value,
    objectId: model.value.selectedObjectId,
    indices: payload.indices,
  };
}

function applyTemplate(template: FreeModelDocument['template']): void {
  const next = createFreeModelDocument(template);
  if (model.value.name && model.value.name !== '未命名模型') next.name = model.value.name;
  componentMode.value = 'object';
  transformMode.value = 'translate';
  selection.value = { mode: 'object', objectId: next.selectedObjectId, indices: [] };
  commit(next);
  requestAnimationFrame(() => viewportRef.value?.fit());
  showNotice(`已切换到「${templateOptions.find((item) => item.key === template)?.label || template}」`);
}

function addPrimitive(kind: FreePrimitiveKind): void {
  const index = model.value.objects.length;
  const object = createFreeModelObject(kind, {
    positionMm: [index ? (index % 3) * 28 - 28 : 0, kind === 'torus' ? 6 : kind === 'sphere' ? 20 : 20, index ? Math.floor(index / 3) * 28 : 0],
    color: palette[index % palette.length],
  });
  componentMode.value = 'object';
  selection.value = { mode: 'object', objectId: object.id, indices: [] };
  commit({
    ...model.value,
    template: model.value.template === 'empty' ? 'general' : model.value.template,
    objects: [...model.value.objects, object],
    selectedObjectId: object.id,
  });
  showNotice(`已添加 ${object.name}`);
}

function toggleVisibility(id: string): void {
  patchObject(id, (object) => ({ ...object, visible: !object.visible }));
}

function renameSelected(event: Event): void {
  const target = event.target as HTMLInputElement | null;
  const name = target?.value.trim().slice(0, 60) || '未命名对象';
  if (!selectedObject.value) return;
  patchObject(selectedObject.value.id, (object) => ({ ...object, name }));
}

function setObjectColor(color: string): void {
  if (!selectedObject.value) return;
  patchObject(selectedObject.value.id, (object) => ({ ...object, color }));
}

function setGeneratorValue(key: string, event: Event): void {
  if (!selectedObject.value?.generator) return;
  const target = event.target as HTMLInputElement | null;
  const raw = Number(target?.value);
  if (!Number.isFinite(raw)) return;
  const limits: Record<string, [number, number]> = {
    widthMm: [0.5, 500],
    heightMm: [0.5, 500],
    depthMm: [0.5, 500],
    radiusMm: [0.5, 250],
    tubeMm: [0.25, 125],
    segments: [6, 64],
  };
  const [min, max] = limits[key] || [0.5, 500];
  const value = Math.min(max, Math.max(min, key === 'segments' ? Math.round(raw) : raw));
  patchObject(selectedObject.value.id, (object) => {
    if (!object.generator) return object;
    return {
      ...object,
      generator: { ...object.generator, [key]: value },
    };
  });
}

function setVector(field: 'positionMm' | 'rotationDeg' | 'scale', index: number, event: Event): void {
  if (!selectedObject.value) return;
  const target = event.target as HTMLInputElement | null;
  const raw = Number(target?.value);
  if (!Number.isFinite(raw)) return;
  const safe = field === 'scale' ? Math.min(100, Math.max(0.01, raw)) : Math.max(-5000, Math.min(5000, raw));
  patchObject(selectedObject.value.id, (object) => {
    const next = [...object[field]] as FreeVec3;
    next[index] = safe;
    return { ...object, [field]: next };
  });
}

function onCommitObject(payload: {
  id: string;
  positionMm: FreeVec3;
  rotationDeg: FreeVec3;
  scale: FreeVec3;
}): void {
  patchObject(payload.id, (object) => ({
    ...object,
    positionMm: payload.positionMm.map((value, index) => roundInput(value, 2)) as FreeVec3,
    rotationDeg: payload.rotationDeg.map((value, index) => roundInput(value, 2)) as FreeVec3,
    scale: payload.scale.map((value) => roundInput(Math.max(0.01, value), 3)) as FreeVec3,
  }));
}

function selectedVertexIndices(object: FreeModelObject): number[] {
  if (!object.mesh || !selection.value.indices.length) return [];
  if (componentMode.value === 'vertex') return selection.value.indices;
  if (componentMode.value === 'face') {
    return [...new Set(selection.value.indices.flatMap((faceIndex) => object.mesh!.faces[faceIndex] || []))];
  }
  if (componentMode.value === 'edge') {
    const edges = meshEdges(object.mesh);
    return [...new Set(selection.value.indices.flatMap((edgeIndex) => edges[edgeIndex] || []))];
  }
  return [];
}

function onCommitComponents(payload: { id: string; indices: number[]; deltaMm: FreeVec3 }): void {
  const object = model.value.objects.find((item) => item.id === payload.id);
  if (!object?.mesh) return;
  const vertices = selectedVertexIndices(object);
  if (!vertices.length) return;
  const nextMesh = moveMeshVertices(object.mesh, vertices, payload.deltaMm.map((value) => roundInput(value, 3)) as FreeVec3);
  patchObject(payload.id, (current) => ({ ...current, mesh: nextMesh }));
}

function convertSelected(): void {
  if (!selectedObject.value) return;
  const objectId = selectedObject.value.id;
  const next = convertObjectToEditable(model.value, objectId);
  componentMode.value = 'face';
  selection.value = { mode: 'face', objectId, indices: [] };
  commit(next);
  showNotice('已烘焙生成器与修改器，转为可编辑多边形');
}

function extrudeSelected(): void {
  const object = selectedObject.value;
  if (!object?.mesh || !selection.value.indices.length) return;
  let next = { ...object.mesh };
  for (const faceIndex of [...selection.value.indices].sort((a, b) => b - a)) {
    next = extrudeMeshFace(next, faceIndex, 12);
  }
  patchObject(object.id, (current) => ({ ...current, mesh: next }));
  selection.value = { ...selection.value, indices: [] };
  showNotice('已沿面法线挤出 12 mm');
}

function insetSelected(): void {
  const object = selectedObject.value;
  if (!object?.mesh || !selection.value.indices.length) return;
  let next = { ...object.mesh };
  for (const faceIndex of [...selection.value.indices].sort((a, b) => b - a)) {
    next = insetMeshFace(next, faceIndex, 4);
  }
  patchObject(object.id, (current) => ({ ...current, mesh: next }));
  selection.value = { ...selection.value, indices: [] };
  showNotice('已创建 4 mm 内插环');
}

function smoothSelected(): void {
  const object = selectedObject.value;
  if (!object?.mesh) return;
  const vertices = selectedVertexIndices(object);
  if (!vertices.length) return;
  patchObject(object.id, (current) => ({
    ...current,
    mesh: smoothMeshVertices(current.mesh!, vertices, 0.35),
  }));
  showNotice(`已平滑 ${vertices.length} 个顶点`);
}

function loopCutSelected(): void {
  const object = selectedObject.value;
  if (!object?.mesh || componentMode.value !== 'edge' || !selection.value.indices.length) return;
  const next = loopCutMeshEdge(object.mesh, selection.value.indices[0]);
  patchObject(object.id, (current) => ({ ...current, mesh: next }));
  selection.value = { ...selection.value, indices: [] };
  showNotice('已沿所选边添加循环切线');
}

function weldSelected(): void {
  const object = selectedObject.value;
  if (!object?.mesh || componentMode.value !== 'vertex' || selection.value.indices.length < 2) return;
  const next = weldMeshVertices(object.mesh, selection.value.indices);
  patchObject(object.id, (current) => ({ ...current, mesh: next }));
  selection.value = { ...selection.value, indices: [] };
  showNotice('已把所选顶点焊接到平均位置');
}

function fillSelected(): void {
  const object = selectedObject.value;
  if (!object?.mesh || componentMode.value !== 'edge' || selection.value.indices.length < 3) return;
  const next = fillMeshEdges(object.mesh, selection.value.indices);
  if (next.faces.length === object.mesh.faces.length) {
    showNotice('所选边必须组成单一闭合边界环');
    return;
  }
  patchObject(object.id, (current) => ({ ...current, mesh: next }));
  selection.value = { ...selection.value, indices: [] };
  showNotice('已用闭合边环创建封口面');
}

function deleteSelection(): void {
  const object = selectedObject.value;
  if (!object) return;
  if (componentMode.value === 'object' && !selection.value.indices.length) {
    deleteSelectedObject();
    return;
  }
  if (componentMode.value !== 'face' || !object.mesh) {
    showNotice('点与边模式暂不删除孤立拓扑，请切到面模式选择要移除的面');
    return;
  }
  patchObject(object.id, (current) => ({
    ...current,
    mesh: deleteMeshFaces(current.mesh!, selection.value.indices),
  }));
  selection.value = { ...selection.value, indices: [] };
  showNotice('已删除所选面');
}

function deleteSelectedObject(): void {
  const object = selectedObject.value;
  if (!object) return;
  const objects = model.value.objects.filter((item) => item.id !== object.id);
  const selectedObjectId = objects[0]?.id || '';
  componentMode.value = 'object';
  selection.value = { mode: 'object', objectId: selectedObjectId, indices: [] };
  commit({ ...model.value, objects, selectedObjectId });
  showNotice(`已删除 ${object.name}`);
}

function addModifier(kind: FreeModelObject['modifiers'][number]['kind']): void {
  if (!selectedObject.value) return;
  patchObject(selectedObject.value.id, (object) => ({
    ...object,
    modifiers: [...object.modifiers, createModifier(kind)],
  }));
  showNotice(`已添加${modifierLabel(createModifier(kind))}`);
}

function toggleModifier(modifierId: string): void {
  if (!selectedObject.value) return;
  const modifier = selectedObject.value.modifiers.find((item) => item.id === modifierId);
  if (!modifier) return;
  commit(updateModifier(model.value, selectedObject.value.id, modifierId, { enabled: !modifier.enabled }));
}

function removeModifier(modifierId: string): void {
  if (!selectedObject.value) return;
  commit(removeModifierFromDocument(model.value, selectedObject.value.id, modifierId));
}

function setModifierLevel(modifierId: string, event: Event): void {
  if (!selectedObject.value) return;
  const levels = Number((event.target as HTMLSelectElement | null)?.value) >= 2 ? 2 : 1;
  commit(updateModifier(model.value, selectedObject.value.id, modifierId, { levels } as Partial<FreeModelObject['modifiers'][number]>));
}

function setModifierAxis(modifierId: string, event: Event): void {
  if (!selectedObject.value) return;
  const axis = (event.target as HTMLSelectElement | null)?.value;
  if (axis !== 'X' && axis !== 'Y' && axis !== 'Z') return;
  commit(updateModifier(model.value, selectedObject.value.id, modifierId, { axis } as Partial<FreeModelObject['modifiers'][number]>));
}

function setModifierNumber(modifierId: string, key: 'offsetMm' | 'count' | 'spacingMm', event: Event): void {
  if (!selectedObject.value) return;
  const raw = Number((event.target as HTMLInputElement | null)?.value);
  if (!Number.isFinite(raw)) return;
  const value = key === 'count' ? Math.round(Math.max(2, Math.min(8, raw)))
    : key === 'spacingMm' ? Math.max(0.1, Math.min(500, raw))
      : Math.max(-5000, Math.min(5000, raw));
  commit(updateModifier(model.value, selectedObject.value.id, modifierId, { [key]: value } as Partial<FreeModelObject['modifiers'][number]>));
}

function undo(): void {
  const previous = undoStack.value.at(-1);
  if (!previous) return;
  redoStack.value = [...redoStack.value, cloneDocument(model.value)];
  undoStack.value = undoStack.value.slice(0, -1);
  model.value = cloneDocument(previous);
  selection.value = { mode: componentMode.value, objectId: model.value.selectedObjectId, indices: [] };
  emit('update:document', cloneDocument(model.value));
}

function redo(): void {
  const next = redoStack.value.at(-1);
  if (!next) return;
  undoStack.value = [...undoStack.value, cloneDocument(model.value)];
  redoStack.value = redoStack.value.slice(0, -1);
  model.value = cloneDocument(next);
  selection.value = { mode: componentMode.value, objectId: model.value.selectedObjectId, indices: [] };
  emit('update:document', cloneDocument(model.value));
}

function fit(): void {
  viewportRef.value?.fit();
}

function downloadStl(): void {
  try {
    const text = serializeFreeModelAsciiStl(model.value, model.value.name);
    const blob = new Blob([text], { type: 'model/stl' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${(model.value.name || 'free-model').replace(/[\\/:*?"<>|]+/g, '-')}.stl`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
    showNotice('已导出当前自由建模场景的 STL');
  } catch (error) {
    showNotice(`STL 导出失败：${(error as Error).message}`);
  }
}

function exportStl(binary = false): Promise<Uint8Array> {
  void binary;
  const text = serializeFreeModelAsciiStl(model.value, model.value.name);
  return Promise.resolve(new TextEncoder().encode(text));
}

function sendToCnc(): void {
  emit('send-to-cnc', cloneDocument(model.value));
  showNotice('已发送到数控工作室，打印前检查会直接使用这份自由建模网格');
}

function resetDocument(): void {
  applyTemplate(model.value.template || 'general');
}

function replaceDocument(next: FreeModelDocument): void {
  componentMode.value = 'object';
  selection.value = { mode: 'object', objectId: next.selectedObjectId, indices: [] };
  undoStack.value = [];
  redoStack.value = [];
  model.value = cloneDocument(next);
  emit('update:document', cloneDocument(model.value));
  requestAnimationFrame(() => viewportRef.value?.fit());
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return !!element && ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName);
}

function onKeydown(event: KeyboardEvent): void {
  const modifier = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (modifier && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if (modifier && key === 'y') {
    event.preventDefault();
    redo();
    return;
  }
  if (isTypingTarget(event.target)) return;
  if (key === '1') setComponentMode('object');
  else if (key === '2') setComponentMode('vertex');
  else if (key === '3') setComponentMode('edge');
  else if (key === '4') setComponentMode('face');
  else if (key === 'w' && componentMode.value === 'object') transformMode.value = 'translate';
  else if (key === 'e' && componentMode.value === 'object') transformMode.value = 'rotate';
  else if (key === 'r' && componentMode.value === 'object') transformMode.value = 'scale';
  else if (key === 'f') fit();
  else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    deleteSelection();
  }
}

watch(
  () => props.document,
  (next) => {
    if (propApplying || documentSignature(next) === documentSignature(model.value)) return;
    model.value = cloneDocument(next);
    selection.value = {
      mode: componentMode.value,
      objectId: model.value.selectedObjectId,
      indices: [],
    };
  },
  { deep: true },
);

watch(
  () => [stats.value.vertices, stats.value.faces, stats.value.triangles, stats.value.sizeMm],
  () => {
    emit('metrics', {
      vertices: stats.value.vertices,
      faces: stats.value.faces,
      triangles: stats.value.triangles,
      sizeMm: stats.value.sizeMm,
    });
  },
  { immediate: true, deep: true },
);

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  if (noticeTimer) clearTimeout(noticeTimer);
});

defineExpose({
  exportStl,
  resetDocument,
  replaceDocument,
  fit,
});
</script>

<style scoped>
.fmw {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: 250px minmax(0, 1fr) 306px;
  overflow: hidden;
  color: #dce6e4;
  background: #1d262a;
}

.fmw button,
.fmw input,
.fmw select { font: inherit; }

.fmw-side {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #242e32;
}

.fmw-side--left { border-right: 1px solid rgba(166, 192, 192, 0.13); }
.fmw-side--right { border-left: 1px solid rgba(166, 192, 192, 0.13); }

.fmw-side-head {
  min-height: 48px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 11px 8px 13px;
  border-bottom: 1px solid rgba(166, 192, 192, 0.12);
}

.fmw-side-head strong,
.fmw-side-head span { display: block; }
.fmw-side-head strong { color: #eef4f2; font-size: 12px; }
.fmw-side-head span { margin-top: 2px; color: #84999a; font-size: 8px; }

.fmw-side-head button,
.fmw-object-row > button:last-child,
.fmw-modifier-row > button:last-child {
  width: 27px;
  height: 27px;
  display: grid;
  place-items: center;
  flex: none;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 4px;
  color: #91a6a6;
  background: transparent;
  cursor: pointer;
}

.fmw-side-head button:hover,
.fmw-object-row > button:last-child:hover,
.fmw-modifier-row > button:last-child:hover {
  color: #eef4f2;
  border-color: rgba(164, 194, 193, 0.22);
  background: rgba(255, 255, 255, 0.04);
}

.fmw-left-scroll,
.fmw-right-scroll {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(157, 181, 181, 0.25) transparent;
}

.fmw-section {
  padding: 12px;
  border-bottom: 1px solid rgba(166, 192, 192, 0.1);
}

.fmw-section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.fmw-section-title span { color: #cbd9d7; font-size: 10px; font-weight: 700; }
.fmw-section-title small { color: #73898a; font-size: 8px; }

.fmw-template-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}

.fmw-template-grid button {
  min-width: 0;
  min-height: 52px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px;
  border: 1px solid rgba(160, 186, 186, 0.14);
  border-radius: 5px;
  color: #8fa4a4;
  background: #1f292d;
  text-align: left;
  cursor: pointer;
}

.fmw-template-grid button > span { min-width: 0; }
.fmw-template-grid strong,
.fmw-template-grid small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fmw-template-grid strong { color: #dae6e4; font-size: 9px; }
.fmw-template-grid small { margin-top: 2px; color: #788d8e; font-size: 7px; }
.fmw-template-grid button.active {
  border-color: rgba(84, 183, 162, 0.7);
  color: #75cbb8;
  background: rgba(61, 139, 124, 0.13);
}

.fmw-primitives {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
}

.fmw-primitives button {
  min-width: 0;
  min-height: 52px;
  display: grid;
  place-items: center;
  align-content: center;
  gap: 4px;
  padding: 5px 2px;
  border: 1px solid rgba(160, 186, 186, 0.14);
  border-radius: 5px;
  color: #9db1b1;
  background: #1f292d;
  cursor: pointer;
}

.fmw-primitives button span { font-size: 7px; }
.fmw-primitives button:hover { color: #7bd1bd; border-color: rgba(94, 190, 169, 0.48); }

.fmw-object-list { display: grid; gap: 4px; }

.fmw-object-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 27px;
  align-items: center;
  border: 1px solid transparent;
  border-radius: 5px;
  background: #1f292d;
}

.fmw-object-row.selected {
  border-color: rgba(90, 189, 168, 0.56);
  background: rgba(56, 125, 113, 0.16);
  box-shadow: inset 3px 0 0 #57b7a4;
}

.fmw-object-main {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 5px 7px 8px;
  border: 0;
  color: inherit;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.fmw-object-dot {
  width: 18px;
  height: 18px;
  flex: none;
  border: 2px solid rgba(255, 255, 255, 0.12);
  border-radius: 4px;
}

.fmw-object-main > span:last-child { min-width: 0; }
.fmw-object-main strong,
.fmw-object-main small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fmw-object-main strong { color: #dce8e6; font-size: 9px; }
.fmw-object-main small { margin-top: 2px; color: #788d8f; font-size: 7px; }

.fmw-empty,
.fmw-inspector-empty {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 24px 10px;
  color: #738889;
  text-align: center;
}

.fmw-empty strong,
.fmw-inspector-empty strong { color: #b8c8c7; font-size: 10px; }
.fmw-empty span,
.fmw-inspector-empty span { font-size: 8px; line-height: 1.5; }

.fmw-main {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
}

.fmw-toolbar {
  min-height: 46px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  overflow-x: auto;
  border-bottom: 1px solid rgba(169, 195, 195, 0.12);
  background: #263136;
  scrollbar-width: none;
}

.fmw-toolbar::-webkit-scrollbar { display: none; }

.fmw-toolbar-group { display: inline-flex; align-items: center; gap: 2px; flex: none; }
.fmw-toolbar-spacer { min-width: 4px; flex: 1; }

.fmw-toolbar button {
  min-width: 29px;
  height: 31px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 4px;
  color: #9eb1b1;
  background: transparent;
  font-size: 8px;
  white-space: nowrap;
  cursor: pointer;
}

.fmw-toolbar button:hover:not(:disabled) {
  color: #eaf2f0;
  border-color: rgba(162, 190, 190, 0.2);
  background: rgba(255, 255, 255, 0.04);
}

.fmw-toolbar button.active {
  color: #78cebb;
  border-color: rgba(87, 183, 164, 0.38);
  background: rgba(65, 145, 130, 0.14);
}

.fmw-toolbar button:disabled { opacity: 0.3; cursor: not-allowed; }
.fmw-toolbar button.is-danger:hover:not(:disabled) { color: #f09586; }
.fmw-toolbar-divider { width: 1px; height: 21px; flex: none; background: rgba(163, 186, 186, 0.14); }

.fmw-stage {
  position: relative;
  min-height: 0;
  overflow: hidden;
}

.fmw-stage > :first-child { position: absolute; inset: 0; }

.fmw-stage-top {
  position: absolute;
  top: 10px;
  left: 10px;
  display: flex;
  gap: 6px;
  pointer-events: none;
}

.fmw-stage-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border: 1px solid rgba(181, 204, 204, 0.16);
  border-radius: 4px;
  color: #dbe7e5;
  background: rgba(19, 27, 30, 0.66);
  font-size: 8px;
  backdrop-filter: blur(8px);
}

.fmw-stage-chip i { width: 6px; height: 6px; border-radius: 50%; background: #67bea9; }
.fmw-stage-chip.is-accent { color: #ffc46b; border-color: rgba(255, 185, 83, 0.28); }

.fmw-stage-stats {
  position: absolute;
  right: 10px;
  bottom: 10px;
  display: flex;
  gap: 10px;
  padding: 5px 8px;
  border: 1px solid rgba(181, 204, 204, 0.14);
  border-radius: 4px;
  color: #829899;
  background: rgba(19, 27, 30, 0.66);
  font: 8px/1.2 var(--font-mono);
  pointer-events: none;
}

.fmw-stage-stats b { color: #dbe7e5; font-weight: 600; }

.fmw-inspector-empty { min-height: 240px; align-content: center; }

.fmw-field {
  display: grid;
  gap: 4px;
  margin-top: 8px;
}

.fmw-field:first-child { margin-top: 0; }
.fmw-field > span,
.fmw-vector-grid span,
.fmw-transform-label { color: #819798; font-size: 8px; }

.fmw-field input,
.fmw-field select,
.fmw-vector-grid input,
.fmw-modifier-row select,
.fmw-modifier-row input {
  min-width: 0;
  width: 100%;
  height: 30px;
  padding: 0 7px;
  border: 1px solid rgba(158, 185, 185, 0.16);
  border-radius: 4px;
  outline: none;
  color: #e1ebe9;
  background: #1e282c;
  font-size: 9px;
}

.fmw-field input:focus,
.fmw-field select:focus,
.fmw-vector-grid input:focus,
.fmw-modifier-row select:focus,
.fmw-modifier-row input:focus {
  border-color: #57ae9c;
  box-shadow: 0 0 0 2px rgba(69, 161, 143, 0.14);
}

.fmw-color-row {
  display: flex;
  gap: 6px;
  margin-top: 10px;
}

.fmw-swatch {
  width: 22px;
  height: 22px;
  flex: 1;
  max-width: 27px;
  padding: 0;
  border: 2px solid #263136;
  border-radius: 50%;
  background: var(--swatch);
  box-shadow: 0 0 0 1px rgba(166, 190, 190, 0.18);
  cursor: pointer;
}

.fmw-swatch.active { box-shadow: 0 0 0 2px #6cc5b1; }

.fmw-transform-label { margin: 9px 0 4px; }

.fmw-vector-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}

.fmw-vector-grid label { min-width: 0; display: grid; gap: 3px; }

.fmw-modifier-add {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
}

.fmw-modifier-add button {
  min-height: 38px;
  display: grid;
  place-items: center;
  align-content: center;
  gap: 3px;
  padding: 4px 2px;
  border: 1px solid rgba(159, 186, 186, 0.15);
  border-radius: 4px;
  color: #93a8a8;
  background: #1f292d;
  font-size: 7px;
  cursor: pointer;
}

.fmw-modifier-add button:hover { color: #76cbb8; border-color: rgba(86, 183, 163, 0.42); }

.fmw-modifier-empty {
  margin-top: 8px;
  color: #6f8586;
  font-size: 8px;
  line-height: 1.5;
}

.fmw-modifier-row {
  display: grid;
  grid-template-columns: 25px minmax(0, 1fr) 24px;
  align-items: start;
  gap: 5px;
  margin-top: 6px;
  padding: 7px;
  border: 1px solid rgba(159, 186, 186, 0.13);
  border-radius: 5px;
  background: #1f292d;
}

.fmw-modifier-row strong { display: block; margin-bottom: 4px; color: #d4e0de; font-size: 8px; }

.fmw-modifier-toggle {
  width: 22px;
  height: 14px;
  padding: 2px;
  border: 0;
  border-radius: 99px;
  background: #435154;
  cursor: pointer;
}

.fmw-modifier-toggle i {
  width: 10px;
  height: 10px;
  display: block;
  border-radius: 50%;
  background: #b6c4c3;
  transition: transform 140ms ease;
}

.fmw-modifier-toggle.active { background: #4ba891; }
.fmw-modifier-toggle.active i { transform: translateX(8px); background: #eff7f5; }

.fmw-modifier-inline {
  display: grid;
  grid-template-columns: 44px 1fr 1fr;
  gap: 3px;
}

.fmw-modifier-inline select:only-child { grid-column: 1 / -1; }
.fmw-modifier-row input,
.fmw-modifier-row select { height: 25px; padding: 0 4px; font-size: 8px; }

.fmw-print-note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 10px;
  padding: 9px;
  border: 1px solid rgba(224, 161, 76, 0.28);
  border-radius: 5px;
  color: #e1a85c;
  background: rgba(178, 112, 37, 0.1);
}

.fmw-print-note strong,
.fmw-print-note span { display: block; }
.fmw-print-note strong { font-size: 9px; }
.fmw-print-note span { margin-top: 3px; color: #aab7b5; font-size: 8px; line-height: 1.45; }

.fmw-export-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  padding: 10px 12px 16px;
}

.fmw-action-primary,
.fmw-action-secondary {
  min-height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: 4px;
  font-size: 9px;
  cursor: pointer;
}

.fmw-action-primary {
  border: 1px solid #4f9f8d;
  color: #eff8f6;
  background: #367e6e;
}

.fmw-action-primary:disabled { opacity: 0.35; cursor: not-allowed; }
.fmw-action-secondary { border: 1px solid rgba(160, 188, 188, 0.2); color: #b8c8c7; background: #1f292d; }
.fmw-export-actions:has(.fmw-action-primary:only-child) { grid-template-columns: 1fr; }

.fmw-notice {
  position: absolute;
  z-index: 20;
  left: 50%;
  bottom: 15px;
  max-width: min(480px, calc(100% - 28px));
  padding: 8px 12px;
  border: 1px solid rgba(99, 194, 173, 0.36);
  border-radius: 5px;
  color: #eef5f3;
  background: rgba(28, 42, 44, 0.94);
  box-shadow: 0 10px 28px rgba(6, 11, 12, 0.35);
  font-size: 9px;
  transform: translateX(-50%);
  backdrop-filter: blur(10px);
}

.fmw-notice-enter-active,
.fmw-notice-leave-active { transition: opacity 150ms ease, transform 150ms ease; }
.fmw-notice-enter-from,
.fmw-notice-leave-to { opacity: 0; transform: translate(-50%, 7px); }

@media (max-width: 1220px) {
  .fmw { grid-template-columns: 220px minmax(0, 1fr) 278px; }
  .fmw-toolbar-actions button span { display: none; }
}

@media (max-width: 900px) {
  .fmw { grid-template-columns: minmax(0, 1fr); }
  .fmw-side { display: none; }
  .fmw-toolbar-actions { display: none; }
  .fmw-stage-stats { display: none; }
}
</style>
