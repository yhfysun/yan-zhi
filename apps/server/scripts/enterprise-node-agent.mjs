#!/usr/bin/env node
/**
 * 言智工作节点 Agent（企业工作台 v1）。
 *
 * 环境变量：
 *   YZ_RUNTIME_SERVER       服务端根地址，默认 http://127.0.0.1:3001
 *   YZ_RUNTIME_TOKEN        管理端创建节点时返回的一次性令牌
 *   YZ_RUNTIME_WORKSPACE_ROOT  节点工作区根目录，默认 ./.yan-zhi-runtime
 *   YZ_LICENSE              License 门禁开启时的授权码（可选）
 *
 * 协议先用 HTTP 长轮询，保证实现简单、可调试；接口稳定后再升级 WebSocket。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRuntimeWsChannel } from './enterprise-node-ws.mjs';
import {
  cancelCliAgentTask,
  cleanupCliWorktreeOnNode,
  controlWorktreeServiceOnNode,
  executeCliAgentTask,
  restoreCliWorktreeCheckpoint,
  runWorktreeVerifyOnNode,
} from './agent-cli-runtime.mjs';
import { probeCliProviders } from './agent-cli-providers.mjs';

// 容器生命周期收口在 .cjs 纯模块里：本文件与 server 测试都 require 同一份实现。
const require = createRequire(import.meta.url);
const workspaceRuntime = require('./enterprise-workspace-runtime.cjs');

const SERVER = (process.env.YZ_RUNTIME_SERVER || 'http://127.0.0.1:3001').replace(/\/+$/, '');
const TOKEN = String(process.env.YZ_RUNTIME_TOKEN || '').trim();
const ROOT = path.resolve(process.env.YZ_RUNTIME_WORKSPACE_ROOT || path.join(process.cwd(), '.yan-zhi-runtime'));
const LICENSE = String(process.env.YZ_LICENSE || '').trim();

if (!TOKEN) {
  console.error('[runtime] 缺少 YZ_RUNTIME_TOKEN');
  process.exit(1);
}

fs.mkdirSync(ROOT, { recursive: true });

function headers() {
  return {
    'Authorization': `Bearer ${TOKEN}`,
    'Content-Type': 'application/json',
    ...(LICENSE ? { 'x-license': LICENSE } : {}),
  };
}

async function api(pathname, method = 'GET', body) {
  const res = await fetch(`${SERVER}/api/runtime/v1${pathname}`, {
    method,
    headers: headers(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 原始文本 */ }
  if (!res.ok) throw new Error(`${method} ${pathname} -> HTTP ${res.status}: ${json?.error || text.slice(0, 300)}`);
  // 必须区分“没有 data 字段”和“data 显式为 null”：
  // /tasks/next 无任务时返回 { data: null }，不能回落成整个响应对象。
  return json && Object.prototype.hasOwnProperty.call(json, 'data') ? json.data : json;
}

function safeWorkspacePath(id, suggested) {
  const base = path.resolve(ROOT, 'workspaces');
  const target = path.resolve(suggested || path.join(base, id));
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`工作区路径越界: ${target}`);
  }
  return target;
}

class EventSender {
  constructor(taskId) {
    this.taskId = taskId;
    this.seq = 0;
    this.pending = [];
    this.timer = null;
    this.closed = false;
  }
  send(kind, payload) {
    if (this.closed) return;
    // ★ WS 通道活跃时事件即时走 WS（低延迟），断线重连的缓存续传由通道层负责（seq 幂等）。
    if (wsChannel?.isActive()) {
      wsChannel.sendEvent(this.taskId, { seq: ++this.seq, kind, payload });
      return;
    }
    this.pending.push({ seq: ++this.seq, kind, payload });
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 200);
  }
  async flush() {
    this.timer = null;
    if (this.closed || this.pending.length === 0) return;
    // 事件已全部走 WS 时无需 HTTP 兜底。
    if (wsChannel?.isActive()) return;
    const batch = this.pending.splice(0, this.pending.length);
    try {
      await api(`/tasks/${encodeURIComponent(this.taskId)}/events`, 'POST', { events: batch });
    } catch (e) {
      console.error(`[runtime] 事件回传失败 task=${this.taskId}:`, e?.message || e);
      this.pending.unshift(...batch);
    }
  }
  async close() {
    if (this.timer) clearTimeout(this.timer);
    await this.flush();
    this.closed = true;
  }
}

async function workspaceState(workspaceId, body) {
  return api(`/workspaces/${encodeURIComponent(workspaceId)}/state`, 'POST', body);
}

