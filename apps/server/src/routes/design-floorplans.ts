// 智造设计 · 户型资源库路由。
//   GET    /api/design/floorplans            检索（keyword / 尺寸区间 / floors / tags）
//   POST   /api/design/floorplans            入库（必须带 source.license）
//   POST   /api/design/floorplans/import-svg SVG 半自动结构化入库（解析失败返回 issues，不入库）
//   GET    /api/design/floorplans/:id        详情
//   PATCH  /api/design/floorplans/:id        局部更新
//   DELETE /api/design/floorplans/:id        删除

import { Router, type Request, type Response } from 'express';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import {
  createFloorplan,
  deleteFloorplan,
  getFloorplan,
  listFloorplans,
  updateFloorplan,
} from '../services/design-floorplan-library.js';
import {
  floorplanInputFromSvg,
  parseFloorplanSvg,
  svgRoomsToRoomGraph,
} from '@yan-zhi/shared';
import type { DesignFloorplanQuery } from '@yan-zhi/shared';
import { rasterFloorplanSvg } from '../services/design-raster-floorplan-ai.js';
import { renderHtmlToPdf, type PdfPaperFormat } from '../services/design-drawing-pdf.js';
import {
  executionProfileForRequest,
  isHostedNetworkProfile,
} from '../execution-profile.js';

const router = Router();
router.use(authMiddleware);

function num(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseQuery(query: Request['query']): DesignFloorplanQuery {
  const tagsRaw = query.tags;
  const tags = Array.isArray(tagsRaw)
    ? tagsRaw.map((item) => String(item).trim()).filter(Boolean)
    : typeof tagsRaw === 'string' && tagsRaw.trim()
      ? tagsRaw.split(',').map((item) => item.trim()).filter(Boolean)
      : undefined;

  return {
    keyword: typeof query.keyword === 'string' && query.keyword.trim() ? query.keyword.trim() : undefined,
    minWidthMm: num(query.minWidthMm),
    maxWidthMm: num(query.maxWidthMm),
    minDepthMm: num(query.minDepthMm),
    maxDepthMm: num(query.maxDepthMm),
    floors: num(query.floors),
    ...(tags?.length ? { tags } : {}),
  };
}

router.get('/', (req: Request, res: Response) => {
  const records = listFloorplans(req.user!.userId, parseQuery(req.query));
  res.json({ data: { records, total: records.length } });
});

router.post('/', (req: Request, res: Response) => {
  const { record, issues } = createFloorplan(req.user!.userId, req.body);
  if (!record) {
    res.status(400).json({ error: issues.join('；') || '户型记录校验失败', code: 'FLOORPLAN_INVALID', data: { issues } });
    return;
  }
  res.status(201).json({ data: { record } });
});

router.post('/import-svg', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const svg = typeof body.svg === 'string' ? body.svg : '';
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const license = typeof body.license === 'string' ? body.license.trim() : '';

  if (!svg.trim()) {
    res.status(400).json({ error: 'svg 不能为空', code: 'SVG_REQUIRED', data: { issues: ['svg 不能为空'] } });
    return;
  }
  if (!name || !license) {
    res.status(400).json({
      error: 'name 与 license 不能为空（来源授权必须登记）',
      code: 'FLOORPLAN_META_REQUIRED',
      data: { issues: ['name 与 license 不能为空'] },
    });
    return;
  }

  const scale = Number(body.scaleMmPerUnit);
  const floors = Number(body.floors);
  const { input, issues } = floorplanInputFromSvg(
    svg,
    {
      name,
      license,
      reference: typeof body.reference === 'string' ? body.reference : undefined,
      author: typeof body.author === 'string' ? body.author : undefined,
      tags: Array.isArray(body.tags) ? body.tags.map((item) => String(item)) : undefined,
    },
    {
      ...(Number.isFinite(scale) && scale > 0 ? { scaleMmPerUnit: scale } : {}),
      ...(Number.isInteger(floors) && floors > 0 ? { floors } : {}),
    },
  );

  if (!input) {
    res.status(422).json({
      error: 'SVG 无法结构化：' + (issues.join('；') || '未知原因'),
      code: 'SVG_NOT_STRUCTURABLE',
      data: { issues },
    });
    return;
  }

  const { record, issues: recordIssues } = createFloorplan(req.user!.userId, input);
  if (!record) {
    res.status(400).json({
      error: recordIssues.join('；') || '户型记录校验失败',
      code: 'FLOORPLAN_INVALID',
      data: { issues: [...issues, ...recordIssues] },
    });
    return;
  }
  res.status(201).json({ data: { record, warnings: issues } });
});

