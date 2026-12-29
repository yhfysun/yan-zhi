<template>
  <div class="ess-layout">
    <aside class="ess-side">
      <header class="ess-side-head">
        <div>
          <strong>自由原理图</strong>
          <span>{{ document.components.length }} 器件 · {{ nets.length }} 网络</span>
        </div>
        <button type="button" title="适应全部" aria-label="适应全部" @click="fit">
          <Maximize2 :size="14" />
        </button>
      </header>

      <div class="ess-side-scroll">
        <section class="ess-section">
          <div class="ess-section-title">
            <span>起点</span>
            <small>可继续自由修改</small>
          </div>
          <div class="ess-template-row">
            <button type="button" :class="{ active: templateKey === 'switch' }" @click="loadTemplate('switch')">
              <Cpu :size="14" /><span><strong>开关板</strong><small>ESP32 + LED + 继电器</small></span>
            </button>
            <button type="button" :class="{ active: templateKey === 'blank' }" @click="loadTemplate('blank')">
              <Plus :size="14" /><span><strong>空白图</strong><small>从器件库开始</small></span>
            </button>
          </div>
        </section>

        <section class="ess-section">
          <div class="ess-section-title">
            <span>器件库</span>
            <small>{{ filteredSymbols.length }} 个</small>
          </div>
          <label class="ess-search">
            <Search :size="13" />
            <input v-model.trim="libraryQuery" type="search" placeholder="搜索电阻、LED、ESP32…" aria-label="搜索原理图器件" />
          </label>
          <div class="ess-symbol-grid">
            <button
              v-for="symbol in filteredSymbols"
              :key="symbol.kind"
              type="button"
              :title="`添加${symbol.name}`"
              @click="addComponent(symbol.kind)"
            >
              <span :style="{ '--symbol-color': symbol.defaultColor }">{{ symbol.prefix }}</span>
              <div>
                <strong>{{ symbol.name }}</strong>
                <small>{{ symbol.pins.length }} 引脚</small>
              </div>
              <Plus :size="12" />
            </button>
          </div>
        </section>

        <section v-if="selectedComponent" class="ess-section">
          <div class="ess-section-title">
            <span>{{ selectedComponent.ref }} · {{ selectedComponent.name }}</span>
            <button type="button" title="删除器件" aria-label="删除器件" @click="deleteSelection">
              <Trash2 :size="13" />
            </button>
          </div>
          <div class="ess-property-grid">
            <label>
              <span>位号</span>
              <input :value="selectedComponent.ref" maxlength="16" @change="setComponentText('ref', $event)" />
            </label>
            <label>
              <span>参数</span>
              <input :value="selectedComponent.value" maxlength="60" @change="setComponentText('value', $event)" />
            </label>
          </div>
          <div class="ess-pin-list">
            <div v-for="pin in selectedSymbol?.pins || []" :key="pin.id">
              <span><strong>{{ pin.label }}</strong><small>{{ roleLabel(pin.role) }}</small></span>
              <em :class="{ connected: Boolean(pinNet(selectedComponent.id, pin.id)) }">
                {{ pinNet(selectedComponent.id, pin.id)?.label || '未连接' }}
              </em>
            </div>
          </div>
        </section>
      </div>
    </aside>

    <main class="ess-main">
      <header class="ess-toolbar">
        <div class="ess-tool-group">
          <button type="button" :class="{ active: activeTool === 'select' }" @click="activeTool = 'select'">
            <MousePointer2 :size="14" /><span>选择</span>
          </button>
          <button type="button" :class="{ active: activeTool === 'wire' }" @click="activeTool = 'wire'">
            <Waypoints :size="14" /><span>连线</span>
          </button>
        </div>
        <span class="ess-divider" />
        <div class="ess-tool-group">
          <button type="button" :disabled="!undoStack.length" title="撤销 (Ctrl+Z)" aria-label="撤销" @click="undo">
            <Undo2 :size="14" />
          </button>
          <button type="button" :disabled="!redoStack.length" title="重做 (Ctrl+Y)" aria-label="重做" @click="redo">
            <Redo2 :size="14" />
          </button>
          <button type="button" title="适应全部" aria-label="适应全部" @click="fit">
            <Maximize2 :size="14" />
          </button>
          <button type="button" class="is-danger" :disabled="!selectedComponentId && !selectedWireId" @click="deleteSelection">
            <Trash2 :size="14" />
          </button>
        </div>
        <span class="ess-divider" />
        <div class="ess-tool-group ess-tool-status">
          <span :class="{ error: errorCount, warn: !errorCount && warningCount }">
            <i />
            {{ errorCount }} 错误 · {{ warningCount }} 提醒
          </span>
          <strong>{{ nets.length }} 网络 · {{ document.components.length }} 器件</strong>
        </div>
        <div class="ess-toolbar-spacer" />
        <div class="ess-tool-group">
          <button type="button" @click="downloadNetlist">
            <FileDown :size="14" /><span>网表</span>
          </button>
          <button type="button" :disabled="Boolean(errorCount)" title="同步为现有原型 PCB 布局" @click="syncToPcb">
            <CircuitBoard :size="14" /><span>同步 PCB</span>
          </button>
          <button type="button" class="ess-ai-button" :disabled="aiBusy" @click="runAiReview">
            <Sparkles :size="14" />{{ aiBusy ? 'AI 检查中…' : 'AI 复核' }}
          </button>
        </div>
      </header>

      <section class="ess-stage">
        <ElectronicsSchematicCanvas
          ref="canvasRef"
          :document="document"
          :selected-component-id="selectedComponentId"
          :selected-wire-id="selectedWireId"
          :active-tool="activeTool"
          :focused-ids="focusedComponentIds"
          @select-component="selectComponent"
          @select-wire="selectWire"
          @move-component="moveComponent"
          @connect="connectPins"
          @clear-selection="clearSelection"
        />
        <div class="ess-stage-badge">
          <span>{{ activeTool === 'wire' ? '连线工具 · 引脚到引脚' : '选择工具' }}</span>
          <strong>{{ document.title }}</strong>
        </div>
        <div class="ess-net-legend">
          <span v-for="net in nets.slice(0, 8)" :key="net.id">
            <i :style="{ background: net.color }" />{{ net.label }}
          </span>
          <span v-if="nets.length > 8">+{{ nets.length - 8 }}</span>
        </div>
      </section>

      <section class="ess-results">
        <div class="ess-result-tabs" role="tablist" aria-label="原理图检查结果">
          <button type="button" :class="{ active: resultTab === 'check' }" @click="resultTab = 'check'">
            <ShieldCheck :size="13" />电气规则检查
            <em>{{ checks.length }}</em>
          </button>
          <button type="button" :class="{ active: resultTab === 'ai' }" @click="resultTab = 'ai'">
            <Sparkles :size="13" />AI 复核
            <em>{{ aiReview?.issues.length || 0 }}</em>
          </button>
        </div>

        <div v-if="resultTab === 'check'" class="ess-check-list">
          <button
            v-for="check in checks"
            :key="check.id"
            type="button"
            :class="`is-${check.status}`"
            @click="focusCheck(check)"
          >
            <CheckCircle2 v-if="check.status === 'pass'" :size="14" />
            <AlertTriangle v-else-if="check.status === 'warn'" :size="14" />
            <CircleX v-else :size="14" />
            <span>
              <strong>{{ check.label }}</strong>
              <small>{{ check.detail }}</small>
            </span>
            <em>{{ check.short }}</em>
          </button>
        </div>

        <div v-else class="ess-ai-panel">
          <div v-if="aiError" class="ess-ai-message is-error">
            <CircleX :size="15" />
            <span><strong>AI 复核未完成</strong><small>{{ aiError }}</small></span>
          </div>
          <div v-else-if="aiBusy" class="ess-ai-message">
            <span class="ess-spinner" />
            <span><strong>正在读取网络图与 ERC 证据</strong><small>AI 不会替代确定性检查，也不会静默修改原理图</small></span>
          </div>
          <div v-else-if="aiReview" class="ess-ai-content">
            <p>{{ aiReview.summary }}</p>
            <div v-if="!aiReview.issues.length" class="ess-ai-clean">
              <CheckCircle2 :size="15" />未发现确定性规则之外的新增问题
            </div>
            <button
              v-for="(issue, index) in aiReview.issues"
              :key="`${index}-${issue.title}`"
              type="button"
              class="ess-ai-issue"
              :class="`is-${issue.severity}`"
              @click="focusAiIssue(issue)"
            >
              <AlertTriangle v-if="issue.severity !== 'info'" :size="14" />
              <CheckCircle2 v-else :size="14" />
              <span>
                <strong>{{ issue.title }}</strong>
                <small>{{ issue.evidence }}</small>
                <em>建议：{{ issue.suggestion }}</em>
              </span>
            </button>
          </div>
          <div v-else class="ess-ai-empty">
            <Sparkles :size="22" />
            <strong>AI 设计复核</strong>
            <span>读取完整器件、引脚、网络、BOM 与 ERC 证据，补充缺保护、电平与接口风险。</span>
            <button type="button" :disabled="aiBusy" @click="runAiReview">开始复核</button>
          </div>
        </div>
      </section>
    </main>

    <transition name="ess-notice">
      <div v-if="notice" class="ess-notice" role="status">{{ notice }}</div>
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
  CheckCircle2,
  CircleX,
  CircuitBoard,
  Cpu,
  FileDown,
  Maximize2,
  MousePointer2,
  Plus,
  Redo2,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Waypoints,
} from 'lucide-vue-next';
import ElectronicsSchematicCanvas from './ElectronicsSchematicCanvas.vue';
import {
  SCHEMATIC_SYMBOLS,
  cloneSchematicDocument,
  connectSchematicPins,
  createSchematicComponent,
  createSchematicDocument,
  extractSchematicNets,
  normalizeSchematicDocument,
  removeSchematicComponent,
  removeSchematicWire,
  schematicNetlistText,
  schematicPinNet,
  schematicSymbolDef,
  schematicToBoardProject,
  validateSchematic,
  type SchematicAiIssue,
  type SchematicAiReview,
  type SchematicCheck,
  type SchematicComponent,
  type SchematicDocument,
  type SchematicEndpoint,
  type SchematicSymbolKind,
} from './electronicsSchematicModel';
import { apiFetch } from '../../api/client';

