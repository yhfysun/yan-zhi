<template>
  <div class="ebs-layout">
    <aside class="ebs-side" aria-label="打板设置">
      <section class="ebs-section">
        <div class="ebs-section-title">
          <span>板型模板</span>
          <small>{{ BOARD_TEMPLATES.length }} 个</small>
        </div>
        <div class="ebs-template-list">
          <button
            v-for="item in BOARD_TEMPLATES"
            :key="item.key"
            type="button"
            :class="{ active: project.template === item.key }"
            @click="applyTemplate(item.key)"
          >
            <span><Cpu :size="15" /></span>
            <div>
              <strong>{{ item.label }}</strong>
              <small>{{ item.description }}</small>
            </div>
          </button>
        </div>
      </section>

      <section class="ebs-section">
        <div class="ebs-section-title">
          <span>板框</span>
          <small>单位 mm</small>
        </div>
        <div class="ebs-size-grid">
          <label>
            <span>宽度</span>
            <input v-model.number="project.widthMm" type="number" min="40" max="180" @change="normalizeBoard">
          </label>
          <label>
            <span>高度</span>
            <input v-model.number="project.heightMm" type="number" min="30" max="140" @change="normalizeBoard">
          </label>
        </div>
        <div class="ebs-library">
          <button v-for="item in BOARD_LIBRARY" :key="item.kind + item.name" type="button" @click="addPart(item)">
            <Plus :size="12" />{{ item.name }}
          </button>
        </div>
      </section>

      <section v-if="selectedPart" class="ebs-section">
        <div class="ebs-section-title">
          <span>{{ selectedPart.ref }} · {{ selectedPart.name }}</span>
          <button type="button" title="删除器件" aria-label="删除器件" @click="removeSelected">
            <Trash2 :size="13" />
          </button>
        </div>
        <div class="ebs-size-grid">
          <label>
            <span>X</span>
            <input v-model.number="selectedPart.x" type="number" step="0.5" @input="clampSelected">
          </label>
          <label>
            <span>Y</span>
            <input v-model.number="selectedPart.y" type="number" step="0.5" @input="clampSelected">
          </label>
        </div>
        <div class="ebs-pin-connect">
          <div v-for="pin in selectedPart.pins" :key="pin.id" :class="{ isolation: pin.isolation }">
            <span>
              <strong>{{ pin.label }}</strong>
              <small>{{ pin.isolation ? '板外负载端子' : (boardPinNet(project, selectedPart.ref, pin.id)?.label || '未连接') }}</small>
            </span>
            <select
              v-if="!pin.isolation"
              :value="boardPinNet(project, selectedPart.ref, pin.id)?.id || ''"
              :aria-label="`${selectedPart.ref}.${pin.label} 所属网络`"
              @change="changePinNet(pin.id, $event)"
            >
              <option value="">未连接</option>
              <option v-for="net in project.nets" :key="net.id" :value="net.id">{{ net.label }}</option>
              <option value="__new__">＋ 新建信号网络</option>
            </select>
            <small v-else>隔离区</small>
          </div>
        </div>
      </section>

      <section class="ebs-section ebs-export">
        <div class="ebs-section-title">
          <span>制造输出</span>
          <small>原型文件</small>
        </div>
        <button type="button" class="ebs-primary" :disabled="!!errorCount" @click="exportGerber">
          <Package :size="14" />Gerber / 钻孔 ZIP
        </button>
        <div class="ebs-export-row">
          <button type="button" @click="exportBom"><FileSpreadsheet :size="13" />BOM CSV</button>
          <button type="button" @click="exportProject"><FileJson :size="13" />项目 JSON</button>
        </div>
        <p>投板前把 Gerber 放进 KiCad Gerber Viewer 或板厂 DFM 复核；当前走线是原型自动布线。</p>
      </section>
    </aside>

    <main class="ebs-main">
      <section class="ebs-stage">
        <ElectronicsBoardCanvas
          :project="project"
          :selected-id="selectedId"
          :show-traces="showTraces"
          @select="selectedId = $event"
          @move="movePart"
        />
        <div class="ebs-stage-top">
          <span class="ebs-stage-badge">PCB 布局 · {{ project.title }}</span>
          <button type="button" :class="{ active: showTraces }" @click="showTraces = !showTraces">
            <Waypoints :size="13" />{{ showTraces ? '隐藏走线' : '显示走线' }}
          </button>
        </div>
        <div class="ebs-stage-legend">
          <span v-for="net in project.nets.slice(0, 6)" :key="net.id">
            <i :style="{ background: net.color }" />{{ net.label }}
          </span>
          <span v-if="project.nets.length > 6">+{{ project.nets.length - 6 }}</span>
        </div>
      </section>

      <section class="ebs-lower">
        <div class="ebs-checks">
          <header>
            <div>
              <span>打板检查</span>
              <strong>{{ boardReady ? '可导出原型制造包' : '先处理错误项' }}</strong>
            </div>
            <small>{{ errorCount }} 错误 · {{ warningCount }} 提醒</small>
          </header>
          <div class="ebs-check-list">
            <div v-for="check in checks" :key="check.id" :class="`is-${check.status}`" :title="check.detail">
              <CheckCircle2 v-if="check.status === 'pass'" :size="14" />
              <AlertTriangle v-else-if="check.status === 'warn'" :size="14" />
              <CircleX v-else :size="14" />
              <span>{{ check.label }}</span>
              <strong>{{ check.short }}</strong>
            </div>
          </div>
        </div>

        <div class="ebs-bom">
          <header>
            <div>
              <span>BOM</span>
              <strong>{{ bom.length }} 类物料</strong>
            </div>
          </header>
          <div class="ebs-bom-list">
            <div v-for="row in bom" :key="row.name">
              <span>{{ row.refs.join(' ') }}</span>
              <strong>{{ row.name }}</strong>
              <small>×{{ row.qty }}</small>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import JSZip from 'jszip';
