<template>
  <div class="msw-page">
    <header class="msw-appbar">
      <div class="msw-project">
        <span class="msw-mark"><Boxes :size="18" /></span>
        <div>
          <span>建模工作室 / MODELING STUDIO · PRO</span>
          <input v-model="projectName" aria-label="模型名称" maxlength="60" @change="onRename" />
        </div>
        <span class="msw-revision">rev {{ revision }}</span>
      </div>

      <nav class="msw-workflow" role="group" aria-label="建模领域">
        <button type="button" :class="{ active: activeDomain === 'free' }" @click="setDomain('free')">
          <PencilRuler :size="14" />自由建模
        </button>
        <button type="button" :class="{ active: activeDomain === 'cad' }" @click="setDomain('cad')">
          <DraftingCompass :size="14" />工程零件
        </button>
        <button type="button" :class="{ active: activeDomain === 'sketch' }" @click="setDomain('sketch')">
          <Ruler :size="14" />草图约束
        </button>
        <button type="button" :class="{ active: activeDomain === 'assembly' }" @click="setDomain('assembly')">
          <Boxes :size="14" />装配
        </button>
        <button type="button" :class="{ active: activeDomain === 'drawing' }" @click="setDomain('drawing')">
          <Sheet :size="14" />工程图
        </button>
      </nav>

      <div class="msw-actions">
        <span class="msw-saved"><i />{{ savedState }}</span>
        <select
          v-if="activeDomain !== 'free'"
          class="msw-config-select"
          :value="project.activeConfigurationId"
          aria-label="当前配置"
          @change="setActiveConfiguration"
        >
          <option v-for="configuration in project.configurations" :key="configuration.id" :value="configuration.id">
            {{ configuration.name }}
          </option>
        </select>
        <button v-if="activeDomain !== 'free'" type="button" class="msw-secondary" title="新建配置" aria-label="新建配置" @click="newConfiguration">
          <Plus :size="14" />配置
        </button>
        <button type="button" title="导入工程 STEP、GLB / STL / OBJ 或建模项目 JSON" aria-label="导入模型或项目" @click="fileInput?.click()">
          <Upload :size="15" />
        </button>
        <button type="button" title="恢复当前模板" aria-label="恢复当前模板" @click="reset">
          <RotateCcw :size="15" />
        </button>
        <button type="button" class="msw-secondary" @click="exportJson">
          <FileJson :size="14" />项目
        </button>
        <button type="button" class="msw-secondary" title="保存服务端版本" aria-label="保存服务端版本" :disabled="serverSaving" @click="saveServerRevision">
          <CloudUpload :size="14" />版本
        </button>
        <button v-if="activeDomain === 'cad'" type="button" class="msw-secondary" :disabled="!cadReady" @click="exportStep">
          <FileOutput :size="14" />STEP
        </button>
        <button v-if="activeDomain === 'cad'" type="button" class="msw-secondary" :disabled="!cadReady" @click="exportStl">
          <Download :size="14" />STL
        </button>
        <button
          type="button"
          class="msw-primary"
          :disabled="!activeReady || (activeDomain !== 'free' && activeDomain !== 'cad')"
          @click="sendToCnc"
        >
          <Send :size="14" />送入数控
        </button>
      </div>
      <input
        ref="fileInput"
        type="file"
        accept=".json,.step,.stp,.glb,.stl,.obj,model/gltf-binary,model/stl,application/json"
        hidden
        @change="importFile"
      />
    </header>

    <main class="msw-workspace">
      <FreeModelWorkbench
        v-if="activeDomain === 'free'"
        ref="workbenchRef"
        context="studio"
        :document="model"
        @update:document="updateModel"
        @metrics="metrics = $event"
        @send-to-cnc="handoffToCnc"
        @notice="showNotice"
      />
      <CadManualWorkbench
        v-if="activeDomain === 'cad'"
        ref="cadRef"
        :document="effectiveCadDocument"
        :printer="cadPrinter"
        @update:document="updateCadDocument"
        @metrics="handleCadMetrics"
        @notice="showNotice"
        @save="persist"
        @export-stl="exportStl"
      />
      <CadSketchWorkbench
        v-if="activeDomain === 'sketch' && selectedSketchEntry"
        :entry="selectedSketchEntry"
        @update:entry="updateSketchEntry"
      />
      <CadAssemblyWorkbench
        v-if="activeDomain === 'assembly'"
        :assembly="selectedAssemblyEntry.assembly"
        :parts="project.parts"
        :documents="effectiveDocuments"
        @update:assembly="updateSelectedAssembly"
      />
      <CadDrawingWorkbench
        v-if="activeDomain === 'drawing'"
        :entry="selectedDrawingEntry"
        :parts="project.parts"
        :documents="effectiveDocuments"
        @update:drawing="updateSelectedDrawing"
      />
    </main>

    <transition name="msw-notice">
      <div v-if="notice" class="msw-notice" role="status">{{ notice }}</div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  Boxes,
  CloudUpload,
  Download,
  DraftingCompass,
  FileJson,
  FileOutput,
  PencilRuler,
  Plus,
  RotateCcw,
  Ruler,
  Send,
  Sheet,
  Upload,
} from 'lucide-vue-next';
import { saveModelingProjectRevision } from '../api/modeling-projects';
import CadAssemblyWorkbench from '../components/cnc-studio/cad/CadAssemblyWorkbench.vue';
import CadDrawingWorkbench from '../components/cnc-studio/cad/CadDrawingWorkbench.vue';
import CadManualWorkbench from '../components/cnc-studio/cad/CadManualWorkbench.vue';
import CadSketchWorkbench from '../components/cnc-studio/cad/CadSketchWorkbench.vue';
import {
  createCadAssembly,
  type CadAssemblyDocument,
} from '../components/cnc-studio/cad/cadAssembly';
import { createDefaultCadDrawingSheet } from '../components/cnc-studio/cad/cadDrawing';
import {
  createEmptyCadDocument,
  createImportFeature,
  type CadDocument,
} from '../components/cnc-studio/cad/cadDocument';
import type { CadMeshPayload } from '../components/cnc-studio/cad/cadEvaluator';
import {
  activeConfiguration as currentConfiguration,
  addProjectConfiguration,
  applyConfigurationToCadDocument,
  createDefaultModelingProject,
  diffCadFeatureNumericOverrides,
  effectiveProjectPartDocument,
  normalizeModelingProject,
  selectedProjectPart,
  type CadProjectAssembly,
  type CadProjectDrawing,
  type CadProjectSketch,
  type ModelingProject,
} from '../components/cnc-studio/cad/cadProject';
import { createRectangleCadSketch } from '../components/cnc-studio/cad/cadSketch';
import {
  CNC_DEFAULT_PRINTER_KEY,
  printerPreset,
} from '../components/cnc-studio/cncStudioModel';
import FreeModelWorkbench from '../components/free-modeling/FreeModelWorkbench.vue';
import type { FreeModelDocument } from '../components/free-modeling/freeModelDocument';
import {
  createImportedFreeObject,
  importFreeModelFile,
} from '../components/free-modeling/freeModelImport';

