import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import type { Request, Response } from 'express';
import { isLoopbackRequest } from '../../auth.js';
import { dataDir } from '../../host-bridge.js';
import {
  executionProfileForRequest,
  isHostedNetworkProfile,
} from '../../execution-profile.js';
import {
  deleteCncDevice,
  ensureCncDeviceTable,
  getCncDevice,
  listCncDevices,
  saveCncDevice,
  updateCncDeviceRuntime,
} from './device-store.js';
import {
  controlCncDevice,
  getCncDeviceStatus,
  probeCncDevice,
  sendCncJobToDevice,
} from './device-adapters.js';
import { getGrblJobStatus, cancelAllGrblJobs } from './grbl-adapter.js';
import {
  CNC_JOB_MAX_BYTES,
  createCncJob,
  loadCncJob,
  readCncJobBuffer,
  type CncJob,
} from './jobs.js';
import {
  detectCncSlicers,
  runCncSlicer,
  validateSlicerProfilePath,
  type CncSlicerId,
} from './slicer.js';
import {
  inspectThreeMf,
  inspectThreeMfHoles,
  parseThreeMf,
  repairThreeMfMesh,
  resizeThreeMfHoles,
  writeThreeMf,
  type HoleInspectOptions,
} from './threemf.js';
import { listSerialPorts } from '../embedded-mode/serial-bridge.js';

function userIdOf(req: Request): string {
  return String((req as Request & { user?: { userId?: string } }).user?.userId || 'guest');
}

function fail(res: Response, status: number, code: string, message: string, hint?: string): void {
  res.status(status).json({ error: { code, message, ...(hint ? { hint } : {}) } });
}

function decodeBase64(raw: unknown, maxBytes: number, label: string): { ok: true; buffer: Buffer } | { ok: false; message: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, message: `${label}为空` };
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(raw)) return { ok: false, message: `${label}不是合法 Base64` };
  const buffer = Buffer.from(raw.replace(/\s+/g, ''), 'base64');
  if (!buffer.length) return { ok: false, message: `${label}解码后为空` };
  if (buffer.length > maxBytes) {
    return { ok: false, message: `${label}超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限` };
  }
  return { ok: true, buffer };
}

function localOnly(req: Request, res: Response): boolean {
  const profile = executionProfileForRequest(isLoopbackRequest(req));
  if (!isHostedNetworkProfile(profile)) return true;
  fail(
    res,
    403,
    'LOCAL_DEVICE_ONLY',
    '设备直连只在桌面端或本机 Web 后端可用，托管网络版不代连用户局域网设备',
  );
  return false;
}

function publicJob(job: CncJob) {
  return {
    id: job.id,
    filename: job.filename,
    extension: job.extension,
    size: job.size,
    sha256: job.sha256,
    source: job.source,
    createdAt: job.createdAt,
  };
}

function holeOptionsFromBody(body: any, meshIndex?: number): HoleInspectOptions {
  return {
    meshIndex: meshIndex === undefined ? (body?.meshIndex === undefined ? 0 : Number(body.meshIndex)) : meshIndex,
    axis: body?.axis === undefined ? undefined : Number(body.axis) as 0 | 1 | 2,
    planes: body?.planes === undefined ? undefined : Number(body.planes),
    minDiameterMm: body?.minDiameterMm === undefined ? undefined : Number(body.minDiameterMm),
    minConfidence: body?.minConfidence === undefined ? undefined : Number(body.minConfidence),
  };
}

