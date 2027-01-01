/**
 * 视觉项目跨形态交付：可编辑 PPT（.doyz → doyz export）与带货视频入参。
 *
 * 关键结论（方案 §7.2 / §12）：
 * - 办公模板 `office_templates.py#render_slides` 无图片槽，不能用于带图汇报；
 * - `doyzlib/pptx_out.py` 支持 `image` / `heading` / `paragraph` / `bullets` / `table` 块，
 *   因此把 PresentationPlan 编译成 `.doyz` presentation 再导出，保证真实可编辑文本与图片；
 * - 视频侧只产出入参与首帧能力判定，复用现有 `video-commerce-director.ts`，不造第二套流水线。
 */
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { getPythonScript, runPythonScript } from '@yan-zhi/core';
import { visualContracts } from '@yan-zhi/shared';
import type { VisualAsset, VisualPlan, VisualPresentationPlan, VisualProject } from '@yan-zhi/shared';
import { registerArtifactFile } from './artifact-hooks.js';

const { sanitizeVisualCopy } = visualContracts;

export function buildVisualPresentationPlan(
  project: VisualProject,
  plan: VisualPlan,
  assets: VisualAsset[],
): VisualPresentationPlan {
  const ready = assets.filter((a) => a.status !== 'failed' && a.filePath);
  const title = sanitizeVisualCopy(project.brief.productName || project.name, 120) || '视觉项目汇报';
  const slides: VisualPresentationPlan['slides'] = [
    { layout: 'cover', title, body: '言智视觉创作项目汇报' },
    {
      layout: 'bullets',
      title: '项目概览与已确认卖点',
      items: (project.brief.sellingPoints || []).map((p) => sanitizeVisualCopy(p, 200)).filter(Boolean),
    },
  ];
  for (const mod of plan.modules) {
    const bound = mod.assetSlots
      .map((s) => ready.find((a) => a.id === s.selectedAssetId))
      .filter((a): a is VisualAsset => !!a);
    slides.push({
      layout: bound.length ? 'image' : 'bullets',
      title: sanitizeVisualCopy(mod.title, 120) || mod.type,
      body: sanitizeVisualCopy(mod.body, 600),
      items: mod.body ? [sanitizeVisualCopy(mod.body, 600)] : [],
      imageAssetIds: bound.map((a) => a.id),
    });
  }
  const poster = ready.find((a) => a.role === 'poster' || a.role === 'product');
  if (poster) {
    slides.push({ layout: 'image', title: '主视觉交付', imageAssetIds: [poster.id] });
  }
  slides.push({ layout: 'bullets', title: '结论与后续', items: ['可继续换背景、生成海报或送入带货视频'] });
  return { projectId: project.id, title, slides };
}

/** 生成合法 .doyz presentation JSON（文本与图片均为真实可编辑对象）。 */
export function buildVisualDoyzDocument(
  presentation: VisualPresentationPlan,
  assets: VisualAsset[],
): Record<string, unknown> {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const slides = presentation.slides.map((slide) => {
    const blocks: Array<Record<string, unknown>> = [];
    if (slide.title && slide.layout === 'cover') {
      blocks.push({ type: 'heading', level: 1, text: slide.title });
    } else if (slide.title) {
      blocks.push({ type: 'heading', level: 2, text: slide.title });
    }
    if (slide.body && slide.layout !== 'cover') {
      blocks.push({ type: 'paragraph', text: slide.body });
    }
    if (slide.items?.length) {
      blocks.push({ type: 'bullets', items: slide.items });
    }
    for (const assetId of slide.imageAssetIds || []) {
      const asset = byId.get(assetId);
      if (asset?.filePath) {
        blocks.push({ type: 'image', src: asset.filePath, widthCm: 20 });
      }
    }
    return { layout: 'title', title: slide.title || '', blocks };
  });
  return {
    format: 'doyz',
    version: 1,
    kind: 'presentation',
    meta: { title: presentation.title, author: '言智视觉创作', created: new Date().toISOString().slice(0, 10) },
    styles: { font: '微软雅黑', headingFont: '微软雅黑', accent: '0F766E' },
    page: { size: '16:9', orientation: 'landscape' },
    charts: {},
    slides,
  };
}

