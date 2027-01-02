/**
 * 视觉创作 API（项目 / 样板 / VisualPlan 闸门 / 生成 / 局部改稿 / 交付 / BrandKit 共享）。
 *
 * 挂载在 /api/visual，位于全局 requireLicense 之下；业务身份走 authMiddleware。
 * BrandKit 路由直接调用 services/brand-kit.ts，不依赖 shop-ops 插件启用状态。
 */
import { Router, type Request, type Response } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import { executeApiTool } from '../mcp/api-tool-executor.js';
import { resolveArtifactDirFor } from '../services/artifact-dir.js';
import { streamAdapterFile } from '../services/platform-files.js';
import { guessMime } from '../utils/mime.js';
import { getBrandKit, getBrandKitByWorkspace, listBrandKits, upsertBrandKit } from '../services/brand-kit.js';
import { probeComfyui } from '../services/comfyui-client.js';
import { buildVisualModuleImageMap, recordVisualAsset, rejectVisualAsset, selectVisualAsset } from '../services/visual-assets.js';
import { buildVisualVideoHandoff, exportVisualPresentationToPptx } from '../services/visual-delivery.js';
import { compileVisualPlan, type VisualMediaCapabilities } from '../services/visual-prompt-compiler.js';
import { executeVisualGeneration } from '../services/visual-generator.js';
import {
  createVisualProject, deleteVisualProject, getVisualAsset, getVisualPlan, getVisualPlanCalls,
  getVisualPlanStatus, getVisualProject, listVisualAssets, listVisualProjects,
  saveVisualPlan, saveVisualPlanCalls, updateVisualProject,
} from '../services/visual-project-store.js';
import { processRegionEdit } from '../services/visual-region-edit.js';
import { getVisualTemplate, listVisualTemplates } from '../services/visual-template-catalog.js';
import type { VisualModule, VisualPlan, VisualProjectBrief, VisualTarget, VisualDelivery } from '@yan-zhi/shared';

const router = Router();
router.use(authMiddleware);

function uid(req: Request): string {
  return String(req.user?.userId || 'guest');
}

function err(res: Response, code: number, message: string) {
  return res.status(code).json({ error: message });
}

/** 当前账号真实可用媒体能力（只读，不假定任何模型可用）。 */
async function resolveMediaCapabilities(userId: string): Promise<VisualMediaCapabilities> {
  // 与 executeApiTool#resolveMediaPlatform 同一可见性闸门：平台 llm_enabled=0 时
  // 不能报「生图可用」，否则能力探测与真实执行口径漂移。
  const rows = db.prepare(
    `SELECT m.id, m.model_id, m.alias, m.platform_id, m.type, m.enabled
     FROM model m JOIN platform p ON p.id = m.platform_id
     WHERE m.user_id = ? AND m.enabled = 1 AND m.visible = 1 AND p.llm_enabled = 1
     ORDER BY m.priority DESC`,
  ).all(userId) as Array<{ id: string; model_id: string; alias: string | null; platform_id: string; type: string }>;
  const image = rows.find((r) => r.type === 'image');
  const probe = await probeComfyui().catch(() => ({ status: 'not_connected' as const }));
  const comfyuiReady = probe.status === 'ready';
  return {
    hasImageModel: !!image || comfyuiReady,
    supportsImageToImage: comfyuiReady,
    ...(image ? { model: image.alias || image.model_id, platformId: image.platform_id, provider: 'platform' } : {}),
    ...(comfyuiReady && !image ? { engine: 'comfyui' as const } : {}),
  };
}

router.get('/capabilities', async (req: Request, res: Response) => {
  const capabilities = await resolveMediaCapabilities(uid(req));
  const comfyui = await probeComfyui().catch(() => ({ status: 'not_connected', detail: '未连接' }));
  return res.json({ data: { capabilities, comfyui: { status: comfyui.status, detail: comfyui.detail } } });
});

router.get('/templates', (_req: Request, res: Response) => {
  return res.json({ data: listVisualTemplates() });
});

// ── BrandKit 共享出口（不依赖 shop-ops 插件） ──────────────────────────────
router.get('/brand-kits', (req: Request, res: Response) => {
  return res.json({ data: listBrandKits(uid(req)) });
});

router.get('/brand-kits/by-workspace', (req: Request, res: Response) => {
  const workspaceDir = String(req.query.workspaceDir || '').trim();
  if (!workspaceDir) return err(res, 400, '缺少 workspaceDir');
  return res.json({ data: getBrandKitByWorkspace(uid(req), workspaceDir) });
});

