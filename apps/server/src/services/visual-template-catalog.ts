/**
 * 视觉创作样板目录（内置原创样板 + 工作区样板）。
 *
 * 纪律（对齐方案 §5.5）：
 * - 首期只做言智原创 / 明确授权样板，不抓取或复刻他人商品页与「爆款」；
 * - 样板带 version，项目保存实际使用版本；
 * - 样板缩略图由受控 SVG 生成器产出自有版式预览（dataURL），可加载且来源可追溯；
 * - 样板不写死平台比例以外的固定商品文案，也不保存商品事实。
 */
import { visualContracts } from '@yan-zhi/shared';
import type { VisualModule, VisualTemplate } from '@yan-zhi/shared';

const { escapeVisualHtml, normalizeVisualLayoutSpec } = visualContracts;

function mod(
  id: string,
  type: VisualModule['type'],
  order: number,
  title: string,
  body: string,
  layoutSpec: Record<string, unknown>,
  renderMode: VisualModule['renderMode'] = 'image-plus-layout',
): VisualModule {
  return {
    id,
    type,
    order,
    title,
    body,
    layoutSpec: normalizeVisualLayoutSpec(layoutSpec),
    assetSlots: [{ id: `${id}-image`, role: 'module-image' }],
    renderMode,
  };
}

const DETAIL_MODULES: VisualModule[] = [
  mod('hero', 'hero', 0, '{{productName}}', '{{sellingPoint1}}', {
    background: '#0F766E', accentColor: '#F59E0B', textColor: '#FFFFFF',
    titleSize: 56, bodySize: 24, align: 'left', imagePosition: 'right',
    padding: 56, gap: 24, height: 900, badge: '新品呈现',
  }),
  mod('feature', 'feature', 1, '核心卖点', '{{sellingPoint1}}｜{{sellingPoint2}}', {
    background: '#F8FAFC', accentColor: '#0F766E', textColor: '#0F172A',
    titleSize: 40, bodySize: 22, align: 'left', imagePosition: 'top',
    padding: 48, gap: 20, height: 820,
  }),
  mod('scenario', 'scenario', 2, '使用场景', '在真实场景中呈现产品价值', {
    background: '#FFF7ED', accentColor: '#D97706', textColor: '#1F2937',
    titleSize: 40, bodySize: 22, align: 'left', imagePosition: 'bottom',
    padding: 48, gap: 20, height: 820,
  }),
  mod('step', 'step', 3, '使用步骤', '一步一步完成体验', {
    background: '#FFFFFF', accentColor: '#0F766E', textColor: '#0F172A',
    titleSize: 38, bodySize: 22, align: 'center', imagePosition: 'top',
    padding: 44, gap: 18, height: 760,
  }),
  mod('spec', 'spec', 4, '参数规格', '以已确认事实为准，未填项留空', {
    background: '#F1F5F9', accentColor: '#0F766E', textColor: '#0F172A',
    titleSize: 36, bodySize: 20, align: 'left', imagePosition: 'left',
    padding: 44, gap: 18, height: 680, renderMode: 'layout-only',
  }),
  mod('cta', 'cta', 5, '立即了解', '{{productName}}', {
    background: '#0F172A', accentColor: '#F59E0B', textColor: '#FFFFFF',
    titleSize: 44, bodySize: 22, align: 'center', imagePosition: 'background',
    padding: 48, gap: 20, height: 560,
  }),
];

const HERO_MODULES: VisualModule[] = [
  mod('hero', 'hero', 0, '{{productName}}', '{{sellingPoint1}}', {
    background: '#FFFFFF', accentColor: '#0F766E', textColor: '#0F172A',
    titleSize: 60, bodySize: 26, align: 'left', imagePosition: 'right',
    padding: 64, gap: 24, height: 1024, badge: '主视觉',
  }),
  mod('cta', 'cta', 1, '核心卖点', '{{sellingPoint2}}', {
    background: '#0F766E', accentColor: '#F59E0B', textColor: '#FFFFFF',
    titleSize: 42, bodySize: 24, align: 'center', imagePosition: 'background',
    padding: 48, gap: 20, height: 420,
  }),
];

const POSTER_MODULES: VisualModule[] = [
  mod('hero', 'hero', 0, '{{productName}}', '{{sellingPoint1}}', {
    background: '#1E1B4B', accentColor: '#FBBF24', textColor: '#FFFFFF',
    titleSize: 64, bodySize: 28, align: 'center', imagePosition: 'background',
    padding: 64, gap: 28, height: 1200, badge: '活动主题',
  }),
  mod('feature', 'feature', 1, '活动亮点', '{{sellingPoint2}}', {
    background: '#312E81', accentColor: '#FBBF24', textColor: '#F8FAFC',
    titleSize: 40, bodySize: 24, align: 'left', imagePosition: 'top',
    padding: 48, gap: 20, height: 680,
  }),
];

const SOCIAL_MODULES: VisualModule[] = [
  mod('hero', 'hero', 0, '{{productName}}', '{{sellingPoint1}}', {
    background: '#ECFEFF', accentColor: '#0891B2', textColor: '#0F172A',
    titleSize: 52, bodySize: 26, align: 'left', imagePosition: 'right',
    padding: 56, gap: 22, height: 1080, badge: '图 01',
  }),
  mod('feature', 'feature', 1, '卖点速览', '{{sellingPoint2}}', {
    background: '#F0FDF4', accentColor: '#16A34A', textColor: '#0F172A',
    titleSize: 46, bodySize: 24, align: 'left', imagePosition: 'bottom',
    padding: 56, gap: 22, height: 1080, badge: '图 02',
  }),
  mod('cta', 'cta', 2, '了解更多', '{{productName}}', {
    background: '#0F172A', accentColor: '#22D3EE', textColor: '#FFFFFF',
    titleSize: 48, bodySize: 24, align: 'center', imagePosition: 'background',
    padding: 56, gap: 22, height: 1080, badge: '图 03',
  }),
];