async function executeWorkspaceCreate(task, events) {
  const payload = task.payload || {};
  const workspaceId = payload.workspaceId || task.workspace_id;
  const hostDir = safeWorkspacePath(workspaceId, payload.path);
  try {
    // 带 image 时由 .cjs 判定容器模式；未装 Docker 会抛明确错误，绝不回退目录模式。
    const created = workspaceRuntime.createWorkspaceOnNode({
      workspaceId,
      name: payload.name || '工作区',
      image: payload.image || null,
      cpu: payload.cpu ?? null,
      memoryMb: payload.memoryMb ?? null,
      ttlMinutes: payload.ttlMinutes ?? null,
      hostDir,
      keepDir: payload.keepDir === true,
      publishPorts: Array.isArray(payload.ports) ? payload.ports : [],
    });
    events.send('workspace', {
      status: 'running', path: created.path, mode: created.mode, containerId: created.containerId,
    });
    await workspaceState(workspaceId, {
      status: 'running',
      path: created.path,
      ports: created.ports || [],
      runtimeMode: created.mode,
      containerId: created.containerId || null,
      containerName: created.containerName || null,
    });
    return {
      state: 'completed',
      result: { workspaceId, path: created.path, mode: created.mode, containerId: created.containerId },
    };
  } catch (e) {
    const message = e?.message || String(e);
    events.send('workspace', { status: 'failed', error: message });
    // ★ 必须上报 failed：否则「节点没装 Docker」在控制面只表现为永远 requested，管理员无从下手。
    await workspaceState(workspaceId, { status: 'failed', error: message }).catch(() => null);
    throw e;
  }
}

async function executeWorkspaceStop(task, events) {
  const payload = task.payload || {};
  const workspaceId = payload.workspaceId || task.workspace_id;
  const hostDir = safeWorkspacePath(workspaceId, payload.path);
  try {
    const stopped = workspaceRuntime.stopWorkspaceOnNode({
      workspaceId,
      hostDir,
      mode: payload.mode,
      containerId: payload.containerId,
      containerName: payload.containerName,
      keepDir: payload.keepDir === true,
    });
    events.send('workspace', {
      status: 'stopped',
      path: hostDir,
      reason: payload.reason || 'requested',
      removedContainer: stopped.removedContainer,
    });
    await workspaceState(workspaceId, { status: 'stopped', path: hostDir, ports: [] });
    return {
      state: 'completed',
      result: {
        workspaceId,
        stopped: true,
        mode: stopped.mode,
        removedContainer: stopped.removedContainer,
        removedDirectory: stopped.removedDirectory,
      },
    };
  } catch (e) {
    const message = e?.message || String(e);
    events.send('workspace', { status: 'failed', error: message });
    await workspaceState(workspaceId, { status: 'failed', error: message }).catch(() => null);
    throw e;
  }
}

async function executeCommand(task, events) {
  const payload = task.payload || {};
  const command = String(payload.command || '').trim();
  if (!command) throw new Error('任务缺少 command');
  const cwd = payload.cwd ? path.resolve(String(payload.cwd)) : ROOT;
  fs.mkdirSync(cwd, { recursive: true });
  const timeoutMs = Math.max(1000, Math.min(Number(payload.timeoutMs) || 30 * 60_000, 24 * 60 * 60_000));
  events.send('started', { command, cwd });
  return await new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      env: { ...process.env, ...(payload.env && typeof payload.env === 'object' ? payload.env : {}) },
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 3000).unref?.();
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.on('data', (buf) => {
      const text = buf.toString('utf8');
      stdout += text;
      events.send('stdout', { text });
    });
    child.stderr?.on('data', (buf) => {
      const text = buf.toString('utf8');
      stderr += text;
      events.send('stderr', { text });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({
        state: 'failed',
        error: e.message,
        result: { stdout, stderr },
      });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const artifacts = Array.isArray(payload.artifacts) ? payload.artifacts : [];
      if (code === 0) {
        resolve({
          state: 'completed',
          exitCode: 0,
          result: { stdout, stderr, signal },
          artifacts,
        });
      } else {
        resolve({
          state: 'failed',
          exitCode: Number.isFinite(code) ? code : null,
          error: `命令退出码 ${code ?? 'null'}${signal ? ` signal=${signal}` : ''}`,
          result: { stdout, stderr, signal },
          artifacts,
        });
      }
    });
  });
}

