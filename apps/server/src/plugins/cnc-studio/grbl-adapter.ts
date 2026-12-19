import {
  closeBridge,
  openBridge,
  readBridgeFrames,
  writeBridge,
  type BridgeOpenRequest,
} from '../embedded-mode/serial-bridge.js';
import type { CncDeviceInternal } from './device-store.js';

export interface GrblStatus {
  ok: boolean;
  state: string;
  machinePosition?: [number, number, number];
  workPosition?: [number, number, number];
  feed?: number;
  spindle?: number;
  message: string;
  raw?: string;
}

export interface GrblJobStatus {
  jobId: string;
  state: 'running' | 'paused' | 'cancelled' | 'done' | 'error';
  totalLines: number;
  lineSent: number;
  message: string;
  startedAt: number;
  finishedAt?: number;
}

interface ActiveGrblJob extends GrblJobStatus {
  userId: string;
  deviceId: string;
  bridgeId: string;
}

const activeJobs = new Map<string, ActiveGrblJob>();

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseTuple(value: string | undefined): [number, number, number] | undefined {
  if (!value) return undefined;
  const parts = value.split(',').map((item) => Number(item));
  if (parts.length < 3 || parts.some((item) => !Number.isFinite(item))) return undefined;
  return [parts[0], parts[1], parts[2]];
}

export function parseGrblStatusLine(line: string): GrblStatus | null {
  const match = /<([^>]+)>/.exec(String(line || ''));
  if (!match) return null;
  const parts = match[1].split('|').map((item) => item.trim()).filter(Boolean);
  const stateText = parts[0] || 'Unknown';
  const stateToken = stateText.split(':')[0] || 'Unknown';
  let machinePosition: [number, number, number] | undefined;
  let workPosition: [number, number, number] | undefined;
  let feed: number | undefined;
  let spindle: number | undefined;
  for (const item of parts.slice(1)) {
    if (item.startsWith('MPos:')) machinePosition = parseTuple(item.slice(5));
    else if (item.startsWith('WPos:')) workPosition = parseTuple(item.slice(5));
    else if (item.startsWith('FS:')) {
      const [f, s] = item.slice(3).split(',').map(Number);
      if (Number.isFinite(f)) feed = f;
      if (Number.isFinite(s)) spindle = s;
    }
  }
  return {
    ok: stateToken !== 'Alarm',
    state: stateToken,
    machinePosition,
    workPosition,
    feed,
    spindle,
    message: stateToken === 'Alarm'
      ? `GRBL 处于报警状态：${stateText}`
      : `GRBL 状态：${stateText}`,
    raw: match[0],
  };
}

export function bridgeRequestForGrbl(device: CncDeviceInternal): { ok: true; request: BridgeOpenRequest } | { ok: false; message: string } {
  const endpoint = device.endpoint.trim();
  const serialMatch = /^serial:(.+)$/i.exec(endpoint);
  if (serialMatch) {
    const baud = Number(device.config.baud ?? 115200);
    return {
      ok: true,
      request: {
        kind: 'serial',
        port: serialMatch[1],
        baud: Number.isFinite(baud) && baud > 0 ? baud : 115200,
      },
    };
  }
  const tcpMatch = /^tcp:([^:]+):(\d{1,5})$/i.exec(endpoint);
  if (tcpMatch) {
    const tcpPort = Number(tcpMatch[2]);
    if (!Number.isInteger(tcpPort) || tcpPort < 1 || tcpPort > 65535) {
      return { ok: false, message: 'GRBL TCP 端口非法' };
    }
    return {
      ok: true,
      request: {
        kind: 'tcp',
        host: tcpMatch[1],
        tcpPort,
        token: String(device.config.token || device.secret || ''),
        tls: device.config.tls === true || device.config.tls === 'true',
      },
    };
  }
  return { ok: false, message: 'GRBL 地址应为 serial:COM3 或 tcp:主机:端口' };
}

async function queryGrblStatus(device: CncDeviceInternal, timeoutMs = 1800): Promise<GrblStatus> {
  const parsed = bridgeRequestForGrbl(device);
  if (!parsed.ok) return { ok: false, state: 'Offline', message: parsed.message };
  const opened = await openBridge(parsed.request);
  if (!opened.ok) {
    return { ok: false, state: 'Offline', message: [opened.message, opened.hint].filter(Boolean).join('；') };
  }
  const id = opened.session.id;
  let sinceSeq = 0;
  try {
    writeBridge(id, '?\n');
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const result = readBridgeFrames(id, sinceSeq);
      if (!result.ok) break;
      result.frames.forEach((frame) => { sinceSeq = Math.max(sinceSeq, frame.seq); });
      for (const frame of result.frames) {
        const status = parseGrblStatusLine(frame.ascii);
        if (status) return status;
      }
      await wait(45);
    }
    return { ok: false, state: 'Offline', message: `已打开 ${device.endpoint}，但 ${timeoutMs}ms 内未收到 GRBL 状态回报` };
  } finally {
    await closeBridge(id).catch(() => undefined);
  }
}

