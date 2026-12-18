import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { db } from '../db.js';
import { primaryOrgOfUser } from './quota.js';
import { emit } from '../services/event-bus.js';
import './schema.js';

export function hashRuntimeNodeToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

export function runtimeNodeView(row: any) {
  return {
    ...row,
    capabilities: parseJson(row.capabilities_json, []),
    providers: parseJson(row.providers_json, []),
    token_hash: undefined,
    capabilities_json: undefined,
    providers_json: undefined,
  };
}

export interface RuntimeNodeInput {
  name: string;
  orgId?: string | null;
  workspaceId?: string | null;
  visibility?: 'private' | 'workspace' | null;
  platform?: string | null;
  arch?: string | null;
  version?: string | null;
  capabilities?: string[];
  providers?: Array<Record<string, unknown>>;
}

export function createRuntimeNode(userId: string, input: RuntimeNodeInput): { node: any; token: string } {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('节点名称不能为空');
  const id = randomUUID();
  const token = `yzn.${id}.${randomBytes(24).toString('base64url')}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO runtime_node
      (id, owner_user_id, org_id, workspace_id, visibility, name, platform, arch, version, capabilities_json,
       token_hash, status, last_seen_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'offline', NULL, ?, ?)`,
  ).run(
    id, userId, input.orgId || primaryOrgOfUser(userId),
    input.workspaceId || null, input.visibility === 'workspace' ? 'workspace' : 'private',
    name,
    input.platform || null, input.arch || null, input.version || null,
    JSON.stringify(input.capabilities || []), hashRuntimeNodeToken(token), now, now,
  );
  return { node: runtimeNodeView(db.prepare('SELECT * FROM runtime_node WHERE id = ?').get(id)), token };
}

export function authenticateRuntimeNode(token: string): any | null {
  const m = /^yzn\.([0-9a-f-]{36})\.[A-Za-z0-9_-]{20,}$/i.exec(String(token || ''));
  if (!m) return null;
  const row = db.prepare('SELECT * FROM runtime_node WHERE id = ?').get(m[1]) as any;
  if (!row) return null;
  const digest = hashRuntimeNodeToken(token);
  if (!row.token_hash || digest.length !== row.token_hash.length) return null;
  const a = Buffer.from(digest, 'hex');
  const b = Buffer.from(row.token_hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b) ? row : null;
}

export function registerRuntimeNode(token: string, input: {
  platform?: string;
  arch?: string;
  version?: string;
  capabilities?: string[];
  providers?: Array<Record<string, unknown>>;
  previewHost?: string;
}): any {
  const node = authenticateRuntimeNode(token);
  if (!node) throw new Error('节点令牌无效');
  const previewHost = input.previewHost ? assertPreviewHost(input.previewHost) : (node.preview_host || '127.0.0.1');
  const now = Date.now();
  db.prepare(
    `UPDATE runtime_node SET platform = ?, arch = ?, version = ?, capabilities_json = ?,
      providers_json = ?, preview_host = ?, status = 'online', last_seen_at = ?, updated_at = ? WHERE id = ?`,
  ).run(
    input.platform || node.platform || null,
    input.arch || node.arch || null,
    input.version || node.version || null,
    JSON.stringify(input.capabilities || parseJson(node.capabilities_json, [])),
    JSON.stringify(Array.isArray(input.providers) ? input.providers : parseJson(node.providers_json, [])),
    previewHost, now, now, node.id,
  );
  return runtimeNodeView(db.prepare('SELECT * FROM runtime_node WHERE id = ?').get(node.id));
}

/** 预览基址白名单：只接受主机名/IP 字面量，杜绝把代理目标拼成任意内网 URL。 */
const BLOCKED_PREVIEW_HOSTS = new Set([
  '169.254.169.254', 'metadata.google.internal', 'metadata', 'metadata.azure.internal',
  '100.100.100.200',
]);