async function executeTask(task) {
  const events = new EventSender(task.id);
  try {
    let result;
    if (task.kind === 'workspace_create') result = await executeWorkspaceCreate(task, events);
    else if (task.kind === 'workspace_stop') result = await executeWorkspaceStop(task, events);
    else if (task.kind === 'agent_run') {
      result = await executeCliAgentTask(task, {
        root: ROOT,
        emit: (kind, payload) => events.send(kind, payload),
      });
    }
    else if (task.kind === 'workcell_restore') {
      const payload = task.payload || {};
      result = {
        state: 'completed',
        result: await restoreCliWorktreeCheckpoint({
          workdir: payload.workdir,
          root: ROOT,
          commitSha: payload.commitSha,
        }),
      };
    }
    else if (task.kind === 'workcell_verify') {
      const payload = task.payload || {};
      result = {
        state: 'completed',
        result: await runWorktreeVerifyOnNode({
          workdir: payload.workdir,
          root: ROOT,
          env: payload.env || {},
        }),
      };
    }
    else if (task.kind === 'workcell_service') {
      const payload = task.payload || {};
      result = {
        state: 'completed',
        result: await controlWorktreeServiceOnNode({
          workdir: payload.workdir,
          root: ROOT,
          name: payload.name,
          action: payload.action,
          port: payload.port,
          env: payload.env || {},
        }),
      };
    }
    else if (task.kind === 'workcell_cleanup') {
      const payload = task.payload || {};
      result = {
        state: 'completed',
        result: await cleanupCliWorktreeOnNode({
          workdir: payload.workdir,
          repoRoot: payload.repoRoot,
          root: ROOT,
          branch: payload.branch,
          keepBranch: payload.keepBranch === true,
        }),
      };
    }
    else result = await executeCommand(task, events);
    await events.close();
    await api(`/tasks/${encodeURIComponent(task.id)}/complete`, 'POST', {
      state: result.state || 'completed',
      result: result.result,
      error: result.error || null,
      exitCode: result.exitCode ?? null,
      artifacts: result.artifacts || [],
    });
    console.log(`[runtime] 任务完成 ${task.id} kind=${task.kind} state=${result.state || 'completed'}`);
  } catch (e) {
    try {
      events.send('error', { message: e?.message || String(e) });
      await events.close();
      await api(`/tasks/${encodeURIComponent(task.id)}/complete`, 'POST', {
        state: 'failed',
        error: e?.message || String(e),
      });
    } catch (reportError) {
      console.error(`[runtime] 任务失败且回传失败 ${task.id}:`, reportError?.message || reportError);
    }
  }
}

let running = true;
/** WS 控制通道（Task 5）：活跃时不跑 HTTP 轮询；连接失败/断开时自动回落轮询（降级共存）。 */
let wsChannel = null;

async function main() {
  console.log(`[runtime] server=${SERVER} token=configured workspace=${ROOT}`);
  const providers = await probeCliProviders();
  const availableProviders = providers.filter((item) => item.available);
  console.log(
    `[runtime] CLI providers: ${providers.map((item) => `${item.provider}=${item.available ? item.version || 'ok' : 'missing'}`).join(', ')}`,
  );
  await api('/register', 'POST', {
    platform: process.platform,
    arch: process.arch,
    version: process.version,
    capabilities: [
      'command', 'workspace_create', 'workspace_stop', 'workspace_container',
      ...availableProviders.map((item) => `agent_cli:${item.provider}`),
    ],
    providers,
    // 服务端代理预览时只允许连这个 host（不含 scheme / 端口），避免变成任意内网代理。
    previewHost: process.env.YZ_RUNTIME_PREVIEW_HOST || '127.0.0.1',
  });
  console.log('[runtime] 节点已上线');

  try {
    wsChannel = createRuntimeWsChannel({
      server: SERVER,
      token: TOKEN,
      license: LICENSE,
      onTask: (task) => { void executeTask(task); },
      onFrame: (frame) => {
        if (frame?.type === 'cancel_task' && frame.taskId) {
          cancelCliAgentTask(String(frame.taskId), frame.reason || '服务端取消');
        }
      },
      readyIntervalMs: 2000,
      reconnectDelayMs: 2000,
    });
    void wsChannel.start().then((ok) => {
      console.log(ok ? '[runtime] WS 控制通道已建立（HTTP 轮询转入待命）' : '[runtime] WS 不可用，保持 HTTP 轮询降级');
    });
  } catch (e) {
    console.error('[runtime] WS 通道初始化失败，保持 HTTP 轮询降级:', e?.message || e);
    wsChannel = null;
  }

  const heartbeat = setInterval(() => {
    // WS 活跃时心跳由 ready 节律承担，不再打 HTTP 心跳。
    if (wsChannel?.isActive()) return;
    api('/heartbeat', 'POST', {}).catch((e) => console.error('[runtime] 心跳失败:', e?.message || e));
  }, 15_000);
  heartbeat.unref?.();

  while (running) {
    if (wsChannel?.isActive()) {
      // 任务经 WS 推送执行；这里只保持循环活性，等 WS 失效后自动回到轮询。
      await new Promise((r) => setTimeout(r, 500));
      continue;
    }
    try {
      const task = await api('/tasks/next');
      if (task) await executeTask(task);
      else await new Promise((r) => setTimeout(r, 1200));
    } catch (e) {
      console.error('[runtime] 拉取任务失败:', e?.message || e);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  clearInterval(heartbeat);
}

function shutdown() {
  running = false;
  try { wsChannel?.stop(); } catch { /* ignore */ }
  console.log('[runtime] 正在退出');
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch((e) => {
  console.error('[runtime] 启动失败:', e?.stack || e);
  process.exit(1);
});