export async function probeGrbl(device: CncDeviceInternal): Promise<{
  ok: boolean;
  status: 'online' | 'offline' | 'attention';
  message: string;
  detail?: Record<string, unknown>;
}> {
  const status = await queryGrblStatus(device);
  if (!status.ok && status.state === 'Offline') {
    return { ok: false, status: 'offline', message: status.message };
  }
  return {
    ok: status.ok,
    status: status.ok ? 'online' : 'attention',
    message: status.message,
    detail: {
      state: status.state,
      machinePosition: status.machinePosition,
      workPosition: status.workPosition,
      feed: status.feed,
      spindle: status.spindle,
    },
  };
}

export async function statusGrbl(device: CncDeviceInternal): Promise<{
  online: boolean;
  state: string;
  message: string;
  detail?: Record<string, unknown>;
}> {
  const status = await queryGrblStatus(device);
  return {
    online: status.state !== 'Offline',
    state: status.state,
    message: status.message,
    detail: {
      machinePosition: status.machinePosition,
      workPosition: status.workPosition,
      feed: status.feed,
      spindle: status.spindle,
    },
  };
}

export function prepareGrblLines(buffer: Buffer): { ok: true; lines: string[] } | { ok: false; message: string } {
  if (!buffer.length) return { ok: false, message: 'G-code 文件为空' };
  if (buffer.includes(0)) return { ok: false, message: 'G-code 包含 NUL 控制字节，拒绝发送' };
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/)
    .map((line) => {
      const noComment = line.replace(/;.*$/, '').trim();
      if (!noComment || noComment.startsWith('(') || noComment === '%') return '';
      return noComment;
    })
    .filter(Boolean);
  if (!lines.length) return { ok: false, message: '文件里没有可发送的 G-code 行' };
  if (lines.length > 500_000) return { ok: false, message: 'G-code 行数超过 50 万行上限，请先在 CAM 中拆分' };
  return { ok: true, lines };
}

function collectResponse(frames: Array<{ seq: number; ascii: string }>, sinceSeq: number): {
  nextSeq: number;
  response: 'ok' | 'error' | 'alarm' | null;
  line: string;
} {
  let nextSeq = sinceSeq;
  let response: 'ok' | 'error' | 'alarm' | null = null;
  let line = '';
  for (const frame of frames) {
    nextSeq = Math.max(nextSeq, frame.seq);
    const text = frame.ascii || '';
    if (/\berror:\d+/i.test(text) || /\berror\b/i.test(text)) {
      response = 'error';
      line = text.trim();
    } else if (/\bALARM:\d+/i.test(text)) {
      response = 'alarm';
      line = text.trim();
    } else if (/\bok\b/i.test(text) && !response) {
      response = 'ok';
      line = 'ok';
    }
  }
  return { nextSeq, response, line };
}

async function waitForGrblAck(bridgeId: string, sinceSeq: number, timeoutMs = 8000): Promise<{
  ok: boolean;
  nextSeq: number;
  response: 'ok' | 'error' | 'alarm' | 'timeout';
  message: string;
}> {
  let seq = sinceSeq;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = readBridgeFrames(bridgeId, seq);
    if (!result.ok) return { ok: false, nextSeq: seq, response: 'error', message: result.message };
    const collected = collectResponse(result.frames, seq);
    seq = collected.nextSeq;
    if (collected.response) {
      return {
        ok: collected.response === 'ok',
        nextSeq: seq,
        response: collected.response,
        message: collected.line || collected.response,
      };
    }
    if (result.closed) return { ok: false, nextSeq: seq, response: 'error', message: 'GRBL 串口已断开' };
    await wait(15);
  }
  return { ok: false, nextSeq: seq, response: 'timeout', message: `等待 GRBL 确认超时（>${timeoutMs}ms）` };
}

function latestSeq(bridgeId: string): number {
  const result = readBridgeFrames(bridgeId, 0);
  if (!result.ok || !result.frames.length) return 0;
  return result.frames[result.frames.length - 1].seq;
}