export function createCncStudioRouter(): Router {
  ensureCncDeviceTable();
  const router = Router();
  router.use((req, res, next) => {
    if (!localOnly(req, res)) return;
    next();
  });

  router.get('/status', (_req: Request, res: Response) => {
    res.json({
      ready: true,
      adapters: ['octoprint', 'moonraker', 'prusalink', 'grbl', 'bambu-connect', 'local-export'],
      meshAdapters: ['threemf-inspect', 'threemf-repair', 'threemf-hole-resize'],
      localOnly: true,
    });
  });

  router.get('/devices', (req: Request, res: Response) => {
    res.json({ devices: listCncDevices(userIdOf(req)) });
  });

  router.post('/devices', (req: Request, res: Response) => {
    const result = saveCncDevice(userIdOf(req), req.body || {});
    if (!result.ok) {
      fail(res, 400, 'INVALID_INPUT', result.message);
      return;
    }
    res.status(201).json({ device: result.device });
  });

  router.put('/devices/:id', (req: Request, res: Response) => {
    const result = saveCncDevice(userIdOf(req), req.body || {}, req.params.id);
    if (!result.ok) {
      fail(res, 400, 'INVALID_INPUT', result.message);
      return;
    }
    res.json({ device: result.device });
  });

  router.delete('/devices/:id', (req: Request, res: Response) => {
    if (!deleteCncDevice(userIdOf(req), req.params.id)) {
      fail(res, 404, 'NOT_FOUND', '设备不存在或不属于当前用户');
      return;
    }
    res.json({ ok: true });
  });

  router.post('/devices/:id/test', async (req: Request, res: Response) => {
    const userId = userIdOf(req);
    const device = getCncDevice(userId, req.params.id);
    if (!device) {
      fail(res, 404, 'NOT_FOUND', '设备不存在或凭据无法解密');
      return;
    }
    const result = await probeCncDevice(device);
    updateCncDeviceRuntime(userId, device.id, result.status, result.message);
    res.json({ ok: result.ok, result, device: getCncDevice(userId, device.id) });
  });

  router.get('/devices/:id/status', async (req: Request, res: Response) => {
    const userId = userIdOf(req);
    const device = getCncDevice(userId, req.params.id);
    if (!device) {
      fail(res, 404, 'NOT_FOUND', '设备不存在');
      return;
    }
    const result = await getCncDeviceStatus(device);
    updateCncDeviceRuntime(
      userId,
      device.id,
      result.online ? 'online' : result.state === 'manual' ? 'attention' : 'offline',
      result.message,
    );
    res.json({ status: result, device: getCncDevice(userId, device.id) });
  });

  router.post('/devices/:id/control', async (req: Request, res: Response) => {
    const action = String(req.body?.action || '');
    if (!['pause', 'resume', 'cancel'].includes(action)) {
      fail(res, 400, 'INVALID_INPUT', '控制动作仅支持 pause / resume / cancel');
      return;
    }
    const userId = userIdOf(req);
    const device = getCncDevice(userId, req.params.id);
    if (!device) {
      fail(res, 404, 'NOT_FOUND', '设备不存在');
      return;
    }
    const result = await controlCncDevice(device, userId, action as 'pause' | 'resume' | 'cancel');
    updateCncDeviceRuntime(userId, device.id, result.ok ? 'online' : 'attention', result.message);
    res.status(result.ok ? 200 : 409).json(result);
  });

  router.get('/serial-ports', async (_req: Request, res: Response) => {
    res.json(await listSerialPorts());
  });

  router.get('/slicers', async (_req: Request, res: Response) => {
    res.json({ slicers: await detectCncSlicers() });
  });

  router.post('/threemf/inspect', async (req: Request, res: Response) => {
    const job = await loadCncJob(userIdOf(req), String(req.body?.jobId || ''));
    if (!job) {
      fail(res, 404, 'NOT_FOUND', '3MF 作业不存在或不属于当前用户');
      return;
    }
    if (job.extension !== '.3mf') {
      fail(res, 400, 'INVALID_INPUT', '仅 .3mf 作业支持网格检查');
      return;
    }
    try {
      const document = parseThreeMf(await readCncJobBuffer(job));
      const inspection = inspectThreeMf(document);
      const options = holeOptionsFromBody(req.body);
      const holeInspection = document.meshes[options.meshIndex ?? 0]
        ? inspectThreeMfHoles(document, options)
        : null;
      res.json({ ok: true, job: publicJob(job), inspection, holeInspection });
    } catch (error) {
      fail(res, 400, 'THREEMF_INVALID', `3MF 检查失败：${String((error as Error)?.message || error)}`);
    }
  });

  router.post('/threemf/repair', async (req: Request, res: Response) => {
    const userId = userIdOf(req);
    const job = await loadCncJob(userId, String(req.body?.jobId || ''));
    if (!job) {
      fail(res, 404, 'NOT_FOUND', '3MF 作业不存在或不属于当前用户');
      return;
    }
    if (job.extension !== '.3mf') {
      fail(res, 400, 'INVALID_INPUT', '仅 .3mf 作业支持网格修复');
      return;
    }
    try {
      const meshIndex = req.body?.meshIndex === undefined ? 0 : Number(req.body.meshIndex);
      const document = parseThreeMf(await readCncJobBuffer(job));
      const repaired = repairThreeMfMesh(document, meshIndex);
      const meshes = document.meshes.map((mesh, index) => index === meshIndex ? repaired.mesh : mesh);
      const buffer = writeThreeMf(document, meshes);
      const stem = path.basename(job.filename, '.3mf') || 'model';
      const created = await createCncJob(userId, `${stem}.repaired.3mf`, buffer, 'processed');
      if (!created.ok) {
        fail(res, 400, 'JOB_CREATE_FAILED', created.message);
        return;
      }
      res.status(201).json({
        ok: true,
        job: publicJob(created.job),
        meshIndex,
        report: repaired.report,
      });
    } catch (error) {
      fail(res, 400, 'THREEMF_REPAIR_FAILED', `3MF 修复失败：${String((error as Error)?.message || error)}`);
    }
  });

  router.post('/threemf/resize-holes', async (req: Request, res: Response) => {
    const userId = userIdOf(req);
    const job = await loadCncJob(userId, String(req.body?.jobId || ''));
    if (!job) {
      fail(res, 404, 'NOT_FOUND', '3MF 作业不存在或不属于当前用户');
      return;
    }
    if (job.extension !== '.3mf') {
      fail(res, 400, 'INVALID_INPUT', '仅 .3mf 作业支持孔径调整');
      return;
    }
    try {
      const meshIndex = req.body?.meshIndex === undefined ? 0 : Number(req.body.meshIndex);
      const holeIds = Array.isArray(req.body?.holeIds) ? req.body.holeIds.map(Number) : [];
      const targetDiameterMm = Number(req.body?.targetDiameterMm);
      const document = parseThreeMf(await readCncJobBuffer(job));
      const resized = resizeThreeMfHoles(
        document,
        meshIndex,
        holeIds,
        targetDiameterMm,
        holeOptionsFromBody(req.body, meshIndex),
      );
      const buffer = writeThreeMf(document, resized.meshes);
      const stem = path.basename(job.filename, '.3mf') || 'model';
      const diameterStamp = String(Number(targetDiameterMm.toFixed(2))).replace(/\./g, 'p');
      const created = await createCncJob(userId, `${stem}.holes-${diameterStamp}mm.3mf`, buffer, 'processed');
      if (!created.ok) {
        fail(res, 400, 'JOB_CREATE_FAILED', created.message);
        return;
      }
      res.status(201).json({
        ok: true,
        job: publicJob(created.job),
        meshIndex,
        inspection: resized.result.inspection,
        changes: resized.result.changes,
        repairs: resized.result.repairs,
      });
    } catch (error) {
      fail(res, 400, 'THREEMF_RESIZE_FAILED', `3MF 孔径调整失败：${String((error as Error)?.message || error)}`);
    }
  });

  router.post('/slicers/slice', async (req: Request, res: Response) => {
    const slicerId = String(req.body?.slicer || '') as CncSlicerId;
    if (!['prusa', 'orca'].includes(slicerId)) {
      fail(res, 400, 'INVALID_INPUT', 'slicer 仅支持 prusa / orca');
      return;
    }
    const decoded = decodeBase64(req.body?.stlBase64, CNC_JOB_MAX_BYTES, 'STL 模型');
    if (!decoded.ok) {
      fail(res, 400, 'INVALID_INPUT', decoded.message);
      return;
    }
    const profile = validateSlicerProfilePath(req.body?.profilePath);
    if (!profile.ok) {
      fail(res, 400, 'INVALID_INPUT', profile.message);
      return;
    }
    const baseName = path.basename(String(req.body?.filename || 'cnc-model.stl'))
      .replace(/[^a-zA-Z0-9_.()\-\u4e00-\u9fff]+/g, '-')
      .slice(0, 100) || 'cnc-model.stl';
    const outputName = `${path.basename(baseName, path.extname(baseName)) || 'cnc-model'}.gcode`;
    const workDir = path.join(dataDir, 'cnc-studio', 'slice-work', randomUUID());
    const inputPath = path.join(workDir, 'input.stl');
    const outputPath = path.join(workDir, outputName);
    try {
      await fsp.mkdir(workDir, { recursive: true });
      await fsp.writeFile(inputPath, decoded.buffer);
      const sliced = await runCncSlicer(slicerId, inputPath, outputPath, profile.profilePath);
      if (!sliced.ok) {
        fail(res, 400, 'SLICE_FAILED', sliced.message, '请确认切片器已安装，并检查打印机/材料配置路径');
        return;
      }
      const gcode = await fsp.readFile(outputPath);
      const created = await createCncJob(userIdOf(req), outputName, gcode, 'sliced');
      if (!created.ok) {
        fail(res, 400, 'JOB_CREATE_FAILED', created.message);
        return;
      }
      res.status(201).json({
        ok: true,
        slicer: slicerId,
        executable: sliced.executable,
        job: {
          id: created.job.id,
          filename: created.job.filename,
          size: created.job.size,
          sha256: created.job.sha256,
          source: created.job.source,
          createdAt: created.job.createdAt,
        },
      });
    } catch (error) {
      fail(res, 500, 'SLICE_FAILED', `切片处理失败：${String((error as Error)?.message || error)}`);
    } finally {
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  router.post('/jobs', async (req: Request, res: Response) => {
    const decoded = decodeBase64(req.body?.contentBase64, CNC_JOB_MAX_BYTES, '制造文件');
    if (!decoded.ok) {
      fail(res, 400, 'INVALID_INPUT', decoded.message);
      return;
    }
    const created = await createCncJob(userIdOf(req), req.body?.filename, decoded.buffer, 'upload');
    if (!created.ok) {
      fail(res, 400, 'INVALID_INPUT', created.message);
      return;
    }
    res.status(201).json({
      job: {
        id: created.job.id,
        filename: created.job.filename,
        extension: created.job.extension,
        size: created.job.size,
        sha256: created.job.sha256,
        source: created.job.source,
        createdAt: created.job.createdAt,
      },
    });
  });

  router.post('/jobs/:id/send', async (req: Request, res: Response) => {
    const userId = userIdOf(req);
    const job = await loadCncJob(userId, req.params.id);
    if (!job) {
      fail(res, 404, 'NOT_FOUND', '作业文件不存在或不属于当前用户');
      return;
    }
    const device = getCncDevice(userId, String(req.body?.deviceId || ''));
    if (!device) {
      fail(res, 404, 'NOT_FOUND', '目标设备不存在');
      return;
    }
    const start = req.body?.start === true;
    const confirm = req.body?.confirm === true;
    if (start && !confirm) {
      fail(res, 400, 'CONFIRM_REQUIRED', '启动打印/刀路前必须由用户显式确认', '上传与启动是两个独立动作');
      return;
    }
    try {
      const buffer = await readCncJobBuffer(job);
      const result = await sendCncJobToDevice(device, job, buffer, { start, confirm });
      updateCncDeviceRuntime(
        userId,
        device.id,
        result.ok ? 'online' : 'attention',
        result.message,
      );
      res.status(result.ok ? 200 : 409).json({
        ...result,
        job: {
          id: job.id,
          filename: job.filename,
          sha256: job.sha256,
          ...((result.job && typeof result.job === 'object') ? result.job : {}),
        },
      });
    } catch (error) {
      fail(res, 500, 'SEND_FAILED', `发送作业失败：${String((error as Error)?.message || error)}`);
    }
  });

  router.get('/jobs/:id/state', async (req: Request, res: Response) => {
    const userId = userIdOf(req);
    const job = await loadCncJob(userId, req.params.id);
    if (!job) {
      fail(res, 404, 'NOT_FOUND', '作业不存在');
      return;
    }
    res.json({
      job: {
        id: job.id,
        filename: job.filename,
        extension: job.extension,
        size: job.size,
        source: job.source,
        createdAt: job.createdAt,
      },
      grbl: getGrblJobStatus(job.id, userId),
    });
  });

  return router;
}

export async function stopCncStudioDevices(): Promise<void> {
  await cancelAllGrblJobs();
}
