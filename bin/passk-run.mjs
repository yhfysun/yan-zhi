#!/usr/bin/env node
// pass^k 任务集执行 runner（2026-12-31，Agent 工程底盘优化 P0-1）。
//
// 用法（需先有可访问的 yan-zhi 后端实例）：
//   node bin/passk-run.mjs --taskset build/passk-taskset.example.json --runs 3 \
//     --base-url http://127.0.0.1:3001 --platform <platformId> --model <modelId> \
//     [--token <Bearer>] [--license <x-license>] [--out build/passk-report.json] [--timeout-ms 600000]
//
// 每个任务：新建会话（POST /api/conversations）→ 建任务（POST /api/llm/tasks）→
// 读 SSE 流（GET /api/llm/tasks/:id/stream）到终态（task:completed / task:error）→
// 采集终态回复与工作目录文件快照 → 声明式判定（passk-lib.evaluateChecks）。
// 判定/聚合逻辑全部在 bin/passk-lib.mjs（单测覆盖），本文件只做 IO 适配。
import fs from 'node:fs';
import path from 'node:path';
import { validateTaskSet, evaluateChecks, aggregateRuns, parseSseChunk } from './passk-lib.mjs';

// ── CLI 参数 ────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const args = {
    runs: 3,
    baseUrl: process.env.YZ_PASSK_BASE_URL || 'http://127.0.0.1:3001',
    token: process.env.YZ_PASSK_TOKEN || '',
    license: process.env.YZ_PASSK_LICENSE || '',
    out: 'build/passk-report.json',
    timeoutMs: 10 * 60 * 1000,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--taskset') args.taskset = argv[++i];
    else if (a === '--runs') args.runs = Math.max(1, Number(argv[++i]) || 3);
    else if (a === '--base-url') args.baseUrl = argv[++i];
    else if (a === '--platform') args.platformId = argv[++i];
    else if (a === '--model') args.modelId = argv[++i];
    else if (a === '--token') args.token = argv[++i];
    else if (a === '--license') args.license = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--timeout-ms') args.timeoutMs = Number(argv[++i]) || args.timeoutMs;
  }
  return args;
}

function authHeaders(args) {
  const h = { 'content-type': 'application/json' };
  if (args.token) h.authorization = `Bearer ${args.token}`;
  if (args.license) h['x-license'] = args.license;
  return h;
}

// ── HTTP 适配 ───────────────────────────────────────────────────────────────
async function createConversation(args, task) {
  const res = await fetch(`${args.baseUrl}/api/conversations`, {
    method: 'POST',
    headers: authHeaders(args),
    body: JSON.stringify({
      title: `[passk] ${task.id}`,
      mode: task.mode || 'office',
      platformId: args.platformId,
      modelId: args.modelId,
    }),
  });
  if (!res.ok) throw new Error(`创建会话失败 HTTP ${res.status}: ${await res.text()}`);
  const json = await res.json();
  return json?.data?.id;
}

async function createTask(args, conversationId, prompt) {
  const res = await fetch(`${args.baseUrl}/api/llm/tasks`, {
    method: 'POST',
    headers: authHeaders(args),
    body: JSON.stringify({ conversationId, platformId: args.platformId, modelId: args.modelId, userContent: prompt }),
  });
  if (!res.ok) throw new Error(`创建任务失败 HTTP ${res.status}: ${await res.text()}`);
  const json = await res.json();
  return json?.data?.taskId;
}

/** 读 SSE 直到终态；返回 { terminalEvent, error, events } */
async function consumeTaskStream(args, taskId, timeoutMs) {
  const res = await fetch(`${args.baseUrl}/api/llm/tasks/${encodeURIComponent(taskId)}/stream`, {
    headers: { ...authHeaders(args), accept: 'text/event-stream' },
  });
  if (!res.ok || !res.body) throw new Error(`订阅任务流失败 HTTP ${res.status}`);
  let terminalEvent = '';
  let error = '';
  let buffer = '';
  const deadline = Date.now() + timeoutMs;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  try {
    while (!terminalEvent) {
      if (Date.now() > deadline) { error = `任务超时（${timeoutMs}ms）`; break; }
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = parseSseChunk(buffer);
      if (events.length) {
        buffer = '';
        for (const ev of events) {
          let payload = {};
          try { payload = JSON.parse(ev.data || '{}'); } catch { /* 非 JSON data 忽略 */ }
          if (ev.event === 'task:completed') terminalEvent = 'task:completed';
          else if (ev.event === 'task:error') { terminalEvent = 'task:error'; error = String(payload.error || '任务错误'); }
        }
      }
    }
  } finally {
    try { reader.cancel(); } catch { /* 流已断 */ }
  }
  return { terminalEvent, error };
}