const STORAGE_KEY = 'yz.modeling-studio.workspace.v1';
const HANDOFF_KEY = 'yz.cnc-studio.free-handoff.v1';
const router = useRouter();
const cadPrinter = printerPreset(CNC_DEFAULT_PRINTER_KEY);
type ModelingDomain = 'free' | 'cad' | 'sketch' | 'assembly' | 'drawing';
const DOMAINS: ModelingDomain[] = ['free', 'cad', 'sketch', 'assembly', 'drawing'];
interface StoredModelingWorkspace {
  format: 'yanzhi.modeling-studio.workspace';
  version: 2;
  project: ModelingProject;
  activeDomain: ModelingDomain;
  revision: number;
  serverRevision: number;
}
interface CadWorkbenchHandle {
  exportStl: (binary?: boolean) => Promise<Uint8Array>;
  exportStepBytes: () => Promise<Uint8Array>;
  resetDocument: () => void;
  replaceDocument: (document: CadDocument) => void;
  rebuild: () => Promise<void>;
}
const project = ref<ModelingProject>(createDefaultModelingProject('Q 版人物体块'));
const projectName = ref('Q 版人物体块');
const activeDomain = ref<ModelingDomain>('free');
const model = computed<FreeModelDocument>({
  get: () => project.value.freeModel,
  set: (next) => {
    project.value = {
      ...project.value,
      freeModel: next,
      updatedAt: new Date().toISOString(),
    };
  },
});
const cadMetrics = ref<CadMeshPayload | null>(null);
const workbenchRef = ref<InstanceType<typeof FreeModelWorkbench> | null>(null);
const cadRef = ref<CadWorkbenchHandle | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const revision = ref(1);
const serverRevision = ref(0);
const serverSaving = ref(false);
const savedState = ref('本地已保存');
const notice = ref('');
const metrics = ref({ vertices: 0, faces: 0, triangles: 0, sizeMm: [0, 0, 0] as [number, number, number] });
const hydrating = ref(true);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const effectiveConfiguration = computed(() => currentConfiguration(project.value));
const effectiveCadDocument = computed(() => (
  effectiveProjectPartDocument(project.value, project.value.selectedPartId)
));
const effectiveDocuments = shallowRef<Record<string, CadDocument>>({});
function refreshEffectiveDocuments(): void {
  effectiveDocuments.value = Object.fromEntries(
    project.value.parts.map((part) => [
      part.id,
      applyConfigurationToCadDocument(part.cad, effectiveConfiguration.value),
    ]),
  );
}
const selectedSketchEntry = computed<CadProjectSketch | null>(() => (
  project.value.sketches.find((item) => item.id === project.value.selectedSketchId)
  || project.value.sketches[0]
  || null
));
const selectedAssemblyEntry = computed<CadProjectAssembly>(() => (
  project.value.assemblies.find((item) => item.id === project.value.selectedAssemblyId)
  || project.value.assemblies[0]!
));
const selectedDrawingEntry = computed<CadProjectDrawing>(() => (
  project.value.drawings.find((item) => item.id === project.value.selectedDrawingId)
  || project.value.drawings[0]!
));
const cadReady = computed(() => Boolean(cadMetrics.value?.vertices.length));
const activeReady = computed(() => {
  if (activeDomain.value === 'free') return metrics.value.triangles > 0;
  if (activeDomain.value === 'cad') return cadReady.value;
  if (activeDomain.value === 'sketch') return Boolean(selectedSketchEntry.value);
  if (activeDomain.value === 'assembly') return selectedAssemblyEntry.value.assembly.components.length > 0;
  return selectedDrawingEntry.value.sheet.views.length > 0;
});