export function assertPreviewHost(raw: unknown): string {
  const host = String(raw || '').trim();
  if (!host) throw new Error('工作节点未上报可用的预览地址');
  if (host.includes('://') || /[/\\@?#]/.test(host) || !/^[A-Za-z0-9.\[\]:_-]+$/.test(host)) {
    throw new Error('节点预览地址包含非法字符');
  }
  if (BLOCKED_PREVIEW_HOSTS.has(host.toLowerCase())) throw new Error('节点预览地址不允许指向云元数据服务');
  const isIpv6Literal = host.startsWith('[') && host.endsWith(']');
  if (!isIpv6Literal && host.includes(':')) throw new Error('节点预览地址不能包含端口');
  return host;
}

/** 预览失败一律用稳定 code，前端/排障可直接读，不靠匹配文案。 */
export class WorkspacePreviewError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'WorkspacePreviewError';
    this.code = code;
    this.status = status;
  }
}

export interface WorkspacePreviewTarget {
  baseUrl: string;
  host: string;
  port: number;
  workspace: any;
}

/**
 * ★ 唯一出口：能不能预览、能连到哪里，全部在这里判定。
 * 路由只负责按返回值转发，不得自行拼 host / 接受用户传入的目标地址。
 */
export function resolveWorkspacePreviewTarget(
  userId: string,
  workspaceId: string,
  port: number,
  now = Date.now(),
): WorkspacePreviewTarget {
  const ws = db.prepare('SELECT * FROM runtime_workspace WHERE id = ?').get(workspaceId) as any;
  const node = ws
    ? db.prepare('SELECT preview_host FROM runtime_node WHERE id = ?').get(ws.node_id) as any
    : null;
  return workspacePreviewTargetFromRows(userId, ws, node, port, now);
}

/** 纯判定出口：SQLite/PG 只负责取行，权限/状态/TTL/端口/host 规则必须共用这里。 */
export function workspacePreviewTargetFromRows(
  userId: string,
  ws: any,
  node: any,
  port: number,
  now = Date.now(),
): WorkspacePreviewTarget {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw new WorkspacePreviewError('INVALID_PORT', '预览端口无效');
  if (!ws || ws.owner_user_id !== userId) {
    throw new WorkspacePreviewError('WORKSPACE_FORBIDDEN', '工作区不存在或无权预览', 404);
  }
  if (ws.status !== 'running') {
    throw new WorkspacePreviewError('WORKSPACE_NOT_RUNNING', '工作区未在运行，无法预览', 409);
  }
  if (ws.expires_at && Number(ws.expires_at) <= now) {
    throw new WorkspacePreviewError('WORKSPACE_EXPIRED', '工作区已到期，预览已失效', 410);
  }
  const ports = parseJson<number[]>(ws.ports_json, []).map(Number);
  if (!ports.includes(p)) throw new WorkspacePreviewError('PORT_NOT_REGISTERED', '端口未登记或已关闭', 404);
  let host: string;
  try { host = assertPreviewHost(node?.preview_host || '127.0.0.1'); }
  catch (e) { throw new WorkspacePreviewError('INVALID_PREVIEW_HOST', (e as Error).message, 502); }
  return { baseUrl: `http://${host}:${p}`, host, port: p, workspace: ws };
}