async function fetchFinalAnswer(args, conversationId) {
  const res = await fetch(`${args.baseUrl}/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
    headers: authHeaders(args),
  });
  if (!res.ok) return '';
  const json = await res.json();
  const messages = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'assistant' && messages[i]?.content) return String(messages[i].content);
  }
  return '';
}

/** 采集工作目录文件快照（expect 里出现过的相对路径才取，走只读消息流接口） */
async function fetchFileSnapshot(args, conversationId, wantedPaths) {
  const files = {};
  for (const p of wantedPaths) {
    try {
      const url = `${args.baseUrl}/api/conversations/${encodeURIComponent(conversationId)}/files/content?path=${encodeURIComponent(p)}`;
      const res = await fetch(url, { headers: authHeaders(args) });
      if (res.ok) files[p] = await res.text();
    } catch { /* 单文件失败=缺文件，交给 fileExists 判定 */ }
  }
  return files;
}

// ── 主流程 ──────────────────────────────────────────────────────────────────
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.taskset || !args.platformId || !args.modelId) {
    console.error('用法：node bin/passk-run.mjs --taskset <json> --runs 3 --base-url http://127.0.0.1:3001 --platform <platformId> --model <modelId>');
    process.exit(2);
  }
  const taskset = JSON.parse(fs.readFileSync(args.taskset, 'utf-8'));
  const { ok, errors } = validateTaskSet(taskset);
  if (!ok) {
    console.error('任务集校验失败：\n' + errors.map((e) => `  - ${e}`).join('\n'));
    process.exit(2);
  }

  const runs = [];
  const startedAt = Date.now();
  for (const task of taskset.tasks) {
    for (let runIndex = 0; runIndex < args.runs; runIndex++) {
      const t0 = Date.now();
      const entry = {
        taskId: task.id, runIndex, critical: !!task.critical, tags: task.tags || [],
        passed: false, failures: [], costTokens: 0, durationMs: 0, error: '',
      };
      try {
        const conversationId = await createConversation(args, task);
        const taskId = await createTask(args, conversationId, task.prompt);
        const { terminalEvent, error } = await consumeTaskStream(args, taskId, args.timeoutMs);
        if (terminalEvent !== 'task:completed') throw new Error(error || `任务未正常收尾（${terminalEvent || '流提前断开'}）`);
        const finalAnswer = await fetchFinalAnswer(args, conversationId);
        const wanted = [
          ...(Array.isArray(task.expect?.fileExists) ? task.expect.fileExists : []),
          ...(Array.isArray(task.expect?.fileMatches) ? task.expect.fileMatches.map((m) => m.path) : []),
        ];
        const files = await fetchFileSnapshot(args, conversationId, [...new Set(wanted)]);
        const verdict = evaluateChecks({ finalAnswer, files }, task.expect);
        entry.passed = verdict.passed;
        entry.failures = verdict.failures;
      } catch (e) {
        entry.error = String(e?.message || e);
      }
      entry.durationMs = Date.now() - t0;
      runs.push(entry);
      const mark = entry.passed ? 'PASS' : entry.error ? 'ERROR' : 'FAIL';
      console.log(`[${mark}] ${task.id} run${runIndex + 1}/${args.runs}${entry.error ? ` — ${entry.error}` : entry.failures.length ? ` — ${entry.failures[0]}` : ''}`);
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    taskset: args.taskset,
    runs: args.runs,
    platformId: args.platformId,
    modelId: args.modelId,
    wallClockMs: Date.now() - startedAt,
    ...aggregateRuns(runs),
    raw: runs,
  };
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, JSON.stringify(report, null, 2), 'utf-8');
  console.log(`\npass^1 = ${(report.pass1 * 100).toFixed(1)}%   pass^${args.runs} = ${(report.passK * 100).toFixed(1)}%   成本 ${report.totalCostTokens} tokens   报告 → ${args.out}`);
  const criticalFailed = report.perTask.filter((t) => t.critical && !t.allPassed);
  process.exit(criticalFailed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