router.get('/brand-kits/:projectId', (req: Request, res: Response) => {
  return res.json({ data: getBrandKit(uid(req), req.params.projectId) });
});

router.put('/brand-kits/:projectId', (req: Request, res: Response) => {
  const body = req.body || {};
  if (!body || typeof body !== 'object') return err(res, 400, '请求体非法');
  try {
    return res.json({ data: upsertBrandKit(uid(req), req.params.projectId, body) });
  } catch (e) {
    return err(res, 400, e instanceof Error ? e.message : '保存品牌包失败');
  }
});

// ── 项目 CRUD ─────────────────────────────────────────────────────────────
router.get('/projects', (req: Request, res: Response) => {
  return res.json({ data: listVisualProjects(uid(req)) });
});

router.post('/projects', (req: Request, res: Response) => {
  const body = req.body || {};
  const name = String(body.name || '').trim() || '未命名视觉项目';
  const brief: VisualProjectBrief = {
    productName: String(body.brief?.productName || '').trim(),
    sellingPoints: Array.isArray(body.brief?.sellingPoints)
      ? body.brief.sellingPoints.map((x: unknown) => String(x || '').trim()).filter(Boolean).slice(0, 12)
      : [],
    rawNotes: String(body.brief?.rawNotes || '').slice(0, 2000),
    ...(body.brief?.sourceImagePath ? { sourceImagePath: String(body.brief.sourceImagePath) } : {}),
  };
  const template = body.templateId ? getVisualTemplate(String(body.templateId)) : null;
  if (body.templateId && !template) return err(res, 404, '样板不存在');
  const project = createVisualProject({
    userId: uid(req),
    name,
    workspaceDir: body.workspaceDir ? String(body.workspaceDir) : undefined,
    brandKitProjectId: body.brandKitProjectId ? String(body.brandKitProjectId) : undefined,
    brief,
  });
  if (template) {
    updateVisualProject(project.id, uid(req), { templateId: template.id, templateVersion: template.version });
  }
  return res.status(201).json({ data: getVisualProject(project.id, uid(req)) });
});

router.get('/projects/:id', (req: Request, res: Response) => {
  const project = getVisualProject(req.params.id, uid(req));
  if (!project) return err(res, 404, '视觉项目不存在');
  const plan = project.currentPlanId ? getVisualPlan(project.currentPlanId, project.id) : null;
  const brandKitProjectId = project.brandKitProjectId;
  return res.json({
    data: {
      project,
      plan,
      calls: plan ? getVisualPlanCalls(plan.id) : [],
      planStatus: project.currentPlanId ? getVisualPlanStatus(project.currentPlanId) : null,
      assets: listVisualAssets(project.id),
      brandKit: brandKitProjectId ? getBrandKit(uid(req), brandKitProjectId) : null,
    },
  });
});

router.patch('/projects/:id', (req: Request, res: Response) => {
  const body = req.body || {};
  const patch: Parameters<typeof updateVisualProject>[2] = {};
  if (body.name !== undefined) patch.name = String(body.name).trim();
  if (body.brief !== undefined) patch.brief = body.brief;
  if (body.templateId !== undefined) patch.templateId = String(body.templateId);
  if (body.templateVersion !== undefined) patch.templateVersion = Number(body.templateVersion);
  if (body.brandKitProjectId !== undefined) patch.brandKitProjectId = body.brandKitProjectId ? String(body.brandKitProjectId) : undefined;
  if (body.brandRevision !== undefined) patch.brandRevision = Number(body.brandRevision);
  if (body.selectedAssetIds !== undefined) patch.selectedAssetIds = Array.isArray(body.selectedAssetIds) ? body.selectedAssetIds : [];
  const updated = updateVisualProject(req.params.id, uid(req), patch);
  return updated ? res.json({ data: updated }) : err(res, 404, '视觉项目不存在');
});

router.delete('/projects/:id', (req: Request, res: Response) => {
  return deleteVisualProject(req.params.id, uid(req))
    ? res.json({ data: { deleted: true } })
    : err(res, 404, '视觉项目不存在');
});