/** 上游不可达时摘掉该端口登记，保证「端口关闭后预览立即失效」而不是每次都试连。 */
export function unregisterWorkspacePort(workspaceId: string, port: number): void {
  const row = db.prepare('SELECT ports_json FROM runtime_workspace WHERE id = ?').get(workspaceId) as any;
  if (!row) return;
  const ports = parseJson<number[]>(row.ports_json, []).map(Number).filter((p) => p !== Number(port));
  db.prepare('UPDATE runtime_workspace SET ports_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(ports), Date.now(), workspaceId);
}

export function heartbeatRuntimeNode(token: string): any {
  const node = authenticateRuntimeNode(token);
  if (!node) throw new Error('节点令牌无效');
  const now = Date.now();
  db.prepare("UPDATE runtime_node SET status = 'online', last_seen_at = ?, updated_at = ? WHERE id = ?")
    .run(now, now, node.id);
  expireStaleRuntimeNodes();
  return runtimeNodeView(db.prepare('SELECT * FROM runtime_node WHERE id = ?').get(node.id));
}

/** 轻量保活（WS 通道用）：只更新心跳，不触发离线巡检（janitor 已在跑，逐帧巡检是浪费）。 */
export function touchRuntimeNode(token: string): void {
  const node = authenticateRuntimeNode(token);
  if (!node) throw new Error('节点令牌无效');
  const now = Date.now();
  db.prepare("UPDATE runtime_node SET status = 'online', last_seen_at = ?, updated_at = ? WHERE id = ?")
    .run(now, now, node.id);
}

/** WS 连接断开时立即置离线（比 janitor 的 2 分钟更快收敛）；HTTP 轮询心跳会在降级模式下自愈。 */
export function markRuntimeNodeOffline(nodeId: string): void {
  db.prepare("UPDATE runtime_node SET status = 'offline', updated_at = ? WHERE id = ?")
    .run(Date.now(), nodeId);
}

export function expireStaleRuntimeNodes(now = Date.now()): number {
  const cutoff = now - 2 * 60 * 1000;
  return db.prepare(
    "UPDATE runtime_node SET status = 'offline', updated_at = ? WHERE status = 'online' AND COALESCE(last_seen_at, 0) < ?",
  ).run(now, cutoff).changes;
}

export function listRuntimeNodes(userId: string, opts: { all?: boolean; workspaceId?: string | null } = {}): any[] {
  expireStaleRuntimeNodes();
  const workspaceId = String(opts.workspaceId || '').trim();
  const rows = opts.all
    ? db.prepare('SELECT * FROM runtime_node ORDER BY created_at DESC').all()
    : workspaceId
      ? db.prepare(
          `SELECT * FROM runtime_node
            WHERE owner_user_id = ? OR (workspace_id = ? AND visibility = 'workspace')
            ORDER BY created_at DESC`,
        ).all(userId, workspaceId)
      : db.prepare('SELECT * FROM runtime_node WHERE owner_user_id = ? ORDER BY created_at DESC').all(userId);
  return rows.map(runtimeNodeView);
}

export function updateRuntimeNode(id: string, input: Partial<RuntimeNodeInput> & { enabled?: boolean }): any {
  const row = db.prepare('SELECT * FROM runtime_node WHERE id = ?').get(id) as any;
  if (!row) throw new Error('节点不存在');
  const sets: string[] = [];
  const vals: unknown[] = [];
  const put = (col: string, v: unknown) => { sets.push(`${col} = ?`); vals.push(v); };
  if (input.name !== undefined) put('name', String(input.name).trim());
  if (input.orgId !== undefined) put('org_id', input.orgId || null);
  if (input.workspaceId !== undefined) put('workspace_id', input.workspaceId || null);
  if (input.visibility !== undefined) put('visibility', input.visibility === 'workspace' ? 'workspace' : 'private');
  if (input.platform !== undefined) put('platform', input.platform);
  if (input.arch !== undefined) put('arch', input.arch);
  if (input.version !== undefined) put('version', input.version);
  if (input.capabilities !== undefined) put('capabilities_json', JSON.stringify(input.capabilities));
  if (input.providers !== undefined) put('providers_json', JSON.stringify(input.providers));
  if (input.enabled !== undefined) put('status', input.enabled ? 'offline' : 'disabled');
  if (!sets.length) return runtimeNodeView(row);
  put('updated_at', Date.now());
  vals.push(id);
  db.prepare(`UPDATE runtime_node SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  return runtimeNodeView(db.prepare('SELECT * FROM runtime_node WHERE id = ?').get(id));
}

export function deleteRuntimeNode(id: string): void {
  db.prepare('DELETE FROM runtime_task WHERE node_id = ? AND state IN (\'queued\', \'running\')').run(id);
  db.prepare('DELETE FROM runtime_node WHERE id = ?').run(id);
}

export interface RuntimeTaskInput {
  nodeId: string;
  kind?: string;
  payload?: Record<string, unknown>;
  conversationId?: string | null;
  taskId?: string | null;
  workspaceId?: string | null;
  agentJobId?: string | null;
  agentRunId?: string | null;
  provider?: string | null;
  attempt?: number;
  maxAttempts?: number;
  parentTaskId?: string | null;
  /** 发起任务时所在的企业空间，仅用于校验共享节点访问，不写入 cloud workspace_id */
  authorizedWorkspaceId?: string | null;
}

export interface RuntimeTaskCompleteInput {
  state?: 'completed' | 'failed' | 'cancelled';
  result?: unknown;
  error?: string | null;
  exitCode?: number | null;
  artifacts?: Array<{ name: string; path?: string; mimeType?: string; sizeBytes?: number; sha256?: string }>;
}

export function createRuntimeTask(userId: string, input: RuntimeTaskInput): any {
  const authorizedWorkspaceId = String(input.authorizedWorkspaceId || '').trim();
  const node = (authorizedWorkspaceId
    ? db.prepare(
        `SELECT * FROM runtime_node
          WHERE id = ? AND (
            owner_user_id = ? OR (workspace_id = ? AND visibility = 'workspace')
          )`,
      ).get(input.nodeId, userId, authorizedWorkspaceId)
    : db.prepare('SELECT * FROM runtime_node WHERE id = ? AND owner_user_id = ?').get(input.nodeId, userId)) as any;
  if (!node) throw new Error('工作节点不存在或无权使用');
  if (node.status === 'disabled') throw new Error('工作节点已停用');
  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO runtime_task
      (id, node_id, owner_user_id, conversation_id, task_id, workspace_id, kind,
       payload_json, state, agent_job_id, agent_run_id, provider, attempt, max_attempts,
       parent_task_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, input.nodeId, userId, input.conversationId || null, input.taskId || null,
    input.workspaceId || null, input.kind || 'command',
    JSON.stringify(input.payload || {}),
    input.agentJobId || null,
    input.agentRunId || null,
    input.provider || null,
    Math.max(1, Math.floor(Number(input.attempt) || 1)),
    Math.max(1, Math.floor(Number(input.maxAttempts) || 2)),
    input.parentTaskId || null,
    now,
  );
  return getRuntimeTask(id, userId);
}

export function claimRuntimeTask(token: string): any | null {
  const node = authenticateRuntimeNode(token);
  if (!node) throw new Error('节点令牌无效');
  const now = Date.now();
  expireStaleRuntimeTasks(now);
  const tx = db.transaction(() => {
    const queued = db.prepare(
      "SELECT * FROM runtime_task WHERE node_id = ? AND state = 'queued' ORDER BY created_at ASC LIMIT 50",
    ).all(node.id) as any[];
    if (!queued.length) return null;
    const running = db.prepare(
      "SELECT payload_json FROM runtime_task WHERE node_id = ? AND state = 'running'",
    ).all(node.id) as Array<{ payload_json: string | null }>;
    const nodeLimit = Math.max(1, Math.min(Number(node.max_concurrency) || 2, 16));
    if (running.length >= nodeLimit) return null;
    const agentCounts = new Map<string, number>();
    for (const item of running) {
      const p = parseJson<Record<string, unknown>>(item.payload_json, {});
      const agentId = String(p.agentId || '').trim();
      if (agentId) agentCounts.set(agentId, (agentCounts.get(agentId) || 0) + 1);
    }
    const row = queued.find((item) => {
      const p = parseJson<Record<string, unknown>>(item.payload_json, {});
      const agentId = String(p.agentId || '').trim();
      const limit = Math.max(1, Math.min(Number(p.agentConcurrencyLimit) || 1, 16));
      return !agentId || (agentCounts.get(agentId) || 0) < limit;
    });
    if (!row) return null;
    db.prepare(
      `UPDATE runtime_task
          SET state = 'running', started_at = ?, lease_owner = ?, lease_until = ?, heartbeat_at = ?
        WHERE id = ? AND state = 'queued'`,
    ).run(now, node.id, now + 60_000, now, row.id);
    return db.prepare('SELECT * FROM runtime_task WHERE id = ?').get(row.id);
  });
  const task = tx();
  if (!task) return null;
  db.prepare("UPDATE runtime_node SET status = 'online', last_seen_at = ?, updated_at = ? WHERE id = ?")
    .run(now, now, node.id);
  const view = runtimeTaskView(task);
  emit('runtime.task.state', { taskId: task.id, state: 'running', task: view });
  return view;
}

export function appendRuntimeEvents(token: string, taskId: string, events: Array<{ seq: number; kind: string; payload?: unknown }>): number {
  const node = authenticateRuntimeNode(token);
  if (!node) throw new Error('节点令牌无效');
  const task = db.prepare('SELECT * FROM runtime_task WHERE id = ? AND node_id = ?').get(taskId, node.id) as any;
  if (!task) throw new Error('任务不存在或不属于该节点');
  const ins = db.prepare(
    `INSERT OR IGNORE INTO runtime_event
      (id, runtime_task_id, seq, kind, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const tx = db.transaction(() => {
    let n = 0;
    for (const ev of events) {
      const seq = Number(ev?.seq);
      if (!Number.isFinite(seq) || seq < 0) continue;
      n += ins.run(
        randomUUID(), taskId, Math.floor(seq), String(ev?.kind || 'message'),
        JSON.stringify(ev?.payload ?? {}), Date.now(),
      ).changes;
    }
    return n;
  });
  const inserted = tx();
  db.prepare(
    "UPDATE runtime_task SET heartbeat_at = ?, lease_until = ? WHERE id = ? AND state = 'running'",
  ).run(Date.now(), Date.now() + 60_000, taskId);
  emit('runtime.task.events', { taskId, inserted, events });
  return inserted;
}

export function completeRuntimeTask(token: string, taskId: string, input: RuntimeTaskCompleteInput): any {
  const node = authenticateRuntimeNode(token);
  if (!node) throw new Error('节点令牌无效');
  const task = db.prepare('SELECT * FROM runtime_task WHERE id = ? AND node_id = ?').get(taskId, node.id) as any;
  if (!task) throw new Error('任务不存在或不属于该节点');
  const state = input.state === 'failed' || input.state === 'cancelled' ? input.state : 'completed';
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE runtime_task
          SET state = ?, result_json = ?, error = ?, exit_code = ?, failure_reason = ?,
              lease_owner = NULL, lease_until = NULL, heartbeat_at = ?, ended_at = ?
        WHERE id = ?`,
    ).run(
      state,
      input.result === undefined ? null : JSON.stringify(input.result),
      input.error ? String(input.error).slice(0, 4000) : null,
      input.exitCode == null ? null : Number(input.exitCode),
      state === 'failed' ? String(input.error || 'agent_error').slice(0, 120) : null,
      now,
      now, taskId,
    );
    for (const a of input.artifacts || []) {
      if (!a?.name) continue;
      db.prepare(
        `INSERT INTO runtime_artifact
          (id, runtime_task_id, name, path, mime_type, size_bytes, sha256, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(), taskId, a.name, a.path || null, a.mimeType || null,
        a.sizeBytes == null ? null : Number(a.sizeBytes), a.sha256 || null, now,
      );
    }
    db.prepare("UPDATE runtime_node SET status = 'online', last_seen_at = ?, updated_at = ? WHERE id = ?")
      .run(now, now, node.id);
  });
  tx();
  const view = runtimeTaskView(db.prepare('SELECT * FROM runtime_task WHERE id = ?').get(taskId));
  emit('runtime.task.completed', { taskId, state, input, task: view });
  return view;
}

