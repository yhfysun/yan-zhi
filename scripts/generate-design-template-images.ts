#!/usr/bin/env node
/**
 * 智造设计 · 本地模板 Banana 平面效果图批量生成脚本。
 *
 * 默认只生成 1 张：
 *   pnpm --filter @yan-zhi/server exec tsx ../../scripts/generate-design-template-images.ts
 *
 * 全量逐层顺序执行：
 *   pnpm --filter @yan-zhi/server exec tsx ../../scripts/generate-design-template-images.ts --all-floors --limit=0
 *
 * 说明：
 * - 严格按 index.json 记录顺序执行；默认 12x10，可用 --width / --depth 修改；
 * - 参考图来自本地模板原图，提示词使用设计工作台当前的 JSON 几何条件；
 * - 生成结果登记为 assetSource=template，服务端禁止任何账号删除；
 * - 脚本只新增/覆盖模板生成资产，不修改模板原图，也不清理旧产物。
 */

import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { buildRemoteEditableSnapshot } from '../packages/ui/src/components/design-studio/designStudioRemoteEditable';
import { buildDesignGeometryConditions } from '../packages/ui/src/components/design-studio/designStudioGeometryExport';
import { buildDesignRenderPromptJson } from '../packages/ui/src/components/design-studio/designStudioGeometryExport';
import { buildTemplateReferenceSvg } from '../packages/ui/src/components/design-studio/designStudioTemplateReference';
import {
  type PlanFurniture,
  type PlanOpening,
  type PlanRoom,
  type PlanWall,
} from '../packages/ui/src/components/design-studio/designStudioGeometry';
import type { DesignTemplateFloorplan } from '@yan-zhi/shared';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');

type PromptOption = {
  id: string;
  platformId: string;
  modelId: string;
  label: string;
  provider: string;
  protocol: string;
  available?: boolean;
  unavailableReason?: string;
  supportsReferenceImage: boolean;
  quota?: {
    accounts?: unknown[];
  };
};

class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