/** 编译 VisualPlan（不调用任何付费模型，用户可编辑后再确认）。 */
router.post('/projects/:id/plan', async (req: Request, res: Response) => {
  const project = getVisualProject(req.params.id, uid(req));
  if (!project) return err(res, 404, '视觉项目不存在');
  const body = req.body || {};
  const template = getVisualTemplate(String(body.templateId || project.templateId || ''));
  if (!template) return err(res, 404, '请先选择样板');
  const capabilities = await resolveMediaCapabilities(uid(req));
  if (body.sourceImagePath) capabilities.sourceImagePath = String(body.sourceImagePath);
  else if (project.brief.sourceImagePath) capabilities.sourceImagePath = project.brief.sourceImagePath;
  const brandId = body.brandKitProjectId || project.brandKitProjectId;
  const brand = brandId ? getBrandKit(uid(req), String(brandId)) : null;
  const modules: VisualModule[] = Array.isArray(body.modules) && body.modules.length
    ? body.modules
    : template.modules;
  const result = compileVisualPlan({
    projectId: project.id,
    template,
    modules,
    brief: project.brief,
    target: (body.target as VisualTarget) || undefined,
    delivery: (body.delivery as VisualDelivery) || undefined,
    brand: brand ? {
      projectId: brand.projectId,
      revision: brand.revision,
      brandName: brand.brandName,
      colors: brand.colors,
      forbiddenClaims: brand.forbiddenClaims,
    } : null,
    capabilities,
  });
  if (result.errors.length) return err(res, 400, result.errors.join('；'));
  // 项目级选中资产继承到新方案的未绑定模块，避免重编译后原图绑定丢失。
  const selectedIds = project.selectedAssetIds.length
    ? project.selectedAssetIds
    : listVisualAssets(project.id).filter((a) => a.status === 'selected').map((a) => a.id);
  if (selectedIds.length) {
    let cursor = 0;
    for (const mod of result.plan.modules) {
      if (mod.assetSlots.some((s) => s.selectedAssetId) || cursor >= selectedIds.length) continue;
      const slot = mod.assetSlots[0];
      if (slot) slot.selectedAssetId = selectedIds[cursor++];
      else mod.assetSlots.push({ id: `${mod.id}-image`, role: 'module-image', selectedAssetId: selectedIds[cursor++] });
    }
  }
  saveVisualPlan(project.id, result.plan, 'draft');
  saveVisualPlanCalls(result.plan.id, result.calls);
  updateVisualProject(project.id, uid(req), {
    currentPlanId: result.plan.id,
    templateId: template.id,
    templateVersion: template.version,
    ...(brand ? { brandKitProjectId: brand.projectId, brandRevision: brand.revision } : {}),
  });
  return res.json({ data: { plan: result.plan, calls: result.calls, warnings: result.warnings, capabilities } });
});

router.post('/projects/:id/plan/confirm', (req: Request, res: Response) => {
  const project = getVisualProject(req.params.id, uid(req));
  if (!project) return err(res, 404, '视觉项目不存在');
  const planId = String(req.body?.planId || project.currentPlanId || '');
  const plan = planId ? getVisualPlan(planId, project.id) : null;
  if (!plan) return err(res, 404, '方案不存在');
  if (plan.warnings.some((w) => w.severity === 'blocking')) {
    return err(res, 400, '方案存在阻断性问题（如命中禁用宣称），请先修改后再确认');
  }
  saveVisualPlan(project.id, plan, 'confirmed');
  return res.json({ data: { plan, confirmed: true } });
});

/** 执行生成（必须先确认方案）；支持 onlyModuleIds 局部重试。 */
router.post('/projects/:id/generate', async (req: Request, res: Response) => {
  const project = getVisualProject(req.params.id, uid(req));
  if (!project) return err(res, 404, '视觉项目不存在');
  const planId = String(req.body?.planId || project.currentPlanId || '');
  const plan = planId ? getVisualPlan(planId, project.id) : null;
  if (!plan) return err(res, 404, '方案不存在');
  if (getVisualPlanStatus(plan.id) !== 'confirmed') {
    return err(res, 409, '请先确认方案再执行生成');
  }
  // 用编译阶段保存的 calls，保证实际执行的 prompt 与方案审计一致。
  const calls = getVisualPlanCalls(plan.id);
  const outDir = resolveArtifactDirFor({
    conversationId: project.projectConversationId,
    category: 'deliverable',
  }).dir;
  const onlyModuleIds = Array.isArray(req.body?.onlyModuleIds)
    ? req.body.onlyModuleIds.map((x: unknown) => String(x))
    : undefined;
  const outcome = await executeVisualGeneration({
    project, plan, calls, userId: uid(req), outDir, onlyModuleIds,
  });
  return res.json({
    data: {
      plan,
      assets: outcome.assets,
      errors: outcome.errors,
      pageFiles: outcome.pageFiles,
      longFile: outcome.longFile,
    },
  });
});

