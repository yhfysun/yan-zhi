import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ServerNodeRecord {
  nodeId: string;
  pid: number;
  hostname: string;
  port?: number;
  instance?: string;
  startedAt: number;
  heartbeatAt: number;
}

export interface ServerNodePresenceOptions {
  nodeId?: string;
  pid?: number;
  hostname?: string;
  port?: number;
  instance?: string;
  heartbeatMs?: number;
  ttlMs?: number;
  startHeartbeat?: boolean;
  now?: () => number;
}

export interface ServerNodePresence {
  nodeId: string;
  presenceDir: string;
  heartbeat: () => void;
  listLiveNodes: () => ServerNodeRecord[];
  hasOtherLiveNodes: () => boolean;
  release: () => void;
}

const PRESENCE_DIR = 'server-nodes';
const PRESENCE_FILE_RE = /^node-[a-f0-9]+\.json$/;
const DEFAULT_HEARTBEAT_MS = 10_000;
const DEFAULT_TTL_MS = 45_000;

function localPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: any) {
    return error?.code === 'EPERM';
  }
}

function presenceFileName(nodeId: string): string {
  const digest = crypto.createHash('sha1').update(nodeId).digest('hex').slice(0, 20);
  return `node-${digest}.json`;
}

function readNodeRecord(filePath: string): { record: ServerNodeRecord; mtimeMs: number } | null {
  try {
    const stat = fs.statSync(filePath);
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<ServerNodeRecord>;
    const nodeId = String(raw.nodeId || '').trim();
    const pid = Number(raw.pid);
    const hostname = String(raw.hostname || '').trim();
    if (!nodeId || !Number.isInteger(pid) || pid <= 0 || !hostname) return null;
    return {
      mtimeMs: stat.mtimeMs,
      record: {
        nodeId,
        pid,
        hostname,
        port: Number(raw.port) || undefined,
        instance: raw.instance ? String(raw.instance) : undefined,
        startedAt: Number(raw.startedAt) || 0,
        heartbeatAt: Number(raw.heartbeatAt) || 0,
      },
    };
  } catch {
    return null;
  }
}

export function listServerNodes(
  dataDir: string,
  opts: Pick<ServerNodePresenceOptions, 'hostname' | 'ttlMs' | 'now'> = {},
): ServerNodeRecord[] {
  const dir = path.join(dataDir, PRESENCE_DIR);
  const now = opts.now ? opts.now() : Date.now();
  const ttlMs = Math.max(1_000, Number(opts.ttlMs) || DEFAULT_TTL_MS);
  const localHostname = String(opts.hostname || os.hostname());
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((name) => PRESENCE_FILE_RE.test(name));
  } catch {
    return [];
  }

  const live: ServerNodeRecord[] = [];
  for (const name of names) {
    const filePath = path.join(dir, name);
    const parsed = readNodeRecord(filePath);
    if (!parsed) {
      try { fs.unlinkSync(filePath); } catch { /* another node may have removed it */ }
      continue;
    }
    const { record, mtimeMs } = parsed;
    const lastSeen = Math.max(mtimeMs, record.heartbeatAt);
    const expired = now - lastSeen > ttlMs;
    const sameHostDead = record.hostname === localHostname && !localPidAlive(record.pid);
    if (expired || sameHostDead) {
      try { fs.unlinkSync(filePath); } catch { /* another node may have removed it */ }
      continue;
    }
    live.push(record);
  }
  return live;
}

export function hasLivePeerNodes(
  dataDir: string,
  nodeId: string,
  opts: Pick<ServerNodePresenceOptions, 'hostname' | 'ttlMs' | 'now'> = {},
): boolean {
  return listServerNodes(dataDir, opts).some((node) => node.nodeId !== nodeId);
}

/**
 * 登记一个后端节点，并持续更新心跳。
 *
 * 这是**无阻塞的节点名册**，不是独占锁：多个节点可以同时启动、同时存在。
 * 启动清理只把它当作“是否还有别的活节点”的判据，避免把在线任务误标为孤儿。
 */
export function registerServerNode(
  dataDir: string,
  opts: ServerNodePresenceOptions = {},
): ServerNodePresence {
  const dir = path.join(dataDir, PRESENCE_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const now = opts.now || (() => Date.now());
  const hostname = String(opts.hostname || os.hostname());
  const pid = Number(opts.pid) || process.pid;
  const nodeId = String(
    opts.nodeId
      || process.env.YZ_INSTANCE_ID
      || `${hostname}:${pid}:${crypto.randomBytes(6).toString('hex')}`,
  ).trim();
  const filePath = path.join(dir, presenceFileName(nodeId));
  const startedAt = now();
  const heartbeatMs = Math.max(1_000, Number(opts.heartbeatMs) || DEFAULT_HEARTBEAT_MS);
  const ttlMs = Math.max(heartbeatMs * 2, Number(opts.ttlMs) || DEFAULT_TTL_MS);
  let timer: ReturnType<typeof setInterval> | null = null;
  let released = false;

  const heartbeat = () => {
    if (released) return;
    const record: ServerNodeRecord = {
      nodeId,
      pid,
      hostname,
      port: Number(opts.port || process.env.PORT || process.env.YANZHI_API_PORT) || undefined,
      instance: opts.instance || (process.env.YANZHI_DEV_INSTANCE === '1' ? 'dev' : 'production'),
      startedAt,
      heartbeatAt: now(),
    };
    try {
      fs.writeFileSync(filePath, JSON.stringify(record), 'utf8');
    } catch {
      // 节点登记失败不阻断 API 服务；只是本节点不参与存活判断。
    }
  };

  const release = () => {
    if (released) return;
    released = true;
    if (timer) clearInterval(timer);
    timer = null;
    process.removeListener('exit', release);
    try {
      const current = readNodeRecord(filePath)?.record;
      if (current?.nodeId === nodeId && current.pid === pid) fs.unlinkSync(filePath);
    } catch {
      // 已被清理或目录不可写时忽略。
    }
  };

  heartbeat();
  if (opts.startHeartbeat !== false) {
    timer = setInterval(heartbeat, heartbeatMs);
    timer.unref?.();
    process.once('exit', release);
  }

  return {
    nodeId,
    presenceDir: dir,
    heartbeat,
    listLiveNodes: () => listServerNodes(dataDir, { hostname, ttlMs, now }),
    hasOtherLiveNodes: () => hasLivePeerNodes(dataDir, nodeId, { hostname, ttlMs, now }),
    release,
  };
}