const STORAGE_KEY = 'yz.electronics-studio.schematic.v1';
const BOARD_STORAGE_KEY = 'yz.electronics-studio.board.v1';

const emit = defineEmits<{
  summary: [summary: Record<string, unknown>];
  notice: [message: string];
  'open-board': [];
  'ai-context': [context: string];
}>();

const document = ref<SchematicDocument>(createSchematicDocument('switch'));
const templateKey = ref<'switch' | 'blank'>('switch');
const libraryQuery = ref('');
const selectedComponentId = ref('');
const selectedWireId = ref('');
const activeTool = ref<'select' | 'wire'>('select');
const resultTab = ref<'check' | 'ai'>('check');
const focusedComponentIds = ref<string[]>([]);
const canvasRef = ref<InstanceType<typeof ElectronicsSchematicCanvas> | null>(null);
const undoStack = ref<SchematicDocument[]>([]);
const redoStack = ref<SchematicDocument[]>([]);
const notice = ref('');
const aiBusy = ref(false);
const aiError = ref('');
const aiReview = ref<SchematicAiReview | null>(null);
const hydrating = ref(true);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let moveSnapshot: SchematicDocument | null = null;

const nets = computed(() => extractSchematicNets(document.value));
const checks = computed(() => validateSchematic(document.value));
const errorCount = computed(() => checks.value.filter((item) => item.status === 'error').length);
const warningCount = computed(() => checks.value.filter((item) => item.status === 'warn').length);
const selectedComponent = computed(() => document.value.components.find((item) => item.id === selectedComponentId.value) || null);
const selectedSymbol = computed(() => (
  selectedComponent.value ? schematicSymbolDef(selectedComponent.value.kind) : null
));
const filteredSymbols = computed(() => {
  const query = libraryQuery.value.toLowerCase();
  if (!query) return SCHEMATIC_SYMBOLS;
  return SCHEMATIC_SYMBOLS.filter((item) => (
    item.name.toLowerCase().includes(query)
    || item.kind.toLowerCase().includes(query)
    || item.category.toLowerCase().includes(query)
  ));
});
const aiContext = computed(() => JSON.stringify({
  title: document.value.title,
  components: document.value.components.map((component) => ({
    ref: component.ref,
    type: component.kind,
    name: component.name,
    value: component.value,
    voltageV: component.voltageV,
  })),
  nets: nets.value.map((net) => ({
    label: net.label,
    category: net.category,
    voltageV: net.voltageV,
    pins: net.pins.map((pin) => `${pin.ref}.${pin.pinLabel}`),
  })),
  erc: checks.value.map((check) => ({
    label: check.label,
    status: check.status,
    detail: check.detail,
  })),
}));

