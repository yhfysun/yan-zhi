import { computed, ref, shallowRef } from 'vue';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export type VisualModelQualityStatus = 'approved' | 'pending' | 'rejected';
export type VisualModelOrigin = 'builtin' | 'local';

export type VisualModelMetrics = {
  fileBytes: number;
  triangleCount: number;
  meshCount: number;
  textureCount: number;
  loadTimeMs: number | null;
};

export type VisualModelAsset = {
  id: string;
  name: string;
  description: string;
  origin: VisualModelOrigin;
  qualityStatus: VisualModelQualityStatus;
  metrics: VisualModelMetrics;
  sourceUrl?: string;
  blob?: Blob;
  createdAt: number;
  reviewedAt?: number;
  reviewNote: string;
  license: string;
  licenseUrl: string;
  attribution: string;
};

export type VisualModelQualityCheck = {
  key: 'parse' | 'scale' | 'structure' | 'source';
  label: string;
  ok: boolean;
  detail: string;
};

export type LoadedVisualModel = {
  scene: THREE.Object3D;
  loadTimeMs: number;
};

const DB_NAME = 'yz-visual-learning-models';
const DB_VERSION = 1;
const STORE_NAME = 'models';
const ACTIVE_MODEL_KEY = 'yz.visual-learning.active-model.v1';
const LOAD_TIMES_KEY = 'yz.visual-learning.model-load-times.v1';
const MAX_IMPORT_BYTES = 80 * 1024 * 1024;
const MAX_RECOMMENDED_TRIANGLES = 2_000_000;
const DEFAULT_ACTIVE_MODEL_ID = 'anatomy-male-audited';
const ANATOMY_LICENSE_URL = 'https://creativecommons.org/licenses/by/4.0/legalcode';
const ANATOMY_ATTRIBUTION = [
  'Anatomy: BodyParts3D © The Database Center for Life Science (CC BY 4.0);',
  'female organs: Human Reference Atlas 3D Reference Organs, HuBMAP (CC BY 4.0);',
  'female body: MakeHuman (CC0). Modified by open-anatomy-3d',
  '(https://github.com/MervinR07/open-anatomy-3d), CC BY 4.0.',
].join(' ');

export const BUILTIN_VISUAL_MODELS: readonly VisualModelAsset[] = [
  {
    id: DEFAULT_ACTIVE_MODEL_ID,
    name: '男性人体分层解剖',
    description: '审核版 GLB，包含皮肤、骨骼、肌肉、器官、血管与神经分组。',
    origin: 'builtin',
    qualityStatus: 'approved',
    metrics: {
      fileBytes: 7_614_076,
      triangleCount: 1_026_032,
      meshCount: 128,
      textureCount: 0,
      loadTimeMs: null,
    },
    sourceUrl: 'visual-learning/models/anatomy-male.glb',
    createdAt: Date.UTC(2026, 11, 7),
    reviewedAt: Date.UTC(2026, 11, 7),
    reviewNote: '已核对 GLB 2.0、Meshopt 压缩、结构命名、模型尺度与医学教学边界。',
    license: 'CC BY 4.0',
    licenseUrl: ANATOMY_LICENSE_URL,
    attribution: ANATOMY_ATTRIBUTION,
  },
  {
    id: 'anatomy-female-audited',
    name: '女性人体分层解剖',
    description: '审核版 GLB，包含女性特定器官，并与男性模型使用同一套图鉴交互。',
    origin: 'builtin',
    qualityStatus: 'approved',
    metrics: {
      fileBytes: 8_134_732,
      triangleCount: 1_168_999,
      meshCount: 133,
      textureCount: 0,
      loadTimeMs: null,
    },
    sourceUrl: 'visual-learning/models/anatomy-female.glb',
    createdAt: Date.UTC(2026, 11, 7),
    reviewedAt: Date.UTC(2026, 11, 7),
    reviewNote: '已核对 GLB 2.0、女性器官来源、Meshopt 压缩、结构命名与教学边界。',
    license: 'CC BY 4.0',
    licenseUrl: ANATOMY_LICENSE_URL,
    attribution: ANATOMY_ATTRIBUTION,
  },
] as const;

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('当前环境不支持本机 GLB 缓存'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('GLB 缓存库打开失败'));
    request.onblocked = () => reject(new Error('GLB 缓存库正被其他页面占用'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('GLB 缓存操作失败'));
  });
}