export async function exportVisualPresentationToPptx(input: {
  project: VisualProject;
  plan: VisualPlan;
  assets: VisualAsset[];
  outDir: string;
  userId: string;
}): Promise<{ doyzPath: string; pptxPath: string; presentation: VisualPresentationPlan }> {
  const presentation = buildVisualPresentationPlan(input.project, input.plan, input.assets);
  const doc = buildVisualDoyzDocument(presentation, input.assets);
  await fsp.mkdir(input.outDir, { recursive: true });
  const base = '视觉项目汇报';
  const doyzPath = path.join(input.outDir, `${base}.doyz`);
  const pptxPath = path.join(input.outDir, `${base}.pptx`);
  await fsp.writeFile(doyzPath, JSON.stringify(doc, null, 2), 'utf8');
  await registerArtifactFile({
    conversationId: input.project.projectConversationId,
    userId: input.userId,
    filePath: doyzPath,
    name: `${base}.doyz`,
    category: 'intermediate',
    source: 'visual-studio',
  });
  const script = getPythonScript('doyz/doyz.py');
  if (!script) throw new Error('doyz 脚本缺失（python-tools/doyz/doyz.py）');
  const run = await runPythonScript(script, ['export', doyzPath, '--to', 'pptx', '-o', pptxPath], { timeout: 180000 });
  if (run.exitCode !== 0) {
    throw new Error(`可编辑 PPT 导出失败：${(run.stderr || run.stdout || '').slice(0, 300)}`);
  }
  const stat = await fsp.stat(pptxPath);
  if (!stat.isFile() || stat.size === 0) throw new Error('可编辑 PPT 导出结果为空');
  const cfId = await registerArtifactFile({
    conversationId: input.project.projectConversationId,
    userId: input.userId,
    filePath: pptxPath,
    name: `${base}.pptx`,
    category: 'deliverable',
    source: 'visual-studio',
  });
  return { doyzPath, pptxPath, presentation, ...(cfId ? { conversationFileId: cfId } : {}) };
}

/** 带货视频入参 + 首帧能力判定（不新建第二套流水线）。 */
export function buildVisualVideoHandoff(input: {
  project: VisualProject;
  plan: VisualPlan;
  assets: VisualAsset[];
  capabilities: { cloudFirstFrame: boolean; comfyuiReady: boolean };
}): {
  product: { name: string; imageUrl?: string; sellingPoints: string[] };
  brandRevision?: number;
  motionMode: 'static' | 'i2v';
  reason?: string;
} {
  const ready = input.assets.filter((a) => a.status !== 'failed' && (a.filePath || a.url));
  const hero = ready.find((a) => a.role === 'poster') || ready.find((a) => a.role === 'product') || ready[0];
  const canI2v = input.capabilities.comfyuiReady;
  return {
    product: {
      name: sanitizeVisualCopy(input.project.brief.productName || input.project.name, 120),
      ...(hero?.url || hero?.filePath ? { imageUrl: hero.url || hero.filePath } : {}),
      sellingPoints: (input.project.brief.sellingPoints || []).map((p) => sanitizeVisualCopy(p, 200)),
    },
    ...(input.project.brandRevision !== undefined ? { brandRevision: input.project.brandRevision } : {}),
    motionMode: canI2v ? 'i2v' : 'static',
    ...(canI2v ? {} : {
      reason: input.capabilities.cloudFirstFrame
        ? '云端图生视频首帧未开放，默认静帧动效；本机 ComfyUI 就绪后可选 i2v'
        : '当前无可用首帧图生视频引擎，按静帧动效处理（不冒充图生视频）',
    }),
  };
}