function showNotice(message: string): void {
  notice.value = message;
  emit('notice', message);
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = ''; }, 2600);
}

function commit(next: SchematicDocument, history = true): void {
  if (history && JSON.stringify(next) !== JSON.stringify(document.value)) {
    undoStack.value = [...undoStack.value.slice(-39), cloneSchematicDocument(document.value)];
    redoStack.value = [];
  }
  document.value = next;
}

function pinNet(componentId: string, pinId: string) {
  return schematicPinNet(nets.value, componentId, pinId);
}

function roleLabel(role: string): string {
  if (role === 'power_in') return '电源输入';
  if (role === 'power_out') return '电源输出';
  if (role === 'ground') return '地';
  if (role === 'input') return '输入';
  if (role === 'output') return '输出';
  if (role === 'bidirectional') return '双向';
  return '无源';
}

function loadTemplate(key: 'switch' | 'blank'): void {
  templateKey.value = key;
  selectedComponentId.value = '';
  selectedWireId.value = '';
  aiReview.value = null;
  aiError.value = '';
  commit(createSchematicDocument(key));
  requestAnimationFrame(() => canvasRef.value?.fit());
  showNotice(key === 'blank' ? '已切换空白原理图' : '已载入低电压开关原理图');
}

function addComponent(kind: SchematicSymbolKind): void {
  const count = document.value.components.length;
  const component = createSchematicComponent(document.value, kind, {
    x: 160 + (count % 4) * 180,
    y: 120 + (count % 3) * 130,
  });
  selectedComponentId.value = component.id;
  selectedWireId.value = '';
  commit({
    ...document.value,
    title: document.value.title === '未命名电路图' ? '自由电路设计' : document.value.title,
    components: [...document.value.components, component],
  });
  showNotice(`已添加 ${component.ref} · ${component.name}，使用连线工具为引脚接线`);
}

