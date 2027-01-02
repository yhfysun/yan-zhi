/**
 * 视觉项目生成编排：确认闸门后的受控执行。
 *
 * 纪律：
 * - 只执行已确认的 VisualPlan；局部重试只替换指定模块，不重跑整套；
 * - 模型调用走 `executeApiTool('api_image_generate')` 单一出口，不另写 HTTP 客户端；
 * - 任一模块失败登记为 failed 资产并保留真实错误，绝不返回占位图/参考图/旧图冒充新结果；
 * - 逐页与长图由确定性渲染器产出，文字不交给生图模型。
 */
import path from 'node:path';
import { executeApiTool } from '../mcp/api-tool-executor.js';
import type { VisualAsset, VisualGenerationCall, VisualPlan, VisualProject } from '@yan-zhi/shared';
import { buildVisualModuleImageMap, recordVisualAsset } from './visual-assets.js';
import { renderVisualLongImage, renderVisualPages } from './visual-renderer.js';
import { saveVisualPlan } from './visual-project-store.js';

export interface VisualGenerationOptions {
  project: VisualProject;
  plan: VisualPlan;
  calls: VisualGenerationCall[];
  userId: string;
  outDir: string;
  /** 仅重试指定模块；为空则整套执行。 */
  onlyModuleIds?: string[];
  /** 测试可注入生图回调，默认走 executeApiTool。 */
  generateImage?: (call: VisualGenerationCall) => Promise<string>;
  /** 测试可注入渲染回调。 */
  renderPages?: typeof renderVisualPages;
  renderLong?: typeof renderVisualLongImage;
}

export interface VisualGenerationOutcome {
  assets: VisualAsset[];
  errors: Array<{ moduleId: string; message: string }>;
  pageFiles: Array<{ moduleId: string; filePath: string }>;
  longFile?: string;
}

async function defaultGenerateImage(
  call: VisualGenerationCall,
  project: VisualProject,
  userId: string,
): Promise<string> {
  const res = await executeApiTool(
    'api_image_generate',
    {
      prompt: call.prompt,
      ...(call.size ? { size: call.size } : {}),
      ...(call.model ? { model: call.model } : {}),
      ...(call.platformId ? { platformId: call.platformId } : {}),
      ...(call.engine ? { engine: call.engine } : {}),
      ...(call.images?.length ? { images: call.images } : {}),
    },
    userId,
    undefined,
    undefined,
    project.projectConversationId,
    project.workspaceDir,
  );
  if (res.isError) {
    const text = (res.content || []).map((c) => String(c.text || '')).join('\n').trim();
    throw new Error(text || '生图工具执行失败');
  }
  const text = (res.content || []).map((c) => String(c.text || '')).join('\n').trim();
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') payload = parsed as Record<string, unknown>;
  } catch {
    throw new Error(text || '生图工具返回格式异常');
  }
  if (payload.ok === false) {
    throw new Error(String(payload.error || payload.note || '生图未完成'));
  }
  const file = String(payload.file || '').trim();
  if (!file) throw new Error('生图结果未落盘，不返回占位图或旧图');
  return file;
}

export async function executeVisualGeneration(options: VisualGenerationOptions): Promise<VisualGenerationOutcome> {
  const { project, plan, calls, userId, outDir } = options;
  const only = options.onlyModuleIds?.length ? new Set(options.onlyModuleIds) : null;
  const selectedCalls = only ? calls.filter((c) => only.has(c.moduleId)) : calls;
  const assets: VisualAsset[] = [];
  const errors: VisualGenerationOutcome['errors'] = [];
  // 先采用模块已绑定的真实资产（如上传原图），本次成功新生成的图片再覆盖对应模块。
  const moduleImages: Record<string, string> = buildVisualModuleImageMap(plan, project.selectedAssetIds);

  for (const call of selectedCalls) {
    const mod = plan.modules.find((m) => m.id === call.moduleId);
    if (!mod) continue;
    if (call.tool === 'layout-only') continue;
    try {
      const filePath = options.generateImage
        ? await options.generateImage(call)
        : await defaultGenerateImage(call, project, userId);
      const asset = await recordVisualAsset({
        projectId: project.id,
        userId,
        kind: 'generated',
        role: 'module-image',
        operation: call.images?.length ? 'image-to-image' : 'text-to-image',
        filePath,
        name: `${call.moduleId}-${Date.now()}.png`,
        model: call.model,
        platformId: call.platformId,
        engine: call.engine,
        prompt: call.prompt,
        params: { size: call.size, moduleId: call.moduleId },
      });
      assets.push(asset);
      moduleImages[call.moduleId] = filePath;
      const slot = mod.assetSlots[0];
      if (slot) slot.selectedAssetId = asset.id;
      else mod.assetSlots.push({ id: `${mod.id}-image`, role: 'module-image', selectedAssetId: asset.id });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ moduleId: call.moduleId, message });
      const failed = await recordVisualAsset({
        projectId: project.id,
        userId,
        kind: 'generated',
        role: 'module-image',
        operation: 'text-to-image',
        status: 'failed',
        prompt: call.prompt,
        model: call.model,
        params: { moduleId: call.moduleId },
        error: message,
      });
      assets.push(failed);
    }
  }

  // 保存模块选中资产的更新（仅本次成功的模块）。
  saveVisualPlan(project.id, plan, 'confirmed');
  const pageFiles: Array<{ moduleId: string; filePath: string }> = [];
  let longFile: string | undefined;
  const wantPages = plan.delivery === 'pages' || plan.delivery === 'both';
  const wantLong = plan.delivery === 'long-image' || plan.delivery === 'both';
  const pagesDir = path.join(outDir, 'pages');
  try {
    if (wantPages) {
      const rendered = options.renderPages
        ? await options.renderPages(plan, pagesDir, { moduleImages })
        : await renderVisualPages(plan, pagesDir, { moduleImages });
      pageFiles.push(...rendered);
      for (const item of rendered) {
        const asset = await recordVisualAsset({
          projectId: project.id,
          userId,
          kind: 'export',
          role: 'other',
          operation: 'compose',
          filePath: item.filePath,
          name: `逐页-${item.moduleId}.png`,
          parentAssetIds: moduleImages[item.moduleId] ? [assets.find((a) => a.filePath === moduleImages[item.moduleId])?.id].filter(Boolean) as string[] : [],
        });
        assets.push(asset);
      }
    }
    if (wantLong) {
      const longPath = path.join(outDir, 'long-image.png');
      longFile = options.renderLong
        ? await options.renderLong(plan, longPath, { moduleImages })
        : await renderVisualLongImage(plan, longPath, { moduleImages });
      const asset = await recordVisualAsset({
        projectId: project.id,
        userId,
        kind: 'export',
        role: 'poster',
        operation: 'compose',
        filePath: longFile,
        name: '详情页长图.png',
      });
      assets.push(asset);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push({ moduleId: 'renderer', message });
  }
  return { assets, errors, pageFiles, ...(longFile ? { longFile } : {}) };
}
