import path from 'node:path';
import type { CncDeviceInternal } from './device-store.js';
import { buildBambuConnectUrl, type CncJob } from './jobs.js';
import {
  controlGrblJob,
  probeGrbl,
  startGrblJob,
  statusGrbl,
} from './grbl-adapter.js';

export interface CncProbeResult {
  ok: boolean;
  status: 'online' | 'offline' | 'attention';
  message: string;
  detail?: Record<string, unknown>;
}

export interface CncDeviceStatusView {
  online: boolean;
  state: string;
  progress: number | null;
  currentFile: string | null;
  temperatures: { nozzle?: number; bed?: number } | null;
  message: string;
  detail?: Record<string, unknown>;
}

export interface CncSendJobResult {
  ok: boolean;
  handoff: 'upload' | 'start' | 'grbl-ready' | 'grbl-stream' | 'bambu-connect' | 'local-export';
  message: string;
  remotePath?: string;
  launchUrl?: string;
  localPath?: string;
  needsConfirm?: boolean;
  job?: Record<string, unknown>;
  detail?: Record<string, unknown>;
}

export interface CncSendOptions {
  start?: boolean;
  confirm?: boolean;
}

class AdapterError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'AdapterError';
  }
}

const DEVICE_TIMEOUT_MS = 8000;

function endpointBase(device: CncDeviceInternal): string {
  const base = device.endpoint.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) throw new AdapterError('设备地址不是 http(s) URL');
  return base;
}

function octoHeaders(device: CncDeviceInternal, extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...extra,
    ...(device.secret ? { 'X-Api-Key': device.secret } : {}),
  };
}

function moonrakerHeaders(device: CncDeviceInternal, extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...extra,
    ...(device.secret ? { 'X-Api-Key': device.secret } : {}),
  };
}

