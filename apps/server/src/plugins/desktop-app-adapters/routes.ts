import { Router } from 'express';
import type { Request, Response } from 'express';
import { isLoopbackRequest } from '../../auth.js';
import {
  executionProfileForRequest,
  isHostedNetworkProfile,
} from '../../execution-profile.js';
import {
  desktopAppAdapterService,
  type BlenderExportGlbOptions,
  type BlenderRenderOptions,
  type DesktopAppAdapterService,
  type InkscapeExportOptions,
} from './service.js';

function fail(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ error: { code, message } });
}

function localOnly(req: Request, res: Response): boolean {
  const profile = executionProfileForRequest(isLoopbackRequest(req));
  if (!isHostedNetworkProfile(profile)) return true;
  fail(res, 403, 'LOCAL_APPS_ONLY', '桌面专业软件适配器只在桌面端或本机后端可用');
  return false;
}

function statusForError(error: unknown): number {
  return /未安装|不可执行/.test(String((error as Error)?.message || error)) ? 503 : 400;
}

export function createDesktopAppAdaptersRouter(
  service: DesktopAppAdapterService = desktopAppAdapterService,
): Router {
  const router = Router();
  router.use((req, res, next) => {
    if (!localOnly(req, res)) return;
    next();
  });

  router.get('/status', async (req: Request, res: Response) => {
    try {
      res.json(await service.status(req.query.refresh === '1'));
    } catch (error) {
      fail(res, 500, 'APP_DETECT_FAILED', String((error as Error)?.message || error));
    }
  });

  router.post('/inkscape/inspect', async (req: Request, res: Response) => {
    try {
      const result = await service.inspectInkscape(String(req.body?.path || ''));
      res.json({ ok: true, ...result });
    } catch (error) {
      fail(res, statusForError(error), 'INKSCAPE_INSPECT_FAILED', String((error as Error)?.message || error));
    }
  });

  router.post('/inkscape/export', async (req: Request, res: Response) => {
    try {
      const options: InkscapeExportOptions = {
        format: String(req.body?.format || 'png').toLowerCase() as InkscapeExportOptions['format'],
        overwrite: req.body?.overwrite === true,
        area: req.body?.area === 'drawing' ? 'drawing' : 'page',
        dpi: req.body?.dpi,
        width: req.body?.width,
        height: req.body?.height,
        backgroundOpacity: req.body?.backgroundOpacity,
      };
      const result = await service.exportInkscape(
        String(req.body?.inputPath || ''),
        String(req.body?.outputPath || ''),
        options,
      );
      res.json({ ok: true, ...result });
    } catch (error) {
      fail(res, statusForError(error), 'INKSCAPE_EXPORT_FAILED', String((error as Error)?.message || error));
    }
  });

  router.post('/blender/inspect', async (req: Request, res: Response) => {
    try {
      const result = await service.inspectBlender(String(req.body?.path || ''));
      res.json({ ok: true, ...result });
    } catch (error) {
      fail(res, statusForError(error), 'BLENDER_INSPECT_FAILED', String((error as Error)?.message || error));
    }
  });

  router.post('/blender/render', async (req: Request, res: Response) => {
    try {
      const options: BlenderRenderOptions = {
        overwrite: req.body?.overwrite === true,
        engine: req.body?.engine,
        width: req.body?.width,
        height: req.body?.height,
        samples: req.body?.samples,
        frame: req.body?.frame,
        camera: req.body?.camera,
        transparent: req.body?.transparent === true,
      };
      const result = await service.renderBlender(
        String(req.body?.inputPath || ''),
        String(req.body?.outputPath || ''),
        options,
      );
      res.json({ ok: true, ...result });
    } catch (error) {
      fail(res, statusForError(error), 'BLENDER_RENDER_FAILED', String((error as Error)?.message || error));
    }
  });

  router.post('/blender/export-glb', async (req: Request, res: Response) => {
    try {
      const options: BlenderExportGlbOptions = {
        overwrite: req.body?.overwrite === true,
        selectionOnly: req.body?.selectionOnly === true,
      };
      const result = await service.exportBlenderGlb(
        String(req.body?.inputPath || ''),
        String(req.body?.outputPath || ''),
        options,
      );
      res.json({ ok: true, ...result });
    } catch (error) {
      fail(res, statusForError(error), 'BLENDER_EXPORT_FAILED', String((error as Error)?.message || error));
    }
  });

  return router;
}