/** 用样板自身版式信息生成原创 SVG 预览（不是外部抓取图，也不是占位灰框）。 */
export function buildVisualTemplateThumbnailSvg(template: VisualTemplate): string {
  const w = 320;
  const h = 240;
  const first = template.modules[0];
  const spec = first?.layoutSpec || {};
  const bg = spec.background || '#0F766E';
  const accent = spec.accentColor || '#F59E0B';
  const text = spec.textColor || '#FFFFFF';
  const title = escapeVisualHtml(template.name);
  const style = escapeVisualHtml(template.style);
  const moduleBars = template.modules.slice(0, 4).map((m, i) =>
    `<rect x="20" y="${92 + i * 32}" width="${Math.max(80, 260 - i * 28)}" height="18" rx="4" fill="${escapeVisualHtml(m.layoutSpec.accentColor || accent)}" opacity="${(0.9 - i * 0.16).toFixed(2)}"/>`,
  ).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
  <rect width="${w}" height="${h}" fill="${escapeVisualHtml(bg)}"/>
  <rect x="0" y="0" width="10" height="${h}" fill="${escapeVisualHtml(accent)}"/>
  <text x="24" y="44" fill="${escapeVisualHtml(text)}" font-family="sans-serif" font-size="22" font-weight="700">${title}</text>
  <text x="24" y="70" fill="${escapeVisualHtml(text)}" font-family="sans-serif" font-size="12" opacity="0.85">${style} · ${template.modules.length} 模块</text>
  <rect x="20" y="84" width="280" height="142" rx="10" fill="#000000" opacity="0.12"/>
  ${moduleBars}
  <circle cx="264" cy="184" r="28" fill="${escapeVisualHtml(accent)}" opacity="0.85"/>
</svg>`;
}

function withThumbnail(tpl: Omit<VisualTemplate, 'thumbnail'>): VisualTemplate {
  const ready: VisualTemplate = { ...tpl, thumbnail: '' };
  const svg = buildVisualTemplateThumbnailSvg(ready);
  return {
    ...ready,
    thumbnail: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`,
  };
}

const BUILTIN_TEMPLATES: VisualTemplate[] = [
  withThumbnail({
    id: 'tpl_visual_detail',
    version: 1,
    name: '电商详情页',
    summary: '首屏定调 → 卖点 → 场景 → 步骤 → 规格 → 引导，逐页与长图共用版式',
    source: 'builtin-original',
    license: '言智原创样板，可自由复用与二次编辑',
    target: 'detail-page',
    canvas: { width: 750, height: 1200, unit: 'px' },
    style: '清爽商务 · 青金配色',
    mainColor: '#0F766E',
    suitableForChineseCopy: true,
    requiredAssetTypes: ['商品主图', '场景图', '细节图'],
    modules: DETAIL_MODULES,
    builtin: true,
  }),
  withThumbnail({
    id: 'tpl_visual_hero',
    version: 1,
    name: '商品主图',
    summary: '主体居右、标题居左的双栏主视觉，适合平台方图与列表展示',
    source: 'builtin-original',
    license: '言智原创样板，可自由复用与二次编辑',
    target: 'hero-image',
    canvas: { width: 1024, height: 1024, unit: 'px' },
    style: '极简白底 · 青金强调',
    mainColor: '#0F766E',
    suitableForChineseCopy: true,
    requiredAssetTypes: ['透明底或白底商品图'],
    modules: HERO_MODULES,
    builtin: true,
  }),
  withThumbnail({
    id: 'tpl_visual_poster',
    version: 1,
    name: '活动海报',
    summary: '大标题定调 + 亮点区，适合活动主视觉与宣传投放',
    source: 'builtin-original',
    license: '言智原创样板，可自由复用与二次编辑',
    target: 'poster',
    canvas: { width: 900, height: 1200, unit: 'px' },
    style: '深紫鎏金 · 强对比',
    mainColor: '#1E1B4B',
    suitableForChineseCopy: true,
    requiredAssetTypes: ['商品图或场景背景'],
    modules: POSTER_MODULES,
    builtin: true,
  }),
  withThumbnail({
    id: 'tpl_visual_social',
    version: 1,
    name: '社媒方形套图',
    summary: '同风格 3 张方形图，按模块顺序交付，也可合成长图',
    source: 'builtin-original',
    license: '言智原创样板，可自由复用与二次编辑',
    target: 'social-set',
    canvas: { width: 1080, height: 1080, unit: 'px' },
    style: '明快清晰 · 多色分组',
    mainColor: '#0891B2',
    suitableForChineseCopy: true,
    requiredAssetTypes: ['商品图', '使用场景图'],
    modules: SOCIAL_MODULES,
    builtin: true,
  }),
];

export function listVisualTemplates(): VisualTemplate[] {
  return BUILTIN_TEMPLATES.map((t) => ({
    ...t,
    modules: t.modules.map((m) => ({
      ...m,
      layoutSpec: { ...m.layoutSpec },
      assetSlots: m.assetSlots.map((s) => ({ ...s })),
    })),
  }));
}

export function getVisualTemplate(templateId: string, version?: number): VisualTemplate | null {
  const found = BUILTIN_TEMPLATES.find(
    (t) => t.id === templateId && (version === undefined || t.version === version),
  );
  return found ? listVisualTemplates().find((t) => t.id === found.id) || null : null;
}
