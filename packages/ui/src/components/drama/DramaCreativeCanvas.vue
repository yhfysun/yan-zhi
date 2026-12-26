<script setup lang="ts">
import {
  computed,
  markRaw,
  nextTick,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import {
  VueFlow,
  useVueFlow,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeTypesObject,
} from '@vue-flow/core';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/core/dist/theme-default.css';
import {
  ArrowLeft,
  Camera,
  Clapperboard,
  FileText,
  Image,
  Layers,
  Play,
  Plus,
  Sparkles,
  Upload,
  Video,
} from 'lucide-vue-next';
import {
  DRAMA_CANVAS_NODE_META,
  buildDramaShotPrompt,
  createDefaultDramaCanvas,
  describeDramaCameraSpec,
  dramaCameraSpecForShot,
  normalizeDramaCameraSpec,
  normalizeDramaCreativeCanvas,
  normalizeDramaProject,
  resolveDramaEngine,
  topologicalDramaCanvasOrder,
  type DramaCanvasNode,
  type DramaCanvasNodeType,
  type DramaCreativeCanvasState,
  type DramaExternalRenderTask,
  type DramaImageDerivation,
  type DramaImageProcessModel,
  type DramaImageOperation,
  type DramaMediaReference,
  type DramaProject,
  type DramaShot,
} from '@yan-zhi/shared';
import { useSkillStore } from '../../stores/skill';
import { usePlatformStore } from '../../stores/platform';
import { API_BASE, withMediaAuthQuery } from '../../api/client';
import DramaCanvasNodeCard from './DramaCanvasNode.vue';
import DramaCameraControl from './DramaCameraControl.vue';
import DramaRegionPicker from './DramaRegionPicker.vue';
import VoiceInputButton from '../common/VoiceInputButton.vue';
import { recipeContract } from './dramaLibtvUi';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';

const props = defineProps<{
  project: DramaProject;
  libtv: DramaLibtvChannel;
  shotId?: string;
}>();
const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'patch-canvas', canvas: DramaCreativeCanvasState): void;
  (event: 'image-derived', payload: { shotId: string; derivation: DramaImageDerivation; reference?: DramaMediaReference }): void;
  (event: 'patch-shot', payload: { shotId: string; patch: Partial<DramaShot> }): void;
  (event: 'notify', message: string): void;
}>();

const NODE_TYPES = Object.keys(DRAMA_CANVAS_NODE_META) as DramaCanvasNodeType[];
interface DramaCanvasFlowData {
  node: DramaCanvasNode;
}
type DramaFlowNode = Node<DramaCanvasFlowData>;

const nodeTypes = Object.fromEntries(
  NODE_TYPES.map((type) => [type, markRaw(DramaCanvasNodeCard)]),
) as unknown as NodeTypesObject;
const { zoomIn, zoomOut, fitView } = useVueFlow();
const skillStore = useSkillStore();
const platformStore = usePlatformStore();

const projectShots = computed(() => props.project.episodes.flatMap((episode) => episode.shots));
const currentShot = computed<DramaShot | undefined>(() => (
  projectShots.value.find((shot) => shot.id === props.shotId)
  || projectShots.value.find((shot) => shot.id === props.project.selectedShotId)
  || projectShots.value[0]
));
function initialCanvas(): DramaCreativeCanvasState {
  const saved = normalizeDramaCreativeCanvas(props.project.creativeCanvas);
  if (saved) return saved;
  const created = createDefaultDramaCanvas(currentShot.value?.id);
  const cameraNode = created.nodes.find((node) => node.id === 'camera-1');
  if (cameraNode && currentShot.value) {
    cameraNode.config = {
      ...cameraNode.config,
      camera: dramaCameraSpecForShot(currentShot.value),
    };
  }
  return created;
}

const canvas = ref<DramaCreativeCanvasState>(initialCanvas());
const vfNodes = shallowRef<DramaFlowNode[]>([]);
const vfEdges = shallowRef<Edge[]>([]);
const selectedNodeId = ref('');
const busy = ref(false);
const imageModels = ref<DramaImageProcessModel[]>([]);
const canvasBrief = ref('');
const buildingCanvas = ref(false);

const selectedNode = computed(() => canvas.value.nodes.find((node) => node.id === selectedNodeId.value));
const selectedConfig = computed<Record<string, unknown>>(() => selectedNode.value?.config || {});
const videoSkills = computed(() => skillStore.skills
  .filter((skill) => skill.enabled !== false)
  .filter((skill) => (
    skill.category === '影视创作'
    || skill.id.startsWith('skill_video_')
    || /导演|分镜|广告|验收|镜头|长镜头/.test(`${skill.name} ${skill.description}`)
  ))
  .slice(0, 24));
const inputCandidates = computed(() => [
  ...canvas.value.nodes
    .filter((node) => node.type === 'input' || node.type === 'image-process')
    .map((node) => ({ id: node.id, label: node.label, file: resolveNodeFile(node) }))
    .filter((item) => !!item.file),
  ...(currentShot.value?.references || [])
    .filter((reference) => reference.file)
    .map((reference) => ({ id: `shot:${reference.id}`, label: reference.label, file: reference.file || '' })),
]);
const videoModels = computed(() => platformStore.models
  .filter((model) => model.enabled && model.visible !== false && model.type === 'video')
  .filter((model) => !!platformStore.platforms.find((platform) => platform.id === model.platformId)));
const selectedImagePreviewUrl = computed(() => {
  const node = selectedNode.value;
  if (!node || node.type !== 'image-process') return '';
  const file = sourceFileForNode(node);
  return file ? withMediaAuthQuery(`${API_BASE}/drama/image?path=${encodeURIComponent(file)}`) : '';
});

function selectedTypeIcon(type: DramaCanvasNodeType) {
  return {
    input: Upload,
    skill: Sparkles,
    script: FileText,
    camera: Camera,
    'image-process': Image,
    'video-generate': Video,
    review: Clapperboard,
    output: Layers,
  }[type];
}

function applyCanvasToFlow(): void {
  vfNodes.value = canvas.value.nodes.map((node) => {
    const data: DramaCanvasFlowData = {
      node: { ...node, config: { ...node.config } } as DramaCanvasNode,
    };
    return {
      id: node.id,
      type: node.type,
      position: { ...node.position },
      data,
    } as DramaFlowNode;
  });
  vfEdges.value = canvas.value.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
  }));
}

function persist(): void {
  canvas.value = {
    nodes: canvas.value.nodes,
    edges: canvas.value.edges,
    updatedAt: Date.now(),
  };
  emit('patch-canvas', canvas.value);
}

function updateNode(nodeId: string, patch: Partial<DramaCanvasNode>): void {
  canvas.value.nodes = canvas.value.nodes.map((node) => (
    node.id === nodeId ? { ...node, ...patch } : node
  ));
  applyCanvasToFlow();
  persist();
}

function updateConfig(nodeId: string, patch: Record<string, unknown>): void {
  const node = canvas.value.nodes.find((item) => item.id === nodeId);
  if (!node) return;
  updateNode(nodeId, { config: { ...node.config, ...patch } });
}