export async function listCachedVisualModels(): Promise<VisualModelAsset[]> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const rows = await requestResult(transaction.objectStore(STORE_NAME).getAll());
    return (rows as VisualModelAsset[])
      .filter((row) => row.origin === 'local' && row.blob instanceof Blob)
      .sort((left, right) => right.createdAt - left.createdAt);
  } finally {
    database.close();
  }
}

export async function saveCachedVisualModel(asset: VisualModelAsset): Promise<void> {
  if (asset.origin !== 'local' || !asset.blob) {
    throw new Error('只有本地导入的 GLB 需要写入模型缓存');
  }
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    await requestResult(transaction.objectStore(STORE_NAME).put(asset));
  } finally {
    database.close();
  }
}

export async function deleteCachedVisualModel(id: string): Promise<void> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    await requestResult(transaction.objectStore(STORE_NAME).delete(id));
  } finally {
    database.close();
  }
}

export function resolveVisualModelUrl(path: string): string {
  if (/^(?:https?:|blob:|data:)/i.test(path)) return path;
  const base = import.meta.env.BASE_URL || '/';
  return `${base.replace(/\/?$/, '/')}${path.replace(/^\/+/, '')}`;
}

async function createGltfLoader(): Promise<GLTFLoader> {
  await MeshoptDecoder.ready;
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
}

function materialList(material: THREE.Material | THREE.Material[]): THREE.Material[] {
  return Array.isArray(material) ? material : [material];
}

export function measureGltfScene(
  root: THREE.Object3D,
  fileBytes: number,
  loadTimeMs: number | null,
): VisualModelMetrics {
  let triangleCount = 0;
  let meshCount = 0;
  const textures = new Set<THREE.Texture>();
  root.updateMatrixWorld(true);
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    meshCount += 1;
    const geometry = node.geometry;
    const count = geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0;
    triangleCount += Math.floor(count / 3);
    for (const material of materialList(node.material)) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
    }
  });
  return {
    fileBytes,
    triangleCount,
    meshCount,
    textureCount: textures.size,
    loadTimeMs,
  };
}

export function disposeVisualModelObject(root: THREE.Object3D): void {
  const textures = new Set<THREE.Texture>();
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    mesh.geometry?.dispose();
    if (!mesh.material) return;
    for (const material of materialList(mesh.material)) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
      material.dispose();
    }
  });
  for (const texture of textures) texture.dispose();
}

async function parseVisualModelBuffer(
  buffer: ArrayBuffer,
  fileBytes: number,
): Promise<{ metrics: VisualModelMetrics; loadTimeMs: number }> {
  const startedAt = now();
  const loader = await createGltfLoader();
  const gltf = await loader.parseAsync(buffer, '');
  const loadTimeMs = Math.max(1, Math.round(now() - startedAt));
  const metrics = measureGltfScene(gltf.scene, fileBytes, loadTimeMs);
  disposeVisualModelObject(gltf.scene);
  return { metrics, loadTimeMs };
}

export async function inspectVisualModelFile(file: File): Promise<VisualModelMetrics> {
  if (!file.name.toLowerCase().endsWith('.glb')) {
    throw new Error('只支持 .glb 模型文件');
  }
  if (file.size <= 0) throw new Error('模型文件为空');
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error(`模型超过 ${formatModelBytes(MAX_IMPORT_BYTES)}，请先压缩网格`);
  }
  const buffer = await file.arrayBuffer();
  const { metrics } = await parseVisualModelBuffer(buffer, file.size);
  if (metrics.meshCount <= 0) throw new Error('GLB 内没有可显示的网格');
  return metrics;
}

