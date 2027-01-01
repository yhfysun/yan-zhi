/**
 * 选择式提示词编译器（纯函数，无 DB / 网络，可直接单测）。
 *
 * 输入：项目 brief + BrandKit 事实 + 样板 + 用户选中的模块 + 当前账号真实媒体能力。
 * 输出：结构化 VisualPlan + 每个模块的受控生成调用 + 事实/宣称/能力告警。
 *
 * 纪律：
 * - 未填写的事实保持为空，绝不由模型或编译器自行补全；
 * - 命中 BrandKit 禁用宣称的内容不进入生成 prompt，并以 blocking 警告暴露；
 * - 版式层文字由确定性渲染器完成，生图 prompt 只描述视觉层（背景/场景/光线/氛围）。
 */
import { randomUUID } from 'node:crypto';
import { visualContracts } from '@yan-zhi/shared';
import type {
  VisualGenerationCall,
  VisualModule,
  VisualPlan,
  VisualProjectBrief,
  VisualTemplate,
  VisualWarning,
} from '@yan-zhi/shared';

const {
  findVisualForbiddenClaims,
  normalizeVisualLayoutSpec,
  sanitizeVisualCopy,
  validateVisualPlan,
} = visualContracts;

export interface VisualBrandFacts {
  projectId: string;
  revision: number;
  brandName?: string;
  colors?: string[];
  forbiddenClaims?: string[];
}

export interface VisualMediaCapabilities {
  /** 当前账号是否有可用的文生图模型 / 引擎。 */
  hasImageModel: boolean;
  /** 所选通道是否支持以参考图做图生图 / 主体保留。 */
  supportsImageToImage: boolean;
  /** 已上传且可作为参考的商品图路径。 */
  sourceImagePath?: string;
  provider?: string;
  platformId?: string;
  model?: string;
  engine?: 'cloud' | 'comfyui';
}

export interface VisualCompileInput {
  projectId: string;
  template: VisualTemplate;
  modules: VisualModule[];
  brief: VisualProjectBrief;
  target?: VisualPlan['target'];
  delivery?: VisualPlan['delivery'];
  brand?: VisualBrandFacts | null;
  capabilities: VisualMediaCapabilities;
}

export interface VisualCompileResult {
  plan: VisualPlan;
  calls: VisualGenerationCall[];
  warnings: VisualWarning[];
  errors: string[];
}

function fillFactSlots(
  text: string | undefined,
  brief: VisualProjectBrief,
  brand: VisualBrandFacts | null | undefined,
): { text: string; refs: string[]; missing: string[] } {
  const refs: string[] = [];
  const missing: string[] = [];
  const points = Array.isArray(brief.sellingPoints) ? brief.sellingPoints : [];
  const values: Record<string, string> = {
    productName: sanitizeVisualCopy(brief.productName, 120),
    brandName: sanitizeVisualCopy(brand?.brandName, 120),
    sellingPoint1: sanitizeVisualCopy(points[0], 200),
    sellingPoint2: sanitizeVisualCopy(points[1], 200),
    sellingPoint3: sanitizeVisualCopy(points[2], 200),
  };
  const out = String(text || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_all, key: string) => {
    const value = values[key];
    if (!value) {
      missing.push(key);
      return '';
    }
    refs.push(key);
    return value;
  });
  return { text: out.replace(/\s{2,}/g, ' ').trim(), refs: [...new Set(refs)], missing: [...new Set(missing)] };
}

function removeForbiddenSentences(text: string, forbiddenClaims: string[]): string {
  const sentences = text.split(/(?<=[。！？；.!?;])\s*/).filter(Boolean);
  const kept = sentences.filter((s) => !forbiddenClaims.some((c) => c && s.toLowerCase().includes(c.toLowerCase())));
  return kept.join(' ').trim();
}

/** 视觉层 prompt：不写中文正文与商品包装承诺，版式层另行确定性渲染。 */
export function compileVisualModulePrompt(input: {
  module: VisualModule;
  title: string;
  body: string;
  style: string;
  capabilities: VisualMediaCapabilities;
  extraNote?: string;
}): string {
  const parts = [
    `视觉Layer：${input.style} 风格的${input.module.type}模块画面`,
    '仅生成背景、场景、光线与氛围，不生成任何文字、logo、价格或可读字符',
  ];
  if (input.capabilities.supportsImageToImage && input.capabilities.sourceImagePath) {
    parts.push('参考随附商品图保留主体构图，但不承诺包装细节一致');
  }
  if (input.title) parts.push(`画面主题：${input.title}`);
  const note = sanitizeVisualCopy(input.extraNote || input.module.extraNote, 300);
  if (note) parts.push(`补充要求：${note}`);
  return parts.join('；');
}