function onNodesChange(changes: NodeChange[]): void {
  const relevant = changes.some((change) => (
    change.type === 'remove'
    || change.type === 'add'
    || (change.type === 'position' && !change.dragging)
  ));
  if (!relevant) return;
  const positions = new Map(vfNodes.value.map((node) => [node.id, node.position]));
  canvas.value.nodes = canvas.value.nodes
    .filter((node) => positions.has(node.id))
    .map((node) => ({ ...node, position: { ...positions.get(node.id)! } }));
  for (const flowNode of vfNodes.value) {
    if (canvas.value.nodes.some((node) => node.id === flowNode.id)) continue;
    const original = flowNode.data?.node as DramaCanvasNode | undefined;
    if (original) canvas.value.nodes.push({ ...original, position: { ...flowNode.position } });
  }
  persist();
}

function onEdgesChange(changes: EdgeChange[]): void {
  if (!changes.some((change) => change.type === 'add' || change.type === 'remove')) return;
  const nextEdges = vfEdges.value.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
  }));
  const candidate = { nodes: canvas.value.nodes, edges: nextEdges };
  try {
    topologicalDramaCanvasOrder(candidate);
    canvas.value.edges = nextEdges;
    persist();
  } catch (error) {
    emit('notify', error instanceof Error ? error.message : '画布连线无效');
    applyCanvasToFlow();
  }
}

function addNode(type: DramaCanvasNodeType): void {
  const id = `${type}-${Date.now().toString(36)}`;
  const config: Record<string, unknown> = type === 'skill'
    ? { skillIds: [] }
    : type === 'camera'
      ? { camera: currentShot.value ? dramaCameraSpecForShot(currentShot.value) : normalizeDramaCameraSpec({}) }
      : type === 'image-process'
        ? {
          operation: 'remove-background',
          referenceRole: 'scene',
          rightsConfirmed: false,
          region: { x: 0.35, y: 0.35, width: 0.3, height: 0.3 },
        }
        : type === 'video-generate'
          ? { shotId: currentShot.value?.id || '' }
          : {};
  const index = canvas.value.nodes.length;
  const node: DramaCanvasNode = {
    id,
    type,
    label: DRAMA_CANVAS_NODE_META[type].label,
    position: { x: 80 + (index % 4) * 220, y: 80 + Math.floor(index / 4) * 150 },
    config,
    status: 'idle',
  };
  canvas.value.nodes = [...canvas.value.nodes, node];
  selectedNodeId.value = id;
  applyCanvasToFlow();
  persist();
}

function removeSelected(): void {
  const node = selectedNode.value;
  if (!node) return;
  canvas.value.nodes = canvas.value.nodes.filter((item) => item.id !== node.id);
  canvas.value.edges = canvas.value.edges.filter((edge) => edge.source !== node.id && edge.target !== node.id);
  selectedNodeId.value = '';
  applyCanvasToFlow();
  persist();
}

function upstreamNodes(nodeId: string, visited = new Set<string>()): DramaCanvasNode[] {
  if (visited.has(nodeId)) return [];
  visited.add(nodeId);
  const out: DramaCanvasNode[] = [];
  for (const edge of canvas.value.edges) {
    if (edge.target !== nodeId) continue;
    const source = canvas.value.nodes.find((node) => node.id === edge.source);
    if (!source) continue;
    out.push(source, ...upstreamNodes(source.id, visited));
  }
  return out;
}

function resolveNodeFile(node: DramaCanvasNode, visited = new Set<string>()): string {
  if (visited.has(node.id)) return '';
  visited.add(node.id);
  const selected = String(node.config.sourceNodeId || '');
  if (selected.startsWith('shot:')) {
    const ref = currentShot.value?.references?.find((item) => item.id === selected.slice(5));
    if (ref?.file) return ref.file;
  }
  if (selected) {
    const source = canvas.value.nodes.find((item) => item.id === selected);
    const resolved = source ? resolveNodeFile(source, visited) : '';
    if (resolved) return resolved;
  }
  const manual = typeof node.config.inputFile === 'string' ? node.config.inputFile.trim() : '';
  if (node.type === 'input' && manual) return manual;
  if (typeof node.output?.file === 'string' && node.output.file) return node.output.file;
  if (manual) return manual;
  return '';
}

function sourceFileForNode(node: DramaCanvasNode): string {
  const direct = resolveNodeFile(node);
  if (direct) return direct;
  const upstreamFile = upstreamNodes(node.id)
    .filter((item) => item.type === 'input' || item.type === 'image-process')
    .map((item) => resolveNodeFile(item))
    .find(Boolean);
  if (upstreamFile) return upstreamFile;
  return currentShot.value?.references?.find((item) => item.file)?.file || '';
}

function platformLabel(platformId: string): string {
  return platformStore.platforms.find((item) => item.id === platformId)?.name || platformId;
}

function candidateFile(key: string): string {
  const hit = inputCandidates.value.find((item) => item.id === key);
  if (hit?.file) return hit.file;
  const node = canvas.value.nodes.find((item) => item.id === key);
  return node ? resolveNodeFile(node) : '';
}

function effectiveVideoProvider(node: DramaCanvasNode): 'api' | 'external' {
  const explicit = String(node.config.provider || '').trim();
  if (explicit === 'api' || explicit === 'external') return explicit;
  const proposal = props.project.proposals.find((item) => item.id === props.project.selectedProposalId)
    || props.project.proposals[0];
  const engine = resolveDramaEngine(proposal?.recipe).engine;
  return engine === 'libtv' || engine === 'happywan' ? 'external' : 'api';
}

function selectedVideoModelKey(): string {
  const platformId = configText('platformId');
  const model = configText('model');
  return platformId && model ? `${platformId}::${model}` : '';
}

function setSelectedVideoModelKey(value: string): void {
  if (!selectedNode.value) return;
  if (!value) {
    updateConfig(selectedNode.value.id, { platformId: '', model: '' });
    return;
  }
  const splitAt = value.indexOf('::');
  if (splitAt <= 0) return;
  updateConfig(selectedNode.value.id, {
    platformId: value.slice(0, splitAt),
    model: value.slice(splitAt + 2),
  });
}

function frameSourceFile(
  node: DramaCanvasNode,
  shot: DramaShot,
  upstream: DramaCanvasNode[],
  key: 'firstFrameSource' | 'lastFrameSource',
  role: 'first-frame' | 'last-frame',
): string {
  const explicit = String(node.config[key] || '').trim();
  if (explicit === '__none__') return '';
  if (explicit) return candidateFile(explicit);
  const typed = upstream.find((item) => (
    item.type === 'image-process'
    && String(item.config.referenceRole || '') === role
    && !!resolveNodeFile(item)
  ));
  if (typed) return resolveNodeFile(typed);
  if (role === 'first-frame') {
    const imageNode = upstream.find((item) => item.type === 'image-process' && !!resolveNodeFile(item));
    if (imageNode) return resolveNodeFile(imageNode);
    const inputNode = upstream.find((item) => item.type === 'input' && !!resolveNodeFile(item));
    if (inputNode) return resolveNodeFile(inputNode);
  }
  return shot.references?.find((item) => item.role === role)?.file || '';
}