import {
  AlertTriangle,
  CheckCircle2,
  CircleX,
  Cpu,
  FileJson,
  FileSpreadsheet,
  Package,
  Plus,
  Trash2,
  Waypoints,
} from 'lucide-vue-next';
import ElectronicsBoardCanvas from './ElectronicsBoardCanvas.vue';
import {
  BOARD_LIBRARY,
  BOARD_TEMPLATES,
  boardBom,
  boardBomCsv,
  boardPinNet,
  connectBoardPinToNet,
  createBoardProject,
  generateBoardGerber,
  validateBoard,
  type BoardLibraryItem,
  type BoardPart,
  type BoardProject,
  type BoardTemplateKey,
} from './electronicsStudioModel';

const STORAGE_KEY = 'yz.electronics-studio.board.v1';
const emit = defineEmits<{
  summary: [summary: Record<string, unknown>];
  notice: [message: string];
}>();

const project = ref<BoardProject>(createBoardProject('smart-switch-board'));
const selectedId = ref('');
const showTraces = ref(true);
const selectedPart = computed(() => project.value.parts.find((item) => item.id === selectedId.value) || null);
const checks = computed(() => validateBoard(project.value));
const errorCount = computed(() => checks.value.filter((item) => item.status === 'error').length);
const warningCount = computed(() => checks.value.filter((item) => item.status === 'warn').length);
const boardReady = computed(() => errorCount.value === 0);
const bom = computed(() => boardBom(project.value));

function normalizeBoard(): void {
  project.value.widthMm = Math.max(40, Math.min(180, Math.round(Number(project.value.widthMm) || 86)));
  project.value.heightMm = Math.max(30, Math.min(140, Math.round(Number(project.value.heightMm) || 52)));
  clampSelected();
}

function applyTemplate(key: BoardTemplateKey): void {
  project.value = createBoardProject(key);
  selectedId.value = '';
  emit('notice', `已切换板型：${project.value.title}`);
}

function nextRef(kind: BoardPart['kind']): string {
  const prefixes: Record<BoardPart['kind'], string> = {
    mcu: 'U', power: 'J', button: 'SW', led: 'D', resistor: 'R', relay: 'K', header: 'J', sensor: 'J', driver: 'U',
  };
  const prefix = prefixes[kind];
  const used = new Set(project.value.parts.map((item) => item.ref));
  let index = 1;
  while (used.has(`${prefix}${index}`)) index += 1;
  return `${prefix}${index}`;
}