export function cancelRuntimeTask(userId: string, id: string): any {
  let canceled = false;
  const tx = db.transaction(() => {
    const row = db.prepare('SELECT * FROM runtime_task WHERE id = ? AND owner_user_id = ?').get(id, userId) as any;
    if (!row) throw new Error('任务不存在或无权操作');
    if (row.state === 'queued' || row.state === 'running') {
      db.prepare(
        "UPDATE runtime_task SET state = 'cancelled', failure_reason = 'manual_cancel', lease_owner = NULL, lease_until = NULL, ended_at = ? WHERE id = ?",
      ).run(Date.now(), id);
      canceled = true;
    }
    return runtimeTaskView(db.prepare('SELECT * FROM runtime_task WHERE id = ?').get(id));
  });
  const view = tx();
  if (canceled) {
    emit('runtime.task.cancel_requested', { taskId: id, nodeId: view.node_id, reason: '用户取消' });
    emit('runtime.task.completed', {
      taskId: id,
      state: 'cancelled',
      input: { error: '用户取消' },
      task: view,
    });
  }
  return view;
}

export function runtimeTaskView(row: any) {
  if (!row) return null;
  let result: unknown = null;
  if (row.result_json) {
    try { result = JSON.parse(row.result_json); } catch { result = row.result_json; }
  }
  return {
    ...row,
    payload: parseJson(row.payload_json, {}),
    result,
    payload_json: undefined,
    result_json: undefined,
  };
}

