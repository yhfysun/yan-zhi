/**
 * 视觉创作（商品详情页 / 主图 / 海报）共享契约与纯函数校验。
 *
 * 设计边界（与 docs/豆包创作调研与言智融入方案-2026-12-30.md §5 对齐）：
 * - `VisualPlan` 是生成前可编辑方案、生成参数与一切导出的稳定中间态；
 * - `layoutSpec` 是受控 schema，禁止把任意 HTML / 脚本交给渲染器执行；
 * - `VisualAsset` 只补 `conversation_file` 丢失的项目归属、血缘、参数和选版，不复制文件存储；
 * - `VisualProject` 必须绑定 `projectConversationId`，供产物登记与目录定位共用。
 */

export const VISUAL_TARGETS = [
  'detail-page',
  'hero-image',
  'poster',
  'social-set',
  'presentation',
] as const;
export type VisualTarget = (typeof VISUAL_TARGETS)[number];

export const VISUAL_DELIVERIES = ['pages', 'long-image', 'both'] as const;
export type VisualDelivery = (typeof VISUAL_DELIVERIES)[number];

export const VISUAL_MODULE_TYPES = [
  'hero', 'pain', 'feature', 'scenario', 'step', 'spec', 'proof', 'compare', 'brand', 'cta',
] as const;
export type VisualModuleType = (typeof VISUAL_MODULE_TYPES)[number];

export const VISUAL_MODULE_LABELS: Record<VisualModuleType, string> = {
  hero: '首屏定调',
  pain: '痛点 / 场景',
  feature: '核心卖点',
  scenario: '使用场景',
  step: '使用步骤',
  spec: '参数规格',
  proof: '对比 / 证明',
  compare: '对比',
  brand: '品牌 / 信任',
  cta: '行动引导',
};

export const VISUAL_RENDER_MODES = ['layout-only', 'image-only', 'image-plus-layout'] as const;
export type VisualRenderMode = (typeof VISUAL_RENDER_MODES)[number];

export const VISUAL_ASSET_KINDS = ['source', 'generated', 'derived', 'layout', 'export'] as const;
export type VisualAssetKind = (typeof VISUAL_ASSET_KINDS)[number];

export const VISUAL_ASSET_ROLES = [
  'product', 'reference', 'background', 'module-image', 'poster', 'video', 'ppt', 'other',
] as const;
export type VisualAssetRole = (typeof VISUAL_ASSET_ROLES)[number];

export const VISUAL_ASSET_OPERATIONS = [
  'upload', 'text-to-image', 'image-to-image', 'region-edit', 'compose', 'image-to-video', 'export',
] as const;
export type VisualAssetOperation = (typeof VISUAL_ASSET_OPERATIONS)[number];

export const VISUAL_ASSET_STATUSES = ['ready', 'selected', 'rejected', 'failed'] as const;
export type VisualAssetStatus = (typeof VISUAL_ASSET_STATUSES)[number];

export const VISUAL_WARNING_CODES = [
  'UNVERIFIED_FACT',
  'FORBIDDEN_CLAIM',
  'NO_IMAGE_MODEL',
  'NO_IMAGE_CAPABILITY',
  'PRODUCT_APPEARANCE_RISK',
  'NO_FIRST_FRAME_ENGINE',
] as const;
export type VisualWarningCode = (typeof VISUAL_WARNING_CODES)[number];

/** 受控版式 schema：任何未列出的键都会被 normalizeVisualLayoutSpec 丢弃。 */
export interface VisualLayoutSpec {
  background?: string;
  accentColor?: string;
  textColor?: string;
  titleSize?: number;
  bodySize?: number;
  align?: 'left' | 'center' | 'right';
  imageFit?: 'cover' | 'contain';
  imagePosition?: 'top' | 'bottom' | 'left' | 'right' | 'background';
  padding?: number;
  gap?: number;
  /** 短标签纯文本（≤24 字符），不接受富文本/HTML。 */
  badge?: string;
  height?: number;
}

