/**
 * 视觉项目资产血缘与参数快照。
 *
 * 原则：
 * - `conversation_file` 仍是文件存在与交付展示的权威登记，本模块只补项目归属/血缘/参数/选版；
 * - 派生一律非破坏式：输出新文件、新 VisualAsset，`parentAssetIds` 指向原资产，原图不覆盖；
 * - 失败不得登记为 ready 资产，也不得把原图/参考图冒充新结果。
 */
import { randomUUID } from 'node:crypto';
import { visualContracts } from '@yan-zhi/shared';
import type { VisualAsset, VisualPlan } from '@yan-zhi/shared';
import { registerArtifactFile } from './artifact-hooks.js';
import {
  getVisualProject, insertVisualAsset, listVisualAssets, updateVisualAssetStatus,
  getVisualAsset, setVisualAssetConversationFileId,
} from './visual-project-store.js';

const { sanitizeVisualCopy } = visualContracts;

export interface NewVisualAssetInput {
  projectId: string;
  userId: string;
  kind: VisualAsset['kind'];
  role: VisualAsset['role'];
  operation: VisualAsset['operation'];
  parentAssetIds?: string[];
  filePath?: string;
  url?: string;
  name?: string;
  provider?: string;
  platformId?: string;
  model?: string;
  engine?: string;
  params?: Record<string, unknown>;
  prompt?: string;
  mask?: Record<string, unknown>;
  status?: VisualAsset['status'];
  sourceLicense?: string;
  sourceUrl?: string;
  error?: string;
}

/** 登记一个资产；失败资产仅保留失败记录，不进 conversation_file。 */
export async function recordVisualAsset(input: NewVisualAssetInput): Promise<VisualAsset> {
  const project = getVisualProject(input.projectId, input.userId);
  if (!project) throw new Error('视觉项目不存在');
  const failed = input.status === 'failed' || !!input.error || (!input.filePath && !input.url);
  const asset: VisualAsset = {
    id: `va_${randomUUID().slice(0, 12)}`,
    projectId: input.projectId,
    kind: input.kind,
    role: input.role,
    parentAssetIds: input.parentAssetIds || [],
    operation: input.operation,
    params: input.params || {},
    status: failed ? 'failed' : (input.status || 'ready'),
    ...(input.filePath ? { filePath: input.filePath } : {}),
    ...(input.url ? { url: input.url } : {}),
    ...(input.name ? { name: sanitizeVisualCopy(input.name, 200) } : {}),
    ...(input.provider ? { provider: input.provider } : {}),
    ...(input.platformId ? { platformId: input.platformId } : {}),
    ...(input.model ? { model: input.model } : {}),
    ...(input.engine ? { engine: input.engine } : {}),
    ...(input.prompt ? { prompt: sanitizeVisualCopy(input.prompt, 4000) } : {}),
    ...(input.mask ? { mask: input.mask } : {}),
    ...(input.sourceLicense ? { sourceLicense: input.sourceLicense } : {}),
    ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
    ...(input.error ? { error: sanitizeVisualCopy(input.error, 500) } : {}),
    createdAt: Date.now(),
  };
  insertVisualAsset(asset);
  if (!failed && input.filePath) {
    const cfId = await registerArtifactFile({
      conversationId: project.projectConversationId,
      userId: input.userId,
      filePath: input.filePath,
      name: asset.name || input.filePath.split(/[/\\]/).pop(),
      category: input.kind === 'export' ? 'deliverable' : 'intermediate',
      source: 'visual-studio',
      generatorModel: input.model,
    });
    if (cfId) {
      setVisualAssetConversationFileId(asset.id, input.projectId, cfId);
      asset.conversationFileId = cfId;
    }
  }
  return asset;
}

/** 派生新版本（不覆盖父资产）。 */
export async function deriveVisualAsset(
  parent: VisualAsset,
  input: Omit<NewVisualAssetInput, 'projectId' | 'userId' | 'parentAssetIds'> & { userId: string },
): Promise<VisualAsset> {
  return recordVisualAsset({
    ...input,
    projectId: parent.projectId,
    parentAssetIds: [...new Set([...parent.parentAssetIds, parent.id])],
  });
}

export function selectVisualAsset(assetId: string, projectId: string): VisualAsset | null {
  return updateVisualAssetStatus(assetId, projectId, 'selected');
}

export function rejectVisualAsset(assetId: string, projectId: string, reason?: string): VisualAsset | null {
  return updateVisualAssetStatus(assetId, projectId, 'rejected', reason);
}

/** 按模块选中资产解析渲染图路径映射。 */
export function buildVisualModuleImageMap(
  plan: VisualPlan,
  selectedAssetIds: string[] = [],
): Record<string, string> {
  const assets = listVisualAssets(plan.projectId);
  const byId = new Map<string, VisualAsset>(assets.map((a) => [a.id, a]));
  const map: Record<string, string> = {};
  for (const mod of plan.modules) {
    const slot = mod.assetSlots.find((s) => s.selectedAssetId);
    const assetId = slot?.selectedAssetId || selectedAssetIds.find((id) => byId.get(id)?.name?.includes(mod.id));
    if (!assetId) continue;
    const asset = byId.get(assetId);
    if (asset && asset.status !== 'failed' && asset.filePath) map[mod.id] = asset.filePath;
  }
  return map;
}

export function getVisualAssetForExport(assetId: string, projectId: string): VisualAsset | null {
  const asset = getVisualAsset(assetId, projectId);
  return asset && asset.status !== 'failed' && asset.filePath ? asset : null;
}