export function getRuntimeTask(id: string, userId?: string): any {
  const row = userId
    ? db.prepare('SELECT * FROM runtime_task WHERE id = ? AND owner_user_id = ?').get(id, userId)
    : db.prepare('SELECT * FROM runtime_task WHERE id = ?').get(id);
  return runtimeTaskView(row);
}

export function listRuntimeTasks(userId: string, opts: { all?: boolean; limit?: number } = {}): any[] {
  const rows = opts.all
    ? db.prepare('SELECT * FROM runtime_task ORDER BY created_at DESC LIMIT ?').all(Math.max(1, Math.min(Number(opts.limit) || 100, 500)))
    : db.prepare('SELECT * FROM runtime_task WHERE owner_user_id = ? ORDER BY created_at DESC LIMIT ?').all(userId, Math.max(1, Math.min(Number(opts.limit) || 100, 500)));
  return (rows as any[]).map(runtimeTaskView);
}

export function listRuntimeEvents(taskId: string, sinceSeq = 0, limit = 500): any[] {
  return db.prepare(
    'SELECT * FROM runtime_event WHERE runtime_task_id = ? AND seq >= ? ORDER BY seq ASC LIMIT ?',
  ).all(taskId, Math.max(0, Number(sinceSeq) || 0), Math.max(1, Math.min(Number(limit) || 500, 2000))).map((r: any) => ({
    ...r,
    payload: parseJson(r.payload_json, {}),
    payload_json: undefined,
  }));
}

