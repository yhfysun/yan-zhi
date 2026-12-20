import type { DesignPromptConfig, DesignPromptTask } from './design-prompt-compiler';

export type DesignExpressionKind = 'line-art' | 'stylized-2d' | 'render-3d' | 'prompt-pack';
export type DesignExpressionStatus = 'draft' | 'queued' | 'running' | 'done' | 'failed';

export interface DesignExpressionArtifact {
  name: string;
  url?: string;
  mimeType?: string;
}

export interface DesignExpressionJob {
  id: string;
  projectId: string;
  sourceRevision: number;
  kind: DesignExpressionKind;
  title: string;
  sourceView: string;
  sourceType?: 'line-art' | 'viewport' | 'upload' | 'reference';
  promptTask?: DesignPromptTask;
  promptConfig?: DesignPromptConfig;
  compiledPrompt?: string;
  negativePrompt?: string;
  /** 工程线稿经用户手工编辑后的 SVG 快照，用于历史恢复与再次导出。 */
  sourceSvg?: string;
  provider?: string;
  status: DesignExpressionStatus;
  artifacts: DesignExpressionArtifact[];
  error?: string;
  createdAt: string;
}

export interface CreateDesignExpressionJobInput {
  projectId: string;
  sourceRevision: number;
  kind: DesignExpressionKind;
  title: string;
  sourceView: string;
  sourceType?: DesignExpressionJob['sourceType'];
  promptTask?: DesignPromptTask;
  promptConfig?: DesignPromptConfig;
  compiledPrompt?: string;
  negativePrompt?: string;
  sourceSvg?: string;
  provider?: string;
  status?: DesignExpressionStatus;
  artifacts?: DesignExpressionArtifact[];
  error?: string;
}

const EXPRESSION_KIND_LABELS: Record<DesignExpressionKind, string> = {
  'line-art': '工程线稿',
  'stylized-2d': '风格化 2D',
  'render-3d': '3D 效果图',
  'prompt-pack': '提示词包',
};

export function designExpressionKindLabel(kind: DesignExpressionKind): string {
  return EXPRESSION_KIND_LABELS[kind];
}

export function createDesignExpressionJob(
  input: CreateDesignExpressionJobInput,
  now: Date | number = new Date(),
): DesignExpressionJob {
  const date = now instanceof Date ? now : new Date(now);
  const createdAt = date.toISOString();
  const id = `expr-${date.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    projectId: input.projectId,
    sourceRevision: Math.max(1, Math.floor(input.sourceRevision)),
    kind: input.kind,
    title: input.title.trim() || designExpressionKindLabel(input.kind),
    sourceView: input.sourceView.trim(),
    ...(input.sourceType ? { sourceType: input.sourceType } : {}),
    ...(input.promptTask ? { promptTask: input.promptTask } : {}),
    ...(input.promptConfig ? { promptConfig: { ...input.promptConfig } } : {}),
    ...(input.compiledPrompt ? { compiledPrompt: input.compiledPrompt } : {}),
    ...(input.negativePrompt ? { negativePrompt: input.negativePrompt } : {}),
    ...(input.sourceSvg ? { sourceSvg: input.sourceSvg } : {}),
    ...(input.provider ? { provider: input.provider } : {}),
    status: input.status || 'draft',
    artifacts: (input.artifacts || []).map((artifact) => ({ ...artifact })),
    ...(input.error ? { error: input.error } : {}),
    createdAt,
  };
}

export function sanitizeDesignExpressionJobs(value: unknown): DesignExpressionJob[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is DesignExpressionJob => (
      !!item
      && typeof item === 'object'
      && typeof (item as DesignExpressionJob).id === 'string'
      && typeof (item as DesignExpressionJob).projectId === 'string'
      && typeof (item as DesignExpressionJob).sourceRevision === 'number'
      && ['line-art', 'stylized-2d', 'render-3d', 'prompt-pack'].includes((item as DesignExpressionJob).kind)
    ))
    .map((item) => ({
      ...item,
      title: typeof item.title === 'string' ? item.title : designExpressionKindLabel(item.kind),
      sourceView: typeof item.sourceView === 'string' ? item.sourceView : '',
      status: ['draft', 'queued', 'running', 'done', 'failed'].includes(item.status) ? item.status : 'draft',
      artifacts: Array.isArray(item.artifacts) ? item.artifacts.filter((artifact) => artifact && typeof artifact.name === 'string') : [],
      ...(typeof item.sourceSvg === 'string' && item.sourceSvg.includes('<svg') ? { sourceSvg: item.sourceSvg } : {}),
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date(0).toISOString(),
    }))
    .slice(0, 30);
}