/** 登记原图 / 选版 / 拒绝（非破坏式，原图不覆盖）。 */
router.post('/projects/:id/assets', async (req: Request, res: Response) => {
  const userId = uid(req);
  const project = getVisualProject(req.params.id, userId);
  if (!project) return err(res, 404, '视觉项目不存在');
  const body = req.body || {};
  if (body.action === 'select') {
    const asset = selectVisualAsset(String(body.assetId || ''), project.id);
    if (!asset) return err(res, 404, '资产不存在');
    // 绑定选中资产到当前计划的首个未绑定模块，使确定性渲染直接使用真实原图/交付图。
    const plan = project.currentPlanId ? getVisualPlan(project.currentPlanId, project.id) : null;
    if (plan && plan.modules.length) {
      const mod = plan.modules.find((m) => !m.assetSlots.some((s) => s.selectedAssetId)) || plan.modules[0];
      const slot = mod.assetSlots[0];
      if (slot) slot.selectedAssetId = asset.id;
      else mod.assetSlots.push({ id: `${mod.id}-image`, role: 'module-image', selectedAssetId: asset.id });
      saveVisualPlan(project.id, plan, getVisualPlanStatus(plan.id) || 'draft');
    }
    // 同步项目级选中资产，保证重编译方案后绑定不丢。
    updateVisualProject(project.id, userId, {
      selectedAssetIds: [...new Set([...project.selectedAssetIds, asset.id])],
    });
    return res.json({ data: asset });
  }
  if (body.action === 'reject') {
    const asset = rejectVisualAsset(String(body.assetId || ''), project.id, body.reason ? String(body.reason) : undefined);
    return asset ? res.json({ data: asset }) : err(res, 404, '资产不存在');
  }
  const filePath = String(body.filePath || '').trim();
  if (!filePath || !path.isAbsolute(filePath) || !fs.existsSync(filePath)) {
    return err(res, 400, '请传入存在且为本机绝对路径的图片');
  }
  // 外部图片复制到项目 uploads 目录再登记，保证预览放行且不依赖用户原路径长期存在。
  const allowedRoots = (['upload', 'intermediate', 'deliverable'] as const)
    .map((category) => path.resolve(resolveArtifactDirFor({ conversationId: project.projectConversationId, category }).dir));
  let finalPath = path.resolve(filePath);
  if (!allowedRoots.some((root) => finalPath !== root && finalPath.startsWith(`${root}${path.sep}`))) {
    const uploads = resolveArtifactDirFor({ conversationId: project.projectConversationId, category: 'upload' }).dir;
    await fsp.mkdir(uploads, { recursive: true });
    const safe = path.basename(filePath).replace(/[^A-Za-z0-9._\u4e00-\u9fa5-]/g, '_').slice(0, 80);
    finalPath = path.join(uploads, `${Date.now()}-${safe}`);
    await fsp.copyFile(filePath, finalPath);
  }
  const asset = await recordVisualAsset({
    projectId: project.id,
    userId,
    kind: 'source',
    role: body.role === 'reference' ? 'reference' : 'product',
    operation: 'upload',
    filePath: finalPath,
    name: body.name ? String(body.name) : path.basename(finalPath),
    sourceLicense: body.sourceLicense ? String(body.sourceLicense) : undefined,
    sourceUrl: body.sourceUrl ? String(body.sourceUrl) : undefined,
  });
  if (project.brief && !project.brief.sourceImagePath) {
    updateVisualProject(project.id, userId, {
      brief: { ...project.brief, sourceImagePath: finalPath },
    });
  }
  return res.status(201).json({ data: asset });
});