function addPart(item: BoardLibraryItem): void {
  const ref = nextRef(item.kind);
  const id = `part_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const x = Math.min(project.value.widthMm - item.w, 30 + (project.value.parts.length % 5) * 8);
  const y = Math.min(project.value.heightMm - item.h, 28 + (project.value.parts.length % 4) * 7);
  project.value.parts.push({
    id,
    ref,
    name: item.name,
    kind: item.kind,
    x,
    y,
    w: item.w,
    h: item.h,
    pins: item.pins.map((pin) => ({ ...pin })),
  });
  selectedId.value = id;
  emit('notice', `已添加 ${ref} · ${item.name}，请在左侧为引脚分配网络`);
}

function movePart(payload: { id: string; x: number; y: number }): void {
  const part = project.value.parts.find((item) => item.id === payload.id);
  if (!part) return;
  part.x = payload.x;
  part.y = payload.y;
  selectedId.value = part.id;
}

function clampSelected(): void {
  const part = selectedPart.value;
  if (!part) return;
  part.x = Math.max(0, Math.min(project.value.widthMm - part.w, Math.round(Number(part.x) * 2) / 2 || 0));
  part.y = Math.max(0, Math.min(project.value.heightMm - part.h, Math.round(Number(part.y) * 2) / 2 || 0));
}

function removeSelected(): void {
  const part = selectedPart.value;
  if (!part) return;
  project.value.parts = project.value.parts.filter((item) => item.id !== part.id);
  for (const net of project.value.nets) {
    net.pins = net.pins.filter((pin) => pin.ref !== part.ref);
  }
  selectedId.value = '';
}

function changePinNet(pinId: string, event: Event): void {
  const part = selectedPart.value;
  const target = event.target as HTMLSelectElement | null;
  if (!part || !target) return;
  const value = target.value || null;
  connectBoardPinToNet(project.value, part.ref, pinId, value);
  if (value === '__new__') emit('notice', '已新建信号网络，继续把另一端器件接入同一网络');
  else if (!value) emit('notice', `已断开 ${part.ref} 的该引脚`);
  else emit('notice', `已连接到网络 ${project.value.nets.find((net) => net.id === value)?.label || value}`);
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

async function exportGerber(): Promise<void> {
  if (!boardReady.value) {
    emit('notice', `先处理 ${errorCount.value} 个打板错误项`);
    return;
  }
  const files = generateBoardGerber(project.value);
  const zip = new JSZip();
  zip.file('board-outline.gbr', files.outline);
  zip.file('top-copper.gbr', files.topCopper);
  zip.file('drills.xln', files.drill);
  zip.file('bom.csv', boardBomCsv(project.value));
  zip.file('README.txt', files.readme);
  const blob = await zip.generateAsync({ type: 'blob' });
  download(blob, `${project.value.title || 'pcb'}-prototype-gerber.zip`);
  emit('notice', '已导出原型 Gerber ZIP；投板前请在 KiCad/DFM 中复核');
}

function exportBom(): void {
  download(new Blob([boardBomCsv(project.value)], { type: 'text/csv;charset=utf-8' }), `${project.value.title || 'pcb'}-bom.csv`);
  emit('notice', '已导出 BOM CSV');
}

function exportProject(): void {
  download(new Blob([JSON.stringify(project.value, null, 2)], { type: 'application/json' }), `${project.value.title || 'pcb'}.yzboard.json`);
  emit('notice', '已导出电路项目 JSON');
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(project.value));
  } catch { /* ignore */ }
}

function restore(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as BoardProject;
    if (parsed && Array.isArray(parsed.parts) && Array.isArray(parsed.nets) && BOARD_TEMPLATES.some((t) => t.key === parsed.template)) {
      project.value = parsed;
    }
  } catch { /* ignore */ }
}

watch(project, () => {
  persist();
  emit('summary', {
    tab: 'board',
    title: project.value.title,
    ready: boardReady.value,
    stats: `${project.value.parts.length} 器件 · ${project.value.nets.length} 网络 · ${bom.value.length} 类 BOM`,
    detail: boardReady.value ? '可导出原型 Gerber，投板前仍需 KiCad/DFM' : `有 ${errorCount.value} 个打板错误`,
  });
}, { deep: true });

onMounted(() => {
  restore();
  persist();
  emit('summary', {
    tab: 'board',
    title: project.value.title,
    ready: boardReady.value,
    stats: `${project.value.parts.length} 器件 · ${project.value.nets.length} 网络 · ${bom.value.length} 类 BOM`,
    detail: boardReady.value ? '可导出原型 Gerber，投板前仍需 KiCad/DFM' : `有 ${errorCount.value} 个打板错误`,
  });
});
</script>

<style scoped>
.ebs-layout {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: 250px minmax(0, 1fr);
  overflow: hidden;
}

.ebs-side {
  min-height: 0;
  overflow-y: auto;
  border-right: 1px solid var(--color-border);
  background: var(--color-surface);
  scrollbar-width: none;
}

.ebs-side::-webkit-scrollbar { display: none; }

.ebs-section {
  padding: 12px;
  border-bottom: 1px solid var(--color-border);
}

.ebs-section-title,
.ebs-checks header,
.ebs-bom header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 9px;
}

.ebs-section-title span,
.ebs-checks header span,
.ebs-bom header span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ebs-section-title span {
  color: var(--color-text);
  font-size: 11px;
  font-weight: 650;
}

.ebs-section-title small,
.ebs-checks header small {
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ebs-section-title > button {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-danger);
  background: transparent;
  cursor: pointer;
}

.ebs-template-list {
  display: grid;
  gap: 5px;
}

.ebs-template-list button {
  min-height: 57px;
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  align-items: center;
  gap: 7px;
  padding: 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  text-align: left;
  cursor: pointer;
}

.ebs-template-list button > span {
  width: 27px;
  height: 27px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ebs-template-list strong,
.ebs-template-list small {
  display: block;
}

.ebs-template-list strong {
  color: var(--color-text);
  font-size: 10px;
}

.ebs-template-list small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.35;
}

.ebs-template-list button.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ebs-size-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}

.ebs-size-grid label {
  display: grid;
  gap: 4px;
}

.ebs-size-grid span {
  color: var(--color-text-secondary);
  font-size: 9px;
}

.ebs-size-grid input {
  width: 100%;
  min-height: 30px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  outline: none;
  color: var(--color-text);
  background: var(--color-bg);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ebs-library {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 9px;
}

.ebs-library button,
.ebs-export-row button,
.ebs-stage-top button {
  min-height: 27px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 9px;
  cursor: pointer;
}

.ebs-pin-connect {
  display: grid;
  gap: 4px;
  margin-top: 8px;
}

.ebs-pin-connect > div {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(90px, 1.05fr);
  align-items: center;
  gap: 5px;
  padding: 4px 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg);
}

.ebs-pin-connect > div.isolation {
  color: #a5412e;
  background: #f6e0d8;
}

.ebs-pin-connect span,
.ebs-pin-connect strong,
.ebs-pin-connect small { display: block; min-width: 0; }
.ebs-pin-connect strong { font-family: var(--font-mono); font-size: 8px; }
.ebs-pin-connect small { overflow: hidden; color: var(--color-text-tertiary); font-size: 7px; text-overflow: ellipsis; white-space: nowrap; }
.ebs-pin-connect select {
  width: 100%;
  min-width: 0;
  min-height: 25px;
  padding: 0 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-size: 8px;
}

.ebs-pin-connect > div.isolation > small {
  color: #a5412e;
  text-align: right;
}

.ebs-export {
  display: grid;
  gap: 7px;
}

.ebs-export .ebs-section-title {
  margin-bottom: 0;
}

.ebs-primary {
  min-height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-sm);
  color: #fff;
  background: var(--color-primary);
  font-size: 10px;
  font-weight: 650;
  cursor: pointer;
}

.ebs-primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ebs-export-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}

.ebs-export-row button {
  justify-content: center;
}

.ebs-export p {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.5;
}

.ebs-main {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(260px, 1fr) 176px;
  gap: 8px;
  padding: 8px;
  overflow: hidden;
  background: var(--surface-canvas);
}

.ebs-stage {
  position: relative;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-bg);
}

.ebs-stage > :first-child {
  position: absolute;
  inset: 0;
}

.ebs-stage-top,
.ebs-stage-legend {
  position: absolute;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
  box-shadow: var(--shadow-1);
  backdrop-filter: blur(8px);
}

.ebs-stage-top {
  top: 8px;
  left: 8px;
  right: 8px;
  justify-content: space-between;
  background: transparent;
  border: 0;
  box-shadow: none;
  backdrop-filter: none;
}

.ebs-stage-badge {
  padding: 5px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
  color: var(--color-text);
  font-size: 10px;
  font-weight: 600;
}

.ebs-stage-top button.active {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.ebs-stage-legend {
  left: 8px;
  bottom: 8px;
  max-width: calc(100% - 16px);
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 8px;
  white-space: nowrap;
}

.ebs-stage-legend span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.ebs-stage-legend i {
  width: 8px;
  height: 2px;
  border-radius: 2px;
}

.ebs-lower {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(180px, 0.75fr);
  gap: 8px;
  min-height: 0;
}

.ebs-checks,
.ebs-bom {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 9px 10px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.ebs-checks header,
.ebs-bom header {
  flex: none;
  margin-bottom: 6px;
}

.ebs-checks header strong,
.ebs-bom header strong {
  display: block;
  margin-top: 1px;
  font-size: 10px;
}

.ebs-check-list,
.ebs-bom-list {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
}

.ebs-check-list > div {
  min-height: 28px;
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  align-items: center;
  gap: 5px;
  padding: 3px 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 64%, transparent);
  font-size: 9px;
}

.ebs-check-list .is-pass svg { color: var(--color-success); }
.ebs-check-list .is-warn svg { color: var(--color-warning); }
.ebs-check-list .is-error svg { color: var(--color-danger); }

.ebs-check-list span {
  overflow: hidden;
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ebs-check-list strong {
  color: var(--color-text);
  font-size: 8px;
  text-align: right;
}

.ebs-bom-list > div {
  min-height: 27px;
  display: grid;
  grid-template-columns: 46px minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 64%, transparent);
  font-size: 8px;
}

.ebs-bom-list span {
  overflow: hidden;
  color: var(--color-primary);
  font-family: var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ebs-bom-list strong {
  overflow: hidden;
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ebs-bom-list small {
  color: var(--color-text-tertiary);
}

@media (max-width: 1120px) {
  .ebs-layout {
    grid-template-columns: 222px minmax(0, 1fr);
  }

  .ebs-lower {
    grid-template-columns: 1fr 180px;
  }
}
</style>
