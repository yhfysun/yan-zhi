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
      </nav>

      <div class="msw-actions">
        <span class="msw-saved"><i />{{ savedState }}</span>
        <button type="button" title="导入工程 STEP、GLB / STL / OBJ 或建模项目 JSON" aria-label="导入模型或项目" @click="fileInput?.click()">
          <Upload :size="15" />
        </button>
        <button type="button" title="恢复当前模板" aria-label="恢复当前模板" @click="reset">
          <RotateCcw :size="15" />
        </button>
        <button type="button" class="msw-secondary" @click="exportJson">
          <FileJson :size="14" />项目
        </button>
        <button v-if="activeDomain === 'cad'" type="button" class="msw-secondary" :disabled="!cadReady" @click="exportStep">
          <FileOutput :size="14" />STEP
        </button>
        <button v-if="activeDomain === 'cad'" type="button" class="msw-secondary" :disabled="!cadReady" @click="exportStl">
          <Download :size="14" />STL
        </button>
        <button type="button" class="msw-primary" :disabled="!activeReady" @click="sendToCnc">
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
        :document="cadDocument"
        :printer="cadPrinter"
        @update:document="updateCadDocument"
        @metrics="handleCadMetrics"
        @notice="showNotice"
        @save="persist"
        @export-stl="exportStl"
      />
    </main>

    <transition name="msw-notice">
      <div v-if="notice" class="msw-notice" role="status">{{ notice }}</div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  Boxes,
  Download,
  DraftingCompass,
  FileJson,
  FileOutput,
  PencilRuler,
  RotateCcw,
  Send,
  Upload,
} from 'lucide-vue-next';
import CadManualWorkbench from '../components/cnc-studio/cad/CadManualWorkbench.vue';
import {
  createDefaultCadDocument,
  createEmptyCadDocument,
  createImportFeature,
  parseCadDocument,
  type CadDocument,
} from '../components/cnc-studio/cad/cadDocument';
import type { CadMeshPayload } from '../components/cnc-studio/cad/cadEvaluator';
import {
  CNC_DEFAULT_PRINTER_KEY,
  printerPreset,
} from '../components/cnc-studio/cncStudioModel';
import FreeModelWorkbench from '../components/free-modeling/FreeModelWorkbench.vue';
import {
  createFreeModelDocument,
  normalizeFreeModelDocument,
  type FreeModelDocument,
} from '../components/free-modeling/freeModelDocument';
import {
  createImportedFreeObject,
  importFreeModelFile,
} from '../components/free-modeling/freeModelImport';

const STORAGE_KEY = 'yz.modeling-studio.workspace.v1';
const HANDOFF_KEY = 'yz.cnc-studio.free-handoff.v1';
const router = useRouter();
const cadPrinter = printerPreset(CNC_DEFAULT_PRINTER_KEY);
type ModelingDomain = 'free' | 'cad';
interface ModelingProjectSnapshot {
  format: 'yanzhi.modeling-studio.project';
  version: 1;
  title: string;
  revision: number;
  activeDomain: ModelingDomain;
  freeModel: FreeModelDocument;
  cad: CadDocument;
  updatedAt: string;
}
interface CadWorkbenchHandle {
  exportStl: (binary?: boolean) => Promise<Uint8Array>;
  exportStepBytes: () => Promise<Uint8Array>;
  resetDocument: () => void;
  replaceDocument: (document: CadDocument) => void;
  rebuild: () => Promise<void>;
}
const projectName = ref('Q 版人物体块');
const activeDomain = ref<ModelingDomain>('free');
const model = ref<FreeModelDocument>(createFreeModelDocument('character'));
const cadDocument = ref<CadDocument>(createDefaultCadDocument());
const cadMetrics = ref<CadMeshPayload | null>(null);
const workbenchRef = ref<InstanceType<typeof FreeModelWorkbench> | null>(null);
const cadRef = ref<CadWorkbenchHandle | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const revision = ref(1);
const savedState = ref('本地已保存');
const notice = ref('');
const metrics = ref({ vertices: 0, faces: 0, triangles: 0, sizeMm: [0, 0, 0] as [number, number, number] });
const hydrating = ref(true);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const cadReady = computed(() => Boolean(cadMetrics.value?.vertices.length));
const activeReady = computed(() => (
  activeDomain.value === 'cad' ? cadReady.value : metrics.value.triangles > 0
));

function showNotice(message: string): void {
  notice.value = message;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = ''; }, 2600);
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(projectSnapshot()));
    savedState.value = '本地已保存';
  } catch {
    savedState.value = '保存失败';
  }
}