export function listRuntimeArtifacts(taskId: string): any[] {
  return db.prepare('SELECT * FROM runtime_artifact WHERE runtime_task_id = ? ORDER BY created_at ASC').all(taskId);
}

/**
 * ★ 与节点侧 enterprise-workspace-runtime.cjs#resolveWorkspaceMode 是同一条规则：
 *   带 image 就走容器，不带才是目录。两个物理实现是因为控制面是 TS/ESM、节点是 CJS 脚本，
 *   由 enterprise-workspace-container.test.ts 用断言钉住两者一致，避免一侧偷偷改规则。
 */
export function workspaceModeFor(image: unknown): 'container' | 'directory' {
  return String(image || '').trim() ? 'container' : 'directory';
}

export interface RuntimeWorkspaceInput {
  nodeId: string;
  name: string;
  image?: string;
  cpu?: number;
  memoryMb?: number;
  ttlMinutes?: number;
  /** 停止时是否保留节点上的工作目录；默认 false（沿用原来的清理行为）。 */
  keepDir?: boolean;
  /** 容器模式下要发布的端口；节点启动容器后按实际映射回传登记。 */
  ports?: number[];
}

export function createWorkspace(userId: string, input: RuntimeWorkspaceInput): any {
  const node = db.prepare('SELECT * FROM runtime_node WHERE id = ? AND owner_user_id = ?').get(input.nodeId, userId) as any;
  if (!node) throw new Error('工作节点不存在或无权使用');
  const id = randomUUID();
  const now = Date.now();
  const ttl = Math.max(5, Math.min(Number(input.ttlMinutes) || 120, 7 * 24 * 60));
  const expiresAt = now + ttl * 60_000;
  const mode = workspaceModeFor(input.image);
  const keepDir = input.keepDir === true;
  db.prepare(
    `INSERT INTO runtime_workspace
      (id, node_id, owner_user_id, name, path, image, cpu, memory_mb,
       runtime_mode, keep_dir, status, ports_json, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'requested', '[]', ?, ?, ?)`,
  ).run(
    id, input.nodeId, userId, String(input.name || '').trim() || '工作区',
    input.image || null, input.cpu == null ? null : Number(input.cpu),
    input.memoryMb == null ? null : Number(input.memoryMb), mode, keepDir ? 1 : 0,
    expiresAt, now, now,
  );
  const workspace = getWorkspace(id, userId);
  createRuntimeTask(userId, {
    nodeId: input.nodeId,
    workspaceId: id,
    kind: 'workspace_create',
    payload: {
      workspaceId: id,
      name: workspace.name,
      image: workspace.image,
      cpu: workspace.cpu,
      memoryMb: workspace.memory_mb,
      ttlMinutes: ttl,
      mode,
      keepDir,
      ports: Array.isArray(input.ports)
        ? input.ports.map(Number).filter((p) => Number.isInteger(p) && p > 0 && p <= 65535)
        : [],
    },
  });
  return workspace;
}