router.post('/import-raster', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const license = typeof body.license === 'string' ? body.license.trim() : '';
  const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
  const imageMime = typeof body.imageMime === 'string' ? body.imageMime.toLowerCase() : '';
  const scale = Number(body.scaleMmPerUnit);

  if (!imageBase64.trim() || !/^image\/(png|jpeg|webp)$/.test(imageMime)) {
    res.status(400).json({
      error: 'imageBase64 与 imageMime 不能为空，且只支持 PNG / JPEG / WebP',
      code: 'RASTER_IMAGE_INVALID',
    });
    return;
  }
  if (!name || !license) {
    res.status(400).json({
      error: 'name 与 license 不能为空（来源授权必须登记）',
      code: 'FLOORPLAN_META_REQUIRED',
      data: { issues: ['name 与 license 不能为空'] },
    });
    return;
  }

  try {
    const raster = await rasterFloorplanSvg({
      userId: req.user!.userId,
      imageBase64,
      imageMime,
      ...(Number.isFinite(scale) && scale > 0 ? { scaleMmPerUnit: scale } : {}),
    });
    const { input, issues } = floorplanInputFromSvg(
      raster.svg,
      {
        name,
        license,
        reference: typeof body.reference === 'string' ? body.reference : '用户上传栅格图 · AI 矢量化',
        author: typeof body.author === 'string' ? body.author : '视觉模型',
        tags: Array.isArray(body.tags) ? body.tags.map((item) => String(item)) : undefined,
      },
      {
        scaleMmPerUnit: Number.isFinite(scale) && scale > 0 ? scale : 1,
      },
    );
    if (!input) {
      res.status(422).json({
        error: '栅格图无法结构化：' + (issues.join('；') || '未知原因'),
        code: 'RASTER_NOT_STRUCTURABLE',
        data: { issues: [...raster.warnings, ...issues] },
      });
      return;
    }
    const { record, issues: recordIssues } = createFloorplan(req.user!.userId, input);
    if (!record) {
      res.status(400).json({
        error: recordIssues.join('；') || '户型记录校验失败',
        code: 'FLOORPLAN_INVALID',
        data: { issues: [...raster.warnings, ...issues, ...recordIssues] },
      });
      return;
    }
    res.status(201).json({ data: { record, warnings: [...raster.warnings, ...issues] } });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('没有可用的 LLM') ? 412 : 502;
    res.status(status).json({
      error: message,
      code: status === 412 ? 'LLM_NOT_CONFIGURED' : 'RASTER_IMPORT_FAILED',
    });
  }
});

/**
 * 只做图片 → 2D 线稿的预览/结构化，不写户型库、不覆盖当前项目。
 * 前端确认后再把 rooms 应用到平面，避免旧入口“上传即替换”的黑盒体验。
 */