function showNotice(message: string): void {
  notice.value = message;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = ''; }, 2600);
}

function persist(): void {
  try {
    const workspace: StoredModelingWorkspace = {
      format: 'yanzhi.modeling-studio.workspace',
      version: 2,
      project: projectSnapshot(),
      activeDomain: activeDomain.value,
      revision: revision.value,
      serverRevision: serverRevision.value,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(workspace));
    savedState.value = '本地已保存';
  } catch {
    savedState.value = '保存失败';
  }
}

function projectSnapshot(): ModelingProject {
  return JSON.parse(JSON.stringify(project.value)) as ModelingProject;
}

function schedulePersist(): void {
  if (hydrating.value) return;
  revision.value += 1;
  savedState.value = '保存中…';
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 250);
}

function updateModel(next: FreeModelDocument): void {
  model.value = next;
}

function updatePartDocument(partId: string, next: CadDocument): void {
  project.value = {
    ...project.value,
    parts: project.value.parts.map((part) => (
      part.id === partId ? { ...part, cad: next } : part
    )),
    updatedAt: new Date().toISOString(),
  };
  cadMetrics.value = null;
}

function updateCadDocument(next: CadDocument): void {
  const part = selectedProjectPart(project.value);
  const configuration = effectiveConfiguration.value;
  const before = effectiveCadDocument.value;
  const sameStructure = before.features.length === next.features.length
    && before.features.every((feature, index) => (
      feature.id === next.features[index]?.id
      && feature.kind === next.features[index]?.kind
    ));
  if (configuration.id !== 'default' && sameStructure) {
    const changes = diffCadFeatureNumericOverrides(before, next);
    if (changes.length) {
      const overrideMap = new Map(configuration.overrides.map((item) => [
        `${item.featureId}:${item.path}`,
        item,
      ]));
      for (const change of changes) {
        overrideMap.set(`${change.featureId}:${change.path}`, change);
      }
      project.value = {
        ...project.value,
        configurations: project.value.configurations.map((item) => (
          item.id === configuration.id
            ? { ...item, overrides: [...overrideMap.values()] }
            : item
        )),
        updatedAt: new Date().toISOString(),
      };
      cadMetrics.value = null;
      return;
    }
  }
  updatePartDocument(part.id, next);
}