export function getWorkspace(id: string, userId?: string): any {
  const row = userId
    ? db.prepare('SELECT * FROM runtime_workspace WHERE id = ? AND owner_user_id = ?').get(id, userId)
    : db.prepare('SELECT * FROM runtime_workspace WHERE id = ?').get(id);
  return workspaceView(row);
}

/** 工作区行 → 对外视图：JSON 列/布尔列/空值归一。两种 repository 后端共用同一份实现。 */
export function workspaceView(row: any) {
  if (!row) return null;
  return {
    ...row,
    ports: parseJson(row.ports_json, []),
    keep_dir: !!row.keep_dir,
    runtime_mode: row.runtime_mode || 'directory',
    last_error: row.last_error ?? null,
    ports_json: undefined,
  };
}

export function listWorkspaces(userId: string, opts: { all?: boolean } = {}): any[] {
  const rows = opts.all
    ? db.prepare('SELECT * FROM runtime_workspace ORDER BY created_at DESC').all()
    : db.prepare('SELECT * FROM runtime_workspace WHERE owner_user_id = ? ORDER BY created_at DESC').all(userId);
  return (rows as any[]).map(workspaceView);
}

export interface RuntimeWorkspaceStateInput {
  status: 'running' | 'stopped' | 'failed';
  path?: string;
  ports?: number[];
  error?: string;
  containerId?: string;
  containerName?: string;
  runtimeMode?: 'container' | 'directory';
}