function selectComponent(id: string): void {
  selectedComponentId.value = id;
  selectedWireId.value = '';
  focusedComponentIds.value = focusedComponentIds.value.includes(id) ? focusedComponentIds.value : [];
}

function selectWire(id: string): void {
  selectedWireId.value = id;
  selectedComponentId.value = '';
  focusedComponentIds.value = [];
}

function clearSelection(): void {
  selectedComponentId.value = '';
  selectedWireId.value = '';
  focusedComponentIds.value = [];
}

function moveComponent(payload: { id: string; x: number; y: number }): void {
  if (!moveSnapshot) moveSnapshot = cloneSchematicDocument(document.value);
  document.value = {
    ...document.value,
    components: document.value.components.map((component) => component.id === payload.id
      ? { ...component, x: payload.x, y: payload.y }
      : component),
  };
}

function finishMove(): void {
  if (!moveSnapshot) return;
  if (JSON.stringify(moveSnapshot) !== JSON.stringify(document.value)) {
    undoStack.value = [...undoStack.value.slice(-39), moveSnapshot];
    redoStack.value = [];
  }
  moveSnapshot = null;
}

function connectPins(payload: { from: SchematicEndpoint; to: SchematicEndpoint }): void {
  const fromNet = pinNet(payload.from.componentId, payload.from.pinId);
  const toNet = pinNet(payload.to.componentId, payload.to.pinId);
  if (fromNet && toNet && fromNet.id === toNet.id) {
    showNotice('两个引脚已经位于同一网络');
    return;
  }
  commit(connectSchematicPins(document.value, payload.from, payload.to));
  showNotice('已连接引脚并重建网络表');
}

function setComponentText(field: 'ref' | 'value', event: Event): void {
  const component = selectedComponent.value;
  if (!component) return;
  const value = (event.target as HTMLInputElement | null)?.value.trim() || component[field];
  commit({
    ...document.value,
    components: document.value.components.map((item) => item.id === component.id
      ? { ...item, [field]: value.slice(0, 60) }
      : item),
  });
}

function deleteSelection(): void {
  if (selectedWireId.value) {
    const id = selectedWireId.value;
    selectedWireId.value = '';
    commit(removeSchematicWire(document.value, id));
    showNotice('已删除导线');
    return;
  }
  if (selectedComponentId.value) {
    const id = selectedComponentId.value;
    selectedComponentId.value = '';
    commit(removeSchematicComponent(document.value, id));
    showNotice('已删除器件及相连导线');
  }
}

function undo(): void {
  const previous = undoStack.value.at(-1);
  if (!previous) return;
  redoStack.value = [...redoStack.value, cloneSchematicDocument(document.value)];
  undoStack.value = undoStack.value.slice(0, -1);
  document.value = cloneSchematicDocument(previous);
  clearSelection();
}

function redo(): void {
  const next = redoStack.value.at(-1);
  if (!next) return;
  undoStack.value = [...undoStack.value, cloneSchematicDocument(document.value)];
  redoStack.value = redoStack.value.slice(0, -1);
  document.value = cloneSchematicDocument(next);
  clearSelection();
}

function fit(): void {
  canvasRef.value?.fit();
}

function focusCheck(check: SchematicCheck): void {
  focusedComponentIds.value = check.componentIds?.slice() || check.netIds?.flatMap((netId) => (
    nets.value.find((net) => net.id === netId)?.pins.map((pin) => pin.componentId) || []
  )) || [];
  if (!focusedComponentIds.value.length) showNotice(check.detail);
}

function focusAiIssue(issue: SchematicAiIssue): void {
  focusedComponentIds.value = (issue.componentRefs || [])
    .map((ref) => document.value.components.find((component) => component.ref === ref)?.id || '')
    .filter(Boolean);
  showNotice(focusedComponentIds.value.length ? '已在原理图中定位相关器件' : issue.evidence);
}

function downloadNetlist(): void {
  const blob = new Blob([schematicNetlistText(document.value)], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = url;
  anchor.download = `${(document.value.title || 'schematic').replace(/[\\/:*?"<>|]+/g, '-')}.net.txt`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
  showNotice('已导出可读网络表');
}

function syncToPcb(): void {
  if (errorCount.value) {
    showNotice(`先处理 ${errorCount.value} 个原理图错误，再同步到 PCB`);
    return;
  }
  try {
    const board = schematicToBoardProject(document.value);
    localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify(board));
    emit('open-board');
    showNotice('已把当前网络表和器件转换到 PCB 原型布局');
  } catch (error) {
    showNotice(`同步 PCB 失败：${(error as Error).message}`);
  }
}