export async function loadVisualModelObject(asset: VisualModelAsset): Promise<LoadedVisualModel> {
  const startedAt = now();
  const loader = await createGltfLoader();
  let scene: THREE.Object3D;
  if (asset.origin === 'local' && asset.blob) {
    const gltf = await loader.parseAsync(await asset.blob.arrayBuffer(), '');
    scene = gltf.scene;
  } else if (asset.sourceUrl) {
    const gltf = await loader.loadAsync(resolveVisualModelUrl(asset.sourceUrl));
    scene = gltf.scene;
  } else {
    throw new Error('模型没有可加载的数据源');
  }
  return {
    scene,
    loadTimeMs: Math.max(1, Math.round(now() - startedAt)),
  };
}

export function formatModelBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatModelCount(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString('zh-CN');
}

export function formatLoadTime(value: number | null | undefined): string {
  if (!value || !Number.isFinite(value)) return '按需测量';
  return `${Math.max(1, Math.round(value))} ms`;
}

export function qualityStatusLabel(status: VisualModelQualityStatus): string {
  if (status === 'approved') return '已通过验收';
  if (status === 'rejected') return '需修复';
  return '待验收';
}

export function visualModelQualityChecks(asset: VisualModelAsset): VisualModelQualityCheck[] {
  return [
    {
      key: 'parse',
      label: '文件解析',
      ok: asset.metrics.meshCount > 0,
      detail: asset.metrics.meshCount > 0 ? 'GLB 可载入并生成场景' : '未读取到网格',
    },
    {
      key: 'scale',
      label: '面数预算',
      ok: asset.metrics.triangleCount > 0 && asset.metrics.triangleCount <= MAX_RECOMMENDED_TRIANGLES,
      detail: `${formatModelCount(asset.metrics.triangleCount)} 三角面 · 建议不超过 ${formatModelCount(MAX_RECOMMENDED_TRIANGLES)}`,
    },
    {
      key: 'structure',
      label: '结构可读',
      ok: asset.metrics.meshCount >= 10,
      detail: `${formatModelCount(asset.metrics.meshCount)} 个网格，可逐结构隔离`,
    },
    {
      key: 'source',
      label: '来源标注',
      ok: !!asset.license && !!asset.attribution,
      detail: asset.license,
    },
  ];
}

function readActiveModelId(): string {
  try {
    return localStorage.getItem(ACTIVE_MODEL_KEY) || DEFAULT_ACTIVE_MODEL_ID;
  } catch {
    return DEFAULT_ACTIVE_MODEL_ID;
  }
}

function persistActiveModelId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_MODEL_KEY, id);
  } catch {
    // 选择只影响本机场景接入，不阻塞模型浏览。
  }
}

function readLoadTimes(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOAD_TIMES_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed)
        .filter((entry): entry is [string, number] =>
          typeof entry[1] === 'number' && Number.isFinite(entry[1]),
        ),
    );
  } catch {
    return {};
  }
}