router.post('/vectorize-raster', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
  const imageMime = typeof body.imageMime === 'string' ? body.imageMime.toLowerCase() : '';
  const scale = Number(body.scaleMmPerUnit);

  if (!imageBase64.trim() || !/^image\/(png|jpeg|webp)$/.test(imageMime)) {
    res.status(400).json({
      error: 'imageBase64 与 imageMime 不能为空，且只支持 PNG / JPEG / WebP',
      code: 'RASTER_IMAGE_INVALID',
    });
    return;
  }

  try {
    const scaleMmPerUnit = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const raster = await rasterFloorplanSvg({
      userId: req.user!.userId,
      imageBase64,
      imageMime,
      scaleMmPerUnit,
    });
    const parse = parseFloorplanSvg(raster.svg, { scaleMmPerUnit });
    if (!parse.rooms.length) {
      res.status(422).json({
        error: '图片里没有识别出可用的房间轮廓，请换一张更清晰、正对拍摄的平面图',
        code: 'RASTER_NOT_STRUCTURABLE',
        data: { issues: [...raster.warnings, ...parse.issues] },
      });
      return;
    }
    res.json({
      data: {
        svg: raster.svg,
        rooms: parse.rooms,
        graph: svgRoomsToRoomGraph(parse),
        widthMm: parse.widthMm,
        depthMm: parse.depthMm,
        floors: parse.floors,
        scaleMmPerUnit: parse.scaleMmPerUnit,
        warnings: raster.warnings,
        issues: parse.issues,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('没有可用的视觉模型') ? 412 : 502;
    res.status(status).json({
      error: message,
      code: status === 412 ? 'VISION_MODEL_NOT_CONFIGURED' : 'RASTER_VECTORIZE_FAILED',
    });
  }
});

// 服务端图集直出 PDF：前端把已生成的"打印就绪 HTML"POST 过来，Chromium 渲染成真 PDF 下载。
router.post('/export-pdf', async (req: Request, res: Response) => {
  if (isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)))) {
    res.status(403).json({
      error: '网络版禁止在 Web 后端启动 Chromium 生成 PDF；请在本地桌面版导出，或后续使用隔离 worker。',
      code: 'HOSTED_PLAYWRIGHT_PDF_DISABLED',
    });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const html = typeof body.html === 'string' ? body.html : '';
  if (!html.trim()) {
    res.status(400).json({
      error: '图集 HTML 不能为空',
      code: 'DRAWING_HTML_REQUIRED',
      data: { issues: ['html 不能为空'] },
    });
    return;
  }
  const rawName = typeof body.filename === 'string' && body.filename.trim()
    ? body.filename.trim()
    : 'design-drawings.pdf';
  const filename = /\.pdf$/i.test(rawName) ? rawName : `${rawName}.pdf`;
  const format = (typeof body.format === 'string' ? body.format : 'A3') as PdfPaperFormat;
  const landscape = body.landscape !== false;
  try {
    const pdf = await renderHtmlToPdf(html, { format, landscape });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/"/g, '')}"`);
    res.send(pdf);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('为空') || message.includes('过大') ? 400 : 502;
    res.status(status).json({ error: message, code: 'PDF_EXPORT_FAILED' });
  }
});

router.get('/:id', (req: Request, res: Response) => {
  const record = getFloorplan(req.user!.userId, req.params.id);
  if (!record) {
    res.status(404).json({ error: '户型不存在或无权限', code: 'FLOORPLAN_NOT_FOUND' });
    return;
  }
  res.json({ data: { record } });
});

router.patch('/:id', (req: Request, res: Response) => {
  const { record, issues } = updateFloorplan(req.user!.userId, req.params.id, req.body);
  if (!record) {
    const status = issues.some((item) => item.includes('不存在')) ? 404 : 400;
    res.status(status).json({
      error: issues.join('；') || '户型记录校验失败',
      code: status === 404 ? 'FLOORPLAN_NOT_FOUND' : 'FLOORPLAN_INVALID',
      data: { issues },
    });
    return;
  }
  res.json({ data: { record } });
});

router.delete('/:id', (req: Request, res: Response) => {
  const removed = deleteFloorplan(req.user!.userId, req.params.id);
  if (!removed) {
    res.status(404).json({ error: '户型不存在或无权限', code: 'FLOORPLAN_NOT_FOUND' });
    return;
  }
  res.json({ ok: true });
});

export default router;