function handleCadMetrics(payload: CadMeshPayload | null): void {
  cadMetrics.value = payload;
}

function onRename(): void {
  projectName.value = projectName.value.trim().slice(0, 60) || '未命名模型';
  project.value = {
    ...project.value,
    name: projectName.value,
    freeModel: {
      ...project.value.freeModel,
      name: projectName.value,
      updatedAt: new Date().toISOString(),
    },
    updatedAt: new Date().toISOString(),
  };
}

function reset(): void {
  if (activeDomain.value === 'cad') {
    cadRef.value?.resetDocument();
    showNotice('已恢复工程零件默认特征');
  } else if (activeDomain.value === 'free') {
    workbenchRef.value?.resetDocument();
    showNotice('已恢复当前模板');
  } else if (activeDomain.value === 'sketch' && selectedSketchEntry.value) {
    updateSketchEntry({
      ...selectedSketchEntry.value,
      sketch: createRectangleCadSketch(),
    });
    showNotice('已恢复矩形草图');
  } else if (activeDomain.value === 'assembly') {
    const part = selectedProjectPart(project.value);
    updateSelectedAssembly(createCadAssembly({
      name: selectedAssemblyEntry.value.name,
      components: [{
        id: `component_${Date.now().toString(36)}`,
        name: part.name,
        partId: part.id,
        fixed: true,
        transform: { translateMm: [0, 0, 0], rotateDeg: [0, 0, 0] },
      }],
    }));
    showNotice('已恢复单零件装配');
  } else if (activeDomain.value === 'drawing') {
    updateSelectedDrawing({
      ...selectedDrawingEntry.value,
      sheet: createDefaultCadDrawingSheet(
        selectedProjectPart(project.value).id,
        selectedDrawingEntry.value.name,
      ),
    });
    showNotice('已恢复 A4 四视图');
  }
}

function setDomain(domain: ModelingDomain): void {
  if (activeDomain.value === domain) return;
  activeDomain.value = domain;
  const labels: Record<ModelingDomain, string> = {
    free: '自由建模：点线面、细分与修改器',
    cad: '工程零件：OCCT B-Rep 特征建模与 STEP',
    sketch: '草图约束：自由度、冲突与尺寸驱动',
    assembly: '装配：零件实例、配合与 BOM',
    drawing: '工程图：模型派生视图、尺寸与 SVG',
  };
  showNotice(`已切换到${labels[domain]}`);
}

function setActiveConfiguration(event: Event): void {
  const id = (event.target as HTMLSelectElement).value;
  project.value = {
    ...project.value,
    activeConfigurationId: id,
    updatedAt: new Date().toISOString(),
  };
  cadMetrics.value = null;
  showNotice(`已切换到配置：${project.value.configurations.find((item) => item.id === id)?.name || id}`);
}

function newConfiguration(): void {
  const created = addProjectConfiguration(
    project.value,
    `配置 ${project.value.configurations.length + 1}`,
  );
  project.value = created.project;
  showNotice(`已新建 ${created.configuration.name}`);
}

function updateSketchEntry(entry: CadProjectSketch): void {
  project.value = {
    ...project.value,
    sketches: project.value.sketches.map((item) => (item.id === entry.id ? entry : item)),
    updatedAt: new Date().toISOString(),
  };
}

function updateSelectedAssembly(assembly: CadAssemblyDocument): void {
  const id = selectedAssemblyEntry.value.id;
  project.value = {
    ...project.value,
    assemblies: project.value.assemblies.map((item) => (
      item.id === id ? { ...item, assembly } : item
    )),
    updatedAt: new Date().toISOString(),
  };
}