function buildAiPrompt(): string {
  const components = document.value.components.map((component) => ({
    ref: component.ref,
    type: component.kind,
    name: component.name,
    value: component.value,
    voltageV: component.voltageV,
    maxCurrentA: component.maxCurrentA,
    properties: component.properties,
  }));
  const netlist = nets.value.map((net) => ({
    label: net.label,
    category: net.category,
    voltageV: net.voltageV,
    pins: net.pins.map((pin) => `${pin.ref}.${pin.pinLabel}`),
  }));
  const erc = checks.value.map((check) => ({
    label: check.label,
    status: check.status,
    detail: check.detail,
  }));
  return JSON.stringify({
    title: document.value.title,
    components,
    nets: netlist,
    deterministicErc: erc,
    constraints: [
      '只依据给定网络图、器件参数和 ERC 证据判断，不猜测不存在的数据手册条件',
      '不把 220V/市电负载画入板内；强电仅作为板外认证模块边界',
      '缺少引脚耐压、电流或具体型号时标记为待确认，不伪造确定结论',
    ],
  });
}

function parseAiReview(content: string): SchematicAiReview {
  const cleaned = content.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI 未返回可解析 JSON');
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
    summary?: unknown;
    issues?: unknown;
  };
  const issues: SchematicAiIssue[] = [];
  for (const raw of Array.isArray(parsed.issues) ? parsed.issues.slice(0, 30) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const severity = item.severity === 'error' || item.severity === 'warn' ? item.severity : 'info';
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 100) : '';
    const evidence = typeof item.evidence === 'string' ? item.evidence.trim().slice(0, 400) : '';
    const suggestion = typeof item.suggestion === 'string' ? item.suggestion.trim().slice(0, 400) : '';
    if (!title || !evidence || !suggestion) continue;
    issues.push({
      severity,
      title,
      evidence,
      suggestion,
      componentRefs: Array.isArray(item.componentRefs)
        ? item.componentRefs.map(String).slice(0, 8)
        : [],
      netLabels: Array.isArray(item.netLabels)
        ? item.netLabels.map(String).slice(0, 8)
        : [],
    });
  }
  return {
    summary: typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim().slice(0, 600)
      : `AI 复核完成，共给出 ${issues.length} 项建议。`,
    issues,
  };
}

async function runAiReview(): Promise<void> {
  if (aiBusy.value) return;
  aiBusy.value = true;
  aiError.value = '';
  resultTab.value = 'ai';
  try {
    const { usePlatformStore } = await import('../../stores/platform');
    const platformStore = usePlatformStore();
    await platformStore.ensurePlatforms();
    const platform = platformStore.platforms.find((item) => item.llmEnabled && item.status === 'healthy')
      || platformStore.platforms.find((item) => item.llmEnabled);
    if (!platform) throw new Error('未配置可用 LLM 平台');
    await platformStore.ensureModels();
    const model = platformStore.models.find((item) => item.platformId === platform.id && item.type === 'llm')
      || platformStore.models.find((item) => item.platformId === platform.id);
    if (!model) throw new Error('当前平台没有可用文本模型');
    const result = await apiFetch<any>('/api/llm/chat/completions', {
      method: 'POST',
      body: JSON.stringify({
        platformId: platform.id,
        payload: {
          model: model.id,
          stream: false,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content: [
                '你是电子电路原理图复核工程师。只输出一个 JSON 对象，不要 markdown、不要解释。',
                '格式：{"summary":"一句话结论","issues":[{"severity":"error|warn|info","title":"问题","evidence":"来自给定网络图或ERC的具体证据","suggestion":"可执行建议","componentRefs":["U1"],"netLabels":["5V"]}]}。',
                '确定性 ERC 已经完成；你只补充外围电路、保护、退耦、电平、接口、上拉、上电状态和资料缺口。',
                '不得虚构器件型号、数据手册参数或安全签核；无法确认时写“待确认”。',
              ].join('\n'),
            },
            { role: 'user', content: buildAiPrompt() },
          ],
        },
      }),
    });
    if (!('data' in result)) throw new Error(result.error || 'AI 请求失败');
    const content = result.data?.choices?.[0]?.message?.content;
    if (!content) throw new Error('AI 返回为空');
    aiReview.value = parseAiReview(String(content));
    showNotice(`AI 复核完成：${aiReview.value.issues.length} 项建议`);
  } catch (error) {
    aiError.value = error instanceof Error ? error.message : 'AI 复核失败';
  } finally {
    aiBusy.value = false;
  }
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(document.value));
  } catch { /* ignore */ }
}

function restore(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = normalizeSchematicDocument(JSON.parse(raw));
    if (parsed && parsed.components.length) document.value = parsed;
  } catch { /* ignore */ }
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
  if (event.key === 'w') activeTool.value = 'wire';
  else if (event.key === 'v' || event.key === 'Escape') activeTool.value = 'select';
  else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    deleteSelection();
  }
}