async function runGrblStream(job: ActiveGrblJob, lines: string[]): Promise<void> {
  let sinceSeq = latestSeq(job.bridgeId);
  try {
    writeBridge(job.bridgeId, '\n');
    await wait(100);
    sinceSeq = Math.max(sinceSeq, latestSeq(job.bridgeId));
    for (const line of lines) {
      while (job.state === 'paused') await wait(60);
      if (job.state === 'cancelled') break;
      const sent = writeBridge(job.bridgeId, `${line}\n`);
      if (!sent.ok) throw new Error(sent.message);
      const ack = await waitForGrblAck(job.bridgeId, sinceSeq);
      sinceSeq = ack.nextSeq;
      if (!ack.ok) {
        throw new Error(`第 ${job.lineSent + 1} 行失败：${ack.message}`);
      }
      job.lineSent += 1;
      job.message = `已发送 ${job.lineSent}/${job.totalLines} 行`;
    }
    if (job.state !== 'cancelled') {
      job.state = 'done';
      job.message = `GRBL 作业发送完成（${job.lineSent}/${job.totalLines} 行）`;
    }
  } catch (error) {
    if (job.state !== 'cancelled') {
      job.state = 'error';
      job.message = String((error as Error)?.message || error).slice(0, 500);
    }
  } finally {
    job.finishedAt = Date.now();
    await closeBridge(job.bridgeId).catch(() => undefined);
  }
}

export async function startGrblJob(
  device: CncDeviceInternal,
  userId: string,
  jobId: string,
  buffer: Buffer,
): Promise<{ ok: true; job: GrblJobStatus } | { ok: false; message: string }> {
  const active = activeJobs.get(jobId);
  if (active && ['running', 'paused'].includes(active.state)) {
    return { ok: false, message: '该 GRBL 作业正在发送中' };
  }
  const prepared = prepareGrblLines(buffer);
  if (!prepared.ok) return prepared;
  const parsed = bridgeRequestForGrbl(device);
  if (!parsed.ok) return parsed;
  const opened = await openBridge(parsed.request);
  if (!opened.ok) {
    return { ok: false, message: [opened.message, opened.hint].filter(Boolean).join('；') };
  }
  const job: ActiveGrblJob = {
    jobId,
    userId,
    deviceId: device.id,
    bridgeId: opened.session.id,
    state: 'running',
    totalLines: prepared.lines.length,
    lineSent: 0,
    message: `开始发送 0/${prepared.lines.length} 行`,
    startedAt: Date.now(),
  };
  activeJobs.set(jobId, job);
  void runGrblStream(job, prepared.lines);
  return {
    ok: true,
    job: {
      jobId,
      state: job.state,
      totalLines: job.totalLines,
      lineSent: job.lineSent,
      message: job.message,
      startedAt: job.startedAt,
    },
  };
}

export function getGrblJobStatus(jobId: string, userId?: string): GrblJobStatus | null {
  const job = activeJobs.get(jobId);
  if (!job || (userId && job.userId !== userId)) return null;
  return {
    jobId: job.jobId,
    state: job.state,
    totalLines: job.totalLines,
    lineSent: job.lineSent,
    message: job.message,
    startedAt: job.startedAt,
    ...(job.finishedAt ? { finishedAt: job.finishedAt } : {}),
  };
}

export async function controlGrblJob(
  userId: string,
  action: 'pause' | 'resume' | 'cancel',
  deviceId?: string,
): Promise<{ ok: boolean; message: string; job?: GrblJobStatus }> {
  const job = [...activeJobs.values()]
    .filter((item) => (
      item.userId === userId
      && (!deviceId || item.deviceId === deviceId)
      && ['running', 'paused'].includes(item.state)
    ))
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  if (!job) return { ok: false, message: '当前没有运行中的 GRBL 作业' };
  if (action === 'pause') {
    if (job.state !== 'running') return { ok: false, message: '作业当前不是运行状态' };
    const write = writeBridge(job.bridgeId, '!');
    if (!write.ok) return { ok: false, message: write.message };
    job.state = 'paused';
    job.message = '已发送进给保持（!）';
  } else if (action === 'resume') {
    if (job.state !== 'paused') return { ok: false, message: '作业当前不是暂停状态' };
    const write = writeBridge(job.bridgeId, '~');
    if (!write.ok) return { ok: false, message: write.message };
    job.state = 'running';
    job.message = '已发送循环启动（~）';
  } else {
    job.state = 'cancelled';
    job.message = '用户已取消作业，发送 Ctrl-X 复位';
    job.finishedAt = Date.now();
    const write = writeBridge(job.bridgeId, '\x18');
    await closeBridge(job.bridgeId).catch(() => undefined);
    if (!write.ok) return { ok: false, message: write.message, job: getGrblJobStatus(job.jobId) || undefined };
  }
  return { ok: true, message: job.message, job: getGrblJobStatus(job.jobId) || undefined };
}

export async function cancelAllGrblJobs(): Promise<void> {
  for (const job of activeJobs.values()) {
    if (!['running', 'paused'].includes(job.state)) continue;
    job.state = 'cancelled';
    job.message = '插件停用，已停止 GRBL 发送';
    job.finishedAt = Date.now();
    writeBridge(job.bridgeId, '\x18');
    await closeBridge(job.bridgeId).catch(() => undefined);
  }
}