export function compileVisualPlan(input: VisualCompileInput): VisualCompileResult {
  const warnings: VisualWarning[] = [];
  const errors: string[] = [];
  const template = input.template;
  const forbiddenClaims = Array.isArray(input.brand?.forbiddenClaims) ? input.brand!.forbiddenClaims! : [];
  const selected = input.modules.length ? input.modules : template.modules;
  if (!selected.length) {
    return {
      plan: {} as VisualPlan,
      calls: [],
      warnings: [{ code: 'UNVERIFIED_FACT', message: '至少需要选择一个模块', severity: 'blocking' }],
      errors: ['至少需要选择一个模块'],
    };
  }
  if (!input.capabilities.hasImageModel) {
    warnings.push({
      code: 'NO_IMAGE_MODEL',
      message: '当前账号没有可用生图模型，将以文字版式（layout-only）导出；可在模型平台配置生图模型后再生成模块配图',
      severity: 'warning',
    });
  }
  if (input.capabilities.sourceImagePath && !input.capabilities.supportsImageToImage) {
    warnings.push({
      code: 'NO_IMAGE_CAPABILITY',
      message: '当前生图通道不支持以商品图做图生图/主体保留，不会声称原包装已保留',
      severity: 'warning',
    });
    warnings.push({
      code: 'PRODUCT_APPEARANCE_RISK',
      message: '商品外观可能变化，建议重拍、使用实拍原图或切换支持图生图的通道',
      severity: 'warning',
    });
  }

  const calls: VisualGenerationCall[] = [];
  const compiledModules: VisualModule[] = selected.map((raw, index) => {
    const titleSlot = fillFactSlots(raw.title, input.brief, input.brand);
    const bodySlot = fillFactSlots(raw.body, input.brief, input.brand);
    const missing = [...new Set([...titleSlot.missing, ...bodySlot.missing])];
    for (const key of missing) {
      warnings.push({
        code: 'UNVERIFIED_FACT',
        moduleId: raw.id,
        message: `模块「${raw.id}」的事实占位符 {{${key}}} 未填写，已留空，不自动编造`,
        severity: 'warning',
      });
    }
    const unsafeTitle = removeForbiddenSentences(titleSlot.text, forbiddenClaims);
    const unsafeBody = removeForbiddenSentences(bodySlot.text, forbiddenClaims);
    const hits = findVisualForbiddenClaims(
      [{ ...raw, title: titleSlot.text, body: bodySlot.text }],
      forbiddenClaims,
    );
    for (const hit of hits) {
      warnings.push({
        code: 'FORBIDDEN_CLAIM',
        moduleId: raw.id,
        message: `模块「${raw.id}」命中 BrandKit 禁用宣称「${hit.claim}」，已从生成内容中剔除`,
        severity: 'blocking',
      });
    }
    const effectiveRenderMode: VisualModule['renderMode'] = !input.capabilities.hasImageModel
      ? 'layout-only'
      : raw.renderMode;
    const module: VisualModule = {
      ...raw,
      order: index,
      title: unsafeTitle,
      body: unsafeBody,
      factRefs: [...new Set([...titleSlot.refs, ...bodySlot.refs])],
      layoutSpec: normalizeVisualLayoutSpec(raw.layoutSpec),
      assetSlots: Array.isArray(raw.assetSlots) ? raw.assetSlots.map((s) => ({ ...s })) : [],
      renderMode: effectiveRenderMode,
    };
    if (effectiveRenderMode !== 'layout-only' && input.capabilities.hasImageModel) {
      calls.push({
        moduleId: module.id,
        tool: 'api_image_generate',
        prompt: compileVisualModulePrompt({
          module,
          title: module.title || '',
          body: module.body || '',
          style: template.style,
          capabilities: input.capabilities,
        }),
        size: `${template.canvas.width}x${template.canvas.height}`,
        model: input.capabilities.model,
        platformId: input.capabilities.platformId,
        engine: input.capabilities.engine,
        ...(input.capabilities.supportsImageToImage && input.capabilities.sourceImagePath
          ? { images: [input.capabilities.sourceImagePath] }
          : {}),
      });
    } else {
      calls.push({ moduleId: module.id, tool: 'layout-only' });
    }
    return module;
  });

  const plan: VisualPlan = {
    id: `vplan_${randomUUID().slice(0, 12)}`,
    projectId: input.projectId,
    templateId: template.id,
    templateVersion: template.version,
    ...(input.brand ? { brandKitProjectId: input.brand.projectId, brandRevision: input.brand.revision } : {}),
    target: input.target || template.target,
    delivery: input.delivery || 'both',
    canvas: { ...template.canvas },
    modules: compiledModules,
    warnings,
    createdAt: Date.now(),
  };
  const validation = validateVisualPlan(plan);
  errors.push(...validation.errors);
  return { plan, calls, warnings, errors };
}