function upgradeSourceOutputId(nodeId: string): string {
  const id = String(nodeId || '').trim();
  if (!id) return '';
  const source = canvas.value.nodes.find((item) => item.id === id);
  const outputId = source?.output?.outputId;
  return typeof outputId === 'string' ? outputId : '';
}

function configNumber(key: string, fallback: number): number {
  const value = Number(selectedConfig.value[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function setNumberField(key: string, raw: string): void {
  if (!selectedNode.value) return;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return;
  updateConfig(selectedNode.value.id, { [key]: value });
}

async function runImageNode(node: DramaCanvasNode): Promise<boolean> {
  if (!currentShot.value) {
    updateNode(node.id, { status: 'error', error: '没有当前镜头' });
    return false;
  }
  const sourceFile = sourceFileForNode(node);
  if (!sourceFile) {
    updateNode(node.id, { status: 'error', error: '缺少源图片' });
    return false;
  }
  updateNode(node.id, { status: 'running', error: undefined });
  try {
    const operation = String(node.config.operation || 'remove-background') as DramaImageOperation;
    if ((operation === 'erase-region' || operation === 'ai-region-edit') && node.config.rightsConfirmed !== true) {
      updateNode(node.id, { status: 'error', error: '局部修复 / AI 重绘前请确认你拥有处理该素材的权利' });
      return false;
    }
    if (operation === 'ai-region-edit' && !String(node.config.prompt || '').trim()) {
      updateNode(node.id, { status: 'error', error: 'AI 局部重绘需要填写修改要求，可直接圈选后按住空格说话' });
      return false;
    }
    const result = await props.libtv.callDramaProject<{
      derivation: DramaImageDerivation;
      reference?: DramaMediaReference;
    }>({
      op: 'image_process',
      projectId: props.project.id,
      shotId: currentShot.value.id,
      sourceFile,
      ...(String(node.config.sourceNodeId || '').startsWith('shot:')
        ? { sourceReferenceId: String(node.config.sourceNodeId).slice(5) }
        : {}),
      operation,
      ...(node.config.modelId ? { modelId: String(node.config.modelId) } : {}),
      ...(operation === 'erase-region' || operation === 'ai-region-edit' ? { region: node.config.region } : {}),
      ...(operation === 'ai-region-edit' ? { prompt: String(node.config.prompt || '').trim() } : {}),
      rightsConfirmed: node.config.rightsConfirmed === true,
      ...(node.config.referenceRole ? { referenceRole: String(node.config.referenceRole) } : {}),
    });
    const primary = result.derivation.derivedFiles[0];
    updateNode(node.id, {
      status: 'done',
      output: {
        file: primary?.file || '',
        files: result.derivation.derivedFiles,
        derivationId: result.derivation.id,
      },
    });
    emit('image-derived', {
      shotId: currentShot.value.id,
      derivation: result.derivation,
      ...(result.reference ? { reference: result.reference } : {}),
    });
    return true;
  } catch (error) {
    updateNode(node.id, {
      status: 'error',
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

async function runApiVideoNode(
  node: DramaCanvasNode,
  shot: DramaShot,
  prompt: string,
  upstream: DramaCanvasNode[],
): Promise<boolean> {
  const videoEngine = String(node.config.videoEngine || 'cloud').trim().toLowerCase() === 'comfyui'
    ? 'comfyui'
    : 'cloud';
  const firstFrame = frameSourceFile(node, shot, upstream, 'firstFrameSource', 'first-frame');
  const lastFrame = frameSourceFile(node, shot, upstream, 'lastFrameSource', 'last-frame');
  const firstFrameChoice = String(node.config.firstFrameSource || '').trim();
  if (!firstFrame && firstFrameChoice !== '__none__' && upstream.some((item) => item.type === 'image-process')) {
    updateNode(node.id, {
      status: 'error',
      error: '上游图片处理节点还没有产出图片：请先运行准备步骤；不需要首帧时请把「首帧来源」改为不使用首帧',
    });
    return false;
  }
  if (videoEngine === 'comfyui' && !firstFrame) {
    updateNode(node.id, {
      status: 'error',
      error: '本机 ComfyUI 图生视频需要首帧：请在上游接图片节点，或在节点属性里选择首帧来源',
    });
    return false;
  }
  const upgradeFromNodeId = String(node.config.upgradeFromNodeId || '').trim();
  const upgradeFromOutputId = upgradeSourceOutputId(upgradeFromNodeId);
  if (upgradeFromNodeId && !upgradeFromOutputId) {
    const source = canvas.value.nodes.find((item) => item.id === upgradeFromNodeId);
    updateNode(node.id, {
      status: 'error',
      error: `升级来源节点「${source?.label || upgradeFromNodeId}」还没有可继承的样片：请先运行该样片节点`,
    });
    return false;
  }
  const model = String(node.config.model || '').trim();
  const platformId = String(node.config.platformId || '').trim();
  const videoModel = String(node.config.videoModel || '').trim();
  const secondsNum = Number(node.config.seconds);
  const seconds = Number.isFinite(secondsNum) && secondsNum > 0 ? String(Math.round(secondsNum)) : '5';
  const size = String(node.config.size || '720P').trim() || '720P';
  updateNode(node.id, { status: 'running', error: undefined });
  try {
    const result = await props.libtv.callDramaProject<{
      video?: Record<string, unknown>;
      project?: DramaProject;
      recorded?: boolean;
      note?: string;
      outputId?: string;
    }>({
      op: 'video_generate',
      projectId: props.project.id,
      shotId: shot.id,
      prompt,
      videoEngine,
      ...(model ? { model } : {}),
      ...(platformId ? { platformId } : {}),
      seconds,
      size,
      ...(firstFrame ? { firstFrame } : {}),
      ...(lastFrame ? { lastFrame } : {}),
      ...(upgradeFromOutputId ? { upgradeFromOutputId } : {}),
      ...(videoEngine === 'comfyui' && videoModel && videoModel !== 'auto' ? { videoModel } : {}),
    });
    const video = result.video || {};
    const file = typeof video.file === 'string' ? video.file : '';
    const url = typeof video.url === 'string' ? video.url : '';
    const taskId = typeof video.taskId === 'string' ? video.taskId : '';
    const recorded = result.recorded !== false;
    updateNode(node.id, {
      status: recorded ? 'done' : 'error',
      ...(recorded ? { error: undefined } : { error: result.note || '视频已生成但未落盘，未写入镜头产物' }),
      output: {
        ...(file ? { file } : {}),
        ...(url ? { url } : {}),
        ...(video.model ? { model: String(video.model) } : {}),
        ...(taskId ? { taskId } : {}),
        ...(result.outputId ? { outputId: result.outputId } : {}),
        status: String(video.status || 'done'),
        recorded,
      },
    });
    if (result.project) {
      const remoteProject = normalizeDramaProject(result.project as unknown as DramaProject);
      const remoteShot = remoteProject?.episodes
        .flatMap((episode) => episode.shots)
        .find((item) => item.id === shot.id);
      if (remoteShot) {
        emit('patch-shot', {
          shotId: shot.id,
          patch: {
            ...(remoteShot.outputs ? { outputs: remoteShot.outputs } : {}),
            ...(remoteShot.evidence ? { evidence: remoteShot.evidence } : {}),
            status: remoteShot.status,
          },
        });
      }
    }
    return recorded;
  } catch (error) {
    updateNode(node.id, {
      status: 'error',
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

async function runVideoNode(node: DramaCanvasNode): Promise<boolean> {
  const shot = projectShots.value.find((item) => item.id === node.config.shotId)
    || currentShot.value;
  if (!shot) {
    updateNode(node.id, { status: 'error', error: '请选择目标镜头' });
    return false;
  }
  const proposal = props.project.proposals.find((item) => item.id === props.project.selectedProposalId)
    || props.project.proposals[0];
  const engine = resolveDramaEngine(proposal?.recipe).engine;
  const provider = effectiveVideoProvider(node);
  if (provider === 'external' && engine === 'native') {
    updateNode(node.id, { status: 'error', error: '外部引擎需要先在提案阶段选择 LibTV 或 HappyWan；也可把执行通道切到「通用视频模型」' });
    return false;
  }
  const upstream = upstreamNodes(node.id);
  const promptParts = upstream
    .filter((item) => item.type === 'script' || item.type === 'input')
    .map((item) => String(item.config.prompt || item.config.text || '').trim())
    .filter(Boolean);
  const cameraParts = upstream
    .filter((item) => item.type === 'camera')
    .map((item) => describeDramaCameraSpec(item.config.camera));
  const prompt = String(node.config.prompt || '').trim()
    || promptParts.join('\n')
    || [
      buildDramaShotPrompt(props.project, shot),
      ...(cameraParts.length ? [`画布机位：${cameraParts.join('；')}`] : []),
    ].join('\n');
  if (provider === 'api') {
    return await runApiVideoNode(node, shot, prompt, upstream);
  }
  const references: DramaMediaReference[] = [];
  for (const item of upstream) {
    if (item.type !== 'input' && item.type !== 'image-process') continue;
    const file = resolveNodeFile(item);
    if (!file) continue;
    references.push({
      id: `canvas-${item.id}`,
      role: (item.config.referenceRole || 'scene') as DramaMediaReference['role'],
      file,
      label: item.label,
      required: false,
      source: 'generated',
    });
  }
  const skillIds = upstream
    .filter((item) => item.type === 'skill')
    .flatMap((item) => Array.isArray(item.config.skillIds) ? item.config.skillIds.map(String) : []);
  updateNode(node.id, { status: 'running', error: undefined });
  try {
    const contract = recipeContract(proposal?.recipe.engineRecipe);
    const result = await props.libtv.dispatchExternalRender({
      projectId: props.project.id,
      shotId: shot.id,
      engine,
      prompt,
      references: references.length ? references : shot.references || [],
      ...(skillIds.length ? { skillIds, skillScope: 'once' as const } : {}),
      ...(contract ? { contract } : {}),
    });
    const task = result.task as Partial<DramaExternalRenderTask> | undefined;
    updateNode(node.id, {
      status: task?.status === 'failed' ? 'error' : 'done',
      output: {
        taskId: task?.taskId || task?.id || '',
        status: task?.status || 'queued',
      },
      ...(task?.status === 'failed' ? { error: '外部任务失败' } : {}),
    });
    const remoteProject = result.project
      ? normalizeDramaProject(result.project as unknown as DramaProject)
      : undefined;
    const remoteShot = remoteProject?.episodes
      .flatMap((episode) => episode.shots)
      .find((item) => item.id === shot.id);
    if (remoteShot) {
      emit('patch-shot', {
        shotId: shot.id,
        patch: {
          ...(remoteShot.externalTasks ? { externalTasks: remoteShot.externalTasks } : {}),
          ...(remoteShot.outputs ? { outputs: remoteShot.outputs } : {}),
          ...(remoteShot.evidence ? { evidence: remoteShot.evidence } : {}),
          status: remoteShot.status,
          ...(remoteShot.skillBinding ? { skillBinding: remoteShot.skillBinding } : { skillBinding: undefined }),
        },
      });
    } else if (task?.id && task.shotId && task.engine && task.status) {
      emit('patch-shot', {
        shotId: shot.id,
        patch: {
          externalTasks: [
            ...(shot.externalTasks || []).filter((item) => item.id !== task.id),
            task as DramaExternalRenderTask,
          ],
        },
      });
    }
    return task?.status !== 'failed';
  } catch (error) {
    updateNode(node.id, {
      status: 'error',
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

function runReviewNode(node: DramaCanvasNode): boolean {
  const shot = projectShots.value.find((item) => item.id === node.config.shotId) || currentShot.value;
  if (!shot) {
    updateNode(node.id, { status: 'error', error: '没有目标镜头' });
    return false;
  }
  const pending = (shot.evidence?.checklist || []).filter((item) => item.status === 'pending').length;
  const failed = (shot.evidence?.checklist || []).filter((item) => item.status === 'fail').length;
  updateNode(node.id, {
    status: 'done',
    output: {
      shotId: shot.id,
      verdict: shot.evidence?.verdict || 'pending',
      pending,
      failed,
    },
  });
  return true;
}

function runOutputNode(node: DramaCanvasNode): void {
  const upstream = upstreamNodes(node.id);
  updateNode(node.id, {
    status: 'done',
    output: {
      outputs: upstream.filter((item) => item.output).map((item) => ({
        id: item.id,
        type: item.type,
        output: item.output,
      })),
    },
  });
}

async function executeNode(node: DramaCanvasNode): Promise<boolean> {
  if (node.type === 'image-process') return await runImageNode(node);
  if (node.type === 'video-generate') return await runVideoNode(node);
  if (node.type === 'review') return runReviewNode(node);
  if (node.type === 'output') {
    runOutputNode(node);
    return true;
  }
  if (node.type === 'input') {
    const file = resolveNodeFile(node);
    updateNode(node.id, {
      status: 'done',
      error: undefined,
      ...(file ? { output: { ...(node.output || {}), file } } : {}),
    });
    return true;
  }
  updateNode(node.id, { status: 'done', error: undefined });
  return true;
}

async function runPreparatory(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  let failed = 0;
  try {
    const ordered = topologicalDramaCanvasOrder(canvas.value);
    for (const node of ordered) {
      if (node.type === 'video-generate') continue;
      // 重跑准备步骤只补未完成节点；已完成图片派生不重复生成。需要重做时选中节点单独执行。
      if (node.type === 'image-process' && node.status === 'done') continue;
      const ok = await executeNode(node);
      if (!ok) failed += 1;
    }
    emit('notify', failed
      ? `准备步骤完成，${failed} 个节点失败`
      : '准备步骤已完成；视频节点需要单独确认执行');
  } catch (error) {
    emit('notify', error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}

async function buildCanvasWithAgent(): Promise<void> {
  if (buildingCanvas.value || busy.value) return;
  const brief = canvasBrief.value.trim();
  if (!brief) return;
  buildingCanvas.value = true;
  try {
    const result = await props.libtv.callDramaProject<{ canvas?: DramaCreativeCanvasState }>({
      op: 'canvas_build',
      projectId: props.project.id,
      shotId: currentShot.value?.id || '',
      brief,
    });
    const next = normalizeDramaCreativeCanvas(result.canvas);
    if (!next) throw new Error('画布结果为空或格式无效');
    canvas.value = next;
    applyCanvasToFlow();
    emit('patch-canvas', next);
    selectedNodeId.value = next.nodes.find((node) => node.id === 'video-draft-1')?.id || '';
    canvasBrief.value = '';
    emit('notify', '已按一句话生成可编辑画布：样片 → 正片 → 审片 → 输出');
    await nextTick();
    await fitView({ padding: 0.18, maxZoom: 1.05 }).catch(() => {});
  } catch (error) {
    emit('notify', `自动搭画布失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    buildingCanvas.value = false;
  }
}

async function executeSelected(): Promise<void> {
  const node = selectedNode.value;
  if (!node || busy.value) return;
  busy.value = true;
  try {
    await executeNode(node);
  } finally {
    busy.value = false;
  }
}

function onNodeClick(payload: { node: Node }): void {
  selectedNodeId.value = payload.node.id;
}

function setShotField(nodeId: string, field: string, value: unknown): void {
  updateConfig(nodeId, { [field]: value });
}

function setSelectedField(field: string, value: unknown): void {
  if (!selectedNode.value) return;
  setShotField(selectedNode.value.id, field, value);
}

function configText(key: string): string {
  const value = selectedConfig.value[key];
  return typeof value === 'string' ? value : '';
}

function selectedCameraSpec() {
  return normalizeDramaCameraSpec(selectedConfig.value.camera);
}

function regionValue(key: 'x' | 'y' | 'width' | 'height'): number {
  const defaults = { x: 0.35, y: 0.35, width: 0.3, height: 0.3 };
  const raw = selectedConfig.value.region;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const value = Number((raw as Record<string, unknown>)[key]);
    if (Number.isFinite(value)) return value;
  }
  return defaults[key];
}

function setRegionField(key: 'x' | 'y' | 'width' | 'height', raw: string): void {
  const numeric = Number(raw);
  const min = key === 'width' || key === 'height' ? 0.01 : 0;
  const value = Math.max(min, Math.min(1, Number.isFinite(numeric) ? numeric : min));
  setSelectedField('region', {
    x: key === 'x' ? value : regionValue('x'),
    y: key === 'y' ? value : regionValue('y'),
    width: key === 'width' ? value : regionValue('width'),
    height: key === 'height' ? value : regionValue('height'),
  });
}

function selectedRegionValue() {
  return {
    x: regionValue('x'),
    y: regionValue('y'),
    width: regionValue('width'),
    height: regionValue('height'),
  };
}

function setSelectedRegion(value: { x: number; y: number; width: number; height: number }): void {
  setSelectedField('region', value);
}

function appendSelectedPrompt(text: string): void {
  if (!selectedNode.value) return;
  const next = String(text || '').trim();
  if (!next) return;
  const current = configText('prompt').trim();
  setSelectedField('prompt', current ? `${current} ${next}` : next);
}

function onCanvasVoiceText(text: string): void {
  const next = String(text || '').trim();
  if (!next) return;
  canvasBrief.value = canvasBrief.value.trim() ? `${canvasBrief.value.trim()} ${next}` : next;
}

function selectedSkillIds(): string[] {
  const value = selectedConfig.value.skillIds;
  return Array.isArray(value) ? value.map(String) : [];
}

function toggleSelectedSkill(skillId: string): void {
  if (!selectedNode.value) return;
  toggleSkill(selectedNode.value.id, skillId);
}

function toggleSkill(nodeId: string, skillId: string): void {
  const node = canvas.value.nodes.find((item) => item.id === nodeId);
  const current = Array.isArray(node?.config.skillIds) ? node!.config.skillIds.map(String) : [];
  const next = current.includes(skillId)
    ? current.filter((item) => item !== skillId)
    : [...current, skillId];
  updateConfig(nodeId, { skillIds: next });
}

watch(() => props.project.creativeCanvas, (next) => {
  const normalized = normalizeDramaCreativeCanvas(next);
  if (!normalized || normalized.updatedAt <= canvas.value.updatedAt) return;
  canvas.value = normalized;
  applyCanvasToFlow();
}, { deep: true });

onMounted(() => {
  applyCanvasToFlow();
  if (!props.project.creativeCanvas) emit('patch-canvas', canvas.value);
  if (!skillStore.skills.length) void skillStore.loadSkills();
  void platformStore.ensurePlatforms().catch(() => {});
  void platformStore.loadModels().catch(() => {});
  void props.libtv.callDramaProject<{ models?: DramaImageProcessModel[] }>({
    op: 'image_process_models',
  }).then((result) => {
    imageModels.value = result.models || [];
  }).catch(() => {});
});
</script>

<template>
  <section class="dccv" aria-label="多媒体工作室创作画布">
    <header class="dccv-top">
      <button type="button" class="dccv-back" @click="emit('close')">
        <ArrowLeft :size="14" />返回工作面
      </button>
      <div class="dccv-title">
        <strong>创作画布</strong>
        <span>{{ project.title }}</span>
      </div>
      <span class="dccv-spacer" />
      <span class="dccv-state">{{ canvas.nodes.length }} 节点 · {{ canvas.edges.length }} 连线</span>
      <button type="button" class="dccv-run" :disabled="busy || buildingCanvas" @click="runPreparatory">
        <Sparkles :size="13" />{{ busy ? '执行中…' : '运行准备步骤' }}
      </button>
    </header>

    <div class="dccv-briefbar">
      <Sparkles :size="13" />
      <input
        v-model="canvasBrief"
        aria-label="一句话生成创作画布"
        placeholder="一句话描述创意，自动创建并串起样片、正片、审片节点…"
        :disabled="buildingCanvas"
        @keyup.enter="buildCanvasWithAgent"
      />
      <VoiceInputButton
        :hold-key="selectedNode?.type === 'image-process' && configText('operation') === 'ai-region-edit' ? '' : 'Space'"
        @text="onCanvasVoiceText"
      />
      <button
        type="button"
        :disabled="buildingCanvas || busy || !canvasBrief.trim()"
        @click="buildCanvasWithAgent"
      >
        {{ buildingCanvas ? '搭画布中…' : 'AI 搭画布' }}
      </button>
    </div>

    <div class="dccv-body">
      <aside class="dccv-palette" aria-label="节点库">
        <div class="dccv-panel-title">节点库</div>
        <button v-for="type in NODE_TYPES" :key="type" type="button" @click="addNode(type)">
          <component :is="selectedTypeIcon(type)" :size="14" />
          <span><strong>{{ DRAMA_CANVAS_NODE_META[type].label }}</strong><small>{{ DRAMA_CANVAS_NODE_META[type].description }}</small></span>
          <Plus :size="12" />
        </button>
      </aside>

      <main class="dccv-flow">
        <VueFlow
          v-model:nodes="vfNodes"
          v-model:edges="vfEdges"
          :node-types="nodeTypes"
          :default-viewport="{ x: 0, y: 0, zoom: 0.9 }"
          fit-view-on-init
          @nodes-change="onNodesChange"
          @edges-change="onEdgesChange"
          @node-click="onNodeClick"
          @pane-click="selectedNodeId = ''"
        />
        <div class="dccv-zoom">
          <button type="button" title="放大" @click="zoomIn()"><Plus :size="14" /></button>
          <button type="button" title="缩小" @click="zoomOut()">−</button>
          <button type="button" title="适配画布" @click="fitView()">⌗</button>
        </div>
      </main>

      <aside class="dccv-inspector" aria-label="节点属性">
        <template v-if="selectedNode">
          <header>
            <div>
              <small>{{ DRAMA_CANVAS_NODE_META[selectedNode.type].label }}</small>
              <strong>{{ selectedNode.label }}</strong>
            </div>
            <button type="button" title="删除节点" @click="removeSelected">×</button>
          </header>
          <label class="dccv-field">
            <span>节点名称</span>
            <input :value="selectedNode.label" @change="updateNode(selectedNode.id, { label: ($event.target as HTMLInputElement).value })" />
          </label>

          <template v-if="selectedNode.type === 'input'">
            <label class="dccv-field">
              <span>镜头素材</span>
              <select :value="configText('sourceNodeId')" @change="setSelectedField('sourceNodeId', ($event.target as HTMLSelectElement).value)">
                <option value="">手动路径 / 文本</option>
                <option v-for="item in inputCandidates" :key="item.id" :value="item.id">{{ item.label }}</option>
              </select>
            </label>
            <label class="dccv-field">
              <span>图片路径</span>
              <input :value="configText('inputFile')" @change="setSelectedField('inputFile', ($event.target as HTMLInputElement).value)" />
            </label>
            <label class="dccv-field">
              <span>文本输入</span>
              <textarea :value="configText('text')" rows="3" @change="setSelectedField('text', ($event.target as HTMLTextAreaElement).value)" />
            </label>
          </template>

          <template v-else-if="selectedNode.type === 'skill'">
            <div class="dccv-skill-list">
              <button
                v-for="skill in videoSkills"
                :key="skill.id"
                type="button"
                :class="{ 'is-on': selectedSkillIds().includes(skill.id) }"
                @click="toggleSelectedSkill(skill.id)"
              >{{ skill.name }}</button>
            </div>
          </template>

          <template v-else-if="selectedNode.type === 'script'">
            <label class="dccv-field">
              <span>镜头脚本 / 提示词</span>
              <textarea :value="configText('prompt')" rows="8" @change="setSelectedField('prompt', ($event.target as HTMLTextAreaElement).value)" />
            </label>
          </template>

          <template v-else-if="selectedNode.type === 'camera'">
            <DramaCameraControl
              :model-value="selectedCameraSpec()"
              @update:model-value="(camera) => setSelectedField('camera', camera)"
            />
          </template>

          <template v-else-if="selectedNode.type === 'image-process'">
            <label class="dccv-field">
              <span>源节点</span>
              <select :value="configText('sourceNodeId')" @change="setSelectedField('sourceNodeId', ($event.target as HTMLSelectElement).value)">
                <option value="">当前镜头首张参考图</option>
                <option v-for="item in inputCandidates" :key="item.id" :value="item.id">{{ item.label }}</option>
              </select>
            </label>
            <label class="dccv-field">
              <span>处理操作</span>
              <select :value="configText('operation') || 'remove-background'" @change="setSelectedField('operation', ($event.target as HTMLSelectElement).value)">
                <option value="remove-background">去背景</option>
                <option value="erase-region">局部修复</option>
                <option value="layer-separation">图层分离</option>
                <option value="ai-region-edit">AI 局部重绘</option>
              </select>
            </label>
            <DramaRegionPicker
              v-if="(configText('operation') === 'erase-region' || configText('operation') === 'ai-region-edit') && selectedImagePreviewUrl"
              :src="selectedImagePreviewUrl"
              :model-value="selectedRegionValue()"
              @update:model-value="setSelectedRegion"
            />
            <div v-if="configText('operation') === 'erase-region' || configText('operation') === 'ai-region-edit'" class="dccv-region">
              <label><span>X</span><input type="number" min="0" max="1" step="0.01" :value="regionValue('x')" @change="setRegionField('x', ($event.target as HTMLInputElement).value)" /></label>
              <label><span>Y</span><input type="number" min="0" max="1" step="0.01" :value="regionValue('y')" @change="setRegionField('y', ($event.target as HTMLInputElement).value)" /></label>
              <label><span>宽</span><input type="number" min="0.01" max="1" step="0.01" :value="regionValue('width')" @change="setRegionField('width', ($event.target as HTMLInputElement).value)" /></label>
              <label><span>高</span><input type="number" min="0.01" max="1" step="0.01" :value="regionValue('height')" @change="setRegionField('height', ($event.target as HTMLInputElement).value)" /></label>
            </div>
            <template v-if="configText('operation') === 'ai-region-edit'">
              <div class="dccv-prompt-head">
                <span>修改要求</span>
                <VoiceInputButton hold-key="Space" @text="appendSelectedPrompt" />
              </div>
              <textarea
                class="dccv-textarea"
                :value="configText('prompt')"
                rows="3"
                placeholder="例：把头发换成锡纸烫，其他区域保持不变"
                @change="setSelectedField('prompt', ($event.target as HTMLTextAreaElement).value)"
              />
              <p class="dccv-help">
                只把圈选区域交给生图模型重绘，再按羽化蒙版贴回原图；效果取决于后台生图模型。
              </p>
            </template>
            <label v-if="configText('operation') !== 'erase-region' && configText('operation') !== 'ai-region-edit'" class="dccv-field">
              <span>模型</span>
              <select :value="configText('modelId')" @change="setSelectedField('modelId', ($event.target as HTMLSelectElement).value)">
                <option value="">自动选择已安装模型</option>
                <option v-for="model in imageModels" :key="model.id" :value="model.id">{{ model.label }}{{ model.installed ? '' : '（未安装）' }}</option>
              </select>
            </label>
            <label class="dccv-field">
              <span>参考角色</span>
              <select :value="configText('referenceRole') || 'scene'" @change="setSelectedField('referenceRole', ($event.target as HTMLSelectElement).value)">
                <option value="scene">场景</option>
                <option value="prop">道具</option>
                <option value="character-identity">角色身份</option>
                <option value="first-frame">首帧</option>
              </select>
            </label>
            <label class="dccv-check">
              <input type="checkbox" :checked="selectedConfig.rightsConfirmed === true" @change="setSelectedField('rightsConfirmed', ($event.target as HTMLInputElement).checked)" />
              我确认有权处理该素材
            </label>
          </template>

          <template v-else-if="selectedNode.type === 'video-generate'">
            <label class="dccv-field">
              <span>执行通道</span>
              <select
                :value="effectiveVideoProvider(selectedNode)"
                @change="setSelectedField('provider', ($event.target as HTMLSelectElement).value)"
              >
                <option value="api">通用视频模型 / 本机 ComfyUI</option>
                <option value="external">外部引擎（LibTV / HappyWan）</option>
              </select>
            </label>
            <template v-if="effectiveVideoProvider(selectedNode) === 'api'">
              <label class="dccv-field">
                <span>视频通道</span>
                <select
                  :value="configText('videoEngine') || 'cloud'"
                  @change="setSelectedField('videoEngine', ($event.target as HTMLSelectElement).value)"
                >
                  <option value="cloud">云端视频模型（后台已配置平台）</option>
                  <option value="comfyui">本机 ComfyUI（离线图生视频）</option>
                </select>
              </label>
              <template v-if="(configText('videoEngine') || 'cloud') === 'cloud'">
                <label class="dccv-field">
                  <span>视频模型</span>
                  <select
                    :value="selectedVideoModelKey()"
                    @change="setSelectedVideoModelKey(($event.target as HTMLSelectElement).value)"
                  >
                    <option value="">自动选择（视频模型池 / 默认 agnes）</option>
                    <option
                      v-for="model in videoModels"
                      :key="model.id"
                      :value="`${model.platformId}::${model.modelId}`"
                    >
                      {{ platformLabel(model.platformId) }} · {{ model.alias || model.modelId }}
                    </option>
                  </select>
                </label>
                <p v-if="!videoModels.length" class="dccv-help">
                  未发现已配置的视频模型，将走默认 agnes 视频通道。
                </p>
              </template>
              <template v-else>
                <label class="dccv-field">
                  <span>本地视频模型</span>
                  <select
                    :value="configText('videoModel') || 'auto'"
                    @change="setSelectedField('videoModel', ($event.target as HTMLSelectElement).value)"
                  >
                    <option value="auto">自动按显存 / 已装模型选择</option>
                    <option value="ltx2b">LTX-Video 2B（更快）</option>
                    <option value="wan1.3b">Wan2.1-I2V-1.3B（效果更好）</option>
                  </select>
                </label>
                <p class="dccv-help">本机 ComfyUI 图生视频必须提供首帧。</p>
              </template>
              <label class="dccv-field">
                <span>首帧来源</span>
                <select
                  :value="configText('firstFrameSource') || ''"
                  @change="setSelectedField('firstFrameSource', ($event.target as HTMLSelectElement).value)"
                >
                  <option value="">自动（上游首帧 / 图片节点）</option>
                  <option value="__none__">不使用首帧</option>
                  <option v-for="item in inputCandidates" :key="`ff-${item.id}`" :value="item.id">
                    {{ item.label }}
                  </option>
                </select>
              </label>
              <label class="dccv-field">
                <span>尾帧来源（可选）</span>
                <select
                  :value="configText('lastFrameSource') || ''"
                  @change="setSelectedField('lastFrameSource', ($event.target as HTMLSelectElement).value)"
                >
                  <option value="">不使用尾帧（或取镜头尾帧参考）</option>
                  <option v-for="item in inputCandidates" :key="`lf-${item.id}`" :value="item.id">
                    {{ item.label }}
                  </option>
                </select>
              </label>
              <label class="dccv-field">
                <span>升级来源（同镜正片可选）</span>
                <select
                  :value="configText('upgradeFromNodeId')"
                  @change="setSelectedField('upgradeFromNodeId', ($event.target as HTMLSelectElement).value)"
                >
                  <option value="">独立生成，不继承样片血缘</option>
                  <option
                    v-for="item in canvas.nodes.filter((entry) => entry.type === 'video-generate' && entry.id !== selectedNode?.id)"
                    :key="item.id"
                    :value="item.id"
                  >
                    {{ item.label }}（{{ String(item.config.size || '720P') }}）
                  </option>
                </select>
              </label>
              <p v-if="configText('upgradeFromNodeId')" class="dccv-help">
                同镜升级：先运行来源样片节点，再运行本节点；正片会追加为新产物，不覆盖样片。
              </p>
              <div class="dccv-row">
                <label class="dccv-field">
                  <span>时长（秒）</span>
                  <input
                    type="number"
                    min="1"
                    max="45"
                    step="1"
                    :value="configNumber('seconds', 5)"
                    @change="setNumberField('seconds', ($event.target as HTMLInputElement).value)"
                  />
                </label>
                <label class="dccv-field">
                  <span>分辨率</span>
                  <select
                    :value="configText('size') || '720P'"
                    @change="setSelectedField('size', ($event.target as HTMLSelectElement).value)"
                  >
                    <option value="480P">480P（样片）</option>
                    <option value="720P">720P</option>
                    <option value="1080P">1080P（正片）</option>
                  </select>
                </label>
              </div>
              <p class="dccv-help">
                直接调用通用视频模型，成片自动落盘并写入当前镜头产物；首尾帧 / 参考能力由平台决定，不支持时后端会明确报错。
              </p>
            </template>
            <p v-else class="dccv-help">
              按提案阶段选定的 LibTV / HappyWan 引擎提交外部任务；需先连接并锁定制作配方。
            </p>
            <label class="dccv-field">
              <span>目标镜头</span>
              <select :value="configText('shotId')" @change="setSelectedField('shotId', ($event.target as HTMLSelectElement).value)">
                <option value="">当前镜头</option>
                <option v-for="shot in projectShots" :key="shot.id" :value="shot.id">SC-{{ shot.no }} · {{ shot.title }}</option>
              </select>
            </label>
            <label class="dccv-field">
              <span>覆盖提示词</span>
              <textarea :value="configText('prompt')" rows="5" placeholder="留空则使用上游脚本节点" @change="setSelectedField('prompt', ($event.target as HTMLTextAreaElement).value)" />
            </label>
          </template>

          <template v-else-if="selectedNode.type === 'review'">
            <label class="dccv-field">
              <span>目标镜头</span>
              <select :value="configText('shotId')" @change="setSelectedField('shotId', ($event.target as HTMLSelectElement).value)">
                <option value="">当前镜头</option>
                <option v-for="shot in projectShots" :key="shot.id" :value="shot.id">SC-{{ shot.no }} · {{ shot.title }}</option>
              </select>
            </label>
          </template>

          <template v-if="selectedNode.type === 'output' && selectedNode.output">
            <pre class="dccv-output">{{ JSON.stringify(selectedNode.output, null, 2) }}</pre>
          </template>
          <p v-if="selectedNode.error" class="dccv-error" role="alert">{{ selectedNode.error }}</p>

          <button
            v-if="selectedNode.type !== 'output'"
            type="button"
            class="dccv-exec"
            :class="{ 'is-paid': selectedNode.type === 'video-generate' }"
            :disabled="busy"
            @click="executeSelected"
          >
            <Play :size="13" />
            {{ busy ? '执行中…' : selectedNode.type === 'video-generate' ? '确认并提交生成' : '执行此节点' }}
          </button>
        </template>
        <div v-else class="dccv-empty">
          <Layers :size="22" />
          <span>选择节点编辑属性</span>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.dccv { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; background: var(--surface-canvas); color: var(--color-text); }
.dccv-top { min-height: 44px; display: flex; align-items: center; gap: 10px; padding: 0 12px; border-bottom: 1px solid var(--color-border); background: var(--color-surface); }
.dccv-briefbar { display: flex; align-items: center; gap: 7px; padding: 7px 12px; border-bottom: 1px solid var(--color-border); background: var(--color-surface); }
.dccv-briefbar > svg { flex: 0 0 auto; color: var(--color-primary); }
.dccv-briefbar input { flex: 1; min-width: 0; height: 30px; padding: 0 9px; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg); color: var(--color-text); font: inherit; font-size: 10.5px; }
.dccv-briefbar button { flex: 0 0 auto; min-height: 30px; padding: 0 11px; border: 1px solid var(--color-primary); border-radius: 6px; background: var(--color-primary); color: var(--viz-on-solid); font: inherit; font-size: 10.5px; cursor: pointer; }
.dccv-briefbar button:disabled { opacity: .5; cursor: wait; }
.dccv-back { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; color: var(--color-text-secondary); font: inherit; font-size: 11px; cursor: pointer; }
.dccv-title { display: flex; align-items: baseline; gap: 7px; min-width: 0; }
.dccv-title strong { font-size: 13px; white-space: nowrap; }
.dccv-title span, .dccv-state { overflow: hidden; color: var(--color-text-tertiary); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.dccv-spacer { flex: 1; }
.dccv-run, .dccv-exec { min-height: 30px; display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 0 11px; border: 1px solid var(--color-primary); border-radius: 6px; background: var(--color-primary); color: var(--viz-on-solid); font: inherit; font-size: 10.5px; cursor: pointer; }
.dccv-run:disabled, .dccv-exec:disabled { opacity: .5; cursor: wait; }
.dccv-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 184px minmax(0, 1fr) 270px; }
.dccv-palette, .dccv-inspector { min-height: 0; overflow: auto; background: var(--color-surface); }
.dccv-palette { padding: 9px; border-right: 1px solid var(--color-border); display: grid; align-content: start; gap: 5px; }
.dccv-panel-title { padding: 3px 3px 5px; color: var(--color-text-tertiary); font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; }
.dccv-palette button { display: grid; grid-template-columns: 24px minmax(0, 1fr) 14px; align-items: center; gap: 6px; min-height: 43px; padding: 5px 6px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--color-text-secondary); text-align: left; cursor: pointer; }
.dccv-palette button:hover { border-color: var(--color-border); background: var(--color-surface-hover); color: var(--color-text); }
.dccv-palette button > svg:first-child { padding: 5px; width: 24px; height: 24px; border-radius: 6px; background: var(--color-primary-soft); color: var(--color-primary); }
.dccv-palette strong, .dccv-palette small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dccv-palette strong { font-size: 10.5px; }
.dccv-palette small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 8.5px; }
.dccv-flow { position: relative; min-width: 0; min-height: 0; background-image: radial-gradient(var(--color-border) 1px, transparent 1px); background-size: 18px 18px; }
.dccv-flow :deep(.vue-flow) { width: 100%; height: 100%; }
.dccv-zoom { position: absolute; left: 10px; bottom: 10px; display: flex; gap: 4px; }
.dccv-zoom button { width: 28px; height: 28px; display: grid; place-items: center; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-surface); color: var(--color-text); cursor: pointer; }
.dccv-inspector { padding: 10px; border-left: 1px solid var(--color-border); display: flex; flex-direction: column; gap: 8px; }
.dccv-inspector > header { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.dccv-inspector > header small, .dccv-inspector > header strong { display: block; }
.dccv-inspector > header small { color: var(--color-primary); font-size: 9px; font-weight: 700; text-transform: uppercase; }
.dccv-inspector > header strong { margin-top: 2px; font-size: 12px; }
.dccv-inspector > header button { width: 24px; height: 24px; border: 1px solid var(--color-border); border-radius: 5px; background: transparent; color: var(--color-text-tertiary); cursor: pointer; }
.dccv-field { display: grid; gap: 3px; }
.dccv-field > span { color: var(--color-text-tertiary); font-size: 9px; }
.dccv-field input, .dccv-field select, .dccv-field textarea { width: 100%; min-width: 0; padding: 5px 6px; border: 1px solid var(--color-border); border-radius: 5px; background: var(--color-surface); color: var(--color-text); font: inherit; font-size: 10px; resize: vertical; }
.dccv-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.dccv-help { margin: 0; color: var(--color-text-tertiary); font-size: 9px; line-height: 1.45; }
.dccv-prompt-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--color-text-tertiary); font-size: 9px; }
.dccv-textarea { width: 100%; min-width: 0; min-height: 58px; padding: 6px; border: 1px solid var(--color-border); border-radius: 5px; background: var(--color-surface); color: var(--color-text); font: inherit; font-size: 10px; resize: vertical; }
.dccv-region { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
.dccv-region label { display: grid; gap: 2px; min-width: 0; }
.dccv-region span { color: var(--color-text-tertiary); font-size: 9px; }
.dccv-region input { width: 100%; min-width: 0; padding: 4px 3px; border: 1px solid var(--color-border); border-radius: 5px; background: var(--color-surface); color: var(--color-text); font: inherit; font-size: 9.5px; }
.dccv-check { display: flex; align-items: center; gap: 5px; color: var(--color-text-secondary); font-size: 9.5px; }
.dccv-skill-list { display: grid; gap: 4px; max-height: 220px; overflow: auto; }
.dccv-skill-list button { min-height: 29px; padding: 0 7px; border: 1px solid var(--color-border); border-radius: 5px; background: transparent; color: var(--color-text-secondary); font: inherit; font-size: 9.5px; text-align: left; cursor: pointer; }
.dccv-skill-list button.is-on { border-color: var(--color-primary); background: var(--color-primary-soft); color: var(--color-primary); }
.dccv-exec { width: 100%; margin-top: 3px; }
.dccv-exec.is-paid { border-color: var(--color-warning); background: var(--color-warning); color: var(--viz-on-solid); }
.dccv-error { margin: 0; color: var(--color-danger); font-size: 10px; line-height: 1.45; }
.dccv-output { max-height: 220px; overflow: auto; margin: 0; padding: 7px; border-radius: 5px; background: var(--color-bg); color: var(--color-text-secondary); font-size: 9px; white-space: pre-wrap; }
.dccv-empty { margin: auto; display: grid; justify-items: center; gap: 6px; color: var(--color-text-tertiary); font-size: 10px; text-align: center; }
@media (max-width: 1050px) {
  .dccv-body { grid-template-columns: 160px minmax(0, 1fr) 240px; }
}
</style>