export interface VisualAssetSlot {
  id: string;
  role: string;
  selectedAssetId?: string;
}

export interface VisualWarning {
  code: VisualWarningCode;
  message: string;
  moduleId?: string;
  severity: 'info' | 'warning' | 'blocking';
}

export interface VisualModule {
  id: string;
  type: VisualModuleType;
  order: number;
  title?: string;
  body?: string;
  factRefs?: string[];
  layoutSpec: VisualLayoutSpec;
  assetSlots: VisualAssetSlot[];
  renderMode: VisualRenderMode;
  /** 用户对该模块的补充要求；只进编译后 prompt，不直接展示。 */
  extraNote?: string;
}

export interface VisualPlan {
  id: string;
  projectId: string;
  templateId: string;
  templateVersion: number;
  brandKitProjectId?: string;
  brandRevision?: number;
  target: VisualTarget;
  delivery: VisualDelivery;
  canvas: { width: number; height: number; unit: 'px' };
  modules: VisualModule[];
  warnings: VisualWarning[];
  createdAt: number;
}

export interface VisualTemplate {
  id: string;
  version: number;
  name: string;
  summary: string;
  /** 原创 / 授权来源，缩略图必须与其一致可追溯。 */
  source: 'builtin-original' | 'workspace';
  license: string;
  target: VisualTarget;
  canvas: { width: number; height: number; unit: 'px' };
  /** 相对静态资源路径或 dataURL，供 UI 直接展示真实成品预览。 */
  thumbnail: string;
  style: string;
  mainColor: string;
  suitableForChineseCopy: boolean;
  requiredAssetTypes: string[];
  modules: VisualModule[];
  builtin: boolean;
}

export interface VisualAsset {
  id: string;
  projectId: string;
  conversationFileId?: string;
  kind: VisualAssetKind;
  role: VisualAssetRole;
  parentAssetIds: string[];
  operation: VisualAssetOperation;
  provider?: string;
  platformId?: string;
  model?: string;
  engine?: string;
  params: Record<string, unknown>;
  prompt?: string;
  mask?: Record<string, unknown>;
  status: VisualAssetStatus;
  filePath?: string;
  url?: string;
  name?: string;
  sourceLicense?: string;
  sourceUrl?: string;
  rejectionReason?: string;
  /** 生成失败时的真实原因；不得登记为 ready 资产。 */
  error?: string;
  createdAt: number;
}

export interface VisualProjectBrief {
  productName?: string;
  sellingPoints: string[];
  rawNotes?: string;
  sourceImagePath?: string;
  sourceImageUrl?: string;
}

export interface VisualProject {
  id: string;
  userId: string;
  /** 稳定项目主会话 id：conversation_file 外键与产物目录键的共同来源。 */
  projectConversationId: string;
  name: string;
  workspaceDir?: string;
  brandKitProjectId?: string;
  brandRevision?: number;
  templateId?: string;
  templateVersion?: number;
  brief: VisualProjectBrief;
  currentPlanId?: string;
  selectedAssetIds: string[];
  /** 多媒体工作室分类 key（默认 image），供统一分类项目台聚合。 */
  category?: string;
  /** 项目状态：draft / in-progress / delivered。 */
  status?: string;
  createdAt: number;
  updatedAt: number;
}

export interface VisualGenerationCall {
  moduleId: string;
  tool: 'api_image_generate' | 'layout-only';
  prompt?: string;
  size?: string;
  model?: string;
  platformId?: string;
  engine?: 'cloud' | 'comfyui';
  images?: string[];
}

export interface VisualPresentationPlan {
  projectId: string;
  title: string;
  slides: Array<{
    layout: 'cover' | 'heading' | 'bullets' | 'image' | 'table';
    title?: string;
    body?: string;
    items?: string[];
    imageAssetIds?: string[];
    header?: string[];
    rows?: string[][];
  }>;
}