function updateSelectedDrawing(drawing: CadProjectDrawing): void {
  project.value = {
    ...project.value,
    drawings: project.value.drawings.map((item) => (
      item.id === drawing.id ? drawing : item
    )),
    updatedAt: new Date().toISOString(),
  };
}

async function saveServerRevision(): Promise<void> {
  serverSaving.value = true;
  const result = await saveModelingProjectRevision(project.value, serverRevision.value);
  serverSaving.value = false;
  if ('error' in result) {
    showNotice(`版本保存失败：${result.error}`);
    return;
  }
  serverRevision.value = result.revision;
  savedState.value = `服务端 rev ${result.revision}`;
  showNotice(`已保存服务端 revision ${result.revision}`);
}

function exportJson(): void {
  const blob = new Blob([JSON.stringify(projectSnapshot(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${(projectName.value || 'model').replace(/[\\/:*?"<>|]+/g, '-')}.yzmodel.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
  showNotice('已导出建模项目 JSON');
}

function fileToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

function downloadBytes(filename: string, bytes: Uint8Array, mime: string): void {
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const blob = new Blob([buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

async function importFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json')) {
      const raw = JSON.parse(await file.text()) as Record<string, unknown>;
      const embedded = raw.project && typeof raw.project === 'object' ? raw.project : raw;
      const imported = normalizeModelingProject(embedded);
      if (!imported) throw new Error('不是有效的建模项目');
      project.value = imported;
      projectName.value = imported.name;
      revision.value = Math.max(1, Math.round(Number(raw.revision) || 1));
      serverRevision.value = Math.max(0, Math.round(Number(raw.serverRevision) || 0));
      activeDomain.value = DOMAINS.includes(raw.activeDomain as ModelingDomain)
        ? raw.activeDomain as ModelingDomain
        : 'cad';
      await nextTick();
      workbenchRef.value?.replaceDocument(imported.freeModel);
      cadRef.value?.replaceDocument(effectiveCadDocument.value);
      showNotice(`已导入项目 ${imported.name}`);
      return;
    }
    if (lower.endsWith('.step') || lower.endsWith('.stp')) {
      if (file.size > 3 * 1024 * 1024) throw new Error('工程 STEP 文件暂限 3 MB');
      const feature = createImportFeature('import-step', fileToBase64(await file.arrayBuffer()), file.name);
      const next = { ...createEmptyCadDocument(), features: [feature] };
      updatePartDocument(selectedProjectPart(project.value).id, next);
      activeDomain.value = 'cad';
      await nextTick();
      cadRef.value?.replaceDocument(next);
      showNotice(`已导入工程 STEP：${file.name}`);
      return;
    }
    const imported = await importFreeModelFile(file);
    const mesh = imported.mesh;
    const object = createImportedFreeObject(file.name, mesh, imported.color || '#6e9bd1', imported.material);
    const next: FreeModelDocument = {
      ...model.value,
      name: model.value.name === 'Q 版人物体块' || model.value.name === '未命名模型'
        ? `${object.name} · 建模项目`
        : model.value.name,
      template: model.value.objects.length ? model.value.template : 'general',
      objects: [...model.value.objects, object],
      selectedObjectId: object.id,
      updatedAt: new Date().toISOString(),
    };
    model.value = next;
    activeDomain.value = 'free';
    await nextTick();
    workbenchRef.value?.replaceDocument(next);
    showNotice(`已导入 ${object.name}：${mesh.vertices.length} 点 · ${mesh.faces.length} 三角面`);
  } catch (error) {
    showNotice(`导入失败：${(error as Error).message}`);
  }
}

function handoffToCnc(document: FreeModelDocument): void {
  try {
    const freeDocument = {
      ...JSON.parse(JSON.stringify(document)) as FreeModelDocument,
      name: projectName.value || document.name,
    };
    localStorage.setItem(HANDOFF_KEY, JSON.stringify({
      domain: 'free',
      title: projectName.value || document.name,
      projectId: project.value.id,
      revision: revision.value,
      exportedAt: new Date().toISOString(),
      document: freeDocument,
    }));
    void router.push({ path: '/cnc-studio', query: { from: 'modeling-studio' } });
  } catch (error) {
    showNotice(`发送失败：${(error as Error).message}`);
  }
}

function sendToCnc(): void {
  if (activeDomain.value === 'cad') {
    try {
      localStorage.setItem(HANDOFF_KEY, JSON.stringify({
        domain: 'cad',
        title: projectName.value || '工程零件',
        projectId: project.value.id,
        revision: revision.value,
        partId: project.value.selectedPartId,
        exportedAt: new Date().toISOString(),
        cad: JSON.parse(JSON.stringify(effectiveCadDocument.value)) as CadDocument,
      }));
      void router.push({ path: '/cnc-studio', query: { from: 'modeling-studio' } });
    } catch (error) {
      showNotice(`发送失败：${(error as Error).message}`);
    }
    return;
  }
  handoffToCnc(JSON.parse(JSON.stringify(model.value)) as FreeModelDocument);
}

async function exportStl(): Promise<void> {
  try {
    const bytes = activeDomain.value === 'cad'
      ? await cadRef.value?.exportStl(false)
      : await workbenchRef.value?.exportStl(false);
    if (!bytes?.byteLength) throw new Error('当前工作面没有可导出的三角网格');
    downloadBytes(
      `${(projectName.value || 'model').replace(/[\\/:*?"<>|]+/g, '-')}.stl`,
      bytes,
      'model/stl',
    );
    showNotice(activeDomain.value === 'cad'
      ? '已从工程 B-Rep 网格导出 STL'
      : '已从自由建模场景导出 STL');
  } catch (error) {
    showNotice(`STL 导出失败：${(error as Error).message}`);
  }
}

async function exportStep(): Promise<void> {
  if (activeDomain.value !== 'cad') return;
  try {
    const bytes = await cadRef.value?.exportStepBytes();
    if (!bytes?.byteLength) throw new Error('CAD 内核没有返回 STEP');
    downloadBytes(
      `${(projectName.value || 'part').replace(/[\\/:*?"<>|]+/g, '-')}.step`,
      bytes,
      'model/step',
    );
    showNotice('已导出可编辑 STEP 实体');
  } catch (error) {
    showNotice(`STEP 导出失败：${(error as Error).message}`);
  }
}

function restore(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const embedded = parsed.project && typeof parsed.project === 'object' ? parsed.project : parsed;
    const normalized = normalizeModelingProject(embedded);
    if (!normalized) return;
    project.value = normalized;
    projectName.value = normalized.name;
    revision.value = Math.max(1, Math.round(Number(parsed.revision) || 1));
    serverRevision.value = Math.max(0, Math.round(Number(parsed.serverRevision) || 0));
    activeDomain.value = DOMAINS.includes(parsed.activeDomain as ModelingDomain)
      ? parsed.activeDomain as ModelingDomain
      : 'free';
  } catch {
    showNotice('本地项目损坏，已恢复人物体块模板');
  }
}

watch(
  () => [
    project.value.activeConfigurationId,
    project.value.configurations,
    project.value.parts,
  ],
  refreshEffectiveDocuments,
  { deep: true, immediate: true },
);

watch(
  () => [
    project.value,
    activeDomain.value,
    projectName.value,
  ],
  () => {
    if (hydrating.value) return;
    schedulePersist();
  },
  { deep: true },
);

onMounted(async () => {
  restore();
  hydrating.value = false;
  await nextTick();
  workbenchRef.value?.replaceDocument(model.value);
  cadRef.value?.replaceDocument(effectiveCadDocument.value);
  persist();
});
</script>

<style scoped>
.msw-page {
  position: relative;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--color-text);
  background: #1d262a;
}

.msw-appbar {
  min-height: var(--ctl-h);
  display: grid;
  grid-template-columns: minmax(260px, 1fr) auto minmax(310px, 1fr);
  align-items: center;
  gap: 12px;
  padding: 5px 12px;
  border-bottom: 1px solid rgba(166, 192, 192, 0.13);
  color: #dce7e5;
  background: #263136;
}

.msw-project {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.msw-mark {
  width: 35px;
  height: 35px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid rgba(90, 188, 167, 0.35);
  border-radius: 5px;
  color: #72c9b6;
  background: rgba(56, 132, 118, 0.14);
}

.msw-project > div { min-width: 0; flex: 1; }
.msw-project span { display: block; }
.msw-project > div > span {
  overflow: hidden;
  color: #7f9697;
  font: 8px/1.2 var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.msw-project input {
  width: min(290px, 100%);
  display: block;
  margin-top: 2px;
  padding: 0;
  border: 0;
  outline: none;
  color: #edf4f2;
  background: transparent;
  font: 650 12px/1.4 inherit;
}

.msw-project input:focus { box-shadow: 0 1px 0 #5bb7a3; }

.msw-revision {
  flex: none;
  padding: 2px 6px;
  border: 1px solid rgba(162, 188, 188, 0.18);
  border-radius: 3px;
  color: #8fa4a4;
  font: 8px/1.3 var(--font-mono);
}

.msw-workflow {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid rgba(159, 186, 186, 0.13);
  border-radius: 5px;
  background: #202a2e;
}

.msw-workflow button {
  min-height: var(--ctl-h);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 3px;
  color: #768b8c;
  background: transparent;
  font-size: 9px;
  white-space: nowrap;
  cursor: pointer;
}

.msw-workflow button:hover { color: #c6d5d3; }

.msw-workflow button.active {
  border-color: rgba(90, 181, 161, 0.32);
  color: #dce8e6;
  background: #2b373b;
}

.msw-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
}

.msw-saved {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-right: 2px;
  color: #829798;
  font-size: 8px;
  white-space: nowrap;
}

.msw-saved i { width: 6px; height: 6px; border-radius: 50%; background: #64bca8; }

.msw-config-select {
  min-height: var(--ctl-h);
  max-width: 104px;
  padding: 0 6px;
  border: 1px solid rgba(159, 186, 186, 0.17);
  border-radius: 4px;
  color: #c8d8d6;
  background: #202a2e;
  font-size: 9px;
  outline: none;
}

.msw-actions button {
  min-height: var(--ctl-h);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 9px;
  border: 1px solid rgba(159, 186, 186, 0.17);
  border-radius: 4px;
  color: #a8baba;
  background: #202a2e;
  font-size: 9px;
  cursor: pointer;
}

.msw-actions button:hover { color: #edf5f3; border-color: rgba(91, 183, 164, 0.45); }
.msw-actions button:disabled { opacity: 0.35; cursor: not-allowed; }
.msw-actions .msw-primary { border-color: #4f9f8d; color: #f0f8f6; background: #367e6e; font-weight: 650; }

.msw-workspace {
  min-height: 0;
  flex: 1;
  display: flex;
  overflow: hidden;
}

.msw-workspace > * {
  min-width: 0;
  flex: 1;
}

.msw-notice {
  position: absolute;
  z-index: 30;
  left: 50%;
  bottom: 16px;
  max-width: min(520px, calc(100% - 30px));
  padding: 8px 13px;
  border: 1px solid rgba(91, 183, 164, 0.36);
  border-radius: 5px;
  color: #edf5f3;
  background: rgba(28, 42, 44, 0.94);
  box-shadow: 0 10px 28px rgba(6, 11, 12, 0.35);
  font-size: 9px;
  transform: translateX(-50%);
  backdrop-filter: blur(10px);
}

.msw-notice-enter-active,
.msw-notice-leave-active { transition: opacity 150ms ease, transform 150ms ease; }
.msw-notice-enter-from,
.msw-notice-leave-to { opacity: 0; transform: translate(-50%, 7px); }

@media (max-width: 1120px) {
  .msw-workflow { display: none; }
  .msw-appbar { grid-template-columns: minmax(230px, 1fr) auto; }
  .msw-saved { display: none; }
}

@media (max-width: 700px) {
  .msw-project > div > span,
  .msw-revision,
  .msw-secondary { display: none; }
  .msw-actions button { width: var(--ctl-h); padding: 0; font-size: 0; }
}
</style>