function createLocalModelId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `visual-glb-${crypto.randomUUID()}`;
  }
  return `visual-glb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function useVisualModelLibrary() {
  const cachedModels = shallowRef<VisualModelAsset[]>([]);
  const activeModelId = ref(readActiveModelId());
  const loadTimes = ref<Record<string, number>>(readLoadTimes());
  const loading = ref(true);
  const busy = ref(false);
  const message = ref('');
  const error = ref('');

  const models = computed(() => [...BUILTIN_VISUAL_MODELS, ...cachedModels.value]);
  const activeModel = computed(() => {
    const selected = models.value.find((model) => model.id === activeModelId.value);
    if (selected?.qualityStatus === 'approved') return selected;
    return BUILTIN_VISUAL_MODELS[0];
  });

  function resetActiveModel(): void {
    activeModelId.value = DEFAULT_ACTIVE_MODEL_ID;
    persistActiveModelId(DEFAULT_ACTIVE_MODEL_ID);
  }

  async function load(): Promise<void> {
    loading.value = true;
    error.value = '';
    try {
      cachedModels.value = await listCachedVisualModels();
      const selected = models.value.find((model) => model.id === activeModelId.value);
      if (selected?.qualityStatus !== 'approved') resetActiveModel();
    } catch (cause) {
      cachedModels.value = [];
      error.value = cause instanceof Error ? cause.message : '本机模型缓存不可用';
      resetActiveModel();
    } finally {
      loading.value = false;
    }
  }

  function selectModel(id: string): void {
    const model = models.value.find((item) => item.id === id);
    if (!model || model.qualityStatus !== 'approved') {
      error.value = '只有通过验收的模型才能接入医学场景';
      return;
    }
    activeModelId.value = id;
    persistActiveModelId(id);
    error.value = '';
    message.value = `医学场景已切换到「${model.name}」`;
  }

  async function importGlb(file: File): Promise<void> {
    busy.value = true;
    error.value = '';
    message.value = '';
    try {
      const metrics = await inspectVisualModelFile(file);
      const createdAt = Date.now();
      const asset: VisualModelAsset = {
        id: createLocalModelId(),
        name: file.name.replace(/\.glb$/i, '') || '本地人体模型',
        description: '本地导入 GLB，完成结构、尺度与教学边界复核后可接入医学场景。',
        origin: 'local',
        qualityStatus: 'pending',
        metrics,
        blob: file,
        createdAt,
        reviewNote: 'GLB 已成功解析。请确认模型尺度、结构命名、面数、贴图与教学使用边界。',
        license: '本地文件 · 由导入者确认许可',
        licenseUrl: '',
        attribution: `本地导入文件：${file.name}`,
      };
      await saveCachedVisualModel(asset);
      cachedModels.value = [asset, ...cachedModels.value];
      message.value = `已缓存「${asset.name}」，当前等待教学可用性验收`;
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : 'GLB 导入失败';
    } finally {
      busy.value = false;
    }
  }

  async function setQualityStatus(
    id: string,
    status: VisualModelQualityStatus,
  ): Promise<void> {
    const model = cachedModels.value.find((item) => item.id === id);
    if (!model) return;
    busy.value = true;
    error.value = '';
    try {
      const updated: VisualModelAsset = {
        ...model,
        qualityStatus: status,
        reviewedAt: status === 'pending' ? undefined : Date.now(),
        reviewNote: status === 'approved'
          ? '已由本机验收：结构、尺度、来源与教学边界可用于医学三维演示。'
          : status === 'rejected'
            ? '已标记为需修复：请检查结构命名、比例、材质或来源后再验收。'
            : '等待重新验收。',
      };
      await saveCachedVisualModel(updated);
      cachedModels.value = cachedModels.value.map((item) => item.id === id ? updated : item);
      if (status !== 'approved' && activeModelId.value === id) resetActiveModel();
      message.value = `「${updated.name}」${qualityStatusLabel(status)}`;
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '验收状态保存失败';
    } finally {
      busy.value = false;
    }
  }

  async function removeModel(id: string): Promise<void> {
    const model = cachedModels.value.find((item) => item.id === id);
    if (!model) return;
    busy.value = true;
    error.value = '';
    try {
      await deleteCachedVisualModel(id);
      cachedModels.value = cachedModels.value.filter((item) => item.id !== id);
      if (activeModelId.value === id) resetActiveModel();
      message.value = `已删除「${model.name}」及本机缓存`;
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '模型缓存删除失败';
    } finally {
      busy.value = false;
    }
  }

  function recordLoadTime(id: string, value: number): void {
    if (!Number.isFinite(value) || value <= 0) return;
    const next = { ...loadTimes.value, [id]: Math.round(value) };
    loadTimes.value = next;
    try {
      localStorage.setItem(LOAD_TIMES_KEY, JSON.stringify(next));
    } catch {
      // 加载耗时只是诊断信息，存储失败不影响模型使用。
    }
  }

  return {
    models,
    activeModel,
    activeModelId,
    loadTimes,
    loading,
    busy,
    message,
    error,
    load,
    selectModel,
    importGlb,
    approveModel: (id: string) => setQualityStatus(id, 'approved'),
    rejectModel: (id: string) => setQualityStatus(id, 'rejected'),
    removeModel,
    recordLoadTime,
  };
}