function projectSnapshot(): ModelingProjectSnapshot {
  return {
    format: 'yanzhi.modeling-studio.project',
    version: 1,
    title: projectName.value.trim() || '未命名模型',
    revision: revision.value,
    activeDomain: activeDomain.value,
    freeModel: JSON.parse(JSON.stringify(model.value)) as FreeModelDocument,
    cad: JSON.parse(JSON.stringify(cadDocument.value)) as CadDocument,
    updatedAt: new Date().toISOString(),
  };
}

function normalizeWorkspace(raw: unknown): {
  title: string;
  revision: number;
  activeDomain: ModelingDomain;
  freeModel: FreeModelDocument;
  cad: CadDocument;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  if (source.format === 'yanzhi.modeling-studio.project' && Number(source.version) === 1) {
    const freeModel = normalizeFreeModelDocument(source.freeModel) || createFreeModelDocument('character');
    const cad = parseCadDocument(source.cad) || createDefaultCadDocument();
    return {
      title: typeof source.title === 'string' && source.title.trim()
        ? source.title.trim().slice(0, 60)
        : freeModel.name || '未命名模型',
      revision: Math.max(1, Math.round(Number(source.revision) || 1)),
      activeDomain: source.activeDomain === 'cad' ? 'cad' : 'free',
      freeModel,
      cad,
    };
  }
  const freeModel = normalizeFreeModelDocument(raw);
  if (freeModel) {
    return {
      title: freeModel.name,
      revision: 1,
      activeDomain: 'free',
      freeModel,
      cad: createDefaultCadDocument(),
    };
  }
  const cad = parseCadDocument(raw);
  if (cad) {
    return {
      title: '工程零件',
      revision: 1,
      activeDomain: 'cad',
      freeModel: createFreeModelDocument('character'),
      cad,
    };
  }
  return null;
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

function updateCadDocument(next: CadDocument): void {
  cadDocument.value = next;
  cadMetrics.value = null;
}

function handleCadMetrics(payload: CadMeshPayload | null): void {
  cadMetrics.value = payload;
}

function onRename(): void {
  projectName.value = projectName.value.trim().slice(0, 60) || '未命名模型';
  model.value = { ...model.value, name: projectName.value };
  model.value = { ...model.value, updatedAt: new Date().toISOString() };
}

function reset(): void {
  if (activeDomain.value === 'cad') {
    cadRef.value?.resetDocument();
    showNotice('已恢复工程零件默认特征');
  } else {
    workbenchRef.value?.resetDocument();
    showNotice('已恢复当前模板');
  }
}

function setDomain(domain: ModelingDomain): void {
  if (activeDomain.value === domain) return;
  activeDomain.value = domain;
  showNotice(domain === 'cad'
    ? '已切换到工程零件：OCCT B-Rep 特征建模与 STEP'
    : '已切换到自由建模：点线面、细分与修改器');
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
      const workspace = normalizeWorkspace(JSON.parse(await file.text()));
      if (!workspace) throw new Error('不是有效的建模工作室项目');
      projectName.value = workspace.title;
      revision.value = workspace.revision;
      activeDomain.value = workspace.activeDomain;
      model.value = workspace.freeModel;
      cadDocument.value = workspace.cad;
      await nextTick();
      workbenchRef.value?.replaceDocument(workspace.freeModel);
      cadRef.value?.replaceDocument(workspace.cad);
      showNotice(`已导入项目 ${workspace.title}`);
      return;
    }
    if (lower.endsWith('.step') || lower.endsWith('.stp')) {
      if (file.size > 3 * 1024 * 1024) throw new Error('工程 STEP 文件暂限 3 MB');
      const feature = createImportFeature('import-step', fileToBase64(await file.arrayBuffer()), file.name);
      const next = { ...createEmptyCadDocument(), features: [feature] };
      cadDocument.value = next;
      activeDomain.value = 'cad';
      await nextTick();
      cadRef.value?.replaceDocument(next);
      showNotice(`已导入工程 STEP：${file.name}`);
      return;
    }
    const mesh = await importFreeModelFile(file);
    const object = createImportedFreeObject(file.name, mesh, '#6e9bd1');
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
        exportedAt: new Date().toISOString(),
        cad: JSON.parse(JSON.stringify(cadDocument.value)) as CadDocument,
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
    const workspace = normalizeWorkspace(JSON.parse(raw));
    if (!workspace) return;
    projectName.value = workspace.title;
    revision.value = workspace.revision;
    activeDomain.value = workspace.activeDomain;
    model.value = workspace.freeModel;
    cadDocument.value = workspace.cad;
  } catch {
    showNotice('本地项目损坏，已恢复人物体块模板');
  }
}

watch(
  () => [
    model.value,
    cadDocument.value,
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
  cadRef.value?.replaceDocument(cadDocument.value);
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
  min-height: 54px;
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
  min-height: 29px;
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

.msw-actions button {
  min-height: 31px;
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
  .msw-actions button { width: 31px; padding: 0; font-size: 0; }
}
</style>