function prusaHeaders(device: CncDeviceInternal, extra: Record<string, string> = {}): Record<string, string> {
  const username = String(device.config.username || '').trim();
  const password = device.secret || '';
  return {
    ...extra,
    ...(username || password
      ? { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` }
      : {}),
  };
}

async function fetchDevice(
  url: string,
  init: RequestInit = {},
  timeoutMs = DEVICE_TIMEOUT_MS,
): Promise<{ status: number; text: string; json: any; response: Response }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      redirect: 'error',
    });
    const text = await response.text();
    let json: any = null;
    if (text.trim()) {
      try { json = JSON.parse(text); } catch { /* 非 JSON 响应保留原文 */ }
    }
    return { status: response.status, text, json, response };
  } catch (error) {
    const message = (error as Error)?.name === 'AbortError'
      ? `连接超时（>${Math.round(timeoutMs / 1000)}s）`
      : `连接失败：${String((error as Error)?.message || error)}`;
    throw new AdapterError(message);
  } finally {
    clearTimeout(timer);
  }
}

function requireSuccess(result: { status: number; text: string; json: any }, operation: string, okStatuses = [200, 201, 202, 204]): void {
  if (okStatuses.includes(result.status)) return;
  const detail = result.json?.error
    || result.json?.message
    || result.json?.title
    || result.text.trim().slice(0, 300);
  throw new AdapterError(`${operation}失败（HTTP ${result.status}${detail ? `：${detail}` : ''}）`, result.status);
}

function encodedPath(value: string): string {
  return value.split('/').map((segment) => encodeURIComponent(segment)).join('/');
}

function sanitizeRemoteFilename(filename: string): string {
  return path.basename(filename).replace(/[^\w.\-()\u4e00-\u9fff]+/g, '-').slice(0, 140) || 'yanzhi-job.gcode';
}

function blobOf(buffer: Buffer): Blob {
  return new Blob([new Uint8Array(buffer)], { type: 'application/octet-stream' });
}

function formatErrors(error: unknown): string {
  return String((error as Error)?.message || error || '未知错误').replace(/X-Api-Key[:=]\s*\S+/gi, 'X-Api-Key=***');
}

async function probeOctoPrint(device: CncDeviceInternal): Promise<CncProbeResult> {
  const base = endpointBase(device);
  const version = await fetchDevice(`${base}/api/version`, { headers: octoHeaders(device) });
  requireSuccess(version, '读取 OctoPrint 版本');
  const status = await octoPrintStatus(device);
  return {
    ok: true,
    status: status.online ? (status.state.toLowerCase().includes('error') ? 'attention' : 'online') : 'attention',
    message: `OctoPrint ${version.json?.server || version.json?.api || ''} · ${status.message}`.trim(),
    detail: status.detail,
  };
}

async function octoPrintStatus(device: CncDeviceInternal): Promise<CncDeviceStatusView> {
  const base = endpointBase(device);
  const printer = await fetchDevice(`${base}/api/printer`, { headers: octoHeaders(device) });
  const job = await fetchDevice(`${base}/api/job`, { headers: octoHeaders(device) });
  requireSuccess(job, '读取 OctoPrint 任务');
  if (![200, 409].includes(printer.status)) requireSuccess(printer, '读取 OctoPrint 打印机状态');
  const flags = printer.json?.state?.flags || {};
  const state = flags.error
    ? 'Error'
    : flags.printing
      ? 'Printing'
      : flags.paused
        ? 'Paused'
        : String(printer.json?.state?.text || (printer.status === 409 ? 'Closed' : 'Operational'));
  const progressRaw = job.json?.progress?.completion;
  const temperatures = printer.json?.temperature
    ? {
        nozzle: Number(printer.json.temperature.tool0?.actual),
        bed: Number(printer.json.temperature.bed?.actual),
      }
    : null;
  return {
    online: true,
    state,
    progress: Number.isFinite(Number(progressRaw)) ? Number(progressRaw) : null,
    currentFile: job.json?.job?.file?.name || null,
    temperatures,
    message: `${state}${job.json?.job?.file?.name ? ` · ${job.json.job.file.name}` : ''}`,
    detail: {
      server: 'octoprint',
      job: job.json?.job?.file || null,
      progress: job.json?.progress || null,
      temperature: printer.json?.temperature || null,
    },
  };
}

async function octoPrintUpload(device: CncDeviceInternal, job: CncJob, buffer: Buffer): Promise<string> {
  const base = endpointBase(device);
  const filename = sanitizeRemoteFilename(job.filename);
  const form = new FormData();
  form.append('file', blobOf(buffer), filename);
  const upload = await fetchDevice(`${base}/api/files/local?select=false&print=false`, {
    method: 'POST',
    headers: octoHeaders(device),
    body: form,
  }, 30_000);
  requireSuccess(upload, '上传 OctoPrint 文件', [200, 201]);
  return String(upload.json?.files?.local?.path || filename);
}

async function octoPrintStart(device: CncDeviceInternal, remotePath: string): Promise<void> {
  const base = endpointBase(device);
  const response = await fetchDevice(`${base}/api/files/local/${encodedPath(remotePath)}`, {
    method: 'POST',
    headers: octoHeaders(device, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ command: 'select', print: true }),
  });
  requireSuccess(response, '启动 OctoPrint 打印', [200, 202, 204]);
}

async function octoPrintControl(device: CncDeviceInternal, action: 'pause' | 'resume' | 'cancel'): Promise<string> {
  const base = endpointBase(device);
  const job = await fetchDevice(`${base}/api/job`, { headers: octoHeaders(device) });
  requireSuccess(job, '读取 OctoPrint 当前任务');
  const name = job.json?.job?.file?.name || job.json?.job?.file?.path;
  if (!name) throw new AdapterError('OctoPrint 当前没有可控制的任务');
  const response = await fetchDevice(`${base}/api/jobs/${encodeURIComponent(String(name))}/command`, {
    method: 'POST',
    headers: octoHeaders(device, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ command: action }),
  });
  requireSuccess(response, `OctoPrint ${action}`);
  return `已发送 ${action}`;
}

async function probeMoonraker(device: CncDeviceInternal): Promise<CncProbeResult> {
  const base = endpointBase(device);
  const server = await fetchDevice(`${base}/server/info`, { headers: moonrakerHeaders(device) });
  requireSuccess(server, '读取 Moonraker 服务信息');
  const status = await moonrakerStatus(device);
  return {
    ok: true,
    status: status.online ? 'online' : 'attention',
    message: `Moonraker ${server.json?.result?.moonraker_version || ''} · ${status.message}`.trim(),
    detail: status.detail,
  };
}

async function moonrakerStatus(device: CncDeviceInternal): Promise<CncDeviceStatusView> {
  const base = endpointBase(device);
  const query = await fetchDevice(
    `${base}/printer/objects/query?print_stats&virtual_sdcard&extruder&heater_bed`,
    { headers: moonrakerHeaders(device) },
  );
  requireSuccess(query, '读取 Moonraker 状态');
  const status = query.json?.result?.status || {};
  const state = String(status.print_stats?.state || 'unknown');
  const progress = Number(status.virtual_sdcard?.progress);
  return {
    online: true,
    state,
    progress: Number.isFinite(progress) ? Math.round(progress * 1000) / 10 : null,
    currentFile: status.print_stats?.filename || null,
    temperatures: {
      nozzle: Number(status.extruder?.temperature),
      bed: Number(status.heater_bed?.temperature),
    },
    message: `${state}${status.print_stats?.filename ? ` · ${status.print_stats.filename}` : ''}`,
    detail: { server: 'moonraker', status },
  };
}

async function moonrakerUpload(device: CncDeviceInternal, job: CncJob, buffer: Buffer): Promise<string> {
  const base = endpointBase(device);
  const filename = sanitizeRemoteFilename(job.filename);
  const form = new FormData();
  form.append('file', blobOf(buffer), filename);
  form.append('print', 'false');
  const upload = await fetchDevice(`${base}/server/files/upload`, {
    method: 'POST',
    headers: moonrakerHeaders(device),
    body: form,
  }, 30_000);
  requireSuccess(upload, '上传 Moonraker 文件', [200, 201]);
  return String(upload.json?.item?.path || filename);
}

async function moonrakerStart(device: CncDeviceInternal, filename: string): Promise<void> {
  const base = endpointBase(device);
  const response = await fetchDevice(
    `${base}/printer/print/start?filename=${encodeURIComponent(filename)}`,
    { method: 'POST', headers: moonrakerHeaders(device), body: '{}' },
  );
  requireSuccess(response, '启动 Moonraker 打印', [200, 201, 202, 204]);
}

async function moonrakerControl(device: CncDeviceInternal, action: 'pause' | 'resume' | 'cancel'): Promise<string> {
  const base = endpointBase(device);
  const response = await fetchDevice(`${base}/printer/print/${action}`, {
    method: 'POST',
    headers: moonrakerHeaders(device),
    body: '{}',
  });
  requireSuccess(response, `Moonraker ${action}`, [200, 201, 202, 204]);
  return `已发送 ${action}`;
}

async function probePrusaLink(device: CncDeviceInternal): Promise<CncProbeResult> {
  const base = endpointBase(device);
  const info = await fetchDevice(`${base}/api/v1/info`, { headers: prusaHeaders(device) });
  requireSuccess(info, '读取 PrusaLink 信息');
  const status = await prusaLinkStatus(device);
  return {
    ok: true,
    status: status.online ? 'online' : 'attention',
    message: `PrusaLink ${info.json?.text || info.json?.version || ''} · ${status.message}`.trim(),
    detail: status.detail,
  };
}

async function prusaLinkStatus(device: CncDeviceInternal): Promise<CncDeviceStatusView> {
  const base = endpointBase(device);
  const response = await fetchDevice(`${base}/api/v1/status`, { headers: prusaHeaders(device) });
  requireSuccess(response, '读取 PrusaLink 状态');
  const printer = response.json?.printer || {};
  const job = response.json?.job || {};
  return {
    online: true,
    state: String(printer.state || 'UNKNOWN'),
    progress: Number.isFinite(Number(job.progress)) ? Number(job.progress) : null,
    currentFile: job.file?.name || null,
    temperatures: {
      nozzle: Number.isFinite(Number(printer.temp_nozzle)) ? Number(printer.temp_nozzle) : undefined,
      bed: Number.isFinite(Number(printer.temp_bed)) ? Number(printer.temp_bed) : undefined,
    },
    message: `${printer.state || 'UNKNOWN'}${job.file?.name ? ` · ${job.file.name}` : ''}`,
    detail: { server: 'prusalink', status: response.json },
  };
}

function prusaFileUrl(device: CncDeviceInternal, filename: string): string {
  const base = endpointBase(device);
  const storage = String(device.config.storage || 'local').replace(/[^a-zA-Z0-9_-]/g, '') || 'local';
  return `${base}/api/v1/files/${encodeURIComponent(storage)}/${encodeURIComponent(sanitizeRemoteFilename(filename))}`;
}

async function prusaLinkUpload(device: CncDeviceInternal, job: CncJob, buffer: Buffer): Promise<string> {
  const filename = sanitizeRemoteFilename(job.filename);
  const response = await fetchDevice(prusaFileUrl(device, filename), {
    method: 'PUT',
    headers: prusaHeaders(device, {
      'Content-Type': 'application/octet-stream',
      'Print-After-Upload': '?0',
      Overwrite: '?1',
    }),
    body: new Uint8Array(buffer),
  }, 30_000);
  requireSuccess(response, '上传 PrusaLink 文件', [200, 201, 204]);
  return filename;
}

async function prusaLinkStart(device: CncDeviceInternal, filename: string): Promise<void> {
  const response = await fetchDevice(prusaFileUrl(device, filename), {
    method: 'POST',
    headers: prusaHeaders(device, { 'Print-After-Upload': '?1' }),
  });
  requireSuccess(response, '启动 PrusaLink 打印', [200, 202, 204]);
}

async function prusaLinkControl(device: CncDeviceInternal, action: 'pause' | 'resume' | 'cancel'): Promise<string> {
  const base = endpointBase(device);
  const job = await fetchDevice(`${base}/api/v1/job`, { headers: prusaHeaders(device) });
  if (job.status === 204 || !job.json?.id) throw new AdapterError('PrusaLink 当前没有可控制的任务');
  const id = encodeURIComponent(String(job.json.id));
  const url = action === 'cancel'
    ? `${base}/api/v1/job/${id}`
    : `${base}/api/v1/job/${id}/${action}`;
  const response = await fetchDevice(url, {
    method: action === 'cancel' ? 'DELETE' : 'PUT',
    headers: prusaHeaders(device),
  });
  requireSuccess(response, `PrusaLink ${action}`, [200, 202, 204]);
  return `已发送 ${action}`;
}

export async function probeCncDevice(device: CncDeviceInternal): Promise<CncProbeResult> {
  try {
    if (device.adapter === 'octoprint') return await probeOctoPrint(device);
    if (device.adapter === 'moonraker') return await probeMoonraker(device);
    if (device.adapter === 'prusalink') return await probePrusaLink(device);
    if (device.adapter === 'grbl') return await probeGrbl(device);
    if (device.adapter === 'bambu-connect') {
      return {
        ok: true,
        status: 'attention',
        message: '使用官方 bambu-connect:// 协议交接；需本机安装 Bambu Connect 并由用户确认导入',
      };
    }
    return { ok: true, status: 'online', message: '本地制造包出口可用：文件将保存到数控工作室作业目录' };
  } catch (error) {
    return { ok: false, status: 'offline', message: formatErrors(error) };
  }
}

export async function getCncDeviceStatus(device: CncDeviceInternal): Promise<CncDeviceStatusView> {
  try {
    if (device.adapter === 'octoprint') return await octoPrintStatus(device);
    if (device.adapter === 'moonraker') return await moonrakerStatus(device);
    if (device.adapter === 'prusalink') return await prusaLinkStatus(device);
    if (device.adapter === 'grbl') {
      const status = await statusGrbl(device);
      return {
        online: status.online,
        state: status.state,
        progress: null,
        currentFile: null,
        temperatures: null,
        message: status.message,
        detail: status.detail,
      };
    }
    if (device.adapter === 'bambu-connect') {
      return {
        online: false,
        state: 'manual',
        progress: null,
        currentFile: null,
        temperatures: null,
        message: 'Bambu Connect 通过系统协议交接，不在后台直连打印机',
      };
    }
    return {
      online: true,
      state: 'ready',
      progress: null,
      currentFile: null,
      temperatures: null,
      message: '本地作业目录就绪',
    };
  } catch (error) {
    return {
      online: false,
      state: 'offline',
      progress: null,
      currentFile: null,
      temperatures: null,
      message: formatErrors(error),
    };
  }
}

function invalidFileForPrinter(job: CncJob): string | null {
  if (job.extension === '.stl') return 'STL 只是模型文件，不能直接送到打印机；请先用本机切片器生成 G-code。';
  if (!['.gcode', '.gco', '.g', '.nc', '.3mf'].includes(job.extension)) return '该文件类型不能直接发送到打印设备';
  return null;
}

export async function sendCncJobToDevice(
  device: CncDeviceInternal,
  job: CncJob,
  buffer: Buffer,
  options: CncSendOptions,
): Promise<CncSendJobResult> {
  const start = options.start === true;
  const confirm = options.confirm === true;
  if (start && !confirm) {
    throw new AdapterError('启动打印/刀路前必须由用户显式确认（confirm=true）');
  }
  try {
    if (device.adapter === 'local-export') {
      return {
        ok: true,
        handoff: 'local-export',
        message: '制造包已保存到本地作业目录，可直接拷贝到 U 盘或厂家软件',
        localPath: job.filePath,
      };
    }
    if (device.adapter === 'bambu-connect') {
      const invalid = invalidFileForPrinter(job);
      if (invalid) throw new AdapterError(invalid);
      if (!['.gcode', '.gco', '.g', '.3mf'].includes(job.extension)) {
        throw new AdapterError('Bambu Connect 仅接收 G-code 或 3MF 文件');
      }
      return {
        ok: true,
        handoff: 'bambu-connect',
        message: '已生成 Bambu Connect 官方导入链接；后续导入与启动由用户在 Bambu Connect 中确认',
        launchUrl: buildBambuConnectUrl(job),
        localPath: job.filePath,
      };
    }
    if (device.adapter === 'grbl') {
      if (job.extension === '.3mf' || job.extension === '.stl') {
        throw new AdapterError('CNC/GRBL 需要 G-code 或 .nc 刀路文件；STL/3MF 必须先完成 CAM。');
      }
      if (!start) {
        return {
          ok: true,
          handoff: 'grbl-ready',
          message: 'GRBL 不支持“仅上传到设备”；刀路将按行流式发送。请确认机台、工件和急停就绪后再开始。',
          needsConfirm: true,
        };
      }
      const started = await startGrblJob(device, job.userId, job.id, buffer);
      if (!started.ok) throw new AdapterError(started.message);
      return {
        ok: true,
        handoff: 'grbl-stream',
        message: started.job.message,
        job: started.job as unknown as Record<string, unknown>,
      };
    }
    const invalid = invalidFileForPrinter(job);
    if (invalid) throw new AdapterError(invalid);
    let remotePath = '';
    if (device.adapter === 'octoprint') {
      remotePath = await octoPrintUpload(device, job, buffer);
      if (start) await octoPrintStart(device, remotePath);
    } else if (device.adapter === 'moonraker') {
      remotePath = await moonrakerUpload(device, job, buffer);
      if (start) await moonrakerStart(device, remotePath);
    } else if (device.adapter === 'prusalink') {
      remotePath = await prusaLinkUpload(device, job, buffer);
      if (start) await prusaLinkStart(device, remotePath);
    } else {
      throw new AdapterError('设备适配器不支持发送作业');
    }
    return {
      ok: true,
      handoff: start ? 'start' : 'upload',
      message: start ? '文件已上传，并已提交启动命令' : '文件已上传到设备，尚未启动打印',
      remotePath,
    };
  } catch (error) {
    return {
      ok: false,
      handoff: start ? 'start' : 'upload',
      message: formatErrors(error),
    };
  }
}

export async function controlCncDevice(
  device: CncDeviceInternal,
  userId: string,
  action: 'pause' | 'resume' | 'cancel',
): Promise<{ ok: boolean; message: string; job?: Record<string, unknown> }> {
  try {
    if (device.adapter === 'grbl') {
      const result = await controlGrblJob(userId, action, device.id);
      return {
        ok: result.ok,
        message: result.message,
        ...(result.job ? { job: result.job as unknown as Record<string, unknown> } : {}),
      };
    }
    let message = '';
    if (device.adapter === 'octoprint') message = await octoPrintControl(device, action);
    else if (device.adapter === 'moonraker') message = await moonrakerControl(device, action);
    else if (device.adapter === 'prusalink') message = await prusaLinkControl(device, action);
    else return { ok: false, message: '该设备适配器不支持远程暂停/恢复/取消' };
    return { ok: true, message };
  } catch (error) {
    return { ok: false, message: formatErrors(error) };
  }
}