function arg(name: string, fallback = ''): string {
  const prefix = `--${name}=`;
  const hit = process.argv.slice(2).find((item) => item.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

function flag(name: string): boolean {
  return process.argv.slice(2).includes(`--${name}`);
}

function envFile(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const raw = readFileSync(path.join(ROOT, '.env.local'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const match = /^([^#=]+)=(.*)$/.exec(line.trim());
      if (match) out[match[1].trim()] = match[2].trim();
    }
  } catch { /* 没有本地 env 时使用进程环境变量 */ }
  return out;
}

async function jsonRequest<T>(
  baseUrl: string,
  pathname: string,
  options: RequestInit = {},
  token = '',
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${pathname}`, { ...options, headers });
  } catch (error) {
    throw new ApiRequestError(
      0,
      'NETWORK_ERROR',
      `${options.method || 'GET'} ${pathname} 网络请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    let parsed: { code?: unknown; error?: unknown } = {};
    try { parsed = JSON.parse(body); } catch { /* 保留原始文本 */ }
    const detail = typeof parsed.error === 'string' && parsed.error.trim()
      ? parsed.error.trim()
      : body.slice(0, 600);
    throw new ApiRequestError(
      response.status,
      typeof parsed.code === 'string' ? parsed.code : '',
      `${options.method || 'GET'} ${pathname} 失败（${response.status}）：${detail}`,
    );
  }
  return response.json() as Promise<T>;
}

async function getToken(baseUrl: string): Promise<string> {
  if (process.env.YZ_API_TOKEN?.trim()) return process.env.YZ_API_TOKEN.trim();
  const local = envFile();
  const username = process.env.YZ_ADMIN_USERNAME || local.YANZHI_DEV_USERNAME || '';
  const password = process.env.YZ_ADMIN_PASSWORD || local.YANZHI_DEV_PASSWORD || '';
  if (!username || !password) {
    throw new Error('缺少管理员凭据：请设置 YZ_API_TOKEN，或 YZ_ADMIN_USERNAME / YZ_ADMIN_PASSWORD');
  }
  const result = await jsonRequest<{ token?: string }>(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  if (!result.token) throw new Error('登录成功但服务端未返回 token');
  return result.token;
}

function resolveOutputDir(raw: string): string {
  const configured = raw.trim();
  return configured ? path.resolve(configured) : path.join(ROOT, '.tmp', 'design-template-generated');
}

function safeFilePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'template';
}

async function renderTemplateReference(input: {
  widthMm: number;
  depthMm: number;
  walls: PlanWall[];
  openings: PlanOpening[];
  rooms: PlanRoom[];
  furniture: PlanFurniture[];
}): Promise<{ svg: string; png: Buffer; dataUrl: string }> {
  const svg = buildTemplateReferenceSvg(input);
  const longSide = 1600;
  const png = await sharp(Buffer.from(svg))
    .resize({
      width: longSide,
      height: longSide,
      fit: 'inside',
      withoutEnlargement: false,
    })
    .png()
    .toBuffer();
  const squarePng = await sharp({
    create: {
      width: longSide,
      height: longSide,
      channels: 3,
      background: '#ffffff',
    },
  })
    .composite([{ input: png, gravity: 'center' }])
    .png()
    .toBuffer();
  return {
    svg,
    png: squarePng,
    dataUrl: `data:image/png;base64,${squarePng.toString('base64')}`,
  };
}

async function main(): Promise<void> {
  const baseUrl = arg('base', 'https://vigorduovex.xyz').replace(/\/+$/, '');
  const widthMm = Math.round(Number(arg('width', '12')) * 1000);
  const depthMm = Math.round(Number(arg('depth', '10')) * 1000);
  const start = Math.max(0, Math.floor(Number(arg('start', '0')) || 0));
  const limitRaw = Math.floor(Number(arg('limit', '1')));
  const limit = limitRaw === 0 ? Number.POSITIVE_INFINITY : Math.max(1, limitRaw || 1);
  const floorIndex = Math.max(1, Math.floor(Number(arg('floor', '1')) || 1));
  const allFloors = flag('all-floors');
  const targetModel = arg('model', 'nano-banana');
  const delayMs = Math.max(0, Math.floor(Number(arg('delay-ms', '3000')) || 0));
  const outputDir = resolveOutputDir(arg('output-dir', ''));
  const dryRun = flag('dry-run');
  const saveReference = flag('save-reference');
  const registerTemplateAsset = !flag('no-register');
  const force = flag('force');
  const token = await getToken(baseUrl);

  const me = token
    ? await jsonRequest<{ user?: { username?: string }; isSuperAdmin?: boolean }>(
        baseUrl,
        '/api/auth/me',
        {},
        token,
      )
    : null;
  if (me && me.isSuperAdmin === false) {
    throw new Error(`账号 ${me.user?.username || '(unknown)'} 不是超级管理员，无法登记模板生成资产`);
  }

  const optionResult = await jsonRequest<{ data?: { models?: PromptOption[] } }>(
    baseUrl,
    '/api/design/prompt-image/options?mode=image-to-image',
    {},
    token,
  );
  const targetOptions = (optionResult.data?.models || []).filter((item) => (
    item.modelId === targetModel && item.supportsReferenceImage
  ));
  const option = targetOptions.find((item) => item.available !== false);
  if (!option) {
    const reason = targetOptions.find((item) => item.unavailableReason)?.unavailableReason
      || optionResult.data?.reason
      || '模型未配置或不支持参考图';
    throw new Error(`当前没有可用的 ${targetModel} 图生图模型：${reason}`);
  }

  const catalog = await jsonRequest<{ data?: { records?: DesignTemplateFloorplan[] } }>(
    baseUrl,
    `/api/design/local-floorplans?widthMm=${widthMm}&depthMm=${depthMm}`,
    {},
    token,
  );
  const records = catalog.data?.records || [];
  const firstFloorJobs = records.flatMap((record, recordIndex) => {
    const imagePath = record.planImageUrls[0] || '';
    return imagePath ? [{ record, recordIndex, imagePath, floor: 1 }] : [];
  });
  const remainingFloorJobs: typeof firstFloorJobs = [];
  if (allFloors) {
    const maxFloors = Math.max(1, ...records.map((record) => record.planImageUrls.length));
    for (let floor = 2; floor <= maxFloors; floor += 1) {
      records.forEach((record, recordIndex) => {
        const imagePath = record.planImageUrls[floor - 1] || '';
        if (imagePath) remainingFloorJobs.push({ record, recordIndex, imagePath, floor });
      });
    }
  }
  const orderedJobs = allFloors
    ? [...firstFloorJobs, ...remainingFloorJobs]
    : (floorIndex === 1
        ? firstFloorJobs
        : records.flatMap((record, recordIndex) => {
            const imagePath = record.planImageUrls[floorIndex - 1] || '';
            return imagePath ? [{ record, recordIndex, imagePath, floor: floorIndex }] : [];
          }));
  const jobs = orderedJobs.slice(start, Number.isFinite(limit) ? start + limit : undefined);

  if (!jobs.length) throw new Error('当前筛选范围内没有可生成的模板平面图');
  console.log(JSON.stringify({
    baseUrl,
    admin: me?.user?.username || 'token',
    targetModel,
    option: option.label,
    templates: records.length,
    selectedJobs: jobs.length,
    outputDir,
    dryRun,
  }));

  await mkdir(outputDir, { recursive: true });
  const results: Array<Record<string, unknown>> = [];
  const templateAssetCache = new Map<string, Set<string>>();

  for (let index = 0; index < jobs.length; index += 1) {
    const job = jobs[index];
    const assetId = `template-asset-v2-${safeFilePart(job.record.sourceKey)}-floor${job.floor}`;
    if (!dryRun && !force) {
      let existingIds = templateAssetCache.get(job.record.sourceKey);
      if (!existingIds) {
        const gallery = await jsonRequest<{ data?: Array<{ id?: string }> }>(
          baseUrl,
          `/api/design/gallery?projectId=${encodeURIComponent(`template:${job.record.sourceKey}`)}`,
          {},
          token,
        );
        existingIds = new Set((gallery.data || []).map((item) => String(item.id || '')).filter(Boolean));
        templateAssetCache.set(job.record.sourceKey, existingIds);
      }
      if (existingIds.has(assetId)) {
        console.log(`[${index + 1}/${jobs.length}] 跳过已生成 ${job.record.sourceKey} ${job.floor}F`);
        results.push({
          index: start + index,
          sourceKey: job.record.sourceKey,
          floor: job.floor,
          skipped: true,
          galleryId: assetId,
        });
        continue;
      }
    }
    const label = `${job.record.name} · ${job.floor}F`;
    console.log(`[${index + 1}/${jobs.length}] ${job.record.sourceKey} ${label}`);

    const editable = await jsonRequest<{ data?: { floorCount: number; floors: string[] } }>(
      baseUrl,
      `/api/design/local-floorplans/editable?sourceKey=${encodeURIComponent(job.record.sourceKey)}`,
      {},
      token,
    );
    if (!editable.data) throw new Error(`模板 ${job.record.sourceKey} 没有可编辑侧车数据`);
    const built = buildRemoteEditableSnapshot(editable.data);
    const floorId = `floor${job.floor}` as const;
    const floorPlan = built.snapshot.floors?.[floorId];
    const rooms = built.snapshot.customRooms?.[floorId] || [];
    const furniture = built.furnitureSnapshot.floors?.[floorId] || [];
    if (!floorPlan || !rooms.length) {
      throw new Error(`模板 ${job.record.sourceKey} 第 ${job.floor} 层解析为空`);
    }
    const planWidthMm = Math.max(1, Math.round(Number(built.widthMm) || job.record.widthMm));
    const planDepthMm = Math.max(1, Math.round(Number(built.depthMm) || job.record.depthMm));
    const conditions = buildDesignGeometryConditions({
      floor: floorId,
      floorLabel: `${job.floor}F`,
      storeyCount: built.floorCount,
      widthMm: planWidthMm,
      depthMm: planDepthMm,
      walls: floorPlan.walls,
      openings: floorPlan.openings,
      rooms,
      furniture,
    });
    const prompt = buildDesignRenderPromptJson(conditions);

    if (dryRun) {
      results.push({
        sourceKey: job.record.sourceKey,
        floor: job.floor,
        promptChars: prompt.length,
        rooms: rooms.length,
        widthMm: planWidthMm,
        depthMm: planDepthMm,
      });
      continue;
    }

    const reference = await renderTemplateReference({
      widthMm: planWidthMm,
      depthMm: planDepthMm,
      walls: floorPlan.walls,
      openings: floorPlan.openings,
      rooms,
      furniture,
    });
    if (saveReference) {
      await writeFile(
        path.join(outputDir, `${safeFilePart(job.record.sourceKey)}-floor${job.floor}-reference.png`),
        reference.png,
      );
    }

    type GenerateResponse = {
      data?: {
        image?: { url?: string; model?: string; mediaType?: string };
        option?: { id?: string; modelId?: string; label?: string; provider?: string };
      };
    };
    const accountCount = Math.max(1, option.quota?.accounts?.length || 1);
    let generated: GenerateResponse | null = null;
    let lastGenerateError: unknown = null;
    for (let attempt = 1; attempt <= accountCount; attempt += 1) {
      try {
        generated = await jsonRequest<GenerateResponse>(
          baseUrl,
          '/api/design/prompt-image/generate',
          {
            method: 'POST',
            body: JSON.stringify({
              prompt,
              optionId: option.id,
              strictModel: true,
              size: '1024x1024',
              referenceImageDataUrl: reference.dataUrl,
              projectId: `template:${job.record.sourceKey}`,
              projectTitle: `本地模板 · ${job.record.name}`,
            }),
          },
          token,
        );
        break;
      } catch (error) {
        lastGenerateError = error;
        const retryable = error instanceof ApiRequestError
          && [
            'NETWORK_ERROR',
            'IMAGE_RATE_LIMITED',
            'IMAGE_SESSION_BUSY',
            'IMAGE_GENERATION_TIMEOUT',
            'IMAGE_SESSION_AUTH_FAILED',
          ]
            .includes(error.code);
        if (!retryable || attempt >= accountCount) throw error;
        console.warn(`账号 ${attempt}/${accountCount} 失败（${error.code}），轮换到下一个账号重试同一张`);
      }
    }
    if (!generated) throw lastGenerateError || new Error('生图接口未返回结果');
    const imageUrl = generated.data?.image?.url || '';
    if (!imageUrl) throw new Error('生图接口未返回图片地址');
    const actualModel = generated.data?.image?.model || generated.data?.option?.modelId || '';
    if (generated.data?.option?.modelId && generated.data.option.modelId !== targetModel) {
      throw new Error(`本次实际使用了 ${generated.data.option.modelId}，不是指定的 ${targetModel}`);
    }

    const outputFile = path.join(outputDir, `${safeFilePart(job.record.sourceKey)}-floor${job.floor}.png`);
    const resultResponse = await fetch(
      imageUrl.startsWith('http') ? imageUrl : `${baseUrl}${imageUrl}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!resultResponse.ok) throw new Error(`下载生成图失败（${resultResponse.status}）`);
    await writeFile(outputFile, Buffer.from(await resultResponse.arrayBuffer()));

    const gallery = registerTemplateAsset
      ? await jsonRequest<{ data?: { id?: string; canDelete?: boolean } }>(
          baseUrl,
          '/api/design/gallery',
          {
            method: 'POST',
            body: JSON.stringify({
              id: assetId,
              assetSource: 'template',
              projectId: `template:${job.record.sourceKey}`,
              projectTitle: `本地模板 · ${job.record.name}`,
              revision: 0,
              floorId,
              floorLabel: `${job.floor}F`,
              drawingKey: `template:${job.record.sourceKey}:${floorId}`,
              label: `模板平面效果图 · ${job.floor}F`,
              url: imageUrl,
              model: actualModel,
            }),
          },
          token,
        )
      : null;

    const result = {
      index: start + index,
      sourceKey: job.record.sourceKey,
      templateName: job.record.name,
      floor: job.floor,
      model: actualModel,
      outputFile,
      imageUrl,
      galleryId: gallery?.data?.id || '',
      canDelete: gallery?.data?.canDelete,
    };
    if (registerTemplateAsset && gallery?.data?.canDelete !== false) {
      throw new Error('模板生成图仍返回可删除状态，服务端模板资产保护未生效');
    }
    results.push(result);
    console.log(JSON.stringify(result));
    if (index + 1 < jobs.length && delayMs) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  const reportFile = path.join(outputDir, 'last-run.json');
  await writeFile(reportFile, JSON.stringify({
    generatedAt: new Date().toISOString(),
    baseUrl,
    model: targetModel,
    results,
  }, null, 2), 'utf8');
  console.log(`完成：${results.length} 张，报告 ${reportFile}`);
}

main().catch((error) => {
  console.error(`模板生图失败：${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
});