const VISUAL_LAYOUT_KEYS = new Set([
  'background', 'accentColor', 'textColor', 'titleSize', 'bodySize', 'align',
  'imageFit', 'imagePosition', 'padding', 'gap', 'badge', 'height',
]);
const COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const HTML_TAG_RE = /<\s*\/?\s*[a-zA-Z][^>]*>/;
const SCRIPT_RE = /javascript:|on[a-z]+\s*=|<\s*script/i;

/** 颜色白名单：非 hex 直接回落，禁止注入任意 CSS 表达式。 */
export function sanitizeVisualColor(value: unknown, fallback?: string): string | undefined {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return COLOR_RE.test(trimmed) ? trimmed : fallback;
}

function clampInt(value: unknown, min: number, max: number, fallback?: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** 受控版式归一化：丢未知键、限幅、拒绝危险文本。 */
export function normalizeVisualLayoutSpec(input: unknown): VisualLayoutSpec {
  const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const spec: VisualLayoutSpec = {};
  const bg = sanitizeVisualColor(raw.background);
  if (bg) spec.background = bg;
  const accent = sanitizeVisualColor(raw.accentColor);
  if (accent) spec.accentColor = accent;
  const text = sanitizeVisualColor(raw.textColor);
  if (text) spec.textColor = text;
  const titleSize = clampInt(raw.titleSize, 12, 120);
  if (titleSize !== undefined) spec.titleSize = titleSize;
  const bodySize = clampInt(raw.bodySize, 10, 60);
  if (bodySize !== undefined) spec.bodySize = bodySize;
  const align = raw.align;
  if (align === 'left' || align === 'center' || align === 'right') spec.align = align;
  const imageFit = raw.imageFit;
  if (imageFit === 'cover' || imageFit === 'contain') spec.imageFit = imageFit;
  const imagePosition = raw.imagePosition;
  if (imagePosition === 'top' || imagePosition === 'bottom' || imagePosition === 'left'
      || imagePosition === 'right' || imagePosition === 'background') spec.imagePosition = imagePosition;
  const padding = clampInt(raw.padding, 0, 160);
  if (padding !== undefined) spec.padding = padding;
  const gap = clampInt(raw.gap, 0, 80);
  if (gap !== undefined) spec.gap = gap;
  const height = clampInt(raw.height, 240, 2400);
  if (height !== undefined) spec.height = height;
  if (typeof raw.badge === 'string') {
    const badge = raw.badge.trim().slice(0, 24);
    if (badge && !HTML_TAG_RE.test(badge) && !SCRIPT_RE.test(badge)) spec.badge = badge;
  }
  return spec;
}

/** 文案纯文本消毒：去标签与脚本协议，不替用户编造事实。 */
export function sanitizeVisualCopy(value: unknown, maxLen = 2000): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<\s*\/?\s*[a-zA-Z][^>]*>/g, '')
    .replace(/javascript:/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/** HTML 转义（渲染器唯一出口，避免结构化文案注入）。 */
export function escapeVisualHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

/** 按给定 id 顺序重排模块；缺失 id 追加到末尾，保证顺序稳定。 */
export function reorderVisualModules(modules: VisualModule[], order: string[]): VisualModule[] {
  const index = new Map(order.map((id, i) => [id, i]));
  return [...modules]
    .sort((a, b) => {
      const ai = index.has(a.id) ? index.get(a.id)! : Number.MAX_SAFE_INTEGER;
      const bi = index.has(b.id) ? index.get(b.id)! : Number.MAX_SAFE_INTEGER;
      return ai - bi || a.order - b.order || a.id.localeCompare(b.id);
    })
    .map((m, i) => ({ ...m, order: i }));
}

/** 检查禁用宣称是否出现在模块文案中（大小写不敏感）。 */
export function findVisualForbiddenClaims(
  modules: VisualModule[],
  forbiddenClaims: string[],
): Array<{ moduleId: string; claim: string }> {
  const hits: Array<{ moduleId: string; claim: string }> = [];
  for (const claim of forbiddenClaims) {
    const needle = String(claim || '').trim();
    if (!needle) continue;
    for (const mod of modules) {
      const text = `${mod.title || ''} ${mod.body || ''} ${mod.extraNote || ''}`;
      if (text.toLowerCase().includes(needle.toLowerCase())) {
        hits.push({ moduleId: mod.id, claim: needle });
      }
    }
  }
  return hits;
}

/** VisualPlan 结构校验：字段合法性与受控版式，不依赖服务端/DB。 */
export function validateVisualPlan(input: unknown): { ok: boolean; errors: string[]; warnings: VisualWarning[] } {
  const errors: string[] = [];
  const warnings: VisualWarning[] = [];
  if (!input || typeof input !== 'object') {
    return { ok: false, errors: ['VisualPlan 必须是对象'], warnings };
  }
  const plan = input as Partial<VisualPlan>;
  if (typeof plan.id !== 'string' || !plan.id) errors.push('缺少 plan.id');
  if (typeof plan.projectId !== 'string' || !plan.projectId) errors.push('缺少 plan.projectId');
  if (typeof plan.templateId !== 'string' || !plan.templateId) errors.push('缺少 plan.templateId');
  if (typeof plan.templateVersion !== 'number' || plan.templateVersion < 1) errors.push('templateVersion 非法');
  if (!VISUAL_TARGETS.includes(plan.target as VisualTarget)) errors.push('target 非法');
  if (!VISUAL_DELIVERIES.includes(plan.delivery as VisualDelivery)) errors.push('delivery 非法');
  if (!plan.canvas || typeof plan.canvas.width !== 'number' || plan.canvas.width < 100
      || typeof plan.canvas.height !== 'number' || plan.canvas.height < 100 || plan.canvas.unit !== 'px') {
    errors.push('canvas 尺寸非法');
  }
  if (!Array.isArray(plan.modules) || plan.modules.length === 0) {
    errors.push('至少需要 1 个模块');
    return { ok: false, errors, warnings };
  }
  const ids = new Set<string>();
  for (const mod of plan.modules) {
    if (!mod || typeof mod !== 'object') { errors.push('模块必须是对象'); continue; }
    if (typeof mod.id !== 'string' || !mod.id || ids.has(mod.id)) errors.push('模块 id 重复或为空');
    else ids.add(mod.id);
    if (!VISUAL_MODULE_TYPES.includes(mod.type)) errors.push(`模块 ${mod.id} 类型非法`);
    if (!VISUAL_RENDER_MODES.includes(mod.renderMode)) errors.push(`模块 ${mod.id} 渲染模式非法`);
    if (mod.layoutSpec && typeof mod.layoutSpec === 'object') {
      const extras = Object.keys(mod.layoutSpec).filter((k) => !VISUAL_LAYOUT_KEYS.has(k));
      // 受控 schema：未知键一律视为非法输入，避免静默丢弃后 UI 以为生效
      if (extras.length) errors.push(`模块 ${mod.id} 含不受支持的版式键: ${extras.join(',')}`);
    }
    if (typeof mod.title === 'string' && (HTML_TAG_RE.test(mod.title) || SCRIPT_RE.test(mod.title))) {
      errors.push(`模块 ${mod.id} 标题含非法标记`);
    }
    if (typeof mod.body === 'string' && (HTML_TAG_RE.test(mod.body) || SCRIPT_RE.test(mod.body))) {
      errors.push(`模块 ${mod.id} 正文含非法标记`);
    }
    if (!Array.isArray(mod.assetSlots)) errors.push(`模块 ${mod.id} assetSlots 必须是数组`);
  }
  if (Array.isArray(plan.warnings)) {
    for (const w of plan.warnings) {
      if (w && w.severity === 'blocking') warnings.push(w);
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}