watch(document, () => {
  if (hydrating.value) return;
  persist();
  aiReview.value = null;
  aiError.value = '';
}, { deep: true });

watch(
  () => [
    document.value.title,
    document.value.components.length,
    nets.value.length,
    errorCount.value,
    warningCount.value,
  ],
  () => {
    emit('summary', {
      tab: 'board',
      title: document.value.title,
      ready: errorCount.value === 0,
      stats: `${document.value.components.length} 器件 · ${nets.value.length} 网络 · ${errorCount.value} ERC 错误`,
      detail: errorCount.value
        ? `有 ${errorCount.value} 个电气规则错误，先修复再同步 PCB`
        : '原理图 ERC 通过；可生成可读网表并同步到 PCB 原型',
    });
  },
  { immediate: true },
);

watch(aiContext, (context) => emit('ai-context', context), { immediate: true });

onMounted(() => {
  restore();
  hydrating.value = false;
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('pointerup', finishMove);
});

onBeforeUnmount(() => {
  if (noticeTimer) clearTimeout(noticeTimer);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('pointerup', finishMove);
});

defineExpose({ fit, runAiReview });
</script>

<style scoped>
.ess-layout {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: 252px minmax(0, 1fr);
  overflow: hidden;
  color: var(--color-text);
  background: var(--surface-canvas);
}

.ess-side {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-right: 1px solid var(--color-border);
  background: var(--color-surface);
}

.ess-side-head {
  min-height: 49px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px 8px 13px;
  border-bottom: 1px solid var(--color-border);
}

.ess-side-head strong,
.ess-side-head span { display: block; }
.ess-side-head strong { font-size: 12px; }
.ess-side-head span { margin-top: 2px; color: var(--color-text-tertiary); font-size: 8px; }

.ess-side-head button,
.ess-section-title button {
  width: 27px;
  height: 27px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 4px;
  color: var(--color-text-tertiary);
  background: transparent;
  cursor: pointer;
}

.ess-side-head button:hover { color: var(--color-primary); background: var(--color-bg); }

.ess-side-scroll {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
}

.ess-section {
  padding: 11px 12px;
  border-bottom: 1px solid var(--color-border);
}

.ess-section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.ess-section-title span { min-width: 0; overflow: hidden; color: var(--color-text); font-size: 10px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.ess-section-title small { color: var(--color-text-tertiary); font-size: 8px; }
.ess-section-title button { color: var(--color-danger); }

.ess-template-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}

.ess-template-row button {
  min-width: 0;
  min-height: 56px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px;
  border: 1px solid var(--color-border);
  border-radius: 5px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  text-align: left;
  cursor: pointer;
}

.ess-template-row button > span { min-width: 0; }
.ess-template-row strong,
.ess-template-row small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ess-template-row strong { color: var(--color-text); font-size: 9px; }
.ess-template-row small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 7px; }
.ess-template-row button.active { border-color: var(--color-primary); color: var(--color-primary); background: var(--color-primary-soft); }

.ess-search {
  min-height: 31px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  color: var(--color-text-tertiary);
  background: var(--color-bg);
}

.ess-search:focus-within { border-color: var(--color-primary); box-shadow: 0 0 0 2px var(--color-primary-ring); }
.ess-search input { min-width: 0; flex: 1; border: 0; outline: none; color: var(--color-text); background: transparent; font-size: 9px; }

.ess-symbol-grid {
  display: grid;
  gap: 4px;
  margin-top: 7px;
}

.ess-symbol-grid button {
  min-width: 0;
  min-height: 38px;
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) 18px;
  align-items: center;
  gap: 6px;
  padding: 4px 5px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.ess-symbol-grid button:hover { border-color: var(--color-primary-ring); background: var(--color-primary-soft); }
.ess-symbol-grid button > span {
  width: 25px;
  height: 25px;
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--symbol-color) 42%, var(--color-border));
  border-radius: 4px;
  color: var(--symbol-color);
  background: color-mix(in srgb, var(--symbol-color) 9%, var(--color-bg));
  font: 700 8px/1 var(--font-mono);
}

.ess-symbol-grid div { min-width: 0; }
.ess-symbol-grid strong,
.ess-symbol-grid small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ess-symbol-grid strong { color: var(--color-text); font-size: 9px; }
.ess-symbol-grid small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 7px; }

.ess-property-grid {
  display: grid;
  grid-template-columns: 0.7fr 1.3fr;
  gap: 5px;
}

.ess-property-grid label { min-width: 0; display: grid; gap: 3px; }
.ess-property-grid span { color: var(--color-text-tertiary); font-size: 8px; }
.ess-property-grid input {
  min-width: 0;
  width: 100%;
  height: 29px;
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  outline: none;
  color: var(--color-text);
  background: var(--color-bg);
  font-size: 9px;
}
.ess-property-grid input:focus { border-color: var(--color-primary); }