export function updateWorkspaceState(token: string, workspaceId: string, input: RuntimeWorkspaceStateInput): any {
  const node = authenticateRuntimeNode(token);
  if (!node) throw new Error('节点令牌无效');
  const row = db.prepare('SELECT * FROM runtime_workspace WHERE id = ? AND node_id = ?').get(workspaceId, node.id) as any;
  if (!row) throw new Error('工作区不存在或不属于该节点');
  const sets: string[] = [];
  const vals: unknown[] = [];
  const put = (col: string, v: unknown) => { sets.push(`${col} = ?`); vals.push(v); };
  put('status', input.status);
  if (input.path !== undefined) put('path', input.path || null);
  if (input.ports !== undefined) put('ports_json', JSON.stringify(input.ports || []));
  if (input.containerId !== undefined) put('container_id', input.containerId || null);
  else if (input.status === 'stopped') put('container_id', null);
  if (input.containerName !== undefined) put('container_name', input.containerName || null);
  else if (input.status === 'stopped') put('container_name', null);
  if (input.runtimeMode !== undefined) put('runtime_mode', input.runtimeMode);
  // 失败原因必须落库，否则「节点没装 Docker」在管理端只显示 failed，管理员无从下手。
  put('last_error', input.status === 'failed' ? (input.error || '节点执行失败').slice(0, 500) : null);
  put('updated_at', Date.now());
  vals.push(workspaceId);
  db.prepare(`UPDATE runtime_workspace SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  return workspaceView(db.prepare('SELECT * FROM runtime_workspace WHERE id = ?').get(workspaceId));
}

export function stopWorkspace(userId: string, workspaceId: string): any {
  const tx = db.transaction(() => {
    const row = db.prepare('SELECT * FROM runtime_workspace WHERE id = ? AND owner_user_id = ?').get(workspaceId, userId) as any;
    if (!row) throw new Error('工作区不存在或无权操作');
    // stopping/stopped 都是已收敛状态；重复点击不能重复投递停止任务。
    if (row.status === 'stopped' || row.status === 'stopping') return;
    createRuntimeTask(userId, {
      nodeId: row.node_id,
      workspaceId,
      kind: 'workspace_stop',
      payload: {
        workspaceId,
        path: row.path || null,
        mode: row.runtime_mode || 'directory',
        containerId: row.container_id || null,
        containerName: row.container_name || null,
        keepDir: !!row.keep_dir,
      },
    });
    db.prepare("UPDATE runtime_workspace SET status = 'stopping', updated_at = ? WHERE id = ?").run(Date.now(), workspaceId);
  });
  tx();
  return getWorkspace(workspaceId, userId);
}

export function enqueueExpiredWorkspaceStops(now = Date.now()): number {
  const rows = db.prepare(
    "SELECT * FROM runtime_workspace WHERE status IN ('requested', 'running') AND expires_at IS NOT NULL AND expires_at <= ?",
  ).all(now) as any[];
  let n = 0;
  for (const row of rows) {
    try {
      createRuntimeTask(row.owner_user_id, {
        nodeId: row.node_id,
        workspaceId: row.id,
        kind: 'workspace_stop',
        payload: {
          workspaceId: row.id,
          path: row.path || null,
          reason: 'ttl_expired',
          mode: row.runtime_mode || 'directory',
          containerId: row.container_id || null,
          containerName: row.container_name || null,
          keepDir: !!row.keep_dir,
        },
      });
      db.prepare("UPDATE runtime_workspace SET status = 'stopping', updated_at = ? WHERE id = ?").run(now, row.id);
      n += 1;
    } catch { /* 节点已删除等异常不阻塞其它工作区 */ }
  }
  return n;
}

export function startRuntimeJanitor(intervalMs = 60_000): NodeJS.Timeout {
  const timer = setInterval(() => {
    try {
      expireStaleRuntimeNodes();
      expireStaleRuntimeTasks();
      enqueueExpiredWorkspaceStops();
    } catch { /* 后台巡检失败不退出进程 */ }
  }, Math.max(10_000, intervalMs));
  timer.unref?.();
  return timer;
}

/** 回收失去租约的运行中节点任务；不做自动重放，交给上层决定是否重试。 */
export function expireStaleRuntimeTasks(now = Date.now()): number {
  const rows = db.prepare(
    "SELECT id, node_id, agent_job_id, agent_run_id FROM runtime_task WHERE state = 'running' AND lease_until IS NOT NULL AND lease_until < ?",
  ).all(now) as Array<{ id: string; node_id: string; agent_job_id: string | null; agent_run_id: string | null }>;
  for (const row of rows) {
    db.prepare(
      `UPDATE runtime_task
          SET state = 'failed', failure_reason = 'runtime_recovery', error = ?,
              lease_owner = NULL, lease_until = NULL, ended_at = ?
        WHERE id = ? AND state = 'running'`,
    ).run('节点心跳或任务租约已过期，执行状态无法确认；未自动重放。', now, row.id);
    const task = runtimeTaskView(db.prepare('SELECT * FROM runtime_task WHERE id = ?').get(row.id));
    emit('runtime.task.completed', {
      taskId: row.id,
      state: 'failed',
      input: { error: 'runtime_recovery' },
      task,
    });
  }
  return rows.length;
}