/** 局部改稿：复用公共 processRegionEdit，输出新版本与原图血缘。 */
router.post('/projects/:id/region-edit', async (req: Request, res: Response) => {
  const userId = uid(req);
  const project = getVisualProject(req.params.id, userId);
  if (!project) return err(res, 404, '视觉项目不存在');
  const body = req.body || {};
  const parentAssetId = String(body.assetId || '');
  const parent = listVisualAssets(project.id).find((a) => a.id === parentAssetId);
  if (!parent?.filePath) return err(res, 404, '待修改的原资产不存在');
  try {
    const derivation = await processRegionEdit(
      {
        userId,
        sourceFile: parent.filePath,
        prompt: String(body.prompt || ''),
        region: body.region,
        model: body.model ? String(body.model) : undefined,
        platformId: body.platformId ? String(body.platformId) : undefined,
        feather: body.feather !== undefined ? Number(body.feather) : undefined,
        rightsConfirmed: body.rightsConfirmed === true,
      },
      async (args) => {
        const result = await executeApiTool(
          'api_image_generate',
          args,
          userId,
          undefined,
          undefined,
          project.projectConversationId,
          project.workspaceDir,
        );
        return {
          isError: result.isError,
          content: (result.content || []).map((c) => ({ text: String(c.text || '') })),
        };
      },
    );
    const edited = derivation.derivedFiles.find((f) => f.role === 'edited');
    if (!edited) return err(res, 500, '局部重绘未产出可读取的合成图');
    const asset = await recordVisualAsset({
      projectId: project.id,
      userId,
      kind: 'derived',
      role: 'module-image',
      operation: 'region-edit',
      parentAssetIds: [parent.id],
      filePath: edited.file,
      name: `${parent.name || parent.id}-局部改稿.png`,
      prompt: String(body.prompt || ''),
      mask: derivation.derivedFiles.find((f) => f.role === 'mask') ? { file: derivation.derivedFiles.find((f) => f.role === 'mask')!.file } : undefined,
      params: derivation.parameters,
      model: derivation.modelKey,
      platformId: body.platformId ? String(body.platformId) : undefined,
    });
    return res.json({ data: { asset, derivation } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await recordVisualAsset({
      projectId: project.id,
      userId,
      kind: 'derived',
      role: 'module-image',
      operation: 'region-edit',
      parentAssetIds: [parent.id],
      status: 'failed',
      error: message,
    });
    return err(res, 400, message);
  }
});

router.post('/projects/:id/export/pptx', async (req: Request, res: Response) => {
  const userId = uid(req);
  const project = getVisualProject(req.params.id, userId);
  if (!project) return err(res, 404, '视觉项目不存在');
  const plan = project.currentPlanId ? getVisualPlan(project.currentPlanId, project.id) : null;
  if (!plan) return err(res, 400, '请先生成方案');
  const assets = listVisualAssets(project.id);
  const outDir = resolveArtifactDirFor({
    conversationId: project.projectConversationId,
    category: 'deliverable',
  }).dir;
  try {
    const result = await exportVisualPresentationToPptx({ project, plan, assets, outDir, userId });
    return res.json({ data: result });
  } catch (e) {
    return err(res, 500, e instanceof Error ? e.message : '导出可编辑 PPT 失败');
  }
});

router.get('/projects/:id/video-handoff', (req: Request, res: Response) => {
  const project = getVisualProject(req.params.id, uid(req));
  if (!project) return err(res, 404, '视觉项目不存在');
  const plan = project.currentPlanId ? getVisualPlan(project.currentPlanId, project.id) : null;
  if (!plan) return err(res, 400, '请先生成方案');
  return res.json({
    data: buildVisualVideoHandoff({
      project,
      plan,
      assets: listVisualAssets(project.id),
      capabilities: {
        cloudFirstFrame: false,
        comfyuiReady: req.query.comfyuiReady === '1',
      },
    }),
  });
});

/** 受控预览资产文件：仅放行产物根与派生根内的真实文件，不暴露任意本机路径。 */
router.get('/projects/:id/assets/:assetId/file', async (req: Request, res: Response) => {
  const project = getVisualProject(req.params.id, uid(req));
  if (!project) return err(res, 404, '视觉项目不存在');
  const asset = getVisualAsset(req.params.assetId, project.id);
  if (!asset?.filePath || asset.status === 'failed') return err(res, 404, '资产文件不存在');
  const resolved = path.resolve(asset.filePath);
  const roots = [
    ...(['upload', 'intermediate', 'deliverable'] as const).map((category) =>
      resolveArtifactDirFor({ conversationId: project.projectConversationId, category }).dir),
    // 局部重绘输出落在全局中间目录（drama-image-derivations），与短剧共用预览白名单。
    resolveArtifactDirFor({ category: 'intermediate' }).dir,
  ].map((r) => path.resolve(r));
  if (!roots.some((root) => resolved !== root && resolved.startsWith(`${root}${path.sep}`))) {
    return err(res, 403, '资产不在允许预览的产物目录内');
  }
  await streamAdapterFile(req, res, resolved, {
    contentType: guessMime(asset.name || resolved),
    cacheControl: 'private, max-age=60',
  });
});

/** 供预览渲染读取当前模块绑定图（与渲染器同一映射，不另写一套）。 */
router.get('/projects/:id/module-images', (req: Request, res: Response) => {
  const project = getVisualProject(req.params.id, uid(req));
  if (!project) return err(res, 404, '视觉项目不存在');
  const plan = project.currentPlanId ? getVisualPlan(project.currentPlanId, project.id) : null;
  return res.json({ data: plan ? buildVisualModuleImageMap(plan, project.selectedAssetIds) : {} });
});

export default router;