.ess-pin-list { display: grid; gap: 3px; margin-top: 8px; }
.ess-pin-list > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 6px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: var(--color-bg);
}
.ess-pin-list span,
.ess-pin-list strong,
.ess-pin-list small { display: block; }
.ess-pin-list strong { font: 700 8px/1.2 var(--font-mono); }
.ess-pin-list small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 7px; }
.ess-pin-list em {
  max-width: 90px;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 8px;
  font-style: normal;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ess-pin-list em.connected { color: var(--color-success); }

.ess-main {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(260px, 1fr) 190px;
  gap: 7px;
  padding: 7px;
  overflow: hidden;
  background: var(--surface-canvas);
}

.ess-toolbar {
  min-height: 42px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 7px;
  overflow-x: auto;
  border: 1px solid var(--color-border);
  border-radius: 5px;
  background: var(--color-surface);
  scrollbar-width: none;
}

.ess-toolbar::-webkit-scrollbar { display: none; }
.ess-tool-group { display: inline-flex; align-items: center; gap: 2px; flex: none; }
.ess-toolbar-spacer { min-width: 4px; flex: 1; }
.ess-divider { width: 1px; height: 22px; flex: none; background: var(--color-border); }

.ess-tool-group button {
  min-width: 29px;
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 4px;
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 8px;
  white-space: nowrap;
  cursor: pointer;
}

.ess-tool-group button:hover:not(:disabled) { color: var(--color-text); border-color: var(--color-border); background: var(--color-bg); }
.ess-tool-group button.active { color: var(--color-primary); border-color: var(--color-primary-ring); background: var(--color-primary-soft); }
.ess-tool-group button:disabled { opacity: 0.32; cursor: not-allowed; }
.ess-tool-group button.is-danger:hover:not(:disabled) { color: var(--color-danger); }
.ess-tool-group .ess-ai-button { color: #fff; border-color: var(--color-primary); background: var(--color-primary); font-weight: 650; }
.ess-tool-group .ess-ai-button:hover:not(:disabled) { color: #fff; background: var(--color-primary-dark); }

.ess-tool-status { display: inline-flex; gap: 7px; color: var(--color-text-tertiary); font-size: 8px; white-space: nowrap; }
.ess-tool-status > span { display: inline-flex; align-items: center; gap: 4px; }
.ess-tool-status i { width: 6px; height: 6px; border-radius: 50%; background: var(--color-success); }
.ess-tool-status span.error { color: var(--color-danger); }
.ess-tool-status span.error i { background: var(--color-danger); }
.ess-tool-status span.warn { color: var(--color-warning); }
.ess-tool-status span.warn i { background: var(--color-warning); }
.ess-tool-status strong { color: var(--color-text-secondary); font: 8px/1 var(--font-mono); }

.ess-stage {
  position: relative;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: #f3f1ea;
}

.ess-stage > :first-child { position: absolute; inset: 0; }

.ess-stage-badge,
.ess-net-legend {
  position: absolute;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 8px;
  border: 1px solid rgba(65, 91, 91, 0.16);
  border-radius: 4px;
  color: #637679;
  background: rgba(250, 248, 242, 0.88);
  box-shadow: 0 3px 10px rgba(40, 62, 61, 0.08);
  backdrop-filter: blur(8px);
  pointer-events: none;
}

.ess-stage-badge { top: 10px; left: 10px; }
.ess-stage-badge span { font-size: 8px; }
.ess-stage-badge strong { color: #2e4447; font-size: 10px; }

.ess-net-legend {
  top: 10px;
  right: 10px;
  bottom: auto;
  left: auto;
  max-width: calc(100% - 260px);
  overflow: hidden;
  font-size: 8px;
  white-space: nowrap;
}
.ess-net-legend span { display: inline-flex; align-items: center; gap: 3px; }
.ess-net-legend i { width: 8px; height: 2px; border-radius: 2px; }

.ess-results {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface);
}

.ess-result-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 35px;
  padding: 4px 6px 0;
  border-bottom: 1px solid var(--color-border);
}

.ess-result-tabs button {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border: 0;
  border-bottom: 2px solid transparent;
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 9px;
  cursor: pointer;
}

.ess-result-tabs button.active { color: var(--color-primary); border-bottom-color: var(--color-primary); font-weight: 650; }
.ess-result-tabs em {
  min-width: 17px;
  padding: 1px 4px;
  border-radius: 99px;
  color: var(--color-text-tertiary);
  background: var(--color-bg);
  font-size: 7px;
  font-style: normal;
  text-align: center;
}

.ess-check-list,
.ess-ai-panel {
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
}

.ess-check-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  gap: 1px;
  padding: 5px;
  background: var(--color-border);
}

.ess-check-list button {
  min-width: 0;
  min-height: 54px;
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) auto;
  align-items: start;
  gap: 6px;
  padding: 7px;
  border: 0;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.ess-check-list button:hover { background: var(--color-bg); }
.ess-check-list button.is-pass > svg { color: var(--color-success); }
.ess-check-list button.is-warn > svg { color: var(--color-warning); }
.ess-check-list button.is-error > svg { color: var(--color-danger); }
.ess-check-list span,
.ess-check-list strong,
.ess-check-list small { display: block; min-width: 0; }
.ess-check-list strong { color: var(--color-text); font-size: 9px; }
.ess-check-list small {
  display: -webkit-box;
  margin-top: 2px;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.ess-check-list em { color: var(--color-text-tertiary); font-size: 8px; font-style: normal; white-space: nowrap; }

.ess-ai-panel { padding: 8px 10px 12px; }
.ess-ai-empty {
  min-height: 112px;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 5px;
  color: var(--color-text-tertiary);
  text-align: center;
}
.ess-ai-empty strong { color: var(--color-text); font-size: 10px; }
.ess-ai-empty span { max-width: 390px; font-size: 8px; line-height: 1.45; }
.ess-ai-empty button {
  min-height: 29px;
  margin-top: 2px;
  padding: 0 10px;
  border: 1px solid var(--color-primary);
  border-radius: 4px;
  color: #fff;
  background: var(--color-primary);
  font-size: 9px;
  cursor: pointer;
}

.ess-ai-message {
  min-height: 100px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  color: var(--color-primary);
}
.ess-ai-message.is-error { color: var(--color-danger); }
.ess-ai-message strong,
.ess-ai-message small { display: block; }
.ess-ai-message strong { color: var(--color-text); font-size: 10px; }
.ess-ai-message small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 8px; }
.ess-spinner {
  width: 17px;
  height: 17px;
  border: 2px solid var(--color-border);
  border-top-color: var(--color-primary);
  border-radius: 50%;
  animation: ess-spin 750ms linear infinite;
}

.ess-ai-content > p {
  margin: 0 0 7px;
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.5;
}

.ess-ai-clean {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px;
  border: 1px solid color-mix(in srgb, var(--color-success) 28%, var(--color-border));
  border-radius: 5px;
  color: var(--color-success);
  background: color-mix(in srgb, var(--color-success) 6%, var(--color-bg));
  font-size: 9px;
}

.ess-ai-issue {
  width: 100%;
  display: grid;
  grid-template-columns: 17px minmax(0, 1fr);
  align-items: start;
  gap: 6px;
  margin-top: 5px;
  padding: 7px 8px;
  border: 1px solid var(--color-border);
  border-radius: 5px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  text-align: left;
  cursor: pointer;
}
.ess-ai-issue:hover { border-color: var(--color-primary-ring); }
.ess-ai-issue.is-error > svg { color: var(--color-danger); }
.ess-ai-issue.is-warn > svg { color: var(--color-warning); }
.ess-ai-issue.is-info > svg { color: var(--color-primary); }
.ess-ai-issue span,
.ess-ai-issue strong,
.ess-ai-issue small,
.ess-ai-issue em { display: block; }
.ess-ai-issue strong { color: var(--color-text); font-size: 9px; }
.ess-ai-issue small { margin-top: 2px; color: var(--color-text-secondary); font-size: 8px; line-height: 1.4; }
.ess-ai-issue em { margin-top: 2px; color: var(--color-text-tertiary); font-size: 8px; font-style: normal; line-height: 1.4; }

.ess-notice {
  position: absolute;
  z-index: 30;
  left: 50%;
  bottom: 14px;
  max-width: min(500px, calc(100% - 28px));
  padding: 8px 12px;
  border: 1px solid var(--color-primary-ring);
  border-radius: 5px;
  color: var(--color-text);
  background: color-mix(in srgb, var(--color-surface) 94%, transparent);
  box-shadow: var(--shadow-2);
  font-size: 9px;
  transform: translateX(-50%);
  backdrop-filter: blur(10px);
}

.ess-notice-enter-active,
.ess-notice-leave-active { transition: opacity 150ms ease, transform 150ms ease; }
.ess-notice-enter-from,
.ess-notice-leave-to { opacity: 0; transform: translate(-50%, 7px); }

@keyframes ess-spin { to { transform: rotate(360deg); } }

@media (max-width: 1120px) {
  .ess-layout { grid-template-columns: 220px minmax(0, 1fr); }
  .ess-toolbar button span { display: none; }
  .ess-tool-status { display: none; }
}

@media (max-width: 860px) {
  .ess-layout { grid-template-columns: minmax(0, 1fr); }
  .ess-side { display: none; }
  .ess-main { grid-template-rows: auto minmax(300px, 1fr) 170px; }
  .ess-check-list { grid-template-columns: 1fr; }
}
</style>
