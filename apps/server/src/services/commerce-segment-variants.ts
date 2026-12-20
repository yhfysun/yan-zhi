/**
 * 镜头级候选与重做（2026-12-19，融入 ClipForge C6）。
 *
 * ★ 为什么不动 core ClipSegment：clip-project.ts 的归一化对段字段有白名单校验
 *   （脏值会被丢弃或钳制），贸然加 variants 字段可能让现网工程读写漂移。
 *   带货镜头候选属**流水线侧**关注点，独立存储更安全。
 *
 * 模型：每个脚本段（segId）可累积多个候选（variant），旧候选保留。
 * - 重做一个镜头 = 生成新候选追加，不整片重跑。
 * - 切换选中候选 = 写 selectedVariantId，渲染时取该候选的 mediaFile。
 *
 * 存储：会话产物目录下 video-commerce-variants.json（随工程走，不污染 DB）。
 */
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolveArtifactDirFor } from '../host-bridge.js';
import { createLogger } from './logger.js';

const logger = createLogger('commerce-variants');
const VARIANTS_FILE = 'video-commerce-variants.json';

export interface SegmentVariant {
  id: string;
  segId: string;
  /** 候选画面/视频的本机路径 */
  mediaFile: string;
  /** 生成该候选用的 prompt（便于复现/对比） */
  prompt?: string;
  /** 自评/模型评分（可选，用于「挑最好」） */
  score?: number;
  createdAt: number;
}

export interface SegmentVariantsState {
  /** segId → 候选列表 */
  [segId: string]: {
    variants: SegmentVariant[];
    selectedVariantId?: string;
  };
}

function variantsPath(conversationId?: string): string {
  const dir = resolveArtifactDirFor({ conversationId, category: 'intermediate' }).dir;
  return `${dir}/${VARIANTS_FILE}`;
}

async function loadVariants(conversationId?: string): Promise<SegmentVariantsState> {
  try {
    const raw = await fs.readFile(variantsPath(conversationId), 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function saveVariants(conversationId: string | undefined, state: SegmentVariantsState): Promise<void> {
  const path = variantsPath(conversationId);
  await fs.mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
  await fs.writeFile(path, JSON.stringify(state, null, 2), 'utf8');
}

/** 追加一个候选镜头（重做时调用），返回新候选 id。 */
export async function addSegmentVariant(
  conversationId: string | undefined,
  segId: string,
  input: { mediaFile: string; prompt?: string; score?: number },
): Promise<string> {
  const state = await loadVariants(conversationId);
  const entry = state[segId] || { variants: [] };
  const id = `var-${randomUUID().slice(0, 8)}`;
  entry.variants.push({
    id,
    segId,
    mediaFile: input.mediaFile,
    prompt: input.prompt,
    score: input.score,
    createdAt: Date.now(),
  });
  // 首个候选自动选中
  if (!entry.selectedVariantId) entry.selectedVariantId = id;
  // 候选上限 8，超出丢最旧的（原候选保留但不过度堆积）
  if (entry.variants.length > 8) {
    const dropId = entry.variants[0].id;
    entry.variants = entry.variants.slice(1);
    if (entry.selectedVariantId === dropId) entry.selectedVariantId = entry.variants[0]?.id;
  }
  state[segId] = entry;
  await saveVariants(conversationId, state);
  logger.info(`[variants] seg=${segId} 新增候选 ${id} (共 ${entry.variants.length})`);
  return id;
}

/** 切换某段选中的候选。 */
export async function selectSegmentVariant(
  conversationId: string | undefined,
  segId: string,
  variantId: string,
): Promise<boolean> {
  const state = await loadVariants(conversationId);
  const entry = state[segId];
  if (!entry || !entry.variants.some((v) => v.id === variantId)) return false;
  entry.selectedVariantId = variantId;
  await saveVariants(conversationId, state);
  return true;
}

/** 取某段当前选中的候选（渲染时替换 clips[].file 用）。 */
export async function getSelectedVariant(
  conversationId: string | undefined,
  segId: string,
): Promise<SegmentVariant | null> {
  const state = await loadVariants(conversationId);
  const entry = state[segId];
  if (!entry?.selectedVariantId) return null;
  return entry.variants.find((v) => v.id === entry.selectedVariantId) || null;
}

/** 列出所有段的候选（前端「查看历史候选」面板用）。 */
export async function listVariants(conversationId: string | undefined): Promise<SegmentVariantsState> {
  return loadVariants(conversationId);
}

/**
 * 把候选应用回 ClipProject 的 clips（渲染前置）。
 * 按 segId↔clip.label 或传入映射，把选中候选的 mediaFile 写回 clip.file。
 */
export async function applyVariantsToProject(
  conversationId: string | undefined,
  clips: Array<{ id: string; label?: string; file: string }>,
  segIdByClipLabel: Record<string, string>,
): Promise<Array<{ id: string; file: string }>> {
  const state = await loadVariants(conversationId);
  return clips.map((c) => {
    const segId = segIdByClipLabel[c.label || ''];
    if (!segId) return { id: c.id, file: c.file };
    const entry = state[segId];
    const selected = entry?.variants.find((v) => v.id === entry.selectedVariantId);
    return selected ? { id: c.id, file: selected.mediaFile } : { id: c.id, file: c.file };
  });
}
